# Manual review — dorothy-goddess (Dorothy: Goddess)

**Gauntlet date:** 2027-01-01
**Verdict:** GO (two judges, same-family)
**Faithfulness:** 1.0 (claude-fable-5-1, binding) · 1.0 (claude-fable-5, second judge)
**Tier:** 2 (a team buff gated on her own burst state; burst-cast vs Full Burst entry on every burst line)

> Slug: `dorothy-goddess` (Dorothy: Goddess — SMG / Supporter / Water / Pilgrim / Burst II, cd 20s). Not
> the base AR/Burst I unit (`dorothy`) and not `dorothy-serendipity` (SG attacker).
>
> Routing for this run (owner, 2026-10-02: no Qwen or Kimi access): driver Claude Opus 5.5; S2b
> `claude-fable-5` + `claude-fable-5-1`; S5/S6 `claude-opus-5`; S7 `claude-fable-5-1` + `claude-fable-5`.
> **Every reviewer is a Claude model**, so this GO guards against one-off misreads but not against a misread
> every Claude model shares — spot-check the lines listed at the end. No engine change.

## Kit summary

A Water SMG supporter. From the start of battle she permanently has Hit Rate +22.37%, ATK +30% and Max HP
+30%, and her damage counts as elementally advantaged against Wind enemies. Every 10 seconds she heals the
whole team over 5 seconds. Her burst (every 20 seconds) puts her into Expansive Armament Activated for 10
seconds: every ally (herself included) gets ATK +80% of her ATK, she gets Attack Damage +40%, and every second
she hits one enemy five times for 243% of her final ATK each. The burst also gives the whole team Attack
Damage +50% for 15 seconds.

## Line-by-line

| Line                                                                             | Disposition     | Notes                                                                                                                                       |
| -------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| S1: self Hit Rate ▲ 22.37%, continuously                                         | FAITHFUL        | Battle start, self, permanent; removing it lowers her damage (the Hit Rate → core-hit lift) (L1)                                            |
| S1: self ATK ▲ 30%, continuously                                                 | FAITHFUL        | Battle start, self, permanent (L2)                                                                                                          |
| S1: self Max HP ▲ 30%, continuously                                              | FAITHFUL        | Kept as its stat; nothing in her kit turns Max HP into damage, so it changes no number (L3)                                                 |
| S1: damage converts to Elemental Advantage vs Wind enemies                       | FAITHFUL        | `advantageVs` Wind: against a Wind boss all of her damage takes the ×1.1 element bonus; no effect against any other element (L4)            |
| S1: only in Expansive Armament Activated → all allies ATK ▲ 80% of her ATK       | FAITHFUL ⚑      | On HER burst cast, all four allies incl. herself, a flat 80% of her ATK for 10 seconds; never fires on a Full Burst she did not cast (L5)   |
| S2: every 10 sec → all allies: store excess healing, up to 25% of her Max HP ×4  | GAP (unmodeled) | No HP pool in the sim                                                                                                                       |
| S2: every 10 sec → all allies: restore 3.85% of her final Max HP every sec, 5 s  | FAITHFUL        | 5 heal events 1 second apart every 10 seconds (first at 10 s), so allies that react to being healed see each one; the HP amount is not (L6) |
| S2: every 20 sec → allies whose cover is destroyed: rebuild cover at 100%        | GAP (unmodeled) | No cover in the sim                                                                                                                         |
| Burst Effect 1: self Attack Damage ▲ 40%, 10 sec                                 | FAITHFUL        | Her cast, self only (L7)                                                                                                                    |
| Burst Effect 2: every 1 sec → 1 random enemy, 243% of final ATK, attacks 5 times | FAITHFUL ⚑      | 10 ticks (1 s … 10 s after her cast), each 5 × 243%; every tick lands inside the Full Burst her cast opens, so each gets the +50% (L8)      |
| Burst: all allies Attack Damage ▲ 50%, 15 sec                                    | FAITHFUL        | Her cast, all four allies incl. herself (L9)                                                                                                |

⚑ = measurement-gated caveat in the override.

## Corroboration

- **S2b (fable-5, fable-5-1):** no leak. They agree with every line except Effect 2's hit count: both read
  "attacks 5 times" as 5 hits in total (243% per second for 5 seconds), fable-5 flagging it as ambiguous.
- **S5 (opus-5, blind test):** no leak. Unmodified, it cannot run (harness wiring slips: `onEvent` outside
  `cfg`, an invented `burstFirst` effect, override-shape checks run on buff events, a missing `events` field).
  With those fixed and her seated ahead of crown so she casts: **18 green / 1 RED / 3 skipped**. The RED is
  Effect 2: it expects 5 hits per cast, the shipped override has 10 ticks of 5 hits.
- **S6 (opus-5, blind override):** no leak. Block-for-block the same, except Effect 2 (243% × 5 seconds), a
  shield stand-in for the excess-healing store, and an unused status marker.
- **S7 judges:** GO 1.0 / 1.0. High-severity gotcha: the Effect 2 hit count (documented). Lower: the 10-second
  state length; `casterAtkPct` uses her base ATK, not her buffed ATK (roster-wide, open-questions U41); the
  5 hits are one instance per tick, so a seeded Monte Carlo run rolls crit once per tick instead of five times
  (average unchanged).

## Owner spot-check

1. **Effect 2 hit count (a 10× swing on her burst damage).** After one burst, does she land 5 hits of about
   243% every second for 10 seconds (about 50 hits), or 5 hits in total? The sim ships 50. Under that
   reading she out-damages her Burst III carries on a typical team (about half the team's damage), which
   is why this is the first thing to check.
2. **Expansive Armament Activated length.** Does the state (and the ally ATK buff) last 10 seconds? If it
   lasts longer, the ally buff and the number of Effect 2 ticks both grow.
3. **Burst cast vs Full Burst.** Every burst-state line triggers on HER cast. On a team where another Burst II
   unit casts instead, does she give nothing (the sim says nothing)?
4. **Whose ATK.** Is the ATK +80% of her ATK based on her base ATK or her ATK after her own +30% (the sim uses
   base ATK, like every caster-ATK buff)?
