---
feature: hit-boons
files: [scripts/hitboons.mjs, scripts/hitboonlogic.mjs]
functions: []
dependsOn: [effects, one-strike, module]
since: 0.13.10
---
A feat whose own Strike, when it hits, gives its user or the user's allies an effect (Rallying Charge, Revitalizing Finisher): put on by itself, with a line on the card and the GM's Undo.

## Decisions
- **Found in play** (2026-12-12, a game review; Rhea, 2026-12-14: "It's that it's still not applying everything that it should be"): a marshal's Rallying Charge hit and damaged, and nothing gave the allies their temporary HP; the GM put PF2e's effect on four creatures by hand. PF2e has the effect but no rule puts it on.
- **The whole family, not one feat** (Rhea's standing rule, 2026-12-05: everything that works the same way). A sweep on 2026-12-15 of every PF2e feat, action, class feature and item whose text says what happens when its Strike hits and links an effect found two that give the user or allies something: Rallying Charge (Marshal) (each ally within 60 feet who saw you hit, when the Strike hits and damages an enemy; temporary HP equal to your Charisma modifier) and Revitalizing Finisher (on a hit you and all allies within 30 feet; on a failure only you; temporary HP equal to half your level). The list is `HIT_BOONS` in `hitboonlogic.mjs`, by the feat's slug. Left out on purpose: riders that go on the Strike's target (Kneecap, Called Shot, bombs: the conditions audit's 0.16.0, "riders on a hit"), the "next ally who attacks it" bonuses (Guiding Shot, Assisting Shot, Lead by Example: whoever attacks next decides) and Divine Rebuttal (a reaction tied to a save already being rolled).
- **Gains with no card first** (0.14.4): some hits always give their own user something. Replenishment of War (damage dealt with the deity's favored weapon), Aldori Swordlord (a hit with an Aldori dueling sword), Flamboyant Cruelty (a hit with a melee weapon on a creature with two of its six conditions; an unarmed attack isn't one) and Glutton's Jaws (the spell attack's hit, at its rank). The list is `HIT_GAINS`; a critical gives the critical's share.
- **When a gain is not given** (0.14.4): the hit was lost to a flat check, or a mirror image took it. A reroll takes off what the first roll gave and decides again.
- A troop ally gets a gain once (0.14.4).
- **A Void counts** (0.14.4): a hit lost to the target's flat check is a miss here too, and if the GM Voids that check the boon or gain is decided again as a hit. When the feat has moved on by then (another Strike, or its user's turn ended), the GM gets one line instead (`boonPassed`) and gives it by hand.
- **"Ally" leaves the user out** (the rules: you aren't your own ally), so Rallying Charge's user gets nothing; Revitalizing Finisher says "you and all allies".
- **"Who saw you hit"** (Angel's call): an ally that is blinded or unconscious gets nothing (the GM's line says so); sight lines aren't traced.
- **"Hits and damages"** (Angel's call): the damage-taken card on the Strike's target decides; PF2e's card has no applied damage when the blow was brought to nothing (resisted, immune, a shield took all of it), and then nobody gets it. Damage never applied leaves it waiting until the window closes.
- **Which Strike** (Angel's call): the user's next Strike after the feat's card, within 5 minutes (Rallying Charge's Stride comes first); its damage within 5 minutes of the hit. A hit lost to its flat check is a miss. A hero point's reroll decides again (what the replaced card gave comes off).
- **The user is the effect's origin**, so PF2e works the numbers out from the user (Charisma modifier, level). Under the after-effects setting. Cards stamped `handled` (the Encounter Runner's) are left alone (cm-1).

- **Ends with its user's turn** (0.13.11, code review CM-19): a boon still waiting for its Strike, or whose Strike missed, is cleared at its user's turn end. **Only an enemy** (CM-20): Rallying Charge gets nothing from a Strike at the user, an ally or its own side.

- **Spent before given** (0.13.11, code review CM-25): the waiting boon is marked spent before the effect goes on, and nothing is given when that write fails. **Only a real feat card** (0.13.11, a private review finding): the feat's card arms the boon only for a creature that has the feat, on a card a GM or that creature's owner made.
- **The Undo finds the creature with its token off the scene** (0.14.11).

## How it works
`hitBoonKind` (main.mjs createChatMessage, active GM) picks: the feat's card (`boonOfOrigin`: origin type feat or action and `origin:item:slug:<slug>`, no roll context), a Strike attack card by a creature that has a waiting boon or a boon feat (so a Strike posted before the feat card's job ran is still looked at; the queue keeps the order), or a damage-taken card with applied damage while a hit waits for this token. `handleHitBoon` (in the queue after the flat checks): the feat card writes the actor flag `hitBoon` `{ slug, card, at, stage: "wait" }`; a Strike or damage card asks `boonStep` (pure) whether to give, to redo (a reroll) and what waits next (`stage` hit with `target` and `hitAt`, missed or done); `give` puts the effect on through `applyEffect` (the user as caster and origin, the card as the cast, so never two copies from one Strike) on the user and on the allies in range (`isAllyOf`, not dead, `feetBetween` by PF2e's grid rule), and writes `hitBoon` `{ slug, effect, why, rows, undone, at }` on the card. `renderHitBoon` draws `boonWords` (players see only who got it, nothing hidden) and the GM's Undo (`undoHitBoon`: what was made comes off, a copy it replaced goes back). The actor flag `hitBoon` is in `ACTOR_KEYS`: a player's page can't write it.

Gains: `gainCard` (its own createChatMessage hook) waits for Mirror Image's answer outside the queue, then `giveGains` asks `gainsOf` (pure) and puts the effects on through `applyEffect` with the ChoiceSet answered by the hit's degree. The card's record is `hitGain`, with its own line and Undo.

## Checks
- (hb-1) {live} {player} Test Player's character with Rallying Charge (Marshal) uses it, then Strikes an enemy and hits; damage applied: each ally within 60 feet gets Effect: Rallying Charge (Marshal) and temporary HP equal to the user's Charisma modifier; the user and a creature farther than 60 feet get nothing; the damage card's line names them (as Test Player and as GM); the GM's Undo takes them off.
- (hb-2) {live} Rallying Charge whose Strike misses: nothing, and the user's next Strike, a hit with damage, gives nothing either (the boon was spent). A blinded ally in range gets nothing and the GM's line says why.
- (hb-3) {live} Revitalizing Finisher: a hit gives the user and allies within 30 feet temporary HP equal to half the user's level; a failure gives only the user; a critical failure nothing.
- (hb-4) {unit} `boonOfOrigin`, `boonStep` (hit, miss, damage, someone else's damage, reroll, a later Strike), `boonInTime`, `boonWords`.

- (hb-5) {live} 0.14.4: a cleric with Replenishment of War damages a creature with the favored weapon: temporary HP equal to half the level (the level on a critical), with the line and the Undo; another weapon gives nothing.
- (hb-6) {live} 0.14.4: Glutton's Jaws at rank 2 hits: the caster gets 2d4 temporary HP, rolled by PF2e's effect.
- (hb-7) {unit} 0.14.4: the four gains, a reroll, an image, a failed flat check and its Void (`tools/test/sweep-e.mjs`).

## Traps
- PF2e's Rallying Charge feat has no rule elements: its effect is only a link in the text, and the effect's TempHP reads the origin creature's numbers, so an effect made without the user as its origin gives no HP.

## Open items
- Flamboyant Cruelty's text says "until the end of your turn"; PF2e's effect lasts until the start of the next one, and is left as PF2e made it.
- The older boons (Revitalizing Finisher) don't ask whether a mirror image took the hit.
- A Runner-run creature's Rallying Charge (its cards are the Runner's) is the Encounter Builder's to do.
