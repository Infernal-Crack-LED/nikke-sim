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
