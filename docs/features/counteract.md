---
feature: counteract
files: [scripts/counteract.mjs, scripts/counteractlogic.mjs]
functions: []
dependsOn: [sources, spell-saves, lowering, timers, dcs, module]
since: 0.13.1
---
Counteract: a spell, feat, action or item that counteracts conditions finds each condition's source (DC and counteract rank), rolls the caster's counteract check, and ends, suppresses or lowers by the rules' degree table, with the GM's Undo.

## Decisions
- **Why** (the whole-game conditions audit's row D4, under Rhea's cm-9 decision card, 2026-12-05 4:03 PM Eastern: "Lowering, holding, ending"; split from 0.13.0 at counteract). Her standing rule (2026-12-05 4:05 PM): every spell or effect that works the same way, not just one power: the reader works from the text, so every spell, feat, action and item whose text counteracts a named condition is covered, not a list.
- **Who rolls** (cm-10, Rhea's decision card 2026-12-05 7:21 PM Eastern: "Player's button, GM's at once"): a player's caster gets a "Roll counteract" button (their own dice, hero points); the GM's casters are rolled at once. An item with its own modifier ("+8 counteract modifier") is rolled at once by the item. One constant (`PLAYER_ROLLS`) switches it.
- **What is counteracted ends whole** (Rules 3280: you counteract the effect, not only its condition): the effect that gives the condition is taken off, with anything else it gives; a plain condition with a remembered save ends through the source record's one path (its holds count; a spell is magic). Mental Balm's "remove only the frightened and stupefied conditions" ends only the conditions.
- **Ranks** by the rules: a spell's counteract rank is its cast rank; anything else half its level rounded up (a creature's ability: half the creature's level; an item: half the item's level unless its text states a rank). A spell's cast rank is now kept with the conditions it gives (the timed copy's record and the remembered save).
- **A source it can't size** (no DC or no rank: a hand-placed condition, an effect from a feat with no DC) is the GM's: the check is still rolled and shown, and the GM gets an "End it" (or "Lower it") button. cm-11 (a hand-placed condition's source) is still waiting on Rhea.
- **"Each effect"** (a Surging Serum, Panacea) rolls one check and compares it with every source; "one of your choice" offers the choices to the caster's players and the GM when there is more than one.
- **Suppress** (Sound Body, Clear Mind, Sure Footing: "if you would have counteracted it at 2 ranks lower"): the effect is taken off and put back at the start of the caster's next turn with the time it was off added to its start, so its duration doesn't elapse. Out of a fight there is no next turn: the GM's.
- **Treat Condition and Moon Radish Soup** lower by degree (critical success 2, success 1) only when the counteract succeeds by rank; Treat Condition's critical failure raises the condition by 1 (Angel's reading of "counteract check ... Critical Success Reduce the condition value by 2").
- **Dispel Magic** offers every spell effect on its target (a condition from a spell, or a buff like Haste) and ends the one it counteracts on that creature.
- **Not built here** (each needs the item it rides on): alchemist additives (Invigorating Elixir, Merciful Elixir), Mental Balm's amp, reactions that counteract a spell or effect on its way (Skeptic's Defense, Challenge Insight, Consume Magic, Ravage Heretic: no card since 0.14.4), Set Free's reroll, a ritual (Terminate Bloodline). A creature's own counteracting abilities used by the Encounter Runner stay the Runner's (cm-1).
- **Setting** "Counteract conditions with spells, feats and items" (on by default).
- **One choice for a whole spell** (0.14.3; Player Core, Counteracting: the effect ends, not one of its conditions): everything one spell or ability gave is one option that names it all ("Befuddle (clumsy 3, stupefied 3 and confused)"), all of it ends or is suppressed together, and the Undo gives it all back. Another spell's copy of the same condition is its own option. A card made before 0.14.3 still finds what it named.
- **The Undo brings back only what is still off** (0.14.3): a condition that ran out after its suppression stays gone.
- **More of the wording is read** (0.14.3): conditions as nouns ("counteract the paralysis"), "a fear effect"; rules about others' attempts and choices only the caster can say are left alone.
- **A buff from a scroll or wand is a spell's** (0.14.4): the spell is no longer found after the cast, so what the module kept on the effect says its DC and rank; one of PF2e's own "Spell Effect" items without that is offered too, its DC unknown, for the GM to compare.
- **Only a condition someone has is counteracted** (0.14.4): the conditions in a Trigger or Requirements line, those a success brings ("If you counteract the spell, the caster becomes stupefied"), those that only name a creature ("the creature you have grabbed") and guards against something to come are not read.
- **A change that is refused is said** (0.14.4): the card finishes, names what couldn't be changed for the GM to do by hand, and still undoes what did change.
- **An Undo costs no hit points** (0.14.4): PF2e takes hit points when drained is put on, so drained put back would take them again; they are given back at once (`sameHp` in shared.mjs, sources.md).
- **A Void on the flat check gives the counteract back** (0.14.4, flat-checks.md): a target the check stopped, or a spell it lost, gets its counteract card after the Void.

## How it works
- **Which creatures it looks through** (0.13.5, code review CM-10): a suppression's return (at its caster's turn start, at the fight's end, and at load) searches shared.mjs's `actorsAround` (the world's creatures and every scene's tokens), not only the fight's scene.
`counteractlogic.mjs` is pure: `readCounteract(html, { rank, slug, kind })` reads the condition list (links and plain names in the counteract sentences, plus each Heightened entry up to the cast rank; asides and prices like "becoming drained 1" are left out), effect traits ("with the emotion trait"), whole afflictions ("a single poison", "all curses and diseases"), one or each, end or reduce, the counteract rank (stated, half level, the item's level, the spell's rank), the modifier (a stated "counteract modifier +N" or an inline d20 roll near the word counteract, a skill, class DC − 10, the spell), suppress, the sources it may not touch (curses, diseases) and whom it reaches. `degreeFrom`, `counteracted`, `suppressInstead`, `theirRank`, `reaches`, `outcomeFor` and `counterWords`.
`counteract.mjs`: `counterCardKind` (a real cast, not Restoration's family; a feat, action or consumable use card); `sourceOfCopy` per copy from `copiesOf` (timed: the timed effect's `counter` fields; granted: the granting effect's origin spell and level, a grip's grappler's Athletics DC; affliction; base: the remembered save's DC and rank); `optionsOn` groups copies by source. `handleCounter` builds the card record on the cast or use card (`flags[ID].counter`), `pickCounter`, `rollCounter` (a statistic's check with the roll option `acm:counter:<card>`, or a d20 + the item's modifier on the GM's page), `onCounterRoll`/`resolveCounter` (a hero point's reroll puts the first result back first), `endOption`, `changeValue`, `suppressOption` and `liftSuppression` (the target's `flags[ID].suppressed`, lifted at the caster's turn start or the fight's end), `undoCounter`, `gmEnd`. Lowering's use reader leaves the conditions an item counteracts to this feature (`counteractSlugs`).

## Checks
- (ct-1) {unit} The degree table, suppress, ranks; the reader on Sound Body (heightened lists), Cleansing Flames (its price left out, a poison), Symphony (Performance), Ectoplasmic Expulsion (traits), Dispel Magic, Treat Condition, a Surging Serum, Panacea, Fu Water, Annul Compulsion; reaches; outcomes; card words.
- (ct-2) {live} {player} Test Player casts Sound Body (or Clear Mind) on a creature with a condition from a spell save (a timed copy with the spell's rank and DC): the card asks the pick when there are two, shows "Roll counteract" to Test Player; the roll ends the condition by the table; the GM's Undo puts it back.
- (ct-3) {live} The GM's caster casts the same: rolled at once, no button.
- (ct-4) {live} A failure that would have worked 2 ranks lower suppresses it (in a fight): gone now, back at the caster's next turn start with its time not run down.
- (ct-5) {live} A consumable with its own modifier (a Surging Serum, Fu Water) drunk by Test Player: rolled at once, "each effect" compares one roll with every source.
- (ct-6) {live} {player} Treat Condition from Test Player's sheet on a target: lowers by degree; a source with no DC known shows the GM's "Lower" button.
- (ct-7) {live} Dispel Magic on a creature with a buff (Haste) and a spell's condition: both offered; the one counteracted ends.
- (ct-8) {live} A Runner monster's cast of a counteracting spell changes nothing (cm-1).
- (ct-9) {live} With the setting off nothing happens.
- (ct-10) {live} 0.14.3: Clear Mind on a creature with Befuddle's critical failure: one option naming clumsy, stupefied and confused; chosen, all three end; the GM's Undo puts all three back.
- (ct-11) {unit} 0.14.3: whole spells, another spell's copy, old cards, a late Undo, the words: the whole-feature checks in a stand-in world (`tools/test/features.mjs`, run by the unit tests).
- (ct-12) {live} {player} 0.14.4: a creature casts Heroism from a scroll, Test Player casts Dispel Magic at it: Heroism is offered and rolled against the scroll's DC.
- (ct-13) {live} 0.14.4: Sound Body at a concealed ally with a failed flat check: no counteract card; the GM's Void brings it.
- (ct-14) {unit} 0.14.4: what each text counteracts, scrolls, a refused removal and the Void (`tools/test/sweep-c.mjs`).

## Traps
- PF2e checks take `messageMode`, and a whisper in a roll's `toMessage` data is dropped: the item's own roll is posted with `ChatMessage.create({ rolls, whisper })` (foundry-traps).
- The inline roll `[[/r 1d20+20]]` with no label vanishes in `plainText`: the modifier is read from the raw text first.

## Open items
- A condition whose source can't be sized (hand-placed, a feat's effect with no DC) is the GM's; cm-11 may change that.
- Ectoplasmic Expulsion's +2 to Will saves after a failure, Symphony's day of immunity after a failure, Fu Water's sickened 1 and Cleansing Flames' drained price are the GM's (named on no line yet).
- Unstable Feedback names its conditions in a numbered table, which the reader takes for conditions it counteracts (0.14.4: known, left).
- Counteracting one creature's share of a spell ends it on that creature only; whether a dispelled area spell ends for everyone is the GM's call.
