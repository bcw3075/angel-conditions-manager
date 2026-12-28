---
feature: turns
files: [scripts/turns.mjs, scripts/turnlogic.mjs, scripts/takeover.mjs]
functions: []
dependsOn: [module]
since: 0.7.0
---
Turn start and end: stunned lowers the actions a creature regains, frightened goes down, persistent damage and fast healing are applied with the recovery flat check; and PF2e Workbench's settings for those jobs switched off so the two never both act.

## Decisions
- **This module handles every condition and switches off what overlaps in other mods** (cm-6, Rhea, 2026-11-30, 12:35 AM Eastern: "I'd like out mod to handle everything and turn anything overlaping off on other mads"). Reverses the earlier split, where PF2e Workbench kept frightened, stunned, dying and persistent damage. The design (every overlap, who does what, the build order) is the private plan repo's `plan/conditions-manager-design.md`, "cm-6 design".
- **Only Workbench's condition parts go off, nothing else of it** (Rhea, 12:37 AM: "Make sure those fuctions CAN be turned off without effecting whatever else workbenchg is doing"). Read in Workbench 7.7.5's code: each job sits behind its own setting and its hooks are registered only while one of their settings is on, so switching off exactly `autoReduceStunned`, `applyPersistentDamage`, `applyPersistentDamageRecoveryRoll`, `applyPersistentHealing` (world) and `decreaseFrightenedConditionEachTurn` (per browser) leaves auto-roll damage, the reminders, the macros and the rest running. The one tie: Workbench's actions reminder counts the actions stun took; with stun off it counts 0 (it is off in Rhea's worlds).
- **Put back if wanted** (Angel's call): the old values of Workbench's world settings are kept (`workbenchWas`) and put back when `replaceWorkbench` or `turns` is switched off; a per-browser one is kept in that browser (`workbenchWasClient`). A Workbench setting that was already off is left off. Switch `replaceWorkbench` off before switching this module off or removing it: once it is gone nothing can put them back (review 9).
- **For every creature, the Runner's monsters too** (Angel's call): turn start and end belong to the creature, not to a card, so cm-1's card rule doesn't apply; Workbench did them for everyone and the Runner never did them itself, so nothing doubles. The stun count is kept on the actor in Workbench's shape, also in Workbench's own flag while Workbench is active, so Encounter Builder 0.48.0 keeps reading it until its own update reads `api.stunReductionOf`.
- **As PF2e Workbench did, by the rules** (Player Core pp. 444, 445, 446): frightened −1 at the end of each of the creature's turns, −2 with Dwarven Doughtiness or Calm and Centered, never below Workbench's Minimum Frightened flag, a frightened granted (locked) by an effect left alone; stunned takes at most the actions the creature regains (3, 4 quickened, 2 for a minion) and drops by that much; a stunned with no value (one with a duration) is left to its duration; minions with no combatant (a familiar, minion creatures owned by the same players) on their master's turn. Persistent damage: applied, then PF2e's own recovery check (DC 15, or the lower DC the GM gave the condition for help).
- **A card for stunned, none for frightened** (Angel's call): losing actions is what the table needs to hear, with the GM's Undo (cm-4); a frightened drop shows on the token and sheet as it did under Workbench. A hidden creature's stunned card goes to the GM only.
- **Never both** (Angel's call): each job checks Workbench's own setting on the page first and leaves the job to Workbench while it is on (a browser where it couldn't be switched); frightened and stunned are done at most once a creature a round, a turn card is applied once.

- **Frightened's turn-end drop goes through the source record** (0.13.0, cm-9): `lowerCondition` with `turnEnd`, so every copy drops (a timed copy included), a floor (Dirge of Doom, Aura of Despair, Workbench's minimum) or a steady hold stops it and the card says why, and a champion's Aura of Courage adds its extra decline (lowering's `auraAtTurnEnd`).
- **Names by PF2e's name rule** (0.13.4, code review CM-1): the stunned card hide a name from players only when `nameHidden` says so (PF2e's "tokens determine NPC name visibility" rule on and the token's name hidden), as every other card does. Before, every NPC's name was treated as hidden while that rule was off.
- **Dwarven Doughtiness and Calm and Centered** (0.13.6, code review CM-15): counted from a feat or an action (an NPC's copy) only, not from any other item with the same slug.
- **A timed stunned really wears off** (0.14.3): stunned from the timed-condition tool or a save goes down through `lowerCondition` like every other lowering (PF2e refuses to delete a condition its effect holds), and the Undo gives back what the turn took.
- **Stunned with a time and no value takes every action until its time is up** (0.14.3; Player Core, Stunned: a duration in place of a value, you lose all your actions for it): the turn start says so and lowers nothing; a stunned with a value beside it still goes down. When a hold keeps the value, the card says why.
- **Eidolons act on their summoner's turn too** (0.14.4), as minions do: frightened and stunned go down then. A minion or eidolon with a combatant of its own in the fight has its own turn instead.
- **A troop's other tokens go with its turn** (0.14.4): a condition a save gave one of them (frightened, stunned) goes down on the troop's own turn; PF2e runs only turn ends for them. Fast healing isn't multiplied: PF2e gives it to the one in the fight.
- **Fast healing and regeneration don't heal the dead** (0.14.4): defeated, dead, dying at its limit, or at 0 HP and neither dying nor unconscious. No line: PF2e's card is still there to apply by hand. A vampire at 0 HP isn't healed either (its fast healing waits for its coffin).
- **Damage of a "Deactivated by" type switches a regeneration off to the end of the creature's next turn** (0.14.4; Player Core, Regeneration): its next turn's card heals nothing, and a GM-only line says which damage did it. Types, materials (cold iron, silver) and holy or unholy count, only when damage got through; a blow PF2e's undo took back doesn't. When the damage's types aren't known, or the regeneration names none PF2e can test (Earthbane, bright light), it heals as before.
- **Dwarven Doughtiness and Calm and Centered count by name when an NPC's copy has no slug** (0.14.4; Dwarf Warrior).
- **The Undo of a stunned card says what came back** (0.14.4): when the stunned value has changed since, it stays as it is and the card says only the actions are back.
- **An aura that keeps fear from going below 1 is read in its other wordings** (0.14.4): "a creature in the aura can't reduce its frightened condition below 1" (Scarecrow's Leer: anyone in it), living creatures only, and "your enemies who end their turn within the aura"; and an NPC champion's "At the end of the champion's turn, each ally in the aura reduces its frightened value by 1". Only passive abilities count, and only when the words name everyone in the aura.
- **The round that ended is read at once** (0.14.11): with Next Turn pressed fast over the end of a round, frightened sometimes didn't go down.

## How it works
- `pf2e.startTurn` (active GM): `reduceStunned` for the combatant and its minions: `stunPlan`, `updateConditionValue` or remove, `flags.<id>.stunReduction` `{ combat, round, reducedBy }` (and Workbench's while active), a card with `flags.<id>.stunCard` and an Undo (`undoStun`: `increaseCondition` by the amount lost, the flags cleared).
- `pf2e.endTurn` (active GM): `reduceFrightened`: `frightenedDrop`, `flags.<id>.frightAt` "combat:round", the round the ended turn belonged to (`combat.previous`: when the last turn of a round ends, the combat already counts the next round).
- `createChatMessage` (active GM): `turnCardKind` (a damage roll with persistent instances to evaluate and a condition as origin; or a healing roll whose flavor is PF2e's fast healing or regeneration line) and `handleTurnCard`: `applyDamage` with the condition as item (0.14.15: and roll options naming the turn's end, `turnEndKey`, read as the card comes, and the condition, for dying.md's "once a turn's end"), then `rollRecovery`; healing as negative damage with IWR skipped. `flags.<id>.turnApplied` on the card.
- `syncWorkbench()` (takeover.mjs) at `ready` and when `turns`, `dying` (0.8.0) or `replaceWorkbench` changes: for each part in `WORKBENCH_PARTS`, its world settings on the active GM's page and its client settings on every page, off (old value kept) or put back; `offValue(current, key)` gives a list setting its own off choice (0.8.0: "noAutomation" for `enableAutomaticMove`, "none" for `handleDyingRecoveryRollAllow`, "no" for the rest).
- API: `stunReductionOf(actor, combat)`, `reduceStunned(combatant)`, `reduceFrightened(combatant)`, `handleTurnCard(id)`, `undoStun(id)`, `syncWorkbench()`.
- **The turn end's own time** (0.13.3): frightened's drop passes `turnEndTime` (read in the hook) to `lowerCondition`, so a hold tied to a 1-round spell still stands at the end of the turn that closes the round (sources).

- 0.14.4: a damage-taken card whose types switch the creature's regeneration off is kept in `flags.<id>.regenHit` { at, cards, off } for one round (`noteRegenHit`); the regeneration card at its turn start uses it up (`regenAtTurn`) and keeps `off` for that turn. The types are the ones triggers.mjs writes on the card (`dealt`), else the card's own roll options. `regenWorks(actor, message)` answers dying.

## Checks
- (tn-1) {live} Stunned 2 on a goblin in an encounter: at its turn start it loses 2 actions, stunned is gone, the card says so, `api.stunReductionOf` answers 2 this round and 0 the next; stunned 5 on a quickened creature loses 4 and keeps 1. Undo puts the value back.
- (tn-2) {live} Frightened 2 on Test Hero: at the end of its turn 1, then 0; with the Minimum Frightened effect at 1 it stays 1; a frightened granted by an effect is left alone; once a round even after a Delay.
- (tn-3) {live} Persistent fire 1d6 on a creature: at its turn end PF2e's card comes, the damage is applied once (one damage-taken card), the DC 15 recovery check is rolled and a success removes it; fast healing applies at turn start.
- (tn-4) {live} PF2e Workbench's five settings are off after a reload (the world ones on the active GM's page, the per-browser one on every page: Angel, Test Player), the old values kept; with `replaceWorkbench` off they come back; a Workbench setting already off stays off.
- (tn-5) {live} With Workbench's condition settings off, the rest of Workbench still works: a Strike auto-rolls damage, the targeting reminder shows, its Treat Wounds macro gives its card, no Workbench errors in the console.
- (tn-6) {live} With PF2e Workbench switched off as a module, all of tn-1 to tn-3 still work and nothing throws.
- (tn-7) {live} {player} As Test Player: the stunned card shows on their creature without an Undo; a hidden monster's stunned card doesn't reach them.
- (tn-8) {live} A Runner monster turn with stunned and persistent damage on the monster: the Runner gives it the right number of actions (reads the stun count), the damage is applied once, nothing doubles.
- (tn-9) {unit} The pure logic: frightened, stunned, the stun flag, card words, which cards are persistent damage or healing, the Workbench settings list.
- (tn-10) {live} Frightened 2 with a floor of 1 from the timed-condition tool: the turn end stops at 1; with an enemy's Aura of Despair within 15 feet, too.
- (tn-11) {live} {player} With PF2e's name visibility rule off, a stunned NPC's turn-start card goes to everyone (not whispered), naming it; with the rule on and its name hidden, to the GMs only.
- (tn-12) {live} 0.14.3: stunned 4 for 2 rounds from the timed-condition tool: after a turn that loses 3 it is stunned 1, after the next it is gone with its effect.
- (tn-13) {live} 0.14.3: stunned for 1 round with Value left empty: every action lost, the condition stays until its time is up.
- (tn-14) {unit} 0.14.3: timed stunned with and without a value, and its Undo: the whole-feature checks in a stand-in world (`tools/test/features.mjs`, run by the unit tests).
- (tn-15) {live} 0.14.4: a troll above 0 HP hit with fire: at its next turn start PF2e's regeneration card comes, no HP is healed and a GM-only line names fire; the turn after, it heals again. The same with a cold iron weapon on a creature its regeneration names.
- (tn-16) {live} 0.14.4: a defeated goblin with fast healing gets no HP at its turn start.
- (tn-17) {live} 0.14.4: an eidolon the summoner's player owns, frightened 2 and stunned 1: both go down on the summoner's turn.
- (tn-18) {live} 0.14.4: frightened 2 on a creature within 40 feet of a scarecrow: its turn end stops at 1; further off it goes to 0.
- (tn-19) {unit} 0.14.4: regeneration switched off, the dead not healed, eidolons, auras' wordings (`tools/test/sweep-d.mjs`).
- (tn-20) {unit} 0.14.11: Next Turn pressed fast across a round, with the queue free and busy (`tools/test/sweep-f.mjs`).
- (tn-21) {unit} 0.14.14: a familiar or other companion with its own place in the tracker acts on its own turn, not on its master's as well (`tools/test/sweep-d.mjs`).

## Traps
- When the last turn of a round ends, `pf2e.endTurn` fires after the combat has moved on, so `combat.round` is already the next round; the round the turn belonged to is `combat.previous.round` (seen live, 0.7.0).
- A condition granted by an effect is locked (`isLocked`) only when the grant restricts deleting it (`onDeleteActions.grantee: "restrict"`); a plain grant is a normal condition and drops as usual.
- A `run_script` on the bridge's page isn't the active GM while Angel is online: the api's turn jobs answer nothing there. Run them on the gm page.

## Open items
- An aura that must be switched on (Wrathful Presence) or that holds only creatures that failed its save (Dark Persona's Presence, Cute But Deadly) isn't counted at turn ends: the floor is the GM's.
