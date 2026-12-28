---
feature: lowering
files: [scripts/lowering.mjs, scripts/lowerlogic.mjs]
functions: []
dependsOn: [sources, buffs, module]
since: 0.13.0
---
Feats, actions and items that lower conditions: a creature's own abilities as a condition arrives (Bravery), a flat check to avoid one (Evade Doom), a feat, action or consumable used from the sheet (Coin of Comfort), turn-end auras (Aura of Courage, Aura of Despair) and area spells with a floor on enemies (Dirge of Doom).

## Decisions
- **Why**: the audit's rows B5 (reduced as it arrives), B6 (a flat check when it would arrive), D5 (lowered by a use) and the turn-end auras, under Rhea's cm-9 decision (2026-12-05 4:03 PM Eastern) and her 3:45 PM rule that every spell and ability that clears or lowers conditions is the module's job.
- **Several "reduce it by 1" abilities don't add up** (Angel's call, by the rules' "the same thing doesn't stack"): the biggest counts.
- **An effect's grant can't be refused**: a granted condition arriving through Bravery stays at 1 at least (the effect would make it again).
- **A use that offers a choice** goes to the user's players and the GM as buttons; a degree paragraph (Critical Success, Success...) hangs on a check and is left to the GM, never read as the use itself.
- **Area spells**: the enemies in the emanation when cast gain the condition, with the floor tied to the area and the spell's duration (cm-5: fixed when cast; the floor ends on leaving the area).
- **Setting** "Lower conditions with feats, actions and items" (on by default). Dirge of Doom and Spiral of Horrors need the holds setting too.

- **A counteracting item is counteract's** (0.13.1): a feat, action or consumable whose text counteracts a condition (Treat Condition, a Surging Serum) is left to the counteract feature, never read as a plain lowering. 0.14.4: only the conditions it counteracts; another it plainly lowers is lowered (Tender Ministrations: frightened by 1, and a counteract card for confused or fleeing).
- **A troop counts once** (0.14.4) among those an ability or aura reaches, measured from whichever of its tokens is in reach.
- **Turn-end auras judge holds at the turn end's own time** (0.13.3, with turns): `auraTurnEnd` takes the time read in its hook (sources' `turnEndTime`).
- **The "arrives lower" card after the write** (0.13.6, code review CM-15): it is posted when the condition's create or update has gone through on this page (or at once when the condition already has that value, or when it doesn't arrive at all), so a write that fails posts no card. The creature's own rules are cached until one of its items changes or its running spells change (code review CM-11), not at every tick of the clock.

- **Another condition instead, as one arrives** (0.14.2, the audit's B7, Rhea's go 2026-12-15): a creature's own standing rule with no choice ("Any time they would be affected by the Fleeing condition, the special forces unit is instead Slowed 2 for the same duration": No Retreat) swaps it at once: the arrived condition comes off (a timed copy's effect with it) and the other goes on for the same time when this module timed the first; a card to the GMs and the creature's owners, with the GM's Undo. A reaction whose trigger is gaining it ("Trigger You would gain the Fleeing condition ... Instead of becoming fleeing, you become Stupefied 1 for as long you would be fleeing. If you have the frightened condition, decrease its value by 1": Commitment to Valor) is the player's choice: the condition arrives as usual and the card offers a button ("Become stupefied 1 instead") to the creature's owners and the GM; pressing it does the same swap and lowers what the reaction lowers through the one path. A condition an effect grants can't be swapped (the effect would give it again): a GM line. Left out (Angel's call): a rule for another creature (Nidarrmar Steed's companion), Rallying Banner's bearer (a spell's target, and "Stunned" with no value), and "invisible becomes concealed instead" (the audit's 0.15.0).
- **Whose condition, and when** (0.14.3): "your drained condition" is the user's whatever else the sentence names; "yourself or a creature within your reach" goes to the user when only an enemy is targeted; a removal that can't happen, needs a save, or comes with a later action is not done; "increase your wounded value by 1" raises, never lowers.
- **A swap keeps the first condition's clock** (0.14.3): its start and whose turn it ends on.
- **Dying is the GM's** (0.14.4, Steal Death: "reduces their doomed or dying condition by 1"): dying has its own rules (recovery, wounded), so the GM's line says it and doomed is offered as a button.
- **A use with a save joined on** (0.14.4, Shake it Off: "Reduce your frightened condition value by 1, and attempt a Fortitude save ..."): the plain part is done, the save's part is named on the GM's line.
- **Reduced as it arrives means its own value** (0.14.4): a text that only has "reduce" somewhere after "become" (a Hardness, a value that goes down each day) is no Bravery.
- **A Void on the flat check gives an area's fear back** (0.14.4, Dirge of Doom lost to stupefied): the enemies gain it then, once.
- **A creature that is gone is told of** (0.14.11): the Undo puts the others back and tells whoever pressed it. A familiar or minion's end of turn counts for turn-end auras.

## How it works
`lowerlogic.mjs` is pure: `readOnGain` ("whenever you would become X, reduce it by N"), `readWouldGain` ("attempt a DC N flat check; on a success you don't gain it"), `readTurnAura` (allies' extra decline, enemies' floor, the aura's feet; a champion's aura is 15 feet), `readUse` (a use's rows: self, target, allies, with the slugs, amount and any choice), `lowerWords`.
`lowering.mjs`: `ownRules(actor)` reads the creature's feats, features and effects once per change (a stamp). B5: `preCreateItem` and `preUpdateItem` on the page that makes the condition lower it before it is written and post a short card (GMs and owners); `asRaw` lets an Undo write past them. B6: `wouldGain` (active GM, `createItem`) rolls the flat check and deletes or lowers the condition (a timed copy's effect goes), with a card and Undo. D5: `stampUse` (preCreateChatMessage) keeps the user's targets; `useCardKind` picks a consumable's or a feat's or action's use card (not a cast); `handleUse` lowers through `lowerCondition`, or asks (`pickLowering`, a player's pick through a whispered `lowerPick` card the active GM answers). Turn ends: `auraAtTurnEnd(actor)` gives the turns feature the extra decline and the floor near the aura's bearer; `auraTurnEnd` posts the card. `handleAreaFoes` puts the condition on enemies in the emanation with holds. `undoLowering` puts back every change and drops the holds it made. 0.14.2: `readInstead` (pure) reads a creature's swap rules (passive texts and reactions, `ownRules().insteads`); `insteadArrive` (active GM, `createItem` of a condition, queued, never on an Undo's write) swaps at once or posts the offer; `swapInstead` takes the condition off and puts the other on; `pickInstead` answers the button (the `insteadPick` request).

## Checks
- (lw-1) {unit} `readOnGain` (Aura of Courage, Bravery), `readTurnAura` (Aura of Courage's allies, Aura of Despair's enemies at 15 feet), `readWouldGain` (Evade Doom's DC 17), `readUse` (Coin of Comfort, a choice of two, a degree paragraph left alone), `lowerWords`.
- (lw-2) {live} {player} A character with Bravery gains frightened 2: it arrives as frightened 1 and the card says so to its player; frightened 1 doesn't arrive.
- (lw-3) {live} A character with Evade Doom gains doomed 1: a flat check is rolled; on a success doomed is gone, on a failure it stays; the GM's Undo.
- (lw-4) {live} {player} Test Player uses a Lion Badge (a consumable) with frightened 2: frightened 1, the card says so; Face Your Fears (an action) from the sheet lowers it again; the GM's Undo puts it back with no on-gain reduction (Bravery) on the way; a use with a choice shows buttons to Test Player and the GM.
- (lw-5) {live} A champion with Aura of Courage: an ally within 15 feet with frightened 2 ends its turn at 0; Aura of Despair: an enemy within 15 feet stays at frightened 1.
- (lw-6) {live} Dirge of Doom cast by the GM's bard: enemies in the area frightened 1 that won't drop at their turn end while in it; moved out, it drops; a Runner monster's cast changes nothing.
- (lw-7) {live} With the setting off nothing happens on any path.
- (lw-8) {unit} 0.14.2: `readInstead` (No Retreat's standing swap, Commitment to Valor's reaction with its frightened, a rule for another creature left out).
- (lw-9) {live} 0.14.2: a temporary NPC with No Retreat gains fleeing for 1 round from the timed-condition tool: fleeing goes, slowed 2 for 1 round comes, the card says so; the GM's Undo puts fleeing back with its time.
- (lw-10) {live} {player} 0.14.2: a temporary character with Commitment to Valor (Test Player's) gains fleeing with frightened 2: the card offers the button to Test Player, who presses it: stupefied 1 instead, frightened 1; the GM's Undo.
- (lw-11) {unit} 0.14.3: what a use lowers and on whom, the swaps, Bravery's value on the card: the whole-feature checks in a stand-in world (`tools/test/features.mjs`, run by the unit tests), and the reader over every PF2e item compared with 0.14.2 (only the intended texts changed).
- (lw-12) {live} {player} 0.14.4: Test Player uses Shake it Off with frightened 2 and sickened 2: frightened 1, sickened unchanged, the GM's line names the save; the GM's Undo.
- (lw-13) {live} 0.14.4: Steal Death on a dying, doomed character: the GM's line names both, the button lowers doomed only.
- (lw-14) {live} 0.14.4: Dirge of Doom lost to a stupefied flat check: no enemy is frightened; the GM's Void frightens those in the area.
- (lw-15) {unit} 0.14.4: Shake it Off, Tender Ministrations, Steal Death and what counts as reduced on arrival (`tools/test/sweep-c.mjs`).

## Traps
- In a test, a token moved by script is at its old place until its move animation ends (Foundry 14): move with `animate: false` and wait before a cast that reads the area (0.13.0 live test).
- An Undo's restore must pass `{ [ID]: { raw: true } }` on its writes: the would-gain check is queued, so a page-local `asRaw` guard is gone by the time it runs (review 0.13.0, A2).
- A preCreateItem handler that returns false cancels the item: B5 returns false only when the condition arrives at 0.
- A swap (`insteadArrive`) is queued before every other feature's job for the same new condition (the lowering hooks are registered first), so those later jobs can find the condition gone: each queued condition job checks the item is still on the creature (seen live in 0.14.2's test build 1: the DC feature's update threw).

## Open items
- Coin of Comfort and other worn equipment with an Activate post the same card as showing the item in chat: not read (the GM's). Face Your Fears' +1 bonus effect at 0 isn't put on (its effect link is the GM's to drag).
- A champion's aura on a creature that has it as a feat: an NPC can't own feats in PF2e, so a monster's Aura of Despair is its action (ability) item, read the same way.
- Reactions that fire when a condition would be gained (not the creature's own passive rule) are not built: reminder cards are planned.
- Tender Ministrations and Reminder of the Greater Fear lower at the use, not when their later moment comes.
