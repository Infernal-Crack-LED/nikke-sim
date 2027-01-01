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
