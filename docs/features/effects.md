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
- **Never a second copy from the same caster** (cm-1's second guard). Angel's call on what "the same" means: an effect from the same compendium source whose origin is the same caster is **this cast's copy** when it carries this card's id, or carries no mark of this module and was made in the last 10 seconds (another module's or PF2e's own card: the Runner, a drag from the card); then nothing is added ("already"). An older copy from the same caster is **a recast**: it is replaced, so the new one starts its duration again (a bard's anthem every turn, Shield every round), and kept on the card so Undo can put it back. A copy from a different caster is left alone: PF2e's own stacking rules decide what counts.

- **A kept copy comes back with its own clock** (found in the 0.6.1 mixed-fight test): PF2e writes a new effect's `system.start` when it is made, even with `keepId`, so an Undone recast put the older Courageous Anthem back starting that round, a round longer than it had. `restoreCopies(actor, docs)` makes the copies and writes each one's start back; every Undo and reroll that puts an effect back uses it (buffs, after-effects, afflictions).
## How it works
`applyEffect(actor, uuid, { caster, token, spell, rank, self, cast })` answers `{ state }`: `on`, `renewed`, `already`, `immune` (with `immune`, the trait), `missing`, `choice`, `error`. A renewal makes the new copy first and then takes the old one off, so a failed write loses nothing. With no caster it renews only this module's own copies made with no caster. Every effect it makes carries `flags.angel-conditions-manager` `{ cast, by }`. `effectsFrom(actor, uuid, caster)` lists the same caster's copies. `spreadsItself(uuid)`: the effect's Aura rule hands out the same effect (Bless).

## Checks
- (ef-1) {live} Heroism cast at rank 3 on an ally: the effect's level is 3 and its bonus +1; its origin is the caster.
- (ef-2) {live} Courageous Anthem cast with a mindless ally (a skeleton on the party's side) in the area: the skeleton gets nothing and the card says it is immune (mental).
- (ef-3) {live} The same caster casts the same buff again a round later: one copy only, started again (renewed); Undo of the second cast puts the first copy back.
- (ef-4) {live} An effect already put on by another path for the same cast (dragged from the card within 10 s): no second copy ("already").
- (ef-5) {live} The GM's Undo of a recast (Courageous Anthem cast again) puts the older copies back with their own start, not the recast's.

## Traps
- Testing a recast out of an encounter: a 1-round effect is ended by PF2e once the clock passes 6 s, so a recast after that is a fresh "on", not "renewed" (0.6.1 test).

## Open items
