---
feature: helps
files: [scripts/helps.mjs, scripts/helplogic.mjs]
functions: []
dependsOn: [sources, spell-saves, dying, turns, module]
since: 0.13.1
---
Help from others and the creature's own hands: Administer First Aid's results, extra recovery checks against persistent damage, and Interact buttons that end a condition a spell's result says can be wiped or scraped away.

## Decisions
- **Why** (the audit's rows D6 and D7, under Rhea's cm-9 decision card, 2026-12-05 4:03 PM Eastern; split from 0.13.0 at counteract).
- **Administer First Aid** by its text (Player Core): stabilize, success: dying ends and the creature stays unconscious (the dying feature's own card and Undo); critical failure: dying goes up by 1 (the dying feature's hurt). Stop bleeding: the DC is the card's own, else the bleed's remembered DC, else the GM's two buttons; success: an assisted recovery at DC 10; critical failure: the bleed's damage at once (PF2e's damage-taken card has its Undo).
- **Help with persistent damage** (Player Core p. 445): a persistent damage card gets "Help: recovery check (DC 15)" and "Fitting help (DC 10)" for everyone at the table, since an ally does the helping; once a round per condition (Angel's reading of "an extra check").
- **Interact to end** (the result's text, e.g. Dazzling Flash): the button is on the spell save card's row, for that creature's players and the GM; a count of actions when the text asks for more than one; conditional ones ("if the creature moves outside the area") stay the GM's.
- **Not built here**: the 8 spells, 43 feats and 47 items that change the recovery DC or grant a check (Stanching and Quenching runes, Blood Booster, Cauterize Wounds) and the Interact clauses of non-spell saves and attacks (0.14.0's saves that aren't spells will reuse `readInteract`).
- **Setting** "First aid, help with persistent damage, and Interact to end" (on by default).
- **The assisted recovery cards are the module's own** (0.13.4, code review CM-7): its roll card and its result card carry `flags.angel-conditions-manager.handled`, so no other feature acts on them.
- **First Aid lost to its flat check does nothing** (0.14.11: "or the action is lost"): a grabbed healer's stabilize no longer counts; the GM's Void of the flat check does it after all.
- **The card after an assisted recovery check goes to whom the check went** (0.14.25): with the creature's name hidden from players it was whispered, and the card after it named the creature to all.

## How it works
`helplogic.mjs` is pure: `readInteract(text)` ([{ slug, n, to, by, endsSpell }]), `interactLabel`, `assistDC`, `flatPassed`, `firstAidKind` (from the check's roll options), `helpWords`.
`helps.mjs`: `firstAidCard`/`handleFirstAid` (active GM, on PF2e's skill-check card; its patient from the card's target, else the roller's targets stamped in main's preCreate), `stopBleeding`, `assisted` (a d20 flat check posted as a roll card; success ends the condition through `lowerCondition` with `only`), `gmFirstAid`, `helpRecover` (the turn card's condition, `flags[ID].assisted` = the round), `interactStep` and `undoInteract` (spell save rows carry `interact` from `spellsaves.mjs`), `undoHelp`, `renderHelp`. Players' presses reach the active GM's page as a whispered `helpAsk` card it answers and deletes.

## Checks
- (hp-1) {unit} `readInteract` (Dazzling Flash, Briny Bolt's "but not the dazzled", Mushroom Patch's condition left out, Coral Scourge), `interactLabel`, `assistDC`, `flatPassed`, `firstAidKind`, `helpWords`.
- (hp-2) {live} {player} Test Player Administers First Aid (stabilize) to a dying ally: success stabilizes it with the dying card; critical failure raises dying.
- (hp-3) {live} Stop Bleeding on a creature with persistent bleed: success rolls an assisted flat check at DC 10; with no DC known the GM's buttons show.
- (hp-4) {live} {player} A persistent damage card's help buttons: Test Player presses Help (DC 15) and the GM sees Fitting help (DC 10) too (review B6: whether help is fitting is the GM's call); a flat check is rolled; the buttons go for the rest of the round; the GM's Undo puts the condition back.
- (hp-5) {live} {player} Dazzling Flash fails on a creature Test Player owns: its save row shows "Interact: end blinded" to Test Player; pressing it ends the blinded copy only (dazzled stays); the GM's Undo.
- (hp-6) {live} With the setting off nothing happens.
- (hp-7) {unit} 0.14.11: a grabbed healer's First Aid with the flat check lost and passed, and rerolls (`tools/test/sweep-f.mjs`).

## Traps
- A damage roll typed `[bleed]` alone is persistent by its type in PF2e: `applyDamage` puts on a new persistent bleed instead of dealing it. Deal a bleed at once as `(formula)[persistent,bleed]` with `{ evaluatePersistent: true }` (PF2e's own turn-end roll; found live in 0.13.2).
- PF2e's Treat Wounds card has no target in its context (foundry-traps): first aid's patient falls back to the roller's targets, stamped when the card is made.

## Open items
- Interact buttons: of PF2e's spell results with an Interact sentence, only Dazzling Flash's failure is read whole (2026-12-06 sweep); the others (Slime Spit, Briny Bolt, Scouring Sand, Coral Scourge, Unending Tears, Vampiric Maiden, Temporary Possession) stay the GM's, because their condition is named only in the Interact sentence or the result has more the module can't place.
- PF2e's Administer First Aid card has no DC: stabilize uses the rules' DC (5 + recovery DC 10 + dying); stop bleeding uses the bleed's remembered DC, else the GM's buttons.
- The Interact button lives on the save card only; once that card has scrolled away, the GM takes the condition off on the sheet.
- Coral Scourge's "and ending the spell" ends the condition only.
