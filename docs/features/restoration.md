---
feature: restoration
files: [scripts/relief.mjs, scripts/relieflogic.mjs]
functions: []
dependsOn: [buffs, afflictions, module]
since: 0.12.1
---
Restoration lowers the target's conditions by itself: at once when there is only one thing it can do, otherwise by a choice on the cast card for the caster's players and the GM; one restoration a day per creature, with the GM's Undo.

## Decisions
- **Why** (found in play in the friend's world, 2026-12-05 3:40 PM Eastern, relayed: "[the cleric] cast the spell Restoration, it should do it's effects on [the fighter] automaticly"; the coordinator: offer the choice, add it to the after-game release). No part of the module lowered a condition from a spell: the buffs feature puts effects on, and Restoration links none. Covered by Rhea's cm-7 decision ("every condition").
- **By the text** (Player Core; AoN Spells ID 258 is the legacy copy with the same rules): reduce clumsy, enfeebled or stupefied by 2, or two of them by 1 each; or lessen one toxin by a stage, never below stage 1; heightened 4th adds drained, lessens a toxin by two stages and offers doomed −1. A creature benefits from one restoration a day, and from one on a given toxin exposure.
- **Automatic when there is one answer, a choice otherwise** (Angel's call, cm-4's "automatic, with an Undo"): with one lowerable condition and no toxin, it is lowered by 2 at once; with more, the card lists every legal choice as a button. The choice is the caster's, so the caster's owners and the GMs see the buttons.
- **A day is 24 hours of world time** from the last restoration this module did (the actor's flag `restoredAt`); a cast within it does nothing and the card says why. A restoration done by hand isn't known.
- **Only conditions no effect gives** are lowered: a condition an effect or affliction grants (PF2e's `grantedBy`, a locked condition) comes back from its giver, so it is left out. Toxins are the poisons this module runs as afflictions (afflictions feature); a poison put on by hand isn't seen.
- **One target**: no target, or more than one, is left to the GM on a GM-only line.

## How it works
`reliefCardKind` (main.mjs createChatMessage, active GM) picks a real cast of Restoration (buffs' `isCastCard`, slug `restoration`, not owned elsewhere, the `relief` setting on); it runs after the flat checks (a lost spell does nothing). `handleRelief` reads the one target (the module's stamped targets and Toolbelt's), checks the day, builds the choices (`restorationOptions` from `lowerable` conditions and the target's poison afflictions) and either picks the only one or writes them on the card (the module's flag `relief`, state `choose`). `pick` works the choices out again from the creature as it is now (never from the card) and lowers each condition through PF2e's ConditionManager (or deletes it at 0), lessens a toxin through afflictions' `lowerStage` (no damage, marked restored), sets `restoredAt` and writes the changes on the card; a pick that changes nothing (lowered meanwhile) uses no day and shows the choices as they are now. A poison's button reads "Lessen the poison" for players (its name is the GM's). A player's button posts a whispered card with `reliefPick` that the active GM's page answers (only for a GM or an owner of the caster) and deletes; it is hidden in the log, and one sent while no GM was on is answered when the active GM's page loads. `undoRelief` puts each change back if nothing moved it since, a toxin's stage through `restoreStage` (the stage timed from now, so an old save time doesn't fire at once), and gives the day back; it runs in the module's queue.

## Checks
- (rs-1) {live} {player} Restoration cast at an ally with enfeebled 1 only: enfeebled is gone at once; the card says so to everyone; the GM's Undo puts enfeebled 1 back and gives the day back.
- (rs-2) {live} {player} At an ally with clumsy 2 and enfeebled 1, cast by Test Player's character: the card shows three buttons to Test Player and the GM (not to another player); Test Player's pick is done on the GM's page, the whispered pick card is gone, and the line says what changed.
- (rs-3) {live} A second Restoration at the same ally within the day does nothing and says why; at an ally with nothing to lower, the card says so; with no target, the GM's line says it was left to the GM.
- (rs-4) {live} At an ally with a poison this module runs at stage 2: lessening takes it to stage 1 with no damage, a second restoration on that exposure can't; the Undo puts stage 2 back with its conditions.
- (rs-5) {unit} `restorationOptions` (one choice, pairs, rank 4 drained and doomed, toxins not below 1 and once each), `restoredToday`, `reliefWords`.

## Traps
- A player can't change a card another user wrote, so a player's pick travels as a short whispered card the active GM's page answers.

## Open items
- No target, or several: the GM does it by hand (Restoration is a touch spell, so players may cast it without targeting).
- Other spells that lower or remove conditions (a sweep of PF2e's spells for "reduce" and "remove" wording) are not covered yet.
