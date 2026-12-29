---
feature: self-effects
files: [scripts/selfeffects.mjs, scripts/selfeffectlogic.mjs]
functions: []
dependsOn: [module, effects, buffs, spell-ending]
since: 0.14.11
---
An action's own effect goes on by itself when the action is used (a stance, Channel Elements, Rage), a drink's effect goes on whoever drank it, and what can't last while its bearer is unconscious, or past an overflow impulse, comes off.

## Decisions
- **An action's own effect goes on at once** (0.14.11; Rhea, 2026-12-27: the Conditions Manager should handle "all the partys powers, buffs, abilitys"). PF2e's card only offers an "Apply effect" button. A stance's effect always goes on; another action's only when its text asks for no roll and no hit first ("If you hit", "Attempt a check"), since those may not have happened. PF2e's button is hidden while the effect is on, so nobody puts on a second one.
- **An effect someone else puts on gets its switch too** (0.14.11, found live): Toolbelt's "Actionable" and PF2e's own button make the effect from the player's page; the roll option it needs (Channeler's Stance's bonus damage) is turned on by this module then, as when it makes the effect itself.
- **Channeler's Stance reaches apparition spells** (0.14.17; Rhea, 2026-12-29: "make sure that it applys automaticly whenever it shoudl"): the stance's effect adds the spell's rank to vessel spells (the animist and focus traits) and to spells tagged `apparition-spell`, and neither PF2e 8.7.2 nor PF2e Dailies 4.24.0 gives any spell that tag, so Ignition got nothing. This module tags the spells of the apparition list (Dailies' mark, or "apparition" in the list's name, or an animist's only spontaneous list when no archetype could own it) when the stance goes on, whoever put it on, and a spell that arrives or is moved there while it is on; a spell moved out of the list loses it. The tag stays on the spell: it is true without the stance too, and Dailies makes the spells anew each day.
- **One stance at a time**: entering a stance takes the old stance off; the Undo puts the old one back.
- **What ends unconscious**: a stance ("until you get knocked out"), the kinetic aura ("deactivates if you're knocked out") and Rage ("until you fall unconscious"), on one card with one Undo.
- **An overflow impulse ends the kinetic aura**, and the stance impulses linked to it.
- **A drink's effect** goes on when the text of an elixir, a mutagen or a potion links exactly one effect. It goes on the user, or on the one ally the user had targeted within 5 feet (a drink fed to a fallen friend); an enemy target never gets it. The healing roll stays PF2e's button.
- **A choice stays the player's**: an effect that asks one isn't put on; PF2e's button asks it on the player's own page.
- **The Runner's cards are the Runner's** (cm-1). All of this is part of the buffs setting.
- **A mark on a creature stays with the player's button** (0.14.11 review: Hunt Prey, Smite, Devise a Stratagem and 13 more): PF2e marks the target of whoever's page makes the effect, which would be the GM's.
- **A stance put on by PF2e's button or by hand ends the one before it too**, on a card with its own Undo. An overflow impulse with an effect of its own (Lava Leap) ends the aura like any other. Its own switch goes on then too (0.14.18: one dragged on showed as on and gave nothing).

## How it works
`selfEffectHooks` (main.mjs) listens on the active GM's page. `selfEffectItem` picks PF2e's self-effect card, `goesOnAtOnce` reads the action's text, and `handleSelfEffect` puts the effect on. `isDrinkCard` picks PF2e's "used" card, `drinkEffect` reads the one linked effect, and `handleDrink` picks the drinker. Both write the same `buff` record as a cast buff, with `own: true`, so [buffs.md](buffs.md) draws the line and does the Undo. What ends writes a `spellEnd` record with why "overflow" or "unconscious", which [spell-ending.md](spell-ending.md) shows and undoes.

## Checks
- (sfx-1) {live} {player} A player enters a stance from the sheet: the effect goes on, PF2e's button is gone; a second stance replaces the first; the GM's Undo brings the first back.
- (sfx-2) {live} {player} Channel Elements puts the kinetic aura on once (with Kineticist's Companion on); an overflow impulse ends it, and the Undo brings it back.
- (sfx-3) {live} A raging or stance-holding hero falls unconscious: the effects end on one card; the Undo brings them back.
- (sfx-4) {live} {player} An Elixir of Life drunk, and one fed to an adjacent targeted ally: the effect lands on the drinker each time; PF2e's healing button still heals.
- (sfx-5) {unit} Stances, Channel Elements with overflow, unconscious, drinks, Hunt Prey left to its button, a stance put on by the button, its switch turned on (he-35) (`tools/test/heroes.mjs`).
- (sfx-6) {live} {player} Hunt Prey from a player's sheet with a target: nothing goes on from the GM's page, no question opens there; the player's own button marks the target.
- (sfx-7) {unit} The apparition list's spells get the tag and no other list's, with and without Dailies' mark (he-37).
- (sfx-8) {live} {player} An animist enters Channeler's Stance from the sheet, with Toolbelt's Actionable on and off: Ignition and a vessel spell with energy damage roll with the spell's rank added, Heal heals that much more, an untagged list's spell and Garden of Healing are as before; after the stance ends nothing is added.
- (sfx-9) {unit} 0.14.18: Channeler's Stance dragged onto the sheet by hand has its switch turned on (he-35).

## Traps
- PF2e's data can ask for a tag nothing gives (Channeler's Stance, `item:tag:apparition-spell`, 8.7.2): an effect and its switch being on proves nothing; read the number that should change.
- PF2e's "used" card of a consumable has no `context` and no roll options, even when it carries the healing roll.
- Elixir of Life's effect chooses its value by `parent:origin:item` roll options, so `applyEffect` is given the item.

## Open items
- None.
