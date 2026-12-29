---
feature: effects
files: [scripts/effect.mjs]
functions: []
dependsOn: []
since: 0.1.0
---
Putting a spell effect on a creature once: rank as level, the caster as origin, immunities, a one-answer choice taken, and never a second copy from the same caster (the API's `applyEffect`).

## Decisions
- **The Encounter Runner's rules** (the R1 brief, from its own effect code, 0.47.0): the effect's level is the cast rank (Heroism's bonus and Bless's aura size read it), its origin the caster (actor, token, spell), a creature immune to one of the spell's traits is skipped (mindless allies and a mental anthem), a ChoiceSet with one answer the creature can take is taken (on the caster from its roll options; on another creature only one that rests on the caster's level), anything else that asks a choice is left to the GM, and an effect's own plain toggles are switched on.
- **Linguistic spells need a shared language** (0.12.1, from a 2026-12-05 game: PF2e Bard Helper left an animal companion with no languages out of Rallying Anthem): a spell with the linguistic trait puts nothing on a creature other than its caster that shares no language with it (`notUnderstood`, logic `understands`); the GM's line says "immune (linguistic: no shared language)". A caster with no languages listed is given the benefit of the doubt. Only the spell item's own traits count: the traits a Performance check gains by performance type (singing: auditory, linguistic) belong to Performance actions, not to the composition spell, so they are never added (PF2e's Rallying Anthem and Courageous Anthem carry no linguistic trait, and reach a companion; Bard Helper adds the performance type's traits to its own cast, which is its reading, not this module's).
- **A choice of the bearer's own items** (0.12.1, Weapon Surge): an effect that asks which of its bearer's items it is for (a ChoiceSet of `ownedItems`: Weapon Surge's equipped weapon, Runic Weapon, Shillelagh's club or staff) is answered when exactly one item fits, worked out as PF2e builds that list (`ownedItemChoices`: the item types, no unarmed weapon, the predicate on the bearer's and the item's roll options, handwraps as "unarmed"), on the caster or a targeted ally alike. Two or more fit, none fits, or a predicate with an injected property: left to the GM as a choice.
- **The weapon in hand** (0.14.18, seen live: a wizard with a staff and a dagger got nothing from Runic Weapon or Hand of the Apprentice): when several weapons fit a spell that speaks of a held or wielded weapon, only those in hand count (PF2e's `item:equipped`), melee ones alone for a "held melee weapon" (`inHand`). One left is taken; two are asked about; with none in hand all are.
- **Never a second copy from the same caster** (cm-1's second guard). Angel's call on what "the same" means: an effect from the same compendium source whose origin is the same caster is **this cast's copy** when it carries this card's id, or carries no mark of this module and was made in the last 10 seconds (another module's or PF2e's own card: the Runner, a drag from the card); then nothing is added ("already"). An older copy from the same caster is **a recast**: it is replaced, so the new one starts its duration again (a bard's anthem every turn, Shield every round), and kept on the card so Undo can put it back. A copy from a different caster is left alone: PF2e's own stacking rules decide what counts.

- **A kept copy comes back with its own clock** (found in the 0.6.1 mixed-fight test): PF2e writes a new effect's `system.start` when it is made, even with `keepId`, so an Undone recast put the older Courageous Anthem back starting that round, a round longer than it had. `restoreCopies(actor, docs)` makes the copies and writes each one's start back; every Undo and reroll that puts an effect back uses it (buffs, after-effects, afflictions).
- **One name test and one escape** (0.13.4, code review CM-1 and CMS-4): `nameHidden(token)` is the one test for "players can't see this name": PF2e's `playersCanSeeName` counts only when PF2e's "tokens determine NPC name visibility" rule is on (with it off, players see every name). `escHTML` is the one escape for card text, with no fallback to raw text. Every feature uses them.
- **A degree's choice answered** (0.14.1, spell-saves.md's linked effects): `applyEffect` takes `selections` ({ rule index: value }) and sets those ChoiceSets' `selection` before the effect is made, so PF2e asks nothing.
- **"Within the last 10 seconds" by the server's clock** (0.13.6, code review CM-13): an effect's age is the server's time as this page knows it (`clock.mjs`) less its server-stamped creation time, so a GM computer whose clock is off doesn't change the answer.
- **What the spell was is kept on its effect** (0.14.4): the spell inside a scroll or wand is found nowhere once it is cast, so its rank, DC and traits, and who its text lets Dismiss it, go on the effect's flag for counteract and spell-ending.
- **An action's effect carries the action's traits, and a choice that rests on the item it came from is answered** (0.14.11): a stance is told by its traits; Elixir of Life's effect asks which elixir it was.
- **Turning on an effect's own switch is one shared step** (`switchOn`, 0.14.11): used when this module makes the effect, and when a button of PF2e's or Toolbelt's did.
- **A spell cast at a higher rank gives its effect the longer time its text says** (0.14.14; Tangle Vine ended after 1 round at every rank): PF2e's effects have the lowest rank's time. `heightenedDuration` reads the highest "Heightened" entry that holds ("The duration increases to 1 hour", "The effects last for 2 rounds"; until the next daily preparations is 24 hours, as PF2e's own such effects). Only when the effect lasts as long as the unheightened spell: one with a time of its own keeps it.
- **`expired`** (0.14.14): one test for an effect that has run out but is still on the sheet; the checks for an earlier immunity use it.

## How it works
`applyEffect(actor, uuid, { caster, token, spell, rank, self, cast })` answers `{ state }`: `on`, `renewed`, `already`, `immune` (with `immune`, the trait), `missing`, `choice`, `error`. A renewal makes the new copy first and then takes the old one off, so a failed write loses nothing. With no caster it renews only this module's own copies made with no caster. Every effect it makes carries `flags.angel-conditions-manager` `{ cast, by }`, and from a spell also `spell: { name, uuid, rank, dc, traits, dismiss }` (0.14.4). `effectsFrom(actor, uuid, caster)` lists the same caster's copies. `spreadsItself(uuid)`: the effect's Aura rule hands out the same effect (Bless). Temporary hit points the old copy gave are handed to the new one before the old comes off (0.14.4: PF2e takes them away with the effect that gave them).

## Checks
- (ef-1) {live} Heroism cast at rank 3 on an ally: the effect's level is 3 and its bonus +1; its origin is the caster.
- (ef-2) {live} Courageous Anthem cast with a mindless ally (a skeleton on the party's side) in the area: the skeleton gets nothing and the card says it is immune (mental).
- (ef-3) {live} The same caster casts the same buff again a round later: one copy only, started again (renewed); Undo of the second cast puts the first copy back.
- (ef-4) {live} An effect already put on by another path for the same cast (dragged from the card within 10 s): no second copy ("already").
- (ef-6) {unit} `ownedItemChoices`: one equipped weapon among stowed ones, two equipped, none, unarmed left out, handwraps, an injected predicate, an array choice.
- (ef-7) {live} Runic Weapon cast at an ally holding one weapon: on the ally, that weapon chosen, no prompt on anyone's page.
- (ef-8) {live} A linguistic spell (for example Command) on an animal companion with no languages: nothing goes on and the GM's line says why; Rallying Anthem cast from the sheet with the same companion in the area reaches it (composition spells are not linguistic).
- (ef-9) {unit} `understands`: shared, none shared, no target languages, no caster languages.
- (ef-5) {live} The GM's Undo of a recast (Courageous Anthem cast again) puts the older copies back with their own start, not the recast's.
- (ef-10) {live} With PF2e's name visibility rule off, `nameHidden` is false for an NPC token whose name mode hides it; with the rule on, true; a player's token false either way.
- (ef-11) {live} 0.14.4: Heroism cast from a scroll: the effect's flag holds the rank and DC the scroll was cast at.
- (ef-12) {unit} 0.14.14: Tangle Vine at 1st, 2nd, 3rd and 5th rank; the wordings of PF2e's heightened durations (`tools/test/heroes.mjs`).
- (ef-13) {live} 0.14.14: Tangle Vine at 2nd rank hits: its effect lasts 2 rounds.
- (ef-14) {unit} 0.14.18: `inHand`: one held of two, two held, a bow beside a staff, nothing held, a text that asks for no hand (he-53).
- (ef-15) {live} {player} 0.14.18: a caster holding a staff with a dagger sheathed casts Runic Weapon and Hand of the Apprentice: each is on the staff, no prompt.

## Traps
- `restoreCopies(actor, docs, options)` (0.13.0) passes write options through, so an Undo can mark its writes (`{ [ID]: { raw: true } }`) for hooks on every page.
- Testing a recast out of an encounter: a 1-round effect is ended by PF2e once the clock passes 6 s, so a recast after that is a fresh "on", not "renewed" (0.6.1 test).

## Open items
