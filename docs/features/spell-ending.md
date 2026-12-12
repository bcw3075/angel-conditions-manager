---
feature: spell-ending
files: [scripts/spellend.mjs, scripts/spellendlogic.mjs]
functions: []
dependsOn: [sources, spell-saves, timers, module]
since: 0.13.2
---
A spell's conditions end when the spell does: a sustained spell not Sustained by the end of its caster's turn, a Dismissed spell, or PF2e Sustain Reminder's Sustaining effect taken off ends what the module put on from that cast, with the GM's Undo.

## Decisions
- **Why** (the whole-game conditions audit's row D8, "everything a spell gave when the spell ends", under Rhea's cm-9 decision card, 2026-12-05 4:03 PM Eastern; carried from 0.13.1 by its handoff). Her standing rule (2026-12-05 4:05 PM): every spell that works the same way, not one: this works from the cast's running record, so every spell with a duration is covered, and every sustained spell's save results now go on (spell-saves.md) instead of going to the GM.
- **The rules** (Player Core, read on Archives of Nethys 2026-12-06: Durations, Rules ID 2242; Sustain, Actions ID 2317): a sustained spell "lasts until the end of your next turn unless you use the Sustain action"; Sustain extends it to the end of the caster's next turn; a spell can be Dismissed by its caster. So a sustained spell cast this turn is safe until the end of the caster's next turn; at the end of any later turn of the caster in which it wasn't Sustained, it ends. A spell cast before the fight must be Sustained on the caster's first turn.
- **How the module learns of a Sustain** (Angel's call; PF2e 8.7.2 keeps no record of Sustain): a Sustain button on a card at the start of the caster's turn (for the caster's players and the GM), PF2e's own Sustain action posted from the sheet or `game.pf2e.actions`, and nothing else. A Sustain that could mean several spells asks which on its card. Only spells with something hanging on them (a condition or effect the module put on, a hold) get a card or an ending, so a sustained spell the module had no part in costs no clicks. An ending the GM disagrees with is one Undo away, and the Undo marks the spell Sustained for that turn.
- **Dismiss**: PF2e's Dismiss action from the caster (one spell, or a pick), or the Dismiss button on the turn-start card.
- **PF2e Sustain Reminder** (installed in PF2 Test): it puts "Sustaining: <spell>" (slug `sustaining-effect-<spell slug>`) on the caster at the cast. Taken off by hand, the spell ends; ended by this module, it is taken off too (and put back by the Undo).
- **What ends**: the module's timed copies carrying the cast's running key (`flags[ID].timed.running`, the spell-saves feature's), and a sustained spell's own effects on any creature (origin this spell from this caster, a sustained duration: a buff the buffs feature or PF2e put on). Each effect is taken off whole, as counteract does (an effect ending is not a lowering, so another source's floor or lock doesn't stop it); holds tied to the spell stop counting by themselves (sources.mjs `runningAlive`).
- **The duration running out** needs nothing new: each copy's timer is the spell's (a sustained spell's longest, "up to 1 minute").
- **Setting** "End a spell's conditions when the spell ends" (on by default).

## How it works
- **Which creatures it looks through** (0.13.5, code review CM-10): what hangs on a running spell is searched on the caster, its targets and shared.mjs's `actorsAround` (the world's creatures and every scene's tokens), not only the encounter's and the viewed and active scenes'.
`spellendlogic.mjs` is pure: `actionCardKind` (the Sustain or Dismiss card by item slug, compendium id or the flavor's action title (an h4 with class "action")), `endedRound` (the ended turn's round, foundry-traps), `judgeSustain` and `offerSustain` (by the record's `cast` turn and `kept` round), `meant` (the one spell a card means, or choices), and the card words `endWords`, `sustainWords`, `pickWords`.
`sources.mjs` `recordRunning` now records every real cast with a duration as its card posts (main.mjs, first in the queue, so the save's conditions carry its key), with `cast: { combat, round, who }` (`castTurn`) and `kept: null`.
`spellend.mjs`: `tiedTo(caster, rec)` (scans the record's targets, the caster, the encounter's and the drawn and active scenes' creatures), `runningWithTies`, `endSpell` (deletes each tied effect with the RAW option, keeps it and its granted conditions' values for the Undo, takes off the reminder, drops the record, posts the card whispered to the GMs and the caster's owners), `undoSpellEnd`, `markKept`, the turn hooks (`pf2e.startTurn`: the Sustain card; `pf2e.endTurn`: the judgment, its round read in the hook before the queue), the Sustain or Dismiss action card (`spellPick` on that card when it could mean several), `deleteItem` of the reminder, and the players' buttons relayed to the active GM as whispered `spellEndAsk` cards (deleted as they are handled).

## Checks
- (se-1) {unit} Card kinds, the ended round, judging and offering Sustain, which spell a card means, the card words; a sustained spell's results take its longest duration, marked sustained.
- (se-2) {live} {player} In a fight, Test Player casts a sustained save spell (Puppet Strings) at a creature that fails: its conditions go on "while the spell is Sustained"; at the start of the caster's next turn Test Player sees Sustain and Dismiss buttons; Sustain (real click) keeps it past the turn's end; the next turn with no Sustain ends it, with the card and the GM's Undo (real click) putting it back.
- (se-3) {live} {player} The Dismiss button, and PF2e's Dismiss action from the sheet, end it at once.
- (se-4) {live} PF2e's Sustain action posted from the caster's sheet counts as the Sustain.
- (se-5) {live} With PF2e Sustain Reminder: taking off its Sustaining effect ends the spell; an ending by the module takes it off and the Undo puts it back.
- (se-6) {live} A spell with nothing the module put on gets no card at turn start or end; with the setting off nothing happens.

## Traps
- PF2e 8.7.2 has no Sustain record of its own; `game.pf2e.actions.get("sustain").use()` posts a card with empty `flags.pf2e` (only the flavor names it).

## Open items
- An Interact sentence that ends the spell for its creature ("ending the spell", helplogic's `endsSpell`) ends that creature's condition only, not the running spell.
- A Sustain said aloud at the table and never posted ends the spell at the turn's end: the GM's Undo is the answer. Watch for it in play.
- A spell cast with no running record (a cast whose card had no duration PF2e could read) keeps its sustained copies until their longest duration.
