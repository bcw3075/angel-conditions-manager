---
feature: house-rules
files: [scripts/houserules.mjs, scripts/houseruleslogic.mjs, tools/test/houserules.mjs]
functions: []
dependsOn: [module, flat-checks]
since: 0.14.22
---
House rules a table may switch on, all behind one setting (houseRules, off by default): feeling for a hidden ally, and Investigate's free Recall Knowledge when a fight starts.

## Decisions
- **Three house rules** (Rhea, 2026-12-31: "Yes I like that lets make all 3 changes", "Also you'll need to make these happen in foundry"). The third, jumping down (a Leap to land lower takes 5 feet off the fall), needs no code: an action with ready-made damage links on the character's sheet.
- **Off by default** (Angel's call): they aren't the official rules, and other tables use this module.
- **"Until the end of the turn"** for a found ally (Angel's call, told to Rhea).

## How it works
- **Find an Ally**: an action item with the slug `find-an-ally` on the character. Its card in chat, with one ally within reach targeted, puts "Found: (ally)" on the user. `flatToTarget` then asks no check for that user and that token, the user's own blindness included. The effect goes at the end of the user's turn. Without one ally in reach, the card says what to do instead. Several allies can be found in one turn, each with its own use.
- **Investigate**: when a fight goes from round 0 to 1, each character whose sheet has PF2e's Investigate switched on in the Exploration tab gets a reminder effect until the end of their first turn, and one line in chat. Recall Knowledge itself counts no actions, so nothing else changes.

## Checks
- (hr-1) {unit} What a use comes to: no target, several, yourself, a foe, too far, found; what counts as a fight's start.
- (hr-2) {unit} A found ally asks no check of the finder only, for that ally only, until the finder's turn ends; the setting off asks again.
- (hr-3) {unit} The free Recall Knowledge: only with Investigate switched on, once, gone at the end of the turn or with the fight.
- (hr-4) {live} {player} Find an Ally used from the sheet on a hidden ally, then a spell at that ally: no flat check; next turn it is asked again.
- (hr-5) {live} A fight started with Investigate on: the line in chat and the effect, gone after the first turn.

## Traps
- `combatStart` fires only on the page that starts the fight, so the start is read from `updateCombat`.
- Measure reach from the token documents, never a drawn token: the active GM's page may show another scene.

## Open items
- A character who joins after the fight has started gets no free Recall Knowledge.
