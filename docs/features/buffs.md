---
feature: buffs
files: [scripts/buffs.mjs, scripts/logic.mjs]
functions: []
dependsOn: [effects]
since: 0.1.0
---
Buffs from the party's and the GM's own casts: a spell with no damage, save or attack whose text links one spell effect goes on by itself, and the cast card says who got it, with an Undo for the GM.

## Decisions
- **Automatic, with an Undo** (cm-4, Rhea 2026-11-28, "Automatic, with an Undo"): the effect goes on the moment the cast card posts, with no button to press; the card says what happened and the GM has an Undo.
- **Compositions by the rules** (cm-5, Rhea 2026-11-28, "By the rules"): the allies in the emanation when it is cast get the effect for its duration; moving in or out afterwards changes nothing.
- **Only a real cast** (found in the 0.1.0 live test): PF2e's card for a spell only shown in chat from the sheet carries the same casting flags as a cast; only an actual cast adds the roll option `origin:action:slug:cast-a-spell` to the card's origin, so that is what counts (`isCastCard`). A cast from a scroll or wand carries it too, and its spell is rebuilt by PF2e from the card even after the scroll is used up.
- **Which spells** (the R1 brief): no damage, no save, no attack, and exactly one linked spell effect (a link labelled "Spell Effect: ..."; Shield's "Effect: Shield Immunity" isn't one). Everything else stays with the GM, as before.
- **Who gets it** (Angel's calls, following the Runner): an emanation (Courageous Anthem, Bless): the caster (when the target line is empty or names "you"; not for one that names only allies) and every ally in the area, none hidden by the GM, none dead, in line of effect when the GM's page has the scene drawn; an effect that spreads itself as an aura (Bless) only on the caster, whose aura gives it out. A targeted spell (Heroism, Haste, Protection, Fly): the targets the caster picked (kept on the card when it is made) and Toolbelt's targets if any; a target that isn't an ally is left to the GM; with no target picked, the caster when the spell's target line allows it ("1 creature"), otherwise left to the GM ("1 ally", "1 creature other than you"). A target line of "you" alone, or none and no area (Shield, Mystic Armor, Sure Strike): the caster, whatever is targeted.
- **Only for others, and undead** (found in the 0.1.0 live test, Lay on Hands): a spell whose text gives its effect only to "someone other than yourself" never puts it on its caster, targeted or not (with no target it is left to the GM); a spell whose target line names undead (it harms them with a save instead) leaves an undead target to the GM. Both show only on the GM's line.
- **Two lines, the public one short** (the 0.1.0 review): players see only who got it, never a creature hidden from them; the GM's line adds immunities, foes left alone, a choice or a missing effect to drag, and errors, with the Undo button.
- **After the flat checks** (0.2.0, flat-checks.md): a cast card's flat checks run first; a spell they lose puts nothing on, and a target whose check failed gets nothing (row state `flat`, on both lines: "Not on X: the flat check failed."). The GM's Void on that check puts it on (`handleCast(message, { only })` adds those rows to the card).
- **Spells with their own immunity** (0.3.0, after-effects.md): a Shield or Guidance cast on a creature still immune from an earlier one puts nothing on (row `cooldown`, on both lines); Guidance's hour of immunity goes on with its effect, and the cast's Undo takes it off too.
- **Undo** takes off what the card put on and puts back the copy a recast replaced, but only while the card's own copy is still on (a later recast or the effect running out means nothing comes back, so Undo never makes a second copy). It is marked undone before it acts, so a second press does nothing.

- **A dead target is left to the GM** (found in the 0.6.1 mixed-fight test: Heroism went on a dead fighter): a targeted buff at a dead creature puts nothing on and the GM's line says so, as an area already left the dead out. An unconscious or dying ally is still a creature and gets it (the rules don't stop a buff on one).
- **Healing is not damage** (found in the 0.6.1 mixed-fight test, Soothe): a spell with the healing trait whose damage parts only heal (no damage kind) counts as having no damage (`harmingParts`), so its linked effect goes on (Soothe's +2 to saves against mental effects). Heal at an undead (a damage kind) still counts as damage.
## How it works
`stampTargets` (preCreateChatMessage, the casting page) writes the targets (token uuids, under the module's flag `targets`) on a cast card (PF2e's casting flag and an origin of type spell). `handleCast` (active GM, queued) reads the spell from the card (`message.item`), `factsOf` → `buffShape` decides, `applyEffect` puts it on each creature, and the result goes on the card under the module's flag `buff` `{ effect, uuid, mode, aura, rows, undone, at }` (each row: name, state, token, actor, the effect made, the copy it replaced). `renderLine` draws `cardWords(...)` under the card's content. `undo` deletes what the card made and puts back what it replaced. Distances use PF2e's grid rule on the tokens' spaces (`feetBetween`, every second diagonal 10 ft).

## Checks
- (bf-1) {live} {player} Test Player's character casts Shield (no target): Spell Effect: Shield is on them; the card says so; Test Player sees the line and no Undo; the GM sees Undo.
- (bf-2) {live} {player} Test Player casts Heroism with an ally targeted: the ally has it, not the caster.
- (bf-3) {live} A targeted buff with no target picked: on the caster ("1 creature"); and a targeted buff at an enemy: nothing on the enemy, the card says left to the GM.
- (bf-4) {live} Courageous Anthem: the caster and every ally within 60 ft get it; an ally beyond 60 ft and an enemy inside don't; a GM-hidden ally doesn't.
- (bf-5) {live} Bless: only the caster gets the effect; its aura gives it to the allies inside.
- (bf-6) {live} A spell with damage, a save or an attack, and one linking no spell effect: no line, nothing put on.
- (bf-7) {live} Undo (GM): the effects come off, the line says undone, the button goes.
- (bf-8) {live} A cleric, a wizard, a bard and a champion each cast their buffs as GM and as Test Player; a monster turn on the Runner casting a buff puts it on once.
- (bf-9) {unit} The pure logic: links, shape, no-target fallback, whether an emanation includes its caster, distances, the card's public and GM words.
- (bf-11) {live} {player} Lay on Hands (champion): at an ally, its +2 AC effect goes on the ally; at the caster herself, nothing, and the GM's line says it is only for others; at an undead ally, nothing, left to the GM.
- (bf-10) {live} {player} Showing a buff spell in chat from the sheet (not casting it) puts nothing on; a buff cast from a scroll or wand does.
- (bf-13) {live} Heroism at a dead ally: nothing on, the GM's line says dead; Courageous Anthem with a dead ally and a dying, unconscious ally inside: the dying one gets it, the dead one doesn't.
- (bf-12) {live} {player} Soothe cast at an ally: its spell effect goes on (the healing is no damage); Heal at an undead puts nothing on.

## Traps
- A spell only posted to chat looks like a cast on its flags (above). Seen in test build 1, where showing Haste put it on.
- Testing by script: a spellcasting entry's cast() returns before PF2e has made the card, so a test hook taken off right after the call misses it; wait for the card first.

## Open items
- Line of effect is checked only when the GM's page has the cast's scene drawn (walls are canvas objects); otherwise distance alone.
- Elevation is not counted in an emanation's reach.
