// ADAPTED copy of the S5 blind test (claude-opus-5) — driver edits marked ADAPTED; assertions verbatim.
import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../../../src/types.js';
import {
  controlComp,
  runComp,
  totals,
  unitOf,
  withPatchedOverride,
} from '../lib/harness.js';

/**
 * dorothy-goddess - SMG / Water / Supporter / Burst II - BLIND kit-spec test.
 * Written from the kit prose alone (no sight of the driver's override, tests or reasoning).
 *
 * KIT, structurally:
 *   S1-a  battleStart, self: Hit Rate +22.37%, ATK +30%, Max HP +30%, all 'continuously',
 *         plus a damage-type conversion to Elemental Advantage vs Wind Code enemies
 *         (a conversion, NOT an elemental-advantage DAMAGE buff - taxonomy 8).
 *   S1-b  only while in the Expansive Armament Activated state, all allies:
 *         ATK +80% OF THE SKILL USER'S ATK -> a caster-scaled FLAT add (casterAtkPct),
 *         which the harness re-emits as a flat ATK number, not as the raw 80.
 *   S2-a  every 10 sec, all allies: an excess-healing store (unmodelable - no HP pool) and
 *         'Restores HP ... every second for 5 sec' -> one heal with ticks:5, intervalSec:1.
 *   S2-b  every 20 sec: rebuild destroyed cover (no cover model in v1).
 *   BURST self: enter Expansive Armament; Attack Damage +40% for 10 sec (self, unremovable);
 *         every 1 sec, 1 random enemy, 243% of final ATK, 5 times.
 *   BURST allies: Attack Damage +50% for 15 sec.
 *
 * FIXTURE NOTE - the load-bearing one. controlComp pins liter(B1) / crown(B2) / carry / helm(B3).
 * dorothy-goddess is BURST II, so the fixed B2 (crown) wins stage 2 on slot order and the carry
 * would never cast her own burst: every burst assertion would be silently vacuous. Every run below
 * therefore patches her IN-MEMORY override with a burstFirst effect so she takes the first eligible
 * stage-2 burst; the chain still completes through the fixed B3, so Full Burst still occurs. The
 * cast count is re-derived per run from her own self-only Attack Damage +40% applications - never
 * assumed - and asserted > 1, so a fixture that still fails to let her cast fails LOUDLY.
 *
 * Counterfactual discipline: stat-buff removals do not change impact counts, so they cannot move
 * burst gauge and teammates stay byte-identical; the 243% rider removal DOES change gauge (5 fewer
 * skill-damage impacts per cast), so nothing here asserts cross-unit identity against that run.
 */

const SLUG = 'dorothy-goddess';
const SLOTS = ['skill1', 'skill2', 'burst'];
const COMP_SIZE = 4; // liter / crown / carry / helm

type Pred = (e: any) => boolean;
interface Run {
  res: any;
  events: any[];
}

// ---------- override surgery (in-memory clones only; committed JSON untouched) ----------

function blocksOf(ov: any): any[] {
  const out: any[] = [];
  for (const s of SLOTS) {
    if (!Array.isArray(ov[s])) throw new Error(SLUG + ': override.' + s + ' is not an array');
    for (const b of ov[s]) out.push(b);
  }
  return out;
}

function blockWith(ov: any, pred: Pred): any {
  const hit = blocksOf(ov).filter((b) => Array.isArray(b.effects) && b.effects.some(pred));
  if (hit.length === 0) {
    throw new Error(SLUG + ': no block carries the expected effect - kit line dropped or folded?');
  }
  return hit[0];
}

function effectWith(ov: any, pred: Pred): any {
  return blockWith(ov, pred).effects.find(pred);
}

function dropEffects(ov: any, pred: Pred): void {
  let removed = 0;
  for (const b of blocksOf(ov)) {
    const before = b.effects.length;
    b.effects = b.effects.filter((e: any) => !pred(e));
    removed += before - b.effects.length;
  }
  if (removed === 0) {
    throw new Error(SLUG + ': counterfactual removed nothing - predicate matched no effect');
  }
}

function addBurstFirst(ov: any): void {
  ov.skill1.push({
    slot: 'skill1',
    trigger: { kind: 'passive' },
    target: { kind: 'self' },
    effects: [{ kind: 'burstFirst' }],
  });
}

function patched(extra: (ov: any) => void = () => {}): any {
  return withPatchedOverride(SLUG, (ov: any) => {
    void addBurstFirst; // ADAPTED: invented effect kind not applied (see run())
    extra(ov);
  });
}

function run(extra: (ov: any) => void = () => {}): Run {
  const events: any[] = [];
  const cfg: any = controlComp(SLUG, true);
  // ADAPTED (driver, mechanical): onEvent belongs under CompOptions.cfg, not the root.
  cfg.cfg = {
    onEvent: (ev: SimEvent) => {
      events.push(ev as any);
    },
  };
  // ADAPTED (driver, fixture): the invented `burstFirst` effect does not exist in the schema (the
  // engine ignores it), so she still lost stage 2 to crown. The blind author's stated intent —
  // "she takes the first eligible stage-2 burst" — is realised by seating her AHEAD of crown
  // (first-ready → slot order): liter / dorothy-goddess / crown / helm.
  cfg.slugs = ['liter', SLUG, 'crown', 'helm'];
  cfg.overrides = Object.assign({}, cfg.overrides || {}, { [SLUG]: patched(extra) });
  const res = runComp(cfg);
  // ADAPTED (driver, mechanical): the result row exposes no events[]; attach her event stream.
  (unitOf(res, SLUG) as any).events = events.filter((e) => e.slug === SLUG);
  return { res, events };
}

// ---------- effect predicates ----------

const IS_HITRATE: Pred = (e) => e.kind === 'buff' && e.stat === 'hitRatePct';
const IS_S1_ATK: Pred = (e) => e.kind === 'buff' && e.stat === 'atkPct' && Math.abs(e.value - 30) < 0.05;
const IS_MAXHP: Pred = (e) =>
  e.kind === 'buff' &&
  ['targetMaxHpPct', 'casterMaxHpPct', 'maxHpPct', 'highestAllyMaxHpPct'].indexOf(e.stat) >= 0;
const IS_ARM_ATK: Pred = (e) =>
  e.kind === 'buff' &&
  ['casterAtkPct', 'highestAllyAtkPct'].indexOf(e.stat) >= 0 &&
  Math.abs(e.value - 80) < 0.05;
const IS_AD40: Pred = (e) =>
  e.kind === 'buff' && e.stat === 'attackDamagePct' && Math.abs(e.value - 40) < 0.05;
const IS_AD50: Pred = (e) =>
  e.kind === 'buff' && e.stat === 'attackDamagePct' && Math.abs(e.value - 50) < 0.05;
const IS_HEAL: Pred = (e) => e.kind === 'heal';
// broad on purpose: the 5x243% line could be authored as a dot, 5 flatDamage effects or a fold
const IS_BURST_DMG: Pred = (e) =>
  ['flatDamage', 'dot', 'hitRepeat', 'storedHit', 'stackedNuke'].indexOf(e.kind) >= 0;

function ungateArmament(ov: any): void {
  const b = blockWith(ov, IS_ARM_ATK);
  for (const g of [
    'requiresSelfStatus',
    'requiresTargetStatus',
    'ownBurstGate',
    'resourceGate',
    'fbGate',
    'swapGate',
    'everyN',
    'everyNOffset',
    'mode',
  ]) {
    delete b[g];
  }
  b.trigger = { kind: 'battleStart' };
  for (const e of b.effects) if (e.kind === 'buff') delete e.durationSec;
}

// ---------- event / result helpers ----------

function applies(r: Run, pred: Pred): any[] {
  // ADAPTED (driver, mechanical): the IS_* predicates test the OVERRIDE effect shape (kind 'buff'),
  // but here they are applied to buffApply EVENTS — present the event to them as a buff.
  return r.events.filter((e) => e.kind === 'buffApply' && pred({ ...e, kind: 'buff' }));
}

function selfIdx(r: Run): number {
  const e = r.events.find(
    (ev) => ev.kind === 'buffApply' && ev.stat === 'hitRatePct' && ev.targetSlug === SLUG,
  );
  if (!e) throw new Error(SLUG + ': no hitRatePct self-apply - S1 Hit Rate line missing?');
  return e.casterIdx;
}

function burstHits(res: any): any[] {
  const row: any = unitOf(res, SLUG);
  if (!Array.isArray(row.events)) throw new Error(SLUG + ': result row exposes no events[]');
  return row.events.filter((e: any) => e.kind === 'damage' && e.srcSlot === 'burst');
}

function teammates(res: any): Record<string, number> {
  const t: any = totals(res);
  const out: Record<string, number> = {};
  for (const k of Object.keys(t)) if (k !== SLUG) out[k] = t[k];
  return out;
}

function teamTotal(res: any): number {
  const t: any = totals(res);
  return Object.keys(t).reduce((a, k) => a + t[k], 0);
}

// ---------- hoisted runs (10 x 180s sims) ----------

const OV = withPatchedOverride(SLUG, () => {}); // committed shape, for structural inspection

const R_BASE = run();
const R_NO_HR = run((ov) => dropEffects(ov, IS_HITRATE));
const R_NO_ATK30 = run((ov) => dropEffects(ov, IS_S1_ATK));
const R_NO_MAXHP = run((ov) => dropEffects(ov, IS_MAXHP));
const R_ARM_PERMANENT = run(ungateArmament);
const R_NO_ARM = run((ov) => dropEffects(ov, IS_ARM_ATK));
const R_NO_AD40 = run((ov) => dropEffects(ov, IS_AD40));
const R_NO_AD50 = run((ov) => dropEffects(ov, IS_AD50));
const R_NO_RIDER = run((ov) => dropEffects(ov, IS_BURST_DMG));
const R_NO_HEAL = run((ov) => dropEffects(ov, IS_HEAL));

const IDX = selfIdx(R_BASE);
const AD40 = applies(R_BASE, (e) => IS_AD40(e) && e.casterIdx === IDX);
const CASTS = AD40.length;

describe('dorothy-goddess - fixture sanity', () => {
  it('actually casts her own Burst II in the fixture (non-vacuity for every burst group)', () => {
    // Without the burstFirst patch the fixed B2 wins stage 2 and CASTS would be 0, turning every
    // burst assertion green-by-emptiness. This is the guard that makes the rest meaningful.
    expect(CASTS).toBeGreaterThan(1);
  });

  it('the fixture reaches Full Burst, so FB-by-timing claims are exercised', () => {
    expect(R_BASE.events.filter((e) => e.kind === 'fullBurstStart').length).toBeGreaterThan(1);
  });
});

describe('dorothy-goddess S1-a - battle-start self stats', () => {
  it('Hit Rate +22.37% is granted to HERSELF ONLY (scope: self, not allies)', () => {
    const hr = applies(R_BASE, (e) => e.stat === 'hitRatePct' && e.casterIdx === IDX);
    expect(hr.length).toBeGreaterThan(0);
    // nearest-wrong: target allies -> a second targetSlug appears here
    expect(Array.from(new Set(hr.map((e) => e.targetSlug)))).toEqual([SLUG]);
    expect(Math.abs(hr[0].value - 22.37)).toBeLessThan(0.05);
  });

  it('Hit Rate is LIVE (core-hit lift), not a parked inert stat', () => {
    // nearest-wrong: authored but never consumed / authored as 0 -> these totals would match.
    expect(totals(R_BASE.res)[SLUG]).toBeGreaterThan(totals(R_NO_HR.res)[SLUG]);
  });

  it('ATK +30% is self-scoped and does not leak into the ally grant', () => {
    const a30 = applies(R_BASE, (e) => IS_S1_ATK(e) && e.casterIdx === IDX);
    expect(a30.length).toBeGreaterThan(0);
    expect(Array.from(new Set(a30.map((e) => e.targetSlug)))).toEqual([SLUG]);
    // her own damage moves...
    expect(totals(R_BASE.res)[SLUG]).toBeGreaterThan(totals(R_NO_ATK30.res)[SLUG]);
    // ...and nobody else's does: casterAtkPct resolves off STATIC ATK, so her own % buffs must not
    // propagate through the Expansive Armament grant. Nearest-wrong (target allies, or a live-ATK
    // basis for the grant) moves teammates here.
    expect(teammates(R_NO_ATK30.res)).toEqual(teammates(R_BASE.res));
  });

  it('Max HP +30% is modeled, self-scoped, and offensively inert', () => {
    const hp = applies(
      R_BASE,
      (e) =>
        ['maxHpFlat', 'targetMaxHpPct', 'maxHpPct'].indexOf(e.stat) >= 0 && e.casterIdx === IDX,
    );
    expect(hp.length).toBeGreaterThan(0);
    expect(Array.from(new Set(hp.map((e) => e.targetSlug)))).toEqual([SLUG]);
    expect(hp[0].value).toBeGreaterThan(0); // flat-resolved, not the raw 30
    // she carries no HP->ATK scaler, so removing it must move NOTHING (kept for a future consumer)
    expect(totals(R_NO_MAXHP.res)).toEqual(totals(R_BASE.res));
  });

  it('the Wind-Code line is a damage-type CONVERSION, not an elemental-damage buff', () => {
    const adv = blocksOf(OV)
      .reduce((acc: any[], b: any) => acc.concat(b.effects), [])
      .filter((e: any) => e.kind === 'advantageVs');
    expect(adv.length).toBe(1);
    expect(adv[0].element).toBe('Wind');
    // nearest-wrong (taxonomy 8): encoding it as elemAdvantageDamagePct, which would inflate her
    // damage against the fixture's Fire boss where the kit line does nothing at all.
    expect(
      applies(R_BASE, (e) => e.stat === 'elemAdvantageDamagePct' && e.casterIdx === IDX),
    ).toHaveLength(0);
  });
});

describe('dorothy-goddess S1-b - Expansive Armament ally ATK', () => {
  it('grants a CASTER-scaled FLAT ATK add to all four allies, self included', () => {
    const arm = applies(R_BASE, (e) => e.stat === 'casterAtkPct' && e.casterIdx === IDX);
    expect(arm.length).toBeGreaterThan(0);
    expect(new Set(arm.map((e) => e.targetSlug)).size).toBe(COMP_SIZE);
    expect(arm.some((e) => e.targetSlug === SLUG)).toBe(true); // 'all allies' includes self
    const v = arm[0].value;
    expect(arm.every((e) => e.value === v)).toBe(true); // uniform caster-scaled snapshot
    // nearest-wrong: atkPct 80 (scales each TARGET'S own ATK). That emits stat atkPct with the raw
    // 80; the faithful reading emits a flat ATK number under casterAtkPct.
    expect(v).not.toBe(80);
    expect(v).toBeGreaterThan(500);
    expect(
      applies(R_BASE, (e) => e.stat === 'atkPct' && Math.abs(e.value - 80) < 0.05 && e.casterIdx === IDX),
    ).toHaveLength(0);
  });

  it('the grant is GATED on the Expansive Armament window, not permanent', () => {
    const arm = applies(R_BASE, (e) => e.stat === 'casterAtkPct' && e.casterIdx === IDX);
    // permanent-from-battle-start would apply once per ally (4 events) and never again;
    // a dead gate would apply 0. Both fail here.
    expect(arm.length).toBeGreaterThan(COMP_SIZE);
    // and removing the gate OVER-CREDITS: strictly more team damage with ~100% uptime.
    expect(teamTotal(R_ARM_PERMANENT.res)).toBeGreaterThan(teamTotal(R_BASE.res));
  });

  it('the grant is load-bearing for the team (inactive case is real)', () => {
    expect(teamTotal(R_NO_ARM.res)).toBeLessThan(teamTotal(R_BASE.res));
  });
});

describe('dorothy-goddess S2 - heal', () => {
  it('is a 5-tick, 1-sec-interval heal on a 10-sec interval trigger to all allies', () => {
    // Durations/ticks of a heal are not observable in the event log (there is no heal/recovery
    // event kind), so the tick shape is validated by inspection; the tandem effect below is the
    // behavioural half.
    const blk = blockWith(OV, IS_HEAL);
    const heal = effectWith(OV, IS_HEAL);
    expect(blk.slot).toBe('skill2');
    expect(blk.trigger.kind).toBe('interval');
    expect(blk.trigger.sec).toBe(10);
    expect(blk.target.kind).toBe('allies');
    expect(blk.target.excludeSelf).toBeFalsy();
    expect(heal.ticks).toBe(5); // nearest-wrong: a single instant heal (ticks omitted/1)
    expect(heal.intervalSec === undefined ? 1 : heal.intervalSec).toBe(1);
  });

  it('drives teammate on-recovery consumers (taxonomy 4 - never inert on isolation)', () => {
    // The only difference between these runs is her heal, and a heal deals no damage and generates
    // no gauge, so any drop in OTHER units' buff applications is her heal firing their recovery
    // triggers. Nearest-wrong: dropping the heal as 'no HP pool, inert' -> these are equal.
    const others = (r: Run) =>
      r.events.filter((e) => e.kind === 'buffApply' && e.casterIdx !== IDX && e.casterIdx !== null)
        .length;
    expect(others(R_NO_HEAL)).toBeLessThan(others(R_BASE));
  });

  it.skip('stores excess healing up to 25% of max HP, 4 stacks - GAP: no HP pool and no excess-healing primitive; belongs in unmodeled', () => {});

  it.skip('rebuilds destroyed cover at 100% HP - GAP: no cover model in v1; belongs in unmodeled', () => {});
});

describe('dorothy-goddess burst', () => {
  it('self Attack Damage +40%/10s is self-only; team +50%/15s hits all four', () => {
    expect(Array.from(new Set(AD40.map((e) => e.targetSlug)))).toEqual([SLUG]);
    const ad50 = applies(R_BASE, (e) => IS_AD50(e) && e.casterIdx === IDX);
    expect(new Set(ad50.map((e) => e.targetSlug)).size).toBe(COMP_SIZE);
    // nearest-wrong: excludeSelf on the team block, or folding 40+50 into one 90 -> count breaks
    expect(ad50.length).toBe(COMP_SIZE * CASTS);
  });

  it('the two Attack Damage windows are 10s and 15s (no buffRemove on natural lapse)', () => {
    // Both blocks fire on the same burst cast, so their expiresFrame delta IS the duration delta:
    // 15s - 10s = 300 frames. Nearest-wrong: one shared duration -> delta 0.
    const selfAd50 = applies(
      R_BASE,
      (e) => IS_AD50(e) && e.casterIdx === IDX && e.targetSlug === SLUG,
    );
    expect(selfAd50.length).toBe(CASTS);
    for (let i = 0; i < CASTS; i++) {
      expect(Math.abs(selfAd50[i].expiresFrame - AD40[i].expiresFrame - 300)).toBeLessThanOrEqual(2);
    }
  });

  it('Effect 2 lands exactly 5 rider hits per cast, no range bonus, FB by timing', () => {
    const hits = burstHits(R_BASE.res);
    // nearest-wrong A: one folded 1215% hit -> CASTS hits.
    // nearest-wrong B: a continuous dot re-instanced per cast (taxonomy 5) -> far more than 5.
    expect(hits.length).toBe(5 * CASTS);
    // riders are force-set no-range (taxonomy 9)
    expect(hits.every((h) => !h.rangeApplied)).toBe(true);
    // 'every 1 sec ... 5 times' spans the Full Burst window, so FB is taken BY TIMING; a blanket
    // noFb:true (the instant burst-cast exemption, misapplied to a periodic rider) fails here.
    expect(hits.some((h) => h.inFullBurst)).toBe(true);
  });

  it('the rider is her ONLY burst-bucket damage and is load-bearing', () => {
    expect(burstHits(R_NO_RIDER.res).length).toBe(0);
    expect(totals(R_NO_RIDER.res)[SLUG]).toBeLessThan(totals(R_BASE.res)[SLUG]);
  });

  it('the self 40% moves only her own damage', () => {
    expect(totals(R_NO_AD40.res)[SLUG]).toBeLessThan(totals(R_BASE.res)[SLUG]);
    expect(teammates(R_NO_AD40.res)).toEqual(teammates(R_BASE.res));
  });

  it('the ally 50% moves every damage-dealing teammate AND herself', () => {
    const base = teammates(R_BASE.res);
    let moved = 0;
    for (const slug of Object.keys(base)) {
      if (base[slug] > 0) {
        expect(totals(R_NO_AD50.res)[slug]).toBeLessThan(base[slug]);
        moved++;
      }
    }
    expect(moved).toBeGreaterThan(0); // non-vacuity: at least one damaging teammate exists
    expect(totals(R_NO_AD50.res)[SLUG]).toBeLessThan(totals(R_BASE.res)[SLUG]);
  });
});

describe('dorothy-goddess - hygiene', () => {
  it('applies no stats beyond her five buff lines', () => {
    const allowed = [
      'atkPct',
      'attackDamagePct',
      'casterAtkPct',
      'hitRatePct',
      'maxHpFlat',
      'maxHpPct',
      'targetMaxHpPct',
    ];
    const seen = Array.from(
      new Set(
        R_BASE.events
          .filter((e) => e.kind === 'buffApply' && e.casterIdx === IDX)
          .map((e) => e.stat),
      ),
    ).sort();
    for (const s of seen) expect(allowed).toContain(s);
  });

  it.skip('Wind-Code conversion yields x1.10 against a Wind boss - GAP: controlComp pins a Fire boss and the harness exposes no documented lever to set the boss element, so only the inert case is testable here', () => {});
});
