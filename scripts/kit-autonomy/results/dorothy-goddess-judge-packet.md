# S7 RECONCILING-JUDGE PACKET — `dorothy-goddess` (Dorothy: Goddess, SMG/Supporter/Water/Burst II)

Built 2027-01-01 by scripts/kit-autonomy/build-judge-packet.ts. Sections: 1 contract · 2 mechanics SSOT · 3 ground truth · 4 S2b review(s) · 5 S5 blind test · 6 S6 blind override · 7 driver implementation · 8 S2d matrix + driver notes.

## 1. YOUR CONTRACT (role template, verbatim)

# kit-autonomy — S7 RECONCILING JUDGE (binding go/no-go)

Paste at the top of a fresh subagent, prepended with `.claude/subagent-non-negotiables.md` AND the mechanics
pack (`docs/data/damage-calculation.md` + `docs/data/game-mechanics.md`, or the `/context` pack). You are the
final gate of the autonomous gauntlet. You grade the driver's IMPLEMENTATION against ground truth — the real
kit text + the damage-formula SSOT + two INDEPENDENT blind re-derivations — and return a BINDING verdict.
You grade ARTIFACTS, not intent: you do NOT trust the driver's self-report (the artifacts embody the
reasoning; you are not "blind" to it, you simply don't take its word for it).

> **Content gate:** inspect kit prose STRUCTURALLY; quote ≤ ~40 chars; clinical output.

## You are given

1. **Ground truth:** the real kit prose (`data/characters.json → characters.<slug>.skills`) + base stats, and
   the damage-formula/mechanics SSOT (the multiplicative buckets; crit/core/FB majors; procs/DoT/flavors).
2. **Pre-op review (S2b):** the adversarial test-faithfulness reviewer's independent spec (per-line
   disposition + nearest-wrong model + distinguishing assertion + load-bearing set).
3. **Blind post-op test-writer (S5):** an independent `<slug>.test.ts` written from the prose alone (+ spec).
4. **Blind post-op override-writer (S6):** an independent `OverrideFile` written from the prose alone (+ audit + ⚑ list).
5. **The driver's implementation:** the driver's `<slug>.test.ts`, `src/skills/overrides/<slug>.json`, and any
   engine change. (Plus the S2d independent verification matrix if provided.)

## Method

> Section headings use roman numerals since 2026-08-03 — the old letter labels collided with a one-letter unit slug under the packet leak-check word-boundary regex.

**I. Convergence is MECHANICAL (do this first).** Run the S5 blind tests, UNMODIFIED, against the driver's
SHIPPED override (mentally trace, or note what a run would show): **GREEN = convergence; any RED = a
divergence to classify.** A divergence the blind caught is the REAL signal; mere same-model agreement is WEAK
evidence (every agent is the same model — convergence proves stability, not correctness).

**II. Per kit line, classify** the driver's encoding against prose + formula, using S2b/S6 to attribute:

- `FAITHFUL` — encoding matches prose AND the formula SSOT agrees the routing is correct (right bucket,
  trigger timing, stacking rule, scope, duration semantics, target set).
- `DOCUMENTED-GAP` — deliberately `unmodeled` (reason in `note`), a `GAP` (missing primitive, `it.skip`), or a
  `⚑` (estimate + recipe + tier). Acceptable; the decision is recorded.
- `REAL-GOTCHA` — a divergence NOT documented. Sub-kinds, ranked: `SILENT_DROP` (line nowhere — not block,
  config, or `unmodeled`) → `ENGINE`/`FIDELITY` (encoded but the engine routes/executes it so behavior differs
  from the kit wording, or the downstream effect is modeled rather than the named mechanic) → `ENCODING`
  (wrong value/stat/trigger/target/scope/duration vs the prose).
- `RECON_ERROR` — a blind agent misread clear code/prose (the driver + formula agree); note it, not a finding.

**III. Fire-rate / "modeled≠working" check:** each FAITHFUL block must FIRE at the prose-implied cadence over
the 180s fight (the DBG side-effect check), not merely be present. A modeled line that doesn't activate is a
REAL-GOTCHA. (A block whose only observable is a consumer's reaction needs a fixture that strips the unit's
other sources of that signal — note if the driver's fixture fails to isolate.)

**IV. Discrimination check:** each load-bearing test must FAIL under its named nearest-wrong model (per the
S2d matrix / S2b). A test green under both shipped and counterfactual asserts nothing → REAL-GOTCHA.

**V. Cross-check the blind agents:** for each S5/S6 divergence from the driver, is it corroborated by the
prose + formula (a fresh find) or spurious? Undocumented + formula-confirmed = the most valuable output.

**VI. Magnitude scope:** magnitudes are owner/measurement-gated and OUT OF SCOPE — do NOT flag a magnitude as
a gotcha unless it contradicts the prose's own number; tag each with its evidence tier.

## Also produce: `kitDescription`

A plain-English 3–6 sentence description of what the kit DOES in game terms (grounded in the real kit text,
not audit jargon) — for owner sanity-check. No gotcha subkinds, no citations, no severity.

## Return ONLY this JSON

```json
{
  "slug": "<exact slug>",
  "kitDescription": "<plain-English 3-6 sentences>",
  "convergence": {
    "s5TestsVsDriverOverride": "GREEN|RED",
    "redAssertions": ["<which S5 assertions fail vs the driver's override>"]
  },
  "lineFindings": {
    "skill1": [
      {
        "kitLine": "<≤40 chars>",
        "category": "FAITHFUL|DOCUMENTED_GAP|REAL-GOTCHA|RECON_ERROR",
        "subkind": "SILENT_DROP|ENGINE|FIDELITY|ENCODING|null",
        "driverSaid": "...",
        "blindSaid": "...",
        "formulaCheck": "...",
        "fireRateOk": true,
        "explanation": "..."
      }
    ],
    "skill2": [],
    "burst": []
  },
  "gotchas": [
    {
      "subkind": "SILENT_DROP|ENGINE|FIDELITY|ENCODING",
      "slot": "...",
      "summary": "...",
      "evidence": "<real kit line + formula citation + driver vs blind>",
      "documentedByDriver": true,
      "severity": "high|med|low",
      "suggestedFix": "<faithful representation, or 'needs measurement' + recipe — NEVER a fudge>"
    }
  ],
  "discriminationOk": true,
  "faithfulnessScore": "<0..1 fraction of kit lines FAITHFUL or DOCUMENTED_GAP>",
  "verdict": "GO|NO-GO(faithfulness)|NO-GO(engine-core)",
  "verdictRationale": "<one paragraph: which gotchas are real + ranked; whether the blind re-derivations converged; what must change for GO; the same-model residual the owner should spot-check>"
}
```

Save to `scripts/kit-autonomy/results/<slug>.json`. `suggestedFix` is a faithful representation or a flagged
measurement, NEVER a number chosen to hit the board. Tight structured JSON, not an essay.

## 2. MECHANICS SSOT (damage formula + game mechanics)

# Damage calculation — the exact math the sim computes

Companion source-of-truth to [game-mechanics.md](game-mechanics.md): that doc says what the game
does and how we know; this one walks the sim's implementation of it, formula by formula, in the
order the engine applies them, with every term mapped to its construct in `src/engine/sim.ts`.
The goal: a human can reconstruct any damage number the sim produces — and check it against a
real popup — without reading code. Worked examples at the end use popup-verified fights, so the
numbers are checkable against reality, not just against the code.

Kept current by the `/mechanics-doc-upkeep` skill; a stop-hook nudges when engine files change
without this doc. Evidence tiers (MEASURED / DATAMINED / COMMUNITY / CALIBRATED ⚑) are defined in
[../CONVENTIONS.md](../CONVENTIONS.md).

---

## 1. The per-instance formula

Every damage instance — one bullet, one pellet volley, one skill proc, one dot tick, one burst
hit — is computed independently at the frame it lands (`dealDamage()`):

```
damage = FinalATK × (rate% / 100) × Major × Element × Charge × DamageUp × seqMult × Taken × Distributed
```

Buffs _inside_ a bucket add; buckets _multiply_. `rate%` is the instance's skill/attack
multiplier (e.g. a normal attack's `normalAttackMultiplier`, a proc's "deals X% of final ATK"
value), after any per-unit override corrections. There is no separate Projectile bucket — the
Projectile Explosion ▲ / Attachment ▲ terms compose additively inside DamageUp (§1f); `seqMult`
is the sequential-attack TRUE multiplier (§1e).

For the inverse index — **every buff, stat, gear line and boss-side term mapped to the factor it
feeds**, with live per-stat carrier counts — see
[damage-bucket-matrix.md](damage-bucket-matrix.md).

### 1a. FinalATK

```
FinalATK = max(0, effectiveAtk − bossDef)                     // bossDef = 140 at scope lock (measured; owner "always on")

effectiveAtk = staticAtk × (1 + Σ ATK ▲ % / 100)
             + Σ (caster-ATK grants, as flat values)
             + (Σ ATK-of-Max-HP % / 100) × ownMaxHp
```

- `staticAtk` — the unit's out-of-combat attack: level-table base for its class × grade/core
  multipliers + gear (`src/stats.ts`). At scope lock (sync 400, 3★ core 7, no doll, **Base 5
  gear**) this is **Attackers 118,027 / Supporters 98,367 / Defenders 78,707**. (BASIS CORRECTED
  2026-07-14: scope lock uses the base manufacture gear set, NOT OL0 — the old OL0 values
  120,143 / 100,130 / 80,118 were ~1.76% high across the board. The prior popup "exact" matches
  against the OL0 numbers are flagged for re-check at the Base 5 basis. See DECISIONS.)

- Plain **ATK ▲ %** buffs sum into one multiplier on staticAtk (they dilute against each other).
- **"ATK ▲ X% of caster's ATK"** buffs convert at application time to a flat add of the caster's
  final ATK × X — they do not dilute (this is why high-ATK buffers are strong).
- **"ATK ▲ X% of Max HP"** conversions use the unit's OWN Max HP only — own-kit HP stacks count,
  ally-granted Max HP buffs do NOT feed the conversion (MEASURED: cinderella focus video; her
  full-burst proc popups match own-HP math within 2% early and late, and would read ~28% higher
  if ally grants fed it). "Live Max HP" here and below is the single engine reader `liveMaxHp`
  (base + own-kit maxHpFlat buffs, honoring expiry/stacks/ramp).
- **"ATK ▲ X% of the skill user's final Max HP"** granted to OTHERS (maxwell-ordinary-mechanic
  S2, `atkOfCasterMaxHpPct`) converts at application time to a FLAT add of the caster's live
  Max HP × X — uniform across all targets, one snapshot per application; the caster's own-kit
  Max HP stacks feed the basis (the e3 scope above), ally-granted Max HP on the caster does not
  (owner ruling 2026-08-04: the kit line is caster-scaled; the earlier target-own resolution was
  a misread).
- **"% of Max HP" damage terms** (stackedNuke hpPct — maiden-ice-rose's burst "10% of the skill
  user's FINAL Max HP") read live Max HP at cast, same e3 scope (2026-08-04; the base-Max-HP
  read was a documented residual, kit text says "final").

### 1b. Major bucket (crit, core, Full Burst, range — one additive bracket)

```
Major = 1 + FB + Range + Crit + Core

FB    = 0.5   if Full Burst is active AND the instance is not boundary-timed (see below); else 0
Range = 0.3   if the weapon is in its effective band vs the boss's current position; RL never;
              skill/proc instances never (noRange)
Crit  = critRate × critBonus         (expected-value mode)
      | critBonus or 0, Bernoulli(critRate)      (Monte Carlo mode, cfg.seed set)
        critRate  = (base crit rate + Crit Rate ▲ % + normal-only Crit Rate ▲ %) / 100,
                    clamped 0..1   (base 15%)
                    the normal-only term (`critRateNormalPct`) joins ONLY on normal-attack
                    instances — kit lines reading "Critical Rate of normal attacks ▲x%"
                    (helm S1). Skill procs and burst damage see the unscoped term alone.
        critBonus = (critDamage − 100)/100 + Crit Damage ▲ %/100           (base +50%)
Core  = coreExposure × ACR × coreBonus    (expected-value mode)
      | coreBonus or 0, Bernoulli(coreExposure × ACR)   (Monte Carlo mode)
        coreExposure = cfg.coreHitRate (1.0 on the scope-lock boss)
        ACR = acrForHR(weapon, band, hitRatePct) — the auto-aim core-hit fraction.
        LIVE MODEL — UNIGEO uniform-in-circle (default 'all', 2026-07-22; DECISIONS 2026-07-22),
              scope-lock (small) boss profile, accuracy-circle weapons (AR/SMG/SG):
                R(hr)   = (CIRCLE_PX_K · scale_w)/2 · (1 − hr/100) px      (linear to ZERO at HR 100;
                          CIRCLE_PX_K 0.648 measured, scale_w = datamined start_accuracy_circle_scale
                          {AR 75, SMG 110, SG 250}; MEASURED at 79.3/48.2 px for SG @ HR 0/38.91)
                SG:     ACR = min(1, (r_core(band)/R(hr))²) ÷ coverage(band, R(hr))   (per landed pellet)
                AR/SMG: ACR = lensOverlap(disc R_eff = f_bloom_w·R(hr), offset δ_w(hr), core r_core)
                              ÷ disc area                                              (per hit)
                        δ_w(hr) = δ0_w · max(0, 1 − hr/120)
              Pellet/shot placement inside the circle is UNIFORM PER AREA — MEASURED directly
              (101 machine-read pellet-marker positions; the previous centered Gaussian is refuted
              at KS 0.376 vs crit 0.135). r_core diameters: near 31 px MEASURED; mid/midfar/far
              20.9/15.8/12.7 px ⚑ FIT-SELECTED (UNIGEO_CORE_PX; an owner re-trace supersedes).
              ⚑ CALIBRATED per class: δ0 = AR 15.9 / SMG 17.9 px; f_bloom = AR 0.578 / SMG 0.728
              (SMG pair is a saturated 2-cell fit — flagged, see DECISIONS 2026-07-22). Rises
              steeply with Hit Rate; AR ≥▲80 is all-core geometrically (circle inside the core).
              MG/SR/RL → flat 0.95 (no accuracy circle; MG gated by its wind-up ramp).
              Engine: acrForHR → unigeoSgCorePerLanded / unigeoSingleCoreProb (src/engine/unigeo.ts).
        REVERT / FALLBACK ARMS: UNIGEO=off restores the pre-2026-07-22 engine byte-identically —
              the δ-offset ("Rician") Gaussian cone (offsetCoreProb, frozen params in sg-geometry.ts:
              δ0 = AR 18 / SMG 16 / SG 30 px, H 120, S_FLOOR 0.10, σ-shrink {AR .009, SMG .004,
              SG .009}, K_SIGMA 2.53), which itself falls back at CONE_DELTA=0 to the measured
              CORE_BY_WEAPON_BAND table × HRCORE lift (NEVER refit; Wilson CIs in
              docs/probe-data/coreband2-*.json). The cone also remains the LIVE path for
              medium/large bossPelletProfile fights (UNIGEO coverage tables are the scope-lock
              boss silhouette only).
              PER-SHOT OVERRIDE (`coreOverride`, bypasses the band table): some hit types have their
              OWN core rate independent of aim/range — a consolidated pellet bullet (dorothy-S,
              `coreRate`). These pass `coreOverride` so `acr` is that rate, not `acrFor(weapon,
              band)`. (Rapi: Red Hood's attached-rocket EXPLOSIONS consumed this path 2026-07-16
              (`storedHit.core` 0.33) but were re-ruled core-INELIGIBLE 2026-08-04 — skill damage;
              owner footage ruling, DECISIONS.)
        coreBonus = (coreAttackMultiplier − 100)/100 + Core Damage ▲ %/100   (base +100%)
```

**Full Burst timing rule (MEASURED, twice popup-verified + JP-corroborated):** damage dealt BY a
burst skill at its cast lands _before_ Full Burst begins — it gets neither the +0.5 nor any
"when entering Full Burst" aura. Buffs granted by earlier casts in the same rotation do apply to
it. Burst-originated damage that lands _during_ the window (dot ticks, stored-hit releases,
per-shot procs) gets both. Engine: `noFb` forced for burst-cast direct damage; burst-cast blocks
resolve before full-burst-entry triggers.

**Stored-hit accumulate-then-detonate (Rapi: Red Hood rockets, 2026-07-16):** a `storedHit` effect
accrues charges that release as one consolidated hit. Rapi: Red Hood's rocket meter (`hitCount`
every 120 normal attacks, `countInFb` 60 in her Full Burst — fills 2× faster in FB) attaches a
rocket at each meter-full; rockets attached OUTSIDE Full Burst do NOT explode until FB begins, so
they ACCUMULATE and the FIRST explosion of each FB is a BATCH of everything banked (this stack
overlap is why explosions can't be visually counted). A rocket attached DURING FB explodes
INSTANTLY (`storedHit.instantInFb` → the in-FB per-frame release path). The explosion is
aim/range-independent, does NOT core (skill damage — owner footage ruling 2026-08-04 overturning the
2026-07-16 ~1/3 read), and crits at the caster's sheet rate
(`storedHit.crit` — removes the stored-hit path's default crit-OFF exemption so the release crits like
every other hit; consistency, DECISIONS 2026-07-16). The rocket ATTACH is launchWeapon delivery:
it CORES at the band-table rate, crits, and generates burst gauge like any skill hit — so the
in-FB cadence subtly shifts Full Burst timing (a second-order coupling, DECISIONS 2026-07-16).
Two 2026-08-04 owner rulings: the ▼60 in-window threshold is scoped to the 10s window of her OWN
Stage-3 cast (`countInFbStage`, not any FB window), and her Stage-3 cast self-buffs Projectile
Attachment Damage ▲421.2% for 10s (restored — the 2026-07-14 measured-inert verdict overturned;
DECISIONS ATTACHMENT REWORK).

**Flighted damage (2026-07-14):** some burst skills are projectiles with real flight time —
Rapi: Red Hood's 2808% nuke lands ~0.4 seconds AFTER her banner, inside her own window, and
snapshots everything (attack, buffs, the +50%, even Crown's flicker phase) at the LANDING
instant (MEASURED: the landed value matches the full in-window recipe at +0.02% in the
fire-weak read). Engine: `delaySec` on a flat-damage effect queues the hit for landing-time
resolution; the cast-instant no-Full-Burst rule does not apply to flighted damage. Her nuke is
also charge-gated (`requiresPulls` 120 — it fired at every banner where she had 120+ shots
banked and skipped the one banner where she did not).

**Delayed BLOCKS, distinct from flighted damage (2026-08-03):** a separate `delaySec` sits on the
BLOCK rather than on a flat-damage effect, and delays the whole block — every effect kind, buffs
included. It exists for kit lines whose activation condition is only satisfied a fixed time after
the observable event that causes it: Flora's "when either adjacent ally reaches max HP" fires 2
seconds after Burst Stage 2 entry, because her own skill 1 hands those allies a 2-second Max HP
grant there and they return to max HP when it expires (DECISIONS 2026-08-03). The block's gates and
its `everyN` counter are evaluated when the TRIGGER fires — that is the state the kit line's
activation clause reads — while targets and effect values resolve at LANDING; a landing frame past
the end of the fight never applies, and an absent or zero value is a strict no-op.

**Scope clarification (2026-07-13):** the measured rule (and the engine's forced `noFb`) governs
BURST-slot casts — the burst button's own damage, which is what the Cinderella popups measured.
A skill-slot block that happens to trigger on a burst cast resolves after the window opens and
DOES receive the +0.5 (engine ordering: `fbEndFrame` is set before skill-slot blocks run),
though it still misses same-cast self-buffs and entry auras. This distinction surfaced in the
Snow White: Heavy Arms rework below — no unit currently relies on a skill-slot cast-instant
damage lump.

**Popup math note:** an on-screen popup is a single resolved instance — non-crit body, non-crit
core, crit body, or crit core — so to compare a popup against the sim, recompute Major with the
crit/core _outcomes_ (0 or the full bonus), not the expectations. A crit popup is ×1.5 of its
non-crit sibling at base crit damage; a core popup adds the full coreBonus.

### 1c. Element bucket

```
Element = 1.1 + (Element Damage ▲ % + Superior-element Damage ▲ %)/100   with elemental advantage
        = 1.0                                                             without
```

Wheel: Fire→Wind→Iron→Electric→Water→Fire. "Superior element" damage buffs
(`elemAdvantageDamagePct` — Privaty's 130, Maiden: Ice Rose's aura, Guillotine's passives) live
HERE as part of the element multiplier, and apply only with advantage. MEASURED (2026-07-14,
test battery 5): Privaty's popup ratio between windows with and without her 130-point line read
2.8244 — the element-placement prediction to four digits ((1.1+1.3)/1.1 arithmetic); the
alternative DamageUp-additive placement predicts 1.995 and is excluded on three band pairs plus
two independent corroborating classes. Matches the decoded reference simulator.
~~They sit in DamageUp~~ SUPERSEDED (2026-07-14) — the old DamageUp placement was unsourced and
is retired (restorable via ENV.ELEMADV='damageup' for A/B comparison only).

### 1d. Charge bucket (charge shots only)

```
Charge = chargeMult/100
       + (chargeMult/100) × (doll charge % + Charge-Damage-multiplier buffs %) / 100
       + Charge Damage ▲ %/100
```

`chargeMult` is the per-unit full-charge multiplier (SR typically 250, Alice 350, cinderella 200;
weapon-swap states can override it, and a `flatDamage` hit may supply its own via `chargeMultPct`
when there is no swap to source it — Snow White `snow-white`'s cannon, dealt as a delayed
full-charge hit while her AR keeps firing rather than a weaponSwap that would halt it). Ordinary
Charge Damage ▲ buffs add flat percentage points; "multiplies base charge damage"-class effects
(Helm's burst, collection items) scale the base term. Auto play always releases at full charge
(early releases ≈ 2% of shots, unmodeled). Non-charge instances use Charge = 1.

### 1e. DamageUp bucket

```
DamageUp = 1 + ( Attack Damage ▲ %
               + Sustained Damage ▲ %      [only on sustained-flavored instances (dots)]
               + Sequential Damage ▲ %     [only on sequential-flavored instances]
               + True Damage ▲ %           [only on true-flavored instances: flavor:"true"
                                            skill hits, and normal attacks while the unit is
                                            static hasTrueNormals, in a trueNormalsModes mode,
                                            or firing a weaponSwap.trueNormals swap — the first
                                            two also cover the unit's own swap shots]
               + Pierce Damage ▲ %         [only for Pierce-tagged shots: static hasPierce,
                                            a live gainPierce window (seconds) or unspent round
                                            budget (gainPierce.durationShots), or a swap-scoped
                                            weaponSwap.hasPierce shot (snow-white cannon)]
               + Projectile Explosion ▲ %  [explosion-flavored hits, plus RL NORMAL attacks — see 1f]
               + Projectile Attachment ▲ % [attachment-flavored hits — see 1f]
               ) / 100
```

The flavor gates mean a "Sustained Damage ▲" buff does nothing for a unit with no dot, etc.

**`seqMult` — the sequential-attack TRUE multiplier, its own bucket.** Kit wording "Damage
multiplier of sequential attacks is scaled by x%" (eve's Exospine Mk2, ×2) is a genuine multiplier
on a sequential-flavored instance, so it gets its own factor (`1 + sequentialMultPct/100`) rather
than diluting inside DamageUp. This is a DIFFERENT mechanic from "Sequential Attack Damage ▲x%"
(`sequentialDamagePct`, Snow White: Heavy Arms), which is an ordinary additive DamageUp member.
Both are `1` / inert for every instance that is not sequential-flavored.

### 1f. Projectile flavor routing (DamageUp addition)

Projectile Explosion ▲ % / Projectile Attachment ▲ % compose ADDITIVELY into the DamageUp
bucket (1e), flavor-scoped: an attachment hit reads ONLY Projectile Attachment ▲, an explosion
hit ONLY Projectile Explosion ▲. Applies to explosion/attachment-_flavored_ hits (Rapi: Red
Hood's projectiles, Anis: Star's stars). For plain rocket-launcher NORMAL attacks the Projectile
Explosion buff applies too (also DamageUp) — MEASURED exactly (the buff-independent
rocket/proc popup ratio test, 1.2491 = prediction to four digits). Owner popup ruling
2026-08-04: a non-crit CORE Rapi:RH attach during her B3 window hit 5,057,974 in the
control+carry recording — the additive composition reproduces it (−0.24%/+1.1% across buff
states); the prior own-multiplicative-bucket model over-credited ~×1.6 (her hot read). This
OVERTURNS the validation-era own-bucket rule. The event `projFactor` field is now a flavor
MARKER (1 = unflavored), not a factor in the damage product.

### 1g. Taken and Distributed buckets (boss-side)

```
Taken       = 1 + (Σ Damage Taken ▲ on the boss
                   + Σ Distributed-damage Taken ▲ [distributed instances only, and only
                                                   while a Damage Taken ▲ is active]) / 100
Distributed = 1 + Distributed Damage ▲ %/100     [distributed instances only]
```

Distributed damage deals the same TOTAL against one target as against many (owner-verified) —
never model a split penalty.

---

## 2. What creates damage instances

### 2a. Normal attacks

Per trigger pull, at the weapon's cadence, 60 fps frame-quantized:

- **AR 12/s · SMG 20/s · SG 1.5/s (10 pellets/trigger) · Pistol 4/s** — class defaults; the
  datamined `rate_of_fire` is per-unit and some units deviate (Jill: 150 rpm = 2.5/s, MEASURED —
  engine `charFixes.pullsPerSec`).
- **MG**: the measured wind-up ladder (35 rounds over 142 frames, then 1 round/frame = 60/s),
  with wind-DOWN on idle (grace ~0.27s, then the ladder retraces at ~2.8× climb speed; a >100%
  reload-speed buff's ~0.2s effective reload sits inside the grace = the measured "skip").
  Details: [nikke-mg-windup-model.md](nikke-mg-windup-model.md).
- **Charge weapons (SR/RL)**: charge for `chargeFrames × (1 − Σ Charge Speed %)` (SUBTRACTIVE,
  floor 1 frame, cap +100%). The sum only ever contains buffs the unit was actually allowed to
  receive: a unit listing a stat in `charFixes.statImmunities` (`liberalio`, Charge Speed) never
  has that stat placed on it by an in-battle buff in the first place — cube/Overload Charge Speed
  still counts, per the owner ruling that the immunity covers buff effects, not gear. See
  [game-mechanics.md](game-mechanics.md) §11. Then — for release-fired units — a 22-frame release latency
  (MEASURED). Autofire units skip the latency (`charFixes.noBoltRecovery`, sparse list).
  Details: [charge-weapons.md](charge-weapons.md). **Whole-magazine dump (cinderella,
  `charFixes.magDumpRof`)**: one charge feeds the whole magazine — after the first charge she
  autofires all 24 rounds at the datamined `rate_of_fire` without recharging, then reloads and
  charges once again (MEASURED 2026-07-21 by ammo-counter frame read; ≈390 pulls/180s). Charge
  Speed shortens only the once-per-mag prime charge. See [charge-weapons.md](charge-weapons.md) §2a.
- **Reload**: `round(displayed × 0.975 × (1 − Reload Speed ▲)) + 13 frames` (SUBTRACTIVE; the
  13-frame tail is what a ~100% buff leaves — corroborated by ore-game's 0.2s measurement).
  Rolling reloads exist (`reload_start_ammo` — Jill tops up while firing, zero downtime).
- Core/crit/range/FB per §1b; charge bucket per 1d.
- Firing pauses during the boss's 1-second off-screen transition windows; units whose effective
  reload is ≤1s get a free refill during them.

### 2b. Skill damage ("deals X% of final ATK as additional damage")

Function-type instances (DATAMINED rules, table in
[nikke-damage-formula.md](nikke-damage-formula.md) §3):

- CRIT at the caster's rate (default on), NEVER core, NEVER range (`noRange`), Full Burst by
  actual landing time, no charge bucket.
- launchWeapon deliveries (real projectiles: Anis: Star's stars, Rapi: Red Hood's attachments)
  DO core+crit and take the Projectile bucket.
- Full-charge-gated procs count only full-charge releases (auto ≈ every shot).
- Per-shot procs can be state-gated: by Full-Burst state (engine `fbGate`, e.g. Velvet), by
  every-Nth activation (`everyN`), by core exposure (`requiresCore`), and by weapon-swap state
  (`swapGate`, 2026-07-13): Snow White: Heavy Arms's Fully Active extra volley (+1,055.9%
  sequential per shot, critting) rides ONLY her two swapped 3.2-second full-charge shots inside
  the Full Burst window — COMMUNITY twice-confirmed placement (gamewith JP holds her Fully
  Active buffs per fully-charged shot; Prydwen's 5→15 lock-on structure), replacing an older
  cast-instant lump model that stranded the volley outside the window's buffs.
- Weapon swaps can end on USES rather than time (`maxShots`, MEASURED 2026-07-14): Snow White:
  Heavy Arms's Fully Active ends right after her second swapped shot fires — at a variable
  instant, observed +6.2 to +7.7 seconds — bounded by her burst window; a shot lost to fight
  end delivers nothing. Buffs "held per swap round" (her +528 Charge Damage and +158.4
  Sequential) are modeled with the `whileSwapped` buff gate: they count only while the swap is
  live, so they never leak onto baseline shots in the window tail. Base Snow White
  (`snow-white`) uses `maxShots: 1` — OWNER-ruled 2026-07-20: exactly one cannon shot per
  burst, then she returns to her AR for the window's remainder. A swap can also carry
  swap-scoped Pierce (`weaponSwap.hasPierce`, 2026-07-20): its shots are Pierce-tagged for
  the DamageUp Pierce term without the unit being statically Pierce.
- Internal-cooldown skills (`interval` trigger, 2026-07-20): a kit line with no printed
  activation clause that "just happens" every N seconds of battle (owner-stated mechanic;
  snow-white S2a 144.73%, N=15 /owner). Fires first at t=N (⚑ phase convention — pin from a
  popup-cadence read).
- Shield-state gates (2026-07-20, owner-ruled default-off): "when a Shield is set" lines ride
  the `shielded` event trigger (fires when an ally's `shield` effect targets the unit);
  "if a Shield is set" lines use `requiresShielded` — active only while a shield window
  (the emitter's stated duration) covers the unit (`shieldedUntilFrame`). Naga (`naga`).
- Static team-composition gates (`teamHas`) can also match SPECIFIC units (`slugs`,
  2026-07-20): noir's same-squad burst line requires `blanc` or `rouge` in the team
  (owner-confirmed the gate is real). The same-squad primitive is `teamHas.sameSquad`
  (2026-08-02): some OTHER ally shares the owner's squad per the curated map
  `src/data/squads.ts`; fails closed for unmapped owners. Blanc's (`blanc`) S2
  burst-CDR is gated on it (squad = noir+rouge; noir's `.slugs` spelling predates the
  primitive and migrates to it).

### 2c. Damage over time

Sustained-flavored function damage on a tick timer; ticks reference CURRENT buffs (no snapshot),
never core/range; **tick-crit ON by default** (`DOT_CRIT`, U13 2026-07-21 — ginmy + our footage
confirmed). **`flavor:"true"` (true-damage) dots crit too** (owner ruling 2026-07-25, in-game
confirmed; reverses the 2026-07-21 "true damage cannot crit" ruling — recorded but never implemented:
there is no `crit && !trueFlavor` guard; ada's grenade DoT crits at the caster rate). A dot's
ticks land during whatever window they land in (Full Burst rules by timing).

### 2d. Stored hits

Attach-then-detonate kits (Rapi: Red Hood): charges accumulate per shot and release at the next
Full Burst start, AFTER entry buffs apply (they detonate inside the window and keep auras —
unlike burst-cast direct damage).

---

## 3. When damage happens: the rotation

Full model in [burst-gauge.md](burst-gauge.md); the engine's state machine in one paragraph:

The gauge (10,000 energy) fills from hits — per trigger vs the boss each unit contributes its
datamined target value ([burst-gauge.md](burst-gauge.md) §2), ×2.5 if it is the camera-focused
unit with a charge weapon (focus-only, MEASURED both ways); skill hits and dot ticks contribute
the flat target value; per-unit kit quirks add on top (helm, liberalio, ein, jill — MEASURED via
the rl3 cross-validation). Generation is locked during Full Burst and during the chain. When the
gauge fills, the chain opens (consuming the gauge): **gauge-full → 30f → Burst 1 → 30f → Burst 2 →
30f → Burst 3 → 22f → Full Burst** (frame-perfect MEASURED 2026-07-21; DECISIONS). Each stage opens a
10-second window for the next (DATAMINED `burst_duration`); in-window selection is FIRST-READY (the
stage-filler whose cooldown ends soonest, tie→leftmost — owner ruling 2026-07-21); an expired window
collapses the chain back to a full refill. The Full Burst countdown starts 22f AFTER the Burst-3 cast
(so instant burst-cast attacks land before it — no +50%). After it ends, generation unlocks IMMEDIATELY
and the next chain opens the moment the refilled gauge is full — there is NO post-FB chain-open lock
(owner ruling 2026-08-04, overturning the earlier fixed ~2.5-3s `POST_FB_CHAIN_DELAY_FRAMES` block: the
observed gap was natural refill-from-zero, ~3-4s for a good team, compounded by video-offset confound;
`ROTMODEL=floor` keeps the old block as an opt-in A/B arm). Casts are
blocked while the boss is off-screen in a range transition — the one real
source of run-to-run full-burst-count variance. Everything else is cooldown arithmetic, which is
why full-burst counts are deterministic and pinned as regression asserts.

---

## 4. Monte Carlo mode

`cfg.seed` switches crit and core from expectation folding (§1b) to per-instance Bernoulli rolls,
jitters each boss range-transition time by up to ±2s, and jitters chain cast gaps — mirroring the
two real variance sources (crits, boss movement timing). Means are unchanged; the seed spread
gives the error bar a single real run should be judged against, and real runs are compared
against the seed stratum matching their observed full-burst count. Unset seed = the deterministic
expected-value path, byte-identical to the web UI's.

---

## 5. Worked examples (popup-verified anchors)

### 5a. Jill's opening magazine (run I order, electric-weak boss — all four classes measured 99.7%)

FinalATK = 137,059 (staticAtk 120,143 Attacker × her passive ATK stack at fight start).
⚠ **Pre-correction OL0 basis**: this example uses the old OL0 `staticAtk` value and no boss-DEF
subtraction. After the 2026-07-14 basis correction, scope-lock Attackers use Base 5 gear =
118,027, and the live basis subtracts the measured boss DEF 140 (~0.1% of FinalATK); the popup
match here is flagged for re-check at the corrected basis (see §1a).
rate% = 92.4 (71.09 base × her Magnum-Ammo 1.3 multiplier). Element = 1.1. Charge = 1.
DamageUp = 1.0 pre-buffs. AR in range at mid band → Range 0.3.

| popup class                          | Major           | formula result | measured popup |
| ------------------------------------ | --------------- | -------------- | -------------- |
| non-crit body                        | 1 + 0.3 = 1.3   | 181,131        | 180,633        |
| non-crit core                        | 1.3 + 1.0 = 2.3 | 320,464        | 319,582        |
| crit body                            | 1.3 + 0.5 = 1.8 | 250,796        | 250,107        |
| acid tick (192%, no core/range/crit) | 1.0             | 289,469        | 288,662        |

### 5b. Cinderella's nuke (the Full Burst boundary rule)

Instance: burst-cast damage, 1,400.6% per sequential hit, FinalATK 187,102 at cast (her own
cast-granted HP→ATK conversion included; anis-star's full-burst-ENTRY flat-ATK grant excluded —
boundary rule), DamageUp 1.209 (trina's cast-granted +20.9% applies; anis-star's entry-aura +34%
does not), Element 1.1, Major = 1.0 non-crit (no FB, no range for burst damage, no core ever):

```
187,102 × 14.006 × 1.0 × 1.1 × 1.209 = 3,485,150   →  measured 3,448,659 (98.9%)
crit: × 1.5                = 5,227,725              →  measured (other fight) ×1.5 pair exact
```

With the +50% (the rejected branch) the prediction is 34% hot — this single popup pair is what
settled the boundary rule.

### 5c. Maiden: Ice Rose gauge fill (solo vs the raid boss)

Weapon shot: target 364 × 2.5 (solo = focused charge weapon) = 910 energy = 9.1% of the gauge —
measured as the exact per-shot bar step. Her rider proc adds the flat 364 (3.64%) as a separate
visible sub-step. Full in ~8 pulls including one reload pause.

---

## 6. Known open items that bound this doc's precision

The board's standing residuals and every CALIBRATED ⚑ value are tracked in
[../open-questions.md](../open-questions.md) — headline items: the UNIGEO ⚑ set (fit-selected long-band
core diameters; the saturated SMG δ0/f_bloom pair) and the SG-override calibration debt awaiting the
re-tune pass (DECISIONS 2026-07-22), the N5 fire comp's real-12-vs-sim-10 Full Burst shortfall (U29), the ~7%
uniform damage-side deficit under the corrected rotation model, per-unit kit-generation quirks
not yet modeled (U11c), and the four kit-level outliers (ein, eunhwa-TU, quency-EQ,
guillotine-WS).

# NIKKE combat mechanics — single source of truth (2026-07-13)

Every game mechanic the simulator's logic references, with where it's implemented and how we
know it. **Companion source of truth: [damage-calculation.md](damage-calculation.md)** — the
exact math the sim computes, formula by formula, with popup-verified worked examples. Detail
docs live alongside this file; per-unit modeling decisions live in `src/skills/overrides/*.json`
notes; unresolved items live in `docs/open-questions.md`; settled tradeoffs in
`../DECISIONS.md` (do not re-litigate).

**Skill resolution (2026-07-16):** the engine never parses skill description text at runtime.
Each unit's override JSON is the complete description of its kit — all three skill slots as
structured blocks, plus an `unmodeled` field listing (verbatim) every kit-text line the model
deliberately does not represent, and optional `caveats` shown as modeling warnings. The offline
kit parser (`scripts/lib/kit-parser.ts`, run by `scripts/materialize-overrides.ts` and the
kit-parse authoring skill) is an authoring aid only.

**Evidence tiers** used throughout (highest to lowest):

- **MEASURED** — frame-counted from our own recordings/tests under scope lock. Never refit.
- **DATAMINED** — decoded game tables (github.com/rcasdzxc/SD, coolguydlm123/nikkecsvlibrary)
  or the frame-accurate reference sim github.com/d34d633f/nikke-einkk.
- **COMMUNITY** — independently verified by multiple community testers (JP: note.com,
  ore-game.com, wiki3.jp; KR: namu.wiki, Arca, DC Inside, Inven; EN: nikke.gg, Prydwen).
- **CALIBRATED ⚑** — value fitted against our validated real fights; mechanism known or
  suspected but the number is ours. Every ⚑ is a standing refit candidate.

Validation basis for all calibrations: scope lock (no cube, no doll, Base 5 gear [not OL0 —
corrected 2026-07-14], 3★ core 7,
sync 400, 10/10/10, treasure on, partless boss, 100% core exposure, full auto, 180s).
Real-run repeatability is 0.5–3.5% per unit (measured by running the same water-weak
validation fight twice), so simulation-vs-real deltas under ~5% are noise.

---

## 1. Damage formula

Damage is a product of independent **buckets**; buffs _inside_ a bucket are additive,
buckets _multiply_. DATAMINED + COMMUNITY, cross-validated by our board.

```
damage = FinalATK_term × rate% × Major × Element × Charge × DamageUp × seqMult × Taken × Distributed
```

Major bucket = `1 + 0.5·FB + 0.3·range + critTerm + coreExposure·ACR·coreBonus` —
crit, core (+100% base), Full Burst (+50%), and effective range (+30%) all share ONE
additive bracket. The +50% applies by TIMING: burst-cast damage lands before the window
opens and never gets it (§8). `coreExposure` is `cfg.coreHitRate`; `ACR` is the accuracy-
derived core fraction from §7. `seqMult` is the separate sequential-attack multiplier
bucket. Full structure, per-bucket membership, and the skill-proc ("additional damage")
rules: **[nikke-damage-formula.md](nikke-damage-formula.md)**.
Engine: `dealDamage()` in `src/engine/sim.ts`.

## 2. Weapon fire cadence

Per trigger pull, 60 fps frame-quantized (COMMUNITY base rates, MEASURED refinements):

| Weapon | Cadence                                                | Notes                                 |
| ------ | ------------------------------------------------------ | ------------------------------------- |
| AR     | 12/s                                                   | 5 frames exactly                      |
| SMG    | 20/s ⚠ datamined nominal 24/s, frame-quantized to 20/s | see the frame-quantization note below |
| SG     | 1.5/s                                                  | 10 pellets/shot; 40 frames exactly    |
| MG     | 60 rounds/s cap                                        | after wind-up ladder — §3             |
| Pistol | 4/s                                                    |                                       |
| SR     | charge cycle + 22f bolt                                | §4                                    |
| RL     | charge cycle                                           | no bolt recovery                      |

**⚠ SMG CADENCE IS CONTESTED — the sim ships 24/s, but a direct measurement says 20.0/s
(2026-07-23).** The ammo counter (the shot clock) on
`docs/probes/clean-weapons/emma-claire-idollocean.MP4` with `idoll-ocean` focused reads
`076→066→056→046→036` (t=60.0–62.0, mid band) and `020→010` (t=145.0–145.5, far band) — exactly
10 rounds per 0.5 s, dead linear, in two separate range bands.
**The mechanism is this section's own "frame-quantized" premise.** 1440 rpm = 24/s = **2.5 frames per
shot**, and a census of every datamined `rate_of_fire` in the roster shows **SMG is the only weapon
that is not a whole number of frames** (AR 720→5f, AR 150→24f `jill`, MG 3600→1f,
RL 60/90/120/180/300→60/40/30/20/12f, SG 90→40f, SR 60/200→60/18f). `ceil(2.5) = 3` frames →
exactly 20.0/s. So the table's "24/s" and the "frame-quantized" claim above it are mutually
inconsistent, and the measurement resolves them in favour of 20.
**This CONFLICTS with the ore-game community figure (~24/s) cited below** — that source's other rates
carry ~2% slop (its AR ~11.79/s vs an exact 12/s), which cannot absorb a 20% gap, so the two are
genuinely at odds rather than reconcilable. Our reading is a direct integer count of an in-game
counter, which is the higher-tier instrument.
Engine: SMG frame quantization is **DEFAULT-ON** (flipped 2026-07-23, DECISIONS); `SMGRATE=24` is the
documented revert / A-B arm (`SMGRATE=<n>` pins any rate). Evidence + whole-board A/B:
`docs/probe-runs.md` § "SMG CADENCE".

Base rates: [ore-game measured rates](https://ore-game.com/nikke/post/verify-memo/)
(AR ~11.79/s, SMG ~24/s, SG ~1.50/s at 60fps) + decoded shot tables
([rcasdzxc/SD](https://github.com/rcasdzxc/SD)). The class rate is a DEFAULT — the
datamined `rate_of_fire` column is per-unit and some units deviate wildly (Jill: 150 rpm
= 2.5/s on an "AR", video-confirmed; engine `charFixes.pullsPerSec`). **CHUNKED (multi-part)
RELOADS:** some units empty the magazine and then refill it **in parts**, so the reload
takes N× as long — the datamined `reload_bullet` is `1/chunks` (`10000` = whole mag, 177
units; `3300` = 3 chunks, 14 units — 9 SGs + 5 RLs; `5000` = 2 chunks, `grave`), and
`reload_time` is the PER-CHUNK duration. This is already live: shipped `reloadFrames`
equals `reload_time × chunks × 0.6 + 21` for 190 of 192 units. Firing does NOT resume
between chunks (measured on `grave` and `noir`). `reload_start_ammo` is NOT this signal —
it is `max_ammo − 1` on all 192 rows and identifies nobody. `grave` is the one carrier
shipped un-multiplied → open-questions **U30**. Reload durations are per-unit DB values
(`reloadFrames`). Reload duration is SUBTRACTIVE like charge speed
(IMPLEMENTED 2026-07-13): actual reload = displayed × 0.975 × (1−buff) + 0.21s tail —
buffs past 100% only remove the scaled part
([ore-game reload-limit](https://ore-game.com/nikke/post/reload-limit/); engine
`reloadFramesNeeded`). Known-but-NOT-implemented refinements: post-reload attack locks
(SG 0.47s, AR/SMG/MG ~0.18s).

## 3. MG wind-up

MEASURED frame ladder: 35 rounds over 142 frames, then 1 round/frame (60/s). While not
firing (reload/stun/unhittable) the spin WINDS DOWN: a ~0.27s grace, then the ladder
retraces at ~2.8× climb speed — fully gone after ~1.1s idle (linear fit through ore-game's
two recovery measurements; its endpoints reproduce both prior rules: "no recovery below
~70% reload buff" and our measured ">100% buff = full skip", the latter because the
subtractive reload formula leaves only its 0.21s tail, inside the grace). First 18 rounds
of each wind-up don't land on core (CALIBRATED ⚑, bloom estimate). Full ladder +
derivation:
**[nikke-mg-windup-model.md](nikke-mg-windup-model.md)**. Engine: `MG_RAMP_INTERVALS`,
`MG_NO_CORE_RAMP_ROUNDS`. Corroborating community analyses:
[note.com/tt00771 MG analysis](https://note.com/tt00771/n/nce4d6818b73c),
[ore-game MG heat-up](https://ore-game.com/nikke/post/verify-mg-heatup/) (which also
documents partial wind-up recovery from reload buffs ≥ ~70% — our MEASURED skip threshold
of >100% takes precedence).

## 4. Charge weapons (SR/RL)

- **Charge Speed is SUBTRACTIVE on charge time**: `effective = base × (1 − ΣCS%)`, floored
  at 1 frame, hard-capped at +100% (DATAMINED; StatChargeTime is a negative % on time).
  It is NOT `base / (1+CS)`. A unit whose kit grants immunity to Increase/Decrease Charge
  Speed effects contributes nothing to that sum from external sources — see §11.
- **SR bolt cycle**: +22 frames after each shot (MEASURED: helm recording, 1.37s cycle =
  60f charge + 22f). Weapon-swap states and `charFixes.noBoltRecovery` units are exempt.
  Reload starts immediately after the final shot.
- **Whole-magazine dump** (`charFixes.magDumpRof`): `cinderella` charges ONCE per magazine, then
  autofires all 24 rounds at her datamined `rate_of_fire` without recharging, then reloads and
  re-charges (MEASURED 2026-07-21, ammo-counter frame read; ≈390 pulls/180s). Charge Speed
  shortens only the once-per-mag prime charge. Details: [charge-weapons.md](charge-weapons.md) §2a.
- **Auto always full-charges** (DATAMINED, einkk `NikkeFullChargeMode.always`) — but
  full-charge-GATED procs miss on ~32% of auto releases (§7).
- Full-charge multiplier is per-weapon-per-unit (SR typ. 250%, Alice 350%); ordinary Charge
  Damage ▲ buffs add flat points inside the charge bucket; `chargeDamageMultPct`-class buffs
  (Helm burst, collection items) multiply BASE charge damage.
- Excess charge speed past the +100% cap is wasted, except explicit kit conversions
  (Red Hood S1: excess × 2.4 → Charge Damage).
  Details + decoded examples (Red Wolf's 200rpm fire-rate-gated window):
  **[charge-weapons.md](charge-weapons.md)**. Engine: charge block in the per-frame loop.

## 5. Effective range & the test boss

+30% damage when the target sits in the weapon's effective band; **RL never gets it**;
the bonus lives in the Major bucket. Test-boss movement is a fixed script (MEASURED):
mid 0–33s → near 33–70 → far 70–106 → midfar 106–144 → near 144–176 → midfar 176–180,
with band eligibility near=SG, mid=SMG+AR, mfar=SR, **mid-far=SR+MG**. Each transition has a 1s
unhittable window; units whose EFFECTIVE reload is ≤1s get a free full reload during it.
The machine-gun row is MEASURED (2026-07-14, the crown solo recording): popup class ratios
read the bonus present in the far band ONLY — mid, near, and mid-far all read the no-bonus
signatures (~~the old table granted machine guns the mid-far band~~ SUPERSEDED 2026-07-14).
The same recording showed the bonus flips track the boss's physical walk, leading/lagging the
scripted boundaries by ~4–6 seconds — the real trigger is instantaneous distance crossing the
weapon's optimal ring, and the band table approximates it. Raw measurements:
**[range-data.md](range-data.md)** (user, 2026-07-13) + probe u7 battery 4 (2026-07-14). The
+30%/RL-never rule is community-verified ([nikke.gg damage formula](https://nikke.gg/damage-formula/),
[ore-game verify-memo](https://ore-game.com/nikke/post/verify-memo/)); the band timeline and
weapon-band eligibility are OUR boss-specific measurements. Engine: `BOSS_RANGE_SCRIPT`,
`RANGE_ELIGIBLE`, `UNHITTABLE_FRAMES`.

## 6. Burst gauge generation

Gauge = 10,000 energy; fill counts HITS, not damage. Per trigger pull vs the boss the
gauge gains the unit's DATAMINED `target_burst_energy_pershot` (universally exactly 2×
the non-target base — the "boss ×2" is a table column, not a rule; per-unit values in
`data/gauge-per-shot.json`, e.g. standard launcher 280, sniper 560, Trina's famous
battery 720). The CAMERA-FOCUSED unit's charge weapon generates ×(1 + 1.5×charge) = ×2.5
at full charge; unfocused charge units generate flat ×1.0 — both sides MEASURED (two solo
recordings plus a paired two-unit experiment with only the focus changed). Focus defaults
to the middle slot (owner convention; recordings with a different focus perturb the fight
they record). Skill
hits and DoT ticks generate the caster's flat target value (no charge bonus); a sequential
multi-hit skill rider credits once per sub-hit via `flatDamage.gaugeHits` while keeping its
damage aggregated. Non-damage ENEMY-debuff applications — including periodic
re-applications/refreshes — generate the caster's full per-trigger value once per application,
by default for every trigger shape except per-shot on-bullet riders and the explicitly-known
non-generating skills (owner rulings 2026-08-16: `jackal` S1 owner-confirmed; the refresh half
rests on community-expert testimony the owner ruled trusted; scope ruled generate-by-default —
see burst-gauge.md §5; engine: `applicationGauge`). Ally/self-targeted pure buffs, heals, and
shields generate nothing.
**Gauge is generated in exactly ONE window per cycle: after a Full Burst ENDS and before the
next burst chain STARTS** (owner ruling, re-confirmed 2026-08-13 — settled, do not re-measure).
Opening the chain CONSUMES the gauge, and during the chain (stages 1-3) or Full Burst NOTHING
generates it — not bullets, skill hits, DoT ticks, riders, or "Gain Burst Gauge X%" effects. No auto-play efficiency factor exists (the old 0.7 ⚑ compensated for the chain
mechanics, now modeled directly). Full model + sources + the two solo measurements:
**[burst-gauge.md](burst-gauge.md)**. Engine: `gaugePerShot`/`addGauge`/`skillGauge`.

## 7. Auto behaviors

All of §7 exists because scope-lock runs are full auto — manual play changes these numbers.
Details: **[auto-play.md](auto-play.md)**.

- **Core rate for accuracy-circle weapons (AR/SMG/SG) = UNIFORM-IN-CIRCLE geometry ("UNIGEO",
  LIVE default `'all'` 2026-07-22; DECISIONS 2026-07-22).** Shots/pellets land **uniform per area**
  inside the aim circle, whose on-screen radius is **R(hr) = (0.648 × the unit's datamined
  `start_accuracy_circle_scale` ÷ 2) · (1 − Hit Rate/100) px** — the circle shrinks LINEARLY to zero
  at Hit Rate 100 (MEASURED: two owner-traced native-resolution frames, 79.3 px at HR 0 / 48.2 px at
  HR 38.91, weapon-matched shotgun pair; cross-validated by machine circle-fits and the bloom-peak
  px calibration). A hit cores iff it falls in the boss-core disc:
  **SG** core-per-landed-pellet = (r_core(band)/R(hr))² ÷ coverage; **AR/SMG** core-per-hit =
  the lens overlap of a uniform disc of radius f_bloom·R(hr), centered δ(hr) = δ0·(1−hr/120) px off
  the core, with the core disc (⚑ CALIBRATED per class: δ0 = AR 15.9 / SMG 17.9 px, f_bloom =
  AR 0.578 / SMG 0.728 — the SMG pair is a saturated 2-cell fit, flagged). Core diameters: near
  31 px MEASURED; mid/midfar/far = 20.9/15.8/12.7 px **⚑ FIT-SELECTED** (owner re-trace supersedes).
  The uniform distribution is MEASURED directly — 101 machine-read per-pellet marker positions
  refute the previous Gaussian at KS 0.376 (crit 0.135) — and the drawn reticle remains decorative.
  Effect rises steeply with Hit Rate (the shrinking circle concentrates onto the core; AR at ▲80 is
  all-core geometrically because the circle fits inside the core). **MG/SR/RL keep the flat 0.95
  base rate** (no accuracy circle). **The prior δ-offset ("Rician") Gaussian cone survives on two
  paths only** — `UNIGEO=off` (byte-identical revert arm) and medium/large `bossPelletProfile`
  fights (the coverage tables are the scope-lock boss silhouette) — with its frozen params in
  `sg-geometry.ts`, never refit. Evidence: the owner's 728-pellet hand count (18 cells, 4 bands ×
  Hit-Rate on/off) reproduced by the engine untuned; a pre-registered replication; the marker-position
  read. Engine: `src/engine/unigeo.ts` (+ `unigeo-coverage.ts`); full record
  `docs/handoffs/2026-07-22-sg-geometry-handoff.md` + DECISIONS 2026-07-22.
- **Early charge releases are rare (~2% of shots**, user-observed ~3/fight from boss
  interruptions) — auto effectively always full-charges, and full-charge-gated proc counters
  fire on essentially every shot. Maiden:IR's former ×0.68 proc factor is RESOLVED as her
  release-latency cadence, video-measured (open-questions A12; [auto-play.md](auto-play.md) §2a).
- **Burst-chain timing** (frame-perfect MEASURED 2026-07-21, chisato.mov; DECISIONS 2026-07-21
  coherent rotation model): the chain runs **`gauge-full → 30f → B1 → 30f → B2 → 30f → B3 → 22f →
FB countdown (10s)`**. So gauge-full → FB-start ≈ 112f (~1.87s), not the old ~0.9s. Constants:
  a **30f delay before B1** (`PRE_B1_GAP_FRAMES`), **30f between stages** (`STAGE_CAST_GAP_FRAMES`,
  0.5s), and a **22f delay between the B3 cast and the FB countdown** (`FB_PRE_DELAY_FRAMES`) — that
  gap is why instant burst-cast attacks land before Full Burst begins (no +50%). After FB ends there
  is NO chain-open lock (owner ruling 2026-08-04, overturning the earlier "~2.5-3s post-FB block"
  read): gauge generation is locked during FB and unlocks immediately at FB-end, and the next chain
  opens the moment the refilled bar is full — good teams take ~3-4s of natural generation to rebuild
  from zero, which is what the old bar-anatomy reads mistook for a fixed delay (the recordings also
  start before the 3:00 clock, so video timestamps ≠ fight time). The fixed block survives only as
  the opt-in `ROTMODEL=floor` A/B arm (`POST_FB_CHAIN_DELAY_FRAMES` = 150f). **Fight start:** ~8f (`FIGHT_DELAY_FRAMES`
  0.133s) before the first bullet (bullet lands at 0.133s; the earlier 1s was a timer-framing confound —
  the 3:00 timer reads 2:59:999 at elapsed 0; there is NO multi-second opening phase — the boss is
  hittable from 3:00). The chain timing + natural gauge refill pace high-generation teams.
- **Casts are blocked while the boss is off-screen** during a range transition (~1s,
  owner-confirmed) — the only genuine source of run-to-run full-burst-count variance
  (a transition colliding with a chain). Everywhere else, **full-burst counts are
  cooldown/chain arithmetic and deterministic run-to-run** — the graded comps are pinned
  as exact asserts in `scripts/regression.ts`.
- **SG pellet landing = 0.96 × coverage(band, R(hr))** (LIVE with UNIGEO, 2026-07-22) — the fraction
  of the Hit-Rate-state aim circle covered by the boss silhouette (owner-traced, range-scaled
  px ∝ 1/distance at band distances 20.7/30.7/40.7/50.7), times a MEASURED 0.96 tracking-wander
  loss (the auto-aim circle sits slightly off the moving boss at times — owner-ruled real).
  **Landing is Hit-Rate-dependent** (the shrinking circle pulls pellets onto the body): at HR 0 ≈
  near .813 / mid .712 / midfar .657 / far .607; at ▲38.91 ≈ .960/.873/.725/.710 — matching the
  owner's 728-pellet hand count (near-OFF measured 0.780, near-ON 0.931, etc.). Landing scales SG
  shot damage AND per-pellet burst-gauge generation (`unigeoSgLanding` → the gauge feed — the
  per-LANDED-pellet gauge crediting is owner-CONFIRMED 2026-08-14: a missed pellet generates
  nothing, U40); seeded
  runs draw whole landed-pellet counts as before. The boss silhouette is non-convex (hourglass +
  wide shoulders), which is why coverage stays nearly flat with range while the core shrinks 45% —
  the old "flat per-band table" (near 0.888 / mid 0.986 / far 0.74 / midfar 0.888, HR-blind,
  counter-reconciled against the old flat-core model) sat 12–24% ABOVE the directly-counted landing
  and survives only on the `UNIGEO=off` revert path. Scope-lock boss only — medium/large
  `bossPelletProfile` fights fall through to the cone path. → DECISIONS 2026-07-22;
  `docs/probe-data/soda-tb-sg-core-hr-windows.json` (the count of record).
- Auto burst priority is **first-ready, with waiting** (owner ruling 2026-07-21,
  DECISIONS): inside a timed stage window the chain waits for the stage-filling unit
  whose cooldown ends SOONEST (tie → leftmost) rather than handing the cast to a
  lower-priority ready unit. This replaced the old strict-leftmost wait, which let the
  leftmost slot MONOPOLIZE equal-cooldown alternation (a 40-team random battery: ~1/3 of
  comps differed, all first-ready correcting a leftmost monopoly/skip; graded board
  byte-neutral). `B3_LEFTMOST=1` restores the old strict-leftmost pick. (A round-robin
  was tried earlier and rejected — bench B3s cast where real fights never pick them.)
- **Focus-sync burst gate** (`burstGate: 'syncWithFocus'`, `PreparedUnit`/`UnitState`): an
  opt-in per-unit flag — used by the DPS-chart Hyper Carry frameworks for Mast — that lets a
  unit take its burst stage only while the focus (tested) unit is off cooldown (so it bursts
  with the carry, never in a Helm-only chain) AND makes it sit out the full burst after every
  3rd of its own bursts (Mast's Hangover 10s self-stun): the gate skips it on every 4th of the
  focus unit's bursts, and Crown fills that Burst-2 slot. Not a measured value — a modeling
  switch (see [DECISIONS](../DECISIONS.md)).
- **Every-other burst gate** (`burstGate: 'everyOther'`): an opt-in per-unit flag — used by
  the DPS-chart Solo framework on the tested unit — that forbids a unit from taking the
  stage-3 cast in two consecutive Full Bursts, so it strictly alternates with the other
  Burst-3 unit. Needed because a Full-Burst-extending kit (e.g. Modernia's 15-second Full
  Burst) can bring the unit's cooldown inside the next stage window, where the
  first-ready-with-waiting rule would stall the chain and hand it consecutive casts. Not a
  measured value — a framework modeling switch; no real comp sets it.

## 8. Burst rotation rules

**What Full Burst itself does (owner ruling 2026-07-22): the +50% damage multiplier, and nothing
else.** Full Burst carries no inherent change to accuracy, aim, spread, cover behaviour or fire
rhythm — any such effect in a fight comes from a unit's kit firing on Full-Burst entry, never from
the state itself. **How to apply when reading footage:** an in-Full-Burst vs out-of-Full-Burst
comparison of a geometry quantity (pellet landing, core-hit fraction, hit rate) is NOT confounded by
the Full Burst state, so such a split may be used directly as a control for whatever kit buff is
being isolated. Only damage magnitudes need the +50% removed.

Full Burst = 10s; rotation = FB + chain + gauge refill, gated by burst cooldowns. A
Burst-1/2 cast opens the next stage for 10 seconds (DATAMINED `burst_duration`; 5s/15s/
20s variants exist — the same column encodes short-Full-Burst units); if the window
expires with no ready caster the chain collapses and the gauge must fully refill
(measured: the 3-unit battery fight's 40s rotation). Auto-burst picks the FIRST-READY
unit of the wanted stage — inside a timed stage window the filler whose cooldown ends
soonest (tie → leftmost); `B3_LEFTMOST=1` restores the old strict-leftmost pick
(DECISIONS 2026-07-21). Burst cooldowns
(20s/40s per unit; DB errors exist — Tia's real CD is 20s, fixed via
`charFixes.burstCooldownSec`; Cinderella's 40s was re-verified correct by nuke-storm
counting after a cut-in-artifact misread). Λ (all-stage) units count as NO burst type for formation
checks; Tia is a "B1+" (re-entry B1; the Tia+Anis:Star interaction is deliberately
unmodeled). `reenterStage` (Tia, Anis Everyone's Star) re-opens stage 1 mid-rotation;
`burstFirst` (Prika duet) claims the first burst of its stage; once-per-battle CD refunds
exist (Red Hood B1/B2). Burst-cast damage timing (MEASURED 2026-07-13, popup-verified on Cinderella's nuke
across two fights): burst-skill damage dealt at cast lands BEFORE Full Burst begins — it
receives neither the +50% Full Burst multiplier NOR "when entering Full Burst" auras
(one rule covers both; independently corroborated by the JP DayWrite formula article).
Buffs granted by earlier casts in the same rotation (a Burst-2's team buff) DO apply.
Burst-originated damage landing DURING the window (DoT ticks, stored hits, per-shot
procs) still gets the +50% and the entry auras. Engine ordering: burst-cast blocks
resolve before full-burst-entry triggers; stored-hit releases after. Scope note
(2026-07-13): the measured rule governs the burst button's OWN cast damage; a skill-slot
effect that merely triggers on a burst cast resolves after the window opens and does get
the +50% (though not same-cast self-buffs or entry auras) — this distinction is why Snow
White: Heavy Arms's Fully Active volley was re-modeled onto her in-window full-charge
shots (see damage-calculation.md §2b), where the community sources place it. Sources: leftmost priority
([Inven](https://m.inven.co.kr/webzine/wznews.php?site=nikke&p=2&idx=303197),
[nikke.gg](https://nikke.gg/mastering-burst-chains-the-core-combat-mechanic-every-nikke-player-needs-to-understand/)),
chain timing ([nikke-synergy](https://nikke-synergy.com/arena-guide_en)), Λ/B1+/CD rulings
(user, 2026-07-13), Red Wolf CD refunds (decoded,
[rcasdzxc/SD](https://github.com/rcasdzxc/SD)).

## 9. Skill procs, DoTs, and damage flavors

"Deals X% of final ATK as additional damage" lines are FUNCTION-type skill damage
(DATAMINED): they **crit at the caster's rate, never core, never get range, take the FB
+50% only when they land during Full Burst**, use the Element and Damage-Up buckets, and
never take charge multipliers. Weapon-based deliveries (launchWeapon: Anis:Star's stars,
Rapi:RH's projectiles) DO core+crit but still no range. DoTs are Sustained-flavored
function damage whose ticks reference CURRENT buffs (not snapshots); tick-crit is
ON by default (`DOT_CRIT`, U13 2026-07-21). **TRUE DAMAGE CAN CRIT** (owner ruling 2026-07-25,
in-game confirmed; reverses the 2026-07-21 "true damage never crits" ruling — which was recorded
but never implemented in the engine: there is no `crit && !trueFlavor` guard, `dealDamage` gates crit on
`opts.crit` alone. So `flavor:"true"` dots/flatDamage + `trueNormals` windows crit at the caster's rate
like any other hit. Sustained/True/Sequential Damage ▲ buffs gate on hit flavor.
Full rules table: **[nikke-damage-formula.md](nikke-damage-formula.md)** §3.

Some kit lines with NO printed "Activates when…" clause are **internal-cooldown skills**:
the effect just fires every N seconds of battle (OWNER-stated mechanic 2026-07-20; first
example: Snow White `snow-white`'s Skill-2 144.73% area damage, cooldown 15 s /owner).
Engine: the `interval` trigger fires every N sec, first at t=N — the first-fire phase
(t=N vs t=0) is a ⚑ convention pending a popup-cadence read.

Shield-gated kit lines ("when/if a Shield is set in front of this unit" — Naga `naga`)
follow the REAL shield machinery (owner-ruled default-off 2026-07-20): "when a Shield is
set" lines fire on the shield-application EVENT (`shielded` trigger); "if a Shield is set"
lines check the live shield-state WINDOW at their own trigger time (`requiresShielded`,
window = the emitting shield's stated duration). No shielder in the team ⇒ the lines are
inert. Same-squad gates ("with an ally from the same squad on the battlefield") are
static team-composition checks, exact at scope lock where no ally ever dies. The
primitive is `teamHas.sameSquad`: squad membership is curated in `src/data/squads.ts`
(characters.json has no squad axis) and the gate fails closed for unmapped owners.
Squad of Blanc `blanc` / Noir `noir` / Rouge `rouge` — owner-confirmed 2026-08-02
(extending the 2026-07-20 Noir ruling; the bunny/maid units are a DIFFERENT squad, a
common misread): Blanc's S2 burst-CDR is gated on it. Noir's same-squad burst line
still uses the older `teamHas.slugs:['blanc','rouge']` spelling (same extension,
migration pending). M.M.R. (Tia `tia` / Naga `naga` / Marciana `marciana`,
owner-confirmed 2026-08-02) is seeded in the map; no gate consumes it yet.

## 10. Elemental advantage

×(1.1 + Element Damage ▲ sources + Superior-element Damage ▲ sources) as its own bucket,
only with advantage; both `elementDamagePct` and `elemAdvantageDamagePct` live here. Wheel:
Fire→Wind→Iron→Electric→Water→Fire. No hidden bonus beyond the base 1.1
([nikke.gg](https://nikke.gg/damage-formula/),
[ore-game](https://ore-game.com/nikke/post/verify-memo/),
[official @NIKKE_en stacking clarification](https://x.com/NIKKE_en/status/1678710452862472193)).

## 11. Buff stacking & targeting rules

- Same buff name + same application scope: re-application REFRESHES (overwrites), never
  co-stacks; same effect from different scopes stacks (KR consensus:
  [arca.live/b/nikketgv/129255162](https://arca.live/b/nikketgv/129255162); official:
  [@NIKKE_en](https://x.com/NIKKE_en/status/1678710452862472193)). IMPLEMENTED 2026-07-13:
  the engine dedupes same (caster, skill slot, stat, value) across trigger blocks — found
  live on Crown's two S1 "Reloading Speed ▲ 44.35%" lines, which the old engine stacked to
  88.7%. (Namu confirms her kit actually targets disjoint groups — burst casters vs
  non-casters — so no unit legitimately receives both lines; the dedupe matches real kit
  structure.)
- **A unit can be IMMUNE to a stat on the receiving side.** Kit lines shaped "Gains immunity to
  Increase/Decrease `<stat>` effects" (`liberalio` skill 2, Charge Speed) are enforced where the
  buff is APPLIED, not where the stat is read: the immune stat is stripped out of the incoming
  buff for that unit only. The strip is per stat and per target — a different stat bundled in the
  same buff block still lands on her (`maxwell`'s skill 1 grants Charge Speed and ATK in one cast:
  the ATK applies, the Charge Speed does not), and every other target of that same cast is
  unaffected. Direction-blind (an increase and a decrease are both stripped) and source-blind
  among kits. **The immunity blocks IN-BATTLE BUFF EFFECTS ONLY — cube and Overload gear stats
  still apply to the holder (owner ruling 2026-08-14)**, which is why enforcing it at buff
  application is the faithful model rather than an approximation: gear stats are resolved into the
  unit at construction and never pass through that path. Encoded as the per-unit
  `charFixes.statImmunities` list (2026-08-14).
- Buff windows come in TWO kinds and they are not interchangeable. Most are **timed** (a
  seconds duration). Kit lines reading "**for N round(s)**" are **round-scoped**: they end
  after the holder fires N bullets, so the window stretches across a reload and shrinks if the
  unit is given attack-speed support. IMPLEMENTED 2026-07-23 as `durationShots` (a round = one
  bullet, `hitsPerShot` for an MG, spent right after the shot so the Nth shot still benefits).
  A round count can be genuinely inexpressible as a duration — helm's burst runs 10 rounds on a
  6-round magazine, so it necessarily spans a reload. NB a "reload speed is **fixed at** x for N
  rounds" line is a stat CLAMP, a different mechanic, still unmodeled.
- A Critical Rate buff may be scoped to **normal attacks only** ("Critical Rate of normal
  attacks ▲x%", helm S1) — it never lifts crit on skill procs or burst damage, even when the
  buff targets the whole team. Distinct from an unscoped "Critical Rate ▲x%".
- "ATK ▲ X% of caster's ATK" adds the CASTER's final ATK × X as a flat term (strong from
  high-ATK buffers); plain ATK ▲ dilutes into the (1+ATK%) sum
  ([nikke.gg damage formula](https://nikke.gg/damage-formula/)).
- Damage Taken ▲ debuffs from different sources stack; no cap found
  ([ginmy.net bracket test](https://ginmy.net/nikke_atkdamagebuff_test)).
- Max Ammunition ▼ clips the CURRENT belt when it lands (MEASURED/user); max-ammo sources
  stack additively. Increases never clip.
- Distributed damage deals the same TOTAL against 1 target as against many (user-verified).
- **Charge Speed above 100% does nothing to charge TIME** (the engine caps it at 100 when it
  computes the charge, `sim.ts`), which is why kits that push past 100 pair it with a conversion
  line: `red-hood`'s "Convert excess value over 100% of Charge Speed to Charge Damage ▲240% of the
  excess" is modeled as the `convertExcess` DERIVED-stat primitive (2026-08-11) — Charge Damage is
  recomputed from her live Charge Speed on every read, so it ramps with her stacks (1.92 at zero →
  93.36 at ten) instead of being baked to an average.
- Pierce Damage ▲ is a **Damage-Up-bucket** entry that benefits any Pierce-damage-type unit —
  static (`hasPierce`/`pierceModes`), during a timed "Gain Pierce for N sec" window
  (`gainPierce` → `pierceUntilFrame`, 2026-07-17), while a **"Gain Pierce for N round(s)" budget is
  unspent** (`gainPierce.durationShots` → `pierceShotsLeft`, 2026-08-11 — a ROUND count, spent by
  firing rather than by the clock, so it survives reloads and lulls; one round per pull,
  `hitsPerShot` per pull for a machine gun, and the granting round never spends it), OR — swap-scoped — on the shots of a burst
  weapon-swap whose "Additional Effect: Pierce" belongs to the swapped weapon only
  (`weaponSwap.hasPierce` → per-shot tag, 2026-07-20, owner-ruled; Snow White `snow-white`'s
  cannon). It **applies on the partless boss** (it is ordinary damage-up, not the double-hit
  below — do not conflate the two).
- Pierce core+body double-hits are a MULTI-PART-boss mechanic
  ([nikke.gg index](https://nikke.gg/index/); TV Tropes corroboration); on the partless
  test boss there is no doubling (OUR A/B test vs run A, 2026-07-13; engine
  `PIERCE_CORE_DOUBLE = false` switch retained).

## 12. Environment & data-source caveats

- Everything assumes 60 fps with the "Min Firing Rounds Adjustment" setting ON; MG/SMG/AR
  DPS is strongly FPS-dependent below that (COMMUNITY).
- blablalink (official) skill data LAGS balance patches — the 2026-07-02
  distributed-damage compensation (SBS +13%, Elegg reworks;
  [@NIKKE_en](https://x.com/NIKKE_en/status/2069084116591796521),
  [nikke.gg patch notes](https://nikke.gg/july-2-patch-notes/),
  [ruliweb notice](https://bbs.ruliweb.com/news/board/320108/read/2290922)) was still
  absent on 2026-07-13; post-patch values are pinned in the affected overrides. Re-verify
  after each sync. Historical DPS-affecting bug catalog:
  [nikke.gg/bug-guide](https://nikke.gg/bug-guide/) (incl. the live Ark Ranger Black DoT
  timing bug).
- Solo-raid displayed per-unit damage totals include all damage the unit dealt to all
  targets (DoTs attributed to their caster).
- **On-screen damage popups belong ONLY to the currently FOCUSED unit** (the unit whose
  third-person camera is active) — user-confirmed 2026-07-13. Popup-based analysis of a
  recording measures one unit's hits, not the team's; the top damage counter still
  aggregates everyone. Record which unit holds focus when capturing footage.
- Shooting-range (사격장) numbers do NOT transfer to solo raid (different core/distance/
  element) — never calibrate against them
  ([arca.live/b/nikketgv/79367873](https://arca.live/b/nikketgv/79367873),
  [dcinside 3902276](https://gall.dcinside.com/mgallery/board/view/?id=gov&no=3902276)).

## 3. GROUND TRUTH — the unit's kit prose + base stats (data/characters.json, verbatim)

```json
{
  "slug": "dorothy-goddess",
  "name": "Dorothy: Goddess",
  "weapon": "SMG",
  "burst": "II",
  "class": "Supporter",
  "element": "Water",
  "manufacturer": "Pilgrim",
  "burstCooldownSec": 20,
  "ammo": 120,
  "reloadFrames": 81,
  "chargeFrames": 0,
  "chargeMultiplier": 0,
  "hitsPerShot": 1,
  "normalAttackMultiplier": 10.12,
  "coreAttackMultiplier": 250,
  "skillCooldownsSec": {
    "skill1": null,
    "skill2": null,
    "burst": 20
  }
}
```

### skill1

```text
■ Activates at the start of battle. Affects self.
Hit Rate ▲ 22.37% continuously.
ATK ▲ 30% continuously.
Max HP ▲ 30% continuously.
Converts damage to Elemental Advantage damage against Wind Code enemies. This effect is continuous and cannot be removed.
■ Activates only while in the Expansive Armament Activated state. Affects all allies.
ATK ▲ 80% of the skill user's ATK continuously.
```

### skill2

```text
■ Activates every 10 sec. Affects all allies.
Stores excess healing, up to 25% of the skill user's max HP. Stacks up to 4 times. This effect is continuous.
Restores HP equal to 3.85% of the skill user's final max HP every second for 5 sec.
■ Activates every 20 sec. Affects all allies whose cover has been destroyed.
Rebuilds cover with 100% HP.
```

### burst

```text
■ Affects self.
Expansive Armament Activated
Function: Dorothy awakens the power within her, buffing herself and dealing damage to a random enemy every 1 sec.
Effect 1: Affects self. Attack Damage ▲ 40% for 10 sec. This effect cannot be removed.
Effect 2: Activates every 1 sec. Affects 1 random enemy unit(s). Deals 243% of final ATK as damage. Attacks 5 times.
■ Affects all allies.
Attack Damage ▲ 50% for 15 sec.
```

## 4. S2b TEST-FAITHFULNESS REVIEW (claude-fable-5, blind — written BEFORE the driver's tests were shown to it)

```json
{
  "slug": "dorothy-goddess",
  "leakDetected": null,
  "spec": [
    {
      "slot": "skill1",
      "kitLine": "Hit Rate ▲ 22.37% continuously",
      "disposition": "FAITHFUL",
      "scope": "Generic Hit Rate on self; in-engine this is the hitRatePct core-lift channel (hrCoreMult), not accuracy",
      "durationSemantics": "Continuous/permanent ('continuously'), whole fight",
      "triggerIdentity": "battleStart ('Activates at the start of battle'); equivalent to passive for a permanent buff",
      "targetSet": "Self only",
      "nearestWrongModel": "Dropping the line as inert flavor (hit rate 'does nothing' without an accuracy model), or granting it to all allies along with the Expansive Armament block below",
      "distinguishingAssertion": "buffApply with stat 'hitRatePct', value 22.37, casterIdx===targetIdx===dorothy, at frame 0; totals(res)['dorothy-goddess'] shifts when the effect is deleted via withPatchedOverride (HRCORE live by default) — and NO hitRatePct buffApply ever has targetSlug of an ally",
      "inertness": "Allies' core rates must not move; with HRCORE=0 the line must be a strict no-op",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    },
    {
      "slot": "skill1",
      "kitLine": "ATK ▲ 30% continuously",
      "disposition": "FAITHFUL",
      "scope": "Generic own-ATK stat buff (atkPct), all attack categories",
      "durationSemantics": "Continuous/permanent",
      "triggerIdentity": "battleStart",
      "targetSet": "Self only",
      "nearestWrongModel": "casterAtkPct encoding (flat add) instead of atkPct (scales own ATK) — numerically close solo but wrong stat key, and wrong basis once her S1 casterAtkPct 80% ally grant is computed from staticAtk; or target allies",
      "distinguishingAssertion": "buffApply stat 'atkPct' value 30 (raw percentage, NOT flat-resolved) on self at frame 0; no ally receives it",
      "inertness": "Ally buffApply streams must not contain this key; removing it must not change any non-dorothy unit's totals",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    },
    {
      "slot": "skill1",
      "kitLine": "Max HP ▲ 30% continuously",
      "disposition": "FAITHFUL",
      "scope": "Self Max HP stat (maxHpPct self-grant); offensively inert for her (no atkOfMaxHpPct consumer in her own kit) but it scales the basis of her skill2 'of the skill user's final max HP' heal wording and must be KEPT per the keep-the-stat rule",
      "durationSemantics": "Continuous/permanent",
      "triggerIdentity": "battleStart",
      "targetSet": "Self only",
      "nearestWrongModel": "Silently skipping it as inert, or encoding as casterMaxHpPct to allies",
      "distinguishingAssertion": "buffApply carrying the self Max HP grant (maxHpPct 30, or its maxHpFlat resolution) with caster===target===dorothy at frame 0",
      "inertness": "Zero damage delta on every unit in the comp — assert totals identical with/without the effect (it is a recorded stat, not a damage source)",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    },
    {
      "slot": "skill1",
      "kitLine": "Converts damage to Elemental Advantage vs Wind",
      "disposition": "FAITHFUL",
      "scope": "Element-advantage eligibility extension: she is Water (advantaged vs Fire natively); this adds Wind as an advantaged matchup. Clean ×1.10 — the kit has NO 'elemental advantage damage ▲' magnitude, so it must NOT exceed ×1.10 (taxonomy #8)",
      "durationSemantics": "Continuous, 'cannot be removed' — permanent",
      "triggerIdentity": "Passive (no activation clause beyond battle start block)",
      "targetSet": "Self only",
      "nearestWrongModel": "Encoding as an elemAdvantageDamagePct buff (which stacks ON TOP of the ×1.10 and over-credits), or as an unconditional always-advantaged flag that would double-apply on the Fire boss where Water already has advantage",
      "distinguishingAssertion": "Override carries advantageVs {element:'Wind'}; on the controlComp Fire boss her totals are byte-identical with the effect deleted (she already has Water-vs-Fire advantage); against a Wind-element boss her per-hit damage gains exactly ×1.10 and no more",
      "inertness": "On the Fire-boss control fixture this line must move NOTHING; no elemAdvantageDamagePct buffApply may appear",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    },
    {
      "slot": "skill1",
      "kitLine": "[Expansive Armament] ATK ▲ 80% of user ATK",
      "disposition": "FAITHFUL",
      "scope": "Caster-ATK-scaled flat ATK grant (casterAtkPct 80), the classic supporter lend — NOT a % of each target's own ATK",
      "durationSemantics": "Continuous WHILE the Expansive Armament Activated state holds; state window duration is kit-implied 10 sec (from burst Effect 1's 'for 10 sec') ⚑ — uptime 10s per her burst cast, NOT permanent",
      "triggerIdentity": "Gated on HER OWN burst state: burstCast-opened selfStatus 'Expansive Armament Activated' (requiresSelfStatus / burstCast-keyed application). NOT fullBurstEnter — a team FB she did not burst into must not open it",
      "targetSet": "All allies INCLUDING self ('Affects all allies')",
      "nearestWrongModel": "Two stacked misreads to kill: (a) stat atkPct 80 scaling each TARGET'S own ATK — massively over-credits the B3 carry; (b) fullBurstEnter trigger, which over-credits in any comp where another unit completes the chain without her bursting",
      "distinguishingAssertion": "Within 10s after HER burstCast event: buffApply stat==='casterAtkPct' with value === 0.80 × dorothy.staticAtk (a FLAT ATK number, not 80), casterIdx===dorothy, targetSlug covering every ally including herself; no such buffApply exists in a window where she did not cast",
      "inertness": "Outside the 10s post-cast window the carry's effective ATK must fall back (re-run with her burst suppressed → the casterAtkPct buffApply never appears and carry totals drop); the raw value 80 must never appear as the emitted value",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    },
    {
      "slot": "skill2",
      "kitLine": "Stores excess healing up to 25%, 4 stacks",
      "disposition": "UNMODELED",
      "scope": "Overheal-storage resource; requires an HP pool and incoming-damage model the v1 sim does not have (immortal boss, nobody takes damage)",
      "durationSemantics": "Continuous stacking pool, cap 4 × 25% caster max HP",
      "triggerIdentity": "interval 10s block's first sentence",
      "targetSet": "All allies",
      "nearestWrongModel": "Inventing a resource pool + damage-conversion fudge to make it 'do something'",
      "distinguishingAssertion": "The line appears VERBATIM in override.unmodeled.skill2; no block models it; no resource named for it affects totals",
      "inertness": "Entire line must be damage-inert; its absence from blocks[] is the assertion",
      "evidenceTier": "DATAMINED",
      "loadBearing": false
    },
    {
      "slot": "skill2",
      "kitLine": "Restores 3.85% user max HP /sec for 5 sec",
      "disposition": "FAITHFUL",
      "scope": "Heal-over-time — offensively inert ALONE but a tandem driver (taxonomy #4): it must emit recovery events because teammates' 'when recovery takes effect' kits (e.g. crown in the control fixture) key off them",
      "durationSemantics": "5 ticks at 1/sec per activation; the activation itself recurs every 10 sec",
      "triggerIdentity": "interval {sec:10}, first fire at t=10 by engine convention (⚑ first-fire phase is a convention, pin from footage only if a consumer's cadence is popup-read)",
      "targetSet": "All allies (including self)",
      "nearestWrongModel": "Skipping the heal as inert (kills crown-class on-recovery uptime), or emitting ONE recovery event per 10s cycle (ticks:1) instead of five — a 5× under-feed of recovery-triggered consumers",
      "distinguishingAssertion": "heal effect with ticks:5, intervalSec:1 on an interval{sec:10} trigger targeting allies; counting recovery-trigger firings on a teammate over 60s yields ~30 per ally (6 cycles × 5 ticks), not 6",
      "inertness": "With no on-recovery consumer in the comp, deleting this block must change zero totals; it must never emit damage events",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    },
    {
      "slot": "skill2",
      "kitLine": "Rebuilds cover with 100% HP every 20 sec",
      "disposition": "UNMODELED",
      "scope": "Cover entities do not exist in the sim",
      "durationSemantics": "Every 20 sec",
      "triggerIdentity": "interval 20s",
      "targetSet": "Allies whose cover has been destroyed",
      "nearestWrongModel": "Proxying it as a shield effect (which would wrongly fire 'shielded' triggers on shield-synergy teammates)",
      "distinguishingAssertion": "Verbatim entry in override.unmodeled.skill2; specifically assert NO shield-kind effect and NO 'shielded' trigger firings originate from this line",
      "inertness": "Must not emit shield events — a shield proxy is an active mis-model, not a safe stand-in",
      "evidenceTier": "DATAMINED",
      "loadBearing": false
    },
    {
      "slot": "burst",
      "kitLine": "Expansive Armament Activated (state)",
      "disposition": "FAITHFUL",
      "scope": "Kit-named self mode opened by her own burst cast; the gate read by skill1's 80% lend and the container for burst Effects 1–2",
      "durationSemantics": "⚑ Duration not literally stated for the STATE itself; 10 sec inferred from Effect 1's 'for 10 sec' and the Function line's framing. Flag with recipe: confirm state-icon duration from footage; burst cd is 20s so the inferred duty cycle is 50%",
      "triggerIdentity": "burstCast (her OWN Burst-II cast) — emphatically not fullBurstEnter and not stageEnter/stageCast by another unit",
      "targetSet": "Self (selfStatus on owner; per-(unit,name) keyed, unreadable by other kits)",
      "nearestWrongModel": "fullBurstEnter-keyed state (over-credits whenever any FB happens without her cast), or a permanent passive state (100% uptime on the 80% lend instead of ~50%)",
      "distinguishingAssertion": "State-gated payloads (S1 casterAtkPct 80, Effect 2 ticks) exist ONLY in [castFrame, castFrame+10s] windows anchored to HER burstCast events; across a 180s run their active time ≈ 10s × (her cast count), not the full fight",
      "inertness": "Between windows: no casterAtkPct buffApply from her, no 243% damage events",
      "evidenceTier": "CALIBRATED",
      "loadBearing": true
    },
    {
      "slot": "burst",
      "kitLine": "Effect 1: Attack Damage ▲ 40% for 10 sec",
      "disposition": "FAITHFUL",
      "scope": "attackDamagePct (Damage Up bucket, additive — dilutes with other Damage Up incl. her own 50% team line), SELF only",
      "durationSemantics": "durationSec 10 — wall-clock seconds, explicitly stated; 'cannot be removed' is moot (nothing dispels in-sim)",
      "triggerIdentity": "burstCast",
      "targetSet": "Self only (Effect 1's own 'Affects self' clause, inside a burst block already headed 'Affects self')",
      "nearestWrongModel": "Granting the 40% to all allies (merging it with the separate 50% team line into one 90% team buff), or giving it the team line's 15s duration",
      "distinguishingAssertion": "On her burstCast: buffApply stat 'attackDamagePct' value 40 with target===self and durationSec-derived expiresFrame ≈ cast+10s; simultaneously value 50 appears on ALL units with expiresFrame ≈ cast+15s — two distinct keys, and no ally ever receives the 40",
      "inertness": "Ally damage must be unchanged when ONLY the 40% effect is deleted (their Damage Up comes from the 50% line alone)",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    },
    {
      "slot": "burst",
      "kitLine": "Effect 2: every 1 sec, 243% dmg, 5 times",
      "disposition": "FIX",
      "scope": "Burst-slot function damage vs the (single) boss — '1 random enemy' collapses to the boss in-sim. Rider rules: crits at caster rate, NO core (text lacks 'core strike'), range bonus force-OFF, takes FB by TIMING (default ON — she is B2, so ticks at +1s..+5s land inside the FB window her rotation opens; her burst-cast instant itself is not what deals this, the ticks are)",
      "durationSemantics": "⚑ STRUCTURAL AMBIGUITY — the load-bearing read of this unit. 'Activates every 1 sec … Attacks 5 times' admits: (A) 5 total activations of 243% (one per second for 5s; 1215% per cast); (B) 5 hits of 243% PER 1s activation across the 10s state (50 × 243% = 12150% per cast); (C) 243% split across 5 sub-hits per tick (243% per tick total). These differ by 10×. (A) is the most conventional NIKKE reading of a stated 'Attacks N times' cap on a periodic function; (B) is the over-credit trap; (C) the under-credit. Do NOT ship a guess as fact — flag, pick (A) as the literal-cap reading, recipe: count damage popups per burst in a focus recording, 5 vs 10 vs 50 popups is unmistakable",
      "triggerIdentity": "interval-within-state: 1s cadence gated on / scoped to the Expansive Armament window opened by burstCast; NOT a free-running fight-long interval",
      "targetSet": "Enemy (boss)",
      "nearestWrongModel": "A free-running interval{sec:1} for the whole fight (ignoring the state gate — ~36× over-credit over 180s), or reading (B) above (10 ticks × 5 hits)",
      "distinguishingAssertion": "Count burst-bucket damage events with mult 243 per burst cast: exactly 5 under the flagged (A) reading, all timestamped within the 10s window after HER cast, each with inFullBurst true when the rotation's FB overlaps, core contribution zero, rangeApplied false; ZERO such events outside her windows",
      "inertness": "No 243% events in a run where her burst never casts; the events must sit in the burst bucket, not skill",
      "evidenceTier": "CALIBRATED",
      "loadBearing": true
    },
    {
      "slot": "burst",
      "kitLine": "All allies: Attack Damage ▲ 50% for 15 sec",
      "disposition": "FAITHFUL",
      "scope": "attackDamagePct, additive Damage Up (diluted by co-active Damage Up from the rest of the comp — assert the bucket, not a multiplier)",
      "durationSemantics": "durationSec 15 — NOTE it exceeds both the 10s state and her 20s burst cd: ~75% standalone uptime, and it outlives the Expansive Armament window by 5s. A test pinning buff presence at cast+12s distinguishes it from a 10s copy-paste",
      "triggerIdentity": "burstCast (a separate ■ block of her burst, cast-applied; not state-gated, not fullBurstEnter)",
      "targetSet": "All allies INCLUDING self ('Affects all allies' — no except-self clause)",
      "nearestWrongModel": "durationSec 10 (anchoring on Effect 1 / the state window), excludeSelf targeting, or tying it to the state so it wrongly dies at +10s",
      "distinguishingAssertion": "buffApply stat 'attackDamagePct' value 50 on EVERY unit (self included) at her cast with expiresFrame ≈ cast+15s; the buff is still live (no re-application) at cast+12s where the state-gated effects are already gone",
      "inertness": "Must NOT refresh or re-apply at fullBurstEnter of a rotation she didn't burst into",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    }
  ],
  "loadBearingSet": [
    "skill1:hit-rate-22.37",
    "skill1:atk-30",
    "skill1:max-hp-30",
    "skill1:advantage-vs-wind",
    "skill1:expansive-caster-atk-80",
    "skill2:heal-3.85-per-sec-5s",
    "burst:expansive-armament-state",
    "burst:attack-damage-40-self-10s",
    "burst:243pct-x5-rider",
    "burst:attack-damage-50-allies-15s"
  ],
  "unmodeledVerbatim": {
    "skill1": [],
    "skill2": [
      "Stores excess healing, up to 25% of the skill user's max HP. Stacks up to 4 times. This effect is continuous.",
      "Activates every 20 sec. Affects all allies whose cover has been destroyed. Rebuilds cover with 100% HP."
    ],
    "burst": []
  },
  "notes": "FIXTURE HAZARD (reconcile first): she is Burst II with a 20s cd, but controlComp pins crown at B2 and the carry at B3 — a dorothy-goddess dropped into the carry/B3 slot NEVER casts her burst, silencing the state, the 80% lend, the 40%, the 243% rider, and the 50% team buff; any test asserting those must build a comp where SHE is the B2 (replace crown) and must verify a burstCast event with her casterIdx actually occurs. EXPECTED SHARED-PRIOR MISREADS, in descending damage-at-stake: (1) Effect 2's 'every 1 sec … Attacks 5 times' count structure — 5 total vs 50 total per cast is a 10× swing and the prose alone cannot settle it; a driver who shipped a precise count without a ⚑ and a popup-count recipe has guessed; (2) skill1's 80% lend encoded as atkPct (target-own-ATK) instead of casterAtkPct flat — the buffApply value assertion (0.8×her staticAtk, flat) is the only test that catches it, a totals-only test can look plausible; (3) the state/lend keyed to fullBurstEnter instead of her own burstCast — invisible in a comp where she is the sole B2 every rotation, so the distinguishing run needs a rotation where FB occurs without her cast (or burst-suppression via override patch); (4) the 50% team line given 10s instead of 15s — assert liveness at cast+12s; (5) the heal emitted as one recovery event instead of five ticks, starving on-recovery consumers (crown) 5×. Also reconcile the STATE duration (10s is inferred, not stated — ⚑) and keep the Wind-advantage line a clean advantageVs, inert on the Fire fixture. Non-leak note: the effect schema names 'dorothy-S'/dorothy-serendipity in consolidation/gainPierce comments — a different unit, not this target; no leak of dorothy-goddess's slug or magnitudes found in the redacted methodology.",
  "model": "claude-fable-5"
}
```

### 4b. Second S2b reviewer (claude-fable-5-1, blind — Tier-2 ×2 models)

```json
{
  "slug": "dorothy-goddess",
  "leakDetected": null,
  "spec": [
    {
      "slot": "skill1",
      "kitLine": "Hit Rate ▲ 22.37% continuously",
      "disposition": "FAITHFUL",
      "scope": "generic self Hit Rate (SMG accuracy → core-hit lift via hrCoreMult); no attack-type scoping",
      "durationSemantics": "permanent ('continuously', battle start) — passive or battleStart with no durationSec",
      "triggerIdentity": "battleStart / passive; no gate",
      "targetSet": "self only",
      "nearestWrongModel": "treated as a non-damage stat and skipped (or encoded as critRatePct / coreDamagePct). Also: granted to allies.",
      "distinguishingAssertion": "exactly one buffApply {stat:'hitRatePct', value:22.37, targetSlug:'dorothy-goddess', casterIdx===targetIdx} at frame 0 with no finite expiresFrame; dorothy's normal-attack damage events carry a core rate strictly above the same run with the line patched out via withPatchedOverride; no ally receives hitRatePct from her.",
      "inertness": "must NOT move crit rate, must NOT move any ally's core rate, must NOT touch the burst-rider core rate (riders get no core).",
      "evidenceTier": "CALIBRATED",
      "loadBearing": true
    },
    {
      "slot": "skill1",
      "kitLine": "ATK ▲ 30% continuously",
      "disposition": "FAITHFUL",
      "scope": "generic self ATK (scales own ATK)",
      "durationSemantics": "permanent",
      "triggerIdentity": "battleStart / passive; no gate",
      "targetSet": "self only",
      "nearestWrongModel": "casterAtkPct (flat add) instead of atkPct, or granted to all allies by merging with the second ■ block.",
      "distinguishingAssertion": "one buffApply {stat:'atkPct', value:30, targetSlug:'dorothy-goddess'} at frame 0; zero atkPct buffApply from dorothy's casterIdx onto any other targetIdx; her burst rider's 243% events scale with this (final ATK).",
      "inertness": "no ally atkPct from dorothy; value stays 30 (raw %), not a flat ATK number.",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    },
    {
      "slot": "skill1",
      "kitLine": "Max HP ▲ 30% continuously",
      "disposition": "FAITHFUL",
      "scope": "self Max HP (feeds her own S2 heal basis; offensively inert — no atkOfMaxHpPct in kit)",
      "durationSemantics": "permanent",
      "triggerIdentity": "battleStart / passive",
      "targetSet": "self only",
      "nearestWrongModel": "dropped as 'defensive, skip' (taxonomy #7 says keep the stat), or encoded as casterMaxHpPct to allies.",
      "distinguishingAssertion": "one buffApply with stat 'maxHpPct' (or its engine conversion to 'maxHpFlat' = 0.30×base) targeting dorothy at frame 0; totals(res)['dorothy-goddess'] is IDENTICAL with and without the line (inert check).",
      "inertness": "must move NO damage for any unit; no ally Max HP grant.",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    },
    {
      "slot": "skill1",
      "kitLine": "Converts damage to Elemental Advantage vs Wind",
      "disposition": "FAITHFUL",
      "scope": "all of dorothy's own damage (normals + rider) vs a Wind boss only",
      "durationSemantics": "permanent, cannot be removed",
      "triggerIdentity": "passive; effectively bossElement-gated by the advantageVs primitive",
      "targetSet": "self (own hits)",
      "nearestWrongModel": "elemAdvantageDamagePct bucket (exceeds ×1.10), or advantage vs ALL elements, or a bossElementGate:'Wind' buff that also fires vs Fire.",
      "distinguishingAssertion": "on a Wind boss every dorothy damage event carries element mult 1.10 (equal to the native Water-vs-Fire mult on the control boss); on an Iron/Electric boss the mult is 1.0. Ally damage events unchanged in all three.",
      "inertness": "INERT on the controlComp Fire boss (Water is already advantaged) — totals must not change there; allies never gain advantage.",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    },
    {
      "slot": "skill1",
      "kitLine": "■ only while in Expansive Armament / ATK ▲ 80% of user's ATK",
      "disposition": "FAITHFUL",
      "scope": "generic ATK flat-add to allies, value = 0.80 × dorothy.staticAtk (caster-scaled)",
      "durationSemantics": "'continuously' WHILE the state holds — lifetime == the Expansive Armament window, which the kit never states numerically (⚑ most plausibly 10 s, matching Effect 1; must NOT be 15 s from the ally Attack Damage line, and must NOT be permanent)",
      "triggerIdentity": "burstCast (dorothy's OWN burst opens the state) — equivalently selfStatus + requiresSelfStatus. NOT fullBurstEnter.",
      "targetSet": "all allies INCLUDING self (NIKKE 'all allies' includes the caster)",
      "nearestWrongModel": "keyed to fullBurstEnter (fires on every team Full Burst even when crown takes the B2 cast), or passive/permanent, or excludeSelf, or raw value 80 instead of the flat-resolved ATK.",
      "distinguishingAssertion": "count of buffApply {stat:'casterAtkPct', casterIdx:dorothyIdx} groups == count of burstCast events for dorothy-goddess (NOT == fullBurstStart count); each group covers every unit incl. targetSlug 'dorothy-goddess'; emitted value ≈ 0.80 × dorothy staticAtk (flat), and expiresFrame − applyFrame == state duration (⚑ 10 s), identical to Effect 1's expiresFrame.",
      "inertness": "zero such buffApply in any rotation where dorothy did not cast; none at frame 0.",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    },
    {
      "slot": "skill2",
      "kitLine": "Stores excess healing, up to 25% … stacks 4",
      "disposition": "UNMODELED",
      "scope": "HP pool / overheal bank — no HP model in v1",
      "durationSemantics": "continuous stack bank",
      "triggerIdentity": "interval 10 s",
      "targetSet": "all allies",
      "nearestWrongModel": "encoding a shield or a heal-multiplier; any damage-moving stand-in.",
      "distinguishingAssertion": "no block/effect for this line; text present verbatim in unmodeled.skill2.",
      "inertness": "must move nothing.",
      "evidenceTier": "DATAMINED",
      "loadBearing": false
    },
    {
      "slot": "skill2",
      "kitLine": "Restores HP 3.85% … every second for 5 sec",
      "disposition": "FAITHFUL",
      "scope": "heal-over-time to all allies; tandem driver for recovery-triggered kits (crown IS in controlComp)",
      "durationSemantics": "5 ticks at 1 s intervals per activation, re-activating every 10 s (50% duty)",
      "triggerIdentity": "interval sec:10 (first fire ⚑ t=10 by convention); no gate",
      "targetSet": "all allies incl. self",
      "nearestWrongModel": "skipped as inert (taxonomy #4), or ticks:1 (one recovery event per 10 s instead of 5), or trigger passive.",
      "distinguishingAssertion": "crown's recovery-keyed buffApply events (casterIdx crownIdx) recur in bursts of 5 at 1 s spacing starting ~t=10 s, repeating every 10 s; with the heal patched out via withPatchedOverride, those events fall to crown's self-sourced baseline and totals(res)['crown'] / the carry's total drop.",
      "inertness": "no damage event from this block; dorothy's own totals unchanged by it.",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    },
    {
      "slot": "skill2",
      "kitLine": "Rebuilds cover with 100% HP",
      "disposition": "UNMODELED",
      "scope": "cover mechanic — absent in sim",
      "durationSemantics": "n/a",
      "triggerIdentity": "interval 20 s",
      "targetSet": "allies with destroyed cover",
      "nearestWrongModel": "any stand-in.",
      "distinguishingAssertion": "no block; verbatim in unmodeled.skill2.",
      "inertness": "must move nothing.",
      "evidenceTier": "DATAMINED",
      "loadBearing": false
    },
    {
      "slot": "burst",
      "kitLine": "Effect 1: self Attack Damage ▲ 40% for 10 sec",
      "disposition": "FAITHFUL",
      "scope": "generic Damage Up bucket, self — applies to her normals AND her own Effect 2 rider",
      "durationSemantics": "10 s wall-clock",
      "triggerIdentity": "burstCast (own burst); NOT fullBurstEnter",
      "targetSet": "self only",
      "nearestWrongModel": "target allies (conflated with the 50% ■ block), or 15 s, or atkPct.",
      "distinguishingAssertion": "per dorothy burstCast: exactly one buffApply {stat:'attackDamagePct', value:40, targetSlug:'dorothy-goddess', casterIdx===targetIdx} with expiresFrame − cast == 10 s; no other unit receives a value-40 attackDamagePct from dorothy.",
      "inertness": "allies' Damage Up unchanged by this line; absent in rotations where crown casts B2.",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    },
    {
      "slot": "burst",
      "kitLine": "Effect 2: every 1 sec, 243% final ATK, 5 times",
      "disposition": "FAITHFUL",
      "scope": "function damage, burst bucket; crit at caster rate; NO core; NO range bonus; Full Burst by LANDING timing (ticks at +1…+5 s fall inside the FB window that opens ~30f after her B2 cast) — so fbMajorApplied should be TRUE on ticks inside FB, unlike an instant burst-cast nuke",
      "durationSemantics": "5 discrete hits, 1 s apart, starting 1 s after cast (⚑ first-tick phase t=1 vs t=0 is convention); total 1215% per cast; NOT 5 hits/sec for 10 s (50 hits)",
      "triggerIdentity": "burstCast; encode as dot {atkPct:243, durationSec:5, intervalSec:1} or 5× flatDamage with delaySec 1..5 + noRange",
      "targetSet": "enemy (single boss — 'random' collapses)",
      "nearestWrongModel": "one instant flatDamage 1215% (lands pre-FB → loses the +50% major and any B3-cast buffs), or 5 hits × 10 s = 50 hits, or noFb:true forced on.",
      "distinguishingAssertion": "per dorothy burstCast: exactly 5 damage events with srcSlot dorothy-goddess in the burst bucket, each mult 243, spaced 1 s apart, first ≥1 s after cast; Σ == 1215 × her final ATK × buckets; inFullBurst && fbMajorApplied TRUE on every tick landing after fullBurstStart; rangeApplied false; core rate 0; their Damage Up bucket includes BOTH her 40% and the 50% (she is an ally of herself).",
      "inertness": "no damage events from this effect outside a dorothy-cast rotation; never more than 5 per cast; no core component.",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    },
    {
      "slot": "burst",
      "kitLine": "■ all allies: Attack Damage ▲ 50% for 15 sec",
      "disposition": "FAITHFUL",
      "scope": "generic Damage Up to the whole team",
      "durationSemantics": "15 s wall-clock (distinct from the 10 s self state)",
      "triggerIdentity": "burstCast; NOT fullBurstEnter",
      "targetSet": "all allies INCLUDING self",
      "nearestWrongModel": "excludeSelf:true, or durationSec 10, or keyed to fullBurstEnter so crown's B2 rotations also grant it.",
      "distinguishingAssertion": "per dorothy burstCast: N buffApply {stat:'attackDamagePct', value:50, casterIdx:dorothyIdx} where N == team size, including targetSlug 'dorothy-goddess', each with expiresFrame − cast == 15 s; count of such groups == dorothy burstCast count (not fullBurstStart count).",
      "inertness": "none in rotations where dorothy did not cast.",
      "evidenceTier": "DATAMINED",
      "loadBearing": true
    }
  ],
  "loadBearingSet": [
    "skill1:hitRate-22.37",
    "skill1:atk-30",
    "skill1:maxHp-30 (inertness pin)",
    "skill1:advantageVs-Wind",
    "skill1:state-gated-casterAtk-80",
    "skill2:heal-3.85-x5-per-10s",
    "burst:E1-self-attackDamage-40-10s",
    "burst:E2-243x5-rider",
    "burst:allies-attackDamage-50-15s"
  ],
  "unmodeledVerbatim": {
    "skill1": [],
    "skill2": [
      "Stores excess healing, up to 25% of the skill user's max HP. Stacks up to 4 times. This effect is continuous.",
      "■ Activates every 20 sec. Affects all allies whose cover has been destroyed. Rebuilds cover with 100% HP."
    ],
    "burst": []
  },
  "notes": "(1) FIXTURE HAZARD — dorothy is Burst II and controlComp pins crown in B2. With dorothy in the carry slot the team has TWO B2s; whichever the engine picks by slot order/cooldown takes the stage-2 cast. If crown always wins, dorothy NEVER casts and every burst-gated line (S1 80% ATK, E1, E2, 50% team) is silently inert while the tests still pass on buffApply-absence. Tests MUST first assert burstCast count for dorothy-goddess > 0, or use a comp without crown. This is also exactly where burstCast vs fullBurstEnter diverge — the shared-prior misread I most expect. (2) ⚑ Expansive Armament state duration is not stated; 10 s (Effect 1) is the plausible read, 15 s (the ally line) is the trap. Recipe: footage of the ally ATK-up icon lifetime after her burst. (3) 'All allies' includes self: her own rider should carry 40+50 = 90 Damage Up; excludeSelf on either burst block is a likely misread. (4) E2 is post-cast function damage landing 1–5 s later — FB applies by timing; do not inherit the 'burst-cast damage is FB-exempt' rule meant for instant hits. The dot primitive defaults crit ON and has no core; both match the rider rules. (5) Hit-Rate→core magnitude is ALWAYS-⚑ (measured-only); pin the 22.37 value and the direction only. (6) Wind-advantage line is inert on the Fire control boss; needs a Wind-boss run to be asserted. (7) The schema mentions 'dorothy-serendipity' / 'dorothy-S' (consolidation) — a DIFFERENT unit, not a leak and not to be conflated with dorothy-goddess. (8) S2 heal is a live tandem driver because crown is in the fixture — do not let the driver mark it inert.",
  "model": "claude-fable-5-1"
}
```

## 5. S5 BLIND TEST-WRITER (claude-opus-5, blind — written from the prose alone)

### 5a. blind spec

```json
{
  "slug": "dorothy-goddess",
  "model": "claude-opus-5",
  "spec": [
    {
      "slot": "skill1",
      "kitLine": "Hit Rate ▲ 22.37% continuously (self)",
      "disposition": "FAITHFUL (⚑ Hit-Rate→core magnitude is measured-only)",
      "assertion": "buffApply hitRatePct value 22.37 with a single targetSlug (herself) and casterIdx = her index; plus a totals counterfactual (effect dropped) showing her own damage strictly falls. RED under the nearest-wrong 'granted to allies' scope (a second targetSlug appears) and under 'authored but inert' (totals equal)."
    },
    {
      "slot": "skill1",
      "kitLine": "ATK ▲ 30% continuously (self)",
      "disposition": "FAITHFUL",
      "assertion": "atkPct 30 self-only; her total drops when removed AND teammates are byte-identical. RED under target=allies, and RED if the Expansive Armament grant were resolved off her LIVE ATK instead of staticAtk (teammates would move)."
    },
    {
      "slot": "skill1",
      "kitLine": "Max HP ▲ 30% continuously (self)",
      "disposition": "FAITHFUL (offensively inert; kept for a future scaler)",
      "assertion": "A flat-resolved maxHp grant (stat maxHpFlat) targeting only her, value > 0; removing it leaves every slug's total identical. RED if encoded as a damage stat, or if dropped entirely (no apply event)."
    },
    {
      "slot": "skill1",
      "kitLine": "Converts dmg to Elem Adv vs Wind",
      "disposition": "FAITHFUL structurally / fixture-GATED behaviourally",
      "assertion": "Exactly one advantageVs effect with element 'Wind' in the override, AND no elemAdvantageDamagePct buff is ever applied by her. RED under taxonomy-8's nearest-wrong (encoding the conversion as an elemental-advantage DAMAGE buff), which would inflate her damage against the fixture's Fire boss where the line does nothing."
    },
    {
      "slot": "skill1",
      "kitLine": "ATK ▲80% of user's ATK (Armament)",
      "disposition": "FAITHFUL (⚑ the Expansive Armament window length is kit-silent; 10s inferred from burst Effect 1)",
      "assertion": "casterAtkPct applications from her to all 4 allies (self included), all carrying one identical FLAT value > 500 and never the raw 80; no atkPct-80 apply exists. Gate proven twice: applications exceed 4 (so not battle-start-permanent) and are > 0 (so not a dead gate), and un-gating the block raises team damage. RED under atkPct-80 (target-scaled), under excludeSelf, under permanent uptime, and under a gate that never opens."
    },
    {
      "slot": "skill2",
      "kitLine": "Stores excess healing, 25%, 4 stacks",
      "disposition": "UNMODELED (belongs in the override's unmodeled.skill2)",
      "assertion": "it.skip — no HP pool and no excess-healing-store primitive exists; the payload is unobservable in v1."
    },
    {
      "slot": "skill2",
      "kitLine": "Restores HP 3.85%/sec for 5 sec",
      "disposition": "FAITHFUL",
      "assertion": "Structural: a heal effect with ticks 5, intervalSec 1, target allies (no excludeSelf), on an interval trigger of 10 sec in skill2 — the tick shape is not observable because the event log has no heal/recovery kind. Behavioural: removing the heal strictly reduces the number of buffApply events cast by OTHER units, proving it fires teammate on-recovery triggers (taxonomy 4). RED under 'heal is inert, skip it' and under a single instant heal (ticks 1)."
    },
    {
      "slot": "skill2",
      "kitLine": "Rebuilds cover with 100% HP",
      "disposition": "GAP / UNMODELED",
      "assertion": "it.skip — no cover model in v1; nothing in the engine can observe or consume a cover rebuild."
    },
    {
      "slot": "burst",
      "kitLine": "Expansive Armament Activated (self)",
      "disposition": "FAITHFUL (⚑ state duration kit-silent)",
      "assertion": "Proven indirectly via the S1-b gate tests: the ally ATK grant must appear only in repeating windows keyed to her own casts (count > 4, scaling with cast count) and must over-credit when un-gated. Trigger identity matters here — the state comes from her OWN burst block, so keying the grant to fullBurstEnter would fire on any team Full Burst and over-credit."
    },
    {
      "slot": "burst",
      "kitLine": "Attack Damage ▲40% for 10 sec (self)",
      "disposition": "FAITHFUL",
      "assertion": "attackDamagePct 40 applications all target herself; her total falls when removed while teammates stay byte-identical. Duration proven relatively: same-frame pairing with the ally 50% gives an expiresFrame delta of exactly 300 frames (15s − 10s). RED under a 40/50 fold, a shared duration, or an allies scope."
    },
    {
      "slot": "burst",
      "kitLine": "Every 1 sec, 243% ATK, 5 times",
      "disposition": "FAITHFUL (⚑ first-tick phase t=1s vs t=0 is a convention)",
      "assertion": "Her own burst-slot damage events number exactly 5 × (her cast count, re-derived from the self-40% applies), carry rangeApplied false (riders are force no-range), and at least one carries inFullBurst true (periodic riders take FB by TIMING). Removing the damage effects zeroes her burst bucket. RED under a folded single 1215% hit (count = casts), under a continuous DoT re-instanced per cast (count ≫ 5×casts, taxonomy 5), under rangeOk, and under a blanket noFb (the instant burst-cast exemption misapplied to a rider that lands across the FB window)."
    },
    {
      "slot": "burst",
      "kitLine": "Attack Damage ▲50% for 15 sec (allies)",
      "disposition": "FAITHFUL",
      "assertion": "attackDamagePct 50 applications cover all 4 slugs and number exactly 4 × casts; removing it lowers every damage-dealing teammate AND her own total (allies includes self). RED under excludeSelf, a self-only scope, or a fold with the 40%."
    }
  ],
  "fixtures": "controlComp('dorothy-goddess', true) for all 10 runs (liter B1 / crown B2 / carry / helm B3, Fire boss, focus carry), with the fixed B3 kept because the burst chain needs it and helm's buffs confound nothing asserted here (every damage claim is a control-vs-counterfactual delta, never an absolute magnitude). CRITICAL ADJUSTMENT: dorothy-goddess is BURST II and would lose stage 2 to the fixture's fixed B2 on slot order, so every run patches her in-memory override with a burstFirst effect (target self, passive trigger) so she takes the first eligible stage-2 burst; the chain still completes through the fixed B3, so Full Burst still occurs. Her cast count is re-derived per run from her self-only Attack Damage +40% applications and asserted > 1, so a fixture that still fails to let her cast fails loudly instead of passing vacuously. Ten hoisted runs: base, and one each dropping hitRatePct / atkPct30 / maxHp / casterAtkPct80 / burst self-40 / burst ally-50 / all burst damage / the heal, plus one un-gating the Expansive Armament block. Stat-buff removals change no impact counts and therefore no burst gauge, which is what licenses the byte-identical-teammate assertions; the 243% rider removal DOES change gauge (5 fewer skill-damage impacts per cast), so no cross-unit identity is asserted against that run.",
  "gaps": [
    "it.skip: 'stores excess healing up to 25% of max HP, 4 stacks' — no HP pool in v1 and no excess-healing-store primitive; record verbatim in unmodeled.skill2.",
    "it.skip: 'rebuilds destroyed cover at 100% HP' — no cover model; unobservable payload; record in unmodeled.skill2.",
    "it.skip: 'Wind-Code conversion yields x1.10 vs a Wind boss' — controlComp pins a Fire boss and the harness exposes no documented lever to change the boss element, so only the inert case (no fabricated elemAdvantageDamagePct) is testable; the active case is fixture-gated.",
    "NOT a skip but an open ⚑: the 'Expansive Armament Activated' state duration is nowhere in the kit text — 10 sec is inferred from Effect 1's window. The tests assert the grant is windowed and cast-keyed, but cannot pin 10 vs 15 sec; that needs footage or a driver note.",
    "NOT a skip but a noted limitation: the heal's 5 ticks at 1-sec spacing are validated structurally, because the event log has no heal/recovery kind and buffApply carries no apply frame — only expiresFrame — so the per-tick cadence of a downstream consumer cannot be cleanly attributed."
  ]
}
```

### 5b. blind test source (VERBATIM — mechanical defects preserved; see section 8 for the run against the driver's override)

```ts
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
    if (!Array.isArray(ov[s]))
      throw new Error(SLUG + ': override.' + s + ' is not an array');
    for (const b of ov[s]) out.push(b);
  }
  return out;
}

function blockWith(ov: any, pred: Pred): any {
  const hit = blocksOf(ov).filter(
    (b) => Array.isArray(b.effects) && b.effects.some(pred)
  );
  if (hit.length === 0) {
    throw new Error(
      SLUG +
        ': no block carries the expected effect - kit line dropped or folded?'
    );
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
    throw new Error(
      SLUG + ': counterfactual removed nothing - predicate matched no effect'
    );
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
    addBurstFirst(ov);
    extra(ov);
  });
}

function run(extra: (ov: any) => void = () => {}): Run {
  const events: any[] = [];
  const cfg: any = controlComp(SLUG, true);
  cfg.onEvent = (ev: SimEvent) => {
    events.push(ev as any);
  };
  cfg.overrides = Object.assign({}, cfg.overrides || {}, {
    [SLUG]: patched(extra),
  });
  return { res: runComp(cfg), events };
}

// ---------- effect predicates ----------

const IS_HITRATE: Pred = (e) => e.kind === 'buff' && e.stat === 'hitRatePct';
const IS_S1_ATK: Pred = (e) =>
  e.kind === 'buff' && e.stat === 'atkPct' && Math.abs(e.value - 30) < 0.05;
const IS_MAXHP: Pred = (e) =>
  e.kind === 'buff' &&
  [
    'targetMaxHpPct',
    'casterMaxHpPct',
    'maxHpPct',
    'highestAllyMaxHpPct',
  ].indexOf(e.stat) >= 0;
const IS_ARM_ATK: Pred = (e) =>
  e.kind === 'buff' &&
  ['casterAtkPct', 'highestAllyAtkPct'].indexOf(e.stat) >= 0 &&
  Math.abs(e.value - 80) < 0.05;
const IS_AD40: Pred = (e) =>
  e.kind === 'buff' &&
  e.stat === 'attackDamagePct' &&
  Math.abs(e.value - 40) < 0.05;
const IS_AD50: Pred = (e) =>
  e.kind === 'buff' &&
  e.stat === 'attackDamagePct' &&
  Math.abs(e.value - 50) < 0.05;
const IS_HEAL: Pred = (e) => e.kind === 'heal';
// broad on purpose: the 5x243% line could be authored as a dot, 5 flatDamage effects or a fold
const IS_BURST_DMG: Pred = (e) =>
  ['flatDamage', 'dot', 'hitRepeat', 'storedHit', 'stackedNuke'].indexOf(
    e.kind
  ) >= 0;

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
  return r.events.filter((e) => e.kind === 'buffApply' && pred(e));
}

function selfIdx(r: Run): number {
  const e = r.events.find(
    (ev) =>
      ev.kind === 'buffApply' &&
      ev.stat === 'hitRatePct' &&
      ev.targetSlug === SLUG
  );
  if (!e)
    throw new Error(
      SLUG + ': no hitRatePct self-apply - S1 Hit Rate line missing?'
    );
  return e.casterIdx;
}

function burstHits(res: any): any[] {
  const row: any = unitOf(res, SLUG);
  if (!Array.isArray(row.events))
    throw new Error(SLUG + ': result row exposes no events[]');
  return row.events.filter(
    (e: any) => e.kind === 'damage' && e.srcSlot === 'burst'
  );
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
    expect(
      R_BASE.events.filter((e) => e.kind === 'fullBurstStart').length
    ).toBeGreaterThan(1);
  });
});

describe('dorothy-goddess S1-a - battle-start self stats', () => {
  it('Hit Rate +22.37% is granted to HERSELF ONLY (scope: self, not allies)', () => {
    const hr = applies(
      R_BASE,
      (e) => e.stat === 'hitRatePct' && e.casterIdx === IDX
    );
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
    expect(totals(R_BASE.res)[SLUG]).toBeGreaterThan(
      totals(R_NO_ATK30.res)[SLUG]
    );
    // ...and nobody else's does: casterAtkPct resolves off STATIC ATK, so her own % buffs must not
    // propagate through the Expansive Armament grant. Nearest-wrong (target allies, or a live-ATK
    // basis for the grant) moves teammates here.
    expect(teammates(R_NO_ATK30.res)).toEqual(teammates(R_BASE.res));
  });

  it('Max HP +30% is modeled, self-scoped, and offensively inert', () => {
    const hp = applies(
      R_BASE,
      (e) =>
        ['maxHpFlat', 'targetMaxHpPct', 'maxHpPct'].indexOf(e.stat) >= 0 &&
        e.casterIdx === IDX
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
      applies(
        R_BASE,
        (e) => e.stat === 'elemAdvantageDamagePct' && e.casterIdx === IDX
      )
    ).toHaveLength(0);
  });
});

describe('dorothy-goddess S1-b - Expansive Armament ally ATK', () => {
  it('grants a CASTER-scaled FLAT ATK add to all four allies, self included', () => {
    const arm = applies(
      R_BASE,
      (e) => e.stat === 'casterAtkPct' && e.casterIdx === IDX
    );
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
      applies(
        R_BASE,
        (e) =>
          e.stat === 'atkPct' &&
          Math.abs(e.value - 80) < 0.05 &&
          e.casterIdx === IDX
      )
    ).toHaveLength(0);
  });

  it('the grant is GATED on the Expansive Armament window, not permanent', () => {
    const arm = applies(
      R_BASE,
      (e) => e.stat === 'casterAtkPct' && e.casterIdx === IDX
    );
    // permanent-from-battle-start would apply once per ally (4 events) and never again;
    // a dead gate would apply 0. Both fail here.
    expect(arm.length).toBeGreaterThan(COMP_SIZE);
    // and removing the gate OVER-CREDITS: strictly more team damage with ~100% uptime.
    expect(teamTotal(R_ARM_PERMANENT.res)).toBeGreaterThan(
      teamTotal(R_BASE.res)
    );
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
      r.events.filter(
        (e) =>
          e.kind === 'buffApply' && e.casterIdx !== IDX && e.casterIdx !== null
      ).length;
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
      (e) => IS_AD50(e) && e.casterIdx === IDX && e.targetSlug === SLUG
    );
    expect(selfAd50.length).toBe(CASTS);
    for (let i = 0; i < CASTS; i++) {
      expect(
        Math.abs(selfAd50[i].expiresFrame - AD40[i].expiresFrame - 300)
      ).toBeLessThanOrEqual(2);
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
          .map((e) => e.stat)
      )
    ).sort();
    for (const s of seen) expect(allowed).toContain(s);
  });

  it.skip('Wind-Code conversion yields x1.10 against a Wind boss - GAP: controlComp pins a Fire boss and the harness exposes no documented lever to set the boss element, so only the inert case is testable here', () => {});
});
```

## 6. S6 BLIND OVERRIDE-WRITER (claude-opus-5, blind — kit-parse BLIND-STUDY)

### 6a. blind override

```json
{
  "slug": "dorothy-goddess",
  "skill1": [
    {
      "slot": "skill1",
      "trigger": {
        "kind": "battleStart"
      },
      "target": {
        "kind": "self"
      },
      "effects": [
        {
          "kind": "buff",
          "stat": "hitRatePct",
          "value": 22.37
        },
        {
          "kind": "buff",
          "stat": "atkPct",
          "value": 30
        },
        {
          "kind": "buff",
          "stat": "targetMaxHpPct",
          "value": 30
        },
        {
          "kind": "advantageVs",
          "element": "Wind"
        }
      ]
    },
    {
      "slot": "skill1",
      "trigger": {
        "kind": "burstCast"
      },
      "target": {
        "kind": "allies"
      },
      "effects": [
        {
          "kind": "buff",
          "stat": "casterAtkPct",
          "value": 80,
          "durationSec": 10
        }
      ]
    }
  ],
  "skill2": [
    {
      "slot": "skill2",
      "trigger": {
        "kind": "interval",
        "sec": 10
      },
      "target": {
        "kind": "allies"
      },
      "effects": [
        {
          "kind": "heal",
          "ticks": 5,
          "intervalSec": 1
        },
        {
          "kind": "shield",
          "maxHpPct": 25
        }
      ]
    }
  ],
  "burst": [
    {
      "slot": "burst",
      "trigger": {
        "kind": "burstCast"
      },
      "target": {
        "kind": "self"
      },
      "effects": [
        {
          "kind": "selfStatus",
          "name": "Expansive Armament Activated",
          "durationSec": 10
        },
        {
          "kind": "buff",
          "stat": "attackDamagePct",
          "value": 40,
          "durationSec": 10
        }
      ]
    },
    {
      "slot": "burst",
      "trigger": {
        "kind": "burstCast"
      },
      "target": {
        "kind": "enemy"
      },
      "effects": [
        {
          "kind": "dot",
          "atkPct": 243,
          "durationSec": 5,
          "intervalSec": 1,
          "crit": true
        }
      ]
    },
    {
      "slot": "burst",
      "trigger": {
        "kind": "burstCast"
      },
      "target": {
        "kind": "allies"
      },
      "effects": [
        {
          "kind": "buff",
          "stat": "attackDamagePct",
          "value": 50,
          "durationSec": 15
        }
      ]
    }
  ],
  "unmodeled": {
    "skill1": [],
    "skill2": [
      "Activates every 20 sec. Affects all allies whose cover has been destroyed.",
      "Rebuilds cover with 100% HP."
    ],
    "burst": [
      "Function: <flavor restatement of Effect 1 + Effect 2; no independent mechanic> (trimmed per content gate)"
    ]
  },
  "caveats": [
    "HYPOTHESIS override: every magnitude is the literal kit number, but every TRIGGER WINDOW below is inferred, not stated.",
    "Burst Effect 2 repeat count is the load-bearing ambiguity: 'Activates every 1 sec … Attacks 5 times' is modeled CONSERVATIVELY as 5 total 1-sec procs (dot durationSec 5, intervalSec 1). The merge reading — 5 hits PER second-activation across the 10 s mode = 50 instances — is 10x this total. ⚑ flags[2].",
    "Skill1's 'only while in the Expansive Armament Activated state' ally ATK line is keyed to her OWN burstCast + durationSec 10, NOT requiresSelfStatus: the only opener of that state is her own burst block, and a passive-trigger block carrying requiresSelfStatus would be evaluated at setup (status closed) and die for the fight, while a burstCast-triggered block gated on a status opened by a different slot on the SAME frame has undefined ordering. Trigger identity is still kit-faithful per the HARD RULE (self mode in the unit's own burst block => burst-cast): it fires only on rotations she bursts.",
    "The 10 s mode length is borrowed from burst Effect 1's stated 'for 10 sec'. The kit never states how long Expansive Armament Activated itself lasts; if it outlives the 40% Attack Damage line, both the selfStatus duration and the skill1 80%-of-caster-ATK window are UNDER-credited.",
    "Burst dot ticks land INSIDE the Full Burst window, so noFb is deliberately NOT set (FB-by-timing default ON). The prior-9 'burst-cast damage is FB-exempt' rule applies to instant on-cast hits, which this is not — the first tick is 1 s post-cast.",
    "'This effect cannot be removed' (skill1 element conversion, burst Effect 1) is inert at scope: nothing in-sim cleanses buffs.",
    "Skill1's self Max HP +30% is offensively inert today (she carries no atkOfMaxHpPct conversion) but is kept per the HP-scaler prior as a future consumer feed.",
    "Skill2's stored-excess-healing pool is encoded as a shield event so heal/shield-synergy partners (on-shielded triggers) see it; the 4-stack cap (=> up to 100% of her max HP stored) has no schema expression and no consumer at scope. Whether the real stored-heal barrier counts as a Shield for 'if a Shield is set' gates is UNKNOWN. ⚑ flags[6].",
    "Weapon-swap shot economy: N/A — no weaponSwap line anywhere in this kit, so the usual swap ⚑ does not apply.",
    "noRange not set anywhere (engine-automatic, per methodology)."
  ],
  "note": "PARSER BASELINE (HYPOTHESIS — NOT a validated model). Every ⚑ below is an UNMEASURED estimate; hand-tune + record against a real fight before trusting any number. Blind second read of the kit prose only (no test/override/probe data consulted). Load-bearing guesses, in order of damage impact: (1) burst Effect 2 read as 5 total 1-sec procs of 243% rather than 5 hits per proc across the 10 s mode — a 10x swing on her entire burst damage; (2) the 10 s Expansive Armament window inferred from Effect 1, which sets BOTH the selfStatus length and the skill1 ally 'ATK +80% of skill user's ATK' uptime — her single largest team contribution; (3) that ally 80% line keyed to her own burstCast (fires only on rotations she bursts) instead of any team Full Burst. Skill2 is modeled for its TANDEM value only (recovery + shield events for on-heal / on-shield partners); no HP pool, no cover, so its defensive payload is intentionally unvalued rather than skipped.",
  "hasPierce": false
}
```

### 6b. blind audit + flags

```json
{
  "slug": "dorothy-goddess",
  "model": "claude-opus-5",
  "audit": [
    {
      "slot": "skill1",
      "kitLine": "■ Activates at the start of battle.",
      "status": "IMPLEMENTED",
      "effectOrReason": "Block 1 trigger {kind:'battleStart'}, target self (durationSec omitted => permanent; battleStart over passive so a future duration is expressible)."
    },
    {
      "slot": "skill1",
      "kitLine": "Hit Rate ▲ 22.37% continuously.",
      "status": "IMPLEMENTED",
      "effectOrReason": "buff hitRatePct 22.37 (Hit-Rate => core lift, per HARD RULE: never skipped). Magnitude-to-core mapping is engine-side and measured-only ⛑ flags[5]."
    },
    {
      "slot": "skill1",
      "kitLine": "ATK ▲ 30% continuously.",
      "status": "IMPLEMENTED",
      "effectOrReason": "buff atkPct 30, self, permanent (scales her own ATK => feeds the casterAtkPct grant she hands allies)."
    },
    {
      "slot": "skill1",
      "kitLine": "Max HP ▲ 30% continuously.",
      "status": "IMPLEMENTED",
      "effectOrReason": "buff targetMaxHpPct 30 (plain 'Max HP ▲ X%' => target's own Max HP, not casterMaxHpPct). Self-targeted, so it legally feeds an atkOfMaxHpPct conversion under the e3 scope rule; she has none, kept per prior 7."
    },
    {
      "slot": "skill1",
      "kitLine": "Converts damage to Elem. Adv. vs Wind",
      "status": "IMPLEMENTED",
      "effectOrReason": "advantageVs {element:'Wind'} — a clean x1.10 when the boss is Wind; kit carries NO elemental-advantage damage buff (no 'Superior Elemental Code' style line), so nothing beyond the 1.10 is modeled. Inert vs the neutral scope-lock boss."
    },
    {
      "slot": "skill1",
      "kitLine": "■ only while in Expansive Armament",
      "status": "IMPLEMENTED",
      "effectOrReason": "Block 2 gate. Expressed as trigger {kind:'burstCast'} + durationSec 10 rather than requiresSelfStatus — see caveat 3 for why (setup-time evaluation / same-frame cross-slot ordering)."
    },
    {
      "slot": "skill1",
      "kitLine": "ATK ▲ 80% of skill user's ATK cont.",
      "status": "IMPLEMENTED",
      "effectOrReason": "buff casterAtkPct 80, target allies (includes self), durationSec 10. 'of the skill user's ATK' => casterAtkPct (flat add resolved from her staticAtk at apply time), NOT atkPct. 'continuously' is scoped by the state, not the fight. ⛑ flags[4] on the window."
    },
    {
      "slot": "skill2",
      "kitLine": "■ Activates every 10 sec. All allies.",
      "status": "IMPLEMENTED",
      "effectOrReason": "trigger {kind:'interval', sec:10}, target allies. No activation clause beyond the timer => interval. First-fire phase t=10 is the engine convention ⛑ flags[8]."
    },
    {
      "slot": "skill2",
      "kitLine": "Stores excess healing, up to 25% maxHP",
      "status": "IMPLEMENTED",
      "effectOrReason": "shield {maxHpPct:25} — modeled for the tandem channel (emits shielded events => fires partners' 'shielded' triggers); heal/shield lines are never skipped on isolation. No HP pool at scope, so the stored amount itself is unvalued."
    },
    {
      "slot": "skill2",
      "kitLine": "Stacks up to 4 times. Continuous.",
      "status": "IMPLEMENTED",
      "effectOrReason": "Partially: re-applied every 10 s by the same block (refresh), but the schema's shield effect has no maxStacks, so the 4x cap (=> 100% of her max HP stored) is recorded in caveats, not encoded. No consumer reads stored-heal depth at scope. ⛑ flags[6]."
    },
    {
      "slot": "skill2",
      "kitLine": "Restores 3.85% final maxHP/s for 5 sec",
      "status": "IMPLEMENTED",
      "effectOrReason": "heal {ticks:5, intervalSec:1}, target allies — 5 recovery events over 5 s, keeping on-recovery consumers (Crown-style 'when recovery takes effect') refreshed rather than collapsing an HoT to one event. HP amount not modeled by the schema."
    },
    {
      "slot": "skill2",
      "kitLine": "■ every 20 sec. Allies w/ cover down.",
      "status": "SKIPPED",
      "effectOrReason": "No cover model and no expressible target set ('allies whose cover has been destroyed'); the block's sole payload is the cover rebuild below, which emits neither a recovery nor a shield event, so there is no tandem channel to preserve. Verbatim in unmodeled.skill2."
    },
    {
      "slot": "skill2",
      "kitLine": "Rebuilds cover with 100% HP.",
      "status": "SKIPPED",
      "effectOrReason": "Cover HP is unmodeled at scope (immortal boss deals no damage); not a heal/shield/DEF/ammo/weapon-state line, so the never-skip rules do not reach it. Verbatim in unmodeled.skill2."
    },
    {
      "slot": "burst",
      "kitLine": "■ Affects self. / Expansive Armament",
      "status": "IMPLEMENTED",
      "effectOrReason": "selfStatus {name:'Expansive Armament Activated', durationSec:10} on trigger burstCast — the kit-named self mode skill1 reads. Duration inferred from Effect 1 ⛑ flags[3]."
    },
    {
      "slot": "burst",
      "kitLine": "Function: Dorothy awakens the power…",
      "status": "SKIPPED",
      "effectOrReason": "Flavor/summary line restating Effect 1 (self buff) + Effect 2 (1-sec random-enemy damage); encoding it would double-book both. Recorded in unmodeled.burst (trimmed per the content gate rather than echoed in full)."
    },
    {
      "slot": "burst",
      "kitLine": "Effect 1: self Atk Dmg ▲ 40% /10 sec",
      "status": "IMPLEMENTED",
      "effectOrReason": "buff attackDamagePct 40, target self, durationSec 10 ('Attack Damage' => additive Damage Up bucket). 'Cannot be removed' inert at scope."
    },
    {
      "slot": "burst",
      "kitLine": "Effect 2: every 1s, 1 random enemy",
      "status": "IMPLEMENTED",
      "effectOrReason": "Trigger identity: the repeat lives inside her own burst block => burstCast-keyed, target enemy. Single random target at scope = the one boss, so 'random' costs nothing."
    },
    {
      "slot": "burst",
      "kitLine": "Deals 243% of final ATK. Attacks 5x.",
      "status": "IMPLEMENTED",
      "effectOrReason": "dot {atkPct:243, durationSec:5, intervalSec:1, crit:true} — a BOUNDED 1-sec repeat, which the dot primitive expresses exactly (interval triggers have no proc cap). crit:true pinned explicitly (riders crit at the caster's sheet rate) rather than riding the DOT_CRIT default; never cores (skill damage); noFb NOT set, since the ticks land inside FB. Proc count is the conservative read ⛑ flags[2]."
    },
    {
      "slot": "burst",
      "kitLine": "■ All allies: Atk Dmg ▲ 50% /15 sec",
      "status": "IMPLEMENTED",
      "effectOrReason": "buff attackDamagePct 50, target allies (includes self, so she nets +90% with Effect 1 — both are additive Damage-Up terms), durationSec 15."
    }
  ],
  "flags": [
    {
      "field": "(base stats, not an override field) cadence tuple: hitsPerShot 1 / ammo 120 / reloadFrames 81 / rate_of_fire",
      "estimate": "Use the datamined SMG cadence as handed over; treat reloadFrames 81 and the (unsupplied) rate_of_fire as provisional.",
      "reasoning": "ALWAYS-⛑ #1: rate_of_fire and reloadFrames are known-unreliable datamine fields. Her own damage contribution is small, but cadence sets her burst-gauge generation, which decides how often the team reaches Full Burst and therefore how often her 80%-of-ATK and +50% Attack Damage windows open. The error does not stay local to her damage row.",
      "recipe": "Frame-count one full magazine in a focus recording: pulls from first shot to dry, and reload-start to first shot of the next magazine. Compare the implied pulls/s and reload frames against the datamine; pin in docs/probe-runs.md."
    },
    {
      "field": "override.skill1[1].effects[0].durationSec (80% casterAtkPct) + override.burst[0].effects[0].durationSec (selfStatus)",
      "estimate": "10 sec, both.",
      "reasoning": "The kit never states how long 'Expansive Armament Activated' lasts. The only number attached to the mode is Effect 1's 'for 10 sec', so the mode is assumed coterminous with it. If the state actually runs longer (e.g. 15 s, matching the ally Attack Damage line), her single biggest team buff is under-credited by 50%; if the state is burst-window-only (10 s is already that), this is right.",
      "recipe": "Focus recording of a rotation she bursts: time the mode's on-screen state icon from cast to lapse, and independently watch an ally's ATK readout for the frame it drops back. The two should agree; if they do not, the icon is the mode and the ATK drop is the buff."
    },
    {
      "field": "override.burst[1].effects[0] (dot durationSec / atkPct) — split-vs-merge on 'Attacks 5 times'",
      "estimate": "5 total procs of 243% (durationSec 5, intervalSec 1) = 1215% of final ATK per burst. ALTERNATIVE: 5 hits per second-activation across the 10 s mode = 50 x 243% = 12150%, i.e. 10x.",
      "reasoning": "ALWAYS-⛑ #5. 'Activates every 1 sec' + 'Attacks 5 times' admits two readings: 5 is the number of ACTIVATIONS (my model, bounding the repeat at 5 s) or the number of HITS PER activation (with the mode's 10 s bounding the repeat). The official kit format does commonly use 'Attacks N time(s)' for hits-per-activation, which argues for the merge reading — but that reading puts a Burst-II Supporter's burst damage in nuke territory, and nothing in the prose bounds the repeat except the 10 s I already had to infer (flags[2] above). Two inferences stacked multiplicatively is exactly where a blind parser should refuse to guess precisely, so I took the conservative read and am flagging the 10x rather than shipping it silently.",
      "recipe": "Popup-read one burst in a focus recording: count damage numbers per second (1 vs 5) and count the seconds they keep appearing (5 vs 10). Cross-check the per-hit magnitude against her sheet ATK x 2.43 x the active Damage-Up stack — if each popup reads ~243% the hits are separate instances; if it reads ~1215% they are merged into one number per second."
    },
    {
      "field": "override.skill1[1].trigger (burstCast vs fullBurstEnter)",
      "estimate": "burstCast — fires only on rotations Dorothy: Goddess herself casts.",
      "reasoning": "HARD RULE on trigger fidelity: the gate is a self mode granted by her OWN burst block, so it is burst-cast, never full-burst-enter. Keying it to fullBurstEnter would OVER-CREDIT in any comp with another Burst II unit that takes the stage-2 slot instead of her. As a Burst II with a 20 s cooldown she does take most stage-2 slots, so the two readings coincide on a single-B2 comp and diverge only in double-B2 comps — which is precisely where a grader would not notice the error.",
      "recipe": "Run a two-Burst-II comp and confirm the 80% ally-ATK buffApply (stat casterAtkPct, flat-resolved) appears ONLY on rotations where her burstCast event fires, not on every fullBurstStart."
    },
    {
      "field": "override.skill1[0].effects[0] (hitRatePct 22.37) — Hit-Rate => core magnitude",
      "estimate": "Ship the literal 22.37 and let the engine's hrCoreMult convert it; the CONVERSION, not the kit number, is the unmeasured quantity.",
      "reasoning": "ALWAYS-⛑ #7: the core-hit lift a given Hit Rate percentage actually buys is a measured-only engine parameter, derived rather than kit-stated. Her 22.37 is self-scoped, so the error is confined to her own core rate and does not propagate to the team.",
      "recipe": "Existing-artifact first (non-negotiable #8): if a scripts/tests/engine pin or a docs/probe-data entry already anchors hrCoreMult for another Hit-Rate carrier, that IS the independent method — run it and stop. Only if none exists, compare her core-hit fraction in a focus recording against an otherwise-identical run with HRCORE=0."
    },
    {
      "field": "override.skill2[0].effects[1] (shield maxHpPct 25) — stored-healing encoded as a shield",
      "estimate": "Emit it as a shield event, maxHpPct 25, no duration (permanent at scope); 4-stack cap unencoded.",
      "reasoning": "Prior 4 forbids skipping heal/shield lines on isolation, since a teammate's on-shielded trigger may consume them. But 'stores excess healing' is a stored-heal barrier, and whether the game counts it as a Shield for 'if a Shield is set in front of this unit' gates is UNKNOWN — this encoding could hand a partner a shield-gated buff the real kit never opens. It is the modeling choice most likely to be wrong in the OVER-crediting direction, so it needs adjudication, not just a passing note.",
      "recipe": "Take any unit with a requiresShielded / 'shielded' trigger into a comp with her and watch the partner's gated buff: if the real kit's stored healing does not satisfy the shield check, the buff should never fire from her skill2 alone. Until that is run, treat the shield event as a HYPOTHESIS and consider dropping it to a heal-only block."
    },
    {
      "field": "override.burst[1].effects[0].noFb (deliberately unset) — per-kit noFb",
      "estimate": "OFF: the ticks take the +50% Full Burst major by landing timing.",
      "reasoning": "ALWAYS-⛑ #6 — per-kit noFb is measured-only and defaults off. Prior 9's 'burst-cast damage is FB-exempt' carve-out is about INSTANT on-cast hits that land before the FB window opens; these ticks start 1 s after the cast, inside the window, so the carve-out does not apply. Setting noFb here on the strength of the cast keying would under-credit the whole burst by a third.",
      "recipe": "Compare one tick's popup magnitude inside Full Burst against the same tick after the window ends (if the repeat outlives FB) — a clean 1.5x ratio confirms noFb stays off."
    },
    {
      "field": "override.skill2[0].trigger.sec (interval first-fire phase)",
      "estimate": "First fire at t=10 s (engine convention), not t=0.",
      "reasoning": "'Activates every 10 sec' does not say whether the first activation is at battle start or after one full period. The convention costs one heal/shield cycle at the head of the fight. Her skill2 carries no damage, so the impact is limited to how early an on-recovery partner's buff first comes up.",
      "recipe": "Read the first recovery popup's timestamp in a focus recording; if it lands at ~0 s rather than ~10 s, the block needs a battle-start companion."
    },
    {
      "field": "override.skill2[0].effects[1] — stored-heal pool steady state (4 stacks)",
      "estimate": "No steady-state trajectory derived; pool depth treated as irrelevant at scope.",
      "reasoning": "ALWAYS-⛑ #4 normally wants a derived ramp for a stack/currency pool, but this pool is fed by EXCESS HEALING against an immortal boss that deals no damage — 'excess' is undefined at scope, nothing consumes the pool, and no kit line of hers scales off its depth. Deriving a trajectory here would be inventing a number with no consumer, which is the fudge the prime directive forbids.",
      "recipe": "Only becomes measurable in a scope with incoming boss damage. If an HP pool is ever modeled, derive from: healing delivered per 10 s cycle minus HP missing, capped at 25% max HP per stack, 4 stacks."
    }
  ]
}
```

### 6c. block-level diff — DRIVER vs BLIND override

### skill1: 2 identical block(s); 0 driver-only; 0 blind-only

### skill2: 0 identical block(s); 1 driver-only; 1 blind-only

- DRIVER ONLY: {"trigger":{"kind":"interval","sec":10},"target":{"kind":"allies"},"effects":[{"kind":"heal","ticks":5,"intervalSec":1}],"gates":{}}
- BLIND ONLY: {"trigger":{"kind":"interval","sec":10},"target":{"kind":"allies"},"effects":[{"kind":"heal","ticks":5,"intervalSec":1},{"kind":"shield","maxHpPct":25}],"gates":{}}

### burst: 1 identical block(s); 2 driver-only; 2 blind-only

- DRIVER ONLY: {"trigger":{"kind":"burstCast"},"target":{"kind":"self"},"effects":[{"kind":"buff","stat":"attackDamagePct","value":40,"durationSec":10}],"gates":{}}
- DRIVER ONLY: {"trigger":{"kind":"burstCast"},"target":{"kind":"enemy"},"effects":[{"kind":"dot","atkPct":1215,"durationSec":10,"intervalSec":1}],"gates":{}}
- BLIND ONLY: {"trigger":{"kind":"burstCast"},"target":{"kind":"self"},"effects":[{"kind":"selfStatus","name":"Expansive Armament Activated","durationSec":10},{"kind":"buff","stat":"attackDamagePct","value":40,"durationSec":10}],"gates":{}}
- BLIND ONLY: {"trigger":{"kind":"burstCast"},"target":{"kind":"enemy"},"effects":[{"kind":"dot","atkPct":243,"durationSec":5,"intervalSec":1,"crit":true}],"gates":{}}

## 7. THE DRIVER'S IMPLEMENTATION

### 7a. src/skills/overrides/dorothy-goddess.json

```json
{
  "note": "Dorothy: Goddess (slug dorothy-goddess) — SMG/Supporter/Water/Pilgrim, Burst II cd 20s, ammo 120. A variant, distinct from the base AR/Burst I unit and from dorothy-serendipity (SG attacker). Kit-autonomy gauntlet 2027-01-01. SKILL1 (battle start, self, permanent — 'continuously' with no deactivation): Hit Rate ▲ 22.37% (hitRatePct, the engine's core-hit lift), ATK ▲ 30% (atkPct), Max HP ▲ 30% (targetMaxHpPct — kept as its stat; no Max-HP-scaled ATK reader in her kit, so it moves no damage), and 'Converts damage to Elemental Advantage damage against Wind Code enemies' as advantageVs Wind (her damage counts as elementally advantaged vs a Wind boss — the plain ×1.1 element major, no extra Elemental Advantage Damage ▲ magnitude; inert vs every other boss element, and moot vs Fire where Water is already advantaged). 'Activates only while in the Expansive Armament Activated state. Affects all allies. ATK ▲ 80% of the skill user's ATK' = burstCast → all allies (self included — the kit says all allies, not except self) casterAtkPct 80 for 10 sec: Expansive Armament Activated is the state HER burst casts, and its duration is read off Effect 1's 'for 10 sec' (⚑ the state's own duration is not stated). SKILL2: every 10 sec (interval 10, first at t=10) → all allies heal-over-time, 5 recovery events 1 sec apart (heal ticks 5) — no HP pool is modeled; the events exist so on-recovery teammates (crown-style 'when recovery takes effect') see them. The excess-healing store and the cover rebuild are unmodeled (no HP / cover model). BURST (Expansive Armament Activated, all keyed to HER cast): Effect 1 self Attack Damage ▲ 40% for 10 sec (attackDamagePct); Effect 2 'every 1 sec, 1 random enemy, 243% of final ATK, attacks 5 times' = a 10-second dot on the boss, one tick per second (10 ticks, the first 1 sec after the cast), each tick 1215% (= 5 hits × 243%, aggregated — the engine is expected-value, so crit is unaffected, and every tick lands inside the chain/Full Burst window where no burst gauge generates). DoT ticks crit at her rate, never core, never take the range bonus, and take the +50% Full Burst major by landing time — all ten land inside the Full Burst her cast opens 52 frames later. Then all allies Attack Damage ▲ 50% for 15 sec. 'This effect cannot be removed' is display-only (nothing dispels in-sim). All magnitudes verbatim from the level-10 kit text.",
  "caveats": [
    "burst Effect 2 HIT COUNT (⚑ structural reading, the load-bearing magnitude of her kit): 'Activates every 1 sec … Attacks 5 times' is modeled as 5 hits of 243% on EVERY 1-second activation across the 10-second state (10 × 1215% = 12150% per cast) — the template little-mermaid's 'Activates every 1 sec … Attacks sequentially 4 times' carries (4 hits per activation, footage-validated on that unit). The alternative reading, 5 activations in total (5 × 243% = 1215% per cast, the periodic effect stopping after 5 sec), is ten times smaller. Estimate: 12150% per cast (shipped) vs 1215%. Recipe: a dorothy-goddess focus recording — count her 243%-sized damage popups after one burst cast: 50 vs 5 is unmistakable. Tier: MEASUREMENT-GATED.",
    "Expansive Armament Activated DURATION (⚑): the state's own duration is not stated in the kit; it is read off Effect 1's 'for 10 sec', which bounds both the all-allies ATK ▲ 80% of her ATK window and the number of Effect 2 ticks (10). Estimate: 10 sec (shipped). Recipe: footage — time the ally ATK-up icon / her 1-per-second damage popups after a cast. Tier: MEASUREMENT-GATED.",
    "burst Effect 2 first-tick phase: the first tick lands 1 sec after her cast (dot convention), not on the cast frame. A tick at the cast frame would land before Full Burst opens and miss the +50% major; the convention puts all ten ticks inside Full Burst."
  ],
  "unmodeled": {
    "skill1": [],
    "skill2": [
      "Stores excess healing, up to 25% of the skill user's max HP. Stacks up to 4 times. This effect is continuous.",
      "■ Activates every 20 sec. Affects all allies whose cover has been destroyed.\nRebuilds cover with 100% HP."
    ],
    "burst": []
  },
  "skill1": [
    {
      "slot": "skill1",
      "trigger": {
        "kind": "battleStart"
      },
      "target": {
        "kind": "self"
      },
      "effects": [
        {
          "kind": "buff",
          "stat": "hitRatePct",
          "value": 22.37
        },
        {
          "kind": "buff",
          "stat": "atkPct",
          "value": 30
        },
        {
          "kind": "buff",
          "stat": "targetMaxHpPct",
          "value": 30
        },
        {
          "kind": "advantageVs",
          "element": "Wind"
        }
      ]
    },
    {
      "slot": "skill1",
      "trigger": {
        "kind": "burstCast"
      },
      "target": {
        "kind": "allies"
      },
      "effects": [
        {
          "kind": "buff",
          "stat": "casterAtkPct",
          "value": 80,
          "durationSec": 10
        }
      ]
    }
  ],
  "skill2": [
    {
      "slot": "skill2",
      "trigger": {
        "kind": "interval",
        "sec": 10
      },
      "target": {
        "kind": "allies"
      },
      "effects": [
        {
          "kind": "heal",
          "ticks": 5,
          "intervalSec": 1
        }
      ]
    }
  ],
  "burst": [
    {
      "slot": "burst",
      "trigger": {
        "kind": "burstCast"
      },
      "target": {
        "kind": "self"
      },
      "effects": [
        {
          "kind": "buff",
          "stat": "attackDamagePct",
          "value": 40,
          "durationSec": 10
        }
      ]
    },
    {
      "slot": "burst",
      "trigger": {
        "kind": "burstCast"
      },
      "target": {
        "kind": "enemy"
      },
      "effects": [
        {
          "kind": "dot",
          "atkPct": 1215,
          "durationSec": 10,
          "intervalSec": 1
        }
      ]
    },
    {
      "slot": "burst",
      "trigger": {
        "kind": "burstCast"
      },
      "target": {
        "kind": "allies"
      },
      "effects": [
        {
          "kind": "buff",
          "stat": "attackDamagePct",
          "value": 50,
          "durationSec": 15
        }
      ]
    }
  ]
}
```

### 7b. scripts/tests/units/dorothy-goddess.test.ts

```ts
// PER-UNIT KIT SPEC — `dorothy-goddess` (Dorothy: Goddess, Supporter/SMG/Water, Burst II, cd 20s,
// ammo 120). VARIANT of base `dorothy` (AR/Burst I) — NOT `dorothy` and NOT `dorothy-serendipity`.
// Kit-autonomy gauntlet 2027-01-01. Tier 2 (a state-gated team buff — "only while in the Expansive
// Armament Activated state" — and burstCast-vs-fullBurstEnter trigger identity on every burst line).
//
// One assertion group per KIT LINE (L1..L9 below), asserted against the SHIPPED override loaded from
// disk. `withPatchedOverride` appears only to build COUNTERFACTUALS (the nearest wrong model each
// assertion must discriminate against).
//
// Kit (blablalink prose, data/characters.json → characters['dorothy-goddess'].skills, level 10):
//   S1 ■ start of battle → self:
//        Hit Rate ▲ 22.37% continuously                                                    [L1]
//        ATK ▲ 30% continuously                                                            [L2]
//        Max HP ▲ 30% continuously                                                         [L3]
//        Converts damage to Elemental Advantage damage against Wind Code enemies (continuous)[L4]
//      ■ only while in the Expansive Armament Activated state → all allies:
//        ATK ▲ 80% of the skill user's ATK continuously                                    [L5]
//   S2 ■ every 10 sec → all allies:
//        Stores excess healing, up to 25% of max HP, stacks ×4                             [UNMODELED]
//        Restores 3.85% of her final max HP every second for 5 sec                         [L6]
//      ■ every 20 sec → allies whose cover is destroyed: Rebuilds cover with 100% HP       [UNMODELED]
//   BU ■ self: Expansive Armament Activated —
//        Effect 1: self Attack Damage ▲ 40% for 10 sec (cannot be removed)                 [L7]
//        Effect 2: every 1 sec → 1 random enemy: 243% of final ATK, attacks 5 times        [L8]
//      ■ all allies: Attack Damage ▲ 50% for 15 sec                                       [L9]
//
// UNMODELED (documented, not asserted — see the override's `unmodeled`): the excess-healing store
// and the cover rebuild (theme 2 — no HP / cover pool in v1; the boss deals no damage).
//
// Readings the spec commits to (the 4 questions — scope · duration · trigger · target set):
//   - "Expansive Armament Activated" is the burst's own 10-second state (Effect 1's "for 10 sec"; the
//     state is what the burst CASTS). So L5 is a burstCast-keyed window of exactly 600f on all four
//     allies (self included — the kit says "all allies", not "all allies (except self)"), and L8's
//     "every 1 sec" ticks for that same 10s: 10 ticks at cast+60f … cast+600f.
//     Nearest-wrong readings: L5 keyed to fullBurstEnter (fires when she is benched), L5 bounded by
//     Full Burst END (652f — another unit's "until Full Burst ends" window), L5 permanent, L5 as each
//     target's own ATK %; L8 dealt once at the cast frame (misses the +50% Full Burst major — the cast
//     lands 22f before FB opens, every tick lands inside it).
//   - L8 "Attacks 5 times" = 5 × 243% per tick, aggregated to ONE 1215% instance per tick (the engine
//     is expected-value, so aggregation is damage-neutral; gauge is moot — every tick lands inside the
//     chain/Full Burst window, where nothing generates gauge). A DoT-kind tick: crit-eligible, never
//     core, never range, +50% by landing time.
//   - L6 is a heal-over-time: 5 recovery events (t0 … t0+4s) every 10s, first at t=10s (interval
//     convention). Nearest-wrong: a single instant heal event (ticks 1).
//   - L4 only matters against a Wind boss (Water is otherwise neutral to Wind).
//
// Fixtures (deterministic, no seed; event log over totals):
//   MAIN    liter (B1) / dorothy-goddess (B2) / `scarlet` (AR/Electric, B3) / `helm` (SR/Water, B3)
//           boss Fire, focus scarlet — she casts stage 2 every rotation, every rotation reaches FB.
//   BENCHED liter / crown / dorothy-goddess / helm — crown (earlier slot, same 20s cd) wins every
//           stage-2 cast, so she NEVER casts.
//   HEAL    liter / dorothy-goddess / crown / scarlet — crown's "when recovery takes effect" block
//           (attackDamagePct 20.99, caster crown) is the observer for her heal events.
//   L4 runs MAIN on a Wind boss (the line's domain) and an Iron boss (neutral — the line inert).
import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../../../src/types.js';
import {
  runComp,
  totals,
  unitOf,
  withPatchedOverride,
} from '../lib/harness.js';

const FPS = 60;
const SLUG = 'dorothy-goddess';

type Damage = Extract<SimEvent, { kind: 'damage' }>;
type BuffApply = Extract<SimEvent, { kind: 'buffApply' }>;
type BurstCast = Extract<SimEvent, { kind: 'burstCast' }>;

const MAIN = ['liter', SLUG, 'scarlet', 'helm'];
const BENCHED = ['liter', 'crown', SLUG, 'helm'];
const HEAL = ['liter', SLUG, 'crown', 'scarlet'];

function run(
  slugs: string[],
  overrides: Record<string, any> = {},
  bossElement: 'Fire' | 'Wind' | 'Iron' = 'Fire'
) {
  const events: SimEvent[] = [];
  const res = runComp({
    slugs,
    bossElement,
    focusSlug: slugs.includes('scarlet') ? 'scarlet' : 'helm',
    overrides,
    cfg: { onEvent: (e) => events.push(e) },
  });
  return {
    events,
    totals: totals(res),
    idx: slugs.indexOf(SLUG),
    staticAtk: unitOf(res, SLUG).staticAtk,
  };
}
type Run = ReturnType<typeof run>;

// ---- readers ----------------------------------------------------------------------------------
const dmg = (evs: SimEvent[]) =>
  evs.filter((e): e is Damage => e.kind === 'damage');
const buffs = (evs: SimEvent[]) =>
  evs.filter((e): e is BuffApply => e.kind === 'buffApply');
const casts = (evs: SimEvent[]) =>
  evs.filter((e): e is BurstCast => e.kind === 'burstCast' && e.slug === SLUG);
const fbStarts = (evs: SimEvent[]) =>
  evs.filter((e) => e.kind === 'fullBurstStart').map((e) => e.frame);
const myBuff = (r: Run, stat: string, value?: number) =>
  buffs(r.events).filter(
    (b) =>
      b.casterIdx === r.idx &&
      b.stat === stat &&
      (value === undefined || b.value === value)
  );
const myBurstDmg = (evs: SimEvent[]) =>
  dmg(evs).filter((d) => d.slug === SLUG && d.srcSlot === 'burst');
const uniq = <T>(xs: T[]) => [...new Set(xs)].sort();

// ---- counterfactual patches -------------------------------------------------------------------
const patch = (mutate: (ov: any) => void) => withPatchedOverride(SLUG, mutate);
const allBlocks = (ov: any) =>
  ['skill1', 'skill2', 'burst'].flatMap((s) => ov[s] as any[]);
/** The block carrying an effect matching `pred`; throws if absent (stale fixture). */
const blockWith = (ov: any, pred: (e: any) => boolean) => {
  const b = allBlocks(ov).find((x) => x.effects.some(pred));
  if (!b) {
    throw new Error(`${SLUG}: expected effect missing — fixture is stale`);
  }
  return b;
};
const effectOf = (ov: any, pred: (e: any) => boolean) =>
  blockWith(ov, pred).effects.find(pred);
const dropEffect = (ov: any, pred: (e: any) => boolean) => {
  const b = blockWith(ov, pred);
  b.effects = b.effects.filter((e: any) => !pred(e));
};
const isStat = (stat: string, value?: number) => (e: any) =>
  e.kind === 'buff' &&
  e.stat === stat &&
  (value === undefined || e.value === value);
const isDot = (e: any) => e.kind === 'dot';
const isHeal = (e: any) => e.kind === 'heal';
const isAdv = (e: any) => e.kind === 'advantageVs';

const noHitRate = patch((ov) => dropEffect(ov, isStat('hitRatePct')));
const noAtk = patch((ov) => dropEffect(ov, isStat('atkPct', 30)));
const atkTimed = patch((ov) => {
  effectOf(ov, isStat('atkPct', 30)).durationSec = 10;
});
const noMaxHp = patch((ov) => dropEffect(ov, isStat('targetMaxHpPct')));
const noAdv = patch((ov) => dropEffect(ov, isAdv));
const l5AsFbEnter = patch((ov) => {
  blockWith(ov, isStat('casterAtkPct')).trigger = { kind: 'fullBurstEnter' };
});
const l5SelfOnly = patch((ov) => {
  blockWith(ov, isStat('casterAtkPct')).target = { kind: 'self' };
});
const l5ExcludeSelf = patch((ov) => {
  blockWith(ov, isStat('casterAtkPct')).target = {
    kind: 'allies',
    excludeSelf: true,
  };
});
const l5Permanent = patch((ov) => {
  delete effectOf(ov, isStat('casterAtkPct')).durationSec;
});
const l5ToFbEnd = patch((ov) => {
  effectOf(ov, isStat('casterAtkPct')).durationSec = 652 / FPS;
});
const l5OwnAtk = patch((ov) => {
  effectOf(ov, isStat('casterAtkPct')).stat = 'atkPct';
});
const healInstant = patch((ov) => {
  delete effectOf(ov, isHeal).ticks;
});
const noHeal = patch((ov) => dropEffect(ov, isHeal));
const l7Allies = patch((ov) => {
  blockWith(ov, isStat('attackDamagePct', 40)).target = { kind: 'allies' };
});
const l8AtCast = patch((ov) => {
  const b = blockWith(ov, isDot);
  b.effects = b.effects.map((e: any) =>
    isDot(e) ? { kind: 'flatDamage', atkPct: 12150 } : e
  );
});
const l8OneHit = patch((ov) => {
  effectOf(ov, isDot).atkPct = 243;
});
const l8Sustained = patch((ov) => {
  effectOf(ov, isDot).flavor = 'sustained';
});
const l9SelfOnly = patch((ov) => {
  blockWith(ov, isStat('attackDamagePct', 50)).target = { kind: 'self' };
});
const l9Ten = patch((ov) => {
  effectOf(ov, isStat('attackDamagePct', 50)).durationSec = 10;
});
const burstAsFbEnter = patch((ov) => {
  for (const b of ov.burst) {
    b.trigger = { kind: 'fullBurstEnter' };
  }
});

// ---- runs (hoisted: each is a full 180s sim) --------------------------------------------------
const main = run(MAIN);
const benched = run(BENCHED);
const heal = run(HEAL);
const mainNoHitRate = run(MAIN, { [SLUG]: noHitRate });
const mainNoAtk = run(MAIN, { [SLUG]: noAtk });
const mainAtkTimed = run(MAIN, { [SLUG]: atkTimed });
const mainNoMaxHp = run(MAIN, { [SLUG]: noMaxHp });
const wind = run(MAIN, {}, 'Wind');
const windNoAdv = run(MAIN, { [SLUG]: noAdv }, 'Wind');
const iron = run(MAIN, {}, 'Iron');
const ironNoAdv = run(MAIN, { [SLUG]: noAdv }, 'Iron');
const benchedL5FbEnter = run(BENCHED, { [SLUG]: l5AsFbEnter });
const mainL5SelfOnly = run(MAIN, { [SLUG]: l5SelfOnly });
const mainL5ExcludeSelf = run(MAIN, { [SLUG]: l5ExcludeSelf });
const mainL5Permanent = run(MAIN, { [SLUG]: l5Permanent });
const mainL5ToFbEnd = run(MAIN, { [SLUG]: l5ToFbEnd });
const mainL5OwnAtk = run(MAIN, { [SLUG]: l5OwnAtk });
const healInstantRun = run(HEAL, { [SLUG]: healInstant });
const healNoHeal = run(HEAL, { [SLUG]: noHeal });
const mainL7Allies = run(MAIN, { [SLUG]: l7Allies });
const mainL8AtCast = run(MAIN, { [SLUG]: l8AtCast });
const mainL8OneHit = run(MAIN, { [SLUG]: l8OneHit });
const mainL8Sustained = run(MAIN, { [SLUG]: l8Sustained });
const mainL9SelfOnly = run(MAIN, { [SLUG]: l9SelfOnly });
const mainL9Ten = run(MAIN, { [SLUG]: l9Ten });
const benchedBurstFbEnter = run(BENCHED, { [SLUG]: burstAsFbEnter });

const castList = casts(main.events);
const castFrames = castList.map((c) => c.frame);
const ME = main.idx;

describe('dorothy-goddess — kit spec', () => {
  it('fixture sanity: she casts at stage 2 every rotation and every rotation reaches Full Burst', () => {
    expect(castList.length).toBeGreaterThanOrEqual(8);
    expect(castList.every((c) => c.stage === 2)).toBe(true);
    expect(fbStarts(main.events).length).toBe(castList.length);
    // each of her casts opens a Full Burst: 52f later on the plain chain (30f gap + 22f B3→FB),
    // later when a boss transition delays the stage-3 cast (one rotation on this fixture)
    const fbs = fbStarts(main.events);
    const lag = castFrames.map((c) => fbs.find((f) => f > c)! - c);
    expect(lag.every((l) => l >= 52 && l <= 120)).toBe(true);
    expect(lag.filter((l) => l === 52).length).toBeGreaterThanOrEqual(
      castFrames.length - 2
    );
  });

  it('benched fixture sanity: crown wins every stage-2 cast, she never casts', () => {
    expect(casts(benched.events)).toEqual([]);
    expect(fbStarts(benched.events).length).toBeGreaterThanOrEqual(5);
  });

  describe('L1 — S1 Hit Rate ▲ 22.37% continuously, self', () => {
    const applied = myBuff(main, 'hitRatePct');
    it('applies once at t=0 to self, value 22.37, no expiry', () => {
      expect(applied.length).toBe(1);
      expect(applied[0].frame).toBe(0);
      expect(applied[0].targetIdx).toBe(ME);
      expect(applied[0].value).toBe(22.37);
      expect(applied[0].expiresFrame).toBeNull();
    });
    it('DISCRIMINATING vs a silent drop: the dropped model has no Hit Rate event and a lower total (core-hit lift)', () => {
      expect(myBuff(mainNoHitRate, 'hitRatePct')).toEqual([]);
      expect(mainNoHitRate.totals[SLUG]).toBeLessThan(main.totals[SLUG]);
    });
  });

  describe('L2 — S1 ATK ▲ 30% continuously, self', () => {
    const applied = myBuff(main, 'atkPct', 30);
    it('applies once at t=0 to self with NO expiry', () => {
      expect(applied.length).toBe(1);
      expect(applied[0].frame).toBe(0);
      expect(applied[0].targetIdx).toBe(ME);
      expect(applied[0].expiresFrame).toBeNull();
    });
    it('IS LOAD-BEARING: removing it lowers her total', () => {
      expect(mainNoAtk.totals[SLUG]).toBeLessThan(main.totals[SLUG]);
    });
    it('DISCRIMINATING: a timed ("for 10 sec") reading carries an expiry and deals less', () => {
      const cf = myBuff(mainAtkTimed, 'atkPct', 30);
      expect(cf[0].expiresFrame).toBe(10 * FPS);
      expect(mainAtkTimed.totals[SLUG]).toBeLessThan(main.totals[SLUG]);
    });
  });

  describe('L3 — S1 Max HP ▲ 30% continuously, self (kept as its stat; no v1 damage consumer)', () => {
    // targetMaxHpPct resolves at apply time to a flat Max HP self-grant (the maxHpFlat event)
    const applied = myBuff(main, 'maxHpFlat').filter((b) => b.frame === 0);
    it('exists as a self Max HP grant (targetMaxHpPct 30 → maxHpFlat): once at t=0, self, no expiry', () => {
      const shipped = withPatchedOverride(SLUG, () => {}) as any;
      expect(effectOf(shipped, isStat('targetMaxHpPct')).value).toBe(30);
      expect(applied.length).toBe(1);
      expect(applied[0].value).toBeGreaterThan(0);
      expect(applied[0].frame).toBe(0);
      expect(applied[0].targetIdx).toBe(ME);
      expect(applied[0].expiresFrame).toBeNull();
    });
    it('DISCRIMINATING vs a silent drop, and inert by mechanism (no atkOfMaxHpPct reader in her kit)', () => {
      expect(
        myBuff(mainNoMaxHp, 'maxHpFlat').filter((b) => b.frame === 0)
      ).toEqual([]);
      expect(mainNoMaxHp.totals).toEqual(main.totals);
    });
  });

  describe('L4 — S1 Elemental Advantage vs Wind Code enemies (continuous)', () => {
    const mine = (r: Run) => dmg(r.events).filter((d) => d.slug === SLUG);
    it('vs a Wind boss every one of her instances takes the elemental major; without the line none does', () => {
      expect(uniq(mine(wind).map((d) => d.mult.elem > 1))).toEqual([true]);
      expect(uniq(mine(windNoAdv).map((d) => d.mult.elem > 1))).toEqual([
        false,
      ]);
      expect(wind.totals[SLUG]).toBeGreaterThan(windNoAdv.totals[SLUG]);
    });
    it('is scoped to HER damage: teammates are unaffected', () => {
      expect(wind.totals.scarlet).toBe(windNoAdv.totals.scarlet);
      expect(wind.totals.liter).toBe(windNoAdv.totals.liter);
    });
    it('is Wind-only: vs a neutral (Iron) boss the line is inert', () => {
      expect(iron.totals).toEqual(ironNoAdv.totals);
      expect(uniq(mine(iron).map((d) => d.mult.elem > 1))).toEqual([false]);
    });
  });

  describe('L5 — S1 while in Expansive Armament Activated: all allies ATK ▲ 80% of her ATK', () => {
    const applied = myBuff(main, 'casterAtkPct');
    it('fires on every one of her casts, on the cast frame, to all four allies (self included)', () => {
      expect(applied.length).toBe(4 * castList.length);
      expect(uniq(applied.map((b) => b.frame))).toEqual(uniq(castFrames));
      for (const f of castFrames) {
        expect(
          uniq(applied.filter((b) => b.frame === f).map((b) => b.targetIdx))
        ).toEqual([0, 1, 2, 3]);
      }
    });
    it('is a FLAT add of 80% of HER ATK, uniform across targets', () => {
      const expected = 0.8 * main.staticAtk;
      for (const b of applied) {
        expect(b.value).toBeCloseTo(expected, 1);
      }
    });
    it('lasts exactly the 10-second state (600f) — not permanent, not to Full-Burst end (652f)', () => {
      expect(uniq(applied.map((b) => b.expiresFrame! - b.frame))).toEqual([
        600,
      ]);
      const permanent = myBuff(mainL5Permanent, 'casterAtkPct');
      expect(uniq(permanent.map((b) => b.expiresFrame))).toEqual([null]);
      expect(mainL5Permanent.totals.helm).toBeGreaterThan(main.totals.helm);
      const toEnd = myBuff(mainL5ToFbEnd, 'casterAtkPct');
      expect(uniq(toEnd.map((b) => b.expiresFrame! - b.frame))).toEqual([652]);
      expect(mainL5ToFbEnd.totals.helm).toBeGreaterThan(main.totals.helm);
    });
    it('IS LOAD-BEARING for the team: allies deal more than with a self-only grant', () => {
      expect(main.totals.helm).toBeGreaterThan(mainL5SelfOnly.totals.helm);
      expect(main.totals.scarlet).toBeGreaterThan(
        mainL5SelfOnly.totals.scarlet
      );
    });
    it('keys to HER OWN cast (her state): benched she never casts, so it never fires', () => {
      expect(myBuff(benched, 'casterAtkPct')).toEqual([]);
    });
    it('DISCRIMINATING: a fullBurstEnter reading fires on every Full Burst even when she is benched', () => {
      const cf = myBuff(benchedL5FbEnter, 'casterAtkPct');
      expect(cf.length).toBe(4 * fbStarts(benched.events).length);
      expect(benchedL5FbEnter.totals.helm).toBeGreaterThan(benched.totals.helm);
    });
    it('DISCRIMINATING: self-only / allies-except-self readings change the target set', () => {
      for (const f of castFrames) {
        expect(
          uniq(
            myBuff(mainL5SelfOnly, 'casterAtkPct')
              .filter((b) => b.frame === f)
              .map((b) => b.targetIdx)
          )
        ).toEqual([ME]);
        expect(
          uniq(
            myBuff(mainL5ExcludeSelf, 'casterAtkPct')
              .filter((b) => b.frame === f)
              .map((b) => b.targetIdx)
          )
        ).toEqual([0, 2, 3]);
      }
      expect(mainL5ExcludeSelf.totals[SLUG]).toBeLessThan(main.totals[SLUG]);
    });
    it("DISCRIMINATING: each ally's OWN ATK % is a different stat and moves helm", () => {
      expect(myBuff(mainL5OwnAtk, 'casterAtkPct')).toEqual([]);
      expect(mainL5OwnAtk.totals.helm).not.toBe(main.totals.helm);
    });
  });

  describe('L6 — S2 every 10 sec: all allies heal-over-time, every second for 5 sec', () => {
    // crown's "when recovery takes effect" block is the observer (caster = crown, 20.99, 7s)
    const crownIdx = HEAL.indexOf('crown');
    const recoveryFrames = (r: Run) =>
      new Set(
        buffs(r.events)
          .filter(
            (b) =>
              b.casterIdx === crownIdx &&
              b.stat === 'attackDamagePct' &&
              b.value === 20.99
          )
          .map((b) => b.frame)
      );
    const expectedFrames = (cycles: number) =>
      Array.from({ length: cycles }, (_, k) =>
        [0, 1, 2, 3, 4].map((j) => (10 + 10 * k + j) * FPS)
      ).flat();
    it('emits 5 recovery events (t0 … t0+4s) every 10s, first at t=10s', () => {
      const got = recoveryFrames(heal);
      for (const f of expectedFrames(17)) {
        expect(got.has(f)).toBe(true);
      }
    });
    it('DISCRIMINATING: a single instant heal (ticks 1) misses the t0+1s … t0+4s events', () => {
      const got = recoveryFrames(healInstantRun);
      expect(got.has(10 * FPS)).toBe(true);
      for (const j of [1, 2, 3, 4]) {
        expect(got.has((10 + j) * FPS)).toBe(false);
      }
    });
    it('DISCRIMINATING vs a silent drop: no heal → none of her recovery frames', () => {
      const got = recoveryFrames(healNoHeal);
      expect(got.has(10 * FPS)).toBe(false);
      expect(got.has(11 * FPS)).toBe(false);
    });
  });

  describe('L7 — burst Effect 1: self Attack Damage ▲ 40% for 10 sec', () => {
    const applied = myBuff(main, 'attackDamagePct', 40);
    it('once per cast, on the cast frame, self only, 600f', () => {
      expect(applied.length).toBe(castList.length);
      expect(uniq(applied.map((b) => b.frame))).toEqual(uniq(castFrames));
      expect(uniq(applied.map((b) => b.targetIdx))).toEqual([ME]);
      expect(uniq(applied.map((b) => b.expiresFrame! - b.frame))).toEqual([
        600,
      ]);
    });
    it('DISCRIMINATING: an all-allies reading hands helm a second Attack Damage source', () => {
      expect(
        myBuff(mainL7Allies, 'attackDamagePct', 40).filter(
          (b) => b.targetIdx !== ME
        ).length
      ).toBeGreaterThan(0);
      expect(mainL7Allies.totals.helm).toBeGreaterThan(main.totals.helm);
    });
  });

  describe('L8 — burst Effect 2: every 1 sec for the 10s state, 243% × 5 hits to one enemy', () => {
    const ticks = myBurstDmg(main.events);
    const FIGHT_FRAMES = 180 * FPS;
    it('10 ticks per cast at cast+60f … cast+600f, each 1215% (= 5 × 243%) of final ATK, burst bucket', () => {
      // the final cast's window runs past the 180s mark — its later ticks never land
      const expected = castFrames
        .flatMap((c) => Array.from({ length: 10 }, (_, k) => c + (k + 1) * FPS))
        .filter((f) => f <= FIGHT_FRAMES);
      expect(castFrames.length * 10 - expected.length).toBeLessThan(10);
      expect(ticks.map((d) => d.frame)).toEqual(expected);
      expect(uniq(ticks.map((d) => d.atkPct))).toEqual([1215]);
      expect(uniq(ticks.map((d) => d.bucket))).toEqual(['burst']);
    });
    it('ticks take the +50% major by LANDING time: every tick after her rotation opens Full Burst is boosted', () => {
      const fbs = fbStarts(main.events);
      const inFb = ticks.filter((d) => {
        const cast = [...castFrames].reverse().find((c) => c < d.frame)!;
        return d.frame >= fbs.find((f) => f > cast)!;
      });
      expect(uniq(inFb.map((d) => d.fbMajorApplied))).toEqual([true]);
      expect(uniq(inFb.map((d) => d.inFullBurst))).toEqual([true]);
      // on the plain 52f chain every one of the ten ticks is inside Full Burst; only the
      // transition-delayed rotation leaves its first tick pre-FB (unboosted)
      expect(ticks.length - inFb.length).toBeLessThanOrEqual(1);
      expect(
        uniq(
          ticks.filter((d) => !inFb.includes(d)).map((d) => d.fbMajorApplied)
        )
      ).not.toContain(true);
    });
    it('skill-damage shape: crit-eligible, never core, never range, unflavored', () => {
      expect(uniq(ticks.map((d) => d.critEligible))).toEqual([true]);
      expect(uniq(ticks.map((d) => d.coreEligible))).toEqual([false]);
      expect(uniq(ticks.map((d) => d.rangeApplied))).toEqual([false]);
      expect(uniq(ticks.map((d) => d.mult.distributed))).toEqual([1]);
    });
    it('DISCRIMINATING: one lump at the cast frame lands pre-FB and misses the +50% major', () => {
      const cf = myBurstDmg(mainL8AtCast.events);
      expect(cf.length).toBe(castList.length);
      expect(uniq(cf.map((d) => d.fbMajorApplied))).toEqual([false]);
      expect(mainL8AtCast.totals[SLUG]).toBeLessThan(main.totals[SLUG]);
    });
    it('DISCRIMINATING: dropping "attacks 5 times" (243% per tick) deals a fifth', () => {
      expect(
        uniq(myBurstDmg(mainL8OneHit.events).map((d) => d.atkPct))
      ).toEqual([243]);
      expect(mainL8OneHit.totals[SLUG]).toBeLessThan(main.totals[SLUG]);
    });
    it('is NOT sustained damage: unflavored, 1s interval, 10s window on the shipped JSON', () => {
      // no Sustained Damage ▲ source is seated, so the sustained counterfactual's totals match —
      // the PIN is the override's own shape
      const shipped = withPatchedOverride(SLUG, () => {}) as any;
      const dot = allBlocks(shipped)
        .flatMap((b: any) => b.effects)
        .find(isDot);
      expect(dot.flavor).toBeUndefined();
      expect(dot.intervalSec ?? 1).toBe(1);
      expect(dot.durationSec).toBe(10);
      expect(mainL8Sustained.totals[SLUG]).toBe(main.totals[SLUG]);
    });
  });

  describe('L9 — burst: all allies Attack Damage ▲ 50% for 15 sec', () => {
    const applied = myBuff(main, 'attackDamagePct', 50);
    it('once per cast, on the cast frame, to all four allies, 900f', () => {
      expect(applied.length).toBe(4 * castList.length);
      expect(uniq(applied.map((b) => b.frame))).toEqual(uniq(castFrames));
      expect(uniq(applied.map((b) => b.targetIdx))).toEqual([0, 1, 2, 3]);
      expect(uniq(applied.map((b) => b.expiresFrame! - b.frame))).toEqual([
        900,
      ]);
    });
    it('DISCRIMINATING: a self-only reading starves the team; a 10s reading ends early', () => {
      expect(mainL9SelfOnly.totals.helm).toBeLessThan(main.totals.helm);
      expect(
        uniq(
          myBuff(mainL9Ten, 'attackDamagePct', 50).map(
            (b) => b.expiresFrame! - b.frame
          )
        )
      ).toEqual([600]);
      expect(mainL9Ten.totals.helm).toBeLessThanOrEqual(main.totals.helm);
    });
  });

  describe('burst trigger identity — every burst line keys to HER cast, not to Full Burst entry', () => {
    it('benched, the shipped burst never fires; a fullBurstEnter reading fires on every FB', () => {
      expect(myBurstDmg(benched.events)).toEqual([]);
      expect(myBuff(benched, 'attackDamagePct', 50)).toEqual([]);
      expect(myBurstDmg(benchedBurstFbEnter.events).length).toBeGreaterThan(0);
      expect(myBuff(benchedBurstFbEnter, 'attackDamagePct', 50).length).toBe(
        4 * fbStarts(benched.events).length
      );
    });
  });
});
```

## 8. S2d INDEPENDENT VERIFICATION MATRIX + DRIVER NOTES

### 8a. S2d matrix (scripts/kit-autonomy/reviews/dorothy-goddess.verify.txt)

```text
S2d INDEPENDENT VERIFICATION MATRIX — dorothy-goddess — kit-autonomy gauntlet 2027-01-01
Arm 1 (pre-S3, NO override on disk — commit 6c5719c3): RED as required:
    Error: dorothy-goddess: no override on disk — fixture is stale
          Tests  no tests
Arm 2 (shipped override): npx vitest run scripts/tests/units/dorothy-goddess.test.ts --reporter=verbose — every DISCRIMINATING case runs the named nearest-wrong encoding via withPatchedOverride in the same file and asserts it diverges, so GREEN-vs-shipped and RED-vs-counterfactual are both inside the listed assertions.

✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > fixture sanity: she casts at stage 2 every rotation and every rotation reaches Full Burst 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > benched fixture sanity: crown wins every stage-2 cast, she never casts 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L1 — S1 Hit Rate ▲ 22.37% continuously, self > applies once at t=0 to self, value 22.37, no expiry 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L1 — S1 Hit Rate ▲ 22.37% continuously, self > DISCRIMINATING vs a silent drop: the dropped model has no Hit Rate event and a lower total (core-hit lift) 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L2 — S1 ATK ▲ 30% continuously, self > applies once at t=0 to self with NO expiry 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L2 — S1 ATK ▲ 30% continuously, self > IS LOAD-BEARING: removing it lowers her total 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L2 — S1 ATK ▲ 30% continuously, self > DISCRIMINATING: a timed ("for 10 sec") reading carries an expiry and deals less 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L3 — S1 Max HP ▲ 30% continuously, self (kept as its stat; no v1 damage consumer) > exists as a self Max HP grant (targetMaxHpPct 30 → maxHpFlat): once at t=0, self, no expiry 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L3 — S1 Max HP ▲ 30% continuously, self (kept as its stat; no v1 damage consumer) > DISCRIMINATING vs a silent drop, and inert by mechanism (no atkOfMaxHpPct reader in her kit) 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L4 — S1 Elemental Advantage vs Wind Code enemies (continuous) > vs a Wind boss every one of her instances takes the elemental major; without the line none does 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L4 — S1 Elemental Advantage vs Wind Code enemies (continuous) > is scoped to HER damage: teammates are unaffected 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L4 — S1 Elemental Advantage vs Wind Code enemies (continuous) > is Wind-only: vs a neutral (Iron) boss the line is inert 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L5 — S1 while in Expansive Armament Activated: all allies ATK ▲ 80% of her ATK > fires on every one of her casts, on the cast frame, to all four allies (self included) 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L5 — S1 while in Expansive Armament Activated: all allies ATK ▲ 80% of her ATK > is a FLAT add of 80% of HER ATK, uniform across targets 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L5 — S1 while in Expansive Armament Activated: all allies ATK ▲ 80% of her ATK > lasts exactly the 10-second state (600f) — not permanent, not to Full-Burst end (652f) 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L5 — S1 while in Expansive Armament Activated: all allies ATK ▲ 80% of her ATK > IS LOAD-BEARING for the team: allies deal more than with a self-only grant 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L5 — S1 while in Expansive Armament Activated: all allies ATK ▲ 80% of her ATK > keys to HER OWN cast (her state): benched she never casts, so it never fires 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L5 — S1 while in Expansive Armament Activated: all allies ATK ▲ 80% of her ATK > DISCRIMINATING: a fullBurstEnter reading fires on every Full Burst even when she is benched 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L5 — S1 while in Expansive Armament Activated: all allies ATK ▲ 80% of her ATK > DISCRIMINATING: self-only / allies-except-self readings change the target set 4ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L5 — S1 while in Expansive Armament Activated: all allies ATK ▲ 80% of her ATK > DISCRIMINATING: each ally's OWN ATK % is a different stat and moves helm 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L6 — S2 every 10 sec: all allies heal-over-time, every second for 5 sec > emits 5 recovery events (t0 … t0+4s) every 10s, first at t=10s 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L6 — S2 every 10 sec: all allies heal-over-time, every second for 5 sec > DISCRIMINATING: a single instant heal (ticks 1) misses the t0+1s … t0+4s events 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L6 — S2 every 10 sec: all allies heal-over-time, every second for 5 sec > DISCRIMINATING vs a silent drop: no heal → none of her recovery frames 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L7 — burst Effect 1: self Attack Damage ▲ 40% for 10 sec > once per cast, on the cast frame, self only, 600f 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L7 — burst Effect 1: self Attack Damage ▲ 40% for 10 sec > DISCRIMINATING: an all-allies reading hands helm a second Attack Damage source 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L8 — burst Effect 2: every 1 sec for the 10s state, 243% × 5 hits to one enemy > 10 ticks per cast at cast+60f … cast+600f, each 1215% (= 5 × 243%) of final ATK, burst bucket 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L8 — burst Effect 2: every 1 sec for the 10s state, 243% × 5 hits to one enemy > ticks take the +50% major by LANDING time: every tick after her rotation opens Full Burst is boosted 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L8 — burst Effect 2: every 1 sec for the 10s state, 243% × 5 hits to one enemy > skill-damage shape: crit-eligible, never core, never range, unflavored 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L8 — burst Effect 2: every 1 sec for the 10s state, 243% × 5 hits to one enemy > DISCRIMINATING: one lump at the cast frame lands pre-FB and misses the +50% major 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L8 — burst Effect 2: every 1 sec for the 10s state, 243% × 5 hits to one enemy > DISCRIMINATING: dropping "attacks 5 times" (243% per tick) deals a fifth 1ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L8 — burst Effect 2: every 1 sec for the 10s state, 243% × 5 hits to one enemy > is NOT sustained damage: unflavored, 1s interval, 10s window on the shipped JSON 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L9 — burst: all allies Attack Damage ▲ 50% for 15 sec > once per cast, on the cast frame, to all four allies, 900f 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > L9 — burst: all allies Attack Damage ▲ 50% for 15 sec > DISCRIMINATING: a self-only reading starves the team; a 10s reading ends early 0ms
✓ scripts/tests/units/dorothy-goddess.test.ts > dorothy-goddess — kit spec > burst trigger identity — every burst line keys to HER cast, not to Full Burst entry > benched, the shipped burst never fires; a fullBurstEnter reading fires on every FB 2ms
Tests  34 passed (34)
```

### 8b. Driver notes (convergence run + findings the blind roles could not see)

# dorothy-goddess — driver notes (kit-autonomy gauntlet 2027-01-01)

Driver: Claude Opus 5.5. Tier 2 (state-gated team buff + burstCast-vs-fullBurstEnter on every burst
line). Claude-only routing: S2b `claude-fable-5` + `claude-fable-5-1`, S5/S6 `claude-opus-5`, S7
`claude-fable-5-1` (binding) + `claude-fable-5`. Same-family evidence only.

All four blind roles (S2b ×2, S5, S6) were dispatched on the redacted packets BEFORE the driver's S2a
tests existed (commit 71e50ef6 precedes 6c5719c3), so none could see driver artifacts.

## S2c — reconciliation vs the two S2b reviewers

Converged (both reviewers + driver): every S1 line self/permanent (hitRatePct 22.37, atkPct 30, Max HP
30 kept as its stat, advantageVs Wind — clean ×1.1, inert vs Fire); the 80% line = casterAtkPct to all
allies INCLUDING self, keyed to HER burstCast (not fullBurstEnter), state window 10s ⚑ (not 15s, not
permanent); heal = interval 10 → allies, 5 ticks 1s apart (nearest-wrong ticks:1); cover rebuild and
the excess-healing store unmodeled verbatim; burst Effect 1 self attackDamagePct 40 / 10s; all allies
attackDamagePct 50 / 15s; burst damage as post-cast function damage that takes Full Burst by landing
time, crit-eligible, no core, no range; the fixture hazard (she must be the Burst II unit that actually
casts — both reviewers flagged the crown-at-stage-2 trap, which the driver's BENCHED fixture uses
deliberately as the fullBurstEnter discriminator).

**DIVERGENCE — burst Effect 2 hit count ("Activates every 1 sec … Attacks 5 times").**

- Both S2b reviewers: reading (A) 5 activations in total (5 × 243% = 1215% per cast). fable-5 marked it
  an explicit ⚑ structural ambiguity with the popup-count recipe; fable-5-1 stated it without a flag.
- Driver: reading (B) 5 hits of 243% on EVERY 1-second activation across the 10s state (10 ticks ×
  1215% = 12150% per cast).
- Resolution toward the prose + the repo's existing labeled precedent: `little-mermaid`'s kit line has
  the SAME template — "Activates every 1 sec only during Full Burst. Affects random enemy units. Deals
  63.36% of final ATK as damage. Attacks sequentially 4 times." — and is modeled as 4 hits per 1s
  activation (dot 253.44%/s × 10s), footage-validated on that unit (its note: "all 4 sub-hits land on
  the single boss (253.44%/s is right, count never exceeds 4)"). "Attacks N times" is NIKKE's per-
  activation HIT-COUNT wording; an activation cap is worded "Activates up to N time(s)". The Function
  line ("dealing damage to a random enemy every 1 sec") describes the STATE's function, which lasts
  the state's duration. Shipped (B), with the ⚑ caveat, estimate (12150% vs 1215%), recipe (count
  243%-sized popups per cast: 50 vs 5) and tier MEASUREMENT-GATED. Forwarded to the S7 judge as the
  one unresolved divergence; it is the owner spot-check line with the largest magnitude at stake.

Other S2b suggestions taken: fable-5's "50% line still live at cast+12s" is covered by the 900f
expiry pin; fable-5-1's "her own burst damage carries 40+50 Damage Up" is implied by the L7/L9 target
pins. Not taken: fable-5's `selfStatus` container for the state — no kit line reads the state by name
except L5, and a burstCast-keyed 10s window is observationally identical (the `label` Shared Delusion
precedent).

## S2a test corrections after S3 (fixture premises, not kit assertions)

Three fixture premises in the first S2a draft were wrong and were corrected once the override existed;
no kit assertion was weakened:

1. "every cast opens FB exactly 52f later" — one rotation on MAIN (cast 8621) has its stage-3 cast
   delayed by a boss transition (FB at +101f), so its first Effect 2 tick lands pre-FB. The test now
   pins all-but-2 rotations at +52f, the rest within 120f, and asserts the +50% major by LANDING time
   (every tick after her rotation's FB start is boosted; the one pre-FB tick is not).
2. The final cast's 10s window runs past 180s, so its later ticks never land — expected tick frames are
   filtered at the fight end (111 of 120).
3. `targetMaxHpPct` resolves at apply time to a flat Max HP self-grant, so the buffApply event carries
   stat `maxHpFlat`, not `targetMaxHpPct`; the L3 pin reads the shipped JSON for the 30 and the event
   for existence.

## Inertness claims (fixture + enabling teammate named)

- L3 Max HP: inert BY MECHANISM — her kit has no atkOfMaxHpPct reader; totals byte-identical on MAIN
  (liter / dorothy-goddess / `scarlet` / `helm`, none of which reads her Max HP).
- L4 advantageVs Wind: inert on MAIN vs Fire (Water already advantaged) and vs Iron (neutral); live vs
  Wind (every one of her instances takes the element major, teammates unchanged).
- L8 flavor: the sustained-flavored counterfactual is byte-identical on MAIN because no Sustained
  Damage ▲ carrier is seated — the pin is the override's own shape (unflavored), not an inertness
  result.

## S5/S6 convergence (driver run, before S7)

**S5 blind test (claude-opus-5) vs the shipped override.** Unmodified it cannot run (three harness
defects: `onEvent` set on the CompOptions root instead of `cfg`; an invented `burstFirst` effect kind
the engine ignores, so crown still won stage 2; `IS_*` override-shape predicates applied to buffApply
events, and a `unitOf(res).events` field that does not exist). The ADAPTED copy
(`scripts/kit-autonomy/blind/dorothy-goddess.adapted.test.ts`, every edit marked `ADAPTED`, assertions
verbatim; fixture = liter / dorothy-goddess / crown / helm so she takes stage 2, the author's stated
intent) runs **18/19 live green, 3 skipped (GAPs)**. The ONE RED is the Effect 2 divergence itself:
`expected 100 to be 50` — the blind test pins 5 rider hits per cast (reading A); the shipped override
emits 10 tick events per cast, each 5 × 243% (reading B). Every other line converges.

**S6 blind override (claude-opus-5) vs the shipped override.** Block-identical on S1 (both blocks,
same stats/values/trigger/target/duration), the heal (interval 10, allies, ticks 5, interval 1), burst
Effect 1 (self attackDamagePct 40/10s) and the all-allies attackDamagePct 50/15s. Differences:

1. Effect 2: `dot 243 × 5s` (reading A — flagged by S6 itself as the load-bearing ambiguity, "modeled
   CONSERVATIVELY") vs shipped `dot 1215 × 10s` (reading B). Same divergence as S2b/S5.
2. S6 encodes the excess-healing store as a `shield` (maxHpPct 25) so shield-synergy partners see it;
   shipped leaves it unmodeled. S2b fable-5 named a shield proxy for this kind of line an "active
   mis-model" (it would fire teammates' `shielded` triggers from a heal bank that is not a Shield). The
   kit says "Stores excess healing" — no Shield wording — so shipped keeps it unmodeled.
3. S6 adds a `selfStatus` 'Expansive Armament Activated' 10s on her burst — no block reads it (S6
   itself keys the 80% to burstCast + 10s), so it is observationally inert; shipped omits it.
4. S6 sets `crit: true` on the dot explicitly — the DoT crit default is ON, so identical behaviour.
