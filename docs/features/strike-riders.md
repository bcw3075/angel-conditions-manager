---
feature: strike-riders
files: [scripts/riders.mjs, scripts/riderlogic.mjs]
functions: []
dependsOn: [afflictions, spell-saves, dcs, mirror-image]
since: 0.14.7
---
What a Strike's hit gives beyond its damage: the save an attack effect's ability asks for (Deafening Blow, Grotesque Gift) is asked of the creature hit, and its result goes on by degree. A Strike the Encounter Runner made waits until the Runner says what the blow became.

## Decisions
- **Who is asked** (as a poisonous Strike, afflictions.md): a creature a player owns gets a card with a Save button; any other is rolled at once, privately. A dead creature no player owns rolls nothing.
- **Which hits give it**: read from the words before the save: "critically hits" needs a critical hit; "damages", "damaged by" needs a blow that dealt damage; "living creature" isn't an undead or a construct. For a hand-played Strike the module doesn't know yet whether damage was dealt, so the card says "if the blow deals damage". A text that only says "hits" or "hit by" is asked of a blow that dealt nothing too, by its own words (0.14.9 puts this in writing; the code always did).
- **What it doesn't ask, and names instead**: an ability with no save (Tongue Grab, Web Trap: with the sentence that gives the condition, so the GM's line says it), several saves (Calcification), "already", "the first time each round" or "when it Pushes", a basic save against damage of its own, results it can't read. A reaction or free action is named too (its use is a choice). An ability that takes an action (Wicked Bite, Grab, Knockdown) isn't given by the hit at all: neither asked nor named. Nor is an elemental wave's "Push or Pull 10 feet" (0.14.9, `isOwnAction`). One whose text says "on a successful hit" or "on a successful vine Strike" is the hit's, written as an action or not (a green man's Absorb Magic, 0.14.9).
- **Asked, with a rest for the GM**: a condition the hit gives whatever the save says (Camel Spit's dazzled), hit points the attacker gains (Siphon Life), a result shifted by a degree (Tickle). A failed save whose words name no condition this module puts on (Bonecrunching Bite's wounded, Death Strike) is asked, and those words are said on its card for the GM, on a failure only. Only the failure's own sentence, never the whole ability; a critical failure that is "also" something says the failure's sentence too (0.14.9: a radiant warden's Radiant Blow gave the GM half of it).
- **The hand-over** (`handOver: "strikeHit"`): the attack card is left alone until `api.strikeHit({ card, degree, dealt })`. The older hand-over, "poison", asked at the roll: it poisoned a creature when a reaction had turned the hit into a miss, or a block had taken the whole blow. An older Encounter Runner that still says "poison" gets its poisons as before and no riders.
- **A Strike with no damage of its own** (`dealsDamage` false: a guardian naga's Spit, about fifteen creatures) gives its venom by the hit alone, whatever `dealt` says.
- **A blow that dealt nothing** leaves its poison in `left` with `nothing: true`: said as a fact, never as something for the GM to do.
- **The DC** is the text's, 2 higher from an elite creature and 2 lower from a weak one (`inlineDc`), as PF2e's inline links roll it; a poisonous Strike's first save too (before 0.14.7 it was the plain number).
- **Once a card**: the first call marks the attack card (`strikeHit`), so a reload or a second page asks nothing twice.
- **A save names its source's traits both ways (0.14.10, TF-24; found by the self-playing tester).** PF2e's rules for "against fear", "against emotion" or "against poison" look for the plain trait in the roll's options; this module gave only `item:trait:fear`, so a hero's bonus and a better degree were lost. `traitOptions` (`dclogic.mjs`) gives both, for a rider's save, an exposure, an affliction's stage, a damage ability's save, a hidden creature's spell save and the new save at a turn's end (its spell or ability is remembered in the condition's record). They go in `extraRollOptions`, not in `traits`: PF2e 8.7.2 picks the changes to a degree before it adds `traits`. A Retch names none (Angel's reading: it is the creature's own action).
- **What PF2e already rolled is not named (0.14.10, TF-26; the self-playing tester's scarecrow).** Clawing Fear (1d6 more mental damage to a frightened creature) was handed to the GM after every hit, though PF2e's own rule on it had put it in the Strike's damage roll: a GM who followed the line added it twice. `inTheDamage` leaves out an ability whose text gives only damage, whose rules add it to the Strike, and whose condition PF2e sees for itself (the weapon, the target, the result). One with a switch somebody ticks (Heretic's Smite, Crossbow Precision) is still named. Of 795 listed attack effects in PF2e 8.7.2, 20 texts are left out, every one read by hand. A world holds a condition's link by its id with the name behind it, so the name is read from there (the first try live still named Clawing Fear: the desk data has names in the links).
- **"While a creature is frightened by this ability" is said to the GM** with the hit's result (0.14.11), as for saves ([spell-saves.md](spell-saves.md)). A spell attack's riders have their own feature: [attack-riders.md](attack-riders.md).
- **A critical that a mirror image took is a hit for the riders too** (0.14.14; `tools/test/riders.mjs`): one that needs a critical hit asks nothing.

## How it works
- `readRider(html, { type })` (pure): `{ ask, needs, why, also }`, or null for an action of its own. `riderMisses` holds the read against the hit. `planHit` puts poisons and riders together without writing anything; `strikeHit` answers with it at once and sends the asking to the active GM's page (`askActiveGM`); null when the attack card is gone or the asking breaks, so the caller names what the hit carries.
- The save is PF2e's own, rolled with the ability as its item and the option `acm:rider:<card id>`; `onSaveCard` answers the ask card once (`takeRiderSave`) and the result goes through `onSpellSave` like any ability's, with its rows, Undo and reroll on the save's card.
- `riderLeft(message)` (`api.riderLeft`, in spellsaves.mjs) reads that card for the Encounter Runner: which hit it was, the result, and the words left to the GM. It answers null until this module has taken the save (a second press of Save is not taken); a rider's save always gets an entry on its card, even with nothing to say.
- `exposeTargets` (afflict.mjs) starts it for an attack card nobody else owns, after Mirror Image has had its say.

## Checks
- (rd-1) {unit} Deafening Blow and Grotesque Gift by degree, the critical failure's value; a miss asks nothing.
- (rd-2) {unit} A player's creature gets a Save button; the card answers once.
- (rd-3) {unit} A `strikeHit` card asks nothing before the call; degree 1 and a blow that dealt nothing expose nobody; two calls ask once.
- (rd-4) {unit} What can't be asked is named with why; an action of its own is not.
- (rd-5) {unit} Critical hits, damage dealt, living creatures, the dead.
- (rd-6) {unit} The older "poison" hand-over; saves switched off.
- (rd-9) {unit} Bonecrunching Bite: the failure's words said, nothing on a success; a card that is gone.
- (rd-10) {unit} Save pressed twice at once counts once; an asking that breaks is said to the caller.
- (rd-11) {unit} An elite or weak creature's rider and venom: the DC PF2e's own link would show.
- (rd-12) {unit} `riderLeft`: what a rider's save left the GM, read from its card; nothing after a success; null for another card.
- (rd-13) {unit} A rolled time is rolled once for the creature.
- (rd-14) {unit} A tongue that deals no damage still names its Grab; what a critical hit only makes worse (Weakening Strike) comes with any hit; an action written like a hit's own gift (Exquisite Pain) is asked.
- (rd-15) {unit} In rd-14's run: "hits a creature" is any hit (Primal Fear); a Strike with no damage in PF2e's data names what needs damage (Regurgitate); a text that asks a save without a link is not quoted as the hit's own gift (Befuddling Visions); a failed rider save whose text gives nothing the reader knows is left to the GM in its words (Radiant Blow).
- (rd-16) {unit} 0.14.9: Radiant Blow's failure says its sentence alone, its critical failure both; Withering Touch says when its fatigue ends; Push or Pull is not named, Absorb Magic is.
- (rd-17) {live} 0.14.9: a radiant warden's Radiant Blow failed and critically failed: the GM's line has the failure's sentence alone, then both halves.
- (rd-7) {live} {player} A hand-played leaf leshy's hit on Test Hero: the Save button (Test Player's click), a failure puts deafened on for a round, the GM's Undo takes it off; the same Strike from an Encounter Runner turn asks once.
- (rd-8) {live} A Runner's viper: a hit whose damage a block takes whole posts no exposure card.
- (rd-18) {unit} Every save this module asks for names its source's traits both ways; a Retch doesn't (`tools/test/riders.mjs`).
- (rd-19) {live} A hero with an ability "against emotion" (a success becomes a critical success) saves against a monster's emotion ability asked by this module: the degree goes up.
- (rd-20) {unit} Clawing Fear and Bloodletting are left out; the same text with no rule, with a switch, or with a penalty or a save beside the damage is not.
- (rd-21) {live} A scarecrow's claw hits a frightened hero in an Encounter Runner turn: the damage roll has Clawing Fear's 1d6 mental and no line names it.

## Open items
- Two riders with a save from one hit: a hero point on the first can take off the second's conditions too. A hit's card deleted before the save is answered leaves that save to the GM.
- Riders with no save at all (Tongue Grab, Web Trap, Weakening Strike: about ten kinds among creatures of level 4 and below) are named for the GM, not put on.
- "sickened 2 plus enfeebled 2 for 1 minute" (a sinspawn's critical failure) is left to the GM: the text doesn't say whether the minute covers both.
