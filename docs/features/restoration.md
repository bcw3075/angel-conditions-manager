---
feature: restoration
files: [scripts/relief.mjs, scripts/relieflogic.mjs]
functions: []
dependsOn: [buffs, afflictions, dying, module]
since: 0.12.1
---
Spells that lower or clear conditions (Restoration, Cleanse Affliction, Restorative Moment, Stabilize, Veil of Confidence, Halcyon Mists, Soothing Mist) do it by themselves: at once when there is only one thing it can do, otherwise by a choice on the cast card for the caster's players and the GM; one restoration a day per creature, with the GM's Undo.

## Decisions
- **Why** (found in play in the friend's world, 2026-12-05 3:40 PM Eastern, relayed: "[the cleric] cast the spell Restoration, it should do it's effects on [the fighter] automaticly"; the coordinator: offer the choice, add it to the after-game release). No part of the module lowered a condition from a spell: the buffs feature puts effects on, and Restoration links none. Covered by Rhea's cm-7 decision ("every condition").
- **By the text** (Player Core; AoN Spells ID 258 is the legacy copy with the same rules): reduce clumsy, enfeebled or stupefied by 2, or two of them by 1 each; or lessen one toxin by a stage, never below stage 1; heightened 4th adds drained, lessens a toxin by two stages and offers doomed −1. A creature benefits from one restoration a day, and from one on a given toxin exposure.
- **Automatic when there is one answer, a choice otherwise** (Angel's call, cm-4's "automatic, with an Undo"): with one lowerable condition and no toxin, it is lowered by 2 at once; with more, the card lists every legal choice as a button. The choice is the caster's, so the caster's owners and the GMs see the buttons.
- **A day is 24 hours of world time** from the last restoration this module did (the actor's flag `restoredAt`); a cast within it does nothing and the card says why. A restoration done by hand isn't known.
- **Only conditions no effect gives** are lowered (until 0.13.0): a condition an effect or affliction grants (PF2e's `grantedBy`, a locked condition) comes back from its giver, so it is left out. Toxins are the poisons this module runs as afflictions (afflictions feature); a poison put on by hand isn't seen.
- **One target**: no target, or more than one, is left to the GM on a GM-only line.
- **A failed targeting flat check** (found in the live test, 2026-12-05): a target the cast's flat check failed against (flat-checks feature) gets nothing, and the flat check's own line says so; nothing is written on the card, so the GM's Void of that check does the spell then. A spell on the caster (Veil of Confidence) has no such check.
- **Every spell that clears or lowers conditions** (Rhea, 2026-12-05 3:45 PM Eastern, relayed: "That applys to any spell that clears or lowers condustions"). A sweep of every PF2e spell (read live, 2026-12-05) found two kinds. Plain ones, built here (`RELIEF`, `reliefOptions`): Cleanse Affliction (an affliction past stage 1 down a stage, once for a case; its heightened counteract is not built), Restorative Moment (doomed and drained −1, once a day; its extra saves are named on the GM's line), Stabilize (dying ends through the dying feature's `stabilized`, which gives wounded, keeps unconscious and posts its own card with the Undo), Veil of Confidence (the caster's frightened −1), Halcyon Mists and Soothing Mist (one source of persistent acid, bleed, fire, poison or void damage ends; Soothing Mist at an undead is the GM's). Counteract ones, not built yet: Sound Body, Clear Mind, Sure Footing, Cleansing Flames, Ectoplasmic Expulsion, Symphony of the Unfettered Heart (they need the source's counteract rank and DC). Area or ritual ones (Conquering Soldiers, Bounty of the Sky, Forest of Gates, Soothing Blossoms) are left to the GM.

- **Through the source record** (0.13.0, cm-9): a pick lowers through the sources feature's `lowerCondition` with `magic` (it opens an "except by magic" lock), on every copy, this module's own timed copies included; a locked grant from another effect is still left out. A floor or lock that holds everything uses no day and the card says what held it; the Undo puts back through `restoreLowered`.
- **Cleanse Affliction at stage 1** (0.14.4): offered also for an affliction whose text says it can't go below stage 1 (Bog Rot): the stage stays and the next success can end it; the line says "can be recovered from now", and the Undo locks it again (afflictions.md).
- **Undo never makes a second copy** (0.13.6, code review CM-15): an ended item that is still on the creature (put back some other way) is left as it is.
- **The Undo finds the creature with its token off the scene, and says so when it can't** (0.14.11).

## How it works
`reliefCardKind` (main.mjs createChatMessage, active GM) picks a real cast of Restoration (buffs' `isCastCard`, slug `restoration`, not owned elsewhere, the `relief` setting on); it runs after the flat checks (a lost spell does nothing). `handleRelief` reads the one target (the module's stamped targets and Toolbelt's), checks the day, builds the choices (`restorationOptions` from `lowerable` conditions and the target's poison afflictions) and either picks the only one or writes them on the card (the module's flag `relief`, state `choose`). `pick` works the choices out again from the creature as it is now (never from the card) and lowers each condition through PF2e's ConditionManager (or deletes it at 0), lessens a toxin through afflictions' `lowerStage` (no damage, marked restored), sets `restoredAt` and writes the changes on the card; a pick that changes nothing (lowered meanwhile) uses no day and shows the choices as they are now. A poison's button reads "Lessen the poison" for players (its name is the GM's). A player's button posts a whispered card with `reliefPick` that the active GM's page answers (only for a GM or an owner of the caster) and deletes; it is hidden in the log, and one sent while no GM was on is answered when the active GM's page loads. `undoRelief` puts each change back if nothing moved it since, a toxin's stage through `restoreStage` (the stage timed from now, so an old save time doesn't fire at once), and gives the day back; it runs in the module's queue.

## Checks
- (rs-1) {live} {player} Restoration cast at an ally with enfeebled 1 only: enfeebled is gone at once; the card says so to everyone; the GM's Undo puts enfeebled 1 back and gives the day back.
- (rs-2) {live} {player} At an ally with clumsy 2 and enfeebled 1, cast by Test Player's character: the card shows three buttons to Test Player and the GM (not to another player); Test Player's pick is done on the GM's page, the whispered pick card is gone, and the line says what changed.
- (rs-3) {live} A second Restoration at the same ally within the day does nothing and says why; at an ally with nothing to lower, the card says so; with no target, the GM's line says it was left to the GM.
- (rs-4) {live} At an ally with a poison this module runs at stage 2: lessening takes it to stage 1 with no damage, a second restoration on that exposure can't; the Undo puts stage 2 back with its conditions.
- (rs-5) {unit} `restorationOptions` (one choice, pairs, rank 4 drained and doomed, toxins not below 1 and once each), `restoredToday`, `reliefWords`.
- (rs-6) {live} Stabilize at a dying ally: dying ends, the ally stays unconscious at 0 HP and gains wounded (the dying feature's card); Veil of Confidence by a frightened 2 caster: frightened 1; Soothing Mist at an ally with persistent fire and bleed: two buttons, the picked one ends, Undo puts it back; Cleanse Affliction at a stage 2 disease this module runs: stage 1, and not again for that case; Restorative Moment at doomed 1 and drained 2: doomed gone, drained 1, the GM's line names the afflictions it may save against, a second within the day does nothing.
- (rs-7) {unit} `RELIEF` and `reliefOptions` for each spell.
- (rs-8) {live} Restoration at a concealed ally with enfeebled 1, the targeting flat check failed: enfeebled stays and no day is used; the GM's Void on the flat check card then removes it.

## Traps
- A player can't change a card another user wrote, so a player's pick travels as a short whispered card the active GM's page answers.

## Open items
- No target, or several: the GM does it by hand (Restoration is a touch spell, so players may cast it without targeting).
- The counteract spells (above) and Cleanse Affliction's heightened counteract are not built; they wait on the whole-module conditions audit Rhea asked for (2026-12-05 3:47 PM).
- Feats, items and actions that lower or clear conditions are not covered (the same audit).
