---
feature: attack-riders
files: [scripts/attackriders.mjs, scripts/attacklogic.mjs]
functions: []
dependsOn: [module, spell-saves, spell-damage, mirror-image]
since: 0.14.11
---
What a spell attack's hit gives beyond its damage goes on the target by itself: Ignition's persistent fire on a critical hit, Tangle Vine's slower Speeds (and immobilized on a critical hit), a dazzled or deafened in the text.

## Decisions
- **Read from the spell's own words, by degree** (0.14.11): result paragraphs, or plain sentences ("On a critical success, the target is also deafened for 1 round"). A critical hit with nothing of its own gets what a hit gives.
- **PF2e 8.7.2's spell attack card has the type "attack-roll"** (0.14.11, found live), as a Strike's does; "spell-attack-roll" is only one of its domains. Read as that alone, no rider ever fired.
- **The spell's damage isn't read here**: it belongs to [spell-damage.md](spell-damage.md), and a doubling "on a critical hit" is the damage's too.
- **A spell that also asks for a save is left alone**: its results are the save's, read by [spell-saves.md](spell-saves.md).
- **A hit that didn't land gives nothing**: one lost to a flat check, or one that struck a Mirror Image.
- **A hero point's reroll** takes off what the first result gave, then puts on the new result.
- **What the module can't do is said to the GM** (a push, a penalty with no effect to put on).
- **A linked effect goes on the target** only when the words give the target something (a penalty, a weakness); the caster's own gain is never put on the target.
- **The Runner's attacks are the Runner's** (cm-1). Part of the spell saves setting.
- **A critical that a mirror image took gives a hit's rider** (0.14.14): the image turns it into a hit, for the rider as for the damage. The same for a Strike's riders that need a critical hit (riders.mjs) and for an ability used after the Strike (abilityconds.mjs).
- **A reroll that a mirror image took is a miss** (0.14.14): what the first hit gave comes off.
- **A condition's longer time at a higher rank** (0.14.14; `longerConditions`): "the duration of the deafened condition increases by 2 rounds" for each step (Percussive Impact). Only spell attacks: the one official save spell that says so keeps its text's own time.
- **A reaction that changes the degree changes the rider** (0.14.24): when the GM rolls a monster's spell attack by hand, a hero's reaction (Reactive Shield, Nimble Dodge) is answered after the card posts. The Encounter Runner then writes the new degree on the card (`degree` in its flags), and what the critical gave comes off and the new degree's goes on. After the GM's Undo nothing is put back.

## How it works
`attackRiderHooks` (0.14.24) queues the same job again when that degree is written; the rows kept under the card's "attack" slot are what it takes off.
`attackRider` (main.mjs) queues `onSpellAttack` once the card's flat checks and the target's Mirror Image are queued. It gets the words of the attack's degree (`attackWords`, `attackResult`) and hands them to the save reader, `onSpellSave`, in the slot "attack", so the line, the Undo and the reroll are the save reader's own.

## Checks
- (ar-1) {live} {player} Tangle Vine hits: the target's Speeds drop by 10 feet for 1 round; a critical hit also immobilizes it; the Escape DC is on the line; the GM's Undo takes it all off.
- (ar-2) {live} {player} Ignition critically hits: the persistent fire goes on once, beside the doubled damage; a plain hit gives none.
- (ar-3) {live} A miss rerolled with a hero point into a hit puts the condition on; a hit rerolled into a miss takes it off.
- (ar-4) {unit} Tangle Vine, Ignition, Needle Darts and Percussive Impact by degree, rerolls, and an earlier casting left alone (`tools/test/heroes.mjs`).
- (ar-5) {unit} 0.14.14: Tangle Vine's critical with an image destroyed: slowed, not immobilized (`tools/test/heroes.mjs`).
- (ar-6) {unit} 0.14.24: a critical made a hit or a miss after the card posted: Ignition, Needle Darts, Tangle Vine (he-3b in `tools/test/heroes.mjs`).
- (ar-7) {live} 0.14.24: a spell attack's critical on a hero, the Runner's degree then written as a hit: the persistent damage comes off, and the damage roll is an ordinary hit's.

## Traps
- "Double damage on a critical hit and 2 bleed damage" is one sentence: the doubling is the damage's, the bleed is read here.

## Open items
- An attack spell that gives the caster something (a retreat, a boon) is left to be done by hand.
