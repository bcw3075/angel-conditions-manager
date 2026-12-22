---
feature: timers
files: [scripts/timers.mjs, scripts/timerlogic.mjs]
functions: []
dependsOn: [module, dcs]
since: 0.5.0
---
The Timers list (every timed effect and affliction on the party and the scene's creatures, with the time left) and the timed-condition tool that replaces PF2e Toolbelt's Condition Manager.

## Decisions
- **What it is for** (Rhea's wish 1, 2026-11-14: "A way to track things that last awhile and trigger on their own when time gated things happen"; the design's R5).
- **The tool replaces Toolbelt's Condition Manager** (cm-0, Rhea 2026-11-28: "Not everything, just the condections manager"). It does what Toolbelt's does: a condition with its value, a duration (rounds, minutes, hours, days, until removed, until the encounter ends), when it ends (turn start, turn end, round end), whose turn it counts on (the origin, by default the creature whose turn it is, as Toolbelt), a label, and hidden from players (as PF2e marks an unidentified effect: its name and the DC card are hidden, the condition itself still shows on the sheet and the token); it is PF2e's own timed effect granting the condition, so PF2e ends it by itself. Toolbelt's tool is switched off for every user while the world setting `replaceToolbelt` is on (default on), so the two never both answer one condition.
- **Angel's additions** (the design's cm-0 notes, Angel's calls): no held key: an hourglass button on the token HUD (for the selected tokens when the HUD's token is one of them), an Add button on each creature in the Timers list, and a condition dropped on a creature in the Timers list opens the tool with it chosen (0.14.5: dropped anywhere else in the window, for the selected tokens). A normal drop of a condition on a token stays PF2e's (it isn't taken over). The source and a DC with its save can be typed in the tool: the condition it grants keeps that DC (the remembered DCs of 0.4.0, so a timed sickened has Retch). What the tool made shows in the Timers list, even "until removed".
- **The Timers list** (Angel's call): a GM window (the hourglass in the token controls), one block per creature: the party's members, the viewed scene's creatures and the encounter's combatants. It lists effects with a duration (not "unlimited" ones such as stances, unless the tool made them), sustained ones, the tool's, and (since 0.6.0) the module's afflictions with their stage and the time to the next save (`afflictions.md`). Time left reads in rounds while an encounter is running (under a minute, for every creature listed) and for a duration in rounds and by the world clock otherwise; each row has Open and End it now. It redraws by itself when items, the clock or the encounter change.
- **Who can use the tool** (Angel's call): the GM on any creature; a player on the creatures they own (as Toolbelt's, which was per user). Only the GM can hide one from players. The Timers list is the GM's. The effect's name names whose turn it ends on only when players can see that creature's name.
- **Split of R5** (Angel's call, 2026-11-29): R5 is two releases, so each is small enough to test fully: 0.5.0 the tool and the list; 0.6.0 afflictions (poisons and diseases from a failed save; on the module's own effect, since PF2e's affliction item can't be made in a release build) and their saves when the clock passes a stage.
- **No feel round** (Rhea, 2026-11-28, 6:01 PM: "it's just, does it work").

- **Holds in the tool and the list** (0.13.0, cm-11 recommended option, Rhea's answer pending): a hand-placed condition is plain; the GM can give it "Can't go below", "Can't be lowered" or "Doesn't drop by itself" in the tool (GM only), tied to the tool's effect. The Timers list shows each creature's holds that stand under its timers.
- **Counteract fields** (0.13.1): `putTimed` and `timedEffectData` take `counter` ({ rank, spell, item, running, traits }), kept on the timed flag for counteract; the tool itself sets none (a hand-placed source has no rank: the GM's, cm-11).
- **Names by PF2e's name rule** (0.13.4, code review CM-1): a timed effect's origin name and the tool's combatant list hide a name from players only when `nameHidden` says so (PF2e's "tokens determine NPC name visibility" rule on and the token's name hidden), as every other card does. Before, every NPC's name was treated as hidden while that rule was off.
- **New-save rules kept on the timed flag** (0.14.1): `putTimed` and `timedEffectData` take `rules` ({ how, dcDrop, escape }), kept on the timed flag, so a timed condition from a save keeps its Escape DC, its degree's new-save rule and a dropping DC (dcs.md).
- **Toolbelt put back** (0.13.6, code review CMS-6): which users' Toolbelt Condition Manager this module switched off is kept in the world setting `toolbeltWas`; switching "Switch off PF2e Toolbelt's Condition Manager" off puts each of them back on (only while Toolbelt is on; users switched off by 0.13.5 or before aren't known).
- **A length in rounds ends when the rules say** (0.14.3; Player Core, Durations: it goes down at the start of its owner's turns): PF2e counts an effect from the initiative of whoever's turn it is, so a condition put on during someone else's turn ran a round too long. The rounds given to PF2e are now worked out from whose turn it is and who it is counted on, for "until the end of its next turn" and "until the start of your next turn" as well.
- **A stunned with its Value left empty** in the tool is stunned with no value: it takes every action until its time is up (turns). The tool's hint says so once stunned is picked.
- **An effect that takes over another's time keeps its start** (0.14.3): the swap for another condition (lowering) doesn't begin the time again.
- **"Until the encounter ends" ends for everyone it was put on in that fight** (0.14.4): PF2e ends such effects only on the fight's own combatants, so the module ends its own on a creature outside the tracker (a familiar, a bystander, one taken off it) when the fight is deleted. One put on outside a fight, or in another, stays; so do all of them with PF2e's removal of expired effects off.

- **The window shows what is running** (0.14.5, CM-4: eleven creatures each said "No timers"): only creatures with a timer or a hold, or one line, "No timers running."; the Everyone tick (kept for the user) lists the rest, each still taking an Add and a drop. The footer stays: "Add a timed condition" for the selected tokens (greyed with "Select a token first"), Everyone, and the round or the world clock. As tall as its list up to a limit, until it is sized by hand.
- **The tool asks the usual five things first** (0.14.5, CM-5): Condition, Value, Lasts, Ends, Whose turn; Source, DC, Label, the holds and Hide from players are under More (kept open or closed for the user). What doesn't apply is greyed and says why (`look.md`).

## How it works
- **Which creatures the list shows** (0.13.5, code review CM-10, kept on purpose): the Timers list is a window the GM reads, so it shows the party, the viewed scene's creatures and the encounter's combatants, not every scene's (shared.mjs's `actorsAround` is for sweeps that act).
- `timedEffectData` (pure) builds the effect: `system.duration` from `cleanDuration`, a `GrantItem` of the condition with `onDeleteActions.grantee: "restrict"` (the condition can't be removed apart from it), the value as a `badge-value` override alteration (written once at grant time: the granted condition is a real item, its value can change later), `system.context.origin` for someone else's turn, `system.unidentified` for hidden, the token icon off (`tokenIcon`), and the module flag `timed` `{ slug, value, dc, stat, source, by, hidden }`.
- `putTimed(actorOrToken, opts)` makes it (the caller must own the actor); `openTool({ tokens, slug })` is the DialogV2 window (a fresh id each time).
- `onCondition` (dcs): a condition granted by an effect whose `timed` flag has a DC keeps it (`set: "tool"`).
- `timersOf(actor)` reads `remainingDuration` (PF2e works it out from the effect's start and the clock, or the encounter's turn) of each effect, and (0.6.0) an affliction's `nextAt` on the clock, or its `turns` left in an encounter; `timerList()` covers `creatures()`. The window is an ApplicationV2 drawn from a string, redrawn (debounced) on item, world time, combat, combatant and token hooks.
- `switchOffToolbelt()` on `ready` (active GM, setting `replaceToolbelt`): every user's stored `pf2e-toolbelt.conditionManager.enabled` Setting document that is true is updated to false (a GM can update another user's setting); Toolbelt's own `onChange` then drops its key on that user's page.
- Left toolbar (GM only, `timersTool`): with the fight tools, in Encounter Builder's group `encounters` at place 3 (Rhea, 2026-12-22, "A: two buttons, Fights and Maps"); without that module, in the token controls. The hook is registered from `setup`, so the group is there whichever module loads first. Encounter Builder's select tool (up to 0.67.2) lacked `interaction` and `control`, so no token could be clicked in its group: `timersTool` sets them. Token HUD: `renderTokenHUD`, a `control-icon` button in the left column (owners).
- API: `timers()`, `timerList()`, `timersOf(actor)`, `openTool(tokens, slug)`, `putTimed(...)`, `switchOffToolbelt()`.

## Checks
- (tm-1) {live} The tool from the token HUD's hourglass as the GM: frightened 2 for 2 rounds, ending at the start of a goblin's turn, on Test Hero: the effect is made with frightened 2 granted; in an encounter it ends at the start of the goblin's turn after 2 rounds (PF2e removes it and the frightened with it).
- (tm-2) {live} Every unit and ending: rounds (turn start, turn end, round end), minutes, hours and days by the world clock out of combat (moving the clock ends it), until removed, until the encounter ends (ends with the encounter).
- (tm-3) {live} {player} As Test Player on Test Hero, from the token HUD: the tool opens, has no Hide from players, puts the condition on; on a creature Test Player doesn't own there is no hourglass.
- (tm-4) {live} {player} Hidden from players: the GM's hidden timed condition shows to Test Player as an unidentified effect.
- (tm-5) {live} Source and DC in the tool: a timed sickened with DC 18 keeps it (`api.dcsOf`), its card has Retch, and a Retch lowers it; the Timers list shows the DC and the source.
- (tm-6) {live} The Timers list: opens from the left toolbar's hourglass (tm-22) (GM only; no button for Test Player); lists the party, the scene's creatures and combatants with their timed effects (a buff spell effect, the tool's), soonest first, the time left in rounds in an encounter and by the clock outside one; redraws when the clock moves or a round passes; Open and End it now work; Add and a dropped condition open the tool for that creature.
- (tm-7) {live} PF2e Toolbelt's Condition Manager is switched off for every user that had it on, after a reload; with the setting off it is left alone.
- (tm-8) {live} A Runner monster turn with a timed condition on its target doubles nothing, and R4's turn-start and turn-end cards still come.
- (tm-9) {unit} The pure logic: durations, time left in words, the tool's effect data, which effects are timers, their order and words.
- (tm-10) {live} The tool as GM shows the three hold fields, as Test Player none; a hold given there shows on the Timers list and goes with the effect.
- (tm-11) {live} {player} With PF2e's name visibility rule off, a condition timed to end on an NPC's turn keeps the NPC's name on the effect.
- (tm-12) {live} 0.14.3: put on during another creature's turn, "1 round, turn end" ends at the end of the bearer's own next turn, and "1 round, turn start" counted on a caster ends at the start of the caster's next turn.
- (tm-13) {unit} 0.14.3: every order of turn, bearer and origin: the whole-feature checks in a stand-in world (`tools/test/features.mjs`, run by the unit tests).
- (tm-14) {live} 0.14.4: in a fight, a condition "until the encounter ends" on a creature that isn't in the tracker: it goes when the fight is deleted.
- (tm-15) {unit} 0.14.4: the same, with one put on before the fight that stays (`tools/test/sweep-d.mjs`).

- (tm-20) {live} 0.14.5: the Timers window with nothing running, with one timer, and with Everyone on: Add with no token selected is greyed and says why, and lights as one is selected; a condition dropped on the empty list opens the tool for the selected token, on a row for that creature; a poison on a row afflicts it.
- (tm-21) {live} {player} 0.14.5: the tool as the GM and as Test Player: Value greyed for Blinded, the number and the endings greyed for "Until removed", all come back; More stays as it was left; every field under More still counts; "Put it on" on screen at 760 high with More open.
- (tm-22) {live} 0.14.5: Timers is the third of the fight tools for the GM, tooltip "Timers", and opens the list; with Encounter Builder switched off it is in the token controls; a player has it in neither.
- (tm-23) {live} 0.14.5: a poison dropped beside the rows asks before it afflicts the selected tokens; Cancel does nothing.

## Traps
- A recreated effect gets a new start from PF2e: an Undo that makes the tool's effect again puts its old `system.start` back (test build 3 restarted 10 minutes).
- PF2e ends a timed effect by the clock only out of an encounter: in one, moving the world clock leaves an expired effect on until the next turn event (seen 0.5.0 test build 1: three expired effects stayed during a fight, and went at the next clock tick after it ended).
- The granted condition's own name already carries its value ("Frightened 2"): the Timers list uses it as it is (test build 1 showed "Frightened 2 2").

## Open items
