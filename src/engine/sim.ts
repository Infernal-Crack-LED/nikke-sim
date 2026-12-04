// Frame-tick simulation at 60 fps. Weapon fire cycles, the burst rotation
// state machine, and the buff engine all run on the same clock; every damage
// instance snapshots the active buffs and walks the full damage formula
// (nikke-damage-formula.md) with enemy DEF = 0.
import type { CharacterData, Element, SimConfig } from '../types.js';
import type { LevelMultiplier } from '../types.js';
import {
  characterStat,
  copiesToGradeCore,
  DOLL_ATK,
  DOLL_HP,
  dollBonus,
  gearAtk,
  gearHp,
  type DollBonus,
} from '../stats.js';
import type { PreparedUnit } from '../prepare.js';
import gaugeTable from '../../data/gauge-per-shot.json' with { type: 'json' };
import { relationshipBonus } from '../relationship.js';
import { squadOf } from '../data/squads.js';
import {
  ACCURACY_CIRCLE_SCALE,
  BAND_CORE_PX,
  BAND_SG_HIT_FRAC,
  circleDpx,
  circleDpxAtHr,
  coneDelta,
  coneSigma,
  CONE_SIGMA_SHRINK,
  coreFracGeo,
  offsetCoreProb,
  pelletCoreFrac,
  pelletLandFrac,
  pelletSigma,
} from './sg-geometry.js';
import {
  unigeoSgLanding,
  unigeoSgCorePerLanded,
  unigeoSingleCoreProb,
} from './unigeo.js';

// Debug taps read env vars only under Node; in the browser bundle this is an empty object.
const ENV: Record<string, string | undefined> =
  (globalThis as { process?: { env: Record<string, string | undefined> } })
    .process?.env ?? {};
import type {
  Block,
  ConsolidationConfig,
  EffectDef,
  SkillSlot,
  StatKey,
  TargetDef,
} from '../skills/types.js';

const FPS = 60;
// FIGHTDELAY (measured 2026-07-21): a fight-start deploy delay in SECONDS during which no unit fires,
// charges, reloads, or generates burst gauge — the chisato.mov recording shows the first bullet only
// LANDS at 2:59, i.e. ~1s after the 3:00 timer starts ticking (units deploy/aim first). DEFAULT 1s
// (LANDED 2026-07-21 — owner-directed; full-board A/B: every measured-exact FB count PRESERVED, board
// ±3% 6→7; total snapshots drift ~0.5% from ~1s less fire time, regenerated with the change). Global
// but FB-neutral. `FIGHTDELAY=0` disables (A/B revert); a custom value overrides the seconds.
const FIGHT_DELAY_FRAMES = Math.round(Number(ENV.FIGHTDELAY ?? 0.133) * FPS); // ~8f startup (frame-measured; the 1s was a timer-framing confound)
// Experiment-only slug-scoped knobs (see experiment-harness-ai.md; all default OFF/empty):
// XCRIT=<slug,slug> dot ticks + stored-hit releases roll crit for those units;
// XCORE=<slug,...>  same paths roll core (subject to AUTO_CORE_RATE);
// XINSTEXPL=<slug>  stored hits release each frame DURING full burst instead of
//                   waiting for the next full-burst entry.
const envSlugSet = (v?: string) =>
  new Set((v ?? '').split(',').filter(Boolean));
const XCRIT = envSlugSet(ENV.XCRIT);
const XCORE = envSlugSet(ENV.XCORE);
const XINSTEXPL = envSlugSet(ENV.XINSTEXPL);
// DOTCRIT: DoT ticks + stored-hit releases roll crit UNIVERSALLY. Mechanic confirmed —
// DoT/function-rider damage crits (never cores): ginmy /nikke_dot_test + maiden-solo footage
// (rider 437296 white / 655945 orange = ×1.5) + little-mermaid DoT (450,314 = 337,736 × 1.333
// FB-crit — cross-corroborates the additive major bucket). flatDamage procs already crit by default
// (dealDamage call ~920, see U1 note); this extends the same rule to the dot-tick (1479) and
// stored-release (1259) paths, which were wrongly XCRIT-gated off. Core stays off.
// DEFAULT ON (landed 2026-07-21, U13): the ÷1.075 "de-crit the calibrated base" prep step was
// dropped — a provenance audit found ~15/17 dot bases are kit-datamined true multipliers (NOT
// crit-absorbed), so de-crit would have net-degraded the board. Full-board A/B: net-neutral
// (weighted mean|ratio−1| 0.0710→0.0712, ±3% count 6→7), mixed per-unit (faithful>fit; the
// regressing units carry separate documented over-credits). Fable APPROVE. `DOTCRIT=off` disables
// (A/B revert switch). Per-dot explicit `crit` fields still override this default either way.
const DOT_CRIT = ENV.DOTCRIT !== 'off';
// RIDERCRIT: the per-normal-hit `extraHitDamagePct` function-rider path (dealDamage ~2611) rolls
// crit. This is the half of U13/A29 that DOTCRIT explicitly left out of scope: the rider path was
// hard-coded `crit: false`, contradicting the SSOT — damage-calculation.md §2b line 309 and the
// datamined FunctionTable rule (nikke-damage-formula.md §3) BOTH say function "additional damage"
// CRITs at the caster's rate and NEVER cores. `core: false` there is correct and stays; FB is
// already correct (no `noFb` passed ⇒ FB by landing time, sim.ts:1235). Only crit was wrong.
// Population is exactly 3 overrides (field-form grep): modernia (Destroy Mode 2.24%, her own
// caveat ⚑4 names this defect), nayuta (Memory Incineration 530.46%), neon-vision-eye (Super
// Firepower 262.79%) — all three coefficients are kit-verbatim/datamined, NONE calibrated-absorbed,
// so the U13 ÷1.075 de-crit trap does not apply here (provenance audit 2026-07-22).
// True damage CAN crit (owner ruling 2026-07-25, in-game confirmed; reverses the 2026-07-21 §2c
// "true damage cannot crit" ruling). No `crit && !trueFlavor` guard was ever implemented — the engine
// has always critted true damage (dealDamage gates crit on `opts.crit` alone), so the rider path below
// critting a true-flavored rider at the caster rate is CORRECT, not a mis-model needing exemption.
const RIDER_CRIT = ENV.RIDERCRIT !== 'off';
// FBRULE (2026-07-14): candidate HEURISTICS for when SKILL/rider/DoT damage gets the +50% Full Burst
// major. (Range is settled — skills never get the +30% range bonus; noRange is universal.) The
// non-default rules replace the timing gate with a GENERAL
// rule so `scripts/probe/fb-range-lab.ts` can A/B-grade which rule best fits the measured ground truth
// (ein feathers = FB-ON, liberalio proc = FB-ON, scarlet procs = FB-OFF, burst-cast nukes = FB-OFF).
// Burst-cast damage is ALWAYS FB-exempt (U10, measured), regardless of rule.
// DEFAULT = 'timing' (2026-07-23). FB is a TIMING/snapshot gate: any non-burst-cast skill/rider/DoT
// landing during the FB window gets the +50% (JP+KR research, empirical both sides; DECISIONS +
// open-questions U14). The default was temporarily 'perkit' from 2026-07-15 while six units still
// carried calibration-RELIC `noFb` flags that masked cadence over-models — flipping early would have
// made them run hot. That migration is COMPLETE: the last relic went with privaty's
// Designated-Target re-encode (2026-07-23), so NO override carries `noFb` and this flip was a
// verified NO-OP (regression byte-identical).
// ⇒ Consequence: `noFb` in an override is now INERT under the default. validate-overrides.ts REJECTS
// it, so a future author gets a loud error instead of a silently-ignored flag.
// ENV.FBRULE (experiment arms only — `perkit`/`dotfb` are vestigial now that no carrier exists):
//   perkit    : legacy per-kit relic flags (revert arm; identical to 'timing' with zero carriers)
//   dotfb / seqoff / noskillfb : experiment arms (see fb-range-lab.ts)
// Burst-cast (instant) damage is ALWAYS FB-exempt (snapshots at use-time, before FB flips on).
function skillNoFb(
  perKitNoFb: boolean,
  isBurstCast: boolean,
  flavor: string | undefined
): boolean {
  if (isBurstCast) {
    return true;
  } // burst-cast/instant damage lands before FB begins → never +50%
  switch (ENV.FBRULE) {
    case 'perkit':
      return perKitNoFb; // legacy calibrated relics — no carrier remains (revert arm)
    case 'dotfb':
      return flavor === 'dot' || flavor === 'sustained' ? false : perKitNoFb;
    case 'seqoff':
      return flavor === 'sequential';
    case 'noskillfb':
      return true;
    default:
      return false; // 'timing' — FB by landing time. DEFAULT since 2026-07-23.
  }
}
const STAGE_CAST_GAP_FRAMES = 30; // in-game lag between stage casts
// PREB1GAP (frame-measured 2026-07-21, chisato.mov): the burst chain has a 30f delay BETWEEN
// gauge-full and the B1 cast (gauge full → 30f → B1 → 30f → B2 → 30f → B3 → 22f → FB), same as the
// inter-stage gap — the sim currently fires B1 the instant the gauge fills. Default OFF (inert): this
// interacts with the gauge-fill timing (adding it alone shifts B1 ~0.5s late, since today's B1=3.5s
// match rides a slightly-too-fast gauge), so it is A/B-only until the gauge composition is re-tuned
// against the full measured burst-window timeline. `PREB1GAP=1` enables. (open-questions U16.)
const PRE_B1_GAP_FRAMES = ENV.PREB1GAP === 'off' ? 0 : STAGE_CAST_GAP_FRAMES; // default ON (frame-measured 30f)
// PREFB (frame-measured 2026-07-21, chisato.mov): a 22f delay between the B3 cast and the FB
// countdown actually starting (b3 → 22f → 10s FB). Likely the mechanistic reason instant burst-cast
// attacks miss the +50% (they land in this gap, before FB begins — today modeled via per-unit noFb
// flags). Default ON (22f); `PREFB=off` disables. (open-questions U16.) ⚑ This line said "Default OFF
// (inert). `PREFB=1` enables" until 2026-08-13 — stale prose contradicting the code one line below it
// AND the unit tests (vesti-tactical-upgrade / mihara-bonding-chain treat cast+22f as live). Caught by
// code review when a new comment leaned on the 22f default two screens away from text denying it.
const FB_PRE_DELAY_FRAMES = ENV.PREFB === 'off' ? 0 : 22; // default ON (frame-measured 22f B3->FB)
const FULL_BURST_FRAMES = 10 * FPS;
// AUTO RELEASE LATENCY (2026-07-13 reframe; docs/data/charge-weapons.md §2): "old-style"
// RELEASE-FIRED charge weapons fire ~22 frames after full charge on auto — measured on
// Helm SR (22f, docs/"helm 2 6 mag rotations.mov") and Maiden:IR RL (21f avg, her video).
// "New-style" AUTOFIRING guns fire at baked cadence with NO latency. The split is DATAMINED
// per unit via role.weapon.shot_detail.input_type: 'UP' = release-fired (latent, +22f);
// 'DOWN_Charge' = autofire (no latency: liberalio SR + anis-star/cinderella/neon-vision-eye RL,
// each user-confirmed). input_type is the SSOT (isAutofireCharge below) — NOT weapon type: BOTH
// SR and RL default to latent, only DOWN_Charge is exempt. (SWHA is 'UP' → she DOES take the
// recovery; her old noBoltRecovery exemption was wrong, removed 2026-07-17.) Swap states are
// exempt too. charFixes.noBoltRecovery survives as a dormant manual hand-tune hook (no active
// override sets it; baselines cite it as the "if measured autofire, set this" recipe).
const SR_BOLT_RECOVERY_FRAMES = 22;
// BOLTSTART (frame-measured 2026-07-21, chisato.mov/helm SR): the 22f bolt-cycle recovery is really
// +11f at the START of a shot (before charge) + 11f at the END (after fire). The 22f post-fire value
// above already models the between-shots 11-end+11-start (they're contiguous), so the ONLY missing
// piece is the FIRST shot's 11f START recovery — without it shot1 fires at 60f instead of the measured
// 71f (and every subsequent SR shot is 11f early). BOLTSTART=1 seeds that initial 11f for eligible
// SR/RL bolt-recovery units. Since Helm's SR is nearly all of a Liter/Crown team's burst-gauge gen,
// this shifts the first full burst later. DEFAULT ON (LANDED 2026-07-21 — owner-directed; full-board
// A/B: measured-exact FB counts PRESERVED, board-neutral on its own). `BOLTSTART=off` disables (A/B
// revert). Global (all SR/RL charge units).
const SR_BOLT_START_FRAMES = ENV.BOLTSTART
  ? Math.round(SR_BOLT_RECOVERY_FRAMES / 2)
  : 0; // default OFF — frame data fits 22f-at-END + the 8f startup, not an 11f pre-charge
// Datamined autofire tell: new-style charge weapons fire on press (DOWN_Charge), skipping the
// release latency; old-style release-fired weapons are 'UP'. undefined role → treated as
// release-fired (the safe SR/RL default).
const isAutofireCharge = (char: CharacterData): boolean =>
  (char.role?.weapon as { shot_detail?: { input_type?: string } } | undefined)
    ?.shot_detail?.input_type === 'DOWN_Charge';

// NOMINAL cadence per weapon type (per trigger pull), straight off the datamined weapon table
// (role.weapon.shot_detail.rate_of_fire ÷ 60): AR 720→12, SMG 1440→24, SG 90→1.5. MG's datamined
// rate_of_fire is 60 rpm (its wind-up START rung); the engine drives MG through the measured wind-up
// ladder below (docs/nikke-mg-windup-model.md), NOT this table, so the MG:60 entry here is reachable
// only via a weapon-swap INTO MG. Per-unit measured cadences override via charFixes.pullsPerSec
// (jill 2.5). These are NOMINAL; the effective cadence is frame-quantized just below.
const NOMINAL_PULLS_PER_SEC: Record<string, number> = {
  AR: 12,
  SMG: 24,
  SG: 1.5,
  MG: 60,
  Pistol: 4,
};
// FRAME QUANTIZATION (MEASURED 2026-07-23, DEFAULT-ON — DECISIONS 2026-07-23) — the gun fires on
// FRAME BOUNDARIES, so the real interval is ceil(FPS / nominal) whole frames and the effective
// cadence is FPS / that.
//
// This is a NO-OP for every weapon in the roster except SMG: a full census of every datamined
// rate_of_fire (data/characters.json role.weapon.shot_detail) shows all of them land on an exact
// frame count — AR 720→5f and 150→24f (jill), MG 60→60f, RL 60/90/120/180/300→60/40/30/20/12f,
// SG 90→40f, SR 60/200→60/18f. SMG's 1440 is the ONLY one that does not: 60/24 = 2.5 frames.
// Rounding that up to 3 gives exactly 20.0 rounds/s. (MG's terminal end_rate_of_fire 4200 is also
// non-integral and quantizes to 1 frame = 60/s — the sim's MG constant — an independent
// corroboration of this mechanism, but MG runs on the wind-up ladder so nothing keys off it here.)
//
// MEASURED, not inferred: the ammo counter (the designated shot clock) on
// docs/probes/clean-weapons/emma-claire-idollocean.MP4 with idoll-ocean focused reads
// 076→066→056→046→036 across t=60.0–62.0 (mid band) and 020→010 across t=145.0–145.5 (far band) —
// exactly 10 rounds per 0.5 s, dead linear, in two separate range bands. 20.0/s, not 24.
//
// SUPERSEDES the 2026-07-17 20→24 adoption (role-audit D.2, owner decision a), which read the
// datamine as authoritative for the EFFECTIVE rate. It is authoritative for the NOMINAL rate; the
// engine quantizes it to the frame grid. That session had only FB counts as an instrument and could
// not see the difference — under the current rotation model FB counts no longer discriminate the two
// at all (all 11 measured full-burst assertions pass at 20/s and at 24/s, because FB counts measure
// gauge/second while the ammo counter measures shots/second). Evidence tier: DIRECT MEASUREMENT of
// the quantity itself, which outranks the datamined nominal.
// REVERT / A-B ARM: `SMGRATE=24` pins the pre-quantization nominal; `SMGRATE=<n>` pins any rate.
const quantizeToFrames = (pps: number) => FPS / Math.ceil(FPS / pps - 1e-9);
const PULLS_PER_SEC: Record<string, number> = Object.fromEntries(
  Object.entries(NOMINAL_PULLS_PER_SEC).map(([w, pps]) => {
    if (w !== 'SMG') {
      return [w, pps];
    } // quantization is provably a no-op for every other weapon
    if (Number(ENV.SMGRATE)) {
      return [w, Number(ENV.SMGRATE)];
    } // documented revert / A-B pin
    return [w, quantizeToFrames(pps)]; // DEFAULT: SMG frame-quantized 24 → 20.0 rounds/s
  })
);
// Frame intervals between MG rounds 1→35 (measured, 60fps; identical across units).
// 142 frames of ramp, then 1 round/frame. Wind-up restarts from the top of the
// ladder on every reload/stun (no partial retention) unless reload-speed buffs
// exceed 100% (user-confirmed skip).
const MG_RAMP_INTERVALS = [
  23, 14, 10, 8, 7, 6, 5, 5, 4, 4, 4, 3, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2, 2, 2,
  2, 2, 2, 2, 2, 2, 2, 2, 2,
];
// Q11 calibration (user estimate, flagged for review): rounds fired before the ladder
// reaches its 2-frame portion (the first 18 rounds of each wind-up) don't land on the
// core. ~~MG normals never receive the +30% optimal-range bonus~~ SUPERSEDED (2026-07-14) —
// MEASURED: MGs receive the bonus in the FAR band only (battery 4 crown-solo popup ratios;
// see RANGE_ELIGIBLE below). The wind-up no-core ramp remains calibrated (though the
// battery-4 read saw body-class bursts after every reload, consistent with it).
const MG_NO_CORE_RAMP_ROUNDS = 18;
// MG WIND-DOWN (2026-07-13, replaces the binary >100%-reload skip): while an MG is not
// firing (reload/stun/unhittable), its spin holds for a ~0.27s grace then decays back down
// the wind-up ladder at ~2.8x climb speed — fully gone after ~1.1s idle. Linear fit through
// ore-game's two measured recovery points (90% reload buff -> ~90 rounds recovered, 74% ->
// ~30; https://ore-game.com/nikke/post/verify-mg-heatup/) whose endpoints reproduce BOTH
// prior rules exactly: ore-game's "no recovery below ~70% reload buff" (idle > 1.1s) and
// our measured ">100% buff = full skip" (subtractive reload leaves only the ~0.21s tail,
// inside the grace window).
const MG_WINDDOWN_GRACE_FRAMES = 16;
const MG_WINDDOWN_DECAY = 2.78; // ladder-frames lost per idle frame past the grace
const MG_LADDER_CUM: number[] = [0];
for (const iv of MG_RAMP_INTERVALS) {
  MG_LADDER_CUM.push(MG_LADDER_CUM[MG_LADDER_CUM.length - 1] + iv);
}
// Does an active weapon swap take an MG-BASE unit off the wind-up ladder? The ladder is the
// cadence of the MG the unit was BORN with, so it must not govern a gun the unit is no longer
// holding: a swap that declares its own cadence (`pullsPerSec`) or a different weapon class
// leaves the ladder for the flat-cadence path, where those two fields are actually read.
//
// A swap that declares NEITHER stays on the ladder — that is a re-valued/re-flavored MG
// (`sameWeapon` true-damage swaps, or a kit-silent swap whose cadence is deliberately inherited).
//
// INERT BY MECHANISM for every unit but `neon-blue-ocean`, and the argument is the consumer sweep
// `npx tsx scripts/census-mg-swap-carriers.ts` (which FAILS if that stops being true), not any one
// comp: the roster holds exactly TWO MG-base `weaponSwap` carriers, and the other one —
// `cinderella-crystal-wave` — carries `chargeTimeSec`, so the charge branch ABOVE this one routes
// her and she never reaches the gate. Every other carrier is non-MG-base and already read its
// swap's cadence on the flat path.
//
// Before this gate the branch was keyed on `u.char.weapon === 'MG'` alone, so `pullsPerSec` and
// `weapon` were SILENTLY DISCARDED on an MG-base unit — authorable in the override, unreadable by
// the engine (`neon-blue-ocean` is the tree's only MG-base `weaponSwap` carrier, which is why it
// went unnoticed; the reverse direction, a swap INTO MG from another base, always worked —
// see the NOMINAL_PULLS_PER_SEC MG entry).
//
// SIDE EFFECT (FOLLOW-UP, 2026-08-16 code-review): while a diverted swap runs the flat path,
// mgIdleFrames (stun/reload/boss-unhittable) accumulates without reset and mgRampRound freezes.
// At swap exit the MG branch's wind-down decay applies to ALL idle frames accrued since the MG
// branch last ran — so a diverted unit's post-window MG starts wound-down rather than at the
// ladder position it held pre-swap. Arguably more faithful (she was not holding the MG) but
// unmeasured; note it when a second diverted carrier appears.
const swapLeavesMgLadder = (swap: WeaponSwap | null | undefined): boolean =>
  swap != null &&
  (swap.pullsPerSec != null || (swap.weapon != null && swap.weapon !== 'MG'));
// RELOAD (2026-07-13): actual reload = displayed x 0.975 x (1 - buff) + 0.21s — SUBTRACTIVE,
// like charge speed, with a fixed 0.21s tail; buffs past 100% only remove the scaled part
// (https://ore-game.com/nikke/post/reload-limit/). Replaces the old divisive
// reloadFrames/(1+buff) — near-identical at mid buffs (which is why the board validated),
// divergent above ~80%.
const RELOAD_TAIL_FRAMES = 13; // 0.21s
const reloadFramesNeeded = (base: number, buffPct: number) =>
  Math.round(base * 0.975 * Math.max(0, 1 - buffPct / 100)) +
  RELOAD_TAIL_FRAMES;

// Test-boss range script (user-measured, 2026-07-13; fight timer 3:00 counts down):
// mid 0-33s, near 33-70, far 70-106, mid-far 106-144, near 144-176, mid-far 176-180.
// At each transition the boss is unhittable for 1s; during that window units whose
// EFFECTIVE reload time is <=1s get a free full reload (longer reloads keep their mag).
const BOSS_RANGE_SCRIPT: Array<{
  fromSec: number;
  band: 'near' | 'mid' | 'midfar' | 'far';
}> = [
  { fromSec: 0, band: 'mid' },
  { fromSec: 33, band: 'near' },
  { fromSec: 70, band: 'far' },
  { fromSec: 106, band: 'midfar' },
  { fromSec: 144, band: 'near' },
  { fromSec: 176, band: 'midfar' },
];
// Which weapon classes sit inside their effective range per band (user's mapping).
// RL has no effective range and NEVER receives the bonus.
// MG eligibility MEASURED 2026-07-14 (battery 4, crown solo popup ratios): far band ONLY —
// mid/near/midfar all read the no-bonus class signatures (core/body 2.000, crit/core 1.250);
// far reads the bonus signatures (1.769, 1.217). The real trigger is the boss's instantaneous
// distance crossing the MG optimal ring (flips lead/lag scripted boundaries by ~4-6s during
// walks), so this band table is a ±4-6s-edge APPROXIMATION, not a measured-exact timeline.
const RANGE_ELIGIBLE: Record<string, Set<string>> = {
  near: new Set(['SG']),
  mid: new Set(['SMG', 'AR']),
  midfar: new Set(['SR']),
  far: new Set(['SR', 'MG']),
};
// ENV.MGRANGE: experiment-only A/B override ('always' | 'never'; unset = the measured table).
const MG_RANGE_MODE = (
  globalThis as { process?: { env: Record<string, string | undefined> } }
).process?.env?.MGRANGE as 'always' | 'never' | undefined;
const UNHITTABLE_FRAMES = 60;
// SG pellet-landing fraction per range band ⚑ (2026-07-15 refit, was a flat near=1.0 / else=0.3 step).
// MEASURED (drake solo, damage-arithmetic + global-total reconciliation, popup-dropout≈1.0 verified:
// docs/probe-data/sg-pellet-landing.json): landing is nearly FLAT ~0.45-0.60 across ALL bands on this
// gappy spider-mech boss — NOT a 1.0→0.3 step. Both edges of the old ⚑ were wrong: near is ~0.60 (open
// gaps in the silhouette let ~4 pellets/shot fly through even up close), NOT 1.0; and mid/far/midfar are
// ~0.45-0.60, NOT 0.30. The old step was calibrated against the OLD flat-0.85 core model (offsetting
// errors); with the range-dependent core model landed, the measured landing is the faithful replacement.
// near 0.60 is a LOWER BOUND (residual invisible-X; the global total caps it ≤0.7-0.8); all values carry
// ±0.10-0.15 systematic beyond Wilson CIs, single-boss (transferable finding is QUALITATIVE: near<1.0,
// range>0.3, ~flat). open-questions A26. ENV.SGLANDING='legacy' reverts to the old near1.0/else0.3 for A/B.
// BOND-TERM RECALIBRATION (2026-07-16, open-questions U18 / U17 coupling): the noir counter-reconciliation
// that SET this table (docs/probe-data/noir-solo-recon.json) reconciled real 64.87M against a sim WITHOUT
// the relationship (bond) bonus (staticAtk 118027). The bond bonus now raises noir's ATK +1.39% (measured,
// scales her pure-SG total linearly), so the base5-calibrated table over-shot by the same +1.39% (noir solo
// 1.006→1.020). Fix = a UNIFORM scalar 118027/119667 = 0.9863 on every band (undoes the term change only;
// the SHAPE stands per U17 HOLD — the class table is not re-litigated). {0.9,1.0,0.75,0.9} × 0.9863 →
// {0.888,0.986,0.740,0.888}; restores noir to its pre-bond calibration point (~1.006). The far-band SHAPE
// deficit (staged far~0.66, U17) is orthogonal and NOT folded in here.
// ENV.SGLANDING==='geo' (⚑ EXPERIMENT ARM, default off): the hand-outlined per-band SG HIT
// fraction from the accuracy-circle study (BAND_SG_HIT_FRAC, docs/data/sg-calc/, workstream C) —
// the geometric fraction of the fixed spread circle on the boss body = expected fraction of pellets
// that land. This is the noir single-boss silhouette; per-boss transfer needs bossPelletProfile +
// real per-boss footage (measured landings win where they exist, hard-constraint #3).
const SG_LANDING_BY_BAND: Record<string, number> =
  ENV.SGLANDING === 'legacy'
    ? { near: 1.0, mid: 0.3, far: 0.3, midfar: 0.3 }
    : ENV.SGLANDING === 'popupcount'
      ? { near: 0.6, mid: 0.6, far: 0.45, midfar: 0.55 }
      : ENV.SGLANDING === 'prebond' // the pre-2026-07-16 base5-calibrated table (A/B)
        ? { near: 0.9, mid: 1.0, far: 0.75, midfar: 0.9 }
        : ENV.SGLANDING === 'geo'
          ? { ...BAND_SG_HIT_FRAC }
          : { near: 0.888, mid: 0.986, far: 0.74, midfar: 0.888 };

// Per-band SG pellet-landing JITTER (2026-07-17, seeded Monte Carlo only). The fixed
// SG_LANDING_BY_BAND table is the expected-value landing; a real fight's per-shot landed-pellet
// count scatters shot-to-shot with boss proximity within a band (brid measured near1 8.52 vs
// near2 9.41 landed/10 in one fight — near is NOT a shot constant). Under a seeded run each SG
// spray shot draws an INTEGER landed-pellet COUNT uniformly from [round(min×pellets),
// round(max×pellets)] and the falloff fraction is count/pellets — a real shot lands a whole
// number of its (hitsPerShot) pellets, not a fraction. Averaging N seeds recovers the band mean
// and the seed sd gives the landing-variance error bar. Expected-value (unseeded) runs keep the
// fixed table unchanged. Ranges as fractions of full pellet count (owner, 2026-07-17):
const SG_LANDING_JITTER: Record<string, { min: number; max: number }> =
  ENV.SGLANDING === 'geo'
    ? // geo arm: center the ±0.1 jitter window on the geometric hit fraction (workstream C) so the
      // seeded-by-default board actually sees the geo means; same window width as the owner table.
      Object.fromEntries(
        Object.entries(BAND_SG_HIT_FRAC).map(([b, f]) => [
          b,
          { min: Math.max(0, f - 0.1), max: Math.min(1, f + 0.1) },
        ])
      )
    : {
        near: { min: 0.8, max: 1.0 }, // 10 pellets → {8,9,10}, mean 0.90
        mid: { min: 0.8, max: 1.0 }, // 10 pellets → {8,9,10}, mean 0.90
        midfar: { min: 0.7, max: 0.9 }, // 10 pellets → {7,8,9},  mean 0.80
        far: { min: 0.6, max: 0.8 }, // 10 pellets → {6,7,8},  mean 0.70
      };
// Standard-normal sample (Box-Muller) from the uniform PRNG; the second normal is discarded.
function gaussian(rng: () => number): number {
  const u1 = rng() || 1e-9; // guard log(0)
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
// Draw a whole landed-pellet count with a BELL-CURVE weighting centered on the band mean, rather
// than flat-uniform: map a standard normal onto pellet counts by σ-band — |z|<1σ → the middle
// count, each further whole σ → one pellet outward, clamped to [lo,hi] (so the ≥2σ tail folds
// into the end value). For the 3-wide bands this is exactly ~68% middle / ~16% each outer. The
// MEAN is unchanged from uniform (symmetric); only the spread tightens toward the center count.
function sgLandedPellets(
  band: string,
  pellets: number,
  rng: () => number,
  profile: 'small' | 'medium' | 'large' = 'small'
): number {
  if (profile === 'large') {
    return pellets;
  } // big boss — the whole spray lands, every band
  const j = SG_LANDING_JITTER[band] ?? { min: 1, max: 1 };
  const lo = Math.round(j.min * pellets);
  const hi = Math.round(j.max * pellets);
  const mid = Math.round((lo + hi) / 2);
  const z = gaussian(rng);
  const step = Math.floor(Math.abs(z)); // 0 within ±1σ, 1 in [1,2)σ, … (≥2σ clamps to the end)
  const drawn = z >= 0 ? Math.min(mid + step, hi) : Math.max(mid - step, lo);
  return profile === 'medium' ? Math.min(drawn + 1, pellets) : drawn;
}

// element → the element it beats
const BEATS: Record<Element, Element> = {
  Electric: 'Water',
  Iron: 'Electric',
  Wind: 'Iron',
  Fire: 'Wind',
  Water: 'Fire',
};

interface BuffInstance {
  key: string;
  stat: StatKey | 'unlimitedAmmo' | 'maxHpFlat';
  value: number; // per stack; for casterAtkPct this is flat ATK
  stacks: number;
  maxStacks: number;
  expiresFrame: number | null;
  // ROUND-COUNT expiry ("for N round(s)"): rounds of the HOLDER's own fire remaining. Decremented
  // in firePull after the shot's blocks dispatch (so the Nth shot still benefits) and treated as
  // expired at 0. undefined = no round limit (time-only), which is every buff but the carriers.
  shotsLeft?: number;
  // buff counts only while this unit's weaponSwap is live (MEASURED 2026-07-14: SWHA's
  // Fully Active charge/sequential buffs are held per swap round, not for a duration)
  whileSwappedIdx?: number;
  // stack-ramp (theme 3): if set (>0), the buff's contribution ramps linearly 0 → full over
  // rampFrames from startFrame (its first application), then holds — a value authored at max
  // stacks but whose stacks really accrue over the opening seconds. undefined = instant-to-max.
  rampFrames?: number;
  startFrame?: number;
  // caster (source) unit index. Own-kit Max-HP grants (casterIdx === target) feed the target's
  // atkOfMaxHpPct conversion via effectiveAtk; ally-granted Max HP does NOT (cindy e3 video rule).
  casterIdx?: number;
  // live resource-scaled value: when set, the buff's contribution is caster.resources[name] × mult
  // (re-read each frame), ignoring `value` — soda's Critical Damage ▲1.32%/Golden-Chip.
  perResource?: { name: string; mult: number };
  // reload-triggered removal: stripped from the unit when it next reloads to max ammunition
  // (stripReloadBuffs, called at the genuine reload-to-max sites). Set from the buff effect's
  // removeOnReload flag; INERT unless an override declares it.
  removeOnReload?: boolean;
  // SELF-STATUS GATE (mirrors the effect's noRetriggerWhileActive): set from the buff effect's
  // flag. Two jobs, both scoped to a self-consuming trigger (one that both GRANTS this buff and
  // fires again WHILE it is live): (1) the target-loop application-site check skips a refresh
  // while a same-key instance is still active (see the buff-apply call site); (2) the ROUND-COUNT
  // decrement below skips the shot that just (re-)granted this buff — that shot's own charge/fire
  // predates the buff's existence (it could not have benefited), so it does not spend one of the
  // buff's own N rounds. Together: "for N round(s)" reads as N rounds AFTER the granting shot, not
  // N-1 (vesti-tactical-upgrade's Missile Guide: one full charge, then N=3 rapid follow-ups —
  // owner-confirmed gameplay pattern, 2026-08-03). INERT for every unit that does not set it.
  noRetriggerWhileActive?: boolean;
}

interface Dot {
  ownerIdx: number;
  srcSlot: SkillSlot; // owning kit line, carried for the cfg.onEvent log only
  atkPct: number;
  endFrame: number;
  nextTickFrame: number;
  intervalFrames: number;
  category: 'skill' | 'burst';
  distributed?: boolean;
  sustained?: boolean;
  sequential?: boolean;
  trueFlavor?: boolean;
  noRange?: boolean;
  noFb?: boolean;
  crit?: boolean; // per-DoT crit, set EXPLICITLY in either direction — it overrides the global
  // DOT_CRIT gate, which has defaulted ON since 2026-07-21, so `false` is the opt-OUT for a DoT
  // measured non-crit and `true` an explicit pin (isabel measured). See types.ts for the anchors.
  projFlavor?: 'attachment' | 'explosion';
  // live resource-scaled DoT: each tick recomputes atkPct = owner.resources[name] × mult
  perResource?: { name: string; mult: number };
}

interface WeaponSwap {
  untilFrame: number;
  damagePct: number;
  chargeFrames?: number;
  chargeTimeClampFrames?: number; // "charge time fixed at X sec" on the swapped weapon
  chargeMultPct?: number;
  maxAmmo?: number;
  pullsPerSec?: number; // swap weapon's own fire cadence (moran: 24/s vs base AR 12/s)
  weapon?: string; // swap weapon's class override (nayuta: SR mode) → range/core banding
  // swap weapon's own pellet count — read ONLY when weapon === 'SG' (k: burst swaps to a literal
  // 10-pellet shotgun). Falls back to the base char's hitsPerShot when omitted. damagePct for an
  // SG swap is the FULL-SHOT total (all pellets landing), same convention as normalAttackMultiplier.
  pelletCount?: number;
  trueNormals?: boolean;
  // "the gun is not replaced" — a same-weapon flavor swap. Gates the magazine refill at BOTH ends
  // (see the two `sameWeapon` sites below). Authored per-unit; never inferred from trueNormals.
  sameWeapon?: boolean;
  hasPierce?: boolean; // swap shots are Pierce-tagged (swap-scoped "Additional Effect: Pierce",
  // snow-white's cannon) — feeds the per-shot pierceActive tag only
  // uses-based termination (MEASURED 2026-07-14, SWHA-focus recording: the swap ends right
  // after the Nth swapped shot fires, at variable time — NOT at a fixed duration; untilFrame
  // remains the hard bound, e.g. the 10s burst window)
  maxShots?: number;
  shotsFired?: number;
}

interface UnitState {
  idx: number;
  char: CharacterData;
  staticAtk: number;
  maxHp: number; // final Max HP (for HP-scaled ATK buffs)
  critRate: number; // %
  critDamage: number; // % multiplier (150 = crit ×1.5)
  doll: DollBonus;
  blocks: Block[];
  warnings: string[];
  hasPierce: boolean; // kit's attacks are Pierce-tagged (Q10) — STATIC (whole-fight or mode-gated)
  hasTrueNormals: boolean; // kit's normal attacks are True-flavored — STATIC (whole-fight, or
  // resolved at setup from the selected mode via trueNormalsModes), unlike swap.trueNormals (a
  // temporary swap-scoped flavor change)
  pierceUntilFrame: number; // timed "Gain Pierce for N sec" window end (0 = none); pierce active when > frame
  // "Convert excess over X% of stat A into stat B at R%" — DERIVED stats, recomputed on every read
  // of B from A's LIVE value, so B tracks A's stacks up and down. Installed by a `convertExcess`
  // effect; empty for every unit but the carrier (red-hood), and `stat()` short-circuits on empty.
  statConversions: Array<{
    from: StatKey;
    over: number;
    to: StatKey;
    rate: number;
  }>;
  pierceShotsLeft: number; // ROUND-COUNT "Gain Pierce for N round(s)" budget (0 = none); pierce active
  // while > 0, spent by FIRING (see the round-scoped decrement in firePull)
  pierceGrantFrame: number; // frame the round budget was last granted on — the granting round never
  // spends it, same carve-out as round-scoped buffs (startFrame === frame)
  shieldedUntilFrame: number; // shield-state window end (0 = none): set when a 'shield' effect targets this
  // unit (durationSec; none = permanent at scope — boss damage unmodeled, nothing
  // breaks shields). Read by the requiresShielded block gate (naga's burst 31.02%)
  selfStatuses: Map<string, number>; // kit-NAMED self-status windows ON THIS UNIT (name → expiry
  // frame): opened/max-extended by a 'selfStatus' effect targeting them, read by the OWNER's
  // requiresSelfStatus block gate. Per-unit by construction — the ally-side sibling of the shared
  // targetStatuses map, so a self mode never leaks through the boss-status side channel
  // (asuka-wille 'Annihilation State', 2026-08-24)
  consolidation?: ConsolidationConfig; // pellet-consolidation mode config (dorothy-S)
  landedAcc: number; // landed pellets accrued toward the consolidation trigger (near-gated)
  consolShotsLeft: number; // remaining single-bullet consolidation shots in the current episode
  burstSnapshotsPreFb: boolean; // burst damage resolves pre-FB/pre-stage (per-unit timing)
  ammoRefundPer10: number; // Bastion cube: bullets refunded per 10 fired
  bulletsSinceRefund: number;
  burstGenMult: number;
  swap: WeaponSwap | null; // "Changes the weapon in use" state
  stunnedUntilFrame: number; // self-stun (Mast's Hangover): no firing/charging/reloading
  fbMissedSinceBurst: number; // full bursts this unit sat out since it last burst (Maiden:IR MP)
  mpPriority: boolean; // jump the burst queue once fbMissedSinceBurst hits mpThreshold
  // syncWithFocus: only cast in a chain where the focus (tested) unit also bursts.
  // everyOther: never cast the stage-3 slot in two consecutive full bursts (the Solo
  // control framework's contract — the tested unit alternates with the no-op B3, even
  // when an FB-extending burst would otherwise let the leftmost-wait rule pick it
  // twice in a row).
  burstGate: 'syncWithFocus' | 'everyOther' | null;
  burstFirstPending: boolean; // takes the first eligible burst of its stage (Prika duet opener)
  mpThreshold: number;
  extraStages: Set<number>; // extra burst stages this unit may fill (Combat Assist)
  lambdaStage: number | null; // Λ units: pinned to burst ONLY at this stage
  forceStage: number | null; // non-Λ units: forced to fill ONLY this stage (rank-builder controls)
  advantageVs: Set<string>; // boss elements this unit counts as advantaged against
  // weapon runtime
  ammo: number;
  fireAcc: number;
  chargeProgress: number;
  boltRecoveryFrames: number; // remaining post-shot bolt-cycle frames (SR)
  noBoltRecovery: boolean;
  pullsPerSec?: number;
  focusChargeMult?: number; // charFixes override: replaces the per-unit fullChargeBonus/100 focus multiplier
  // RECEIVING-side stat immunities (charFixes.statImmunities) — see applyEffect's strip.
  // Undefined for every unit without the kit line, so the check is one truthiness test.
  statImmunities?: ReadonlySet<string>;
  // Whole-magazine dump (cinderella: opt-in charFixes.magDumpRof). One charge PRIMES the mag, then
  // the whole magazine autofires at the datamined rate_of_fire WITHOUT recharging; the reload-to-max
  // clears `primed` so the next mag re-charges once. Inert unless the flag is set (regression-proven).
  magDumpRof: boolean;
  magDumpRofFrames: number; // frames between dumped rockets = round(3600 / rate_of_fire)
  primed: boolean; // in the dump phase (charged once, now autofiring the mag)
  reloadProgress: number;
  reloading: boolean;
  mgRampRound: number; // rounds fired since wind-up start (indexes the ramp ladder)
  mgIdleFrames: number; // consecutive non-firing frames (reload/stun/unhittable) for wind-down
  mgCooldown: number; // fractional frames until the next round
  // skills runtime
  buffs: BuffInstance[];
  storedHits: Map<
    string,
    {
      atkPct: number;
      category: 'skill' | 'burst';
      srcSlot: SkillSlot; // owning kit line, carried for the cfg.onEvent log only
      distributed?: boolean;
      sustained?: boolean;
      sequential?: boolean;
      trueFlavor?: boolean;
      projFlavor?: 'attachment' | 'explosion';
      coreRate?: number; // per-release core rate (coreOverride path) — no shipped consumer since the 2026-08-04 RRH explosion no-core ruling
      critRoll?: boolean; // release rolls crit at the caster's sheet rate (removes the stored-hit crit-OFF exemption)
      instantInFb?: boolean; // release each FB frame (in-burst attach detonates instantly), not only at FB start
      releasable: number;
      fresh: number; // charges added this frame — not releasable until next frame
      freshFrame: number;
    }
  >;
  hitCounters: Map<string, number>;
  attackedCount: number; // cumulative incoming attacks taken by this unit
  blockActivations: Map<string, number>;
  // live named resource pools (soda-twinkling-bunny's Golden Chip) + their [min,max] bounds
  resources: Map<string, number>;
  resourceCfg: { name: string; initial: number; min?: number; max?: number }[];
  burstCdFrames: number;
  lastBurstCastFrame: number;
  lastBurstCastStage: number; // the stage that cast filled (hitCount countInFbStage scoping)
  // The PRIMARY weapon-fire damage instance of this unit's most recent trigger pull, and the
  // frame it landed on. Written by firePull immediately after that instance resolves, i.e.
  // BEFORE the pull's shotFired/fullCharge/hitCount/chargeCounter blocks dispatch — which is what lets a
  // `hitRepeat` rider ("Deals Fixed Damage equal to X% of the damage dealt by self") read the
  // parent hit's FINAL number. `lastHitFrame` frame-locks the rider: it fires only when the
  // owner actually landed a hit on the same frame, never off a stale value.
  // Deliberately the primary instance only — not the Pierce double-hit and not the summed
  // extraHitDamagePct rider, both of which are separate instances of the same pull.
  // Read by nothing else; inert for every unit with no hitRepeat effect.
  lastHitDamage: number;
  lastHitFrame: number;
  // results
  damage: { normal: number; skill: number; burst: number };
  pulls: number;
  burstCasts: number;
  // UNCAPPED total burst gauge generated by this unit (gauge-percent units, 100 = one full bar),
  // accumulated pre-clamp in addGauge/fillGauge. Read ONLY by ranking boards (src/ranks/); no
  // engine path branches on it, so it moves no damage/rotation (byte-identical invariant).
  gaugeGenerated: number;
  // 0-based magazine ordinal, bumped on every reload-to-max. Read ONLY by the cfg.onEvent log
  // (SimEvent 'shot'/'reload'); no engine path branches on it, so it moves no damage.
  magIndex: number;
}

export interface UnitResult {
  slug: string;
  name: string;
  position: number;
  burst: string;
  weapon: string;
  element: string;
  advantaged: boolean;
  staticAtk: number;
  totalDamage: number;
  dps: number;
  share: number;
  breakdown: { normal: number; skill: number; burst: number };
  pulls: number;
  burstCasts: number;
  maxHp: number;
  gaugeGenerated: number; // uncapped total burst gauge fed to the team bar (100 = one bar)
  warnings: string[];
  loadout: string[];
}

export interface SimResult {
  config: SimConfig;
  units: UnitResult[];
  teamDamage: number;
  teamDps: number;
  fullBursts: number;
  fullBurstUptime: number; // 0..1
  rotationStallSec: number; // time spent gauge-full waiting on cooldowns
  gaugeBuildTimeSec: number; // time the gauge bar was actively accepting energy (not full, not locked)
  rotationLog: string[];
}

// Default seeded-Monte-Carlo sample count for the accuracy/damage surfaces (board-read + kit-status,
// experiment.ts, web damage sim). The dpschart build and the regression gate deliberately DO NOT use
// this — they call runSim directly and stay deterministic expected-value (chart = stable/fast build;
// gate = the FB counts are measured-truth asserts that seeding would jitter). See CLAUDE.md / DECISIONS.
export const DEFAULT_MC_SEEDS = 25;
// Fixed seed base so a given surface's 10-run mean is reproducible AND paired across A/B configs
// (same seed set ⇒ shared variance cancels in comparisons). Matches experiment.ts's 1000+i convention.
export const MC_SEED_BASE = 1000;

// Average an array of same-team SimResults element-wise: every numeric field becomes the per-run mean;
// non-numeric/timeline fields (names, warnings, loadout, rotationLog) are taken from the first run as a
// representative sample. Units are matched by index (same team across runs). Empty array is invalid.
export function meanSimResults(runs: SimResult[]): SimResult {
  if (runs.length === 1) {
    return runs[0];
  }
  const n = runs.length;
  const base = runs[0];
  const mean = (pick: (r: SimResult) => number) =>
    runs.reduce((a, r) => a + pick(r), 0) / n;
  const units: UnitResult[] = base.units.map((u0, idx) => ({
    ...u0,
    totalDamage: mean((r) => r.units[idx].totalDamage),
    dps: mean((r) => r.units[idx].dps),
    share: mean((r) => r.units[idx].share),
    breakdown: {
      normal: mean((r) => r.units[idx].breakdown.normal),
      skill: mean((r) => r.units[idx].breakdown.skill),
      burst: mean((r) => r.units[idx].breakdown.burst),
    },
    pulls: mean((r) => r.units[idx].pulls),
    burstCasts: mean((r) => r.units[idx].burstCasts),
    gaugeGenerated: mean((r) => r.units[idx].gaugeGenerated),
  }));
  return {
    config: base.config,
    units,
    teamDamage: mean((r) => r.teamDamage),
    teamDps: mean((r) => r.teamDps),
    fullBursts: mean((r) => r.fullBursts),
    fullBurstUptime: mean((r) => r.fullBurstUptime),
    rotationStallSec: mean((r) => r.rotationStallSec),
    gaugeBuildTimeSec: mean((r) => r.gaugeBuildTimeSec),
    rotationLog: base.rotationLog,
  };
}

// Seeded-MC convenience wrapper: run nSeeds fixed-seed sims and return their mean (via meanSimResults).
// If cfg.seed is already pinned (a caller wants one specific fight) or nSeeds<=1, it's a single run.
export function runSimMean(
  chars: (CharacterData & { baseStats: any })[],
  mult: LevelMultiplier,
  cfg: SimConfig,
  prepared?: PreparedUnit[],
  nSeeds: number = DEFAULT_MC_SEEDS
): SimResult {
  if (cfg.seed !== undefined || nSeeds <= 1) {
    return runSim(chars, mult, cfg, prepared);
  }
  const runs: SimResult[] = [];
  for (let i = 0; i < nSeeds; i++) {
    runs.push(
      runSim(chars, mult, { ...cfg, seed: MC_SEED_BASE + i }, prepared)
    );
  }
  return meanSimResults(runs);
}

export function runSim(
  chars: (CharacterData & { baseStats: any })[],
  mult: LevelMultiplier,
  cfg: SimConfig,
  prepared?: PreparedUnit[]
): SimResult {
  const fallback = copiesToGradeCore(cfg.copies);
  // Structured event log (src/types.ts SimEvent). Hoisted once so every emit site is a single
  // truthiness check; undefined in every production caller, so the engine emits nothing and the
  // regression snapshot is byte-identical. PURE OBSERVATION — nothing here is ever read back.
  const onEvent = cfg.onEvent;

  const units: UnitState[] = chars.map((rawChar, idx) => {
    // charFixes: hand-measured weapon-data corrections (e.g. true SR fire cycle)
    const charFix = prepared?.[idx]?.chargeFrames;
    const reloadFix = prepared?.[idx]?.reloadFrames;
    const cdFix = prepared?.[idx]?.burstCooldownSec;
    const char =
      charFix !== undefined || reloadFix !== undefined || cdFix !== undefined
        ? {
            ...rawChar,
            ...(charFix ? { chargeFrames: charFix } : {}),
            ...(reloadFix !== undefined ? { reloadFrames: reloadFix } : {}),
            ...(cdFix ? { burstCooldownSec: cdFix } : {}),
          }
        : rawChar;
    if (!char.baseStats) {
      throw new Error(`${char.slug} has no base stats in the DB`);
    }
    const skills = prepared?.[idx]?.skills;
    if (!skills) {
      // the engine never parses skill prose — callers must prepareTeam/prepareUnit
      // (which resolves the unit's override) before running the sim
      throw new Error(
        `runSim: "${char.slug}" has no prepared skills — call prepareTeam/prepareUnit first`
      );
    }
    // "no OTHER Burst 1 allies" — the unit itself never counts, and Λ units count
    // as NO burst type for formation calculations (user-confirmed: Red Hood as B3
    // does not flip Anis: Star's My Own Star off)
    const teamHasB1 = chars.some((c, i) => i !== idx && c.burst === 'I');
    const selectedMode = prepared?.[idx]?.mode ?? skills.modes?.[0];
    // static team-composition gate (`teamHas`): the block is active only when
    // SOME OTHER ally matches ALL specified facets (element/class/weapon/burst,
    // ANDed). Owner never counts; burst matches literally (Λ ≠ 'III'). Omit =
    // always active, so this is inert until an override opts in.
    // `sameSquad`: some OTHER ally shares the owner's curated squad
    // (src/data/squads.ts). Fails closed — an owner with no curated squad
    // (ownerSquad undefined) never satisfies the facet.
    const ownerSquad = squadOf(chars[idx].slug);
    const teamHasMatch = (need: NonNullable<Block['teamHas']>) =>
      chars.some(
        (c, i) =>
          i !== idx &&
          (!need.element || c.element === need.element) &&
          (!need.class || c.class === need.class) &&
          (!need.weapon || c.weapon === need.weapon) &&
          (!need.burst || c.burst === need.burst) &&
          (!need.slugs || need.slugs.includes(c.slug)) &&
          (!need.sameSquad ||
            (ownerSquad !== undefined && squadOf(c.slug) === ownerSquad))
      );
    const activeBlocks = skills.blocks.filter(
      (b) =>
        (!b.formation || (b.formation === 'hasB1') === teamHasB1) &&
        (!b.mode || b.mode === selectedMode) &&
        (!b.teamHas || teamHasMatch(b.teamHas))
    );
    const unitOl = prepared?.[idx]?.ol ?? cfg.ol;
    // Limit-Break stars (grade 0-3) and Core enhancement (0-7) are per-unit;
    // fall back to the global copies count when a unit doesn't specify them.
    const grade = Math.min(
      3,
      Math.max(0, prepared?.[idx]?.stars ?? fallback.grade)
    );
    const core = Math.min(
      7,
      Math.max(0, prepared?.[idx]?.core ?? fallback.core)
    );
    const pu = prepared?.[idx];
    // Gear: explicit synced gear-piece stats override the per-class OL-level table.
    const gAtk = pu?.gearAtk ?? gearAtk(char.class, unitOl);
    const gHp = pu?.gearHp ?? gearHp(char.class, unitOl);
    // Doll: resolved per-unit contribution (rarity/level), else the global cfg.doll
    // fallback (maxed-SSR boolean). dollAtk/dollHp undefined = fall back.
    const dAtk = pu?.dollAtk ?? (cfg.doll ? DOLL_ATK : 0);
    const dHp = pu?.dollHp ?? (cfg.doll ? DOLL_HP : 0);
    const dWeapon = pu?.dollWeapon ?? (cfg.doll ? dollBonus(char.weapon) : {});
    const atk =
      characterStat(char.baseStats, mult, 'atk', cfg.level, grade, core) +
      gAtk +
      dAtk;
    const extra = pu?.extraStats ?? [];
    const flatAtk = extra
      .filter((e) => e.stat === 'flatAtk')
      .reduce((s, e) => s + e.value, 0);
    // Relationship (bond) bonus — a flat class×manufacturer stat present in every recording
    // (open-questions U18). Level: per-unit override → cfg default → the manufacturer's max
    // (undefined everywhere = max, which is the scope-lock basis + the web default).
    const rel = relationshipBonus(
      char.class,
      char.manufacturer,
      prepared?.[idx]?.relationshipLevel ?? cfg.relationshipLevel
    );
    const state: UnitState = {
      idx,
      char,
      staticAtk: atk + flatAtk + rel.atk,
      maxHp:
        characterStat(char.baseStats, mult, 'hp', cfg.level, grade, core) +
        gHp +
        dHp +
        rel.hp,
      critRate: char.baseStats.critRate ?? 15,
      critDamage: char.baseStats.critDamage ?? 150,
      doll: dWeapon,
      blocks: activeBlocks,
      warnings: [...skills.warnings],
      hasPierce:
        skills.hasPierce === true ||
        (skills.pierceModes?.includes(selectedMode ?? '') ?? false),
      hasTrueNormals:
        skills.hasTrueNormals === true ||
        (skills.trueNormalsModes?.includes(selectedMode ?? '') ?? false),
      statConversions: [],
      pierceUntilFrame: 0,
      pierceShotsLeft: 0,
      pierceGrantFrame: -1,
      shieldedUntilFrame: 0,
      selfStatuses: new Map(),
      consolidation: skills.consolidation,
      landedAcc: 0,
      consolShotsLeft: 0,
      burstSnapshotsPreFb: skills.burstSnapshotsPreFb === true,
      ammoRefundPer10: extra
        .filter((e) => e.stat === 'ammoRefundPer10')
        .reduce((s, e) => s + e.value, 0),
      bulletsSinceRefund: 0,
      burstGenMult:
        1 +
        extra
          .filter((e) => e.stat === 'burstGenPct')
          .reduce((s, e) => s + e.value, 0) /
          100,
      swap: null,
      stunnedUntilFrame: -1,
      fbMissedSinceBurst: 0,
      mpPriority: prepared?.[idx]?.mpPriority ?? false,
      burstGate: prepared?.[idx]?.burstGate ?? null,
      burstFirstPending: false,
      mpThreshold: activeBlocks.reduce(
        (t, b) =>
          b.effects.reduce(
            (t2, e) => (e.kind === 'stackedNuke' ? (e.maxStacks ?? 12) : t2),
            t
          ),
        12
      ),
      extraStages: new Set(),
      lambdaStage:
        char.burst === 'Λ' ? (prepared?.[idx]?.lambdaStage ?? null) : null,
      forceStage: prepared?.[idx]?.forceStage ?? null,
      advantageVs: new Set(),
      ammo: char.ammo,
      fireAcc: 0,
      // Fight-start: eligible SR/RL bolt-recovery units begin with the +11f START recovery before
      // their first charge (BOLTSTART; measured — shot1 fires at 71f not 60f). Default off → 0.
      boltRecoveryFrames:
        SR_BOLT_START_FRAMES > 0 &&
        (char.weapon === 'SR' || char.weapon === 'RL') &&
        !(prepared?.[idx]?.noBoltRecovery ?? false) &&
        !isAutofireCharge(char)
          ? SR_BOLT_START_FRAMES
          : 0,
      noBoltRecovery: prepared?.[idx]?.noBoltRecovery ?? false,
      pullsPerSec: prepared?.[idx]?.pullsPerSec,
      focusChargeMult: prepared?.[idx]?.focusChargeMult,
      statImmunities: prepared?.[idx]?.statImmunities?.length
        ? new Set(prepared[idx]!.statImmunities)
        : undefined,
      magDumpRof: prepared?.[idx]?.magDumpRof ?? false,
      magDumpRofFrames: (() => {
        const rof = (
          char.role?.weapon as
            { shot_detail?: { rate_of_fire?: number } } | undefined
        )?.shot_detail?.rate_of_fire;
        return rof && rof > 0 ? Math.round((FPS * 60) / rof) : 20;
      })(),
      primed: false,
      chargeProgress: 0,
      reloadProgress: 0,
      reloading: false,
      mgRampRound: 0,
      mgIdleFrames: 0,
      mgCooldown: 0,
      buffs: [],
      storedHits: new Map(),
      hitCounters: new Map(),
      attackedCount: 0,
      blockActivations: new Map(),
      resources: new Map(
        (skills.resources ?? []).map((r) => [r.name, r.initial])
      ),
      resourceCfg: skills.resources ?? [],
      burstCdFrames: 0,
      lastBurstCastFrame: -1,
      lastBurstCastStage: -1,
      lastHitDamage: 0,
      lastHitFrame: -1,
      damage: { normal: 0, skill: 0, burst: 0 },
      pulls: 0,
      burstCasts: 0,
      gaugeGenerated: 0,
      magIndex: 0,
    };
    // cube / OL-line stats become permanent buffs
    for (const e of extra) {
      if (
        e.stat === 'ammoRefundPer10' ||
        e.stat === 'burstGenPct' ||
        e.stat === 'flatAtk'
      ) {
        continue;
      }
      // "Max HP ▲ x%" extras (Vigor cube): convert the percentage into a flat Max-HP
      // SELF-grant (casterIdx === own idx) so it raises the unit's live Max HP and feeds
      // HP-scaling ATK (atkOfMaxHpPct) exactly like an own-kit maxHpFlat buff — see effectiveAtk.
      if (e.stat === 'maxHpPct') {
        state.buffs.push({
          key: `extra:${idx}:maxHpFlat`,
          stat: 'maxHpFlat' as StatKey,
          value: (e.value / 100) * state.maxHp,
          casterIdx: idx,
          stacks: 1,
          maxStacks: 1,
          expiresFrame: null,
        });
        continue;
      }
      state.buffs.push({
        key: `extra:${idx}:${e.stat}`,
        stat: e.stat as StatKey,
        value: e.value,
        stacks: 1,
        maxStacks: 1,
        expiresFrame: null,
      });
    }
    return state;
  });

  const enemyBuffs: BuffInstance[] = [];
  const dots: Dot[] = [];
  // heal-over-time recovery emitters: a per-second heal ("Recovers X% every 1 sec for N sec")
  // emits its first recovery event immediately and schedules the remaining ticks here, so an
  // on-recovery consumer (Crown's "when recovery takes effect → team ATK ▲") stays refreshed for
  // the whole HoT window instead of seeing one proc per activation (hard rule 2 / engine gap #1).
  const recoveryEmitters: Array<{
    targetIdxs: number[];
    nextTickFrame: number;
    intervalFrames: number;
    ticksRemaining: number;
  }> = [];
  // flighted skill damage: flatDamage with delaySec lands later and snapshots the buff/FB
  // state at LANDING (MEASURED 2026-07-14: rapi-red-hood's 2808% burst nuke is a missile
  // landing ~0.4s post-banner INSIDE her window at the full buffed state — the cast-instant
  // no-FB rule covers cast-instant damage only, landing-timed damage follows actual timing)
  const pendingHits: Array<{
    ownerIdx: number;
    srcSlot: SkillSlot; // owning kit line, carried for the cfg.onEvent log only
    atkPct: number;
    resolveFrame: number;
    crit: boolean;
    core: boolean;
    category: 'skill' | 'burst';
    distributed: boolean;
    sustained: boolean;
    sequential: boolean;
    trueFlavor: boolean;
    burstDesc?: 'singleEnemy' | 'allEnemies';
    projFlavor?: 'attachment' | 'explosion';
    // Number of physical sub-hits this aggregated damage instance represents for burst-gauge
    // credit only. The damage instance stays single; skillGauge fires this many times at landing.
    gaugeHits?: number;
    // delayed full-charge cannon shot (snow-white): route through the charge bucket, keep its
    // pierce tag, and (unlike ordinary riders) receive the +30% range bonus. Omitted → the
    // existing rider defaults (charge:false / noRange:true / no pierce) — every current delaySec
    // user (rapi-red-hood's missile) carries none of these, so it is byte-identical.
    charge?: boolean;
    chargeMultPct?: number;
    pierce?: boolean;
    rangeOk?: boolean;
  }> = [];
  // block-level delay (Block.delaySec): the block's TRIGGER fired — every gate and the everyN
  // activation counter were evaluated then — but its EFFECTS are held here and applied delaySec
  // later, resolving targets/values against the state that exists at LANDING. Entries whose
  // resolveFrame falls past the end of the fight simply never apply.
  // Distinct from pendingHits above, which flights ONE damage effect; this defers a whole block.
  // Carrier: flora's S2-2 True Damage (Burst Stage 2 entry + 2 s, when her own S1 Max HP grant
  // expires and her allies return to max HP).
  let pendingBlocks: Array<{
    ownerIdx: number;
    block: Block;
    bKey: string;
    activations: number;
    // single-effect selection for a chargeCounter block (see applyBlock); undefined = all effects
    phase?: number;
    resolveFrame: number;
  }> = [];
  // teamAmmo triggers: fire whenever TOTAL ally ammo consumed crosses each block's count
  // (infinite-ammo shots never consume, matching the in-game rule)
  const teamAmmoBlocks: Array<{
    unitIdx: number;
    block: Block;
    bi: number;
    residual: number;
  }> = [];
  const usedOncePerBattle = new Set<string>();
  const totalFrames = cfg.durationSec * FPS;
  const rotationLog: string[] = [];

  // manualAttacks test hook: map frame -> unit indices attacked that frame.
  const manualAttacksByFrame = new Map<number, number[]>();
  if (cfg.manualAttacks) {
    cfg.manualAttacks.forEach((frames, uidx) => {
      for (const f of frames) {
        const list = manualAttacksByFrame.get(f) ?? [];
        list.push(uidx);
        manualAttacksByFrame.set(f, list);
      }
    });
  }

  // Monte Carlo mode (cfg.seed set): mulberry32 PRNG — deterministic per seed.
  // rng === null → expected-value sim (crit/core folded into the major bucket,
  // canonical boss timeline, fixed chain gaps). Seeded runs sample the real fight's
  // two dominant variance sources (user, 2026-07-13): per-instance crit/core rolls
  // and the boss's movement-timing jitter (the boss always visits the scripted
  // bands, but transition times drift by a few seconds), plus burst-chain cast-gap
  // jitter. Averaging N seeds ≈ the mean of N real runs, and the seed sd gives the
  // error bar a single real run should be judged against.
  const rng: (() => number) | null =
    cfg.seed === undefined
      ? null
      : (() => {
          let a = (cfg.seed as number) >>> 0;
          return () => {
            a |= 0;
            a = (a + 0x6d2b79f5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
          };
        })();
  // Boss transition jitter: each transition shifts by up to ±2s, order preserved.
  // When the caller pins a fixed range band, skip the scripted transitions entirely.
  const rangeScript = cfg.bossRange
    ? [{ fromSec: 0, band: cfg.bossRange }]
    : BOSS_RANGE_SCRIPT.map((r, i) =>
        rng && i > 0 ? { ...r, fromSec: r.fromSec + (rng() * 4 - 2) } : { ...r }
      ).sort((a, b) => a.fromSec - b.fromSec);

  // burst gauge v4 (2026-07-13, test battery 2 test 3 — two solo gauge recordings vs the
  // RAID boss + the datamined CharacterShotTable + the einkk reference formula):
  //   per trigger pull vs the stage target = target_burst_energy_pershot (datamined,
  //   universally = 2x the non-target base — this IS the old "boss x2", it's a column);
  //   the CAMERA-FOCUSED unit's charge weapon (SR/RL) generates x(1 + 1.5xcharge) = x2.5
  //   at full charge (einkk positionBurstBonus; the same "focus" concept as the popup
  //   rule — default focus = formation slot 3, i.e. index min(2, n-1); recordings where
  //   the user selected a focus unit pass cfg.focusSlug);
  //   NO auto-efficiency factor and NO extra boss multiplier (both solos matched with
  //   neither: maiden 364x2.5=910/shot + rider 364 exact; takina 560x2.5=1400/shot).
  // Data: data/gauge-per-shot.json (85 datamined via coolguydlm123/nikkecsvlibrary
  // CharacterShotTable, 15 weapon-class modal fallbacks, anis-star battery estimate ⚑).
  // The synergy-API burstGaugePerShot column was DROPPED as a gauge source — its
  // semantics vary per unit (sometimes base, sometimes target, sometimes target x2).
  // full_charge_burst_energy column = fullChargeBonus, PER-UNIT focus multiplier
  // (2026-07-29: retired the flat x2.5 read — see FOCUS_CHARGE_GEN below).
  // Gauge = 10,000 energy (we track percent); locked during FB.
  // Auto-aim core rate is RANGE-DEPENDENT per (weapon, band) (2026-07-15 ⚑ refit; overturns the
  // flat per-weapon ⚑ with same-tier footage — AR/SMG/SG solo scope-lock recordings, core popups
  // binned by the boss-range band). Findings (docs/probe-data/coreband2-*.json, Wilson 95% CIs):
  //   • core is STRONGLY range-concentrated: high when the boss is close (near/mid), →~0 far/midfar;
  //   • FB-INDEPENDENT — solo recordings never enter Full Burst, so these are clean out-of-FB reads
  //     (core = aim geometry, unaffected by FB state; cross-checked LM in/out-of-FB ~equal);
  //   • weapon-ordered AR > SMG > SG — one accurate AR bullet cores most; SG's 10-pellet spray finds
  //     the small core least (~7% even point-blank). ALL bands sit far below the old flat 0.85.
  //   • boss is the SAME physical union raid boss across element assignments (owner) → these per-band
  //     values TRANSPORT across every validation comp.
  // MG/SR/RL: not measured per-band, kept flat HI (research: near-100% once warmed; MG gated by its
  // wind-up ramp elsewhere). ENV.ACR overrides everything; CORERATE=flat → old flat 0.85 for A/B;
  // CORERATEBAND=off → the prior flat per-weapon table (HI for MG/SR/RL, LO for AR/SMG/SG) for A/B;
  // CORERATEHI sweeps the MG/SR/RL value; CORERATELO is the AR/SMG/SG flat-fallback value.
  // Still ⚑ — the geometric distance→core-size model + SG extreme-near (0-25) research refine it;
  // AR near is PROVISIONAL pending a cleaner AR re-record (Moran-T/Snow White). See open-questions A9.
  const HI = ENV.CORERATEHI !== undefined ? Number(ENV.CORERATEHI) : 0.95;
  const LO = ENV.CORERATELO !== undefined ? Number(ENV.CORERATELO) : 0.85;
  const CORE_BY_WEAPON_BAND: Record<string, Record<string, number>> = {
    // near      mid       midfar    far
    AR: { near: 0.4, mid: 0.3, midfar: 0.03, far: 0.0 }, // scarlet (near ⚑ 0.34–0.44 reads)
    SMG: { near: 0.28, mid: 0.244, midfar: 0.076, far: 0.059 }, // chisato hardened (n≈45–95/band)
    SG: { near: 0.048, mid: 0.0, midfar: 0.003, far: 0.0 }, // noir counter-rederived (near 0.072 was ~1.5x inflated by the popup-ratio white under-count; true = cores/true-pellets ~0.045-0.05)
  };
  const coreByWeaponBand = (weapon: string, band: string): number => {
    const row = CORE_BY_WEAPON_BAND[weapon];
    return row ? (row[band] ?? LO) : HI; // MG/SR/RL (no row) → flat HI
  };
  // ── Workstream A (⚑ EXPERIMENT ARM, ENV.ACR_GEO, default off) ────────────────────────────────
  // Geometric core-hit fraction from the accuracy-circle px calibration: a concentric core inside
  // the accuracy circle ⇒ fraction of shots on core ≈ area ratio (core_D_px / circle_D_px)²
  // (docs/data/sg-calc/, src/engine/sg-geometry.ts). Two arms, both default-off (byte-stable):
  //   'replace'/'on'/'raw' → the RAW geometric fraction. With the 2026-07-17 PEAK-anchored proportional
  //     px map (circle 0.648·scale; AR 48px), AR near/mid geo = 0.42/0.34 ≈ measured 0.40/0.30, so this
  //     no longer overshoots AR (the old 29px map made it ~2.5x hot). BOARD A/B: 'replace' improves every
  //     HR-neutral SMG unit toward 1 (chisato 1.171→1.140, quency 1.040→0.991, lm 1.088→1.069) and is
  //     ~neutral on AR; the residual hot cells are AR midfar/far, where core collapses out-of-range
  //     (a range-eligibility effect the area ratio does not model). Promote-candidate for SMG core.
  //   'shape'/'fill' → geometry supplies only the inter-band SHAPE, anchored to the measured near
  //     cell (measured > geometry, hard-constraint #3): acr(band) = measured_near · geo(band)/geo(near).
  //     This is the recommended ruling — measured cells stay pinned, geometry fills the falloff.
  // MG/SR/RL (no accuracy-circle model) always fall through to the base table.
  const geoCoreFrac = (weapon: string, band: string): number | null => {
    const scale = ACCURACY_CIRCLE_SCALE[weapon];
    const coreD = BAND_CORE_PX[band];
    if (scale === undefined || coreD === undefined) {
      return null;
    }
    return coreFracGeo(coreD, circleDpx(scale));
  };
  const acrForGeo = (
    weapon: string,
    band: string,
    mode: string
  ): number | null => {
    const geo = geoCoreFrac(weapon, band);
    if (geo === null) {
      return null;
    } // no circle model → let acrFor use the base table
    if (mode === 'shape' || mode === 'fill') {
      const geoNear = geoCoreFrac(weapon, 'near');
      const measuredNear = CORE_BY_WEAPON_BAND[weapon]?.near;
      if (!geoNear || measuredNear === undefined) {
        return null;
      }
      return Math.min(1, (measuredNear / geoNear) * geo);
    }
    return geo; // raw
  };
  const acrFor = (
    weapon: string,
    band: 'near' | 'mid' | 'midfar' | 'far'
  ): number => {
    if (ENV.ACR !== undefined) {
      return Number(ENV.ACR);
    }
    if (ENV.CORERATE === 'flat') {
      return 0.85;
    }
    if (ENV.CORERATEBAND === 'off') {
      return weapon === 'MG' || weapon === 'SR' || weapon === 'RL' ? HI : LO;
    }
    if (ENV.ACR_GEO) {
      const g = acrForGeo(weapon, band, ENV.ACR_GEO);
      if (g !== null) {
        return g;
      }
    }
    return coreByWeaponBand(weapon, band);
  };

  // ── Hit-Rate → core-hit multiplier (⚑ DERIVED ESTIMATE; LIVE by default, HRCORE=0 disables for A/B) ──
  // Higher Hit Rate shrinks the auto-aim reticle (TricK's MEASURED SG reticle regression) → tighter bloom
  // → more shots land on the core. This ADDS a multiplier on top of the measured CORE_BY_WEAPON_BAND
  // table; it NEVER refits it (hard-constraint #3). DERIVED by transitivity, NOT measured — p comes from
  // reticle GEOMETRY, never from fitting the board (measured > fudge; the board is a TEST, not a fit target).
  // Reproduces the plan's pre-registered predictions: jill AR +80.78% → 0.68 (in CI 0.78[0.55,0.91]);
  // chisato SMG +22.37% → 0.31 (in CI 0.34[0.22,0.48]). SAT=1 bracket misses jill low ⇒ data leans steep.
  // See docs/handoffs/2026-07-17-hitrate-core-implementation-plan.md.  hr=0 (no HR source) ⇒ M=1 ⇒ byte-identical.
  //
  //   M(w,hr) = ( reticle(0) / reticle(hr) ) ^ p_w              — band-INDEPENDENT: per-band core size cancels,
  //                                                                so one M scales the whole CORE row at live hr.
  //   reticle(hr)/reticle(0) = max(FLOOR_FRAC, 1 − s·max(0,hr))  — R4: FLOORED so M is finite + monotone for
  //                                                                every hr≥0 (the raw 1/(1−s·hr) has a pole ~118).
  //     s = 1.4285/168.3931 = 0.008483 /pt   (TricK AUTO SG reticle line −1.4285·x+168.3931 px; the SAME
  //                                            fractional shrink is transported to AR/SMG — premise P2, ⚑ unmeasured)
  //     FLOOR_FRAC = 1 − s·100 = 0.15169     (TricK AUTO 12.5px-radius floor at x=100; auto never converges to 0)
  //   p_w = ln(core_base_near_w) / ln(SAT / reticle0_w)          (solve core_base = (SAT/reticle0)^p)
  //     reticle0_w = datamined per-weapon accuracy_circle_scale (AR 75, SMG 110, SG 250)
  //     SAT        = reticle at which core saturates to 1. HR_CORE_SAT: default 'circle10' → 10 (data-leaning/
  //                  steep; units cancel in SAT/reticle0), '1' → 1 (TricK ~1px manual convergence; shallow).
  //   MG/SR/RL (no circle row) and zero-base bands (SG mid/far core_base=0 ⇒ M×0=0) return the base unchanged.
  // ⚑ UNVALIDATED (R8): stat() sums multiple HR buffs additive-in-percentage-points — the composition rule is
  //   an untested hypothesis this phase; a board-MAE gain must NOT be cited as confirming it.
  const HRCORE = ENV.HRCORE !== '0' && ENV.HRCORE !== 'off'; // LIVE by default (owner 2026-07-17); HRCORE=0 disables for A/B
  const HR_RETICLE_SLOPE = 1.4285 / 168.3931; // 0.008483 /pt
  const HR_RETICLE_FLOOR_FRAC = 1 - HR_RETICLE_SLOPE * 100;
  const HR_CORE_CIRCLE: Record<string, number> = { AR: 75, SMG: 110, SG: 250 };
  const HR_CORE_SAT = ENV.HR_CORE_SAT === '1' ? 1 : 10; // default circle10 (steep, data-leaning)
  const hrCoreExp = (weapon: string): number => {
    const c0 = HR_CORE_CIRCLE[weapon];
    const base = CORE_BY_WEAPON_BAND[weapon]?.near;
    if (c0 === undefined || base === undefined || base <= 0) {
      return 0;
    } // MG/SR/RL or zero-base → no lift
    return Math.log(base) / Math.log(HR_CORE_SAT / c0);
  };
  const hrCoreMult = (weapon: string, hr: number): number => {
    if (!HRCORE || hr <= 0) {
      return 1;
    }
    const p = hrCoreExp(weapon);
    if (p === 0) {
      return 1;
    }
    const frac = Math.max(HR_RETICLE_FLOOR_FRAC, 1 - HR_RETICLE_SLOPE * hr);
    return Math.pow(1 / frac, p);
  };
  // ── Workstream B (⚑ EXPERIMENT ARM, ENV.HRCORE_GEO, sub-flag under HRCORE, default off) ──────
  // Geometry-derived HR→core multiplier: HR shrinks the accuracy circle (same fractional shrink as
  // the exponent model), so the core covers a larger area fraction. M = coreFracGeo(hr)/coreFracGeo(0)
  // (docs/data/sg-calc/ workstream B). Band-DEPENDENT (per-band core size does NOT cancel here, unlike
  // the exponent model) — applied to that band's base. This grounds the HR_CORE_SAT free parameter in
  // real geometry: saturation is simply where the shrunk circle reaches the core diameter.
  // BOARD STATUS (2026-07-17, after the 48px peak-anchored recalibration): NOT rescued. The prior
  // "no AR lift" was NOT the old 29px px bug — it is board COVERAGE: HRCORE=0 leaves every AR board
  // comp byte-identical, i.e. no AR fight carries live Hit Rate to exercise this path at all. Only
  // chisato/quency-escape-queen (SMG) are HR-active, and geo-B over-lifts them (quency 1.040→1.322).
  // Testing B for AR needs an HR-active AR comp (e.g. jill's pre-registered +80.78% scenario), absent here.
  const hrCoreMultGeo = (weapon: string, band: string, hr: number): number => {
    const scale = ACCURACY_CIRCLE_SCALE[weapon];
    const coreD = BAND_CORE_PX[band];
    if (scale === undefined || coreD === undefined) {
      return 1;
    } // MG/SR/RL → no lift
    const base0 = coreFracGeo(coreD, circleDpx(scale));
    if (base0 <= 0) {
      return 1;
    }
    const atHr = coreFracGeo(
      coreD,
      circleDpxAtHr(scale, hr, HR_RETICLE_SLOPE, HR_RETICLE_FLOOR_FRAC)
    );
    return atHr / base0; // ≥1, monotone in hr, capped where the circle reaches the core
  };
  // ── Center-weighted pellet model (ENV.PELLET_GAUSS; LIVE by default 2026-07-17, PELLET_GAUSS=0 off for A/B) ──
  // Unifies core-hit + SG landing: a 2D Gaussian pellet cone (σ from the accuracy circle + HR) read at
  // the core radius (here) or the boss-body radius (SG landing, in firePull). Reproduces the measured
  // near-core cells (AR 0.40 / SMG 0.25 / SG 0.06) and the recon SG landing (MAE 0.044) from one σ.
  // Frame-measured on noir sg.MP4 (all bands center-weighted). Spec: docs/data/sg-calc/CENTER-WEIGHTED-PELLET-SPEC.md.
  // Owner-enabled as the live model 2026-07-17 (re-evaluate the band-shape overshoot later); the prior
  // measured CORE_BY_WEAPON_BAND / SG_LANDING tables become the PELLET_GAUSS=0 A/B fallback.
  const PELLET_GAUSS = ENV.PELLET_GAUSS !== '0' && ENV.PELLET_GAUSS !== 'off';
  const pelletSigmaFor = (weapon: string, hr: number): number | null => {
    const scale = ACCURACY_CIRCLE_SCALE[weapon];
    if (scale === undefined) {
      return null;
    } // MG/SR/RL: no accuracy-circle model
    return pelletSigma(scale, hr, HR_RETICLE_SLOPE, HR_RETICLE_FLOOR_FRAC);
  };
  // ── δ-offset cone (ENV.CONE_DELTA; LIVE by default 2026-07-19, CONE_DELTA=0 disables for A/B) ──
  // The core-hit model for accuracy-circle weapons: replaces the two confirmed bugs of the old path —
  // the flat CORE_AUTOAIM=0.55 cap + the fractional reticle floor — with an off-centre Rician cone
  // (sg-geometry offsetCoreProb). PRE-EMPTS both PELLET_GAUSS and HRCORE for AR/SMG/SG; those two
  // become the CONE_DELTA=0 fallback (the measured CORE_BY_WEAPON_BAND / SG_LANDING tables are the
  // deep fallback, never refit). MG/SR/RL fall through to the base table either way. Parameters frozen
  // + Fable-approved (docs/handoffs/2026-07-19-cone-param-freeze-prereg.md; DECISIONS 2026-07-19);
  // per-weapon σ-shrink decouples SG-▲98 saturation from SMG mid-HR. Flipped LIVE after the full-board
  // A/B (net board mean|ratio−1| 0.0972→0.0964) + owner sign-off. CONE_DELTA=0 restores the prior engine.
  const CONE_DELTA = ENV.CONE_DELTA !== '0' && ENV.CONE_DELTA !== 'off';
  // ── UNIGEO (ENV.UNIGEO; DEFAULT 'all' — owner-enacted 2026-07-22, DECISIONS) ──
  // 'sg': SG landing = ε·coverage(band, R(hr)) (adds the Hit-Rate term the old SG_LANDING_BY_BAND
  //       table lacked) + SG core-per-landed = area-ratio ÷ coverage — replaces the SG branches of
  //       the cone. 'all' (DEFAULT): additionally AR/SMG core-per-hit = uniform-disc/core lens
  //       overlap. 'off' reverts byte-identical to the pre-UNIGEO cone engine (the A/B arm).
  // MG/SR/RL untouched in all modes. The coverage tables are the SCOPE-LOCK boss silhouette — a
  // medium/large bossPelletProfile fight falls through to the cone path (per-boss coverage
  // unmeasured; declared limit). Landed with a known fit-exposure: SG overrides were calibrated
  // against the old inflated landing and await their re-tune pass (DECISIONS 2026-07-22).
  const UNIGEO: 'off' | 'sg' | 'all' =
    ENV.UNIGEO === 'off' || ENV.UNIGEO === 'sg' ? ENV.UNIGEO : 'all';
  // ── SG gauge-crediting arm (ENV.SGGAUGE='trigger'; default OFF = the live per-LANDED-pellet feed) ──
  // Burst-generation investigation plan item 4 (docs/handoffs/2026-08-13-burst-generation-
  // investigation-plan.md): does the game credit burst gauge per LANDED SG pellet (the live model —
  // `bandSg.gauge`, the base-capped landed/base fraction) or per TRIGGER (the datamine's per-trigger
  // `target_burst_energy_pershot` regardless of how many pellets land)? ANSWERED 2026-08-14 — owner
  // ruling (U40): a MISSED pellet does NOT generate. The live per-landed crediting is CONFIRMED; the
  // primary sources had never distinguished the two (the datamine column is per-trigger — its
  // per-pellet × shot_count split is table structure, not a miss test — and the "fill counts HITS,
  // not damage" lineage is gauge-vs-damage), which is why this arm was built to SIZE the difference:
  // it forces the FULL per-trigger value on every SG spray pull — gauge ONLY: damage keeps the landed
  // fraction, and `bandSg` is still drawn with the same rng sequence, so default/off runs stay
  // byte-identical. The sizing measured +27–48% carrier generation (team +7–17% on all five SG-seated
  // off-count comps); on the post-2026-08-16 basis (anis-star carve-out removal) the ARM tips
  // misc B3s 12→13 while the shipped base arm stays 12 — the refuted reading still buys no burst
  // boundary on the shipped engine, so the arm survives only as the refuted-reading A/B revert (the `ROTMODEL=floor`
  // precedent for owner-overturned mechanics). Do not re-open the question without new evidence.
  // Instrument: `scripts/battery/fb-count-matrix.ts --multihit-crediting`; DECISIONS 2026-08-14.
  const SG_GAUGE_TRIGGER = ENV.SGGAUGE === 'trigger';
  const coneSigmaFor = (weapon: string, hr: number): number | null => {
    const scale = ACCURACY_CIRCLE_SCALE[weapon];
    if (scale === undefined) {
      return null;
    } // MG/SR/RL: no accuracy-circle model
    return coneSigma(scale, hr, CONE_SIGMA_SHRINK[weapon] ?? 0.009);
  };
  const acrForHR = (
    weapon: string,
    band: 'near' | 'mid' | 'midfar' | 'far',
    hr: number
  ): number => {
    if (UNIGEO !== 'off' && (cfg.bossPelletProfile ?? 'small') === 'small') {
      // UNIGEO core paths: SG in both modes; AR/SMG only in 'all'. MG/SR/RL return null → fall
      // through to the live chain unchanged.
      if (weapon === 'SG') {
        return unigeoSgCorePerLanded(band, hr);
      }
      if (UNIGEO === 'all') {
        const p = unigeoSingleCoreProb(weapon, band, hr);
        if (p !== null) {
          return p;
        }
      }
    }
    if (CONE_DELTA) {
      const sig = coneSigmaFor(weapon, hr);
      if (sig !== null) {
        return Math.min(
          1,
          offsetCoreProb(BAND_CORE_PX[band] / 2, sig, coneDelta(weapon, hr))
        );
      }
      // MG/SR/RL fall through to the base table below
    } else if (PELLET_GAUSS) {
      const sig = pelletSigmaFor(weapon, hr);
      if (sig !== null) {
        return Math.min(1, pelletCoreFrac(BAND_CORE_PX[band], sig));
      } // unified geometric core
      // MG/SR/RL fall through to the base table below
    }
    const base = acrFor(weapon, band);
    if (!HRCORE || hr <= 0) {
      return base;
    } // OFF ⇒ acrFor unchanged (regression byte-stable)
    const mult = ENV.HRCORE_GEO
      ? hrCoreMultGeo(weapon, band, hr)
      : hrCoreMult(weapon, hr);
    return Math.min(1, base * mult);
  };
  // Pierce core+body double-hit: community evidence is for MULTI-PART bosses; on the
  // partless test boss the A/B against run A says NO doubling (alice/RH overheat with it
  // once the decoded cadences are in). Kept as a switch for part-ed boss support later.
  const PIERCE_CORE_DOUBLE = false;
  // charge weapons on the CAMERA-FOCUSED unit generate x(1 + 1.5xcharge) = x2.5 at
  // full charge (einkk positionBurstBonus, datamined) FOR THE 250-FAMILY (chargeMultiplier
  // 250 = the modal case). Both original solo gauge recordings fit this exactly (a solo
  // unit is always focused: maiden 364x2.5=910, takina 560x2.5=1400, both fullChargeBonus
  // 250); the TB2T2 3-unit rotation (40s real) requires trina (unfocused, cinderella held
  // camera) to generate FLAT 720 — the bonus is focus-gated, not weapon-class-wide.
  // PER-UNIT (2026-07-29): fullChargeBonus is NOT flat across the roster — it equals each
  // unit's chargeMultiplier, and the multiplier is fullChargeBonus/100. Fresh solo-footage
  // measurements this session (validated instrument: reproduces the ORIGINAL maiden anchor's
  // hand-pixel-read +9.1%/+3.45% sub-step pattern to <0.15% error) confirm two outliers:
  // alice observed ~3.68x vs predicted 3.5x (fullChargeBonus 350); scarlet-black-shadow
  // observed ~1.42x vs predicted 1.5x (fullChargeBonus 150) — both within ~5% of their
  // per-unit datamined value and clearly off the flat 2.5x (which would read 14.0%/shot for
  // alice, observed 20.6%; 6.25%/shot for SBS, observed 3.55%). DECISIONS 2026-07-29.
  // FOCUS_CHARGE_GEN IS GONE (owner ruling 2026-08-18, completing the 2026-08-12 ruling: "the
  // gauge bonus = charge bonus on all units; get rid of the 250 fallback"). There is no flat
  // focus constant anywhere in the engine now: the multiplier is ALWAYS the unit's own
  // full-charge bonus, and a unit with no bonus in either datamined column takes
  // UNFOCUSED_CHARGE_GEN. The last holdout was the vesti-tactical-upgrade
  // PENDING_TEAM_ISOLATION pin, retired in the same ruling — see gaugePerShot().
  // UNFOCUSED_CHARGE_GEN — MEASURED 1.0 (test battery 3 A1/A2 pair, 2026-07-13):
  // takina UNfocused in a 2-unit fight steps the gauge +5.6-6.5%/shot (her flat 560
  // target; even the additive full_charge_burst_energy hypothesis is excluded — that
  // would read +8.1%), while the paired control with her focused steps +14-15%
  // (560x2.5, same as her solo). The focus bonus is focus-ONLY. The old x2.2 ⚑ was
  // compensating for per-unit skill-generation quirks and the (then-wrong) anis-star
  // shot row, both now modeled from measurements.
  const UNFOCUSED_CHARGE_GEN = 1.0;
  const focusIdx =
    cfg.focusSlug !== undefined
      ? Math.max(
          0,
          chars.findIndex((c) => c.slug === cfg.focusSlug)
        )
      : Math.min(2, chars.length - 1);
  // per-trigger gen vs the stage target, in gauge-percent units (JSON is energy/100).
  // flatPerTrigger = per-unit kit generation per shot (helm's S2 +14.31: synergy
  // fixed_add + rl3 arithmetic, twice-confirmed) — flat, no boss doubling, no focus.
  // Weapon-class modal per-trigger gauge (energy units), the fallback when a unit
  // has NO datamined row in gauge-per-shot.json. Values = the class-modal-* rows /
  // the datamine modal per class (MG is universally 10, SR 560, SG 400). The prior
  // flat fallback (40, the AR modal) silently mis-valued any missing-row unit by
  // its class ratio — 4x over for MG (flora/rosanna), 10x under for SG (sugar).
  const GAUGE_MODAL_BY_WEAPON: Record<string, number> = {
    AR: 40,
    SMG: 20,
    SG: 400,
    SR: 560,
    RL: 280,
    MG: 10,
  };
  // ⚠ BEFORE YOU RAISE THE ALARM ABOUT A BIG PER-SHOT NUMBER × A BIG SHOT COUNT — read this. It has
  // been re-derived from scratch by at least three sessions, so the invariant AND its condition live
  // here, at the number, not only in `addGauge` where the gate actually sits:
  //   * Generation is LOCKED during the burst CHAIN (stages 1-3) and during FULL BURST (`addGauge`).
  //     The lock is on those two states — it is NOT a property of weapon swaps.
  //   * So a swap is gauge-locked only for the part of its duration that OVERLAPS them. A 10s swap
  //     cast at stage 2 is covered end-to-end when the chain COMPLETES (this is why jill's window was
  //     airtight — DECISIONS 2026-08-10, whose "locked for the entire swap window" wording describes
  //     HER timing and does not generalize). When the chain EXPIRES the lock lifts mid-swap.
  //   * Since 2026-08-13 the question is moot for real weapon changes: they generate NO gauge at all
  //     (owner ruling; see `shotGauge`). Same-weapon FLAVOR swaps still generate normally.
  //   * What DOES ripple into rotation timing from a swap is the RELOAD-CYCLE PHASE, which no lock
  //     gates: changing a swap's ammo economy moves the unit's first post-swap shot by a few frames,
  //     which shifts its gauge contribution once the lock lifts (jill 2026-08-10; velvet 2026-08-13,
  //     where 10 reloads → 0 moved her first post-swap shot 30f and Full Bursts 90-126f). That is
  //     real, faithful collateral — do not "fix" it by re-tuning gauge.
  const gaugePerShot = (u: UnitState) => {
    const entry = (
      gaugeTable as Record<
        string,
        {
          targetPerTrigger?: number;
          flatPerTrigger?: number;
          fullChargeBonus?: number;
          basePerTrigger?: number;
          baseGaugeProb?: number;
        }
      >
    )[u.char.slug];
    const per =
      (entry?.targetPerTrigger ?? GAUGE_MODAL_BY_WEAPON[u.char.weapon] ?? 40) /
      100;
    const flat = (entry?.flatPerTrigger ?? 0) / 100;
    const isCharge =
      (u.char.weapon === 'SR' || u.char.weapon === 'RL') && !u.swap;
    if (!isCharge) {
      return per + flat;
    }
    // THE FOCUS GAUGE BONUS IS THE UNIT'S FULL-CHARGE BONUS — one rule, every unit, NO ROSTER
    // DEFAULT (owner ruling 2026-08-12, re-affirmed 2026-08-18: "the gauge bonus = charge bonus
    // on all units; get rid of the 250 fallback unless there's a good code safety reason").
    // Sourced from characters.json `chargeMultiplier`, with data/gauge-per-shot.json's
    // `fullChargeBonus` (the datamined full_charge_burst_energy column) filling in where the
    // character row reports 0 — the same quantity from two datamines, e.g. `raven`
    // (chargeMultiplier 0, gauge row 250). Census of all 79 SR/RL units, 2026-08-18: 77 source
    // straight from `chargeMultiplier` and there are exactly two exceptions, `raven` and
    // `pascal`; scripts/tests/data/gauge-per-shot-source.test.ts holds the roster to it.
    //
    // WHY DROPPING THE OLD `?? 250` FALLBACK IS NOT A CODE-SAFETY LOSS: a unit with no charge
    // bonus in EITHER column does not full-charge, so it takes no focus bonus — it falls to
    // UNFOCUSED_CHARGE_GEN (x1.0, the measured unfocused value). `pascal` is that unit, and she
    // is a real case rather than a hypothetical: an RL with `chargeFrames: 0` who fires without
    // charging, to whom the class-modal default was handing a x2.5 focus bonus for a charge she
    // never performs. A CHARGE-CAPABLE unit missing both columns would be a data hole, not a
    // game fact — no unit is in that state today (verified across all 196 characters) and the
    // source test fails loudly if one ever appears, which is the guard the magic default only
    // pretended to be.
    //
    // The ONLY thing taking priority over the two datamines is `u.focusChargeMult`
    // (charFixes.focusChargeMult), the per-unit override channel, set only by `cinderella`
    // (RL/Electric, aka "cindy" — NOT `cinderella-crystal-wave`) at 2.0, which is her own
    // chargeMultiplier/100 anyway. Both flat-2.5 pins this code used to carry are GONE:
    //   * `u.magDumpRof` — unreachable; its sole carrier is that same `cinderella`, whose
    //     `focusChargeMult` short-circuits ahead of it (both in her charFixes).
    //   * PENDING_TEAM_ISOLATION (`vesti-tactical-upgrade`, RL/Fire — NOT the base `vesti`,
    //     RL/Water) — RETIRED by owner ruling 2026-08-18. It had held her at a flat 2.5 while
    //     her datamined 200 went un-isolated on footage, but once the roster default was gone
    //     that 2.5 became an ORPHAN: not measured, not datamined for her, and no longer a
    //     default — so the pin was substituting a value with NO provenance for one both
    //     datamines agree on (chargeMultiplier 200 and fullChargeBonus 200), and holding her
    //     to a footage standard the other 74 chargeMultiplier-sourced units never met. She now
    //     takes her datamined 200 → x2.0. Her override's ⚑3 recipe (a focused solo recording)
    //     still stands as the way to CONFIRM it, but it no longer gates the value.
    const charMult = u.char.chargeMultiplier;
    const fcb = entry?.fullChargeBonus;
    const chargeBonusPct = charMult > 0 ? charMult : (fcb ?? 0);
    const focusMult =
      u.focusChargeMult ??
      (chargeBonusPct > 0 ? chargeBonusPct / 100 : UNFOCUSED_CHARGE_GEN);
    // basePerTrigger credit (2026-08-18, anis-star measurement): the game credits an extra
    // basePerTrigger × focus × aura on a fraction of focused charge shots. baseGaugeProb
    // (0–1) models the per-shot average; omit = 0 (no extra credit). Only fires for the
    // focused unit (consistent with the focus multiplier applying to the base component).
    const baseProb = entry?.baseGaugeProb ?? 0;
    const baseExtra =
      baseProb > 0 && u.idx === focusIdx && entry?.basePerTrigger
        ? (baseProb * entry.basePerTrigger) / 100
        : 0;
    return (
      (per + baseExtra) *
        (u.idx === focusIdx ? focusMult : UNFOCUSED_CHARGE_GEN) +
      flat
    );
  };
  const addGauge = (u: UnitState, frame: number, energyPct: number) => {
    // Generation is LOCKED during Full Burst and during the chain itself (stages 1-3,
    // einkk; user-confirmed 2026-07-13, re-confirmed 2026-08-04). The lock lifts the
    // instant FB ends — there is NO lingering post-FB delay (owner ruling 2026-08-04,
    // overturning the earlier "~3s post-FB chain-open delay" read: the bar just refills
    // from zero, which takes a good team ~3-4s of normal generation).
    if (fbEndFrame > frame || stage !== 0) {
      return;
    }
    if (ENV.DBG_GAUGE && frame < 30 * FPS) {
      console.log(
        `[g] t=${(frame / FPS).toFixed(2)} ${u.char.slug} +${(energyPct * u.burstGenMult * (1 + stat(u, 'burstGenPct', frame) / 100)).toFixed(2)} gauge=${gauge.toFixed(1)}`
      );
    }
    // Uncapped per-unit generation counter (ranking boards): everything this unit feeds the
    // bar, BEFORE the 100 clamp eats the over-cap amount. Still post-early-return above, so
    // in-game gating (FB/chain lockout) applies.
    u.gaugeGenerated +=
      energyPct * u.burstGenMult * (1 + stat(u, 'burstGenPct', frame) / 100);
    gauge = Math.min(
      100,
      gauge +
        energyPct * u.burstGenMult * (1 + stat(u, 'burstGenPct', frame) / 100)
    );
  };
  const shotGauge = (u: UnitState, frame: number, hitFraction = 1) => {
    // A REAL weapon swap generates NO burst gauge (owner ruling 2026-08-13). Scoped to an actual
    // weapon CHANGE: a same-weapon flavor swap (`sameWeapon` — chisato/clay/jill/frima, where the
    // gun never changes and only its normals turn true) keeps feeding the bar as it always did.
    //
    // This is usually invisible, which is exactly why it went unnoticed: gauge is already locked
    // for the whole burst chain and Full Burst (see addGauge), and a 10s swap cast at stage 2 sits
    // almost entirely inside that window WHEN THE CHAIN COMPLETES. It only becomes reachable when
    // the chain EXPIRES mid-swap — and only becomes LARGE for a high-cadence swap. Before this
    // ruling, velvet's 60-rounds/sec MG was credited her SNIPER's per-shot energy (5.6, a charged
    // SR shot) on every 1-frame round, refilling the whole bar in 0.3s and pulling later Full
    // Bursts 90-126 frames earlier.
    if (u.swap && !u.swap.sameWeapon) {
      return;
    }
    const rounds = u.char.weapon === 'MG' ? u.char.hitsPerShot : 1;
    addGauge(u, frame, gaugePerShot(u) * rounds * hitFraction);
  };
  // Effective SG pellet count — the char-static base (`hitsPerShot`) plus any live `pelletCountFlat`
  // buff ("Number of pellets ▲ N"). SG-only & swap-off (a swap fires the swap weapon, not the SG
  // spread). Threaded through the SG landing/gauge path (firePull) so a "+N pellets" buff is a real,
  // queryable pellet-count change — each pellet carries 1/base of the shot — instead of a
  // normalAttackPct proxy. `stat()` sums pelletCountFlat buffs (0 for every non-carrier ⇒ eff = base
  // ⇒ byte-identical). May be fractional while a pelletCountFlat buff ramps (rampSec).
  // A swap that declares weapon:'SG' (k's burst shotgun) is a REAL shotgun for this path: it uses the
  // swap's own `pelletCount` as the base (falling back to the char's hitsPerShot). Any swap that is
  // absent or non-SG keeps the base char's hitsPerShot exactly as before — byte-identical.
  const sgPelletBase = (u: UnitState): number =>
    u.swap?.weapon === 'SG'
      ? (u.swap.pelletCount ?? u.char.hitsPerShot)
      : u.char.hitsPerShot;
  const isSgSpray = (u: UnitState): boolean =>
    (u.char.weapon === 'SG' && !u.swap) || u.swap?.weapon === 'SG';
  const effectivePellets = (u: UnitState, frame: number): number =>
    isSgSpray(u)
      ? sgPelletBase(u) + stat(u, 'pelletCountFlat', frame)
      : u.char.hitsPerShot;
  // One skill-damage impact (flatDamage proc, dot tick, rider) credits
  // `targetPerTrigger / hitsPerShot` (SG: /10), with NO focus/charge bonus and excluding
  // `flatPerTrigger`. Anchor: `maiden-ice-rose`'s rider sub-step (Maiden: Ice Rose, RL/Electric —
  // NOT the base `maiden`, SG/Electric) measured 3.45% against her modeled 3.64%
  // (targetPerTrigger 364), docs/probe-runs.md 2026-07-13 "tb2 3 maiden" hand read. The flat,
  // un-focus-multiplied SHAPE is confirmed (it is not her 910 weapon step, nor her base 182); the
  // -5.2% MAGNITUDE residual is OPEN — open-questions U28. Do not restate this as "measured
  // exactly 364" (this comment did until 2026-08-17); the table value and the measurement differ.
  // Her `hitsPerShot` is 1, so this anchor does NOT verify the divisor for `hitsPerShot > 1`
  // (also U28 — every unit where the divisor bites rides extrapolation).
  const skillGauge = (u: UnitState, frame: number) => {
    const entry = (gaugeTable as Record<string, { targetPerTrigger?: number }>)[
      u.char.slug
    ];
    const per =
      (entry?.targetPerTrigger ?? GAUGE_MODAL_BY_WEAPON[u.char.weapon] ?? 40) /
      100;
    addGauge(
      u,
      frame,
      per / (u.char.weapon === 'SG' ? 10 : u.char.hitsPerShot || 1)
    );
  };
  // Non-damage enemy-debuff APPLICATIONS (and re-applications/refreshes) generate the caster's
  // datamined per-trigger weapon value — owner rulings 2026-08-16: standalone enemy debuffs
  // generate (owner-confirmed, jackal S1); RE-applications of a periodic debuff generate too
  // (community-expert testimony relayed and ruled trusted by the owner — not a direct
  // observation); amount = the unit's weapon per-trigger burst gen from the datamine; and scope
  // is GENERATE-BY-DEFAULT for every non-damage enemy application except the explicitly-known
  // non-generators. Credited ONCE per application event, at the FULL per-trigger value (no
  // per-hit / SG-pellet division — an application is one discrete event, not a spray).
  // addGauge's own guard scopes this to the FB-end → chain-start generating window.
  // ⚑ Units with no data/gauge-per-shot.json row fall back to the class modal (same convention
  // as gaugePerShot/skillGauge) — for those the credit is an ESTIMATE, not the ruling's
  // datamined value. Currently-affected live-credit slugs: sakura-suzuhara, signal (no row,
  // but both match the SMG class-modal 20 = their datamined 20, so the fallback IS their
  // value); jackal too, but her trigger has no production firing path. The rosanna /
  // brid-silent-track rows are themselves class-modal-sourced. eunhwa/ludmilla were here
  // until 2026-08-16 (datamine re-pull: SR 580 ≠ modal 560, SMG 30 ≠ modal 20).
  const applicationGauge = (u: UnitState, frame: number) => {
    const entry = (gaugeTable as Record<string, { targetPerTrigger?: number }>)[
      u.char.slug
    ];
    const per =
      (entry?.targetPerTrigger ?? GAUGE_MODAL_BY_WEAPON[u.char.weapon] ?? 40) /
      100;
    addGauge(u, frame, per);
  };
  // Known non-generating debuff applications (nikke-synergy arena counterexamples recorded in
  // docs/data/burst-gauge.md §5 — generation is a PER-SKILL property, not universal). Neither
  // unit has a qualifying enemy-targeted discrete block in today's overrides (noah's taunt is
  // unmodeled, snow-white-heavy-arms' damage-taken ▲ is a permanent passive aura with no
  // application events), so this set is defensive documentation: it keeps a future re-model of
  // either kit from silently generating.
  const APPLICATION_NONGEN = new Set(['noah', 'snow-white-heavy-arms']);
  // Owner scope ruling 2026-08-16: GENERATE BY DEFAULT — every trigger shape credits except the
  // one explicitly-known non-generating delivery, the on-bullet rider (anti-double-count rule,
  // note.com/_trick_, Noise's charged-shot taunt: an effect the shot itself carries adds nothing
  // beyond the bullet's own gauge). That is the per-shot shapes: shotFired, fullCharge and
  // chargeCounter.
  // hitCount/lastBullet debuffs are bullet-COINCIDENT but are separate skill activations, not
  // per-shot riders — under the default-generate ruling they credit.
  const APPLICATION_NONGEN_TRIGGERS = new Set([
    'shotFired',
    'fullCharge',
    'chargeCounter',
  ]);
  // A qualifying application: enemy-targeted, PURE non-damage (buff/targetStatus only — a block
  // carrying flatDamage/dot already generates through its damage impacts via skillGauge), not a
  // per-shot rider, opening a DISCRETE window (some finite durationSec < 900 — no durationSec =
  // permanent aura like snow-white-heavy-arms'/takina's passives, and 999 is the
  // permanent-status sentinel, e.g. mast's Sea Breeze; neither is a re-applying event).
  const isGeneratingApplication = (u: UnitState, block: Block): boolean =>
    block.target.kind === 'enemy' &&
    !APPLICATION_NONGEN_TRIGGERS.has(block.trigger.kind) &&
    block.effects.length > 0 &&
    block.effects.every(
      (e) => e.kind === 'buff' || e.kind === 'targetStatus'
    ) &&
    block.effects.some(
      (e) =>
        'durationSec' in e &&
        typeof e.durationSec === 'number' &&
        e.durationSec > 0 &&
        e.durationSec < 900
    ) &&
    !APPLICATION_NONGEN.has(u.char.slug);

  const transitionFrames = rangeScript
    .slice(1)
    .map((r) => Math.round(r.fromSec * FPS));
  const bandAt = (frame: number): 'near' | 'mid' | 'midfar' | 'far' => {
    let band = rangeScript[0].band;
    for (const r of rangeScript) {
      if (frame >= r.fromSec * FPS) {
        band = r.band;
      }
    }
    return band;
  };
  const bossUnhittable = (frame: number) =>
    transitionFrames.some((t) => frame >= t && frame < t + UNHITTABLE_FRAMES);

  let gauge = 0;
  // 0 = filling (gauge builds); 1..3 = burst chain stages. Opening the chain
  // CONSUMES the gauge (einkk zeroes the meter when stage 1 opens); hits during the
  // chain and during full burst generate nothing (einkk: gen only at stage 0). B1/B2
  // casts open the next stage with a 10s window (datamined burst_duration 1000 =
  // 10.00s); if the window expires without a cast the chain COLLAPSES back to
  // filling and a full refill is needed — this is what stretches rotations when no
  // Burst 3 is off cooldown (TB2T2 measured 40s: fill ~8s -> chain -> stage-3 window
  // expires (cindy still on CD) -> refill -> second chain completes at her CD).
  let stage: 0 | 1 | 2 | 3 = 0;
  let stageGapFrames = 0;
  // full bursts the focus (tested) unit has cast — drives the syncWithFocus skip cadence
  // (a gated unit sits out the full burst after every 3rd of the focus unit's bursts).
  let focusBurstCount = 0;
  // stage-3 caster of the most recent full burst — drives the everyOther gate
  let lastStage3Caster = -1;
  let chainBlockedUntil = 0; // post-full-burst chain-open block (opt-in floor arm only — see below)
  const POST_FB_CHAIN_DELAY_FRAMES = ENV.POSTFB ? Number(ENV.POSTFB) : 150; // opt-in A/B arm ONLY (ROTMODEL=floor). OVERTURNED as a game mechanic 2026-08-04 (owner): there is no post-FB chain-open lock — the old "measured 3s (FB-end→B1)" was natural refill-from-zero (~3-4s for a good team), and the bar-anatomy reads that motivated it were video-relative: the recording starts during the pre-fight intro, before the 3:00 clock (so its "first FB at 14.1s" is NOT 14.1s of fight time). Kept behind ROTMODEL=floor for A/B.
  // CHAIN TIMEOUT — how long a chain that has opened but cannot finish survives before it collapses
  // and the gauge must refill from zero. Owner-ruled 10s (2026-08-13). The gauge stays LOCKED
  // (`stage !== 0`) for the whole time a chain hangs, so this governs what a failed chain costs the
  // team in generation.
  //
  // It used to be `STAGE_WINDOW_FRAMES` = 120f, a value that belonged to a DIFFERENT question — the
  // auto's filler-wait horizon, calibrated 2026-07-21 — which expiry silently inherited. So a
  // stalled chain died at 2s instead of 10s and the bar began refilling 8s early. Splitting the two
  // is what surfaced that the horizon itself is unreachable under the ready-now cast rule; see
  // `windowFits` below for why it was deleted rather than kept beside this.
  let stageExpireFrame = Infinity; // chain-collapse deadline (stage 1 never expires)
  const CHAIN_TIMEOUT_FRAMES = ENV.CHAIN_TIMEOUT
    ? Number(ENV.CHAIN_TIMEOUT)
    : 600;
  let fbEndFrame = -1;
  // PREFB (default ON, 22f — `PREFB=off` reverts): when the B3 cast defers the FB start by
  // FB_PRE_DELAY_FRAMES, the fbEndFrame set + fullBurstEnter + stored-hit release are scheduled here
  // and fired that many frames later (during the gap fbEndFrame stays old, so "in FB" is correctly
  // false).
  let pendingFbStartFrame = -1;
  let pendingFbStartExtendSec = 0;
  // Kit-NAMED status windows on the boss (status name → expiry frame): opened by a 'targetStatus'
  // effect and read by the requiresTargetStatus block gate. One global boss, but keyed by NAME, so
  // two characters' unrelated statuses never satisfy each other's gate. This REPLACED a single
  // hardcoded `wipeOutUntilFrame` boolean window (deleted 2026-07-23) that could hold exactly one
  // status for the whole roster. Declared in runSim scope, so it resets per run like every other
  // window here — do NOT hoist to module scope, that would leak windows across SEEDS=N Monte-Carlo
  // runs and repeated web-side sims. Entries are never pruned; expiry is checked at READ, same as
  // fbEndFrame / shieldedUntilFrame. Users: d-killer-wife ("Wipe Out", 10 s).
  const targetStatuses = new Map<string, number>();
  let pendingFbExtendSec = 0;
  let rotationCasters: number[] = [];
  let fullBursts = 0;
  let fbFrames = 0;
  let stallFrames = 0;
  let gaugeBuildFrames = 0;

  const sum = (list: BuffInstance[], stat: string, frame: number) =>
    list.reduce((s, b) => {
      if (
        b.stat !== stat ||
        (b.expiresFrame !== null && b.expiresFrame <= frame) ||
        (b.shotsLeft !== undefined && b.shotsLeft <= 0) ||
        (b.whileSwappedIdx !== undefined &&
          units[b.whileSwappedIdx].swap == null)
      ) {
        return s;
      }
      // live resource-scaled buff (soda's Golden-Chip crit): value = caster.resources[name]×mult,
      // re-read each frame from the caster's pool (ignores the static `value`).
      let contrib: number;
      if (b.perResource && b.casterIdx !== undefined) {
        const rv = units[b.casterIdx].resources.get(b.perResource.name) ?? 0;
        contrib = rv * b.perResource.mult * b.stacks;
      } else {
        contrib = b.value * b.stacks;
      }
      // stack-ramp (theme 3): scale 0 → full linearly over rampFrames from first application,
      // then hold at cap. Absent (undefined/0) → instant-to-max, identical to the prior sum.
      if (b.rampFrames && b.startFrame !== undefined) {
        contrib *= Math.min(
          1,
          Math.max(0, (frame - b.startFrame) / b.rampFrames)
        );
      }
      return s + contrib;
    }, 0);

  const stat = (u: UnitState, key: StatKey, frame: number) => {
    const base = sum(u.buffs, key, frame);
    if (u.statConversions.length === 0) {
      return base; // every unit but the carrier — no cost on the hot path
    }
    // DERIVED contribution: "▲ R% of the excess value" (red-hood's charge-speed overflow). Read
    // from the raw buff sum rather than through stat(), so a conversion can never feed itself or
    // another conversion — with one carrier there is no chained case to model, and a cycle here
    // would be an infinite loop rather than a wrong number.
    let derived = 0;
    for (const c of u.statConversions) {
      if (c.to === key) {
        derived +=
          (c.rate / 100) * Math.max(0, sum(u.buffs, c.from, frame) - c.over);
      }
    }
    return base + derived;
  };

  // STAT CLAMP: "X is fixed at V" kit lines. If any active buff carries a clamp stat, the MOST
  // RECENT active clamp wins and overrides the additive sum for that stat. Clamps do NOT stack.
  const clamp = (
    list: BuffInstance[],
    key: StatKey,
    frame: number
  ): number | undefined => {
    for (let i = list.length - 1; i >= 0; i--) {
      const b = list[i];
      if (
        b.stat !== key ||
        (b.expiresFrame !== null && b.expiresFrame <= frame) ||
        (b.shotsLeft !== undefined && b.shotsLeft <= 0) ||
        (b.whileSwappedIdx !== undefined &&
          units[b.whileSwappedIdx].swap == null)
      ) {
        continue;
      }
      if (b.perResource && b.casterIdx !== undefined) {
        return (
          (units[b.casterIdx].resources.get(b.perResource.name) ?? 0) *
          b.perResource.mult *
          b.stacks
        );
      }
      return b.value * b.stacks;
    }
    return undefined;
  };
  const clampStat = (u: UnitState, key: StatKey, frame: number) =>
    clamp(u.buffs, key, frame);

  const advantaged = (u: UnitState) =>
    cfg.bossElement !== null &&
    (BEATS[u.char.element] === cfg.bossElement ||
      u.advantageVs.has(cfg.bossElement));

  // Live Max HP = static base + OWN-kit maxHpFlat buffs only (casterIdx === u.idx);
  // ally-granted maxHpFlat (casterIdx !== u.idx) is EXCLUDED.
  // VIDEO-MEASURED (cindy e3, 2026-07-13): "ATK = % of final Max HP" conversions count
  // the unit's OWN Max HP (incl. own-kit stacks) but NOT ally-granted Max HP buffs —
  // FB proc popups match own-HP math within 2% early AND late, and would be ~28% higher
  // if rouge's grants fed the conversion. This is THE single reader for every Max-HP-scaled
  // term (effectiveAtk's atkOfMaxHpPct conversion, stackedNuke's hpPct term) — casterMaxHpPct/
  // targetMaxHpPct grants arrive as flat Max HP buffs (converted at apply time). Honors
  // rampFrames (cinderella's Beautiful +1.6%×12 ramping over ~36s reproduces the measured
  // early/late FB-proc growth 633.7k→667.0k).
  function liveMaxHp(u: UnitState, frame: number): number {
    let ownMaxHpFlat = 0;
    for (const b of u.buffs) {
      if (b.stat !== 'maxHpFlat' || b.casterIdx !== u.idx) {
        continue;
      }
      if (b.expiresFrame !== null && b.expiresFrame <= frame) {
        continue;
      }
      let c = b.value * b.stacks;
      if (b.rampFrames && b.startFrame !== undefined) {
        c *= Math.min(1, Math.max(0, (frame - b.startFrame) / b.rampFrames));
      }
      ownMaxHpFlat += c;
    }
    return u.maxHp + ownMaxHpFlat;
  }

  function effectiveAtk(u: UnitState, frame: number): number {
    return (
      u.staticAtk * (1 + stat(u, 'atkPct', frame) / 100) +
      stat(u, 'casterAtkPct', frame) +
      (stat(u, 'atkOfMaxHpPct', frame) / 100) * liveMaxHp(u, frame)
    );
  }

  // The boss's live DEF at `frame`: cfg.bossDef scaled by any enemy-targeted defPct debuffs
  // (the DEF ▼ channel, 2026-08-10 — owner-ruled). The zero short-circuit covers any bossDef=0
  // run (e.g. the validate-overrides smoke). NOTE the GRADED surfaces do NOT run 0: scope-lock.ts
  // pins bossDef 140 (measured, owner 2026-07-15, "always on") for regression/control/experiment
  // — there the channel is LIVE but ~0.02%-scale per carrier (a % of 140 against six-figure ATK;
  // scripts/battery/boss-def.ts: ≤0.12% board-wide even zeroing DEF entirely) and no defPct
  // carrier sits in a pinned comp today. The channel's real weight is the web app's Solo/Union
  // Raid DEF defaults (30,930 / 12,200), where the pre-channel drop cost carriers several
  // percent. Floor 0: DEF cannot shave below zero.
  function bossDefNow(frame: number): number {
    if (cfg.bossDef === 0) {
      return 0;
    }
    const shavePct = sum(enemyBuffs, 'defPct', frame);
    return shavePct === 0
      ? cfg.bossDef
      : Math.max(0, cfg.bossDef * (1 + shavePct / 100));
  }

  function dealDamage(
    u: UnitState,
    atkPct: number,
    frame: number,
    opts: {
      crit: boolean;
      core: boolean;
      charge: boolean;
      category: 'normal' | 'skill' | 'burst';
      distributed?: boolean;
      sustained?: boolean;
      sequential?: boolean;
      trueFlavor?: boolean;
      noRange?: boolean;
      noFb?: boolean;
      projFlavor?: 'attachment' | 'explosion';
      coreOverride?: number; // per-shot core rate override (pellet-consolidation single bullet) — bypasses acrFor
      extraDmgUpPct?: number; // per-shot Damage-Up addition (consolidation's window-only Attack Damage ▲%)
      pierceActive?: boolean; // per-shot Pierce-tag (consolidation bullet) → pierceDamagePct goes live (dmg only, no double-hit)
      // Owning kit line, for the cfg.onEvent 'damage' log ONLY — never read by any engine path.
      // Omitted where the engine has no single source (the summed extraHitDamagePct rider).
      srcSlot?: SkillSlot | 'normal';
      chargeMultPct?: number; // full-charge multiplier override when there is no swap to source it (delayed charge hit — snow-white's cannon); only read when charge:true
      // Burst-Skill-Damage amp scope tag (jackal/trina family): set from the effect's authored
      // `burstDesc`; the instance reads the matching burstSkill*DamagePct amp in Damage Up.
      burstDesc?: 'singleEnemy' | 'allEnemies';
    }
    // RETURNS the instance's final damage. Every existing caller ignores it; it exists so the
    // weapon-fire path can hand the parent hit's FINAL number to a `hitRepeat` rider ("X% of the
    // damage dealt by self"), which is a fraction of an already-composed number rather than a
    // fresh composition of its own.
  ): number {
    const fb = fbEndFrame > frame;
    // During a weapon swap that overrides the weapon class, range/core banding follows the SWAP
    // weapon (nayuta: SMG base → SR "Memory Incineration" mode gains SR range eligibility + HI core).
    const effWeapon = u.swap?.weapon ?? u.char.weapon;
    // +30% effective-range bonus: band-gated per weapon class (test-boss movement script);
    // riders (noRange) and RLs never receive it.
    const inRange =
      cfg.rangeBonus &&
      !opts.noRange &&
      effWeapon !== 'RL' &&
      (effWeapon === 'MG' && MG_RANGE_MODE !== undefined
        ? MG_RANGE_MODE === 'always'
        : RANGE_ELIGIBLE[bandAt(frame)].has(effWeapon));
    let major = 1 + (fb && !opts.noFb ? 0.5 : 0) + (inRange ? 0.3 : 0);
    // Resolved roll rates, recorded for the cfg.onEvent 'damage' log only (0 = not eligible).
    // Nothing branches on them — they are the same values `major` already consumed below.
    let critRateUsed = 0;
    let coreRateUsed = 0;
    if (opts.crit) {
      // 'critRateNormalPct' is Critical Rate scoped to NORMAL ATTACKS ONLY ("Critical Rate of
      // normal attacks ▲x%" — helm S1). It joins the roll only on normal-attack hits; skill procs
      // and burst damage see the unscoped critRatePct alone. Inert (sums to 0) for every unit
      // without the kit line, so non-carriers are byte-identical.
      const critRate = Math.min(
        1,
        Math.max(
          0,
          (u.critRate +
            stat(u, 'critRatePct', frame) +
            (opts.category === 'normal'
              ? stat(u, 'critRateNormalPct', frame)
              : 0)) /
            100
        )
      );
      critRateUsed = critRate;
      const critBonus =
        (u.critDamage - 100) / 100 + stat(u, 'critDamagePct', frame) / 100;
      // seeded: Bernoulli roll, full bonus or nothing (mean is identical; the roll
      // reproduces real-run variance and any future on-crit trigger coupling)
      major += rng ? (rng() < critRate ? critBonus : 0) : critRate * critBonus;
    }
    if (opts.core && cfg.coreHitRate > 0) {
      // AUTO_CORE_RATE ⚑ (2026-07-13): auto-aim never converges on the core — measured
      // reticle floor ~12.5px vs ~1px manual (JP frame analysis), ~18-20% effective
      // accuracy loss on auto. Even at "100% core exposure" a fraction of auto shots
      // land off-core. Calibrated against the validated-fight anchors.
      const coreBonus =
        (u.char.coreAttackMultiplier - 100) / 100 +
        (stat(u, 'coreDamagePct', frame) + (u.doll.coreDamagePct ?? 0)) / 100;
      // ⚑ HRCORE: live Hit Rate shrinks the reticle → higher core fraction (derived; LIVE by default, HRCORE=0 off).
      // stat() already sums the unit's live hitRatePct buffs; additive-in-pp composition is UNVALIDATED (R8).
      const hr =
        HRCORE || PELLET_GAUSS || CONE_DELTA || UNIGEO !== 'off'
          ? stat(u, 'hitRatePct', frame)
          : 0;
      const acr = opts.coreOverride ?? acrForHR(effWeapon, bandAt(frame), hr);
      coreRateUsed = cfg.coreHitRate * acr;
      major += rng
        ? rng() < cfg.coreHitRate * acr
          ? coreBonus
          : 0
        : cfg.coreHitRate * acr * coreBonus;
    }
    // elemAdvantageDamagePct lives in the ELEMENT bucket (MEASURED 2026-07-14, battery 5:
    // privaty popup ratio 2.8244 vs Element-model 2.821 / DamageUp-model 1.995, three band
    // pairs + proc + nuke classes; matches the einkk reference). ENV.ELEMADV='damageup'
    // restores the legacy additive placement for A/B comparison only.
    const elemAdvInElement = ENV.ELEMADV !== 'damageup';
    const elem = advantaged(u)
      ? 1.1 +
        (stat(u, 'elementDamagePct', frame) +
          (elemAdvInElement ? stat(u, 'elemAdvantageDamagePct', frame) : 0)) /
          100
      : 1;
    const chargeMult =
      opts.chargeMultPct ?? u.swap?.chargeMultPct ?? u.char.chargeMultiplier;
    // Collection items and Helm-style burst buffs scale by BASE charge damage
    // (chargeMult × pct); ordinary charge-damage buffs add flat percentage points.
    const baseCharge = chargeMult / 100;
    const charge =
      opts.charge && chargeMult > 0
        ? baseCharge +
          (baseCharge *
            ((u.doll.chargeDamagePct ?? 0) +
              stat(u, 'chargeDamageMultPct', frame))) /
            100 +
          stat(u, 'chargeDamagePct', frame) / 100
        : 1;
    // Projectile Attachment/Explosion Damage — flavor-scoped (an attachment hit reads ONLY
    // projectileAttachmentPct, an explosion hit ONLY projectileExplosionPct; unflavored hits
    // never benefit) and composed ADDITIVELY into the Damage Up bucket with attack damage.
    // Owner popup ruling 2026-08-04: a non-crit CORE attach during RRH's B3 window hit
    // 5,057,974 in the control+carry recording — the additive composition matches to −0.24%;
    // the prior own-multiplicative bucket over-credited it ~×1.6 (her hot read). `projFactor`
    // is still REPORTED on the event as the flavor marker but is NOT a factor in the product.
    const projExplosion =
      opts.projFlavor === 'explosion'
        ? stat(u, 'projectileExplosionPct', frame)
        : 0;
    const projAttachment =
      opts.projFlavor === 'attachment'
        ? stat(u, 'projectileAttachmentPct', frame)
        : 0;
    const projFactor = 1 + (projExplosion + projAttachment) / 100; // event marker only
    // Q10: Pierce Damage ▲ empowers Pierce-tagged units' attacks — a Damage Up
    // bucket addition, only while the unit's attacks are Pierce-tagged: static kit
    // pierce (hasPierce), a live timed "Gain Pierce for N sec" window
    // (pierceUntilFrame), an unspent ROUND budget from "Gain Pierce for N round(s)"
    // (pierceShotsLeft — spent by firing, so it survives reloads and lulls), or the
    // per-shot consolidation-bullet tag (opts.pierceActive).
    const pierceTagged =
      u.hasPierce ||
      u.pierceUntilFrame > frame ||
      u.pierceShotsLeft > 0 ||
      opts.pierceActive;
    const pierce = pierceTagged ? stat(u, 'pierceDamagePct', frame) : 0;
    // Q9 A/B: Prydwen says projExpl also hits regular RL normal attacks
    // "as ATK DMG on the base multiplier". Off by default (our validated rule is
    // flavored-hits-only); on → RL normals get projExpl in the Damage Up bucket.
    const rlNormalProjExpl =
      (cfg.projExplOnRlNormals ?? true) &&
      u.char.weapon === 'RL' &&
      opts.category === 'normal'
        ? stat(u, 'projectileExplosionPct', frame)
        : 0;
    const dmgUp =
      1 +
      (stat(u, 'attackDamagePct', frame) +
        (opts.sustained ? stat(u, 'sustainedDamagePct', frame) : 0) +
        (opts.sequential ? stat(u, 'sequentialDamagePct', frame) : 0) +
        (opts.trueFlavor ? stat(u, 'trueDamagePct', frame) : 0) +
        // Burst-Skill-Damage amps (jackal/trina): additive Damage-Up terms scoped by the
        // amplified instance's own kit-description clause ("Affects 1 enemy unit(s)" vs
        // "Affects all enemies"), carried as the effect's burstDesc tag. Untagged instances
        // read neither. ⚑ additive placement per the "○○ Damage ▲" family rule (SSOT §2).
        (opts.burstDesc === 'singleEnemy'
          ? stat(u, 'burstSkillSingleDamagePct', frame)
          : 0) +
        (opts.burstDesc === 'allEnemies'
          ? stat(u, 'burstSkillAoeDamagePct', frame)
          : 0) +
        (advantaged(u) && !elemAdvInElement
          ? stat(u, 'elemAdvantageDamagePct', frame)
          : 0) +
        pierce +
        (opts.extraDmgUpPct ?? 0) +
        rlNormalProjExpl +
        projExplosion +
        projAttachment) /
        100;
    // Sequential-attack TRUE multiplier — its OWN multiplicative bucket (like charge),
    // NOT additive into Damage Up. Kit wording "Damage multiplier of sequential attacks is scaled
    // by x%" (eve's Exospine Mk2 ×2) is a genuine multiplier on the sequential-flavored instance, so
    // it must not dilute against other Damage-Up buffs (which the additive `sequentialDamagePct` does
    // — that stat is a DIFFERENT mechanic: swha's "Sequential Attack Damage ▲158.4%", kept diluting).
    // Applies only to sequential-flavored hits; defaults to 1 for everyone with no such buff.
    const seqMult = opts.sequential
      ? 1 + stat(u, 'sequentialMultPct', frame) / 100
      : 1;
    // Distributed Damage debuffs share the taken bucket, but only affect
    // distributed sources and only while a Damage Taken ▲ is active on the boss
    const dmgTakenSum = sum(enemyBuffs, 'damageTakenPct', frame);
    const distDebuff =
      opts.distributed && dmgTakenSum > 0
        ? sum(enemyBuffs, 'distributedDamagePct', frame)
        : 0;
    const taken = 1 + (dmgTakenSum + distDebuff) / 100;
    const distributed = opts.distributed
      ? 1 + stat(u, 'distributedDamagePct', frame) / 100
      : 1;

    const baseAtk = Math.max(0, effectiveAtk(u, frame) - bossDefNow(frame));
    const dmg =
      baseAtk *
      (atkPct / 100) *
      major *
      elem *
      charge *
      dmgUp *
      seqMult *
      taken *
      distributed;
    // DBG_UNIT=<slug> [DBG_N=<count>]: log per-instance bucket decomposition (video
    // popup reconciliation — popups show single non-crit/crit instances, so compare
    // against major recomputed without the crit expectation)
    if (ENV.DBG_UNIT === u.char.slug && (u as any).__dbgN !== -1) {
      (u as any).__dbgN = ((u as any).__dbgN ?? 0) + 1;
      const lim = Number(ENV.DBG_N ?? 30);
      if ((u as any).__dbgN <= lim) {
        console.log(
          `[dbg ${u.char.slug}] t=${(frame / FPS).toFixed(2)} ${opts.category} atkPct=${atkPct.toFixed(1)} ` +
            `baseAtk=${baseAtk.toFixed(0)} major=${major.toFixed(3)} elem=${elem.toFixed(3)} charge=${charge.toFixed(3)} ` +
            `dmgUp=${dmgUp.toFixed(4)} seqMult=${seqMult.toFixed(3)} taken=${taken.toFixed(3)} dmg=${dmg.toFixed(0)}`
        );
        // DBG_BUFFS=1: dump the unit's live buff entries with each logged instance
        if (ENV.DBG_BUFFS) {
          for (const b of u.buffs) {
            if (b.expiresFrame === null || b.expiresFrame > frame) {
              console.log(
                `    [buff] ${b.key} stat=${b.stat} val=${b.value} stacks=${b.stacks} ` +
                  `ends=${b.expiresFrame === null ? 'inf' : (b.expiresFrame / FPS).toFixed(2)}`
              );
            }
          }
        }
      } else {
        (u as any).__dbgN = -1;
      }
    }
    u.damage[opts.category] += dmg;
    if (onEvent) {
      // The single choke point every damage source passes through (normal shots, skill/burst
      // riders, DoT ticks, flighted hits) — so one event covers them all, and per-bucket totals
      // are a fold over it.
      onEvent({
        kind: 'damage',
        frame,
        sec: frame / FPS,
        unitIdx: u.idx,
        slug: u.char.slug,
        bucket: opts.category,
        srcSlot: opts.srcSlot ?? null,
        amount: dmg,
        atkPct,
        baseAtk,
        critEligible: opts.crit,
        coreEligible: opts.core && cfg.coreHitRate > 0,
        critRate: critRateUsed,
        coreRate: coreRateUsed,
        inFullBurst: fb,
        fbMajorApplied: fb && !opts.noFb,
        rangeApplied: inRange,
        mult: {
          major,
          elem,
          charge,
          dmgUp,
          seqMult,
          projFactor,
          taken,
          distributed,
        },
      });
    }
    return dmg;
  }

  /**
   * A "%-of-hit repeat" instance (`hitRepeat`): an ADDITIONAL function-damage hit worth a
   * fraction of a parent instance's ALREADY-COMPUTED final damage — SSOT
   * docs/data/nikke-damage-formula.md §3, "%-of-hit repeats ('deals X% of the damage dealt')
   * inherit everything from the parent hit implicitly".
   *
   * It deliberately does NOT go through dealDamage: the parent's number already contains every
   * bucket (crit expectation, core, range, Full Burst, element, charge, Damage Up, Damage
   * Taken), so composing a fresh multiplier stack on top would double-count each of them. The
   * inheritance is implicit, by construction — and the two multipliers function damage may
   * never take (core, the +30% range bonus) are excluded for free, because nothing is applied.
   */
  function dealRepeatDamage(
    u: UnitState,
    amount: number,
    frame: number,
    category: 'skill' | 'burst',
    srcSlot: SkillSlot
  ) {
    u.damage[category] += amount;
    if (onEvent) {
      const baseAtk = Math.max(0, effectiveAtk(u, frame) - bossDefNow(frame));
      onEvent({
        kind: 'damage',
        frame,
        sec: frame / FPS,
        unitIdx: u.idx,
        slug: u.char.slug,
        bucket: category,
        srcSlot,
        amount,
        // The SimEvent contract is `amount = baseAtk x atkPct/100 x the product of mult`. A
        // repeat carries no multipliers of its own, so every bucket reads 1 and atkPct is
        // reported as the %-of-final-ATK this instance is EQUIVALENT to — DERIVED from the
        // amount, not an authored coefficient (the authored number is a % of the parent HIT).
        atkPct: baseAtk > 0 ? (100 * amount) / baseAtk : 0,
        baseAtk,
        critEligible: false,
        coreEligible: false,
        critRate: 0,
        coreRate: 0,
        inFullBurst: fbEndFrame > frame,
        // The parent already took (or did not take) the +50%; this instance never takes it in
        // its own right. Same for the range bonus.
        fbMajorApplied: false,
        rangeApplied: false,
        mult: {
          major: 1,
          elem: 1,
          charge: 1,
          dmgUp: 1,
          seqMult: 1,
          projFactor: 1,
          taken: 1,
          distributed: 1,
        },
      });
    }
  }

  function resolveTargets(
    t: TargetDef,
    ownerIdx: number,
    frame: number
  ): UnitState[] {
    // A3 (2026-07-20): "highest/lowest FINAL ATK" selectors rank by LIVE effectiveAtk; plain
    // "highest ATK" (byFinalAtk absent) keeps base staticAtk. Ranking is evaluated ONCE here, at the
    // apply frame, and returns BEFORE the buff is placed — so the buff being granted never feeds its
    // own ranking input. Deterministic tie-break by slot index (live ATK values can tie).
    const atkRank = (u: UnitState, byFinalAtk?: boolean) =>
      byFinalAtk ? effectiveAtk(u, frame) : u.staticAtk;
    switch (t.kind) {
      case 'self':
        return [units[ownerIdx]];
      case 'allies':
        return t.excludeSelf ? units.filter((u) => u.idx !== ownerIdx) : units;
      case 'burstCasters': {
        const casters = rotationCasters.map((i) => units[i]);
        // optional stage filter (Ada S1: "all BURST 3 allies who previously used their
        // Burst Skill" — B1/B2 casters excluded)
        const byElement = t.element
          ? casters.filter((u) => u.char.element === t.element)
          : casters;
        if (t.stage === undefined) {
          return byElement;
        }
        // Stage targeting for burst-caster buffs. forceStage (new, rank-builder
        // only) is honored at any stage. Λ units are otherwise only targeted by
        // their native burst class; the legacy exception is a Λ unit pinned to
        // stage 3 via lambdaStage, which existing kits target as B3.
        const countsAsStage = (u: UnitState, stage: number) => {
          if (u.forceStage !== null) {
            return u.forceStage === stage;
          }
          if (u.char.burst === 'Λ') {
            return u.lambdaStage === 3 && stage === 3;
          }
          return u.char.burst === romanStage[stage];
        };
        return byElement.filter((u) => countsAsStage(u, t.stage as number));
      }
      case 'nonBurstCasters':
        return units.filter((u) => !rotationCasters.includes(u.idx));
      case 'alliesTopAtk':
        // excludeSelf filters the candidate pool BEFORE the top-N slice ("N highest-ATK
        // ally except the skill user"); a 5-unit team always leaves ≥4 others ≥ count.
        return [...units]
          .filter((u) => !t.excludeSelf || u.idx !== ownerIdx)
          .sort(
            (a, b) =>
              atkRank(b, t.byFinalAtk) - atkRank(a, t.byFinalAtk) ||
              a.idx - b.idx
          )
          .slice(0, t.count);
      case 'alliesLowestAtk':
        return units
          .filter(
            (u) => !t.burst || u.char.burst === t.burst || u.char.burst === 'Λ'
          )
          .filter((u) => !t.excludeSelf || u.idx !== ownerIdx)
          .sort(
            (a, b) =>
              atkRank(a, t.byFinalAtk) - atkRank(b, t.byFinalAtk) ||
              a.idx - b.idx
          )
          .slice(0, t.count);
      case 'alliesOfElement':
        return units.filter(
          (u) =>
            u.char.element === t.element &&
            (!t.excludeSelf || u.idx !== ownerIdx)
        );
      case 'alliesOfClass':
        return units.filter(
          (u) =>
            u.char.class === t.cls && (!t.excludeSelf || u.idx !== ownerIdx)
        );
      case 'alliesOfWeapon': // weapon-typed, class-blind ("all shotgun-wielding allies")
        return units.filter(
          (u) =>
            u.char.weapon === t.weapon && (!t.excludeSelf || u.idx !== ownerIdx)
        );
      case 'alliesOfElementWeapon':
        return units
          .filter(
            (u) => u.char.element === t.element && u.char.weapon === t.weapon
          )
          .slice(0, t.count ?? 1); // units[] is slot order: leftmost first
      case 'selfAndAdjacent':
        return units.filter((u) => Math.abs(u.idx - ownerIdx) <= t.sides);
      case 'adjacentAlly': {
        // the single neighbouring slot on that side; none at the team's edge
        const want = ownerIdx + (t.side === 'right' ? 1 : -1);
        return units.filter((u) => u.idx === want);
      }
      case 'alliesInStatus':
        // allies holding an OPEN self-status window whose name starts with the prefix (same
        // open test as the requiresSelfStatus gate: expiry > frame); + the owner if includeSelf
        return units.filter(
          (u) =>
            (t.includeSelf === true && u.idx === ownerIdx) ||
            [...u.selfStatuses].some(
              ([name, until]) =>
                name.startsWith(t.statusPrefix) && until > frame
            )
        );
      case 'alliesLowestHp':
        // No HP pool in v1 (immortal boss, nobody takes damage) → "lowest remaining HP" is
        // indeterminate; resolved deterministically to the leftmost `count` allies as a documented
        // stand-in. The Max-HP grants these lines carry are offensively inert (ally-granted Max HP
        // does not feed a teammate's atkOfMaxHpPct conversion — e3 rule), so the choice moves no damage.
        return units
          .filter((u) => !t.excludeSelf || u.idx !== ownerIdx)
          .slice(0, t.count); // units[] is slot order: leftmost first
      case 'enemy':
        return [];
    }
  }

  function applyBuff(
    list: BuffInstance[],
    key: string,
    stat: BuffInstance['stat'],
    value: number,
    durationSec: number | undefined,
    maxStacks: number,
    frame: number,
    whileSwappedIdx?: number,
    rampFrames?: number,
    casterIdx?: number,
    perResource?: { name: string; mult: number },
    removeOnReload?: boolean,
    durationShots?: number,
    noRetriggerWhileActive?: boolean
  ) {
    const expiresFrame =
      durationSec != null ? frame + Math.round(durationSec * FPS) : null;
    const existing = list.find((b) => b.key === key);
    const refresh = existing !== undefined;
    if (existing) {
      // "fully lapsed" = time ran out OR the round budget did — both restart the ramp clock
      if (
        (existing.expiresFrame !== null && existing.expiresFrame <= frame) ||
        (existing.shotsLeft !== undefined && existing.shotsLeft <= 0)
      ) {
        existing.stacks = 0;
        // a buff that FULLY lapsed and re-triggers restarts its ramp clock (per-window stack
        // ramps: arcana-fortune-mate's Making Memories rebuild 2/4/6 hits fresh each FB window).
        existing.startFrame = frame;
      } else if (existing.shotsLeft !== undefined) {
        // ROUND-SCOPED refresh: a re-application while the round budget is still live resets the
        // round clock from THIS frame. This is required so the same-frame decrement skip below
        // treats the re-application shot as predating the refreshed budget — otherwise the old
        // startFrame causes the buff to be consumed on the very shot that just refreshed it,
        // making "for 1 round(s)" on a per-pull trigger apply every other shot instead of every
        // subsequent shot (emilia/phantom/zwei). Ramp clocks keep their original startFrame
        // because durationShots and rampSec are not combined in any current override.
        existing.startFrame = frame;
      }
      existing.stacks = Math.min(existing.stacks + 1, maxStacks);
      existing.expiresFrame = expiresFrame;
      existing.value = value;
      existing.whileSwappedIdx = whileSwappedIdx;
      // ramp clock is the FIRST application (startFrame preserved across pre-expiry refreshes)
      existing.rampFrames = rampFrames;
      existing.casterIdx = casterIdx;
      existing.perResource = perResource;
      existing.removeOnReload = removeOnReload;
      // a re-cast refills the round budget, exactly as it refreshes expiresFrame
      existing.shotsLeft = durationShots;
      existing.noRetriggerWhileActive = noRetriggerWhileActive;
    } else {
      list.push({
        key,
        stat,
        value,
        stacks: 1,
        maxStacks,
        expiresFrame,
        whileSwappedIdx,
        rampFrames,
        startFrame: frame,
        casterIdx,
        perResource,
        removeOnReload,
        shotsLeft: durationShots,
        noRetriggerWhileActive,
      });
    }
    if (onEvent) {
      // The holder is identified by which buff list this is — `enemyBuffs` (the boss) has no unit.
      const target = units.find((u) => u.buffs === list);
      const entry = existing ?? list[list.length - 1];
      onEvent({
        kind: 'buffApply',
        frame,
        sec: frame / FPS,
        key,
        stat,
        value: entry.value,
        stacks: entry.stacks,
        maxStacks,
        casterIdx: casterIdx ?? null,
        targetIdx: target?.idx ?? null,
        targetSlug: target?.char.slug ?? null,
        refresh,
        expiresFrame,
        durationShots: durationShots ?? null,
      });
    }
  }

  // Reload-triggered buff removal (primitive): drop every buff on `u` flagged removeOnReload.
  // Called ONLY at genuine reload-to-max-ammunition events (natural magazine reload-completion +
  // the fast-reloader boss-transition snap-refill) — NOT weaponSwap start/end, maxAmmoFlat grants,
  // instantReload skill refills, or per-shot ammoRefund top-ups, none of which are the weapon's own
  // "reload to max" the kit line ("…Removed upon reloading to max ammunition") refers to. INERT for
  // every unit: no override sets removeOnReload today, so the filter is a no-op (regression-proven).
  function stripReloadBuffs(u: UnitState, frame: number) {
    if (u.buffs.length === 0) {
      return;
    }
    for (let i = u.buffs.length - 1; i >= 0; i--) {
      if (u.buffs[i].removeOnReload) {
        const [gone] = u.buffs.splice(i, 1);
        if (onEvent) {
          onEvent({
            kind: 'buffRemove',
            frame,
            sec: frame / FPS,
            unitIdx: u.idx,
            slug: u.char.slug,
            key: gone.key,
            stat: gone.stat,
            cause: 'reload',
          });
        }
      }
    }
  }

  // fire the target unit's 'recovery'-triggered blocks (shared by the instant heal event and the
  // scheduled heal-over-time emitter ticks)
  function fireRecovery(targetIdx: number, frame: number) {
    units[targetIdx].blocks.forEach((rb, ri) => {
      if (rb.trigger.kind === 'recovery') {
        applyBlock(targetIdx, rb, ri, frame);
      }
    });
  }

  // The runtime abort-gates. Returns false when the block must not fire at this frame.
  // Extracted from applyBlock 2026-08-10 so the then-unrouted chargeCounter dispatch could
  // honor the same gates; since 2026-08-11 that dispatch routes through applyBlock like every
  // other trigger (applyBlock's `phase` argument), so this has one caller again — kept separate
  // because the gate set is the part worth reading on its own.
  function blockGatesPass(
    ownerIdx: number,
    block: Block,
    frame: number
  ): boolean {
    const owner = units[ownerIdx];
    // core-gated blocks never fire in zero-core fights
    if (block.requiresCore && cfg.coreHitRate <= 0) {
      return false;
    }
    // full-burst-state gate ('inFb' / 'outFb'), evaluated when the trigger fires
    if (block.fbGate) {
      const fbActive = fbEndFrame > frame;
      if ((block.fbGate === 'inFb') !== fbActive) {
        return false;
      }
    }
    // weapon-swap-state gate: block fires only while the owner's kit weaponSwap
    // is (or is not) active — e.g. SWHA's Fully Active extra volley rides only
    // her two swapped full-charge shots (gamewith JP: buffs held per full-charge
    // shot, 1発間維持)
    if (block.swapGate) {
      const swapped = owner.swap != null && owner.swap.untilFrame > frame;
      if ((block.swapGate === 'swapped') !== swapped) {
        return false;
      }
    }
    // shield-state gate: "if a Shield is set in front of this unit" evaluated at trigger
    // time — active only while a 'shield' effect's window covers the owner (naga's burst
    // 31.02%; owner-ruled default-off/requires-a-shielder 2026-07-20). No shielder in the
    // comp → no shield events → the block never fires.
    if (block.requiresShielded && owner.shieldedUntilFrame <= frame) {
      return false;
    }
    // named target-status gate: "Activates when … hits a target in <Name> status" — the block only
    // activates while the boss currently carries THAT named status (a 'targetStatus' effect's
    // window). Name-keyed, so an unrelated kit's status never opens it. Composes with requiresCore.
    // e.g. d-killer-wife's burst body-branch ATK buff, gated on 'Wipe Out' — "when allies hit an
    // area of the Wipe-Out-afflicted target" (core-only proxy until destructible parts exist).
    if (
      block.requiresTargetStatus &&
      (targetStatuses.get(block.requiresTargetStatus) ?? -1) <= frame
    ) {
      return false;
    }
    // named self-status gate: "Activates only while in <Name> status" — the block only activates
    // while the OWNER's own status window of that name is open (a 'selfStatus' effect targeted
    // them). Per-unit map: another unit's identically-named status never opens this gate, and a
    // self mode kept here can never satisfy an unrelated kit's requiresTargetStatus.
    if (
      block.requiresSelfStatus &&
      (owner.selfStatuses.get(block.requiresSelfStatus) ?? -1) <= frame
    ) {
      return false;
    }
    // boss-element gate: an element-coded line ("when attacking an Electric Code
    // target", "all Wind Code enemies") fires only when the boss element matches.
    // Composes with the block's real trigger; inert vs a non-matching / neutral boss.
    if (block.bossElementGate && cfg.bossElement !== block.bossElementGate) {
      return false;
    }
    // own-burst gate: block fires only when the owner DID ('cast') or did NOT ('notCast')
    // cast their own burst in the rotation leading into this Full Burst. Composes with a
    // `fullBurstEnter` trigger so "Entering Full Burst AFTER this unit uses her own Burst"
    // fires only on rotations she completes — a plain team `fullBurstEnter` over-fires when a
    // DIFFERENT B3 bursts in a multi-B3 comp (cinderella-crystal-wave's FB-enter core-strike).
    // rotationCasters holds this rotation's burst casters (reset at FB-end, accumulated as the
    // chain casts), so at fullBurstEnter it is the exact set; inert on graded comps where the
    // unit is the sole/actual burster (owner is in the set → 'cast' always passes).
    if (block.ownBurstGate) {
      const cast = rotationCasters.includes(ownerIdx);
      if ((block.ownBurstGate === 'cast') !== cast) {
        return false;
      }
    }
    // resource-pool gate: block fires only while a named resource is within [min,max] at trigger
    // time (soda-twinkling-bunny's burst ATK ▲65.25% only at ≥30 Golden Chips). Evaluated with the
    // other abort gates (before the activation counter), so a gated-out activation does not
    // advance everyN.
    if (block.resourceGate) {
      const rv = owner.resources.get(block.resourceGate.name) ?? 0;
      if (
        rv < (block.resourceGate.min ?? -Infinity) ||
        rv > (block.resourceGate.max ?? Infinity)
      ) {
        return false;
      }
    }
    return true;
  }

  /**
   * Dispatch one block activation through every gate in order.
   *
   * `phase` selects a SINGLE effect instead of the whole block — the chargeCounter trigger's
   * semantics, where `block.effects` is an ordered list of phases and one fires per activation
   * (scarlet-black-shadow's 3). Absent = apply all effects, which is every other trigger.
   *
   * Returns whether the activation LANDED: false when a gate or `everyN` suppressed it, true when
   * the effects were applied inline or scheduled by `delaySec`. Only the chargeCounter caller reads
   * it — it must not advance its phase for an activation whose effect never fired.
   */
  function applyBlock(
    ownerIdx: number,
    block: Block,
    blockIdx: number,
    frame: number,
    phase?: number
  ): boolean {
    const owner = units[ownerIdx];
    const bKey = `${ownerIdx}:${block.slot}:${blockIdx}`;
    // Abort-gates are evaluated BEFORE the everyN activation counter, so `everyN`
    // counts only activations that actually pass the gates — e.g. soda's "after casting
    // 3 normal attacks DURING Full Burst": out-of-FB casts must NOT advance the counter.
    if (!blockGatesPass(ownerIdx, block, frame)) {
      return false;
    }
    const activations = (owner.blockActivations.get(bKey) ?? 0) + 1;
    owner.blockActivations.set(bKey, activations);
    // everyN gate: effects land only on every Nth trigger activation
    // (everyNOffset shifts the phase: fire when activations ≡ offset mod N)
    if (block.everyN) {
      const off = block.everyNOffset ?? 0;
      if (
        activations < Math.max(off, 1) ||
        (activations - off) % block.everyN !== 0
      ) {
        return false;
      }
    }
    // block-level delay: the trigger has fired and every gate above passed AT THIS FRAME; the
    // effects are held and applied delaySec later (targets/values resolve at landing). Absent or
    // 0 → applied inline, byte-identical for every block that does not set it.
    if (block.delaySec) {
      pendingBlocks.push({
        ownerIdx,
        block,
        bKey,
        activations,
        phase,
        resolveFrame: frame + Math.round(block.delaySec * FPS),
      });
      return true;
    }
    applyBlockEffects(ownerIdx, block, bKey, activations, phase, frame);
    return true;
  }

  // The effect-application half of applyBlock, shared with the delaySec resolution at the top of
  // the frame loop so a deferred block applies exactly what an inline one would — including the
  // single-effect `phase` selection.
  function applyBlockEffects(
    ownerIdx: number,
    block: Block,
    bKey: string,
    activations: number,
    phase: number | undefined,
    frame: number
  ) {
    // Owner rulings 2026-08-16: a qualifying non-damage enemy-debuff application credits the
    // caster's per-trigger gauge value once per application event — including interval
    // RE-applications/refreshes (delaySec-deferred blocks credit here at their resolve frame,
    // the application instant). Independent of whether the engine consumes the debuff itself
    // (an enemy ATK ▼ we don't model still generated in-game when it applied).
    if (isGeneratingApplication(units[ownerIdx], block)) {
      applicationGauge(units[ownerIdx], frame);
    }
    if (phase !== undefined) {
      applyEffect(
        ownerIdx,
        block,
        block.effects[phase],
        `${bKey}:${phase}`,
        activations,
        frame
      );
      return;
    }
    block.effects.forEach((e: EffectDef, ei) =>
      applyEffect(ownerIdx, block, e, `${bKey}:${ei}`, activations, frame)
    );
  }

  function applyEffect(
    ownerIdx: number,
    block: Block,
    e: EffectDef,
    key: string,
    activations: number,
    frame: number
  ) {
    const owner = units[ownerIdx];
    const category = block.slot === 'burst' ? 'burst' : 'skill';
    {
      switch (e.kind) {
        case 'buff': {
          if (block.target.kind === 'enemy') {
            if (
              ((e.stat === 'damageTakenPct' ||
                e.stat === 'distributedDamagePct') &&
                e.value > 0) ||
              // enemy DEF ▼/▲ (2026-08-10, owner-ruled channel): scales cfg.bossDef by
              // (1 + Σ/100) at damage time — sub-0.1% at the scope-lock bossDef = 140
              // graded basis, live at the web app's raid DEF defaults. Negative = the kit's
              // DEF ▼ lines (guilty burst -20.25); either sign is admitted, the formula
              // handles both. mast's caster-DEF-basis flat shave stays unmodeled (no
              // caster-DEF stat — see her override prose).
              (e.stat === 'defPct' && e.value !== 0)
            ) {
              // KR stacking rule: same buff (stat+value) from the same skill slot of the
              // same caster OVERWRITES/refreshes across trigger blocks, never co-stacks
              applyBuff(
                enemyBuffs,
                `${ownerIdx}:${block.slot}:${e.stat}:${e.value}`,
                e.stat,
                e.value,
                e.durationSec,
                e.maxStacks ?? 1,
                frame
              );
            }
            // other enemy debuffs (ATK▼) don't affect our damage — no incoming-damage model
            break;
          }
          const value =
            e.stat === 'casterAtkPct'
              ? (e.value / 100) * owner.staticAtk
              : e.stat === 'highestAllyAtkPct'
                ? (e.value / 100) * Math.max(...units.map((x) => x.staticAtk))
                : e.stat === 'casterMaxHpPct'
                  ? (e.value / 100) * owner.maxHp
                  : e.stat === 'highestAllyMaxHpPct'
                    ? // "Duplicates X% of the Max HP of the Nikke with the highest Max HP"
                      // (quency S1): the highestAllyAtkPct precedent — static basis, apply time.
                      (e.value / 100) * Math.max(...units.map((x) => x.maxHp))
                    : e.stat === 'atkOfCasterMaxHpPct'
                      ? // "ATK ▲ x% of the skill user's FINAL Max HP" (maxwell-ordinary-mechanic
                        // S2): flat add snapshotted at apply time off the caster's LIVE Max HP —
                        // the caster's own-kit Max HP buffs feed (e3 scope), ally grants do not.
                        (e.value / 100) * liveMaxHp(owner, frame)
                      : e.value;
          // casterMaxHpPct ("% of the skill user's Max HP"), targetMaxHpPct ("Max HP ▲ X%",
          // the target's OWN %) and highestAllyMaxHpPct ("% of the highest-Max-HP unit's Max HP")
          // all grant flat Max HP; targetMaxHpPct's value is per-target (computed inside the
          // loop). effectiveAtk's e3 rule (casterIdx === self only) then decides whether it
          // feeds an atkOfMaxHpPct consumer.
          const statKey =
            e.stat === 'casterMaxHpPct' ||
            e.stat === 'targetMaxHpPct' ||
            e.stat === 'highestAllyMaxHpPct'
              ? ('maxHpFlat' as StatKey)
              : e.stat === 'highestAllyAtkPct' ||
                  e.stat === 'atkOfCasterMaxHpPct'
                ? ('casterAtkPct' as StatKey) // resolved flat ATK → feed the same effectiveAtk consumer
                : e.stat;
          // always-on triggers keep their buffs up regardless of listed duration
          // passive/bossElement buffs are permanent UNLESS the effect declares an explicit
          // durationSec — a "fused passive" that is live from battle start (frame 0) but
          // expires after durationSec, modeling a battle-start-charged resource that DECAYS
          // (chisato's Extrasensory gates: on at t=0, off at 60/90/150s unless her own burst
          // re-applies them). Duration-less passives stay always-on exactly as before.
          const alwaysOn =
            (block.trigger.kind === 'passive' ||
              block.trigger.kind === 'bossElement') &&
            e.durationSec == null;
          for (const t of resolveTargets(block.target, ownerIdx, frame)) {
            // targetMaxHpPct is "% of the TARGET's own Max HP" → value differs per target.
            const appliedValue =
              e.stat === 'targetMaxHpPct' ? (e.value / 100) * t.maxHp : value;
            const buffKey = `${ownerIdx}:${block.slot}:${statKey}:${e.value}`;
            // PER-UNIT STAT IMMUNITY (charFixes.statImmunities) — the RECEIVING side of kit
            // lines shaped "Immunity to Increase/Decrease <X> effects, continuous"
            // (liberalio S2, Charge Speed). Enforced HERE, at buff application, per target:
            // the immune stat is stripped from what lands on THIS unit while every other
            // effect in the same block still applies to her (`maxwell` S1 bundles
            // chargeSpeedPct with atkPct in one cast — the ATK lands, the charge speed does
            // not), and the other targets of the same cast are untouched. Direction-blind by
            // design — an increase and a decrease are both stripped, as the kit line reads —
            // so a caster-side `excludeSelf` is no longer the only guard.
            //
            // SCOPE (owner ruling 2026-08-14): a kit immunity of this shape blocks IN-BATTLE
            // BUFF EFFECTS ONLY — cube and Overload gear stats STILL APPLY to the holder. So
            // this apply-time enforcement point is exactly right, not an approximation: cube /
            // OL stats are turned into `extraStats` by `prepareUnit` and pushed straight onto
            // `state.buffs` at unit construction, never passing through here, which is the
            // ruled-correct behaviour (`adjutant`/`quantum` cubes and the `chargespd` OL line
            // all carry chargeSpeedPct and are meant to reach her). Not covered either: the
            // non-`buff` effect kinds that also resolve per target (unlimitedAmmo /
            // gainPierce / convertExcess / addStack) — inert by mechanism today, since
            // chargeSpeedPct reaches none of them. See DECISIONS 2026-08-14.
            // The check is against `statKey`, the APPLIED key (post the authored→applied
            // rewrite above) — the same key `stat()` reads back. `validate-structural.ts`
            // rejects an authored-side alias so an immunity cannot silently never match.
            // Target SELECTION is unchanged: an immune unit still occupies a selector slot
            // (which is required — she must be selected to receive maxwell's bundled ATK);
            // only the stat is dropped.
            if (t.statImmunities?.has(statKey)) {
              if (ENV.DBG_BUFFS) {
                console.log(
                  `[immune ${t.char.slug}] t=${(frame / FPS).toFixed(2)} stripped ${statKey}=${appliedValue} ` +
                    `from ${owner.char.slug}:${block.slot} (key ${buffKey})`
                );
              }
              continue;
            }
            // SELF-STATUS GATE (noRetriggerWhileActive): "while NOT in [this buff's] status" —
            // skip this application entirely (no refresh, no stack) if the SAME key is already
            // active on the target. Without this, a trigger that both grants a buff and is itself
            // gated on firing while that buff is live can never lapse (applyBuff always refills
            // shotsLeft/expiresFrame on refresh) — see the field doc in skills/types.ts.
            if (e.noRetriggerWhileActive) {
              const existing = t.buffs.find((b) => b.key === buffKey);
              const active =
                existing !== undefined &&
                (existing.expiresFrame === null ||
                  existing.expiresFrame > frame) &&
                (existing.shotsLeft === undefined || existing.shotsLeft > 0);
              if (active) {
                continue;
              }
            }
            // KR stacking rule (game-mechanics.md §11): the same buff (stat+value) from
            // the same skill slot of the same caster overwrites/refreshes across trigger
            // blocks instead of co-stacking (e.g. Crown's two S1 "Reloading Speed ▲
            // 44.35%" lines). Different skills / different casters still stack.
            applyBuff(
              t.buffs,
              buffKey,
              statKey,
              appliedValue,
              alwaysOn ? undefined : e.durationSec,
              e.maxStacks ?? 1,
              frame,
              e.whileSwapped ? ownerIdx : undefined,
              e.rampSec != null ? Math.round(e.rampSec * FPS) : undefined,
              ownerIdx,
              e.perResource,
              e.removeOnReload,
              e.durationShots,
              e.noRetriggerWhileActive
            );
            // Max Ammo ▼ clips the CURRENT belt when it lands (user-confirmed);
            // increases never clip. Stacking stays additive inside maxAmmo().
            if (e.stat === 'maxAmmoPct' && e.value < 0) {
              t.ammo = Math.min(t.ammo, maxAmmo(t, frame));
            }
          }
          break;
        }
        case 'resource': {
          // adjust the OWNER's named pool by delta, clamped to its declared [min,max]
          const cfg = owner.resourceCfg.find((r) => r.name === e.name);
          const cur = owner.resources.get(e.name) ?? cfg?.initial ?? 0;
          const next = Math.min(
            cfg?.max ?? Infinity,
            Math.max(cfg?.min ?? 0, cur + e.delta)
          );
          owner.resources.set(e.name, next);
          if (ENV.DBG_UNIT === owner.char.slug && e.delta !== 0) {
            console.log(
              `[res ${owner.char.slug}] t=${(frame / FPS).toFixed(2)} ${e.name} ` +
                `${cur}${e.delta > 0 ? '+' : ''}${e.delta} → ${next}`
            );
          }
          break;
        }
        case 'copyResource': {
          // snapshot the source pool into the target pool, clamped to the target's [min,max]
          const srcCfg = owner.resourceCfg.find((r) => r.name === e.from);
          const src = owner.resources.get(e.from) ?? srcCfg?.initial ?? 0;
          const tgtCfg = owner.resourceCfg.find((r) => r.name === e.name);
          const next = Math.min(
            tgtCfg?.max ?? Infinity,
            Math.max(tgtCfg?.min ?? 0, src)
          );
          owner.resources.set(e.name, next);
          if (ENV.DBG_UNIT === owner.char.slug) {
            console.log(
              `[copyRes ${owner.char.slug}] t=${(frame / FPS).toFixed(2)} ${e.from}(${src}) → ${e.name}(${next})`
            );
          }
          break;
        }
        case 'flatDamage': {
          // pull-count gate (MEASURED 2026-07-14): rapi-red-hood's burst nuke fires only
          // with >=1 sticky charge banked (>=120 shots at cast — her fire-weak banner 1 at
          // ~68 shots had NO nuke; all >=120 banners did)
          if (e.requiresPulls != null && owner.pulls < e.requiresPulls) {
            break;
          }
          // per-battle-elapsed ramp: a burst component that scales with a stack resource
          // accruing from battle start (cinderella's Beautiful-mirror). Snapshotted at cast.
          const fdRampMul =
            e.rampSec != null
              ? Math.min(1, frame / Math.round(e.rampSec * FPS))
              : 1;
          const fdAtkPct = e.atkPct * fdRampMul;
          const flavorOpts = {
            crit: e.crit !== false,
            core: e.core === true,
            category: category as 'skill' | 'burst',
            distributed: e.flavor === 'distributed',
            sustained: e.flavor === 'sustained',
            sequential: e.flavor === 'sequential',
            trueFlavor: e.flavor === 'true',
            burstDesc: e.burstDesc,
            projFlavor:
              e.flavor === 'projectileAttachment'
                ? ('attachment' as const)
                : e.flavor === 'projectileExplosion'
                  ? ('explosion' as const)
                  : undefined,
          };
          // Number of physical sub-hits this effect represents for burst-gauge credit.
          // Sequential volleys (snow-white-heavy-arms, eve, little-mermaid) generate gauge
          // per sub-hit in-game, but the engine keeps one aggregated damage instance to preserve
          // tuned totals. gaugeHits = N fires skillGauge N times; omit = 1.
          const gaugeHits = e.gaugeHits ?? 1;
          // flighted damage (delaySec): lands later, snapshots buffs/FB at LANDING — the
          // cast-instant no-FB rule below does NOT apply (FB by actual landing time)
          if (e.delaySec != null) {
            pendingHits.push({
              ownerIdx,
              srcSlot: block.slot,
              atkPct: fdAtkPct,
              resolveFrame: frame + Math.round(e.delaySec * FPS),
              ...flavorOpts,
              gaugeHits,
              charge: e.charge === true,
              chargeMultPct: e.chargeMultPct,
              pierce: e.pierce === true,
              rangeOk: e.rangeOk === true,
            });
            break;
          }
          for (let g = 0; g < gaugeHits; g++) {
            skillGauge(owner, frame); // skill-damage hits generate weapon-base gauge
          }
          // U10 ANSWERED (Test Battery 2 Test 1, 2026-07-13): burst-skill damage does NOT
          // get the +50% full-burst major. Cinderella's nuke popup (run-B order, cindy
          // focus) read non-crit 4,066,936 / crit 6,100,403 (×1.5) — 98.7% of the no-FB
          // branch (4,120,347 / 6,180,521) and a 34% miss for the FB branch (6,180,521
          // non-crit). Live buffs at cast DO apply (trina's +20.9% attack damage was in
          // the measured value). Skill 1/2 procs get FB by actual timing (the per-unit
          // noFb flags cover the verified exceptions).
          // U1 ANSWERED (2026-07-13, datamined FunctionTable + Prydwen + JP verification):
          // function-type "additional damage" CRITS at the caster's rate, never cores,
          // never gets range; FB applies by actual proc timing. Crit is on by default
          // (set crit:false only for verified non-critting sources).
          dealDamage(owner, fdAtkPct, frame, {
            ...flavorOpts,
            srcSlot: block.slot,
            charge: false,
            noRange: true, // riders never get the +30% range bonus (user rule, 2026-07-13)
            noFb: skillNoFb(
              e.noFb === true,
              block.slot === 'burst' && block.trigger.kind === 'burstCast',
              e.flavor
            ),
          });
          break;
        }
        case 'hitRepeat': {
          // "%-of-hit repeat": deal `pct`% of the damage the owner's hit JUST dealt (SSOT
          // nikke-damage-formula.md §3). FRAME-LOCKED to that hit — the rider fires only when
          // the owner landed a weapon instance on this very frame, so it can never re-use a
          // stale number if a kit ever carries it on an off-pull trigger. (validate-overrides
          // restricts authoring to the per-pull triggers the engine dispatches from firePull,
          // right after the parent instance resolves; this is the engine-side backstop.)
          if (owner.lastHitFrame !== frame || owner.lastHitDamage <= 0) {
            break;
          }
          // Function-damage impacts generate weapon-base gauge, same as a flatDamage proc or a
          // DoT tick (⚑ unmeasured for this mechanic specifically — see skills/types.ts).
          skillGauge(owner, frame);
          dealRepeatDamage(
            owner,
            (e.pct / 100) * owner.lastHitDamage,
            frame,
            category,
            block.slot
          );
          break;
        }
        case 'dot': {
          const intervalFrames = Math.round((e.intervalSec ?? 1) * FPS);
          dots.push({
            ownerIdx,
            srcSlot: block.slot,
            atkPct: e.atkPct,
            endFrame: frame + Math.round(e.durationSec * FPS),
            nextTickFrame: frame + intervalFrames,
            intervalFrames,
            category,
            distributed: e.flavor === 'distributed',
            sustained: e.flavor === 'sustained',
            sequential: e.flavor === 'sequential',
            trueFlavor: e.flavor === 'true',
            noRange: e.noRange === true,
            crit: e.crit,
            // dots preserve original burst-cast handling (FB by e.noFb + timing, no auto-exempt) so
            // 'perkit' is byte-identical; the heuristic rules still apply via the non-burst branch.
            noFb: skillNoFb(e.noFb === true, false, e.flavor ?? 'dot'),
            projFlavor:
              e.flavor === 'projectileAttachment'
                ? 'attachment'
                : e.flavor === 'projectileExplosion'
                  ? 'explosion'
                  : undefined,
            perResource: e.perResource,
          });
          break;
        }
        case 'weaponSwap':
          owner.swap = {
            untilFrame: frame + Math.round(e.durationSec * FPS),
            damagePct: e.damagePct,
            // null-check, NOT falsy: `chargeTimeSec: 0` is the authored way to say "the swapped
            // weapon does NOT charge" and must survive to the engine as chargeFrames 0, so the
            // fire loop takes the cadence branch instead of inheriting the BASE unit's charge
            // (`u.swap?.chargeFrames ?? u.char.chargeFrames`) and never reading `pullsPerSec`.
            chargeFrames:
              e.chargeTimeSec != null
                ? Math.round(e.chargeTimeSec * FPS)
                : undefined,
            chargeTimeClampFrames: e.chargeTimeClamp
              ? Math.max(1, Math.round(e.chargeTimeClamp * FPS))
              : undefined,
            chargeMultPct: e.chargeMultPct,
            maxAmmo: e.maxAmmo,
            pullsPerSec: e.pullsPerSec,
            weapon: e.weapon,
            pelletCount: e.pelletCount,
            trueNormals: e.trueNormals,
            sameWeapon: e.sameWeapon,
            hasPierce: e.hasPierce,
            maxShots: e.maxShots,
            shotsFired: 0,
          };
          owner.chargeProgress = 0;
          owner.reloading = false;
          owner.reloadProgress = 0;
          // A same-weapon flavor swap (the gun never changes, only its normals become true damage:
          // chisato/clay/jill/frima + ada/snow-white-heavy-arms since 2026-09-04) does NOT reload
          // the mag; only a real weapon swap picks up a fresh magazine. (kit-audit chisato #2 —
          // the kit grants no reload here.) The marker is the authored `sameWeapon`, NOT
          // `trueNormals`: a REAL weapon can also deal true damage (takina's burst gun, owner
          // ruling 2026-08-12), and reading the flavor as the economy left such a unit stuck with
          // the base weapon's magazine mid-window.
          //
          // KNOWN EDGE (documented, ungated — cross-family review follow-up 2026-09-01): the
          // reload-cancel above is UNconditional but the refill below is not. A `sameWeapon`
          // entry that lands mid-reload therefore cancels the reload WITHOUT refilling, producing
          // the otherwise-impossible `ammo == 0 && reloading == false` (the next fire attempt
          // restarts the reload from zero). Uncosted; if a unit's burst timing ever lands its
          // swap entry inside its own reload cycle, cost it then or gate the cancel on
          // `!e.sameWeapon`.
          if (!e.sameWeapon) {
            owner.ammo = maxAmmo(owner, frame);
          }
          break;
        case 'fillGauge':
          // gauge is locked during full burst AND during the burst chain itself (stages
          // 1-3) — matches addGauge's guard exactly (owner ruling, 2026-07-30: "Fills
          // Burst Gauge X%" effects do not bypass the chain lock). Fills landing during
          // either window are wasted.
          if (fbEndFrame <= frame && stage === 0) {
            owner.gaugeGenerated += e.pct; // uncapped counter (ranking boards), pre-clamp
            gauge = Math.min(100, gauge + e.pct);
          }
          break;
        case 'heal': {
          // a heal has no modeled HP value; it emits a RECOVERY event to its targets,
          // firing their 'recovery'-triggered blocks (heal-synergy kits — Helm's
          // full-charge heal drives Crown's "when recovery takes effect → team ATK ▲").
          const healTargets = resolveTargets(block.target, ownerIdx, frame);
          for (const t of healTargets) {
            fireRecovery(t.idx, frame);
          }
          // heal-over-time: "Recovers X% every 1 sec for N sec" = N ticks. The first tick fired
          // above; schedule the remaining N-1 so on-recovery consumers stay refreshed across the
          // whole window (default ticks 1 → no scheduling, back-compatible with instant heals).
          const ticks = e.ticks ?? 1;
          if (ticks > 1) {
            const intervalFrames = Math.max(
              1,
              Math.round((e.intervalSec ?? 1) * FPS)
            );
            recoveryEmitters.push({
              targetIdxs: healTargets.map((t) => t.idx),
              nextTickFrame: frame + intervalFrames,
              intervalFrames,
              ticksRemaining: ticks - 1,
            });
          }
          break;
        }
        case 'shield':
          // no shield HP pool is modeled (v1 boss deals no damage); like 'heal', it
          // emits a SHIELDED event to its targets, firing their 'shielded'-triggered
          // blocks (shield-synergy kits — e.g. naga's shield-gated lines), and opens
          // each target's shield-state window (shieldedUntilFrame — the requiresShielded
          // gate; durationSec-less shields are permanent at scope, unexercised today:
          // all current emitters carry a duration).
          for (const t of resolveTargets(block.target, ownerIdx, frame)) {
            t.shieldedUntilFrame = Math.max(
              t.shieldedUntilFrame,
              e.durationSec != null
                ? frame + Math.round(e.durationSec * FPS)
                : Number.MAX_SAFE_INTEGER
            );
            t.blocks.forEach((rb, ri) => {
              if (rb.trigger.kind === 'shielded') {
                applyBlock(t.idx, rb, ri, frame);
              }
            });
          }
          break;
        case 'targetStatus':
          // inflict a kit-NAMED status on the boss: open/extend the window read by the
          // requiresTargetStatus gate. Target is IMPLICITLY the enemy — there is no enemy entity
          // (resolveTargets({kind:'enemy'}) returns []), so block.target is deliberately IGNORED
          // here (unlike 'resource', which is owner-scoped). validate-overrides.ts still requires
          // the authoring block to carry target `enemy`.
          // ⚠ DO NOT "fix" this to route through resolveTargets(block.target): that returns [] for
          // {kind:'enemy'}, so every carrier would silently stop applying its status. The validator
          // rule and this ignore-the-target behaviour are two halves of one convention, not a bug.
          // Max-extends per NAME (like the shield window), so a re-application refreshes its own
          // status and never touches another kit's. No per-part state (core-only proxy until
          // destructible parts exist).
          targetStatuses.set(
            e.name,
            Math.max(
              targetStatuses.get(e.name) ?? -1,
              frame + Math.round(e.durationSec * FPS)
            )
          );
          break;
        case 'selfStatus':
          // open/extend a kit-NAMED status window on each TARGET UNIT (normally self): the
          // ally-side sibling of 'targetStatus'. Routed through resolveTargets like every other
          // ally-side effect — per-(unit, name) windows, max-extended on re-application, read by
          // the requiresSelfStatus gate. Carries no stats; the mode's payload is its sibling
          // buff effects.
          for (const t of resolveTargets(block.target, ownerIdx, frame)) {
            t.selfStatuses.set(
              e.name,
              Math.max(
                t.selfStatuses.get(e.name) ?? -1,
                frame + Math.round(e.durationSec * FPS)
              )
            );
          }
          break;
        case 'storedHit': {
          const entry = owner.storedHits.get(key) ?? {
            atkPct: e.atkPct,
            category,
            srcSlot: block.slot,
            distributed: e.flavor === 'distributed',
            sustained: e.flavor === 'sustained',
            sequential: e.flavor === 'sequential',
            trueFlavor: e.flavor === 'true',
            projFlavor:
              e.flavor === 'projectileAttachment'
                ? ('attachment' as const)
                : e.flavor === 'projectileExplosion'
                  ? ('explosion' as const)
                  : undefined,
            coreRate: e.core,
            critRoll: e.crit,
            instantInFb: e.instantInFb,
            releasable: 0,
            fresh: 0,
            freshFrame: frame,
          };
          if (entry.freshFrame !== frame) {
            entry.releasable += entry.fresh;
            entry.fresh = 0;
            entry.freshFrame = frame;
          }
          entry.fresh += e.charges ?? 1;
          owner.storedHits.set(key, entry);
          break;
        }
        case 'burstEligibility':
          for (const t of resolveTargets(block.target, ownerIdx, frame)) {
            t.extraStages.add(e.stage);
          }
          break;
        case 'burstFirst':
          for (const t of resolveTargets(block.target, ownerIdx, frame)) {
            t.burstFirstPending = true;
          }
          break;
        case 'reenterStage':
          break; // handled by the rotation (stage hold) after the cast resolves
        case 'advantageVs':
          for (const t of resolveTargets(block.target, ownerIdx, frame)) {
            t.advantageVs.add(e.element);
          }
          break;
        case 'burstCdr':
          if (e.oncePerBattle) {
            if (usedOncePerBattle.has(key)) {
              break;
            }
            usedOncePerBattle.add(key);
          }
          for (const t of resolveTargets(block.target, ownerIdx, frame)) {
            t.burstCdFrames = Math.max(
              0,
              t.burstCdFrames - Math.round(e.seconds * FPS)
            );
          }
          break;
        case 'escalating': {
          const n = Math.min(activations, e.steps.length);
          e.steps
            .slice(0, n)
            .forEach((step, si) =>
              applyEffect(
                ownerIdx,
                block,
                step,
                `${key}:s${si}`,
                activations,
                frame
              )
            );
          break;
        }
        case 'fullBurstExtend':
          if (fbEndFrame > frame) {
            fbEndFrame += Math.round(e.seconds * FPS);
          } else {
            pendingFbExtendSec += e.seconds;
          }
          break;
        case 'unlimitedAmmo':
          for (const t of resolveTargets(block.target, ownerIdx, frame)) {
            applyBuff(
              t.buffs,
              key,
              'unlimitedAmmo',
              1,
              e.durationSec,
              1,
              frame
            );
          }
          break;
        case 'gainPierce':
          // "Gain Pierce": mark the target Pierce-tagged so its (and teammates') Pierce
          // Damage ▲ buffs go live. Three forms, and a block may carry both windows (pierce is
          // then live while EITHER holds):
          //   durationShots — "for N round(s)" / "for 1 shot": a ROUND BUDGET spent by firing,
          //     never by the clock, so it survives reloads, burst animations and lulls. This is
          //     the literal form of five kits (nihilister / harran / neve / dorothy-serendipity /
          //     d-killer-wife); before it existed they shipped durationSec stand-ins, which drain
          //     during a gap and can leave the next round untagged.
          //   durationSec   — a genuine "for N sec" window (asuka 25s, dorothy 10s, mari 5s, …).
          //   neither       — continuous/permanent (step-gated pierce turned on at a stack
          //     threshold — ade-agent-bunny on hitCount:10, staying on thereafter).
          for (const t of resolveTargets(block.target, ownerIdx, frame)) {
            if (e.durationShots != null) {
              // Round budget. MAX, not SET: a re-grant refreshes rather than accumulating rounds
              // the kit never promised. (The buff path SETs on refresh — the difference is
              // unreachable today, since no unit carries two round-count pierce sources.)
              t.pierceShotsLeft = Math.max(t.pierceShotsLeft, e.durationShots);
              t.pierceGrantFrame = frame;
            } else if (e.durationSec != null) {
              t.pierceUntilFrame = Math.max(
                t.pierceUntilFrame,
                frame + Math.round(e.durationSec * FPS)
              );
            } else {
              // Neither: continuous/permanent. Written as an explicit third branch so a malformed
              // budget can never silently swallow the fallback and leave the line modeling nothing
              // — validate-structural rejects a non-positive durationShots, and this shape means a
              // future field cannot re-open that hole by accident.
              t.pierceUntilFrame = Number.MAX_SAFE_INTEGER;
            }
          }
          break;
        case 'convertExcess':
          // Install a DERIVED-stat rule on the target: "▲ R% of the excess value continuously".
          // Idempotent — the kit line is continuous, so a re-fire (a passive re-applied, or the
          // same block reached twice) must not double the conversion.
          for (const t of resolveTargets(block.target, ownerIdx, frame)) {
            const already = t.statConversions.some(
              (c) =>
                c.from === e.from &&
                c.to === e.to &&
                c.over === e.over &&
                c.rate === e.rate
            );
            if (!already) {
              t.statConversions.push({
                from: e.from,
                over: e.over,
                to: e.to,
                rate: e.rate,
              });
            }
          }
          break;
        case 'addStack': {
          // "Increases the stack count of stackable buffs by N". Finds existing buffs on the
          // target that are still live (not expired, shotsLeft > 0) and match the optional stat
          // filter; increments their stacks by `count` up to maxStacks. Used by flora's S1
          // (all stackable Electric-ally buffs +1) and K's Tilted Scale (+29 per last bullet).
          const count = Math.max(1, e.count ?? 1);
          for (const t of resolveTargets(block.target, ownerIdx, frame)) {
            for (const b of t.buffs) {
              if (
                (e.stat != null && b.stat !== e.stat) ||
                (b.expiresFrame !== null && b.expiresFrame <= frame) ||
                (b.shotsLeft !== undefined && b.shotsLeft <= 0) ||
                (b.whileSwappedIdx !== undefined &&
                  units[b.whileSwappedIdx].swap == null) ||
                b.maxStacks <= 1
              ) {
                continue;
              }
              const prev = b.stacks;
              b.stacks = Math.min(b.maxStacks, b.stacks + count);
              if (b.stacks !== prev && onEvent) {
                onEvent({
                  kind: 'buffApply',
                  frame,
                  sec: frame / FPS,
                  key: b.key,
                  stat: b.stat,
                  value: b.value,
                  stacks: b.stacks,
                  maxStacks: b.maxStacks,
                  casterIdx: b.casterIdx ?? null,
                  targetIdx: t.idx,
                  targetSlug: t.char.slug,
                  refresh: true,
                  expiresFrame: b.expiresFrame,
                  durationShots: b.shotsLeft ?? null,
                });
              }
            }
          }
          break;
        }
        case 'stackedNuke': {
          const stacks = Math.min(owner.fbMissedSinceBurst, e.maxStacks ?? 12);
          if (stacks > 0) {
            const eff = Math.max(1, effectiveAtk(owner, frame));
            // Kit: "% of the skill user's FINAL Max HP" — liveMaxHp (own-kit Max-HP buffs
            // feed, e3 scope), the same reader as effectiveAtk's atkOfMaxHpPct conversion.
            const hpEquivPct = e.hpPct
              ? ((e.hpPct / 100) * liveMaxHp(owner, frame) * 100) / eff
              : 0;
            dealDamage(owner, (e.atkPct + hpEquivPct) * stacks, frame, {
              crit: false,
              core: false,
              charge: false,
              category,
              noRange: true,
              srcSlot: block.slot,
            });
          }
          break;
        }
        case 'stun':
          for (const t of resolveTargets(block.target, ownerIdx, frame)) {
            t.stunnedUntilFrame = Math.max(
              t.stunnedUntilFrame,
              frame + Math.round(e.durationSec * FPS)
            );
          }
          break;
        case 'instantReload':
          for (const t of resolveTargets(block.target, ownerIdx, frame)) {
            const max = maxAmmo(t, frame);
            t.ammo = Math.min(
              max,
              t.ammo + Math.round(max * (e.fraction ?? 1))
            );
            if (t.ammo > 0) {
              t.reloading = false;
              t.reloadProgress = 0;
            }
          }
          break;
        case 'consumeAmmo':
          // "Removes N% of ammunition" / forced reload (theme 15): drain the belt by a fraction of
          // MAX capacity (default 1 = the whole magazine); if it empties, force a reload just as if
          // the unit had fired dry (fires lastBullet triggers). The inverse of instantReload.
          for (const t of resolveTargets(block.target, ownerIdx, frame)) {
            const max = maxAmmo(t, frame);
            t.ammo = Math.max(0, t.ammo - Math.round(max * (e.fraction ?? 1)));
            if (t.ammo <= 0 && !t.reloading) {
              fireTriggered(t, 'lastBullet', frame);
              t.reloading = true;
              t.reloadProgress = 0;
            }
          }
          break;
      }
    }
  }

  function fireTriggered(
    u: UnitState,
    kind: 'fullBurstEnter' | 'fullBurstEnd' | 'lastBullet',
    frame: number
  ) {
    u.blocks.forEach((b, bi) => {
      if (b.trigger.kind === kind) {
        applyBlock(u.idx, b, bi, frame);
      }
    });
  }

  function recordAttack(u: UnitState, frame: number) {
    u.attackedCount++;
    u.blocks.forEach((b, bi) => {
      if (
        b.trigger.kind === 'attacked' &&
        u.attackedCount % b.trigger.count === 0
      ) {
        applyBlock(u.idx, b, bi, frame);
      }
    });
  }

  function maxAmmo(u: UnitState, frame: number): number {
    const base = u.swap?.maxAmmo ?? u.char.ammo;
    if (u.swap?.maxAmmo !== undefined) {
      return u.swap.maxAmmo;
    } // swapped weapons use their spec directly
    const pct = (u.doll.maxAmmoPct ?? 0) + stat(u, 'maxAmmoPct', frame);
    // flat "▲ N round(s)" grants add on top of the percent scaling (theme 14)
    const flat = stat(u, 'maxAmmoFlat', frame);
    return Math.max(1, Math.round(base * (1 + pct / 100)) + flat);
  }

  units.forEach((u) =>
    u.blocks.forEach((b, bi) => {
      if (b.trigger.kind === 'teamAmmo') {
        teamAmmoBlocks.push({ unitIdx: u.idx, block: b, bi, residual: 0 });
      }
    })
  );

  // internal-cooldown skills ({kind:'interval', sec}): fire every sec seconds of battle,
  // first at t=sec (⚑ phase convention — see types.ts; snow-white S2a 144.73%, 15s CD).
  // The effective period can be shortened by a live `skillCooldownReductionSec` buff on the
  // owning unit ("Cooldown of Skill X ▼ N sec"), e.g. Dorothy's Manifestation window.
  const intervalBlocks: Array<{
    unitIdx: number;
    block: Block;
    bi: number;
    basePeriod: number;
    lastFireFrame: number;
  }> = [];
  units.forEach((u) =>
    u.blocks.forEach((b, bi) => {
      if (b.trigger.kind === 'interval') {
        const period = Math.max(1, Math.round(b.trigger.sec * FPS));
        intervalBlocks.push({
          unitIdx: u.idx,
          block: b,
          bi,
          basePeriod: period,
          lastFireFrame: 0,
        });
      }
    })
  );

  // self-status END triggers ({kind:'selfStatusEnd', name}): fire the OWNER's block on the frame
  // its OWN kit-named selfStatus window of that name lapses — "Activates when <Status> is removed"
  // (sky's Low Tension on High Tension's lapse). A re-application before the lapse max-extends the
  // window (the 'selfStatus' effect), so the lapse — and the trigger — moves with it. Only units
  // whose override authors the trigger are scanned, so the loop is empty for everyone else.
  const selfStatusEndBlocks: Array<{
    unitIdx: number;
    block: Block;
    bi: number;
    name: string;
  }> = [];
  units.forEach((u) =>
    u.blocks.forEach((b, bi) => {
      if (b.trigger.kind === 'selfStatusEnd') {
        selfStatusEndBlocks.push({
          unitIdx: u.idx,
          block: b,
          bi,
          name: b.trigger.name,
        });
      }
    })
  );

  // passives on at frame 0 (boss-element conditionals count when the element matches)
  units.forEach((u) =>
    u.blocks.forEach((b, bi) => {
      if (
        b.trigger.kind === 'passive' ||
        (b.trigger.kind === 'bossElement' &&
          b.trigger.element === cfg.bossElement)
      ) {
        applyBlock(u.idx, b, bi, 0);
      }
    })
  );

  // battle-start triggers fire once at frame 0, but respect durationSec (unlike passive,
  // which ignores durationSec and stays always-on). Used for kit lines that read
  // "Activates at the start of battle" and expire afterwards.
  units.forEach((u) =>
    u.blocks.forEach((b, bi) => {
      if (b.trigger.kind === 'battleStart') {
        applyBlock(u.idx, b, bi, 0);
      }
    })
  );

  const romanStage: Record<number, string> = { 1: 'I', 2: 'II', 3: 'III' };

  // "Activates when entering Burst Stage N" — fired at the moment the chain REACHES stage N, i.e.
  // when the gauge fills (N=1) or when the stage-(N-1) unit casts (N=2,3). Owner ruling 2026-08-13:
  // "entering Burst Stage X" means "the burst gauge is full and it is now time to activate burst X",
  // so the chain reads gauge full -> enter stage 1 -> any B1 activates -> enter stage 2 -> any B2
  // activates -> enter stage 3 -> any B3 activates -> enter Full Burst. Entry therefore leads the
  // stage-N CAST by the measured 30f chain gap, so a kit line keyed to it is live for that cast with
  // room to spare. (It was ALREADY live for it: this dispatch has always preceded the caster's own
  // burstCast blocks. The gain here is the 30f lead plus the stalled-chain entries below.)
  // NOT the same event as `stageCast` — that one fires when a stage-N burst is USED, one step later
  // in the chain ("when an ally uses a Burst Skill", carried by rupee-winter-shopper).
  const fireStageEnter = (newStage: 1 | 2 | 3, atFrame: number) => {
    units.forEach((u) =>
      u.blocks.forEach((b, bi) => {
        if (b.trigger.kind === 'stageEnter' && b.trigger.stage === newStage) {
          applyBlock(u.idx, b, bi, atFrame);
        }
      })
    );
  };

  // FB-entry emission (fullBurstEnter triggers + stored-hit releases + log) — extracted so it can be
  // deferred by FB_PRE_DELAY_FRAMES (the DEFAULT, 22f) OR fire inline at the B3 cast (`PREFB=off`).
  // fbEndFrame must already be set when this runs (the log reads it).
  const emitFbEnter = (atFrame: number) => {
    // LEADING marker, symmetric with 'fullBurstEnd': emitted BEFORE the fullBurstEnter triggers and
    // the stored-hit releases below, so a consumer partitioning the stream on [start, end) captures
    // the FB-entry damage (stored projectile releases) that belongs to this window. fbEndFrame is
    // already set by both callers (see the note above).
    if (onEvent) {
      onEvent({
        kind: 'fullBurstStart',
        frame: atFrame,
        sec: atFrame / FPS,
        endFrame: fbEndFrame,
      });
    }
    units.forEach((u) => fireTriggered(u, 'fullBurstEnter', atFrame));
    // release stored hits (e.g. Rapi:RH's attached projectiles exploding) AFTER enter-buffs so FB
    // auras apply to them; charges added this frame (from the stage-3 cast itself) wait for next FB.
    // NO skillGauge here: releases only ever happen DURING Full Burst, and burst gauge cannot be
    // generated during FB (owner ruling 2026-08-04) — the asymmetry with the attach hit is correct.
    for (const u of units) {
      for (const entry of u.storedHits.values()) {
        if (entry.freshFrame < atFrame) {
          entry.releasable += entry.fresh;
          entry.fresh = 0;
          entry.freshFrame = atFrame;
        }
        if (entry.releasable > 0) {
          dealDamage(u, entry.atkPct * entry.releasable, atFrame, {
            crit: entry.critRoll || DOT_CRIT || XCRIT.has(u.char.slug),
            core: entry.coreRate != null || XCORE.has(u.char.slug),
            coreOverride: entry.coreRate,
            charge: false,
            category: entry.category,
            srcSlot: entry.srcSlot,
            distributed: entry.distributed,
            sustained: entry.sustained,
            sequential: entry.sequential,
            trueFlavor: entry.trueFlavor,
            noRange: true,
            projFlavor: entry.projFlavor,
          });
          entry.releasable = 0;
        }
      }
    }
    rotationLog.push(
      `${(atFrame / FPS).toFixed(1)}s  FULL BURST (until ${(fbEndFrame / FPS).toFixed(1)}s)`
    );
  };

  for (let frame = 0; frame < totalFrames; frame++) {
    // PREFB: a deferred full-burst start fires here, FB_PRE_DELAY_FRAMES after the B3 cast. This is
    // the DEFAULT path (22f); `PREFB=off` sets the delay to 0 and the start fires inline instead.
    if (pendingFbStartFrame >= 0 && frame >= pendingFbStartFrame) {
      fbEndFrame =
        frame + FULL_BURST_FRAMES + Math.round(pendingFbStartExtendSec * FPS);
      pendingFbStartExtendSec = 0;
      fullBursts++;
      emitFbEnter(frame);
      pendingFbStartFrame = -1;
    }

    // manualAttacks test hook (v1 has no incoming-damage model)
    const attackedUnits = manualAttacksByFrame.get(frame);
    if (attackedUnits) {
      for (const uidx of attackedUnits) {
        recordAttack(units[uidx], frame);
      }
    }

    // ---- delayed block effects (Block.delaySec) ----
    // Resolved at the TOP of the frame, before any damage is dealt this frame, so a buff whose
    // landing frame is F is live for all of frame F (the same convention the interval blocks
    // below use). FIFO within a frame: entries keep their scheduling order.
    if (
      pendingBlocks.length > 0 &&
      pendingBlocks.some((p) => frame >= p.resolveFrame)
    ) {
      for (const p of pendingBlocks) {
        if (frame >= p.resolveFrame) {
          applyBlockEffects(
            p.ownerIdx,
            p.block,
            p.bKey,
            p.activations,
            p.phase,
            frame
          );
        }
      }
      pendingBlocks = pendingBlocks.filter((p) => frame < p.resolveFrame);
    }

    // ---- self-status lapses (selfStatusEnd) ----
    // The window is open while expiry > frame (the requiresSelfStatus gate), so it lapses AT its
    // expiry frame; resolved at the top of the frame like the delayed blocks above, so whatever
    // the trigger grants is live for all of this frame. Same-frame order: a re-application that
    // runs BEFORE this point on the lapse frame (a delayed block landing above, a pre-FB
    // fullBurstEnter block) extends the window and suppresses the fire; one that runs AFTER it
    // (interval blocks, burst casts, shot triggers) fires the end block first, then re-opens.
    for (const sb of selfStatusEndBlocks) {
      if (units[sb.unitIdx].selfStatuses.get(sb.name) === frame) {
        applyBlock(sb.unitIdx, sb.block, sb.bi, frame);
      }
    }

    const fbActive = fbEndFrame > frame;
    if (fbActive) {
      fbFrames++;
    }
    if (stage === 0 && !fbActive && gauge < 100) {
      gaugeBuildFrames++;
    }

    // ---- internal-cooldown ('interval') skills ----
    for (const ib of intervalBlocks) {
      const reductionSec = stat(
        units[ib.unitIdx],
        'skillCooldownReductionSec',
        frame
      );
      const reductionFrames = Math.max(0, Math.round(reductionSec * FPS));
      const effectivePeriod = Math.max(1, ib.basePeriod - reductionFrames);
      if (frame - ib.lastFireFrame >= effectivePeriod) {
        applyBlock(ib.unitIdx, ib.block, ib.bi, frame);
        ib.lastFireFrame = frame;
      }
    }

    // ---- full burst end ----
    if (fbEndFrame === frame) {
      if (onEvent) {
        onEvent({ kind: 'fullBurstEnd', frame, sec: frame / FPS });
      }
      units.forEach((u) => fireTriggered(u, 'fullBurstEnd', frame));
      // units that sat this rotation out accrue a missed-burst stack (MP)
      units.forEach((u) => {
        if (!rotationCasters.includes(u.idx)) {
          u.fbMissedSinceBurst++;
        }
      });
      rotationCasters = [];
      stage = 0;
      // There is NO post-FB chain-open lock (owner ruling 2026-08-04, overturning the
      // 2026-07-13 run-I bar-anatomy read): generation is locked during FB and unlocks
      // IMMEDIATELY when FB ends; the chain opens the moment the refilled gauge is full.
      // The old "chain glow at FB-end +3.0s" observation was natural refill-from-zero —
      // good teams take ~3-4s to rebuild the bar — compounded by a video-offset confound
      // (the recordings start before the 3:00 clock; fight time ≠ video time).
      // ENV.ROTMODEL='floor': opt-in A/B arm restoring the old fixed 150f post-FB block
      // (kept for comparisons against pre-2026-08-04 boards). Default = no block.
      chainBlockedUntil =
        ENV.ROTMODEL === 'floor' ? frame + POST_FB_CHAIN_DELAY_FRAMES : frame;
    }

    // ---- burst rotation ----
    // the gauge only builds OUTSIDE full burst; during FB it is locked
    // gauge accrues via shotGauge() on each pull (see firePull)
    if (stageGapFrames > 0) {
      stageGapFrames--;
    }
    // cfg.disableBursts — the fight is played with bursting turned OFF. Guarding the CHAIN
    // OPENER (rather than the cast site) is what keeps this to a single condition: stage never
    // leaves 0, so every downstream burst path — cast selection, stage advance, Full Burst — is
    // unreachable by construction. The gauge keeps filling and clamps at 100 (addGauge), sitting
    // pinned exactly as it does in a real fight where the player never presses.
    if (
      !fbActive &&
      stage === 0 &&
      gauge >= 100 &&
      frame >= chainBlockedUntil &&
      !cfg.disableBursts
    ) {
      gauge = 0; // the chain consumes the gauge (refill required if it collapses)
      stage = 1;
      stageExpireFrame = Infinity;
      stageGapFrames = PRE_B1_GAP_FRAMES; // measured 30f between gauge-full and B1 (default 0 = fire immediately)
      fireStageEnter(1, frame); // the gauge filling IS entry to stage 1
    }
    if (
      !fbActive &&
      pendingFbStartFrame < 0 &&
      stage >= 2 &&
      frame >= stageExpireFrame
    ) {
      rotationLog.push(
        `${(frame / FPS).toFixed(1)}s  CHAIN EXPIRED at stage ${stage} (refill)`
      );
      stage = 0;
      stageExpireFrame = Infinity;
      // A "Full Burst Duration ▲ N sec" granted by a stage ENTRY belongs to the Full Burst that
      // entry was leading to. If the chain dies before reaching one, there is no window to extend
      // and the grant dies with it — otherwise the pending pool carries it onto a LATER Full Burst
      // and stacks with that window's own grant (soda-twinkling-bunny read FB durations
      // [15,20,20,20] instead of [15,15,15,15]: three windows absorbing two +5s grants each).
      // Correct under BOTH readings of the stalled-entry question — an extension for a Full Burst
      // that never happened cannot belong to a different one.
      // ⚑ ASSUMPTION ON RECORD: this treats anything pending at expiry as belonging to the dead
      // chain. True for every carrier today (only stage-entry grants ever sit here unconsumed; a
      // B3's own burstCast grant resolves same-frame via the fbEndFrame > frame path). A FUTURE
      // fullBurstExtend on a non-chain trigger (interval / hitCount) granted outside Full Burst
      // would be silently dropped by the next expiry — revisit here if one is ever added.
      pendingFbExtendSec = 0;
    }
    // Burst casts are BLOCKED while the boss is off-screen during a range transition
    // (user, 2026-07-13): if a transition lands mid-chain, the next cast waits out the
    // ~1s unhittable window. This is the real source of knife-edge full-burst-count
    // variance between otherwise identical runs — a chain-vs-transition collision
    // depends on the boss's timing jitter. The stage window keeps ticking while blocked.
    if (
      !fbActive &&
      pendingFbStartFrame < 0 &&
      stage >= 1 &&
      stageGapFrames === 0 &&
      !bossUnhittable(frame)
    ) {
      const want = romanStage[stage];
      const fillsStage = (u: UnitState) => {
        // Forced non-Λ units (rank-builder controls) ONLY fill their forced stage.
        // This also suppresses extraStages / Combat-Assist eligibility for the unit.
        if (u.forceStage !== null) {
          return u.forceStage === stage;
        }
        // Λ units default to all-stage eligible; if one has been pinned
        // (lambdaStage), it only fills that stage.
        if (u.char.burst === 'Λ') {
          return u.lambdaStage === null || u.lambdaStage === stage;
        }
        return u.char.burst === want || u.extraStages.has(stage);
      };
      // syncWithFocus gate (Mast in the DPS-chart Hyper Carry frameworks): a gated
      // unit may only take its stage while the focus/tested unit is itself off cooldown
      // and about to complete the chain — so Mast bursts iff the tested B3 does this
      // rotation, never coincidentally alongside a Helm-completed chain. AND she sits
      // out the full burst after every 3rd of her bursts (Mast's Hangover cycle): when
      // this stage's focus burst would be the 4th/8th/… she skips it (Crown fills in).
      const gatePasses = (u: UnitState) => {
        if (u.burstGate === 'syncWithFocus') {
          return (
            units[focusIdx].burstCdFrames === 0 &&
            (focusBurstCount + 1) % 4 !== 0
          );
        }
        // everyOther (Solo framework): a gated unit never takes stage 3 twice in a
        // row — it sits out the full burst right after one it cast, letting the
        // next stage-filling unit (the no-op B3) alternate in.
        if (u.burstGate === 'everyOther' && stage === 3) {
          return lastStage3Caster !== u.idx;
        }
        return true;
      };
      const eligible = (u: UnitState) =>
        u.burstCdFrames === 0 && fillsStage(u) && gatePasses(u);
      // burst-order overrides: a pending burstFirst unit (Prika duet opener) outranks
      // everything; then max-MP priority (Maiden, opt-in for manual-play comps); then
      // FIRST-READY WITH WAITING: inside a timed stage window the chain waits for the
      // stage-filling unit whose cooldown ends SOONEST (tie → leftmost), then fires when it
      // is ready — matching real auto, which casts with whichever burst comes up first.
      // (Owner ruling 2026-07-21: first-ready is truer to form than the old strict-leftmost
      // wait. For equal-CD B3s this GUARANTEES clean alternation — "earliest-ready" always
      // picks the longest-waiting one, a natural round-robin — whereas strict-leftmost let the
      // leftmost slot MONOPOLIZE (e.g. two 40s B3s where leftmost fits the window every cycle →
      // it casts all of them, the other never bursts). GRADED-BOARD-NEUTRAL (regression
      // byte-identical, board-read ratios unchanged); it moves only UNGRADED comps, and toward
      // faithful (measured on a 40-team random battery: ~1/3 differ, all first-ready correcting
      // a leftmost monopoly/skip). `B3_LEFTMOST` env restores the old pick. Bench-B3 exclusion
      // still holds: a 3rd same-CD B3 whose cooldown can't fit the short window is a non-candidate
      // either way (2026-07-13 maiden-ice-rose ruling). Round-robin was tried + rejected earlier:
      // bench B3s cast where real fights never pick them — first-ready does NOT do that (a bench
      // B3 that never becomes earliest-ready-and-in-window never casts).
      const inWindow = stage >= 2 && stageExpireFrame !== Infinity;
      // A unit fills a live chain the moment it is OFF COOLDOWN — owner ruling 2026-08-13. A Burst
      // III that comes off cooldown 5s into a 10s chain gets pressed; there is no separate horizon
      // past which a ready unit is refused.
      //
      // ⚠ THE RESERVE HORIZON WAS DELETED HERE, and it is worth knowing why before reintroducing
      // one. It answered "is this unit worth WAITING for?" — DECISIONS 2026-07-21 calibrated it to
      // 120f because a 600f horizon let a far-out Burst III be reserved as the window-maker and
      // waited for, double-casting the leftmost of two alternating 40s B3s
      // (sakura-bloom-in-summer 6/4 vs the footage's 5/5). Under this rule that question can no
      // longer arise: a not-ready unit never casts (the cast below requires burstCdFrames === 0),
      // so admitting or refusing it as a candidate has NO observable consequence. Verified by
      // deleting the clause outright — every graded FB count, every damage total and every probe
      // comp's rotation were byte-identical at horizons of 1f, 120f and 600f, on both the default
      // first-ready path and the legacy B3_LEFTMOST one. Keeping a calibrated-looking constant that
      // cannot move anything is worse than removing it: it invites re-tuning that does nothing.
      const windowFits = (u: UnitState) =>
        fillsStage(u) && gatePasses(u) && u.burstCdFrames === 0;
      const next = inWindow
        ? ENV.B3_LEFTMOST
          ? units.find(windowFits)
          : units
              .filter(windowFits)
              .reduce<UnitState | undefined>(
                (best, u) =>
                  !best || u.burstCdFrames < best.burstCdFrames ? u : best,
                undefined
              )
        : units.find(eligible);
      const cand =
        units.find((u) => u.burstFirstPending && eligible(u)) ??
        units.find(
          (u) =>
            u.mpPriority && u.fbMissedSinceBurst >= u.mpThreshold && eligible(u)
        ) ??
        (next && next.burstCdFrames === 0 ? next : undefined);
      if (cand) {
        if (ENV.DBG_CD) {
          console.log(
            `[cd] t=${(frame / FPS).toFixed(2)} stage=${stage} cast=${cand.char.slug} cdWas=${cand.burstCdFrames} cdSec=${cand.char.burstCooldownSec}`
          );
        }
        cand.burstFirstPending = false;
        cand.burstCasts++;
        cand.lastBurstCastFrame = frame;
        cand.lastBurstCastStage = stage;
        cand.burstCdFrames = Math.round(cand.char.burstCooldownSec * FPS);
        rotationCasters.push(cand.idx);
        rotationLog.push(
          `${(frame / FPS).toFixed(1)}s  B${want} ${cand.char.name}`
        );
        if (onEvent) {
          onEvent({
            kind: 'burstCast',
            frame,
            sec: frame / FPS,
            unitIdx: cand.idx,
            slug: cand.char.slug,
            stage,
          });
        }
        const castStage = stage;
        // PER-UNIT BURST TIMING (video-measured 2026-07-13, U10): most nukes land with
        // FB active (frame-0 rule: +50% FB, entry auras, same-cast stage buffs — e.g.
        // rapi-RH, validated across five fights). Units flagged burstSnapshotsPreFb
        // (cinderella, via her e3 focus video) resolve their burst damage BEFORE full
        // burst and same-frame stage buffs register — the JP/einkk use-time snapshot.
        if (cand.burstSnapshotsPreFb) {
          cand.blocks.forEach((b, bi) => {
            if (
              b.trigger.kind === 'burstCast' &&
              (b.trigger.stage ?? castStage) === castStage
            ) {
              applyBlock(cand.idx, b, bi, frame);
            }
          });
        }
        if (stage === 3) {
          gauge = 0;
          lastStage3Caster = cand.idx;
          if (cand.idx === focusIdx) {
            focusBurstCount++;
          }
          if (FB_PRE_DELAY_FRAMES > 0) {
            // defer FB start by 22f (PREFB): schedule; fbEndFrame/fullBursts/enter fire later.
            // The extension snapshot is taken BELOW, after this cast's own blocks have run.
            pendingFbStartFrame = frame + FB_PRE_DELAY_FRAMES;
          } else {
            fbEndFrame =
              frame + FULL_BURST_FRAMES + Math.round(pendingFbExtendSec * FPS);
            pendingFbExtendSec = 0;
            fullBursts++;
          }
        }
        // "when an ally USES a Burst Skill" — a stage-N burst was cast by anyone. Distinct from
        // `stageEnter`, which fires one chain step EARLIER (see fireStageEnter above).
        units.forEach((u) =>
          u.blocks.forEach((b, bi) => {
            if (
              b.trigger.kind === 'stageCast' &&
              b.trigger.stage === castStage
            ) {
              applyBlock(u.idx, b, bi, frame);
            }
          })
        );
        // Burst-cast blocks resolve BEFORE full-burst-entry triggers (measured, test
        // battery 2 test 2, 2026-07-13): cinderella's nuke popup carried trina's
        // cast-granted attack damage but NOT anis-star's full-burst-entry aura (neither
        // its flat-ATK grant nor its attack damage) — with the aura the prediction is
        // 34-49% hot, without it the match is 0.99 on two separate casts. One physical
        // rule covers this and the noFb exemption: at the B3-cast instant Full Burst
        // has not begun, so the +50% major and every "during Full Burst" buff are
        // equally absent from cast-instant burst damage. Stored-hit releases stay
        // AFTER the entry triggers (they detonate inside the window and keep auras).
        if (!cand.burstSnapshotsPreFb) {
          cand.blocks.forEach((b, bi) => {
            if (
              b.trigger.kind === 'burstCast' &&
              (b.trigger.stage ?? castStage) === castStage
            ) {
              applyBlock(cand.idx, b, bi, frame);
            }
          });
        }
        // PREFB only — snapshot the Full-Burst extension AFTER this cast's stageCast/burstCast
        // blocks have contributed (2026-07-22). A "Full Burst Duration ▲ N sec" granted by the very
        // cast that opens the window belongs to THAT window; taking the snapshot before the blocks
        // ran pushed every extension onto the NEXT full burst, so the first FB of a fight ran the
        // bare 10s and each later one carried the previous cast's value. Invisible while the grant
        // is a constant, but a per-FB error once it is state-gated (soda-twinkling-bunny's datamined
        // ladder: +2s at ≥10 Golden Chips, +5s cumulative at ≥20). Also corrects modernia (+5) and
        // isabel (−5), where landing on the wrong window is actively wrong.
        // The non-PREFB branch above needs no equivalent: it sets fbEndFrame first, so the
        // fullBurstExtend handler's `fbEndFrame > frame` path already extends the live window.
        if (castStage === 3 && FB_PRE_DELAY_FRAMES > 0) {
          pendingFbStartExtendSec = pendingFbExtendSec;
          pendingFbExtendSec = 0;
        }
        // FB entry is DEFERRED by default (FB_PRE_DELAY_FRAMES 22f) — the scheduled block in the
        // frame loop calls emitFbEnter() that many frames later. This inline branch is the
        // `PREFB=off` path only, which is what the `=== 0` guard below says.
        if (castStage === 3 && FB_PRE_DELAY_FRAMES === 0) {
          emitFbEnter(frame);
        }
        cand.fbMissedSinceBurst = 0; // MP spent (blocks above already read it)
        if (castStage !== 3) {
          // "Re-enters Burst Stage N": hold the stage so a second eligible unit
          // can also cast this rotation (Tia + Anis:Star pairing)
          const reenters = cand.blocks.some(
            (b) =>
              b.trigger.kind === 'burstCast' &&
              (b.trigger.stage ?? castStage) === castStage &&
              b.effects.some(
                (e) => e.kind === 'reenterStage' && e.stage === castStage
              )
          );
          const chainGap = rng
            ? STAGE_CAST_GAP_FRAMES + Math.round((rng() - 0.5) * 18)
            : STAGE_CAST_GAP_FRAMES;
          if (
            reenters &&
            units.some((u) => u.idx !== cand.idx && eligible(u))
          ) {
            stageGapFrames = chainGap; // stage stays; next pick is another unit
          } else {
            stage = (stage + 1) as 1 | 2 | 3;
            stageGapFrames = chainGap;
            stageExpireFrame = frame + CHAIN_TIMEOUT_FRAMES;
            // this cast is what ADVANCED the chain, so it is also the entry to the next stage —
            // one chainGap (30f) ahead of the unit that will cast there
            fireStageEnter(stage, frame);
          }
        }
      } else {
        stallFrames++;
      }
    }

    // Effective reload frames: honours reloadTimeClamp (seconds) or reloadSpeedClamp (%),
    // each overriding additive reloadSpeedPct buffs when active.
    const effectiveReloadFrames = (
      u: UnitState,
      baseFrames: number,
      frame: number
    ) => {
      const timeClamp = clampStat(u, 'reloadTimeClamp', frame);
      if (timeClamp !== undefined) {
        return Math.max(1, Math.round(timeClamp * FPS));
      }
      const speedClamp = clampStat(u, 'reloadSpeedClamp', frame);
      const pct =
        speedClamp !== undefined
          ? speedClamp
          : stat(u, 'reloadSpeedPct', frame);
      return reloadFramesNeeded(baseFrames, pct);
    };

    // ---- boss unhittable windows (range transitions) ----
    const unhittable = bossUnhittable(frame);
    if (unhittable && transitionFrames.includes(frame)) {
      // window start: fast reloaders (effective reload <= 1s) snap-refill their mag
      for (const u of units) {
        const effReload = effectiveReloadFrames(
          u,
          u.char.reloadFrames ?? 0,
          frame
        );
        if (effReload <= FPS && !u.reloading) {
          u.ammo = maxAmmo(u, frame);
          u.magIndex++;
          if (onEvent) {
            onEvent({
              kind: 'reload',
              frame,
              sec: frame / FPS,
              unitIdx: u.idx,
              slug: u.char.slug,
              cause: 'transitionSnap',
              magIndex: u.magIndex,
            });
          }
          stripReloadBuffs(u, frame); // transition snap-refill is a reload-to-max (downtime reload fiction)
          u.primed = false; // snap-refill is a reload-to-max → re-charge before the next dump
        }
      }
    }

    // ---- per-unit weapon FSM ----
    for (const u of units) {
      // Fight-start deploy delay: no firing/charging/reloading/gauge for the first FIGHT_DELAY_FRAMES
      // (measured — first bullet lands ~1s after the 3:00 timer). MG spin stays at rest (idle). Default
      // 0 → this never triggers. burstCd/gauge are 0 at fight start, so gating the whole body is safe.
      if (frame < FIGHT_DELAY_FRAMES) {
        u.mgIdleFrames++;
        continue;
      }
      if (u.burstCdFrames > 0) {
        u.burstCdFrames--;
      }

      if (u.swap && frame >= u.swap.untilFrame) {
        const wasFlavorSwap = u.swap.sameWeapon; // same-weapon flavor swap → no free reload on exit either;
        // a REAL weapon change hands the base weapon back with a FULL magazine (owner ruling 2026-08-12,
        // takina: "when the swap ends she returns to the sniper with its magazine restored to full").
        // SCOPE: this is the TIMED expiry path only. The uses-based `maxShots` exit (see firePull)
        // deliberately runs no refill — maxwell's override documents resuming her base weapon empty
        // and paying one reload per window — so the two exits differ ON PURPOSE, not by omission.
        u.swap = null;
        if (!wasFlavorSwap) {
          u.ammo = maxAmmo(u, frame);
        }
        u.chargeProgress = 0;
        u.primed = false; // leaving a weapon-swap re-arms the once-per-mag prime (magDumpRof)
      }

      if (frame < u.stunnedUntilFrame) {
        u.mgIdleFrames++; // MG spin winds down while stunned (decay applied on resume)
        continue;
      }

      if (u.reloading) {
        u.mgIdleFrames++; // spin winds down during the reload (decay applied on resume)
        u.reloadProgress += 1;
        if (
          u.reloadProgress >=
          effectiveReloadFrames(u, u.char.reloadFrames, frame)
        ) {
          u.reloading = false;
          u.reloadProgress = 0;
          u.ammo = maxAmmo(u, frame);
          u.magIndex++;
          if (onEvent) {
            onEvent({
              kind: 'reload',
              frame,
              sec: frame / FPS,
              unitIdx: u.idx,
              slug: u.char.slug,
              cause: 'magazine',
              magIndex: u.magIndex,
            });
          }
          stripReloadBuffs(u, frame); // reload-to-max: drop removeOnReload buffs (cinderella's CS toggle)
          u.primed = false; // reloaded to max → next mag re-charges before the dump (magDumpRof)
        }
        continue;
      }

      // boss unhittable (range transition): hold fire; in-progress reloads
      // (handled above) still advance through the window
      if (unhittable) {
        u.mgIdleFrames++;
        continue;
      }

      const unlimited = sum(u.buffs, 'unlimitedAmmo', frame) > 0;

      const chargeFrames = u.swap?.chargeFrames ?? u.char.chargeFrames;
      if (chargeFrames > 0) {
        // RL/SR (or swapped charge weapon): charge → fire full-charge shot → recharge.
        // Standard SRs insert a bolt-cycle recovery (not charge-speed-scaled) after
        // each shot; swap states and noBoltRecovery units are exempt.
        if (u.magDumpRof && u.primed) {
          // DUMP PHASE (cinderella, opt-in): one charge PRIMED the mag; now autofire the whole
          // magazine at the datamined rate_of_fire WITHOUT recharging. Charge Speed does NOT
          // shorten the dump cadence — the rof is the fixed autofire rate (CS only shortens the
          // once-per-mag prime, below). firePull consumes ammo and, on the last round, flips
          // `reloading` → the reload-to-max clears `primed` so the next mag charges once again.
          u.chargeProgress += 1;
          if (u.chargeProgress >= u.magDumpRofFrames) {
            u.chargeProgress = 0;
            firePull(u, frame, true, unlimited); // every dumped rocket is a full-charge shot
          }
        } else if (u.boltRecoveryFrames > 0) {
          u.boltRecoveryFrames--;
        } else {
          // Charge Speed is SUBTRACTIVE on charge time (decoded game data + einkk:
          // effective time = base x (1 - sumCS), floored at 1 frame; StatChargeTime is
          // a negative % on charge TIME). Excess past 100% does nothing except for kits
          // with an explicit conversion (Red Hood S1). Evaluated live each frame so CS
          // buffs mid-charge shorten the remaining charge.
          u.chargeProgress += 1;
          // Swap states with an explicit cadence are fire-rate-gated (decoded: Red Wolf
          // rate_of_fire 200rpm; eunhwa/nayuta/maxwell cycles hand-measured) — charge
          // speed does not shorten them.
          //
          // NEGATIVE sums are legal and mean a SLOWER charge — "Charge Speed ▼ X%" downside
          // kit lines (emilia's burst pays ▼300% for its nuke, i.e. a 4x longer charge). The
          // subtractive formula already extends to them with no special case, so the old
          // `Math.max(0, …)` floor did not protect anything, it just made a real downside
          // unrepresentable (and therefore silently OVER-credited every carrier). The three
          // failure modes it might have guarded are all impossible here, and
          // scripts/tests/engine/negative-charge-speed.test.ts pins each: `cs` is only ever
          // used as `1 - cs/100` (no division), `Math.max(1, …)` below already floors the
          // result at one frame and a negative `cs` only makes the product LARGER, and the
          // charge advances one frame per simulated frame against a value that is merely
          // compared — so a bigger `needed` means fewer shots, never a loop. No artificial
          // lower bound is imposed: an absurd debuff simply yields a charge longer than the
          // fight, which is the faithful outcome.
          // The UPPER clamp is a real rule and stays.
          let needed: number;
          if (u.swap?.chargeTimeClampFrames != null) {
            // Weapon-swap "charge time fixed at X sec" is pre-converted to frames.
            needed = u.swap.chargeTimeClampFrames;
          } else {
            const chargeTimeClamp = clampStat(u, 'chargeTimeClamp', frame);
            if (chargeTimeClamp !== undefined) {
              // "Charge time is fixed at X sec" — override the subtractive charge-speed stack.
              needed = Math.max(1, Math.round(chargeTimeClamp * FPS));
            } else {
              const cs =
                u.swap?.chargeFrames != null
                  ? 0
                  : Math.min(100, stat(u, 'chargeSpeedPct', frame));
              needed = Math.max(1, Math.round(chargeFrames * (1 - cs / 100)));
            }
          }
          if (u.chargeProgress >= needed) {
            u.chargeProgress = 0;
            if (u.magDumpRof) {
              // PRIME COMPLETE: enter the dump phase and fire the first rocket of the mag.
              u.primed = true;
              firePull(u, frame, true, unlimited);
            } else {
              firePull(u, frame, true, unlimited);
              // Release latency applies to ALL release-fired charge weapons (SR + RL). New-style
              // AUTOFIRE units (datamined input_type === 'DOWN_Charge') are exempt — resolved from
              // the weapon table, not per-unit flags. charFixes.noBoltRecovery is a dormant manual
              // hand-tune hook (no active override sets it today); swaps exempt too.
              if (
                (u.char.weapon === 'SR' || u.char.weapon === 'RL') &&
                !u.swap &&
                !u.noBoltRecovery &&
                !isAutofireCharge(u.char)
              ) {
                u.boltRecoveryFrames = SR_BOLT_RECOVERY_FRAMES;
              }
            }
          }
        }
      } else if (u.char.weapon === 'MG' && !swapLeavesMgLadder(u.swap)) {
        if (u.mgIdleFrames > 0) {
          // wind-down: retrace the ladder at MG_WINDDOWN_DECAY x after the grace period
          const lost =
            MG_WINDDOWN_DECAY *
            Math.max(0, u.mgIdleFrames - MG_WINDDOWN_GRACE_FRAMES);
          if (lost > 0) {
            const pos = Math.max(
              0,
              MG_LADDER_CUM[Math.min(u.mgRampRound, MG_RAMP_INTERVALS.length)] -
                lost
            );
            let round = 0;
            while (
              round < MG_RAMP_INTERVALS.length &&
              MG_LADDER_CUM[round + 1] <= pos
            ) {
              round++;
            }
            u.mgRampRound = round;
            u.mgCooldown = 0;
          }
          u.mgIdleFrames = 0;
        }
        // Measured wind-up ladder: round n+1 lands MG_RAMP_INTERVALS[n] frames after
        // round n (then 1/frame at steady state). Attack-speed compresses the ladder.
        const speedMult =
          1 +
          (stat(u, 'attackSpeedPct', frame) + stat(u, 'fireRatePct', frame)) /
            100;
        u.mgCooldown -= speedMult;
        while (u.mgCooldown <= 0 && !u.reloading) {
          // one belt round; a "pull" (damage event) lands every hitsPerShot rounds
          u.fireAcc += 1;
          if (u.fireAcc >= u.char.hitsPerShot) {
            u.fireAcc -= u.char.hitsPerShot;
            firePull(u, frame, false, unlimited);
          }
          const iv =
            u.mgRampRound < MG_RAMP_INTERVALS.length
              ? MG_RAMP_INTERVALS[u.mgRampRound]
              : 1;
          u.mgRampRound++;
          u.mgCooldown += iv;
        }
      } else {
        const speedMult =
          1 +
          (stat(u, 'attackSpeedPct', frame) + stat(u, 'fireRatePct', frame)) /
            100;
        // During a weapon swap the swap's OWN cadence governs (moran: 24/s vs base AR 12/s):
        // explicit swap pullsPerSec wins; else, for a SAME-WEAPON swap (the resolved swap
        // weapon class equals the unit's own — covers both an omitted `weapon` field and one
        // that redundantly restates the unit's own class), fall back to the unit's own measured
        // pullsPerSec (charFixes) before the weapon-class default — a same-weapon swap cannot
        // change how fast the gun fires. A different-weapon swap keeps falling straight to the
        // swap weapon's class default, unchanged.
        const swapWeapon = u.swap?.weapon ?? u.char.weapon;
        const basePps = u.swap
          ? (u.swap.pullsPerSec ??
            (swapWeapon === u.char.weapon ? u.pullsPerSec : undefined) ??
            PULLS_PER_SEC[swapWeapon])
          : (u.pullsPerSec ?? PULLS_PER_SEC[u.char.weapon]);
        const rate = (basePps ?? 4) / FPS;
        u.fireAcc += rate * speedMult;
        while (u.fireAcc >= 1 && !u.reloading) {
          u.fireAcc -= 1;
          firePull(u, frame, false, unlimited);
        }
      }
    }

    // ---- in-FB instant stored-hit release: a rocket that ATTACHES during Full Burst
    // detonates immediately in the same window (RRH), instead of only batch-releasing at the
    // next FB start. Per-entry `instantInFb` (RRH S2 explosion) drives it permanently;
    // ENV.XINSTEXPL forces it on for experiments. Same core/flavor treatment as the FB-start batch;
    // same NO-skillGauge rule (in-FB releases cannot generate burst gauge, owner ruling 2026-08-04). ----
    if (fbEndFrame > frame) {
      for (const u of units) {
        const envForce = XINSTEXPL.has(u.char.slug);
        for (const entry of u.storedHits.values()) {
          if (!envForce && !entry.instantInFb) {
            continue;
          }
          if (entry.freshFrame < frame) {
            entry.releasable += entry.fresh;
            entry.fresh = 0;
            entry.freshFrame = frame;
          }
          if (entry.releasable > 0) {
            dealDamage(u, entry.atkPct * entry.releasable, frame, {
              crit: entry.critRoll || DOT_CRIT || XCRIT.has(u.char.slug),
              core: entry.coreRate != null || XCORE.has(u.char.slug),
              coreOverride: entry.coreRate,
              charge: false,
              category: entry.category,
              srcSlot: entry.srcSlot,
              distributed: entry.distributed,
              sustained: entry.sustained,
              sequential: entry.sequential,
              trueFlavor: entry.trueFlavor,
              noRange: true,
              projFlavor: entry.projFlavor,
            });
            entry.releasable = 0;
          }
        }
      }
    }

    // ---- flighted skill hits (flatDamage delaySec) — resolve at landing state ----
    for (let i = pendingHits.length - 1; i >= 0; i--) {
      const p = pendingHits[i];
      if (frame >= p.resolveFrame) {
        const landingGaugeHits = p.gaugeHits ?? 1;
        for (let g = 0; g < landingGaugeHits; g++) {
          skillGauge(units[p.ownerIdx], frame); // gauge at landing (locked in-FB as usual)
        }
        dealDamage(units[p.ownerIdx], p.atkPct, frame, {
          crit: p.crit,
          core: p.core,
          // a delayed full-charge cannon shot (snow-white) routes through the charge bucket, keeps
          // its pierce tag, and gets the +30% range bonus; ordinary riders keep charge:false/noRange:true.
          charge: p.charge === true,
          chargeMultPct: p.chargeMultPct,
          pierceActive: p.pierce === true || undefined,
          noRange: !p.rangeOk,
          category: p.category,
          srcSlot: p.srcSlot,
          distributed: p.distributed,
          sustained: p.sustained,
          sequential: p.sequential,
          trueFlavor: p.trueFlavor,
          burstDesc: p.burstDesc,
          projFlavor: p.projFlavor,
        });
        pendingHits.splice(i, 1);
      }
    }

    // ---- dots ----
    for (const d of dots) {
      if (frame === d.nextTickFrame && frame <= d.endFrame) {
        skillGauge(units[d.ownerIdx], frame); // dot ticks generate (wiki3: Haran 290/tick)
        // live resource-scaled DoT: this tick's atkPct tracks the owner's pool (mihara Ensnaring)
        const tickAtkPct = d.perResource
          ? (units[d.ownerIdx].resources.get(d.perResource.name) ?? 0) *
            d.perResource.mult
          : d.atkPct;
        dealDamage(units[d.ownerIdx], tickAtkPct, frame, {
          crit: d.crit ?? (DOT_CRIT || XCRIT.has(units[d.ownerIdx].char.slug)),
          core: XCORE.has(units[d.ownerIdx].char.slug),
          charge: false,
          category: d.category,
          srcSlot: d.srcSlot,
          distributed: d.distributed,
          sustained: d.sustained,
          sequential: d.sequential,
          trueFlavor: d.trueFlavor,
          noRange: true,
          noFb: d.noFb,
          projFlavor: d.projFlavor,
        });
        d.nextTickFrame += d.intervalFrames;
      }
    }

    // ---- heal-over-time recovery ticks ----
    for (let i = recoveryEmitters.length - 1; i >= 0; i--) {
      const em = recoveryEmitters[i];
      if (frame === em.nextTickFrame) {
        for (const idx of em.targetIdxs) {
          fireRecovery(idx, frame);
        }
        em.ticksRemaining--;
        em.nextTickFrame += em.intervalFrames;
        if (em.ticksRemaining <= 0) {
          recoveryEmitters.splice(i, 1);
        }
      }
    }
  }

  function firePull(
    u: UnitState,
    frame: number,
    charged: boolean,
    unlimited: boolean
  ) {
    const band = bandAt(frame);
    // Effective SG pellet count (base `hitsPerShot` + any live `pelletCountFlat` buff). Extra pellets
    // take the SAME per-pellet landing cone as the base; each pellet carries 1/base of the shot, so the
    // DAMAGE fraction divides landed pellets by BASE — eff>base genuinely adds spray output, and it is
    // byte-identical when eff===base (every non-carrier). GAUGE is capped at base pellets: a "+N pellets"
    // buff does NOT pump per-trigger burst energy (datamine is per-trigger; preserves measured-exact FB
    // counts). See docs/handoffs/2026-07-21-a4-pellet-count-prereg.md.
    // For a weapon:'SG' swap the base is the SWAP weapon's own pellet count (k: 10); for every other
    // case (no swap, or a non-SG swap) this is the char's hitsPerShot exactly as before.
    const sgBase = sgPelletBase(u);
    const sgEff = effectivePellets(u, frame);
    // per-pellet landing mean → { dmg: landed/base over `sgEff` pellets, gauge: base-capped landed/base }.
    // For sgEff===sgBase this draws exactly `sgBase` Bernoulli(mean) — identical rng sequence & return
    // to the pre-primitive `k / hitsPerShot`.
    const sgLandFromMean = (mean: number): { dmg: number; gauge: number } => {
      if (!rng) {
        return { dmg: (mean * sgEff) / sgBase, gauge: mean };
      }
      let k = 0;
      let kBase = 0;
      const full = Math.floor(sgEff);
      for (let i = 0; i < full; i++) {
        if (rng() < mean) {
          k++;
          if (i < sgBase) {
            kBase++;
          }
        }
      }
      const frac = sgEff - full;
      if (frac > 0 && rng() < frac * mean) {
        k++;
      } // fractional extra pellet (ramp); never counts toward gauge
      return { dmg: k / sgBase, gauge: Math.min(kBase, sgBase) / sgBase };
    };
    const bandSg: { dmg: number; gauge: number } = isSgSpray(u)
      ? UNIGEO !== 'off' && (cfg.bossPelletProfile ?? 'small') === 'small'
        ? // UNIGEO SG landing: ε × silhouette coverage of the HR-state aim circle (adds the
          // Hit-Rate landing term the live table lacks). Bernoulli per pellet under a seed.
          // UNIGEO_GAUGE=legacy (isolation knob, worktree A/B only): DAMAGE keeps the UNIGEO
          // landing, but the burst-gauge feed reverts to the LIVE engine's landing value (the
          // cone-path mean under the default CONE_DELTA; the deep-fallback table otherwise) so
          // gauge generation — and therefore rotation — behaves exactly as the UNIGEO=off
          // baseline. Localizes rotation drift to the landing→gauge coupling. Under a seed the
          // legacy gauge uses the expected mean directly (no extra rng draws).
          (() => {
            const hr = stat(u, 'hitRatePct', frame);
            const r = sgLandFromMean(unigeoSgLanding(band, hr));
            if (ENV.UNIGEO_GAUGE === 'legacy') {
              const sig = coneSigmaFor('SG', hr);
              const prof =
                cfg.bossPelletProfile === 'large'
                  ? 8
                  : cfg.bossPelletProfile === 'medium'
                    ? 1.3
                    : 1;
              const liveMean =
                CONE_DELTA && sig !== null
                  ? pelletLandFrac(BAND_SG_HIT_FRAC[band], sig, prof)
                  : SG_LANDING_BY_BAND[band];
              return { dmg: r.dmg, gauge: liveMean };
            }
            return r;
          })()
        : CONE_DELTA
          ? // δ-cone landing (implementation-plan §1.5): the SAME σ(hr) as the core path drives SG
            // landing — a centred Rayleigh overlap of the σ-cone with the boss body (δ negligible vs
            // the body radius, so landing stays centre-aimed). Bernoulli per pellet under a seed.
            (() => {
              const sig = coneSigmaFor('SG', stat(u, 'hitRatePct', frame))!;
              const prof =
                cfg.bossPelletProfile === 'large'
                  ? 8
                  : cfg.bossPelletProfile === 'medium'
                    ? 1.3
                    : 1;
              return sgLandFromMean(
                pelletLandFrac(BAND_SG_HIT_FRAC[band], sig, prof)
              );
            })()
          : PELLET_GAUSS
            ? // ⚑ center-weighted Gaussian cone (spec §2): landing = Rayleigh overlap of the σ-cone with
              // the boss body; each pellet lands ~Bernoulli(mean) under a seed, else the expected mean.
              (() => {
                const sig = pelletSigmaFor('SG', stat(u, 'hitRatePct', frame))!;
                const prof =
                  cfg.bossPelletProfile === 'large'
                    ? 8
                    : cfg.bossPelletProfile === 'medium'
                      ? 1.3
                      : 1;
                return sgLandFromMean(
                  pelletLandFrac(BAND_SG_HIT_FRAC[band], sig, prof)
                );
              })()
            : rng
              ? // legacy jitter fallback (non-cone A/B): scale the drawn landed count by eff, gauge base-capped
                (() => {
                  const landed = sgLandedPellets(
                    band,
                    Math.round(sgEff),
                    rng,
                    cfg.bossPelletProfile
                  );
                  return {
                    dmg: landed / sgBase,
                    gauge: Math.min(landed, sgBase) / sgBase,
                  };
                })()
              : {
                  dmg: (SG_LANDING_BY_BAND[band] * sgEff) / sgBase,
                  gauge: SG_LANDING_BY_BAND[band],
                }
      : { dmg: 1, gauge: 1 };
    // Pellet-consolidation mode (dorothy-S, open-questions A26): "after hitting the target with 80
    // pellets, for 3 rounds pellet count is fixed at 1" + Pierce + 98% hit + Attack-dmg. MEASURED
    // (exact-counter re-read, dorothy-solo-reanalysis.json + owner): "3 rounds" = 3 SHOTS/episode (the
    // ammo counter drops by 3), NOT 3 magazines; and it fires the WHOLE fight at ALL bands (the 98% hit
    // rate lands the single bullet even at range) — NOT near-only. The trigger accrues fired pellets
    // (10/shot on a large boss "hits the target" with ~all pellets) → 80 = ~8 spray shots/episode →
    // ~30% of shots consolidate, matching the read. Each consolidation shot carries the FULL shot's
    // damage in one aligned bullet (pelletFraction 1.0), reliably cores (coreRate), Pierce, no range.
    const consol = u.consolidation;
    let consolidating = false;
    if (consol) {
      if (u.consolShotsLeft > 0) {
        consolidating = true;
      } else {
        // accrue LANDED pellets toward the 80-pellet trigger — the kit reads "after hitting the target
        // with 80 pellets", so this consumes the cone remodel's actual per-shot landed count
        // (bandSg.dmg × sgBase = k, the pellets that hit the boss BODY = BAND_SG_HIT_FRAC, 0.47–0.8× at
        // scope-lock bands; ≈ eff on a 'large' profile). Includes the +5 burst pellets (via sgEff), so
        // more pellets → faster trigger in her buff window. Owner ruling 2026-07-21 (A4 ruling #2).
        // ⚑ MEASUREMENT CONFLICT (unresolved): her solo reanalysis (dorothy-solo-reanalysis.json) matched
        // the FIRED/all-land model (~55–64 episodes); landed-count triggers ~1.5–2× LESS often at
        // scope-lock bands, so the solo episode count now reads LOW. Needs solo re-validation — see
        // docs/handoffs/2026-07-21-a4-pellet-count-prereg.md.
        u.landedAcc += bandSg.dmg * sgBase;
        if (u.landedAcc >= consol.triggerLandedPellets) {
          u.landedAcc = 0;
          u.consolShotsLeft = consol.shots;
          consolidating = true;
        }
      }
    }
    const normalScale = consolidating
      ? 1
      : 1 +
        ((u.doll.normalAttackPct ?? 0) + stat(u, 'normalAttackPct', frame)) /
          100;
    const baseMult = u.swap?.damagePct ?? u.char.normalAttackMultiplier;
    const isMg = u.char.weapon === 'MG' && !u.swap;
    const sgFalloff =
      consolidating && consol ? consol.pelletFraction : bandSg.dmg;
    const hitFraction = consolidating
      ? consol!.pelletFraction
      : isSgSpray(u)
        ? SG_GAUGE_TRIGGER
          ? 1 // item-4 A/B arm: per-TRIGGER crediting — the full datamine per-trigger value regardless of landing
          : bandSg.gauge
        : 1;
    // The PARENT instance of this pull. Its final damage is recorded on the unit (below) so the
    // per-pull block dispatch further down can hand it to a `hitRepeat` rider — the dispatch
    // runs after this line, which is what makes "X% of the damage dealt by self" expressible.
    u.lastHitDamage = dealDamage(u, baseMult * normalScale * sgFalloff, frame, {
      crit: true,
      core: !(isMg && u.mgRampRound < MG_NO_CORE_RAMP_ROUNDS),
      charge: charged,
      category: 'normal',
      srcSlot: 'normal',
      trueFlavor: !!u.swap?.trueNormals || u.hasTrueNormals,
      // The consolidation single bullet is one ALIGNED 98%-hit bullet, NOT spray — so it keeps its
      // measured reliable-core value (consol.coreRate) under the δ-cone too, treated like a regular
      // single bullet rather than routed through the SG pellet-spray cone (owner ruling 2026-07-19;
      // supersedes implementation-plan §1.5's fold-in). Only dorothy's ordinary spray shots take the cone.
      coreOverride: consolidating && consol ? consol.coreRate : undefined,
      extraDmgUpPct:
        consolidating && consol ? consol.attackDamagePct : undefined,
      // per-shot pierce tag: consolidation-bullet pierce, or a swap-scoped Pierce weapon
      // (weaponSwap.hasPierce — the shot is a swap shot whenever u.swap is live here)
      pierceActive:
        (consolidating && consol ? consol.pierce : undefined) ||
        u.swap?.hasPierce ||
        undefined,
      // the consolidated single bullet takes NO effective-range bonus (MEASURED: its non-core
      // value = full-shot base × dmgUp with major ≈ 1.0, not 1.3 — dorothy-solo-reanalysis.json)
      noRange: consolidating || undefined,
    });
    u.lastHitFrame = frame;
    if (consolidating) {
      u.consolShotsLeft--;
    }
    // Pierce double-hit (2026-07-13 research): a Pierce-tagged shot passes through the
    // core and hits the body behind it — two hits per shot on a core-exposed boss
    // (community-verified; the reason Alice/Red Hood overperform). Second hit: same
    // shot, no core bonus. Non-SG only (pellets don't line up core+body per pellet).
    if (PIERCE_CORE_DOUBLE && u.hasPierce && u.char.weapon !== 'SG') {
      dealDamage(u, baseMult * normalScale, frame, {
        crit: true,
        core: false,
        charge: charged,
        category: 'normal',
        srcSlot: 'normal',
        trueFlavor: !!u.swap?.trueNormals || u.hasTrueNormals,
      });
    }
    u.pulls++;
    // SG gauge feeds per LANDED pellet (base-capped: +pellets buffs don't pump per-trigger energy).
    // "Missed pellets generate nothing" is OWNER-RULED 2026-08-14 (U40, DECISIONS) — the
    // per-landed crediting is confirmed; `SGGAUGE=trigger` (see its declaration) is the
    // refuted-reading A/B revert (sizing at its declaration; re-sized 2026-08-16).
    shotGauge(u, frame, hitFraction);

    const extraPerHit = stat(u, 'extraHitDamagePct', frame);
    if (extraPerHit > 0) {
      // Function "additional damage" CRITs at the caster's rate and NEVER cores (SSOT
      // damage-calculation.md §2b; datamined FunctionTable, nikke-damage-formula.md §3). `core`
      // and `noRange` stay as they were; FB is by landing time (no noFb passed). See RIDER_CRIT.
      // `extraHitDamagePct` is a SUMMED buff stat, so an individual rider's flavor is not representable
      // here — but that is fine: true damage CAN crit (owner ruling 2026-07-25, in-game confirmed;
      // reverses the 2026-07-21 §2c "cannot crit" ruling), so a true-flavored rider critting at the
      // caster rate via RIDER_CRIT is CORRECT and needs no per-source flavor exemption.
      //
      // U28: an additional-damage impact generates the caster's flat target per-shot value, exactly as
      // the equivalent `flatDamage` rider does (docs/data/burst-gauge.md §5). The measurement of record
      // is maiden-ice-rose (slug maiden-ice-rose, RL/Electric — NOT the SG unit `maiden`) solo:
      // 12.55%/pull in two sub-steps, 910 (weapon 364x2.5) + 364 (rider, flat), and her rider IS a
      // shotFired -> flatDamage block, so the emission this adds is the one already measured on the
      // other encoding of the same kit shape. Before this, re-encoding a rider from `extraHitDamagePct`
      // to `flatDamage` silently changed a unit's gauge economy (U28).
      // ONE emission per pull, not one per summed rider: `extraHitDamagePct` is a SUMMED stat dealt as
      // a single impact, so the emission count matches the impact count. All four carriers today hold
      // exactly one rider each (modernia, nayuta, neon-blue-ocean, neon-vision-eye), so this is exact;
      // if a unit ever carries two, the summed pair would still emit once where two `flatDamage` riders
      // emit twice — the residual half of U28, which needs the stat to stop being summed to fix.
      //
      // DBG_RIDERGAUGE=1 taps this emission site (slug / frame / whether `addGauge`'s chain+FB lock
      // swallows it). `scripts/battery/u28-gauge-ab.ts --lock-census` reads it, and is why this line
      // moves no comp: every carrier's rider window closes inside the lock BY MECHANISM. The argument
      // is PER-CARRIER and depends on the unit's burst stage — do not collapse it into one sentence:
      //   * neon-vision-eye (10s) and neon-blue-ocean (7s) are Burst III, so the cast that grants the
      //     rider IS the cast that opens a 10s Full Burst starting 22f later — window strictly inside.
      //   * modernia (15s) is Burst III too and looks like an exception; she is not. The SAME
      //     `burstCast` grants `fullBurstExtend: 5`, so HER Full Burst runs cast+22f .. cast+15.37s
      //     (ROT=1 log: her FBs run 15.0s, everyone else's 10.0s). Never reason about her against the
      //     nominal 10s.
      //   * nayuta (10s) is Burst II — her cast opens the STAGE-3 window, not a Full Burst, so the
      //     `stage !== 0` half of the lock is what covers her, not `fbEndFrame`. If the chain
      //     completes she is locked through Full Burst; if it COLLAPSES, `stageExpireFrame` is her
      //     cast + CHAIN_TIMEOUT_FRAMES (600f) and her rider expires at cast + 600f, and since buffs
      //     die on `expiresFrame <= frame` while the stage resets on `frame >= stageExpireFrame`, the
      //     exposure hole is exactly ZERO frames. ⚑ That coincidence is default-only: under the
      //     `CHAIN_TIMEOUT=120` A/B arm the chain collapses 8s before her rider expires and she WOULD
      //     generate. Her rider is also dormant in the control shape (crown takes every B2 cast), so
      //     the T5 wind-weak census row is her only empirical coverage.
      // What WOULD expose the emission generally: a rider window that outlives the Full Burst its own
      // cast opens (none today), or a chain that expires while a window is still live.
      if (ENV.DBG_RIDERGAUGE) {
        console.error(
          `[u28] ${u.char.slug} f=${frame} locked=${fbEndFrame > frame || stage !== 0}`
        );
      }
      skillGauge(u, frame);
      dealDamage(u, extraPerHit * u.char.hitsPerShot, frame, {
        crit: RIDER_CRIT,
        core: false,
        charge: false,
        category: 'burst',
        noRange: true,
      });
    }

    // hit-count and per-shot skill triggers
    u.blocks.forEach((b, bi) => {
      if (b.trigger.kind === 'shotFired') {
        applyBlock(u.idx, b, bi, frame);
      } else if (b.trigger.kind === 'fullCharge') {
        // "Activates when performing/attacking with Full Charge" — only a CHARGED pull qualifies.
        // Charge weapons release exclusively at full charge, so for them this dispatches on every
        // pull exactly like shotFired; it stays silent on non-charge pulls (MG belt rounds,
        // non-charge swap states), which the shotFired proxy could not express.
        if (charged) {
          applyBlock(u.idx, b, bi, frame);
        }
      } else if (b.trigger.kind === 'hitCount') {
        const key = `hc:${bi}`;
        // Threshold-lowering scope: DEFAULT = any team Full Burst state (SWID convention,
        // pinned by hit-count-trigger.test.ts). `countInFbStage` SCOPES the lowered
        // threshold to the 10s window after the owner's OWN burst cast at that stage —
        // RRH's "▼ 60 for 10 sec" is a Stage-3 self-buff line (owner ruling 2026-08-04:
        // teammate-opened FBs and her own noB1 stage-1 casts run the full threshold). The
        // counter carries over across any boundary (no reset) — the lower threshold just
        // consumes the accrued fill, so a near-full meter fires at the window's start.
        const lowered =
          b.trigger.countInFb != null &&
          (b.trigger.countInFbStage != null
            ? u.lastBurstCastFrame >= 0 &&
              u.lastBurstCastStage === b.trigger.countInFbStage &&
              frame - u.lastBurstCastFrame < 10 * FPS
            : fbEndFrame > frame);
        const threshold = lowered ? b.trigger.countInFb! : b.trigger.count;
        // SG pull-vs-pellet lever: `perPull:true` counts trigger pulls (1 per shot) instead of
        // pellets FIRED (`hitsPerShot` — the shot's pellet count, NOT its landed fraction).
        // Defaults to the historical pellet-count semantics so existing overrides stay
        // byte-identical until they opt in.
        const increment = b.trigger.perPull ? 1 : u.char.hitsPerShot;
        // COUNT SCOPE. Default 'always': every normal attack accrues and the gates are only
        // consulted when a threshold is crossed — so a crossing the gate blocks still SPENDS its
        // N. Correct for "every N normal attacks, [effect] during Full Burst" (only the EFFECT is
        // scoped), wrong for "landing N normal attack(s) DURING Full Burst", where out-of-window
        // attacks must not count at all. `countScope:'gated'` accrues only while the block's own
        // gates pass, so the kit's scope applies to the COUNTING as well. Opt-in per unit: the
        // block shape cannot distinguish the two readings, only the kit's wording can.
        if (
          b.trigger.countScope === 'gated' &&
          !blockGatesPass(u.idx, b, frame)
        ) {
          return;
        }
        let c = (u.hitCounters.get(key) ?? 0) + increment;
        while (c >= threshold) {
          c -= threshold;
          applyBlock(u.idx, b, bi, frame);
        }
        u.hitCounters.set(key, c);
      }
      // chargeCounter: cycling per-full-charge phase counter (only full charges advance it).
      // Fires ONE phase (block.effects[phase], in order) when its threshold accrues — `count`
      // charges/phase outside Full Burst, `countInFb` (default 1) inside — so procs cluster into
      // the FB window (SBS 3/6/9 → 1/2/3). The +50% FB is applied per-proc by dealDamage's timing.
      else if (b.trigger.kind === 'chargeCounter' && charged) {
        const pk = `cc${bi}p`,
          ck = `cc${bi}c`;
        let phase = u.hitCounters.get(pk) ?? 0;
        let charges = (u.hitCounters.get(ck) ?? 0) + 1;
        // the lowered thresholds are a 10s SELF-buff from the owner's OWN burst cast
        // (SBS burst: "Changes Full Charge attack count required for Skill 1 to 1/2/3 for 10s"),
        // NOT the team Full Burst window — she doesn't burst every full burst.
        const inBurst =
          u.lastBurstCastFrame >= 0 && frame - u.lastBurstCastFrame < 10 * FPS;
        // per-phase thresholds (datamined "attack count required to N times" is per-phase); a scalar
        // means the same threshold every phase (back-compat). phase P uses reqs[P].
        const reqs = inBurst ? (b.trigger.countInFb ?? 1) : b.trigger.count;
        const thr = Array.isArray(reqs)
          ? (reqs[phase] ?? reqs[reqs.length - 1])
          : reqs;
        if (charges >= thr) {
          charges = 0;
          // Routed through applyBlock like every other trigger (2026-08-11, audit F2.1) — the
          // `phase` argument is what makes that possible, since this dispatch fires ONE effect
          // per activation rather than the whole block. Before it, the runtime abort-gates were
          // honored here by a direct blockGatesPass call (2026-08-10) but `everyN`,
          // `everyNOffset` and the block `delaySec` were still silently skipped.
          // Ordering mirrors the hitCount path: the charge threshold (the counter) is consumed
          // regardless of the gates, while the phase advances only when the activation LANDED —
          // a suppressed activation must re-offer the same phase, not skip it.
          if (applyBlock(u.idx, b, bi, frame, phase)) {
            phase = (phase + 1) % b.effects.length;
          }
        }
        u.hitCounters.set(pk, phase);
        u.hitCounters.set(ck, charges);
      }
    });

    // uses-based weapon-swap termination (MEASURED 2026-07-14): the swap ends right after
    // its Nth shot fires — checked AFTER block dispatch so swapGate effects ride this shot.
    // NO exit refill here, unlike the timed-expiry path in the per-unit FSM: a swap that ends
    // because it ran out of USES leaves the base weapon as it was, which is what maxwell's
    // `maxAmmo: 1` railgun is modeled on (she resumes empty and pays one base reload per window).
    if (u.swap?.maxShots != null) {
      u.swap.shotsFired = (u.swap.shotsFired ?? 0) + 1;
      if (u.swap.shotsFired >= u.swap.maxShots) {
        u.swap = null;
      }
    }

    // ROUND-COUNT buff expiry ("for N round(s)"): spend this shot's rounds from every round-scoped
    // buff the unit HOLDS. Checked here — after block dispatch, alongside the swap's uses-based
    // termination — so the Nth shot still carries the buff and the buff dies right after it.
    // A round is one bullet, the same count the ammo economy spends (MG burns hitsPerShot per pull),
    // but counted whether or not ammo was actually deducted: an unlimited-ammo shot still fires a
    // round. Inert for every unit with no round-scoped buff.
    //
    // EXCEPTION — buffs whose GRANT happened on THIS exact shot (startFrame === frame): the
    // granting shot's own charge/fire predates the buff (it fired before the buff existed, so it
    // could not have benefited from it) and does not spend one of the buff's own N rounds —
    // "for N round(s)" reads as N rounds AFTER the grant. This covers per-pull triggers
    // (shotFired/fullCharge/hitCount/chargeCounter) that grant a round-scoped buff, including the general
    // case that the old noRetriggerWhileActive-only carve-out missed.
    // Every other buff (the general case, including a helm-style grant from a DIFFERENT trigger
    // than the one being counted) is unaffected: its startFrame is from an earlier frame than any
    // firePull that decrements it, so this skip never engages.
    for (const b of u.buffs) {
      if (
        b.shotsLeft !== undefined &&
        b.shotsLeft > 0 &&
        b.startFrame !== frame
      ) {
        b.shotsLeft -= u.char.weapon === 'MG' ? u.char.hitsPerShot : 1;
      }
    }
    // The Pierce TAG's own round budget ("Gain Pierce for N round(s)") — same rule, same place, so
    // a round-scoped tag and a round-scoped buff can never disagree about what a round is: one per
    // pull (hitsPerShot for MG), counted whether or not ammo was deducted, and the granting round
    // is exempt via pierceGrantFrame exactly as buffs are via startFrame. Clamped at 0 so an MG's
    // hitsPerShot decrement cannot drive it negative and revive the tag on a later re-grant.
    if (u.pierceShotsLeft > 0 && u.pierceGrantFrame !== frame) {
      u.pierceShotsLeft = Math.max(
        0,
        u.pierceShotsLeft - (u.char.weapon === 'MG' ? u.char.hitsPerShot : 1)
      );
    }

    if (!unlimited) {
      // MEASURED 2026-07-17 (owner): a dual-muzzle trigger fires 2 bullets (2 hitsplats) but still
      // consumes ONE ammo — muzzle_count does NOT enter the ammo/teamAmmo economy (quency-escape-queen
      // visibly spends her full 120-round mag as 120, not 60). So muzzle doubles DAMAGE only
      // (deriveWeaponFields folds it into normalMult); ammo stays 1/pull. MG burns hitsPerShot rounds.
      const consumed = u.char.weapon === 'MG' ? u.char.hitsPerShot : 1;
      u.ammo -= consumed;
      for (const t of teamAmmoBlocks) {
        t.residual += consumed;
        const need = (t.block.trigger as { kind: 'teamAmmo'; count: number })
          .count;
        while (t.residual >= need) {
          t.residual -= need;
          applyBlock(t.unitIdx, t.block, t.bi, frame);
        }
      }
      // Bastion: N bullets refunded per 10 fired
      if (u.ammoRefundPer10 > 0) {
        u.bulletsSinceRefund += consumed;
        while (u.bulletsSinceRefund >= 10) {
          u.bulletsSinceRefund -= 10;
          u.ammo = Math.min(maxAmmo(u, frame), u.ammo + u.ammoRefundPer10);
        }
      }
      if (u.ammo <= 0) {
        fireTriggered(u, 'lastBullet', frame);
        u.reloading = true;
        u.reloadProgress = 0;
      }
    }
    if (onEvent) {
      // Emitted LAST, so the event describes the fully-resolved pull: its damage, its block
      // dispatch, its round-count decrements and its ammo spend have all already happened.
      onEvent({
        kind: 'shot',
        frame,
        sec: frame / FPS,
        unitIdx: u.idx,
        slug: u.char.slug,
        charged,
        magIndex: u.magIndex,
        ammoAfter: u.ammo,
        unlimitedAmmo: unlimited,
        hitFraction,
      });
    }
  }

  // ---- results ----
  const totals = units.map(
    (u) => u.damage.normal + u.damage.skill + u.damage.burst
  );
  const teamDamage = totals.reduce((a, b) => a + b, 0);
  const results: UnitResult[] = units.map((u, i) => ({
    slug: u.char.slug,
    name: u.char.name,
    position: i + 1,
    burst: u.char.burst,
    weapon: u.char.weapon,
    element: u.char.element,
    advantaged: advantaged(u),
    staticAtk: u.staticAtk,
    totalDamage: totals[i],
    dps: totals[i] / cfg.durationSec,
    share: teamDamage ? totals[i] / teamDamage : 0,
    breakdown: u.damage,
    pulls: u.pulls,
    burstCasts: u.burstCasts,
    maxHp: u.maxHp,
    gaugeGenerated: u.gaugeGenerated,
    warnings: [
      ...u.warnings,
      ...(u.char.rl3 == null
        ? ['no rl3 burst-gen stat — team gauge estimate uses a default']
        : []),
      ...(u.char.weapon === 'Pistol'
        ? ['Pistol cadence is a 4/s estimate; no doll data']
        : []),
    ],
    loadout: prepared?.[i]?.loadout ?? [],
  }));

  return {
    config: cfg,
    units: results,
    teamDamage,
    teamDps: teamDamage / cfg.durationSec,
    fullBursts,
    fullBurstUptime: fbFrames / totalFrames,
    rotationStallSec: stallFrames / FPS,
    gaugeBuildTimeSec: gaugeBuildFrames / FPS,
    rotationLog,
  };
}
