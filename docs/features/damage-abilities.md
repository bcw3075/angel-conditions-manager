---
feature: damage-abilities
files: [scripts/triggers.mjs, scripts/triggerlogic.mjs, tools/test/fixtures/damage-triggers.json]
functions: []
dependsOn: [module, effects]
since: 0.12.0
---
Abilities that fire when their creature takes damage: a monster's passive ability ("Whenever the festrog takes piercing or slashing damage...") is read from its text and fired by the blow: a splash with basic saves, or what it gives itself; anything else is a GM reminder.

## Decisions
- **Whose job** (cm-8, Rhea, 2026-12-04, 3:50 PM Eastern, decision card, option A, recommended): this module owns "whenever it takes damage" monster abilities, for every creature, whoever plays it, because it is bookkeeping that fires on damage (the cm-7 rule). Found in a live fight on 2026-12-01: a festrog's Diseased Pustules should have hit an adjacent hero twice and nothing rolled it.
- **No feel round** (Rhea, 2026-11-28, 6:01 PM: "it's just, does it work"): self-tested and installed in PF2 Test with no round of hers.
- **Which abilities** (Angel's call, from a survey of ten PF2e 8.7.2 bestiaries, 148 matching sentences, about 30 real ones): a creature's *passive* abilities whose text has a trigger on the creature itself: "Whenever/When/If <the creature, by a word of its name, or it/they> (would) takes <types> damage (from a critical hit / from an enemy / from its <x> weakness / by a <x> effect)", "is damaged by a critical hit", "is struck by a critical hit that deals <types> damage", "is hit by an attack that would deal <types> damage". Not: actions and reactions (a reaction is a choice: the Runner's for its monsters, the GM's otherwise), a trigger on another creature ("Whenever a creature within 5 feet of the graffiti takes..."), or one this can't judge from the blow ("takes damage from Striding into hazardous terrain"), which stays the GM's as before.
- **What runs by itself** (Angel's call): a splash with one basic save on every creature in reach (adjacent, "within N feet", or an emanation; walls stop it past 5 feet): one damage roll for all (the area rule), each creature's save by degree (critical success none, success half, failure all, critical failure double, through PF2e's own `alter`, as its Half and Double buttons do). On the creature itself: a creature effect it links (Pain Frenzy), a condition it becomes (frightened 1, stunned 1; "for N rounds" and "until the end of its next turn" as a timed condition), persistent damage it gains (Thin of Blood). Anything else (a split, an aimed cone or line, a save that isn't basic, a flat check first, temporary HP, a cloud, an aura that grows, "as long as") is a reminder on a GM-only card with the ability's text, and an ability that does both says "the rest is for the GM".
- **Who rolls** (the afflictions' rule, Rhea's "players roll their own saves" for the Runner): a creature a player owns gets a Save button on the card; any other creature (the GM's, the Runner's, an away character the GM owns) is rolled at once, privately.
- **Who sees it** (Angel's call): the card is public, as PF2e's own damage cards are, unless the creature's token is hidden (then the GMs only); players see a DC only with PF2e's "Show DCs" on, and never a hidden creature's row. A reminder goes to the GMs only.
- **The Encounter Runner** (cm-1, cm-7): the Runner (Encounter Builder 0.50.0) runs no passive ability, so nothing doubles. Damage it applies (its monsters' Strikes and areas, the away characters it plays) sets abilities off like any other, including on cards it stamped `handled`, since the damage-taken card is PF2e's own and this is bookkeeping, as dying is.
- **Chains** (Angel's call): a splash's damage can set off another creature's ability (two festrogs side by side, if it dealt their type), at most two deep, and never the same ability from its own damage.

## How it works
- `wrapApplyDamage` (ready, every page): PF2e's `applyDamage` is wrapped (libWrapper when on, else a plain wrap) to note what the blow deals now, `dealtOf`: the types of the instances taken now (persistent damage only starting is not taken yet; its end-of-turn roll is), each type's amount, a critical (the `outcome`, the roll's degree, or `check:outcome:critical-success`), the item's traits, a Strike. `stampDealt` (preCreateChatMessage, the same page) writes it on PF2e's damage-taken card as `flags.angel-conditions-manager.dealt`. With no stamp (a page without this module), `dealtFromOptions` reads the card's roll options.
- `onDamageTaken` (createChatMessage on the active GM's page, through the module's queue): skips healing and a card it already read (`flags.angel-conditions-manager.triggered`); "takes no damage" (PF2e's own words, `dyinglogic.damageWords`) sets off only a "would take" ability; an enemy is the card's origin actor that isn't an ally. Each passive ability is read by `readAbility` (`triggerlogic.mjs`: `triggerOf`, `effectOf`), and `setsOff` decides.
- `fireAbility` posts the card first (`flags.angel-conditions-manager.trigger`: actor, token, item, the parts with the splash's evaluated roll, the rows, what was done, the Undo record, `handled`), then puts on what the creature gives itself (`applyEffect`, `putTimed`, a condition or persistent damage carrying the card's id), then rolls the GM's creatures' saves (`rollTriggerSave`, roll option `acm:trigger:<card>:<row>`, `messageMode` "gm").
- `onTriggerSave` (createChatMessage for that save, active GM): the row's degree, the roll altered by the basic share, applied through PF2e's `applyDamage` with `area-damage`, the ability's traits, `acm:trigger-depth:<n>` and `acm:trigger-item:<uuid>`; the damage-taken card's id is kept for the Undo. A hero point's reroll takes the first damage back first. A hidden creature's damage card is whispered to the GMs.
- `renderTrigger` rebuilds the words on each page (`triggerWords`), the Save buttons for the owners and the GM, the GM's "Ability text" and Undo. `undoTrigger` (the active GM's page; another GM's click asks it by the flag `ask`) reverts every damage card through PF2e's `undoDamage`, deletes what it made and puts a raised condition back.
- API: `damageAbilitiesOf(actor)`, `fireAbility(actor, itemId, dealt)`, `handleDamageTaken(cardId)`, `handleTriggerSave(cardId)`, `rollTriggerSave(cardId, row)`, `undoTrigger(cardId)`. The world setting `damageAbilities` (on by default) switches it off.

## Checks
- (da-1) {live} A festrog next to two creatures (one Test Player's, one the GM's) takes a real slashing Strike: the card names Diseased Pustules and both, the GM's creature's save is rolled privately and its damage applied by degree, Test Player sees a Save button, clicks it, and the damage lands by degree; a fire blow brings nothing.
- (da-2) {live} {player} What Test Player sees on the card: no DC with Show DCs off, no hidden creature's row, the Save button only on its own creature; a hidden festrog's card doesn't reach the player at all.
- (da-3) {live} On itself: a krooth's critical hit puts Pain Frenzy on; a shriezyx's fire damage makes it frightened 1; a zyss serpentfolk's physical critical gives it 1d4 persistent bleed; each with the GM's Undo taking it back.
- (da-4) {live} A reminder: a black pudding (or another Split) hit by slashing posts a GM-only card with the ability's text; players see nothing.
- (da-5) {live} The GM's Undo on a splash card takes every creature's damage back (PF2e's own revert); the card says so.
- (da-6) {live} An Encounter Runner monster turn whose Strike damages a festrog: the splash fires once, nothing doubles, and the Runner's turn goes on.
- (da-7) {live} With the setting off nothing fires.
- (da-8) {unit} The reading of the compendium's own texts (the fixture, 18 abilities), `setsOff`, the basic shares and the card's words.
- (da-9) {live} The reader over every creature of the main bestiaries in PF2 Test (Monster Core 1 and 2, Bestiary 1 to 3, Rage of Elements, NPC Core): no error, and each ability it reads is one with a damage trigger on itself.

## Traps
- The trigger types come from the page that applied the damage (the wrapper); PF2e's damage-taken card names only the item's first damage type in its options, so a flaming longsword's fire would be missed without the stamp.
- A minimum ("at least 10 slashing damage") is measured before resistances, from the roll.

## Open items
- Temporary HP, aimed areas (cones, lines), saves that aren't basic and splits stay reminders; worth automating if they come up at the table.
