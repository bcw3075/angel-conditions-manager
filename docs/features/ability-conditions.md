---
feature: ability-conditions
files: [scripts/abilityconds.mjs, scripts/abilitycondlogic.mjs]
functions: []
dependsOn: [module, spell-saves]
since: 0.14.2
---
Conditions that add up and fade by themselves: a creature's ability with no save (a shadow's Steal Shadow) put on its target with its cap, and any condition that keeps a fade record dropping as the world clock moves.

## Decisions
- **Why** (Rhea's game of 2026-12-05 in a friend's world, review finding 7, and the audit's 0.14.0 row): Steal Shadow's enfeebled (2, 3 on a critical hit, adding up with other shadows' to 4, dropping by 1 an hour) was argued, tracked and lowered by hand at the table, and the players searched for how it ends. Rhea's go for 0.14.0 (2026-12-15, 9:45 AM Eastern: "Yes to conditions") covers it (Angel split the row twice).
- **Which abilities** (Angel's call, from a search of every ability of 8,034 PF2e creatures, 2026-12-15): an action, reaction or free action used from a creature's sheet, whose text has **no** save or check (`@Check`: those are the save features'), gives a valued condition to "the creature", "the target" or "the victim", and says how it adds up ("This is cumulative with other enfeebled conditions from shadows, to a maximum of enfeebled 4", "The penalty increases each time a shadow uses this ability to a maximum of -4", "a creature that's already drained ... drained value increases by 1") or fades ("decreases by 1 every hour", "per week", "after 10 minutes"). Eleven are read in PF2e 8.7.2's creatures (counted again in 0.14.4): ten shadows' Steal Shadow and a strangleroot's Drain Blood. A quartz-spawned shadow's Crystal Siphon has a save, so it is the save features'. A plain condition with neither is left as it is (the GM's, as before). A vampire's Drink Blood has a check (when the victim is only grabbed): the GM's.
- **Whom it reaches** (Angel's call): the creature the card targets (one); with none, the creature the user last Struck (within 2 minutes and 30 cards). A text that needs a hit ("The shadow hit a living creature with a shadow hand Strike on its previous action") puts nothing on after a miss, and the card says so. A critical hit on that Strike gives the critical value; when no Strike at that creature is found, the plain value goes on and the GM's line says the critical value wasn't judged.
- **How it adds up** (Angel's call, by the rules' "the higher value counts" for the same condition from different sources): the fade record keeps apart what this kind of ability gave (S, by the ability's name) and what the creature had from elsewhere (O); the condition shows the higher. "With other X conditions from <kind>" and "cumulative" add a new use to S up to the maximum; "with any other" (and "already drained ... increases by 1") add to whatever it has. No sentence: the higher counts.
- **How it fades** (Angel's call): at each move of the world clock (and when a GM page loads), the active GM's page lowers S by 1 for each period passed, never below O; when S reaches O the record goes and the condition stays at O. "after 10 minutes" drops once. It lowers the condition only by what this source's share dropped, so a raise from elsewhere since is kept (review R2). A card to the GMs and the creature's owners says it, with the GM's Undo, which puts the record back with its period starting again from then (R1). A clock set back pulls the next drop to at most one period away. Out of combat the world clock moves only when someone moves it (Simple Calendar, a rest).
- **A save's result that fades** (spell-saves.md, 0.14.2): "This condition value decreases by 1 every 24 hours" (Debilitating Bite), "This drained condition is reduced by 1 after 10 minutes" give the condition the same fade record; this feature runs it.
- **The Encounter Runner** (cm-1): its cards stay its own unless it hands this job over (`handOver: "abilityConditions"`, listed by `handOvers()` while the setting is on). The Runner asking for it is an Encounter Builder change (its handoff).
- **Setting** "Conditions that add up and fade" (`abilityConditions`, on by default): off, no ability card is read and nothing fades (fade records stay on the conditions and run when it is on again).
- **An Undo that finds the condition changed** (0.14.4), a use's or a fade's, leaves it and tells the GM to set it by hand.
- **The Strike before it is read with its Mirror Image** (0.14.14): an image that took the hit makes it a miss, one that took a critical makes it a hit, so the critical hit value isn't given.

## How it works
`abilitycondlogic.mjs` is pure: `readAbilityCond(html)` (the condition sentence, its "(X N on a critical hit)", the add-up and fade sentences through `cumulativeOf` and `fadeOf` from `spellsavelogic.mjs`, the requirement's need for a hit, the rest for the GM), `cumulate` (S, O and the value shown), `fadeRecord`, `fadeStep` (periods passed, the new S, done), `abilityWords`, `fadeWords`, `everyWords`, `spanWords`.
`abilityconds.mjs`: `abilityCardKind(message)` (an `action` origin card with no roll context, not handled unless handed over, not the Runner's), `handleAbility` (active GM, queued: the target, the Strike before it, the immunity, the base copy of the condition (never a granted or locked one; the highest copy is what it has), `cumulate`, another source's fade record kept when this use doesn't fade, the fade record on the condition item (the module flag `fade`), the card's record `abilityCond`), `undoAbility` (the value and record it had, or the condition it made taken off; only while the value is still the one it set). `fadeTick` (active GM, queued on `updateWorldTime` and at ready) walks every world actor and every unlinked token whose own or token-delta source has a condition with a fade record (no synthetic actor is built for the rest; one tick at a time), applies `fadeStep`, posts a `faded` card; `undoFade` puts the condition back with its record. `renderAbility` draws both cards' lines and the GM's Undo.
- The Undo gives back the hit points drained took as it went on (0.14.4).

## Checks
- (ac-1) {unit} `readAbilityCond` (Steal Shadow as Monster Core writes it: enfeebled 2, 3 on a critical hit, adding up to 4, every hour, needs a hit; a text with a save or with nothing that adds up or fades is not read), `cumulate`, `fadeStep`, the card's words.
- (ac-2) {live} The GM's shadow (a Greater Shadow) Strikes Test Hero and hits, then uses Steal Shadow from its sheet (Test Hero targeted): enfeebled 2 goes on with the card's line; a second use after a critical hit adds 3 and stops at 4; the GM's Undo puts 2 back.
- (ac-3) {live} {player} What Test Player sees on the Steal Shadow card: the line, no Undo, no GM lines.
- (ac-4) {live} A miss before Steal Shadow: nothing goes on and the card says the Strike missed.
- (ac-5) {live} The world clock moved by an hour, then by two at once: enfeebled from Steal Shadow drops by 1, then by 2 (to what it had from elsewhere at least), each with a card; the GM's Undo of a fade puts it back.
- (ac-6) {live} With the setting off nothing is read and nothing fades.
- (ac-7) {live} A save's result that fades: a creature's Debilitating Bite failed: clumsy 1 with a fade record of 24 hours; a second failed save raises it to 2 (its own build-up); the clock moved a day lowers it.
- (ac-8) {unit} 0.14.4: the Undo's warning when the condition changed since (`tools/test/sweep-a.mjs`).

## Traps
- PF2e's Requirements and Effect are one paragraph of plain text after `plainText`: the requirement's "hit ... Strike on its previous action" is read before the word "Effect".
- An Undo that puts back a fade record must start its period again from now: the old record's next drop has already passed, and the next clock move would drop it again (review 0.14.2 R1, seen live fixed). A fade lowers only by its own share's drop, never to the record's value, or a raise from elsewhere is lost (R2).

## Open items
- A passive ability that adds up when a Strike hits (a roper's strand, a haunt's reflective ripple) isn't a card of its own: not read (the damage-abilities feature's kind; later if it comes up).
- What adds up "with other enfeebled conditions from shadows" is counted by the ability's name: a different ability with the same condition starts its own count.
- A condition another source raised or lowered by hand after a use keeps its fade record; the fade works from the value it finds.
