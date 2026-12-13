---
feature: mirror-image
files: [scripts/mirror.mjs, scripts/mirrorlogic.mjs]
functions: []
dependsOn: [module]
since: 0.13.7
---
Mirror Image: an attack roll at a creature with the spell's images rolls their chance, destroys images as the spell says, keeps an image's blow off the creature, and ends the spell with the last image.

## Decisions
- **Why** (found in play in a friend's world, 2026-12-12): a boss cast Mirror Image and nothing lowered the images on a miss or a hit; the players rolled the card's die by hand and argued over what the numbers meant, and the effect ran out while the table thought it still held. The coordinator's brief, from the game review: track the image count, roll the right chance on every attack, drop an image on a miss that isn't a critical failure. Covered by Rhea's cm-7 decision ("update the conditions module to handle all conditions"; bookkeeping that fires on an attack), so built without a new question.
- **The rules** (PF2e 8.7.2's text of Mirror Image, Player Core): any attack that would hit has a 1 in 4 chance of hitting the caster with three images (1 on 1d4), 1 in 3 with two (1-2 on 1d6), 1 in 2 with one (1-3 on 1d6); an image that is hit is destroyed; an attack roll that fails but doesn't critically fail destroys an image and has no other effect, even one it would have on a failure; a critical success that would hit an image destroys it and becomes a success against the caster; the spell ends with the last image. The image count is PF2e's own: the badge of Spell Effect: Mirror Image (1 to 3).
- **Whose attack** (the hand-over rule, cm-1): an attack card made by the party or the GM is read here, on the active GM's page. The Encounter Runner's are its own (stamped `handled`): it asks `api.mirrorImage` before rolling its damage, so its monsters' blows count too without a second roll.
- **Damage an image took** (Angel's call): the attack's line says so, and PF2e's `applyDamage` (wrapped on every page by its own wrapper) drops a later application of that attack's damage to that creature: the same weapon or spell, within two minutes, with a note. A critical that struck an image counts as a hit: a critical damage roll applied to it is halved (the card tells the player to roll a hit's damage; deadly and fatal extras are the GM's to judge).
- **Who sees it**: everyone sees the line, unless the creature's token is hidden or its name hidden from players (PF2e's name rule); the GM has the Undo, which puts the images back as they were (the effect too, if the last image had ended it).
- **A hero point's reroll** (as spell saves and after-effects): PF2e posts a new attack card and deletes the first; the first result's images come back before the new roll is read (the creature's `lastMirror` record, within 5 minutes).

## How it works
`mirrorHooks` (main.mjs's init) listens for new attack cards (`attack-roll`, `spell-attack-roll`) with a target and an outcome on the active GM's page, skips another module's cards (`ownedElsewhere`) and queues `resolveMirror`. `resolveMirror` finds the effect (`mirrorOf`: slug or compendium source), rolls `mirrorDie` on a hit, reads `mirrorOutcome`, lowers the badge or deletes the effect, records `lastMirror` on the creature (the images before, the die, the attacker, the item's uuid, the effect's source) and writes its `mirror` flag on the card (`mirrorWords`). `renderMirror` draws the line and the GM's Undo (`undoFor("mirror")`, `restore`). `wrapMirrorDamage` (main.mjs's ready) wraps PF2e's `applyDamage` on every page as its own libWrapper MIXED wrapper (it may skip the call): `mirrorCheck` answers "block" or "halve" from `mirrorDamage`. World setting `mirrorImage`; `api.handOvers()` lists "mirrorImage" while it is on.

- **The creature's record is written before an image comes off** (Encounter Builder 0.64.0's review), so while an attack's answer is on its way either the effect is still there or the record names the card. `mirrorSettled` reads that to let other jobs wait for the answer: a poisonous Strike's exposure (afflictions) stops when an image took the hit.

## Checks
- (mi-1) {live} {player} Test Player's character Strikes a monster with Mirror Image (three images) by a real click: on a hit the line shows the 1d4 and either the hit gets through or an image is destroyed (2 left); a failure that isn't a critical failure destroys an image; a critical failure changes nothing; Test Player sees the line.
- (mi-2) {live} After an image took a hit, applying that Strike's damage to the monster (Toolbelt's or PF2e's button) leaves its HP as they were and shows the note; a different weapon's damage still lands.
- (mi-3) {live} The last image destroyed ends the effect; the GM's Undo puts it back with its images.
- (mi-4) {live} A spell attack (a cantrip) counts like a Strike.
- (mi-5) {live} A hero point's reroll of an attack that destroyed an image puts it back first, then reads the new roll.
- (mi-6) {live} An Encounter Runner monster's Strike at Test Hero with Mirror Image: the Runner asks `api.mirrorImage` (no second line from this module), its damage lands only when the blow reaches the hero.
- (mi-7) {unit} `mirrorDie`, `mirrorOutcome`, `mirrorWords`, `mirrorDamage`.

## Traps
- PF2e's attack card names its target in its context's target token and its degree in its outcome; with no target there is no outcome, and nothing is done.

## Open items
- An attack that targets several creatures at once (none in PF2e's attack rolls today) would need one roll per creature.
