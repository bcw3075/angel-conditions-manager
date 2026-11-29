---
feature: dcs
files: [scripts/dcs.mjs, scripts/dclogic.mjs]
functions: []
dependsOn: [module]
since: 0.4.0
---
Remembered DCs and the save buttons: a condition put on after a save keeps that save's DC; sickened gets Retch, a condition whose source allows a new save gets a Save button at the end of the creature's turns; the GM sets a DC when none is known.

## Decisions
- **What it is for** (Rhea's wish 4, 2026-11-14: rolling to reduce sickened "already knowing the source's DC: we will want to figure out how to automate that correctly"; the design's R4, "sickened, then any 'until it saves' effect"; the Runner's packet reads them).
- **No feel round** (Rhea, 2026-11-28, 6:01 PM: "it's just, does it work"): self-tested and installed in PF2 Test with no round of hers.
- **Which save a condition takes** (Angel's call): every save with a source (the spell or ability that asked for it, from PF2e's own save card or a PF2e Toolbelt Target Helper row) is kept on the creature that rolled it for 10 minutes. A condition put on that creature in that time takes the DC of the newest kept save whose source's text names that condition (a condition an effect gives takes its effect's own source first). A condition put on up to 2 minutes before the save (the GM was quick) takes it too. Any result counts: "success: sickened 1, failure: sickened 2" is one DC. A higher value from a newer save takes the newer DC.
- **Which conditions** (Angel's call, from PF2e 8.7.0's conditions): those a save can put on, but never frightened, stunned, dying, wounded, doomed or persistent damage: their ends are PF2e's and PF2e Workbench's (design: "the new mod never reduces Frightened, Stunned, Dying, or persistent damage").
- **Retch** (PF2e 8.7.0's sickened text, remaster: "You can spend a single action retching in an attempt to recover, which lets you immediately attempt a Fortitude save against the DC of the effect that made you sickened. On a success, you reduce your sickened value by 1 (or by 2 on a critical success)"): a Retch button on the creature's cards rolls Fortitude against the remembered DC; the active GM's page lowers sickened by the result and the card says so, with the GM's Undo. The player spends the action; nothing is rolled without a press (Retch is a choice).
- **A new save at the end of its turns** (Angel's call): when the source's text lets the creature "attempt a new save" (or another saving throw) at the end of its turns, a card at the end of each of its turns has a Save button against the remembered DC; a success ends the condition, or lowers it by 1 (2 on a critical success) when the text says it reduces; when the text takes rounds off its duration (Paralyze), a critical success ends it and a success says the GM shortens it by a round. A condition an effect gives is not ended: the card says the GM ends it. This reads the text, so it is a best guess for unusual wordings.
- **Cards** (Angel's call): when a DC is remembered for something there is a button for (sickened's Retch, or a new save), a small card says so with the button (other conditions are remembered silently, for `api.dcsOf`), whispered to the GMs and the creature's owners (GMs only for a hidden token). In combat, at the start of each of its turns a creature with a remembered sickened gets a Retch reminder card. A sickened with no DC known gets the GM's "no DC known" card with Set DC; every card has the GM's Set DC / Change DC. Players see the DC only when PF2e's "Show DCs" metagame setting is on.
- **The Encounter Runner** (cm-1, and the Runner thread's answer 2026-11-29): a creature whose token has the Runner's Angel tick (the token flag `run` in the Encounter Builder's scope) gets no cards: the GM only presses buttons on the Runner's own card, so a reminder would be noise. Its DCs are still remembered, for the Runner's packet (`api.dcsOf(actor)`, to be read in a later Runner release). Reading a save off a card the Runner stamped `handled` is allowed (it writes nothing on that card and puts nothing on).

## How it works
- `recordSave` keeps a save on its bearer as the module's actor flag `saves` (`[{ key, dc, stat, degree, origin, source, by, names, how, at, card }]`, the newest 6 of the last 10 minutes): `names` are the conditions the source's text names (`conditionsNamed(plainText(...))`, PF2e's `@Localize` turned into words first), `how` whether it allows a new save (`newSaveRule`).
- Hooks (active GM only, through the module's queue): `createChatMessage` for PF2e's save cards (`onSaveCard`: a save with `flags.pf2e.origin`, or this module's own roll, which carries the roll option `acm:reduce:<slug>:<item id>:<retch|end|reduce>`); `updateChatMessage` for Toolbelt's save rows (Toolbelt's `targetHelper` flag: `saveVariants` with each row's result, the DC on the variant); `createItem` and `updateItem` (value raised) of a condition (`onCondition`, `pickSave`); `pf2e.startTurn` / `pf2e.endTurn` (`onTurn`).
- Since 0.5.0, a condition granted by the timed-condition tool's effect takes the DC typed in the tool (its `timed` flag) before any save is looked for (`set: "tool"`). A Retch or new save lowers it like any other; at 0 the tool's effect is deleted (the grant won't let the condition go alone), and the GM's Undo makes the effect again (its clock as it was) with the condition's value and DC, and posts a fresh card with Retch (the grant gives the condition a new id, so the old cards' buttons no longer reach it). The tool's DC card goes to GMs only when the GM hid the condition.
- The record is on the condition item: the module flag `dc` `{ dc, stat, source, by, origin, card, how ("retch" | "end" | "reduce"), set ("save" | "gm" | "tool"), at }`, so it goes when the condition goes.
- `rollReduce` rolls on the clicking page (`actor.saves[stat].roll({ dc, extraRollOptions })`); `handleReduce` on the active GM's page lowers or removes the condition (`ConditionManager.updateConditionValue`, or a delete at 0) and writes the module flag `reduce` on the save card; `undoReduce` puts the value (or the deleted condition, with its record) back.
- The module's cards carry `flags.angel-conditions-manager.handled` and `dcCard` `{ kind, actor, item, slug }`; `renderDcs` rebuilds their words on each page from the condition as it is now (the DC only where PF2e shows DCs) and adds the buttons for the GM and the owners.
- API: `dcsOf(actor)`, `setDC(actor, slug, dc, stat)`, `retch(actor, slug)`, `handleReduce(cardId)`, `undoReduce(cardId)`. The world setting `dcs` (on by default) switches it all off.

## Checks
- (dc-1) {live} {player} A spell with a Fortitude save that names sickened, cast by the GM at Test Hero: Test Player rolls the save from the card and fails; the GM puts sickened on: the condition keeps the DC and source, the card says so with Retch; Test Player sees the card (no DC with Show DCs off).
- (dc-2) {live} {player} Retch as Test Player: success sickened −1, critical success −2 (to 0: gone), failure unchanged; the save card's line says so; the GM's Undo puts it back with its DC.
- (dc-3) {live} The same through PF2e Toolbelt's Target Helper save row (no save card): the DC is remembered.
- (dc-4) {live} A monster's ability with an inline `@Check` that names a condition, saved by a player: the DC is remembered from the ability.
- (dc-5) {live} In combat: the Retch reminder at the start of the sickened creature's turn; for a creature with the Runner's Angel tick, no card, but `api.dcsOf` lists its DC.
- (dc-6) {live} A source whose text allows a new save at the end of the turn: the Save button on the turn-end card; a success ends the condition (or lowers it when the text says so); Undo.
- (dc-7) {live} A sickened put on by hand with no save: the GM's "no DC known" card; Set DC; then Retch works against it. A player sees no Set DC.
- (dc-8) {live} With the setting off nothing is remembered and no card posts; a monster turn run by the Runner doubles nothing.
- (dc-9) {unit} The pure logic: plain words, condition names, the new-save rule, save facts, which save a condition takes, the cards' words.

## Traps
- A test of the Runner's Do It from a script runs only on the runner's page (the Bridge's), with the request id, one step per call; from Angel's page it does nothing (0.4.0).
- A PF2e roll dialog opens on Angel's and Test Player's pages even with `skipDialog` (their "Always Show Dialog" is on): start the roll (or the API's retch) as a background job and press Roll with a real click. The dice rig (Foundry's randomUniform set to a constant u) gives d20 = 20 - floor(20u) (0.4.0).
- A hero point reroll deletes the first card, and an older Retch card of the same creature is still in the chat: the roll a reroll replaces is the creature's `lastReduce`, never a chat search (test build 2 counted a success twice) (0.4.0).

## Open items
- The new-save rule is read from the whole source text, not the result paragraph it sits in: Paralyze's turn-end save is offered after a failure too, though only its critical failure allows it.
