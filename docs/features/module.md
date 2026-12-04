---
feature: module
files: [scripts/main.mjs, module.json, tools/test/unit.mjs, tools/setup/calendar-off.js]
functions: []
dependsOn: []
since: 0.1.0
---
The module itself: its settings, its hooks (who acts where), the API other modules and tests use, and the card-ownership contract with the Encounter Runner.

## Decisions
- **Needs only PF2e** (Rhea, 2026-11-28: "Should this mod take over everything from Toolbelt? So it's not requiring another mod to function?"). PF2e Toolbelt, PF2e Visioner and PF2e Workbench are used when present and skipped when not (Toolbelt's Target Helper targets on a card, when there; since 0.2.0 Visioner's per-observer visibility for the flat checks; since 0.3.0 Workbench's Treat Wounds and Battle Medicine macro cards for the after-effects). Since 0.7.0 (cm-6) this module also takes over Workbench's condition automation and switches those Workbench settings off (`turns.md`; since 0.8.0 its dying settings too, `dying.md`); without Workbench it does the same jobs.
- **Whoever made a card owns what it causes** (cm-1, Rhea 2026-11-28: "Go with option 1 for now. We can always rebuild them to split it later if we need to"). Monster turns stay the Encounter Runner's; this module does the players', the GM's own casts, after-effects (0.3.0), DCs (0.4.0) and the clock (0.5.0: the Timers list and the timed-condition tool; 0.6.0: afflictions). A card carrying `flags.angel-conditions-manager.handled` (the API's `HANDLED`) is never acted on.
- **The Runner's cards** (the card-ownership contract): since Encounter Builder 0.47.3 (2026-11-28, seen live) every card a monster's step makes carries the `handled` flag and is skipped. The older guard stays as a fallback, for an older Encounter Builder and any card a turn makes outside a step: a card written by the account the Encounter Builder's `runner` setting names (default Angel Bridge) is treated as the Runner's while the Encounter Builder is active. So a spell cast by hand while signed in as that account gets no automatic buff (Angel's call: that account is the Runner's, not a person's).
- **The API** (cm-2, Angel's call): `applyEffect`, `effectsFrom`, `ownedElsewhere`, `handleCast`, `undo`, `HANDLED`; since 0.2.0 `flatCheck(attackerToken, targetToken)` and `voidFlat(cardId, index)`; since 0.3.0 `handleAfter(cardId)` and `undoAfter(cardId)`; since 0.4.0 `dcsOf(actor)` (for the Runner's packet), `setDC`, `retch`, `handleReduce(cardId)` and `undoReduce(cardId)`; since 0.5.0 `timers()`, `timerList()`, `timersOf(actor)`, `openTool(tokens, slug)`, `putTimed(actorOrToken, opts)` and `switchOffToolbelt()`; since 0.6.0 `afflict`, `afflictionsOf`, `stageSave`, `handleStageSave`, `undoAfflict` and `sweep` (`afflictions.md`); since 0.7.0 `stunReductionOf` and the turn jobs (`turns.md`); since 0.8.0 `dyingOf`, `knockout`, `hurt`, `healedUp`, `recovery`, `damageTaken`, `recoveryTurn` and `undoDying` (`dying.md`); since 0.9.0 `enemyDown`, `knockedOutInstead` and `usesDying` (`dying.md`); since 0.10.0 `handleManeuver(cardId, { force })`, `undoManeuver`, `maneuverChoice`, `grip(grapplerToken, targetToken, what)` and `turnEdge` (`maneuvers.md`); since 0.11.0 `handOvers()` (the jobs this world's settings let a stamped card hand over), `holdersOf(actor)` and `retch(actor, slug, { skipDialog })`. Since 0.12.0 `damageAbilitiesOf(actor)`, `fireAbility(actor, itemId, dealt)`, `handleDamageTaken(cardId)`, `handleTriggerSave(cardId)`, `rollTriggerSave(cardId, row)` and `undoTrigger(cardId)` (`damage-abilities.md`). Since 0.12.0 PF2e's `applyDamage` is wrapped on every page (libWrapper when it is on, else a plain wrap) to note what a blow dealt (`damage-abilities.md`). The Runner keeps its own tested copy of its effect code for now.
- **Hand-overs** (0.11.0, cm-7): a card stamped `handled` stays the other module's, except for the one job its `flags.angel-conditions-manager.handOver` names: "retch" (`dcs.md`), "escape" (`maneuvers.md`) or "poison" (`afflictions.md`). `handedOver(message, job)` in `effect.mjs` is the one test.
- **The name** (cm-3, Rhea 2026-11-28): "Conditions Manager"; the id `angel-conditions-manager` (no Foundry package by that id, checked on foundryvtt.com 2026-11-28).

## How it works
- `init`: the world settings `flatChecks`, `buffs`, (0.3.0) `afterEffects`, (0.4.0) `dcs`, (0.5.0) `replaceToolbelt`, (0.6.0) `afflictions`, (0.7.0) `turns` and `replaceWorkbench`, (0.8.0) `dying` (all on by default; hidden: `workbenchWas`, and per browser `workbenchWasClient`), (0.5.0) the Timers' hooks (`timerHooks`: redraws, the token controls' button, the token HUD's hourglass), (0.4.0) the remembered DCs' own hooks (`dcHooks`: save cards, Toolbelt's save rows, conditions made or raised, turn start and end), (0.6.0) the afflictions' (`afflictHooks`: the clock, turns, an affliction ended by hand), (0.7.0) turn start and end (`turnHooks`: `pf2e.startTurn`, `pf2e.endTurn`, persistent damage cards, the stunned card), and (0.8.0) dying (`dyingHooks`: HP updates, damage-taken and recovery cards, dying removed, unconscious made, the recovery prompt at turn start).
- `preCreateChatMessage` on every page: the casting page keeps its user's targets on a cast card (`stampTargets`), and since 0.3.0 on a Treat Wounds, Treat Poison or Treat Disease check (`wantsTargets`).
- `createChatMessage`: only on the active GM's page (`game.users.activeGM`), a card that asks for flat checks (setting `flatChecks`), a cast card (setting `buffs`) or a card that leaves an after-effect (setting `afterEffects`) goes into a queue (one card at a time, in order): `handleFlat` first, then `handleCast` with what the flat checks blocked or lost, then `handleAfter` (nothing when the action was lost), then (0.10.0, setting `maneuvers`) `handleManeuver` for a basic action's card (nothing when the action was lost or its target's flat check failed; whose turn it was is read as the card posts).
- `renderChatMessageHTML`: every page draws the card's lines (`renderLine`, `renderFlat`, `renderAfter`, `renderDcs`, `renderAfflict`, `renderManeuver`).
- `init` registers each part's setting and its hooks (`dcHooks`, `maneuverHooks`, `timerHooks`, `afflictHooks`, `turnHooks`, `dyingHooks`).
- `ready`: `game.modules.get("angel-conditions-manager").api`; (0.5.0) on the active GM's page, PF2e Toolbelt's Condition Manager switched off for every user while `replaceToolbelt` is on.
- Hook handlers have block bodies; the unit tests check every `Hooks.on` in `scripts/`.

## Checks
- (md-1) {live} The module loads in PF2 Test with no console error on the Bridge's page, Angel's and Test Player's; `api` is there; the setting shows in Configure Settings.
- (md-2) {live} Only the active GM's page acts: with two GM pages online, one cast puts the effect on once (one card line, one effect).
- (md-3) {live} A card stamped `flags.angel-conditions-manager.handled` is left alone (no effect, no line).
- (md-4) {live} With the setting off, a buff cast does nothing; with `flatChecks` off, no flat check rolls.
- (md-5) {unit} Hook handlers have block bodies.

## Traps

## Open items
