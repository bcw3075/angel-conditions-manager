---
feature: smite
files: [scripts/smite.mjs, scripts/smitelogic.mjs]
functions: []
dependsOn: [effects, maneuvers, module]
since: 0.12.1
---
Durations that depend on hostile actions: a champion's Smite keeps going while the marked enemy stays hostile, and effects that last only while someone stays peaceful end on the hostile action. Each change has a card with the GM's Undo.

## Decisions
- **Smite by its text** (Rhea, 2026-12-05 4:03 PM Eastern: "I want to make sure the mod will handle how it works and how it extects any all that"; Player Core 2, AoN Feats ID 5901). PF2e does the first part: the feat's own effect goes on the champion, marks the enemy (its TokenMark rule), gives the damage bonus and ends at the start of the champion's next turn. This module adds the rest: a hostile action by the marked enemy against the champion or an ally extends it to the end of that enemy's next turn, and again each turn the enemy stays hostile; using Smite again ends the earlier one.
- **What a hostile action is** (Angel's call): what the module already reads for fascinated (maneuvers' `hostileAct`): the enemy's attack roll, a hostile check (Grapple, Trip, Shove, Disarm, Feint, Demoralize, Reposition, anything with the attack trait) against a creature, or a save a creature rolls against the enemy's effect. Damage with no roll and no save isn't seen.
- **"Next turn"** (Angel's call): a hostile action on the enemy's own turn, or after it this round, extends to the end of its turn next round; one before its turn this round (a reaction) extends to the end of its turn this round. Hostile actions in the turn that first extended it don't count again for the turn after.
- **The module takes the clock over once extended**: the effect's duration becomes unlimited and the module ends it (PF2e would end it at the champion's turn start). An extended Smite also ends when its enemy is defeated or leaves the encounter, and when the encounter ends. Only in an encounter.
- **Everything that works like Smite** (Rhea, 4:05 PM: "I want all spells or effects that work like smite to also be included, not just that one power"). A sweep of every PF2e spell, feat, action and class feature (read live) found three kinds. Built here, where PF2e has an effect to act on: Juvenile Companion (ends when its bearer uses a hostile action) and Bind Undead (ends when its caster or an ally uses one against the bearer), in the table `ENDS_ON_HOSTILE`; since 0.14.4 also Fey Disappearance, Viper Rapier's concealment and Unassuming Face Paint (each ends on its bearer's hostile action). Not built, because PF2e gives them no effect and the module doesn't yet know the spell is running: Invisibility at ranks 2 and 3 and its family (Shared Invisibility, Invisibility Cloak, Shroud of the Mantis, Burglar's Blind, Invisibility Curtain), Sanctuary, Clear as Air, Part the Veil, Multisensory Mask, Kiss the Ring, Trickster's Twin, Glimmer of Charm, Pied Piping, Command Elemental, Glacial Prison, Focus Beauty, Feign Innocence, Dream Logic, Fated Healing; and the extenders Vengeful Remnant (its own trigger) and Martial Performance (PF2e Bard Helper does it). These are gap 11 of the conditions audit (the audit doc beside the plan in the private repo).
- **The Runner's cards count as hostile acts too** (0.13.10, found in play 2026-12-12: a boss's two misses at the champion were the Encounter Runner's cards, and the champion's Smite ended at the boss's turn end "with no hostile action"). A card stamped `handled` is the Runner's to apply (cm-1), but reading it for a hostile act applies nothing of the Runner's, so the Smite, Juvenile Companion and Bind Undead checks read every card except this module's own (`smiteCard`).
- **Only a part ends** (0.14.4): Fey Disappearance loses only the invisible condition it gave (it goes on ignoring difficult terrain), and nothing of it from rank 5 on; the Undo puts that condition back while the spell's effect is still there (`ENDS_PART`).
- Under the after-effects setting.

- **A damage-taken card names who dealt it** (0.13.11, code review CM-18): a marked enemy's always-hit spell (Force Barrage) or area damage applied from a card counts as its hostile act through the card's `origin.actor`; a card with no origin keeps the own-turn guard.

- **An enemy that is a troop** has its turns found through any of its tokens (0.14.4).

## How it works
- **Which creatures it looks through** (0.13.5, code review CM-10, kept on purpose): an effect that ends on a hostile act is looked for on the scene of the card's token (or the viewed one): the act happens there.
`smiteHooks` (active GM): every new card goes to `smiteHostile` (in a started encounter: each Smite effect on a combatant, by compendium source, with its marked token from the TokenMark rule's `uuid`; `hostileToSmiter` on `hostileAct`'s answer; `onHostile` gives the record kept on the effect under the module's flag `smite`: `through`, the round whose enemy turn ends it, and `hostile`) and to `hostileEndsEffects` (any scene: effects in `ENDS_ON_HOSTILE`, `hostileEnds`). The first extension sets the duration to unlimited, keeps the old duration and start on its card for the Undo, and posts the card. `smiteTurnEnd` (pf2e.endTurn of the marked enemy): `onEnemyTurnEnd` keeps, extends or ends. `smiteSweep` (any turn's start) ends an extended Smite whose enemy is defeated or gone. createItem ends an earlier Smite with a card (not one an Undo is putting back); deleteCombat and deleteCombatant end extended ones silently. Cards are whispered to the GMs when the enemy's token or name is hidden from players. `undoSmite` puts an ended effect back (effects' `restoreCopies`) or an extension's duration and start back.

## Checks
- (sm-1) {live} {player} A champion uses Smite on an enemy in an encounter (PF2e's effect, the enemy marked): its Strike damage carries the bonus. The enemy Strikes an ally on its turn: a card says Smite is extended; at the start of the champion's next turn the effect is still on and the bonus still applies.
- (sm-2) {live} The enemy's next turn with no hostile action: at its end the effect is gone and the card says so; the GM's Undo puts it back. With a hostile action that turn instead: it stays another round.
- (sm-3) {live} With no hostile action at all, PF2e ends Smite at the start of the champion's turn and the module posts nothing. Using Smite again on another enemy leaves one effect. An extended Smite ends when its enemy is defeated, and when the encounter ends.
- (sm-7) {live} The marked enemy last in the turn order Strikes in round 1: its turn end (the round wraps) keeps the Smite; with no hostile act in round 2 it ends at that turn's end.
- (sm-6) {live} A Runner monster (Monster Turns ticked) marked by Smite Strikes the champion on its turn and misses: a card says Smite is extended, and at the monster's turn end it isn't ended.
- (sm-4) {live} Juvenile Companion on a companion that then Strikes: the effect ends with a card; Bind Undead on an undead that its caster then Strikes: the effect ends; a Strike on the bound undead by a foe of the caster leaves it.
- (sm-5) {unit} `nextTurnRound`, `onHostile`, `onEnemyTurnEnd`, `hostileToSmiter`, `hostileEnds`, `smiteWords`.

- (sm-8) {live} 0.14.4: Fey Disappearance at rank 3, then a Strike: invisible goes, the effect stays, the card says so; the GM's Undo makes the creature invisible again, and the condition still goes when the effect ends. At rank 5 it stays invisible.
- (sm-9) {unit} 0.14.4: the three new effects end on their bearer's hostile action only (`tools/test/sweep-e.mjs`).

## Traps
- PF2e fires pf2e.endTurn for a round's last turn with combat.round already the next: read the ended turn's round with endedRound (spellendlogic.mjs) inside the hook, before the queue (0.13.10: an enemy last in the order ended its extended Smite a round early).
- PF2e ends an effect at its own expiry whatever a module wants, so an extension has to take the duration over (unlimited) and end it itself.

## Open items
- Legacy Smite Evil and Smite Good (their own effects) are not covered.
- The rest of the family (above) waits on the audit.
