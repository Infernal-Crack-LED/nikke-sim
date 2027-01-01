# QUEUE.md — live action items (session state, AI-facing)

> Moved out of `CLAUDE.md` 2026-07-26 (owner ruling: the work queue is session state, not an
> instruction file — `CLAUDE.md` keeps durable rules + verified facts only). Every live/deferred
> TODO or "next steps" list MUST live HERE — chat is ephemeral, only files carry across sessions.
> Landed current state → `docs/STATE.md`; research threads → `docs/open-questions.md`; settled WHY
> → `docs/DECISIONS.md`; the actionable **live TODO → here**.
>
> **Hygiene (the `.claude/hooks/commit-state-hygiene.sh` nudge fires once per session on commit):**
> items below carry ONLY genuinely-open action items as short pointers into their handoff/plan docs
> — no landed-work narration (landed state → `docs/STATE.md`; settled WHY → `docs/DECISIONS.md`).
> When an item lands, DELETE it here (keep only its open follow-up clause); a done handoff →
> `CLOSED (date)` marker + **`git rm --cached` then a plain `mv`** into `docs/handoffs/closed/`
> (archiving UNTRACKS — the archives are gitignored; procedure and its failure modes in
> `docs/CONVENTIONS.md` → Doc hygiene); a fully-landed top-level `docs/*.md`
> (never a living log) → same into `docs/closed/`; a resolved question → close it in
> `docs/open-questions.md` (single U-numbering — move it to `docs/answered-questions.md` with the
> answer inline, no new A-number).
>
> **Last audited 2026-08-21** — every claim below was re-verified against the tree (branch merge
> state, file/symbol existence, test skips, doc paths). Landed narration deleted; dangling pointers
> repaired.

**PHASE: industrialize the accuracy sweep** — every owned unit within ±3% (multi-run avg) at n≥5,
fewest videos. Master plan: `docs/handoffs/2026-07-16-full-sweep-plan.md`. Dashboard:
`npx tsx scripts/board-read.ts`. **Submission intake: 0 pending** (Nikke Sim Data Submission Google
Form → `/submission-intake` → `/probe-processing` → hand-tune; this line is the tracked count).

### UPSTREAM: bakery-bot Synergy link broken since 2026-10-29 (OWNER ACTION)

- bakery-bot's `fetchSynergyDictionary` (`apps/bot/src/lib/nikke/synergy.ts`) can no longer find
  Synergy's translations bundle — it is now `translations.lite.*.js` / `translations.runtime.*.js`
  and the regex `translations\.[\w-]+\.js` misses it — so the dictionary comes back `{}`, every
  Synergy row is upserted under its Japanese name (224 junk rows like `メイデン`), and the English
  rows lose `synergy_id` + `attributes` + aliases (200 of 209). Fix the regex (and fall back to
  the persisted `nikke_name_dictionary` table on a failed scrape), let the bot's sync repair the
  rows, then delete the Japanese-keyed rows.
- Until then `src/data/sync.ts` carries the lost curated fields forward from the previous
  `characters.json` and prints every carried slug (DECISIONS 2026-12-04). Once the rows are linked
  again, the carried list should go empty on the next sync, and the five Synergy-backed entries in
  `MANUAL_RELEASE_DATES` can be removed.
- The 2026-12-04 new-unit watch run died on `OAuth session expired` — re-login the autopilot's
  Claude CLI; `bready-santa-stollen` and `quiry-blind-rudolph` are synced (simSupported false) but
  their kit-autonomy gauntlets never ran.

### KIT CODE AUDIT 2026-09-01 — open items (OWNER DECISIONS NEEDED)

Full findings + measured board impacts: `docs/kit-code-audit-2026-09-01.md`. Three board-inert
fixes already landed; everything below is FLAGGED ONLY, nothing enacted. Categorized with
per-item plans in `docs/handoffs/2026-09-04-top-dps-and-kit-gaps-remaining-work.md` (Category E).

1. ~~**`ada` + `snow-white-heavy-arms` missing `weaponSwap.sameWeapon`**~~ — **LANDED 2026-09-04**
   (owner call; DECISIONS 2026-09-04). Proposal merged, 6 red tests re-pinned/re-fixtured, board
   artifacts regenerated, verify.sh green.
2. **`mihara-bonding-chain` (#1 Fire) — two undisclosed levers with opposite signs.** The
   40-normals block drops the kit's "on a target in the Ensnaring Chains state" precondition
   (−16.22% if gated); the battle-start Restraint line is dead (≥ +4.31% if fixed). She reads
   1.076 HOT.
3. **`maiden-ice-rose` — GAME-TRUTH QUESTION:** does a "stacks up to N" buff expire per-stack or
   refresh the whole pile? Engine refreshes the pile → she holds the 10-cap, worth −10.15% at
   `maxStacks 2`. Note currently understates the shipped model 5×. Per-stack expiry needs an
   engine primitive.
4. **`cinderella-crystal-wave` (#1 Iron) — reload clamp applied at the wrong end of the kit's
   window.** Inert on the 8/12 solo cell; graded T8 0.9200 → 0.9872 (+7.31%). Proposed fix
   `"mode": "Snipe"`. Makes her hotter — needs a full board re-read.
5. **`eve` burst block ORDER worth +3.89%, and nothing anywhere guards intra-block effect order**
   (`block-order-pairs.json` is cross-BLOCK only). Roster split is 14 buff-first vs 10 nuke-first
   — a cross-cutting game-behaviour question.
6. **BATCHED: values that silently escape skill-level scaling** — `cinderella` 19.2,
   `neon-vision-eye` 35.05/45.03, `ark-ranger-black` 156.19/45.87 (wrong slot array →
   slot-scoped lookup misses), `dorothy-serendipity`'s whole `consolidation` block (no warning at
   all), and `instantReload.fraction` (structurally unannotatable, 13 overrides). All ZERO at
   10/10/10, live only in the web app's skill sliders; fixes byte-identical at max level.
7. **`cinderella` `burstSnapshotsPreFb` is a roster-wide no-op** and the override's own RESOLVE
   recipe names it as the lever — the documented remedy does not work (cause: `33c6c060`
   2026-08-13 moved `stageEnter` 30f earlier). Flag is dead code unless the owner rules for the
   pre-FB reading, which would need a new primitive.
8. **`asuka-wille` ATF residual ≈ −3.9%** (not a "short tail"), **`mana` σ gauge-gen costs a Full
   Burst** vs the always-on reading its caveat calls equivalent, **`diesel-winter-sweets`
   Intro/Highlight latch** (the two candidate readings BRACKET the shipped value),
   **`dorothy-serendipity` `pelletFraction` fed into the gauge `hitFraction`** (+41.9% weapon
   gauge), **`rapi-red-hood` `requiresPulls: 120` is always-open** (false claim of coverage).
9. **PROSE DRIFT, capture-first then delete** — `drake`'s "no real-fight recording yet" is FALSE
   and blocks reuse of in-tree probe data (highest-value); plus `neon-vision-eye`, `bready`,
   `helm`, `milk-blooming-bunny`, `scarlet-black-shadow`, `liberalio`, and stale spec-test headers
   on `ada`, `phantom`, `snow-white-heavy-arms`, `asuka-wille`, `diesel-winter-sweets`.
10. **FROM THE CROSS-FAMILY REVIEW (kimi-code/k3, CLEAN on the landed commit) — filed, not fixed:**
    - `validate-structural.ts` registers `alliesOfElementWeapon` but never checks `count`, which is
      why ark-ranger-black truncated silently. The one instance is fixed; **the defect CLASS is
      open** — require (or warn on) an explicit `count` for that target kind so "leftmost-1 by
      accident" becomes a build error. It is the only ally target that slices.
    - ~~If the `sameWeapon` proposal lands: the mid-reload swap-entry edge~~ — **LANDED
      2026-09-04**: documented uncosted at the sim.ts swap-entry site + STATE.md (gate the
      reload-cancel only if a unit's burst timing ever lands mid-reload).
    - ~~If the proposal lands: `scripts/apply-level-scale.ts` whitelist entry~~ — **DONE
      2026-09-04**: dead swha entry removed (AR→SR typo with it); `apply-level-scale.ts --check`
      and `audit-skill-scaling.ts snow-white-heavy-arms` both clean.

11. **Test-quality:** `maiden-ice-rose` M1, `ark-ranger-black` A6/A5/A7, `cinderella` G1 and
    `scarlet-black-shadow` B7 cannot discriminate what they claim to pin. Also: every per-unit
    spec runs at `ol: 'base5'` while the ranked cells are 8/12 — OL-line interactions are covered
    by the regression snapshot only.

### NEW UNITS 2026-09-03 — aigis + drake-great-villain follow-ups (OPEN)

Landed on branch `kit-autonomy-aigis-drake-great-villain` (nikke-sim) + `feat/blablalink-roster-seed`
(bakery-bot); both unpushed pending the owner. Owner review surface:
`scripts/kit-autonomy/manual-review/{aigis,drake-great-villain}.md`.

- **bakery-bot:** push + open the PR for `feat/blablalink-roster-seed` and deploy — until then the
  scheduled sync on Railway still lacks roster seeding (the local run already seeded
  `drake-great-villain` into the shared database). Optional cleanup of the three orphan
  Japanese-named rows (`アイギス`, `雪子`, `水着マルチャーナ`) that pad the sync's unmatched list; Prydwen
  tier cache has no entry for aigis / yukiko / drake-great-villain (`npm run refresh:prydwen`, local only).
- **Record first (drake-great-villain):** one focus recording counting charged-shot popups inside a
  single Full Burst — the sim pins exactly 6 at a 90 f cadence (engine convention: no swap-side release
  latency); a ~17% swing on her largest damage window. Same footage settles the 243.75% full-shot vs
  per-pellet read.
- **Engine follow-up:** `docs/engine-modeling-gaps.md` §22 — `swapEnd` trigger primitive or
  expiry-before-trigger ordering, retiring the `instantReload` workaround in her override.
- **U41** (`docs/open-questions.md`) — `casterAtkPct` resolves off the caster's static ATK; the formula
  doc says final ATK. Roster-wide; measure on aigis.
- **quiry spec re-derivation:** the same sync corrected her to Burst III / 40 s / Elysion (DECISIONS
  2026-09-03, decision 5); `scripts/tests/units/quiry.test.ts` is `describe.skip` because its fixture
  seats her as the sole Burst II. Re-derive with her as the sole Burst III (a Burst II plus a
  non-Burst-III Defender recipient), re-measure the Q3 recovery thresholds, un-skip.
- **aigis window:** the 652 f Papillon Heart durationSec drifts from "until Full Burst ends" under a
  Full-Burst extender; only matters if such a comp is graded.

### NEW UNIT 2027-01-01 — dorothy-goddess follow-up (OPEN, owner measurement)

- **Record first (dorothy-goddess, Dorothy: Goddess):** one focus recording counting her 243%-sized
  damage popups after a single burst cast — the sim ships 5 hits on each of 10 one-second activations
  (50 per cast, 12150%); every blind reviewer read 5 in total (1215%). A 10× swing on her burst damage;
  under the shipped reading she deals about half the team's damage. The same footage times the
  Expansive Armament Activated state (shipped 10 s). Owner review surface:
  `scripts/kit-autonomy/manual-review/dorothy-goddess.md`; DECISIONS 2027-01-01.

### TREASURE SKILL-LEVEL SCALING — no per-level data source (OPEN, needs investigation)

**19 units cannot scale their skill levels at all**, and it is a DATA gap, not an authoring one.
`data/skill-levels.json` holds the **base (untreasured)** kit's per-level arrays, but those
overrides model the **treasure (favorite-item)** kit, so their authored values appear nowhere in
the table and stay pinned at max level however the player sets skill levels. 70 of the 84 remaining
scaling warnings are this one cause.

Evidence (`drake`, the clean case): her table carries `11.85` / `1254` / `98.55`; her override
authors `20.09` / `3009.6` / `201.6`. The boosts are **non-uniform** — ×1.70, ×2.40, and
`maxAmmoPct 72.18` not boosted at all — so no single proportional `levelScale` anchor recovers
them, and ×2.40 is far too large to be extrapolated skill levels (her base curve steps ~57/level).
Blablalink roledata carries **no favorite-item fields whatsoever** (checked `drake`'s live
`roledata`: no `favor`/`treasure`/`item`/`equip` key), so the arrays are simply not in the source
`src/data/sync-skill-levels.ts` pulls from.

**Investigate:** (a) does another source expose treasure per-level values (the DB the favorite-item
PROSE came from — the `drake` note cites a "DB sync" that gained it; `data/sources.json`)? (b) or is
there a RULE — does a favorite item add levels, a flat bonus, or a per-line multiplier? An owner
ruling on the rule would unblock all 19 without new data. Until one lands, annotating these off a
base-kit anchor is a guess and is deliberately NOT done.

Affected: `diesel`, `drake`, `exia`, `flora`, `frima`, `helm`, `julia`, `laplace`, `milk`,
`miranda`, `moran`, `phantom`, `poli`, `privaty`, `rosanna`, `sugar`, `tove`, `viper`, `zwei`.
Full write-up: `docs/handoffs/2026-08-25-skill-level-scaling.md` §4(a). Census:
`npx tsx scripts/audit-skill-scaling.ts`; size a unit with `--sim <slug>`.

### SKILL-LEVEL SCALING — 13 residual non-treasure values (OPEN, low priority)

All CROSS-SLOT or unavailable, not simple derivations — `levelScale` anchors resolve within one
slot's table only:

- **Cross-slot** (the anchor lives in a different slot's table than the block it sits in, so it is
  inexpressible AND would scale off the wrong slot's level): `ein` skill1 `363.24` (= 4 × 90.81,
  but 90.81 is in her **skill2** table), `eve` burst `50` (her S2 Eagle Eye value copied into the
  burst by Mk2), `neon-vision-eye` skill1 `35.05`/`45.03` (S2 + burst riders), `emma-tactical-upgrade`
  burst `3.9` (an S1 value), `red-hood` burst `71.42` (an S2 rider). May indicate some of these
  blocks are filed under the wrong slot — worth a look before building cross-slot anchor support.
- **Not in any table** (datamined / kit-literal values blablalink does not parameterize):
  `ark-ranger-black` burst `156.19` + `45.87` (Transformation state), `cinderella` skill1 `19.2`,
  `cinderella-crystal-wave` skill1 `3`, `sin` burst `43.2`, `soda` burst `13`,
  `soda-twinkling-bunny` skill2 `130`.

### 🤖 AUTONOMOUS WORK QUEUE — read this INSTEAD of the pointer list below if unattended

> **Why this exists (2026-07-25).** The pointer list below is an excellent _attended_ handoff and a poor
> _autonomous_ task list: ~15 threads, most gated on recordings the run cannot obtain, owner rulings it
> cannot get. An unattended session reading it finds no unambiguous
> next action and wanders — burning a night for near-zero landed output. This queue is the opposite: a
> short, ordered list where every item is **(a) unblocked, (b) verifiable by
> a script that already exists.** Owner maintains it; keep it SHORT (≤5) and delete items as they land.
>
> **Rules for an unattended run:**
>
> 1. **Take the topmost unblocked item and finish it.** Do not survey the whole list, do not re-plan the
>    phase, do not "improve" an area you were not sent to.
> 2. **Land in committed slices.** A slice = a coherent change + its gate green (`bash scripts/verify.sh`
>    or `npx vitest run`) + a commit whose message names the premise it rests on and how it was verified.
>    Committing is encouraged and cheap (constraint 2); pushing stays owner-gated. The autonomous
>    blast-radius cap enforces this mechanically at 300 uncommitted lines.
> 3. **PRODUCTIVITY STOP.** Every ~45 min, ask: _what have I committed with a green gate?_ Two consecutive
>    checkpoints with no commit ⇒ **STOP the thread**, write findings to a handoff doc, and either move to
>    the next queue item or end the run. A night that produces one honest committed slice plus a clear
>    handoff beats a night of exploration with nothing landed.
> 4. **Reuse before you derive** (the SUFFICIENCY rule) — search for an existing labeled set before
>    generating ground truth. An unattended run is exactly where the 5-hour re-derivation happens.
> 5. **One unvalidated fact is not a mandate.** If a finding implies a broad rewrite, that is a STOP-and-
>    propose, not a green light: write the proposal, commit it, continue. Sweeps are FINDINGS-ONLY.

**QUEUE (owner-maintained; empty = do a survey pass and propose, do not invent work):**

> **Autonomous queue — empty as of 2026-08-21.** The lower-value notes below are not ordered work;
> take them only if the owner adds one to the queue. The numbered threads below stay as reference
> detail and are mostly footage-gated — do NOT start there.
>
> _Empty as of 2026-08-21 — all unblocked items landed or archived to `docs/handoffs/closed/`._
>
> Also unblocked but lower value: the clean-bin-time vs full-window denominator settlement against
> a known-ground-truth fixture (thread 2 — turns the standing MAR caveat into a measured bias
> bound).

1. **Faithfulness sweep residue** (batch docs archived 2026-08-13 in
   `docs/handoffs/closed/2026-08-10-faithfulness-batch{1..8}-findings.md`). Most items closed by
   enactment, refutation, or owner ruling (2026-08-11 M-list triage + 2026-08-13 corrections).
   Open:
   - **Held primitives** (F11 discipline — leave held): `moran` S1 DEF ▲/stack, `maxwell`
     `byFinalAtk`, `helm`'s held tag.
   - **`mint` — HELD** (M12 confirmed shipped `singing` model; solo magnitudes unanchored by
     disposition).
   - **Top-board kit-faithfulness audit (2026-08-23) — follow-ups in flight.** 45 units audited
     findings-only: `docs/kit-faithfulness-audit-2026-08-23.md`. The owner-directed follow-up
     branch landed the `fullCharge` + `selfStatus` primitives (14 units migrated,
     `asuka-wille` de-proxied) and the §6 prose-drift deletions; everything still open — the
     fullCharge roster tail, the gated primitives (status-end, consumeStatus, stack-mirror
     snapshot), `flora` `sides:2`, `mint` duet gating (HELD), `cinderella` G1, the HR→core
     measurement, the two note palimpsests — is itemized with its gate in
     `docs/handoffs/2026-08-24-kit-audit-primitive-followups.md`. **SSOT index for this thread
     plus the b3-rank validation and unmodeled-entries work, categorized with per-item plans:
     `docs/handoffs/2026-09-04-top-dps-and-kit-gaps-remaining-work.md`.**

2. **Burst-generation thread** — core steps landed 2026-08-15 (PRs #120/#121/#122 merged).
   Classification: MIXED/INCONCLUSIVE (closure 0.2579 stands after noise-corrected ceiling test,
   source-hunt fix, and symmetric-E_min analysis — all three 2026-08-16). Application-gauge engine
   landed 2026-08-16 (owner rulings ×3). `anis-star` carve-out removal enacted 2026-08-16 (PR #125
   merged). Opening-window timing promoted to owner ruling 2026-08-16 (DECISIONS). The
   iron-sweep (run G) residual is CLOSED by owner ruling 2026-08-21 (accepted fight jitter —
   verified at generation-rate parity on footage; the fight stays off the FB-count sheet;
   DECISIONS). The `anis-star` magnitude anomaly was enacted 2026-08-18 as `baseGaugeProb: 0.25`
   (DECISIONS); U28's surviving divisor half is in open-questions U28. Open:
   - **Clean-bin-time vs full-window denominator validation — PARTIALLY LANDED.**
     `fbDuration` now requires/defaults to a pinned `estimator` (`paint` for calibrated controls),
     and `validateCleanBinDenominator` in `scripts/probe/fill-trace-compare.ts` compares both
     denominators against an independently known true rate, flagging biased clean-sets or a
     full-window denominator that is closer to truth. Still pending: run the validator against a
     real fixture with known ground truth (solo anchor / ammo-counter count) to turn the standing
     MAR caveat into a measured bias bound. Note: the full-window denominator remains
     estimator-conditional — C7's bridge-vs-activity ratios run OPPOSITE on the two arms (0.757 vs
     1.357), so the estimator's behaviour has no mechanism.
   - **Probe tooling — `read-ammo.ts`** reads 0/851 frames on text-label HUD ("AMMO / NNN") —
     needs a text-label digit reader path.
   - **`scan.ts` `--debug-dir` (~line 184)** has the bare-flag-silently-skipped pattern fixed
     for `--fixture-out`; left alone because absence is genuinely optional — owner call.
   - **`ein` U8 0.7× team residual** — findings-only (N2); stage1→2 real 33f/32f vs modeled 30f
     (runs AGAINST the gap).

3. **`takina`'s residual is now BIGGER and unexplained — 0.579 COLD, n=1.** The 2026-08-12 swap
   economy landing (DECISIONS) made her colder, not warmer: the faithful custom weapon fires 12
   uncharged shots where the old estimate fired 7 that inherited her SR ×2.5 `chargeMultiplier`.
   Her swap window is therefore ruled OUT as the explanation. The largest remaining ⚑ in her file is
   the **S2 uptime-average** — `damageTakenPct` 3.36 = 10.09 × 5/15 and ally `trueDamagePct` 93.66 =
   140.49 × 10/15 — where the **15s cooldown is now OWNER-CONFIRMED by in-game test (2026-08-17)**.
   The community-sourced value was correct, so the S2-CD hypothesis is REFUTED — the 0.579 cold
   residual must have a different source. She has ONE recorded fight (PG iron sweep), so further
   diagnosis needs footage before anything is changed — evidence-proportionality, not a re-fit.
   _(Body restored 2026-08-13: nine lines were dropped from this item by the archive commit
   `80c9f041`; recovered verbatim from `d3314ca3`.)_

4. **`neon-blue-ocean` (nbo) ⚑3 — is her swapped burst weapon MULTI-HIT? One recording settles it.**
   The cadence landing itself is SHIPPED (merged as PR #126, 2026-08-16; cross-family
   `/code-review` verdict FIX-BEFORE-MERGE → all 3 FIX findings addressed pre-merge; landing
   record archived to `docs/handoffs/closed/2026-08-16-nbo-swap-cadence-landing.md`).
   The cadence half landed 2026-08-16 (DECISIONS): her burst weapon fires at its datamined 1.5
   shots/s, not her MG wind-up ladder, and the engine's `swapLeavesMgLadder` gate makes a swap
   cadence readable on an MG-base unit at all. What that exposed is the open part: at 1.5 shots/s a
   lone 33%-of-final-ATK shot is LESS throughput than simply holding her MG, so her burst currently
   COSTS her damage — implausible for a burst skill, and pinned in that direction on purpose by
   `scripts/tests/units/neon-blue-ocean.test.ts` (N3) so a fix has to flip it deliberately. Likely
   resolution: the swapped weapon fires several hits per pull (90 rpm is exactly the SG class rate,
   and an SG-shaped 10-pellet reading lands her near her own base-MG throughput). NOT enactable
   from the tree — shot `1001402`'s spec does not ship in `characters.json`, so `weapon: 'SG'` /
   `pelletCount` would be a second inference on top of the first. Corroborating signal that
   something is still missing in the "too weak" direction: after the cadence landing the community
   comparison reads Δ **+5 / +7** (sim ranks her slightly BELOW the community lists), where it read
   −47 / −50 before. **RECIPE:** one isolated nbo-solo scope-lock recording — count rounds fired
   inside a single 7s burst window and watch the ammo counter. That settles cadence, hits-per-pull
   and belt size in one go. Sizing arm: `npx tsx scripts/battery/nbo-swap-cadence-ab.ts`.
   **AWAITING FOOTAGE** (owner does not own nbo; requested from a friend, 2026-08-17).

5. **Shortfall explainer — offer the non-OL hint on undiagnosed shortfalls too** (code-review
   FOLLOW-UP, kimi-code/k3 CLEAN verdict,
   `scratchpad/gates/2026-08-25-roster-shortfall/result.json`). The "Include Non-OL Units"
   counterfactual in `computeRosterShortfall` (web/src/App.tsx) is gated on
   `reasons.length` — when `diagnoseTeamShortfall` returns `[]` (its documented per-dimension
   blind spot: cross-dimension binds, illegal pin sets, the mint+prika / naga-shielder
   constraints), the generic "don't combine" message renders and the most actionable hint is
   silently skipped. Fix shape per reviewer: run the widened-pool counterfactual anyway (diagnose
   - ideally `canFormLegalTeam` on the widened leftover) and surface the hint when it clears.
