---
feature: one-strike
files: [scripts/onestrike.mjs, scripts/onestrikelogic.mjs]
functions: []
dependsOn: [effects]
since: 0.12.1
---
Buffs that last for one Strike (Weapon Surge, Tail Toxin and the like) come off by themselves once that Strike is done, with a line on the card and the GM's Undo.

## Decisions
- **End it after the Strike** (Rhea, 2026-12-05, decision card "Should Conditions Manager take Weapon Surge off after its Strike?": "Yes, end it after the Strike"; rejected: leave it to the GM). Found in play: PF2e's Weapon Surge effect lasts until the caster's next turn starts, though the spell "ends once you complete this Strike", so a quickened cleric could add its 1d6 to a second Strike.
- **Which effects** (Angel's call, from a sweep of every PF2e spell effect on 2026-12-05, widened to feats and items in 0.14.4): Weapon Surge, Precious Gleam, Thrall Charge, Envenom Fangs, Tail Toxin, Fulminating Shot, Light Harvest, Lightning Rod and Magnetic Bola's damage. PF2e ends the other one-roll buffs itself (Guidance, Vision of Weakness, Helpful Reload and others carry a rule with `removeAfterRoll`), and the rest that speak of a Strike are once a round for a duration (Gravity Weapon, Draw the Lightning). The list is `ONE_STRIKE_EFFECTS` in `onestrikelogic.mjs`, by the effect's slug.
- **Hand of the Apprentice** (0.14.18, seen live: PF2e's effect lasts to the turn's end, so a plain Strike with the same weapon right after dealt Intelligence instead of Strength): it ends when the spell's own attack roll misses (`throwOf`), or once that weapon's damage is rolled; a reroll that hits puts it back.
- **Which Strike, by each text** (0.14.4): the weapon the effect names, a fangs Strike (Envenom Fangs), a firearm or crossbow (Fulminating Shot), a melee Strike with the void sickle or the fulmination fang; any other Strike leaves it on. Precious Gleam ("your next successful attack") and Envenom Fangs ("inert after you hit") stay on after a miss.
- **A Void counts** (0.14.4): a hit lost to a flat check, the attacker's own or the target's, ends the effect as a miss does; if the GM Voids that check, it goes back for the damage.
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

- (os-5) {unit} 0.14.4: the eight new effects, each with its own Strike, another Strike, a miss, a hit and its damage, and the Undo (`tools/test/sweep-e.mjs`).
- (os-6) {live} 0.14.4: Weapon Surge, a hit on a concealed creature whose flat check fails: the effect goes; the GM Voids the check: it is back, the damage carries it, then it goes.
- (os-7) {unit} 0.14.18: Hand of the Apprentice: a hit, another weapon's damage, its weapon's damage, a miss, a reroll that hits, another spell's miss (he-54).
- (os-8) {live} {player} 0.14.18: Hand of the Apprentice hits: the weapon's damage has Intelligence, the effect is gone after it, and the next Strike's damage has Strength; a missed one: gone at the attack card.

## Traps
- A PF2e hero point reroll deletes the first card and makes a new one with `isReroll`, keeping the first roll's modifiers (the effect being gone doesn't change it); the damage roll after it reads the creature fresh.

## Open items
- A damage roll rolled twice for one hit (a mistake, or a reroll of damage) has the bonus only the first time.
