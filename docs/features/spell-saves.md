---
feature: spell-saves
files: [scripts/spellsaves.mjs, scripts/spellsavelogic.mjs]
functions: []
dependsOn: [dcs, timers]
since: 0.12.1
---
Spell save results: when a creature saves against a spell the party or the GM cast, the conditions the spell's text gives for that degree go on, timed as the text says, with a line on the card and the GM's Undo.

## Decisions
- **Why** (found in play in the friend's world on 2026-12-05: "When [the bard] just cast Stupefy the effect did not auto apply"; the coordinator's brief: fold the fix into the after-game release). The cm-7 audit (2026-11-30, "every condition") missed this group: no part of the module put on what a spell's save result gives. Covered by Rhea's cm-7 decision ("update the conditions module to handle all conditions"), so built without a new question.
- **Which saves** (Angel's call): a save against a spell, read from PF2e's save card or a PF2e Toolbelt Target Helper row on the cast card (the same two paths dcs.md reads), whatever the degree; basic saves too (Tempest Surge's "On a failure, the target also is Clumsy 2 for 1 round"). Toolbelt applies a basic save's damage; this only puts on conditions. A spell an Encounter Runner monster casts stays the Runner's (its card stamped `handled` or written by its account, or the caster's token has the Runner's tick: cm-1).
- **How the text is read** (Angel's call, conservative): each degree's paragraph (`<strong>Critical Success</strong>` and the like); only a spell with none, its body's sentences that start exactly "On a failure," "On a critical failure," or "If the target (critically) fails (its save)," (a fail sentence with more before its comma, "fails to Escape by the end of its turn", is not read). A sentence whose words are only the creature, its conditions (with their values), a duration and damage words is read; anything else in a sentence that names a condition ("or until it uses an Interact action", "increases by 1", "if", any "or" or brackets, unconscious) leaves that whole degree to the GM on a GM-only line with its text, and nothing of it goes on. When a degree put something on, its other sentences that name no condition are left to the GM under it ("the rest of the result is left to you"); a degree that links a spell effect gets a GM line. "As failure, but ..." and "The same as failure" start from the failure's conditions and read the rest of the sentence; one that changes the duration goes to the GM. A condition with a value named without one (a bare "clumsy") goes to the GM.
- **Durations** (Angel's call, from PF2e's duration rules): "until the start/end of your next turn" and "for N rounds/minutes/hours" end on the caster's turn (the module's timed effect with the caster as origin); "until the end of its next turn" on the creature's own; "for the spell's duration" the spell's duration; "unlimited" until removed. With no phrase, the spell's own duration (Befuddle: 1 round), or the GM when the spell has none it can read (sustained, varies, instantaneous), except prone and drained (they end by Standing or rest), and frightened and stunned always go on as plain conditions (their own rules end them; turns.md, dying.md). A plain condition already at that value or more is left as it is.
- **Immunities**: a creature immune to the condition or to one of the spell's traits (mental, or fear through PF2e's "fear-effects"), or that shares no language with the caster of a linguistic spell (effects.md), gets nothing; the GM's line says so.
- **A failed flat check** (found in the live test, 2026-12-05): a save rolled from a Toolbelt row on a cast card whose spell was lost to a flat check, or by a target its targeting flat check failed against, puts nothing on (the cast card already says the spell had no effect there). PF2e's own save card doesn't carry the cast card, so there the GM decides.
- **What players see**: who got what, unless the token is hidden, its name is hidden from players, or the save was private; immunities and GM lines never.
- **A hero point's reroll** (as after-effects and maneuvers): Toolbelt rewrites the row and PF2e makes a new save card; either way what the first result put on comes off first (`lastSpellSave` on the creature, within 5 minutes); Toolbelt's new result replaces the line in place, PF2e's old card's line is hidden. A GM's Undo is never taken back again by a later reroll, and Undo takes a condition back only while it is still at the value this put on. A card's row already answered for that save and result is never done twice (a reload, a new active GM, a later Toolbelt write).
- **The sweep** (2026-12-05, PF2e 8.7.2, all 785 spells with a save, run on the live page): 348 give conditions by degree; 148 have at least one degree read and put on by itself (264 degrees), and 495 degrees are left to the GM with their text. No spell made the reader throw.

## How it works
`dcs.mjs`'s save hooks (`onToolbeltSaves`, `onSaveCard`, active GM, in the module's queue) call `onSpellSave(saver, save, message, slot)` after keeping the save. It finds the spell (the cast card's item, or the save's origin), skips the Runner's, reads `readResults` (from `degreeTexts`, `readResult`, `durationOf`, `spellDuration`) and puts each condition on by `putOn`: a timed one through `putTimed` (timers.md: the module's effect granting the condition, with the DC and source), a plain one with `increaseCondition` or `ConditionManager.updateConditionValue`. The rows go on the card under the module's flag `spellSaves.<slot>` (a Toolbelt row's token id, or "save"), and on the creature as `lastSpellSave` for a reroll. `renderSpellSaves` draws one line per slot (rows of a GM-hidden token, immunities and left-to-the-GM rows only for the GM) and the GM's Undo (`undoSpellSaves`). World setting `spellSaves`.

## Checks
- (ss-1) {live} {player} Stupefy cast by Test Player's character at an enemy, the enemy's save rolled from Toolbelt's row as GM: on a success Stupefied 1 goes on, ending at the start of the caster's next turn; on a failure Stupefied 2 for 1 minute; the card's line says so for both; the GM's Undo takes it off.
- (ss-2) {live} {player} A spell the GM casts at Test Hero (Slow or Fear), Test Player rolls the save from PF2e's card: the condition goes on Test Hero; a hero point reroll that succeeds takes the first result back and puts the new one on.
- (ss-3) {live} Tempest Surge (a basic save) failed: Clumsy 2 for 1 round, and Toolbelt's damage as before; a mindless creature saving against a mental spell gets nothing and the GM's line says immune.
- (ss-4) {live} A spell whose result this can't read (Vampiric Maiden): nothing goes on, the GM's line has the text, players see nothing.
- (ss-5) {live} A Runner monster casts a save spell at a player: nothing from this module (no line, nothing doubled).
- (ss-6) {unit} The pure logic: degree texts, body sentences, durations, each condition's own duration, the spell's duration, "As failure, but", the GM cases, the card's words.
- (ss-7) {live} A save spell at a concealed enemy, the targeting flat check failed, then its save rolled from Toolbelt's row and failed: no condition goes on and no line is added; a creature immune to two conditions of one result for the same reason is named once.

## Traps
- PF2e writes "the spell's" as `&#39;` in descriptions: normalise before matching words.

## Open items
- About 60% of the degrees that name a condition are left to the GM: the reader only takes plain sentences. Common shapes it leaves (a condition "until it Escapes", "increases by 1", conditions with an extra clause) could be read in a later release.
- A heightened cast reads the base text (values that change with rank in prose are not raised).
- A spell cast from a scroll or wand, saved from PF2e's own save card (its origin is the consumable): nothing goes on (the Toolbelt row on the cast card works).
- A spell's linked spell effect given by a degree (Leaden Steps and about 60 others) is left to the GM.
