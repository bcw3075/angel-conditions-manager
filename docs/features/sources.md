---
feature: sources
files: [scripts/sources.mjs, scripts/sourcelogic.mjs]
functions: []
dependsOn: [timers, afflictions, module]
since: 0.13.0
---
The source record: what holds each condition (a floor, a lock, a stop on its own decline, each ended by what its text ties it to), the spells running with no effect item, and the one path every feature uses to lower or end a condition, on every copy.

## Decisions
- **Why** (the whole-game conditions audit, 2026-12-05; Rhea's cm-9 decision card, 4:03 PM Eastern: "Lowering, holding, ending" first). The module kept no record of where a condition came from, so floors (Dirge of Doom), locks ("you can't reduce your sickened condition while affected"), tied conditions and its own lowering of copies it had put on itself were all missed. Rejected: saves that aren't spells first; riders on a hit first.
- **Split at counteract** (Angel's call, allowed by the brief): 0.13.0 is the record, the one lowering and ending path, floors, locks, steady holds, the B5, B6 and D5 rows, turn-end auras and Dirge of Doom; 0.13.1 is counteract (a spell's conditions ending when the spell does), first aid and persistent-damage help, and Interact buttons.
- **Conditions stay PF2e's items**: a hold is a record on the creature (`flags[ID].holds`), not a new kind of condition, so PF2e's sheet, its rules and other modules see nothing new.
- **Lowering lowers every copy** (Rules 2456, Player Core: "if you have multiple instances of a condition... reducing the value reduces all of them"); removing removes every copy. A new save that ends one source ends only that source's copy (`only`).
- **A hold nothing can end is never made** (Angel's call): each hold keeps only ties this module can test (a time, a turn, the spell's duration, the area, an effect, an affliction, an item, a condition, persistent damage). A hold tied to something it can't tell ("except by magic" with no end, "until you rest") goes to the GM on a GM-only line, so no condition is held for ever by a misreading.
- **Steady is frightened only**: the only condition that goes down by itself at the end of each turn.
- **A hand-placed condition is plain** (cm-11, the recommended option; Rhea's answer pending): the GM gives it a floor, a lock or a steady hold in the timed-condition tool when it matters.
- **Setting** "Remember what holds a condition" (on by default): off, no hold is made and none counts (an affliction's own "can't be reduced" still locks its copy, as since 0.6.0).

- **A hold in one labelled case is not the effect's** (live test, 2026-12-05): Fungal Rot's effect quotes "can't reduce ... below 1 for 1 hour" in its Severe Backlash paragraph, but the same effect is used for a moderate backlash; a paragraph that opens with a bold label is one case of several and is left out of an effect's holds (the GM's). The same hold read twice (the effect and its source both quote it) is made once.
- **A running spell of whole rounds is timed by turns in its own fight, and a turn end is judged at its own time and place** (0.13.3, found live 2026-12-06: Dirge of Doom's floor failed at the turn end of a goblin that was last in the round). The world clock moves only when a round changes, and core sends that move before the fight's own update, so a 1-round spell read as over at the end of the turn that closed its round, and (the review's finding) a spell cast late in a round would read as over during the next round's earlier turns. By the rules a duration in rounds ends at the start of its caster's turn N rounds on: `runningAlive` now counts that from the running record's `cast` turn while its fight is started (`roundsAlive`), and falls back to the clock otherwise. Frightened's turn-end drop and the turn-end auras pass the turn end's own time and place (`turnEndTime`, read in the hook before the queue) to `lowerCondition` (`at`, `pos`), so time ties are judged before the clock's advance too. Rejected: a fixed one-round grace on every time tie (it would keep holds that should end).
- **A copy that ends by itself is never "has it already"** (0.14.3): `gainPlain` puts a condition with no end of its own on beside a timed one, an affliction's or an effect's, so a lasting frightened stays when the 1-round one ends. Every path that gives a plain condition uses it (spell saves, Demoralize, damage abilities, the swaps).
- **"They can't naturally recover from this fear while in the area" is a steady hold** (0.14.4; Effect: Despair, Effect: Utter Despair): tied to the effect, which PF2e takes off as the creature leaves the area. It keeps only the frightened that effect gives; another frightened beside it goes down as always.
- **A hold from an effect that can't be timed is said** (0.14.4): a GM-only line quotes the words (Demon's Knot, Ebon Fulcrum Lens, Terrifying Mien); before, it was dropped without a word. Never for this module's own afflictions (0.14.5, found live: Arsenic dropped on a creature told the GM to keep track of a lock the affliction already holds), and a condition's own text, linked in a description, is not read.
- **What a lowering's Undo puts back costs no hit points** (0.14.4, `sameHp`): PF2e takes the creature's level for each step of drained it sees put on, also when an Undo does it; the hit points go back to what they were.

## How it works
`sourcelogic.mjs` is pure. `readHolds(text, { given })` reads "can't reduce ... below N" (floor), "can't reduce / can't be removed [except by magic]" (lock) and "doesn't decrease" (steady, frightened) sentence by sentence; `tiesOf(words)` reads what the whole sentence ties it to. `tieStands(tie, state)`, `holdOn(holds, { magic })` (the floor, lock and steady that stand) and `lowerPlan(copies, by, hold)` (rows per copy, or blocked by lock or floor) decide; `holdWords` writes a line.
`sources.mjs`: `holdsOf`, `holdStands` (each tie against the world: world time, `turnPassed` from the combat and the turn the hold was made, `runningAlive` for a running spell, the effect or affliction still on, the creature still within the area's feet of its center token, the item kept). A hold whose condition is gone is dropped (after 3 seconds, so a condition put on just after its hold isn't). `addHolds(actor, holds, source, { turnOf })`, `dropHolds`, `pruneHolds`. `holdsFromEffect` (active GM, `createItem` of an effect not this module's timed one) reads the effect's text plus its "Granted by" and origin item; sentences about enemies or allies are an aura's and left out.
Running spells: `recordRunning(message)` keeps a real cast with a duration on its caster (`flags[ID].running`: key = the card id, uuid, rank, DC, start time, seconds, targets), for "for the spell's duration" ties (lowering's cast hook calls it).
The one path: `copiesOf(actor, slug)` lists each copy (base; timed: this module's timed effect gives it; affliction: an affliction of this module; granted: another effect's grant; an affliction's `noReduce` locks its copy). `lowerCondition(actor, slug, by, { magic, turnEnd, floor, why, only })` takes the holds that stand (and PF2e Workbench's minimum frightened), stops on steady at a turn end, on a lock, or at the floor, then lowers each copy: a value update (a timed copy's effect keeps the new value), or a delete (a timed copy deletes its effect; a locked grant is left, `held`). It answers `{ from, to, rows, blocked, why, floor, changes }`; `restoreLowered(actor, changes)` puts the changes back for an Undo. `endCondition` is `lowerCondition(..., Infinity)`.
Users: turns (frightened's turn-end drop), dcs (Retch, a new save), restoration (with `magic`), spell saves (holds from a degree's text), lowering, the timed-condition tool (`holdFromTool`) and the Timers list (`holdLines`).

## Checks
- (src-1) {unit} `readHolds` (Dirge of Doom's floor tied to the area, a fungal rot's hour, a poison's lock while affected, "except by magic" left to the GM, a steady frightened to the end of its next turn), `tieStands`, `holdOn`, `lowerPlan` (every copy lowered to the floor; blocked by lock or floor), `holdWords`.
- (src-2) {live} Frightened 2 on a creature as a base copy and frightened 1 from the timed-condition tool: a turn end lowers both (2→1 and the timed one ends with its effect). (Frightened's turn-end drop has no card, as Workbench's had none.)
- (src-3) {live} The timed-condition tool with "Can't go below 1": the turn end stops at 1; the Timers list shows the hold line; when the effect runs out the hold is gone.
- (src-4) {live} "Can't be lowered" from the tool: a Retch success lowers nothing and the card says it is held; "Doesn't drop by itself": frightened stays at the turn end.
- (src-5) {live} An effect whose text says "can't reduce ... below 1 for 1 hour" put on a creature: a hold is made on it; advancing the world clock an hour ends it. Fungal Rot's effect, whose hold sits in its "Severe Backlash" paragraph, makes none.
- (src-6) {live} With the setting off, no hold is made by any path and none counts.

- **Every real cast is a running spell** (0.13.2): `recordRunning` is called for every real cast card that isn't another module's (main.mjs, first in the queue), with the turn it was cast in (`castTurn`) and `kept: null`; a second call for the same card answers the first record. `spell-ending.md` ends what hangs on it.
- (src-7) {live} A 1-round Dirge of Doom cast by Test Player's character on its turn, the enemy last in the round (an Encounter Runner monster with frightened 1): at that monster's turn end frightened stays 1 (the floor stands), Runner steps apply once; at the next turn end after the spell is over it drops.
- (src-8) {unit} 0.14.3: a lasting condition beside a short one, and a value that arrives lower: the whole-feature checks in a stand-in world (`tools/test/features.mjs`, run by the unit tests).
- (src-9) {live} 0.14.4: a creature walks into a mummy's Despair aura: Effect: Despair and frightened 1 come, stay through its turn ends, and both go when it leaves; a frightened 3 put on inside goes down to 1.
- (src-10) {live} 0.14.4: Effect: Demon's Knot put on: a GM-only line with its words, and no hold.
- (src-11) {unit} 0.14.4: both, in the stand-in world (`tools/test/sweep-d.mjs`).
- (src-12) {unit} 0.14.5: an affliction with "can't reduce ... while affected" leaves nothing to the GM; the same words on another effect do (`tools/test/features.mjs`).
- (src-13) {live} 0.14.5: Arsenic dropped on a creature: its card, and no "Yours to keep track of" line.

## Traps
- A hold made just before its condition would be dropped at once as "condition gone": `holdStands` waits 3 seconds of real time first (world time may not move out of combat).
- `readHolds` must read ties from the whole sentence: "while they remain in the area" can come before or after the "can't reduce" clause.
- At a turn end that closes the round the world clock is already one round on (core sends `worldTime` before the fight's update; seen live 2026-12-06): judge time and running-spell ties at `turnEndTime(combatant)`, read in the `pf2e.endTurn` hook before anything awaits.

## Open items
- Out of combat the world clock doesn't move, so a 1-round spell stays running (and a hold tied to it stands) until the clock moves or a fight's rounds pass; the area tie still ends it when the creature leaves.
- Counteract was built in 0.13.1 (`counteract.md`); conditions ending with their spell in 0.13.2 (`spell-ending.md`).
- An equipment activation (Fearless Sash, Vambrace) posts the same card as showing it in chat: left to the GM.
