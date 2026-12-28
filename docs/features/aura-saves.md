---
feature: aura-saves
files: [scripts/aurasaves.mjs, scripts/auralogic.mjs]
functions: []
dependsOn: [strike-riders, spell-saves, temp-immunity, dcs]
since: 0.14.8
---
In a started fight, a creature's aura asks its save by itself (Stench, Frightful Presence, a gaze), when the aura's own text says; and what a creature does as it dies is said to the GM, with the buttons that do it.

## Decisions
- **When** is read from the text: entering, the start of a turn in it, the end of one. An aura that is nothing but damage and a basic save (Intense Heat, Dragon Heat) names no moment: the rules give entering and the start of a turn, once a round (Monster Abilities, Aura). Never twice for one creature in one turn.
- **Entering** is either of the two moving, and passing through counts; a teleport over it doesn't. A creature the fight began inside counts as entering at its first turn, for an aura that asks only then.
- **Who**: the creature's enemies. A text that names a kind it leaves out ("each non-goblin creature", "isn't an animal, gremlin, or kholo") asks everybody else, its own side too; "living creature" leaves out undead and constructs. (The enemies-only default is the coordinator's pick, 2026-12-24, not Rhea's answer.) A text that lets the creature choose, or names a kind its own creature isn't of, stays with its enemies. A hazard has no side, so its aura asks everyone; a hazard is never asked.
- **Already sickened** by a stench, a creature is asked again each turn it starts there: the text gives no exception (Angel's pick, 2026-12-24).
- **A failed save it can't read** is a GM-only line with the text, never silence.
- **What it can't ask** is one GM-only line a fight: "each round", a teleport or a spell cast inside, a passive aura PF2e draws nothing for. A reaction or action with the aura trait and no aura on the map (Petrifying Glance) is nobody's: its use is a choice.
- **An aura switched off on its sheet** asks nothing: PF2e's own aura on the creature is what counts, its size too.
- **As long as it stays in the aura** (Aura of Sobs, Heat of the Forge): the condition has no other end, and comes off once it is out, or the aura is gone (its creature dead, hidden or removed, taken out of the fight, the aura deleted or switched off, the fight deleted), with the setting off too. A save rolled once it is out puts nothing on. Kept on the effect itself (`inAura`), so clearing the chat loses nothing.
- **A basic save's damage** is rolled here, since no card carries it: anew for each ask, once for everyone a death power catches.
- **A stench got over**: "or recovers from being sickened" gives the same immunity as a success, when the sickened that aura gave ends. The GM's Undo and a reroll take the condition away without it.
- **At death** nothing runs until the GM presses: about half have no save (Verdant Burst heals plants), and some catch only part of an area. Regeneration that still works, Ferocity or a reaction that keeps it up (1.5 seconds) say nothing.
- **A power named after its creature is said once (0.14.10; the self-playing tester).** "Ezren enters Scarecrow's Scarecrow's Leer" is now "Ezren enters Scarecrow's Leer" (`powerOf`, dclogic.mjs; the damage abilities' card uses it too). A creature the GM renamed keeps both: "Old Tom's Scarecrow's Leer".
- **A power at death is read however it is worded** (0.14.11): "When killed, a tooth fairy bursts", and "each adjacent creature" is within 5 feet.

## How it works
- `auralogic.mjs` is pure: `auraMoments`, `auraWho`, `auraFor`, `askedSave`, `auraText` (the text as the result reader takes it), `basicDamage`, `deathPower`, `entered`, `stepsOf`, `feetApart`.
- `aurasOf(token)` lists what a token has now. `within` measures between spaces, height counted, with the line from the creature's centre to any square of the other clear of walls (movement; sight for a visual aura, sound for an auditory one), as PF2e draws an aura.
- `flags.<id>.auraAsks` on the Combat: `<bearer>-<item>-<creature>`: `{ r, t }`, the round and whose turn it was last asked; a troop is one creature. `auraNotes`: the lines said. `deathSaid` on the Combatant.
- The ask is `askSave` (riders.mjs): the same card, button and roll option (`acm:rider:<card>`) as a Strike's rider, so the result, Undo and reroll are the save reader's. On the card: `aura: { combat, key, inside }`, `aside` (words that change the save, shown to GMs), `use` (one damage roll).
- `api.asksOpen(combat)`: the aura saves nobody has rolled yet; the Encounter Runner waits for them after its own moves (`asksSettled` first). `deathPowersOf(actor)`: what its own texts say it does.

## Checks
- (au-1) {unit} Stench: entering, a turn's start, once a turn, a success's immunity.
- (au-2) {unit} The aura's creature moving; passing through; a teleport.
- (au-3) {unit} Its own side; a text that names who is left out.
- (au-4) {unit} A Save button for a player's creature; `asksOpen`.
- (au-5) {unit} Frightful Presence where the fight began.
- (au-6) {unit} A basic save's damage by degree, once a round, and its Undo.
- (au-7) {unit} A gaze at a turn's end; no fight, a dead creature.
- (au-8) {unit} What lasts while it stays in the aura.
- (au-9) {unit} A stench got over; the Undo.
- (au-10) {unit} Roll twice, creatures left out, walls and sound.
- (au-11) {unit} One line a fight for what it can't ask.
- (au-12) {unit} Height, size, a troop.
- (au-13) {unit} A death power's card and its button.
- (au-14) {unit} A death power with no save; a creature still up.
- (au-15) {unit} Each setting off.
- (au-16) {unit} The reader on real texts; the distance.
- (au-20) {unit} A hazard, "of its choice", a save the creature hasn't got.
- (au-21) {unit} The aura switched off, its creature hidden, the fight deleted.
- (au-22) {unit} The round a turn's end belongs to.
- (au-23) {unit} A save rolled once it is out; an undone move, a hidden creature.
- (au-24) {unit} Failing again keeps one copy.
- (au-25) {unit} An ask that breaks.
- (au-26) {unit} A stench got over, undone.
- (au-27) {unit} A kind by name.
- (au-28) {unit} Immune to every such aura; a critical result the text leaves out; a result it can't read.
- (au-29) {unit} Up again, down again: said again.
- (au-30) {unit} The setting off, its creature out of the fight, the aura deleted, a fight long gone.
- (au-31) {unit} A record Foundry refuses.
- (au-32) {unit} A critical failure's words, a push's two numbers, "those who fail also ...".
- (au-33) {unit} An area and a save in a text the GM reads are words.
- (au-34) {unit} 0.14.10: a power named after its creature is said once: "Ezren enters Scarecrow's Leer", "Sandpoint Devil's Howl"; a renamed creature keeps both names.
- (au-35) {live} 0.14.10: the Scarecrow's save card says "enters Scarecrow's Leer".
- (au-17) {live} {player} A xulgath warrior walks up to Test Hero: the Save button (Test Player's click), sickened on a failure; Test Hero's turn starts inside: asked again; a success: the immunity, and no more asks.
- (au-18) {live} A wall between them: nothing asked. The aura switched off on the sheet: nothing asked.
- (au-19) {live} A living wildfire dies among creatures: the card names who PF2e's own template would catch, the button asks each once, the damage is one roll.
- (au-36) {unit} 0.14.11: two powers at death worded in other ways (`tools/test/heroes.mjs`).

## Open items
- Words beside the save are shown to the GM, not applied: a penalty for some creatures, "can't reduce its frightened below 1 in the aura" (Scarecrow's Leer).
- An aura's DC takes an elite's or weak creature's 2, as a rider's does.
