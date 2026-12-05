---
feature: afflictions
files: [scripts/afflict.mjs, scripts/afflictlogic.mjs]
functions: []
dependsOn: [module, dcs, timers]
since: 0.6.0
---
Poisons and diseases run by themselves: a failed save against one puts it on as an affliction, each stage's conditions go on and its damage is applied, and when a stage's time is up the creature saves again and the stage goes up or down by the rules, until it ends.

## Decisions
- **A Runner monster's poisonous Strike** (0.11.0, cm-7: bookkeeping is this module's for every creature): the Encounter Runner stamps its Strike's attack card `handled` and hands it over with `handOver: "poison"` (Encounter Builder 0.49.0); the hit then asks for the target's first save exactly as a player's or the GM's Strike does. Nothing else on that card is touched.
- **What it is for** (Rhea's wish 1, 2026-11-14: "A way to track things that last awhile and trigger on their own when time gated things happen"; the design's R5: "things due 'every hour / every day' (affliction saves, a disease's daily save) roll or prompt when the clock passes them, in combat or out"). R5 part 2 (the split is Angel's call, `timers.md`). No feel round (Rhea, 2026-11-28, 6:01 PM: "it's just, does it work").
- **Its own effect, not PF2e's affliction item** (Angel's call, forced): the design planned PF2e's `affliction` item type, but PF2e 8.7.0 throws "Affliction items are not available in production builds" from its constructor (probed live 2026-11-29), so none can be made. The module keeps an affliction on a plain effect (unlimited duration, so PF2e never ends it; its name says the stage: "Arsenic (stage 2)") with the affliction in the module's flag `affliction`.
- **Read from the text** (Angel's call): PF2e 8.7.0 keeps poisons and diseases as text (consumables and creature abilities): `Saving Throw` (DC and save), `Onset`, `Maximum Duration`, and `Stage N <effects> (<length>)`. A stage's conditions with their values and its damage are read from the words; a length in dice ("1d4 hours") is rolled when the stage begins; a stage that says "dead" is left to the GM (the card says it).
- **When it starts** (Angel's call): a failed save (PF2e's save card, or Toolbelt's save row) whose source is an item with the poison, disease or curse trait, or with stages and a Saving Throw. Failure: stage 1; critical failure: stage 2 (the rules). With an onset, nothing happens until the onset ends, then that stage. The GM can also drop a poison or disease on a creature in the Timers list (counted as a failed save), or use the API.
- **A new exposure** (the rules, Player Core "Multiple Exposures"): a failed save against a poison already in its stages raises it by 1 (2 on a critical failure), with no new maximum duration; a disease or curse already there, or a poison still in its onset, changes nothing.
- **The saves** (the rules): at the end of a stage's length, a save against the affliction's DC: critical success −2 stages, success −1, failure +1, critical failure +2, never above the last stage; below stage 1 it ends; a virulent one needs two successes in a row to go down 1, and a critical success lowers it only 1. A failure at the last stage keeps it there and its effects come again. Its maximum duration counts from the end of the onset (an onset can be longer than the maximum, Arsenic's 10 minutes and 5).
- **When a stage's time is up** (Angel's call): a length in rounds during an encounter counts the creature's own turns (a turn that begins after the stage began; the save at that turn's end); everything else by the world clock (which moves 6 seconds a round in an encounter), so jumping the clock a day rolls every save that day held, one after another.
- **Who rolls** (Angel's call, the brief): a creature a player owns gets a card with a Save button (its owners and the GM can press it); any other creature (an NPC, and one the Runner plays: a stage save is no decision) is rolled on the active GM's page, privately. The save carries the affliction's traits as roll options (`item:trait:poison`), so Treat Poison's and Treat Disease's bonus effects (0.3.0) count and go.
- **Cards** (Angel's call): one short card per change (afflicted, onset over, exposed again, a save's result, the maximum reached), to the GMs and the creature's owners, or to the GMs only for a creature no player owns. The cards that change a stage (afflicted, exposed again, a save's result) have the GM's Undo: the affliction as it was, its conditions with it, and that card's damage taken back (PF2e's own damage Undo); the save due is then asked again. A hero point's reroll (of the first save or a stage save) replaces the first result the same way. The affliction put back keeps its own clock (0.6.1: through `restoreCopies`, effects.md).
- **A Strike that hits with a poison** (Angel's call, found in af-8): an attack card that hits, whose weapon's attack effects name a poison or disease ability of the attacker (Giant Centipede Venom), posts an exposure card for the target: a Save button for a creature a player owns, rolled at once for any other. The Runner's own cards are left alone (the card-ownership contract), so a monster the Runner plays doesn't prompt it yet (open item 1).
- **A creature no player owns** keeps its affliction from players: its effect is unidentified, with no token icon, its cards and its saves go to the GMs only.
- **Damage** is applied by itself (Rhea's full-automation rule), through PF2e's `applyDamage`, so immunities and resistances count and the damage-taken card has its Undo; persistent damage goes on as PF2e's condition (DC 15). With no token on the viewed scene the card says to apply it by hand.
- **Sickened from a stage** keeps the affliction's DC for Retch (0.4.0), quietly (each stage makes it again): a Retch lowers it until the next stage; unless the text says it can't be reduced or doesn't improve (Arsenic, Putrid Plague), then no Retch.
- **The setting** `afflictions` (on by default) switches it all off.

## How it works
- `parseAffliction(html, { traits })` (pure): `damageWords` turns `@Damage[...]` into words, `plainText` the rest; `stageConditions`, `stageDamage`, `parseDuration`. `initialStage`, `exposeAgain`, `stageAfterSave`, `nextDue` are the rules; `afflictWords` the cards.
- `afflict(actor, item, { degree, dc, stat, key, reroll })`: the save's key (its card, or card, variant and token for a Toolbelt row) is kept in the actor's flag `exposures` with the card that says what it did, so a page reading the rows again changes nothing, and a reroll of the first save (a new degree for the same key, or PF2e's reroll card: the latest exposure from that source within 5 minutes) puts that card's state back and acts on the new result (a success takes the affliction off).
- `onStrikeHit` (an attack-roll card nobody else owns that hits): `rollExposure` rolls with the option `acm:expose:<card id>`; `handleExposeSave` marks the card used and calls `afflict` with the ability as the source.
- The effect's flag: `{ source, origin, traits, dc, stat, virulent, noReduce, stages, onset, onsetSeconds, max, maxSeconds, stage, onsetStage, stagesFrom, endsAt, stageAt, nextAt, turns, passes, seq, asked, hidden }`, written whole each time. `seq` counts the saves: a save card names it (roll option `acm:afflict:<effect id>:<seq>`), so an old card's save does nothing.
- `enterStage`: rolls a dice length, sets `nextAt` (and `turns` for rounds in an encounter), takes the last stage's conditions off and puts the new ones on (each with `flags.pf2e.grantedBy.id` the effect and the module flag `afflicted`), applies the damage.
- Hooks on the active GM's page, through the module's queue: `updateWorldTime` and `deleteCombat` (`sweep`: every afflicted creature in the world and on the viewed scene), `pf2e.startTurn` / `pf2e.endTurn` (the turns), and `deleteItem` (an affliction ended by hand takes its conditions). The save card goes through dcs' save-card hook (`saveFacts` reads the roll option; `handleStageSave`).
- The Timers list shows each affliction: its stage, the time to its next save (or to the onset's end), "the save is waiting" while a player's Save is due.
- API: `afflict(target, item, { degree })`, `afflictionsOf(actor)`, `stageSave(actor, effectId)`, `handleStageSave(cardId)`, `undoAfflict(cardId)`, `sweep()`.

Restoration (restoration feature, 0.12.1) lessens a poison through `lowerStage` (never below stage 1, no damage, the exposure marked `restored` so it can't be lessened by restoration again) and its Undo puts the affliction back whole through `restoreStage`.

## Checks
- (af-1) {live} A creature ability with a poison (Giant Centipede Venom): Test Hero fails its save (Toolbelt's row, real click): the affliction goes on at stage 1 with its card; its damage is applied (PF2e's damage-taken card); in an encounter the save comes at the end of Test Hero's next turn as a card with a Save button (Test Player's real click); failure raises it to stage 2 with off-guard; success lowers it; it ends below stage 1, its conditions with it.
- (af-2) {live} An NPC's affliction is rolled by itself on the active GM's page (a GM-only card, a private roll), in an encounter at the end of its own turn.
- (af-3) {live} Out of an encounter by the world clock: an onset (Arsenic: nothing for 10 minutes, then stage 1 with sickened 1 and damage), the stage saves as the clock passes each minute, the maximum duration ending it; a disease's 1-day stages, the clock moved by days (each save in turn); a dice length rolled.
- (af-4) {live} A critical failure starts at stage 2; a new failed exposure to the same poison raises it; a disease twice changes nothing; a reroll of the first save that succeeds takes it off.
- (af-5) {live} The GM's Undo on a save's card puts the stage and its conditions back; on the first card it takes the affliction off; ending it by hand (the Timers list's End it now) takes its conditions.
- (af-6) {live} Sickened from a stage has Retch with the affliction's DC; Arsenic's has none; Treat Poison's bonus counts on the stage save and goes.
- (af-7) {live} The Timers list shows each affliction with its stage and the time to its next save; dropping a poison on a creature there afflicts it.
- (af-8) {live} A Runner monster turn with a poisonous Strike (the giant centipede) doubles nothing (the Runner's cards are left alone); the GM's own Strike with it that hits Test Hero posts the exposure card, Test Player's Save (a real click, a failure) afflicts it once; on an NPC the save is rolled by itself, privately.
- (af-9) {live} With `afflictions` off, a failed save against a poison does nothing.
- (af-10) {unit} The pure logic: reading the texts (PF2e 8.7.0's Arsenic, Giant Centipede Venom, Putrid Plague), the stage rules (virulent too), the words and the clock.
- (af-11) {live} A Runner monster's poisonous Strike hits a creature: its stamped attack card, handed over ("poison"), asks for the first save (rolled for a monster, a Save button for a player's creature); with no hand-over nothing happens.

## Traps
- PF2e 8.7.0's affliction item can't be made in a release build (its constructor throws): don't plan on it.
- A PF2e check's privacy is `messageMode` ("gm"), not `rollMode`: test build 1's NPC save was public.
- A hero point's reroll is a new card with a new id: match it to what it rerolls by its source, not the card.

## Open items
