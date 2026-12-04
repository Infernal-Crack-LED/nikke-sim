// Pulls character data from Bakery Bot's Postgres (base stats, curated attributes)
// and the nikke-synergy public API (frame-accurate weapon timing), merges on
// synergy_id, and writes data/characters.json + data/level-multiplier.json so
// the sim runs offline and deterministically.
import 'dotenv/config';
import pg from 'pg';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import type { CharacterData, DataFile, TsareenaBuild } from '../types.js';
import { writeJsonArtifact } from './json-artifact.js';
import type { OverrideFile } from '../skills/index.js';
import { countsAsElements } from '../elements.js';
import { deriveNicknames, normName } from './nicknames.js';
import { deriveWeaponFields, type WeaponShotDetail } from './weapon-fields.js';
import { buildGaugePerShot } from './gauge-per-shot-gen.js';

const SYNERGY_API =
  'https://api.nikke-synergy.com/rest/v1/attack_damage_characters';
const SYNERGY_HEADERS = {
  apikey: 'dummy-key',
  Authorization: 'Bearer dummy-key',
};

// Fields only the curated `attributes` blob supplies (roledata / defaults are the fallback). A row
// that had the blob on the previous sync and has lost it keeps these — see the carry-forward in main.
const CARRIED_CURATED: (keyof CharacterData)[] = [
  'weapon',
  'burst',
  'class',
  'element',
  'manufacturer',
  'rl3',
];

// The DB matched these slugs to the PLAIN synergy entry, but the Treasure (宝)
// entry is the kit players actually run (favorite-item upgrade of the same
// unit). Re-point them and prefer the API's skill text over the DB's.
// (helm already maps to her treasure entry, 145.)
// data/bossing-tiers.json is still regenerated on every sync (build-dpschart.ts reads it to
// pick its SSS–B chart/selector population) — but bossing tier no longer PRUNES characters.json;
// that job now belongs to the generator/sim support tags below (2026-07-19, owner-directed —
// the tier drop predated the tag system and is redundant with it).

const TREASURE_SYNERGY_IDS: Record<string, number> = {
  privaty: 198,
  tove: 172,
  zwei: 199,
  moran: 200,
};

// Overspec units: their relationship (bond) bonus follows a DIFFERENT class-tier than their
// nominal manufacturer, so the owner's class×manufacturer relationship matrix keys them on a
// distinct "<Manufacturer> Overspec" bucket. We append " Overspec" to the synced manufacturer
// for exactly these slugs. (owner, 2026-07-16; open-questions U18.)
const OVERSPEC_SLUGS = new Set<string>([
  'mihara-bonding-chain', // Missilis → "Missilis Overspec"
  'rapi-red-hood', // Elysion  → "Elysion Overspec"
  'anis-star', // Tetra    → "Tetra Overspec"
  'neon-vision-eye', // Missilis → "Missilis Overspec"
]);

// Second-stage roster TAGGING (DECISIONS 2026-07-14, expanded 2026-07-19): every character
// the DB has now flows into characters.json — nobody is dropped for support status. Instead
// each character is tagged with two independent booleans (CharacterData.generatorSupported /
// .simSupported); "unsupported" is just both false. generatorSupported = the enikk-proven list
// — the "All raids — NIKKE union" of the top-100 ranker teams, mirrored machine-readably in
// data/enikk-supported.json (regenerated with the MD by scripts/enikk/roster-audit.ts).
// simSupported = has a hand-tuned kit override in src/skills/overrides/. Today the two sets
// coincide (74/74 enikk-proven units are also override-authored), but they'll diverge as the
// override backlog grows independent of the enikk audit — the web app gates DPS chart/generator
// tabs on generatorSupported, Team Sim/Roster Sim/Overload tools on simSupported, and shows
// EVERY character (including unsupported) on the Team Builder page.
// Strips the favorite-item markers (" (Treasure)", " (Favorite Item)") so names match the enikk
// list's bare names.
const normalizeName = normName;

// role_burst_meta.use_burst_skill -> the sim's BurstType. Confirmed byte-identical to
// attributes.burst across every unit sampled where both exist (2026-07-27).
const BURST_STEP_BY_STAGE: Record<string, string> = {
  Step1: 'I',
  Step2: 'II',
  Step3: 'III',
  // red-hood bursts at every stage; her curated `burst` is 'Λ'.
  AllStep: 'Λ',
};

const titleCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

// Synergy's `release_date` may list several banner ranges ("2023-01-01~2023-01-19 / 2025-10-30~…");
// the first date is the original release. Same rule bakery-bot applies to the base-unit column.
const firstReleaseDate = (v: string | null | undefined): string | null =>
  v?.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null;

// Hardcoded release dates for units that nikke-synergy doesn't carry yet.
// Remove an entry once synergy picks it up — the API path will take over.
const MANUAL_RELEASE_DATES: Record<string, string> = {
  yukiko: '2026-08-20',
  // Released 2026-09-03 (Fandom wiki + the blablalink roster seed the same day); Synergy has no
  // row yet, so the date is hand-carried like yukiko's until the API path takes over.
  'drake-great-villain': '2026-09-03',
  // Synergy HAS rows for these (ids 225–229, first banner start), but bakery-bot's Synergy link is
  // broken upstream (see the carry-forward in main), so the API path can't reach them. Remove once
  // the DB rows carry synergy_id again.
  'rapunzel-sanctuary': '2026-10-29',
  'marian-queen': '2026-10-29',
  'scarlet-goddeath': '2026-11-05',
  sky: '2026-11-19',
  'bready-santa-stollen': '2026-12-03',
};

// Shape of the DB's nikke_characters.sheet_data jsonb (the community Tsareena build sheet), as
// measured against the live table 2026-07-28: top-level keys are exactly {build, priority,
// annotations}; `build` carries 9 keys on all 88 populated rows plus the sparse `notes` (37) and
// `pairWith` (20). Typed loosely on purpose — it is a hand-maintained sheet, so the mapper below
// coalesces every field rather than trusting presence.
interface RawSheetData {
  priority?: string | null;
  annotations?: string[] | null;
  build?: Partial<Record<keyof TsareenaBuild['build'], string | null>> | null;
}

function loadSupportPolicy() {
  const proven = new Set<string>(
    (
      JSON.parse(
        readFileSync(
          new URL('../../data/enikk-supported.json', import.meta.url),
          'utf8'
        )
      ).names as string[]
    ).map(normalizeName)
  );
  const overrideSlugs = new Set(
    readdirSync(new URL('../skills/overrides/', import.meta.url))
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace(/\.json$/, ''))
  );
  // slug → parsed override, so the second stage can DERIVE the counts-as elements from the kit
  // (an `advantageVs` effect) rather than carrying a hand-tag that this rebuild would clobber.
  const overrides = new Map<string, OverrideFile>();
  for (const slug of overrideSlugs) {
    overrides.set(
      slug,
      JSON.parse(
        readFileSync(
          new URL(`../skills/overrides/${slug}.json`, import.meta.url),
          'utf8'
        )
      ) as OverrideFile
    );
  }
  return { proven, overrideSlugs, overrides };
}

async function main() {
  const url = process.env.DATABASE_PUBLIC_URL;
  if (!url) {
    throw new Error('DATABASE_PUBLIC_URL not set (add it to .env)');
  }
  const client = new pg.Client({ connectionString: url });
  await client.connect();

  const { rows } = await client.query(
    // ORDER BY id: the DB returns rows in non-deterministic order otherwise, which churns the
    // whole characters.json on every sync (a 2000-line reorder that buries the real change).
    // Deterministic id order → syncs diff cleanly (2026-07-16).
    // role_* = raw blablalink roledata snapshot (game source-of-truth), pulled through UNPRUNED into
    // characters.json for now (prune/migrate later). skill_descriptions = blablalink prose, now the
    // skills source (accurate to the game). The engine never parses this prose at runtime (2026-07-16
    // prose-free migration) — after syncing a NEW unit, run scripts/materialize-overrides.ts --write
    // to seed its override, or the verify gate / runtime will fail loudly on the missing file.
    // sheet_data = the community Tsareena build sheet (editorial, display-only). It does NOT go
    // into characters.json — it is written to its own data/tsareena-build.json so an editorial
    // sheet edit never churns the sim's deterministic input. See TsareenaBuildFile in types.ts.
    `select id, name, synergy_id, image_url, attributes, base_stats, prydwen_tiers, prydwen_slug, aliases,
            skill_descriptions, favorite_item_id, sheet_data,
            role_weapon, role_burst_meta, role_skill_details, role_stat_scaling, role_element, role_piece, role_meta
       from nikke_characters order by id`
  );
  const metaRow = await client.query(
    `select value from bot_meta where key = 'nikke_level_multiplier'`
  );
  await client.end();
  if (!metaRow.rows.length) {
    throw new Error('bot_meta.nikke_level_multiplier missing');
  }
  const levelMultiplier = JSON.parse(metaRow.rows[0].value);

  const apiRes = await fetch(`${SYNERGY_API}?limit=500`, {
    headers: SYNERGY_HEADERS,
  });
  if (!apiRes.ok) {
    throw new Error(`synergy API ${apiRes.status}`);
  }
  const apiRows: any[] = await apiRes.json();
  const bySynergyId = new Map(apiRows.map((r) => [r.id, r]));
  // Synergy lists a Treasure as its OWN row, named 宝 + the base unit's Japanese name
  // (宝シュガー for シュガー). That makes a unit's Treasure row derivable from the unit's own
  // synergy entry, so the Treasure release date below needs no hand-maintained id table.
  const bySynergyName = new Map(apiRows.map((r) => [r.name as string, r]));

  // Approved nicknames from the DB alias lists — derived over the FULL row set
  // (ambiguity is judged against every unit, not just the kept roster).
  const nick = deriveNicknames(rows);

  // The previous sync's output, read BEFORE it is overwritten — the carry-forward source for a row
  // that lost its curated/Synergy link (see CARRIED_CURATED below).
  const prevCharacters: DataFile['characters'] = (() => {
    try {
      return JSON.parse(
        readFileSync(
          new URL('../../data/characters.json', import.meta.url),
          'utf8'
        )
      ).characters;
    } catch {
      return {};
    }
  })();
  const carried: string[] = [];

  const characters: DataFile['characters'] = {};
  const skipped: string[] = [];
  const bossingTiers: Record<string, string> = {};
  const tsareena: Record<string, TsareenaBuild> = {};
  for (const row of rows) {
    const tier = row.prydwen_tiers?.bossing ?? '?';
    bossingTiers[row.id] = tier;
    const a = row.attributes ?? {};
    const treasureId = TREASURE_SYNERGY_IDS[row.id];
    const api =
      treasureId != null
        ? bySynergyId.get(treasureId)
        : row.synergy_id != null
          ? bySynergyId.get(row.synergy_id)
          : undefined;
    if (treasureId != null && api) {
      // the DB attributes carry the plain kit — the treasure entry wins for the prose/cooldown.
      // (normalAttackMultiplier/ammo now derive from role.weapon below, which already reflects the
      // datamined weapon table — verified equal to the treasure synergy values for all treasure units.)
      a.skill1En = api.skill_1_en;
      a.skill2En = api.skill_2_en;
      a.burstSkillEn = api.burst_skill_en;
      if (api.burst_cooltime) {
        a.burstCooldown = api.burst_cooltime / 60;
      }
    }
    // Weapon-timing fields now derive from the raw datamined WeaponTable (role.weapon.shot_detail),
    // the source-of-truth UPSTREAM of the lossy synergy weapon columns (audit A+B, 2026-07-17).
    // Synergy stays only as a fallback for a unit whose roledata hasn't been fetched.
    const shot = (row.role_weapon as { shot_detail?: WeaponShotDetail } | null)
      ?.shot_detail;
    const wf = shot ? deriveWeaponFields(row.id, shot, api) : null;
    // Fallback identity fields sourced from the raw roledata (role_weapon/role_burst_meta/
    // role_meta/role_element), for a unit bakery-bot hasn't finished curating into `attributes`
    // yet (attributes NULL, e.g. laplace-ultimate-hero/anne-miracle-fairy 2026-07-27) — role_*
    // is populated ahead of the curated blob, so without this the unit was silently dropped as
    // "missing weapon/burst" even though its roledata was complete. `attributes`, when present,
    // still wins (it's the hand-curated value).
    const roleWeapon = shot?.weapon_type;
    const roleBurst = BURST_STEP_BY_STAGE[row.role_burst_meta?.use_burst_skill];
    const roleClass = row.role_meta?.class;
    const roleElement = (
      row.role_element as {
        element_details?: { element_name_localekey?: string }[];
      } | null
    )?.element_details?.[0]?.element_name_localekey;
    const roleManufacturer = row.role_meta?.corporation
      ? titleCase(row.role_meta.corporation)
      : undefined;
    if (!(a.weapon ?? roleWeapon) || !(a.burst ?? roleBurst)) {
      skipped.push(`${row.id} (missing weapon/burst)`);
      continue;
    }
    // No base stats = can't compute damage (ATK/HP absent); these are usually
    // not-yet-localized DB stubs (non-ASCII placeholder name/slug). Drop them.
    if (!row.base_stats) {
      skipped.push(`${row.id} (missing base_stats)`);
      continue;
    }
    // Treasure (favorite-item upgrade) status: favorite_item_id (stamped by
    // bakery-bot's CDN derivation) is the authoritative signal; prydwen_slug
    // "-treasure" is a fallback for units Prydwen flags but bakery hasn't
    // processed yet. Either one is sufficient.
    const isTreasure =
      row.favorite_item_id != null ||
      (row.prydwen_slug ?? '').endsWith('-treasure');
    // The unit's OWN synergy row (no Treasure re-point) — `api` above may already have been
    // swapped to a Treasure entry for the four TREASURE_SYNERGY_IDS units, and the release date
    // resolves off the base name either way.
    const synRow =
      row.synergy_id != null ? bySynergyId.get(row.synergy_id) : undefined;
    const treasureRow =
      isTreasure && synRow?.name
        ? bySynergyName.get(`宝${synRow.name.replace(/^宝/, '')}`)
        : undefined;
    // Approved nicknames come from the DB aliases, which a row loses (in part — the derived
    // acronyms go first) together with its curated blob, so an unlinked row keeps its previous
    // approved set plus anything newly derived. Done here, not in the post-build carry-forward, to
    // keep the key order.
    const derivedNicknames = nick.byId[row.id];
    const prevNicknames =
      row.attributes == null ? prevCharacters[row.id]?.nicknames : undefined;
    const nicknames = prevNicknames?.length
      ? [...new Set([...prevNicknames, ...(derivedNicknames ?? [])])]
      : derivedNicknames;
    const nicknamesCarried =
      JSON.stringify(nicknames) !== JSON.stringify(derivedNicknames);
    const char: CharacterData & { baseStats: any } = {
      slug: row.id,
      name: isTreasure ? `${normalizeName(row.name)} (Treasure)` : row.name,
      imageUrl: a.imageUrl ?? row.image_url ?? api?.image_public_url ?? null,
      weapon: a.weapon ?? roleWeapon,
      burst: a.burst ?? roleBurst,
      burstCooldownSec:
        a.burstCooldown ??
        (api?.burst_cooltime
          ? api.burst_cooltime / 60
          : (row.skill_descriptions?.cooldowns?.burst ?? 40)),
      class: a.class ?? roleClass ?? 'Attacker',
      element: a.element ?? roleElement ?? 'Fire',
      // Manufacturer (Elysion/Missilis/Tetra/Pilgrim/Abnormal) — from the DB attributes blob,
      // falling back to role_meta.corporation when attributes is unset. Drives the relationship
      // (bond) ATK bonus, which is a class×manufacturer stat the owner maintains as a matrix
      // (Pilgrims cap higher). Was previously unmodeled → the ~1.5-2% "cold" read across
      // scope-lock units (open-questions U18). Overspec units get " Overspec" appended so the
      // matrix can bucket them separately.
      manufacturer:
        (a.manufacturer ?? roleManufacturer)
          ? OVERSPEC_SLUGS.has(row.id)
            ? `${a.manufacturer ?? roleManufacturer} Overspec`
            : (a.manufacturer ?? roleManufacturer)
          : null,
      normalAttackMultiplier:
        wf?.normalAttackMultiplier ??
        a.normalAttackMultiplier ??
        api?.normal_attack_multiplier ??
        0,
      coreAttackMultiplier:
        wf?.coreAttackMultiplier ??
        a.coreAttackMultiplier ??
        api?.core_attack_multiplier ??
        200,
      ammo: wf?.ammo ?? a.ammo ?? api?.ammo ?? 60,
      reloadFrames:
        wf?.reloadFrames ??
        api?.reload_time ??
        Math.round((a.reloadSeconds ?? 2) * 60 + 21),
      chargeFrames: wf?.chargeFrames ?? api?.charge_time ?? 0,
      chargeMultiplier: wf?.chargeMultiplier ?? api?.charge_multiplier ?? 0,
      // hitsPerShot = datamined shot_count × muzzle_count, with the modernia carve-out
      // (C.1 review, 2026-07-17 — role-object-audit). Synergy is fallback only. Byte-identical to
      // the prior synergy value on every unit except the 4 corrected (helm/cinderella/laplace/
      // maiden-ice-rose 2→1, stale synergy value with no muzzle/shot backing).
      hitsPerShot: wf?.hitsPerShot ?? api?.hits_per_shot ?? 1,
      rl3: a.rl3 ?? null,
      // Global release date (YYYY-MM-DD) — display-only, for the unit-card infographic. The engine
      // never reads it. Null for a unit that has no synergy match yet (anne-miracle-fairy today).
      //
      // For a Treasure unit this is the date the TREASURE released, not the base unit's debut
      // (owner ruling 2026-08-03). This roster carries the Treasure version of those 21 units —
      // the name is suffixed "(Treasure)", the kit prose is the Treasure kit — so the card's
      // "Released" line states the date that version arrived. Upstream `a.releaseDate` is
      // whichever synergy entry the DB happened to match, which was the base row for 18 of the 21
      // and the 宝 row for the other 3; reading the 宝 row directly makes it uniform.
      releaseDate:
        (isTreasure ? firstReleaseDate(treasureRow?.release_date) : null) ??
        a.releaseDate ??
        MANUAL_RELEASE_DATES[row.id] ??
        null,
      // Clean datamined burst gauge — reference only; the engine reads data/gauge-per-shot.json.
      burstGaugePerShot: wf
        ? wf.burstGaugePerShot
        : (api?.burst_gauge_per_shot ?? null),
      treasure: isTreasure,
      ...(nicknames ? { nicknames } : {}),
      // Prose now comes from blablalink (DB skill_descriptions) — accurate to the game source.
      // bakery removed attributes.skill*En, so the old `a.skill*En` reads are dead; Synergy stays
      // only as a last-ditch fallback for a unit whose roledata hasn't been fetched. Treasure units
      // (privaty/tove/zwei/moran) get their Treasure kit via skill_descriptions (bakery-side).
      // This prose is AUTHORING INPUT ONLY (offline kit parser / kit.ts / materialize-overrides) —
      // the sim runs purely on src/skills/overrides/*.json (2026-07-16 prose-free migration).
      skills: {
        skill1: row.skill_descriptions?.skill1 || api?.skill_1_en || '',
        skill2: row.skill_descriptions?.skill2 || api?.skill_2_en || '',
        burst: row.skill_descriptions?.burst || api?.burst_skill_en || '',
      },
      // Skill activation cooldowns (SECONDS), folded into skill_descriptions.cooldowns by
      // bakery-bot from the community wiki — blablalink roledata only carries the burst CD, not
      // skills 1 & 2. Per slot: number = seconds, `null` = passive (no cooldown / wiki "N/A").
      // The whole `cooldowns` object may be ABSENT (unit not yet matched to a wiki page) — in
      // that case we OMIT skillCooldownsSec entirely so a consumer reads it as "unknown", NOT as
      // a passive `null`. Static kit data (does NOT scale with skill level); the engine doesn't
      // read it yet. See docs/handoffs/2026-07-20-skill-cooldowns-to-sim.md.
      ...(row.skill_descriptions?.cooldowns
        ? {
            skillCooldownsSec: {
              skill1: row.skill_descriptions.cooldowns.skill1 ?? null,
              skill2: row.skill_descriptions.cooldowns.skill2 ?? null,
              burst: row.skill_descriptions.cooldowns.burst ?? null,
            },
          }
        : {}),
      // Raw blablalink roledata snapshot, UNPRUNED (prefix stripped: role_weapon -> role.weapon, …).
      // Nothing reads it yet; staged for a later api.* -> role.* migration. Omit empty keys.
      role: {
        ...(row.role_weapon != null ? { weapon: row.role_weapon } : {}),
        ...(row.role_burst_meta != null
          ? { burstMeta: row.role_burst_meta }
          : {}),
        ...(row.role_skill_details != null
          ? { skillDetails: row.role_skill_details }
          : {}),
        ...(row.role_stat_scaling != null
          ? { statScaling: row.role_stat_scaling }
          : {}),
        ...(row.role_element != null ? { element: row.role_element } : {}),
        ...(row.role_piece != null ? { piece: row.role_piece } : {}),
        ...(row.role_meta != null ? { meta: row.role_meta } : {}),
      },
      // Support tags — see the "Second-stage roster TAGGING" note above. Nobody is dropped;
      // these two booleans gate which web-app surfaces offer this character.
      generatorSupported: false,
      simSupported: false,
      baseStats: row.base_stats,
    };
    // A row that USED to carry the curated `attributes` blob / a Synergy link and no longer does
    // keeps its previous values for every field only those sources supply. Without this the fields
    // silently fall back to raw roledata or defaults: on 2026-10-29 bakery-bot's Synergy name
    // dictionary scrape broke (Synergy renamed its translations asset), its sync re-keyed the
    // Synergy rows by Japanese name and nulled `attributes` + `synergy_id` on ~200 English rows,
    // and this sync shipped un-multiplied shotgun reloads (maiden 142 → 61), curated class/element/
    // manufacturer replaced by roledata (mori, ram, guillotine-winter-slayer), burst cooldowns
    // swapped (bready, mari), and rl3 / releaseDate / approved nicknames nulled roster-wide. A brand-new unit has no
    // previous entry and takes the fallbacks as before. Every carried slug is printed below.
    const prev = prevCharacters[row.id];
    if (prev) {
      const fields: (keyof CharacterData)[] = [];
      if (row.attributes == null) {
        fields.push(...CARRIED_CURATED);
        if (!api) {
          fields.push('burstCooldownSec');
        }
      }
      if (!api) {
        fields.push('reloadFrames');
      }
      if (!char.releaseDate) {
        fields.push('releaseDate');
      }
      let changed = false;
      for (const f of fields) {
        if (
          prev[f] != null &&
          JSON.stringify(prev[f]) !== JSON.stringify(char[f])
        ) {
          (char as any)[f] = prev[f];
          changed = true;
        }
      }
      if (changed || nicknamesCarried) {
        carried.push(row.id);
      }
    }
    characters[row.id] = char;
    // Tsareena sheet → its own artifact (see the select-list note). Collected HERE, after the skip
    // checks, so the two files always agree on the roster: a slug in tsareena-build.json is always
    // a slug in characters.json. Sparse by nature (88/196 upstream), so a consumer must handle a
    // missing entry, not just a missing field.
    const sheet = row.sheet_data as RawSheetData | null;
    if (sheet) {
      const b = sheet.build ?? {};
      tsareena[row.id] = {
        priority: sheet.priority ?? null,
        annotations: sheet.annotations ?? [],
        build: {
          skillLevels: b.skillLevels ?? null,
          cube: b.cube ?? null,
          overloadMinimum: b.overloadMinimum ?? null,
          overloadIdeal: b.overloadIdeal ?? null,
          overloadGear: b.overloadGear ?? null,
          overloadLevelFive: b.overloadLevelFive ?? null,
          levelDoll: b.levelDoll ?? null,
          endgameUses: b.endgameUses ?? null,
          burstGen: b.burstGen ?? null,
          pairWith: b.pairWith ?? null,
          notes: b.notes ?? null,
        },
      };
    }
  }

  // Second stage: TAG (never drop) with the two support booleans.
  const { proven, overrideSlugs, overrides } = loadSupportPolicy();
  let generatorCount = 0;
  let simCount = 0;
  const unsupported: string[] = [];
  const multiElement: string[] = [];
  for (const [slug, c] of Object.entries(characters)) {
    c.generatorSupported = proven.has(normalizeName(c.name));
    c.simSupported = overrideSlugs.has(slug);
    // counts-as elements: only tagged when the kit grants advantage against a SECOND boss code
    // (an `advantageVs` effect) — the plain single-code case stays untagged, see CharacterData.
    const counts = countsAsElements(c.element, overrides.get(slug));
    if (counts.length > 1) {
      c.countsAsElements = counts;
      multiElement.push(`${slug} (${counts.join('+')})`);
    } else {
      delete c.countsAsElements;
    }
    if (c.generatorSupported) {
      generatorCount++;
    }
    if (c.simSupported) {
      simCount++;
    }
    if (!c.generatorSupported && !c.simSupported) {
      unsupported.push(slug);
    }
  }

  mkdirSync(new URL('../../data/', import.meta.url), { recursive: true });
  const out: DataFile = { syncedAt: new Date().toISOString(), characters };
  // All of these go through writeJsonArtifact so the file this writes is byte-identical to what the
  // pre-commit hook would write — a sync then diffs by what actually CHANGED, not by re-indentation.
  await writeJsonArtifact(
    new URL('../../data/characters.json', import.meta.url),
    out
  );
  // Burst-gauge table, DERIVED from the datamined shot_detail rows we just wrote above (2026-08-18).
  // It used to be hand-maintained, which meant a unit only got a row when somebody happened to look
  // at it, and everyone else silently ran on a weapon class modal — wrong for 23 units whose
  // datamined value was sitting in characters.json unread. Regenerating here keeps the two files
  // from ever diverging again; hand-authored exceptions live in gauge-per-shot-gen.ts and win over
  // the derived value. `scripts/tests/data/gauge-per-shot-generated.test.ts` fails if the committed
  // file stops matching what this call would produce.
  await writeJsonArtifact(
    new URL('../../data/gauge-per-shot.json', import.meta.url),
    buildGaugePerShot(characters)
  );
  await writeJsonArtifact(
    new URL('../../data/bossing-tiers.json', import.meta.url),
    {
      updated: new Date().toISOString().slice(0, 10),
      source: 'bakery-bot DB nikke_characters.prydwen_tiers.bossing',
      tiers: Object.fromEntries(Object.entries(bossingTiers).sort()),
    }
  );
  await writeJsonArtifact(
    new URL('../../data/level-multiplier.json', import.meta.url),
    levelMultiplier
  );
  // Editorial build guidance, kept OUT of characters.json on purpose (see TsareenaBuildFile).
  // Insertion order follows the query's `order by id`, so this diffs cleanly like the others.
  await writeJsonArtifact(
    new URL('../../data/tsareena-build.json', import.meta.url),
    {
      syncedAt: new Date().toISOString(),
      source:
        'bakery-bot DB nikke_characters.sheet_data (community Tsareena build sheet)',
      units: tsareena,
    }
  );

  const total = Object.keys(characters).length;
  const noStats = Object.values(characters).filter((c) => !c.baseStats).length;
  const noApi = rows.filter(
    (r) => r.synergy_id == null || !bySynergyId.has(r.synergy_id)
  ).length;
  console.log(
    `synced ${total} characters (${skipped.length} skipped, ${noStats} missing base_stats, ${noApi} unmatched to synergy API)`
  );
  console.log(
    `support tags: ${generatorCount} generatorSupported, ${simCount} simSupported, ${unsupported.length} unsupported (Team Builder only)`
  );
  console.log(
    `counts-as elements: ${multiElement.length ? multiElement.join(', ') : 'none'}`
  );
  // Both fields are sparse upstream and display-only, so a drop in coverage is invisible to the
  // sim's gates — print it so a future sync surfaces the regression instead of silently thinning
  // the unit cards. Baseline 2026-07-28: releaseDate 194/196 rows, tsareena 88/196.
  const noRelease = Object.values(characters).filter(
    (c) => !c.releaseDate
  ).length;
  console.log(
    `releaseDate: ${total - noRelease}/${total} characters (${noRelease} missing); ` +
      `tsareena build sheet: ${Object.keys(tsareena).length}/${total}`
  );
  const nickKept = Object.values(characters).filter(
    (c) => c.nicknames?.length
  ).length;
  console.log(
    `nicknames: ${nickKept} units with approved nicknames; ${nick.dropped.length} aliases dropped as unsafe:`
  );
  for (const d of nick.dropped) {
    console.log(`  - "${d.alias}" (${d.id}): ${d.reason}`);
  }
  if (skipped.length) {
    console.log('skipped:', skipped.join(', '));
  }
  if (carried.length) {
    console.log(
      `⚠ carried forward from the previous sync — ${carried.length} row(s) lost their curated ` +
        `attributes / Synergy link upstream (bakery-bot): ${carried.join(', ')}`
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
