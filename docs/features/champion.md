---
feature: champion
files: [scripts/champion.mjs, scripts/championlogic.mjs]
functions: []
dependsOn: [module]
since: 0.13.9
---

A champion's Retributive Strike or Liberating Step puts Champion's Resistance on the ally the trigger names; if the blow already landed, the ally gets back the HP the resistance would have stopped.

## Decisions
- **The right ally, by itself** (0.13.9; found in play in a friend's world, 2026-12-12: the player put the effect on by hand, on the wrong ally; Rhea: "It is supposed to handle that mechanic automatically"). The trigger is "an enemy damages your ally, and both are in your champion's aura" (Player Core 2; PF2e's own text links "Effect: Champion's Resistance"). The ally is the one the champion targeted when exactly one is targeted, otherwise the newest blow of the last 30 seconds from an enemy of the champion on one of its allies within 15 feet (the aura). Angel's call: 30 seconds is long enough for a player to react at the table, short enough not to reach a blow from an earlier turn.
- **A blow that already landed: the HP the resistance would have stopped are given back** (Angel's call after the 0.13.9 review: applying the roll again would lose the half, double, shield block and weakness choices made on the first apply). Given back: the smaller of 2 + the champion's level and the HP the card says were lost, only while nothing else has hurt or healed that ally since (no later damage or healing card) and they are above 0 HP; otherwise the GM's line says to adjust by hand. Given back to HP first, then to temporary HP, up to what the blow took off each. No effect is put on for a blow that already landed: its 1 round would wrongly cover the next blow too.
- **A blow not yet applied: the effect goes on, and comes off after that ally's next damage** (within 2 minutes), so it covers that one blow only, as the reaction does.
- **Only an ally**: a targeted creature that isn't the champion's ally is skipped (the trigger is an ally's damage).
- **Blows the Encounter Runner applied are the Runner's** (cm-1): its reactions pass works this resistance into its own copy of the damage, so this leaves them alone and says so on the GM's line.
- **Glimpse of Redemption and Flash of Grandeur stay the GM's**: Glimpse depends on the foe's choice (and the Runner asks its monsters that itself), and Flash of Grandeur isn't a damage trigger.

## How it works
`main.mjs`'s createChatMessage hook (active GM) calls `championCardKind` (an action or feat card, not a roll, whose item slug is in `CHAMPION_REACTIONS`, setting `championReactions`), then `handleChampion` in the queue: `recentBlows` lists the last 30 seconds of damage-roll and damage-taken cards as plain facts (ally, enemy, the Runner's, feet from the champion), `championAlly` picks one. A blow still to be applied gets the effect (`applyEffect`, the champion as origin, whose level its rule reads); `championAfterDamage` takes it off after that ally's next damage-taken card. For a landed blow it reads the lost HP from the damage-taken card and, if no later damage or healing card for that ally followed, gives back the smaller of that and 2 + level. The record is the module's `champion` flag on the reaction's card; `renderChampion` writes the line (`championWords`) and the GM's Undo (`undoChampion`: the effect off; HP given back taken away again only while the HP are still what it left).

## Checks
- (ch-1) {live} {player} A GM-played monster Strikes an ally of Test Hero's champion within 15 feet and its damage is rolled; the champion's player uses Retributive Strike from the sheet before the damage is applied: the ally gets Champion's Resistance (2 + level), the line says so; applying the damage then takes the resistance off it, and the effect comes off after that apply. The GM's Undo takes the effect off.
- (ch-2) {live} The same after the damage was applied: the ally gets back 2 + level HP (or what was lost, if less); no effect stays on; the GM's Undo takes the HP back.
- (ch-3) {unit} `championAlly` (aura, enemy, targeted ally, the Runner's blows, newest first) and `championWords`.

## Traps
- PF2e's `appliedDamage` updates on a damage-taken card hold what came off HP and temporary HP, not what was left (0.13.9 test build 2 read them as the HP left, so every landed blow read as late). Tell "nothing changed since" by later damage or healing cards for the ally.

## Open items
- An ally damaged by an enemy outside the champion's sight, or a blow from a hazard (not a creature): not handled, the GM's line says nothing fit.
