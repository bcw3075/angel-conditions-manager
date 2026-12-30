---
feature: protector-tree
files: [scripts/protecttree.mjs, scripts/protecttreelogic.mjs]
functions: []
dependsOn: [module, damage-abilities, mirror-image]
since: 0.14.20
---
Protector Tree: a Strike's damage to an ally beside the tree comes off the tree first, and only the rest reaches the ally.

## Decisions
- **Why** (Rhea, 2026-12-29, card: "Yes, build and test it now"): a hero casts it, no installed module moved the damage, and the GM had to do it by hand on every hit.
- **The rule** (https://2e.aonprd.com/Spells.aspx?ID=2015): when an ally adjacent to the tree is hit by a Strike, the tree takes the damage first and what exceeds its HP goes to the ally; it lasts 1 minute. So: the caster isn't their own ally, a spell attack isn't a Strike, damage dealt straight to the tree goes nowhere else, and a tree without HP protects nobody.
- **Before the ally's own defences** (Angel's reading): the damage is lessened before PF2e counts the ally's weaknesses and resistances and Shield Block. A critical's total is already doubled when it is applied, so it is never doubled again. The tree has no resistances of its own.
- **Mixed damage** (Angel's call; the rule doesn't say): the tree takes the roll's parts in their order. Persistent damage that only starts isn't damage yet: it stays the ally's.
- **Two trees**: one takes a hit, the one with the most HP.
- **A damage part the tree took whole is gone**: no weakness to it is added, and when nothing is left, no Shield Block is spent.
- **Whose tree**: only the one PF2e Summons Assistant places as the spell is cast. Kineticist's Companion's own tree (another power) is left to that module.
- **What a tree owes, when things change meanwhile** (0.14.21): a hit taken back with PF2e's undo before the tree paid frees its HP at once (it stayed reserved for 10 seconds); and when the GM's page that did the work leaves, the one that takes over makes the trees pay what the last ten minutes' cards still owe (this ran only at load).

## How it works
`treeWrap` goes round PF2e's `applyDamage` in the module's one wrap, on the page that applies the damage: Mirror Image's part outermost (a blow at an image never lands), then the tree, then the note of what the blow deals. `strikeHit` needs a Strike (`isStrike`) that hit; `treeFor` finds the tree in the token's scene (compendium source, Summons Assistant's `summoner`, `isAllyOf`, within 5 feet with height, HP left, the cast still running: `castOf` finds it in the caster's `running` record, else a minute from the tree's coming); `treeShare` splits; `lessened` rebuilds the roll so that every part keeps its type. `stampTree` (preCreateChatMessage) writes `treeHit` { tree, took, hit } on PF2e's damage-taken card, a key a player's page may write. The active GM's page (`treePays`) lowers the tree's HP, by no more than it has, and writes the `tree` record. `renderTree` draws the line (GM only when either token or its name is hidden) and the GM's Undo, which gives the tree its HP and the ally the damage back; PF2e's own undo on the card gives the tree's back too. At load, `treeCatchUp` makes the trees pay for cards of the last ten minutes that came while no GM's page was on. World setting `protectorTree`.

## Checks
- (pt-1) {unit} {live} {player} A 10 HP tree: 7 damage leaves the ally unhurt and the tree at 3; 9 more leaves it at 0 and the ally down 6; the next hit is all the ally's. The line is on the card, for the player too.
- (pt-2) {unit} {live} A critical hit's total isn't doubled again.
- (pt-3) {unit} {live} The ally's resistance and Shield Block count only for what passes the tree; no Shield Block is spent when nothing does.
- (pt-4) {unit} {live} Not taken by the tree: a hit on an ally not beside it, on the caster, on a foe, on the tree itself; a spell attack; a miss.
- (pt-5) {unit} {live} After the spell's minute it protects nobody.
- (pt-6) {unit} Two trees: only the one with the most HP pays.
- (pt-7) {unit} Mixed types keep their kind; persistent damage and splash on a neighbour aren't the tree's.
- (pt-8) {unit} {live} {player} The GM's Undo, and PF2e's own undo, give the tree and the ally their HP back, once; a player has no Undo of the module's.
- (pt-9) {unit} Two hits at the same moment on one page don't use the same HP twice; from two pages, the GM is told what the ally still takes; the setting off, and another module's tree, change nothing.
- (pt-11) {unit} 0.14.21: a hit taken back before the tree paid, and another GM's page taking over: the HP free again, the tree charged once.
- (pt-12) {live} 0.14.21: a hit applied, paid and undone as before.
- (pt-10) {live} An Encounter Runner monster's Strike on an ally beside the tree, on Auto: the tree takes it once, beside Glimpse of Redemption and Interposing Earth.

## Traps
- Only a character's Strike has the roll option `action:strike` in PF2e 8.7.2. An NPC's has `self:action:slug:strike`, which reads `origin:action:slug:strike` on the damage taken; the first test build asked for `action:strike` alone, so no monster's Strike ever reached the tree (found live, 2026-12-29).
- `roll.alter(1, n)` in PF2e 8.7.2 adds only to the first part of a damage roll and drops the roll's options (a multiplier does reach every part): hence `lessened`.
- PF2e deals 1 damage for a part of 0 when the roll says it was increased (`increasedFrom`): a part brought to nothing is taken out, and a whole hit brought to nothing goes on with `skipIWR`. PF2e's damage rolls never come to less than 1 in all, not even `0[untyped]`, so that roll's total is set to 0 (the first build left the ally 1 damage, found live).
- A damage-taken card has no `appliedDamage` when nothing was lost, so PF2e shows no undo of its own there: the module's is the way back.

## Open items
- The GM's page dying between taking the tree's HP and noting it on the card (one moment) lets the next GM's page take it once more.
- Two hits applied on two pages within a moment can both count on the same HP: the tree pays what it has, and the GM gets a notice and a line with what the ally still takes.
- A part lessened by the tree still says its whole precision and splash: a creature with resistance to just those could lose a few points too many of it.
- A Shield Block asked for before the tree takes the blow (the Encounter Runner's question, PF2e's shield button) may be answered yes for nothing; no Hardness is counted and the shield isn't hurt.
- One hit can't be kept from the tree but by the setting, or by Undo and applying it by hand.
- A tree at 0 HP gets the module's "dies" card with "Knocked out instead", as any enemy or ally NPC; harmless.
- Not tried live: a heightened tree, two trees, two computers.
- No code comes from Kineticist's Companion, which has no licence.
