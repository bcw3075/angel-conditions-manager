---
feature: one-strike
files: [scripts/onestrike.mjs, scripts/onestrikelogic.mjs]
functions: []
dependsOn: [effects]
since: 0.12.1
---
Buffs that last for one Strike (Weapon Surge) come off by themselves once that Strike is done, with a line on the card and the GM's Undo.

## Decisions
- **End it after the Strike** (Rhea, 2026-12-05, decision card "Should Conditions Manager take Weapon Surge off after its Strike?": "Yes, end it after the Strike"; rejected: leave it to the GM). Found in play: PF2e's Weapon Surge effect lasts until the caster's next turn starts, though the spell "ends once you complete this Strike", so a quickened cleric could add its 1d6 to a second Strike.
- **Which effects** (Angel's call, from a sweep of every PF2e spell effect on 2026-12-05): only Weapon Surge needs it. PF2e ends the other one-roll buffs itself (Guidance, Vision of Weakness, Helpful Reload and others carry a rule with `removeAfterRoll`), and the rest that speak of a Strike are once a round for a duration (Gravity Weapon, Draw the Lightning). The list is `ONE_STRIKE` in `onestrikelogic.mjs`, by the effect's slug.
- **When the Strike is done** (Angel's call): on a hit, once its damage is rolled (the damage roll already carries the bonus); on a miss or critical miss, at the attack roll. A Strike with a different weapon than the one chosen leaves it on (a copy with no weapon chosen ends on any Strike). A hit lost to its flat check (concealed, hidden) is a miss here: no damage follows. A hit whose damage is never rolled leaves it on until PF2e ends it at the next turn's start.
- **A hero point's reroll** (found in play: the Strike that showed the bug was a reroll from a miss): PF2e's reroll keeps the first roll's modifiers, so taking the effect off at the miss doesn't change the rerolled attack; if the reroll hits, what the miss took off goes back for the damage roll (`lastStrike` on the bearer, rewritten by every later Strike attack card of a creature that has the effect or the record, and removed once a Strike card finds nothing left to follow, so it is always the card the reroll replaces; within 5 minutes, as the after-effects' rerolls), unless a copy is on again (a recast). A reroll of a hit into a miss takes it off then.
- **Any copy, not only this module's** (Angel's call): a Weapon Surge the player dragged on by hand ends the same way, since that is what happened in play. Cards stamped `handled` (the Runner's) are left alone (cm-1). Part of the after-effects setting.

## How it works
`oneStrikeKind` (main.mjs createChatMessage, active GM) picks a Strike card (`strikeStep`: the context's `action:strike` option and its type and outcome) whose bearer has a one-Strike effect or a `lastStrike` record, or any Strike reroll; `handleOneStrike` (in the module's queue after the flat checks, told if they lost the Strike) decides from the effects for that weapon (the ChoiceSet's answer, the effect's `rulesSelections` flag, is the weapon's id; `weaponOf` reads `item:id:` from the options). `handleOneStrike` asks `oneStrikeAction` what to do, deletes the effects (kept whole on the card's rows for Undo) or puts back the copies the miss took off (`restoreCopies`), writes `lastStrike` `{ card, at, weapon, removed }` on the bearer for an attack card, and writes `oneStrike` `{ rows, undone, at }` on the card. `renderOneStrike` draws the line (everyone; a blind roll's line only for the GM) and the GM's Undo (`undoOneStrike`: what came off goes back unless a copy is on again; what came back comes off).

## Checks
- (os-1) {live} {player} Weapon Surge on a cleric, Strike with that weapon and hit: the attack and damage carry the +1 and 1d6 spirit; after the damage roll the effect is gone and the damage card says so (as Test Player and as GM).
- (os-2) {live} Weapon Surge, Strike misses: the effect is gone at the attack card; a hero point reroll that hits puts it back and the damage roll carries the 1d6, then it is gone.
- (os-3) {live} A Strike with another weapon (or an unarmed Strike) leaves Weapon Surge on; the GM's Undo on a card that took it off puts it back, once.
- (os-4) {unit} The pure logic: strikeStep for attack and damage cards and non-Strikes, weaponOf, oneStrikeAction for hit, miss, damage and rerolls, the card's words.

## Traps
- A PF2e hero point reroll deletes the first card and makes a new one with `isReroll`, keeping the first roll's modifiers (the effect being gone doesn't change it); the damage roll after it reads the creature fresh.

## Open items
- A damage roll rolled twice for one hit (a mistake, or a reroll of damage) has the bonus only the first time.
