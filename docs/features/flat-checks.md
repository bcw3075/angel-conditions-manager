---
feature: flat-checks
files: [scripts/flat.mjs, scripts/flatlogic.mjs]
functions: []
dependsOn: [buffs]
since: 0.2.0
---
Flat checks for the party's and the GM's own actions, rolled by themselves on their own card with the GM's Void: targeting a creature that is concealed, hidden or undetected (or attacking while blinded or dazzled), casting while stupefied, a manipulate action while grabbed, an auditory action while deafened, and confused's recovery check.

## Decisions
- **Hands-off, automatic, with a Void** (cm-4, Rhea 2026-11-28, "Automatic, with an Undo"; and 6:01 PM, "it should handle everything hands off"): the check rolls the moment the card posts, with no button to press. Its own card shows the die and what it means; the card that asked gets a short line naming each failure. The GM's Void on a check means it no longer counts: a target it kept from a buff gets the buff, a spell it lost goes ahead (its buff goes on), an action it lost leaves its after-effect behind (0.3.0: Treat Wounds immunity while grabbed), a creature whose confusion it ended is confused again.
- **Whose cards** (cm-1): the party's and the GM's own, as for buffs. Monster turns on the Encounter Runner are the Runner's: it rolls its monsters' flat checks itself and stamps its cards `handled`. Confused's recovery is the exception to the author guard: the Runner rolls no recovery checks, so a damage-taken card it writes (a player hit by a monster) is checked here; only a card it stamped `handled` is skipped.
- **Which checks, by the rules** (Angel's calls from the condition texts on 2e.aonprd.com and PF2e 8.7.0's condition items, 2026-11-28):
  - Targeting (Concealed DC 5, Hidden DC 11, Undetected DC 11, Invisible: undetected, so DC 11, or concealed DC 5 to a creature with see invisibility; Blinded: everything at best hidden, DC 11; Dazzled: everything concealed, DC 5; neither when the attacker has a precise sense other than vision). Only the highest DC is rolled. The state comes from PF2e Visioner when it is on (what this attacker sees of this target) and from the target's and attacker's own conditions, whichever is higher. A creature targeting itself rolls nothing. Area effects roll nothing ("Area effects aren't subject to this flat check").
  - Where: an attack roll's card (a Strike or a spell attack) for its target; a cast card of a spell with no attack, no area and a target line naming more than its caster, for each target (Electric Arc's two targets roll one each; Shield, aimed at nobody, rolls none whatever is targeted, nor does a spell whose target line is "self", Nettleskin, since 0.14.4; nor does a spell aimed at a weapon the caster holds, Weapon Surge, since 0.12.1); another check with the attack trait (Grapple, Trip, Shove) for its target. Other checks that aim at a creature without the attack trait (Demoralize) roll no targeting check: left to the GM. A failure means "it doesn't affect" that target; a buff spell's effect is not put on it.
  - The doer's own, one check at the highest DC of those that apply (0.14.14; before it each was rolled. The rule: "If more than one flat check would ever cause or prevent the same thing, just roll once and use the highest DC"), a failure losing the action: stupefied (DC 5 + its value) when casting a spell; grabbed (DC 5) for a manipulate action (a spell or check with the manipulate trait; Shield has none); deafened (DC 5) for an auditory action. Rolled on the cast card or the check's card, never again on a spell's attack roll. A lost spell rolls no targeting check and puts no buff on; if the GM voids the lost check, its targeting checks roll then (a second flat card) and its buff goes on.
  - Confused: each time it takes damage from an attack or spell (the damage-taken card's origin is a weapon, an NPC's attack or a spell; not persistent damage, not healing, not a blow that got nothing through), DC 11; on a success confused comes off by itself. When something else grants the confusion (an effect), the card says to end it by hand.
- **A reroll keeps the first check** (Angel's call): a hero point or fortune reroll of an attack rolls no new flat check.
- **Undetected is rolled in secret** (Rules: Undetected, "the flat check and attack roll are rolled in secret by the GM"): a flat card with an undetected or invisible target goes to the GMs only, and a buff it kept off that target is on the GM's line only. Otherwise the flat card is seen by whoever sees the card that asked (a whispered card's checks stay whispered, its author always sees them). A player who can't see a token's name (its name display hides it from them) reads "the target". 0.14.24: nor does a spell attack's damage tell it, by its dice or its line (`spell-damage.md`).
- **Persistent damage, frightened, stunned and dying stay Workbench's** (the design's conflicts list).
- **Confused put back whole** (0.13.6, code review CM-15): a passed recovery check keeps the confused condition it took off; the GM's Void puts that same condition back (its duration and source), and nothing when the creature is confused again already.
- **A Void brings everything back** (0.14.4): besides buffs, relief and after-effects, a counteract and an area's fear that the lost check had stopped, a Strike's hit boons and one-Strike effects, and the mirror images' chance.
- **Void is done on the active GM's page, whoever pressed it** (0.14.11): from a second GM's page what the check had held back was lost.
- **The doer's check and the target's check stay two** (0.14.14): stupefied loses the spell, a concealed target only escapes it, so they don't prevent the same thing.
- **An ally found by touch** (0.14.22, a house rule, off by default): no targeting check from the finder to that ally until the turn ends (`house-rules.md`).

## How it works
`flatCardKind` (logic `flatKind`) picks the card: a real cast, an attack roll that isn't a reroll, a check with the attack, manipulate or auditory trait, or a damage-taken card; skips cards stamped `handled` and, except damage-taken, the Runner's. On the active GM's page, in the module's queue, `handleFlat` rolls `1d20` for each check (`actionFlats`, then `rollTargets`: `flatToTarget` = logic `targetFlat` over Visioner's `getVisibility(attacker token id, target token id)` and the conditions), posts one card with the rolls (`postRows`; flag `flatCard`: source card, kind, rows; stamped `handled`), and writes `flat` `{ lost, skipped, blocked: [target token uuids], secret: [those rolled in secret], card, cards }` on the source card. For a cast card, `handleCast` then runs and reads `flat` from the card (main.mjs); an error in the flat checks still lets the buff go on. A Void's buff work goes through the same queue (`useQueue`). `renderFlat` draws the flat card's lines and Void buttons (GM), and the source card's failure line. `voidFlat` marks a row void and undoes what it caused. API: `flatCheck(attackerToken, targetToken)`, `voidFlat(cardId, index)`.

## Checks
- (fc-1) {live} {player} Test Player's Strike at a concealed creature (PF2e's Concealed condition): a DC 5 flat card follows the attack card, the attack card names a failure; on Visioner's hidden state (no condition) DC 11.
- (fc-2) {live} An attacker blinded rolls DC 11 at an observed target, dazzled DC 5; a target that is both concealed and attacked by a blinded creature rolls only DC 11.
- (fc-3) {live} {player} A targeted non-attack spell (Electric Arc at two targets, one concealed): one check, for the concealed target only; an area spell at a concealed creature rolls none.
- (fc-4) {live} A targeted buff (Heroism) at a concealed ally: on a failure the ally gets nothing and the buff line says the flat check failed; the GM's Void puts it on.
- (fc-5) {live} Stupefied 2 casting: a DC 7 check; on a failure the spell is lost (no buff), the cast card says so; Void puts the buff on.
- (fc-6) {live} Grabbed: a manipulate spell rolls DC 5, Shield (no manipulate) rolls none; deafened: an auditory action rolls DC 5.
- (fc-7) {live} Confused: a Strike's damage applied rolls DC 11; a success takes confused off; persistent damage and healing roll none; Void on a success puts confused back.
- (fc-8) {live} An undetected target's check goes to the GM only; a whispered attack's check stays whispered.
- (fc-9) {live} A reroll of an attack rolls no new check; a card stamped `handled` rolls none; the setting off rolls none.
- (fc-10) {live} A Runner monster turn at a concealed player: one flat check (the Runner's), none from this module.
- (fc-12) {live} Weapon Surge cast with a concealed foe targeted: no targeting flat check, and the effect goes on the caster.
- (fc-11) {unit} The pure logic: targetFlat, actionFlats, flatKind, damageFromAttackOrSpell, flatWords.
- (fc-13) {live} 0.14.4: Nettleskin or Consecrate Flesh cast with a concealed foe targeted rolls no targeting check (and in `tools/test/sweep-d.mjs`).
- (fc-14) {unit} 0.14.11: Void from a second GM's page (`tools/test/sweep-f.mjs`).
- (fc-15) {live} 0.14.14: a stupefied and grabbed caster casts a manipulate spell: one flat check, at the stupefied DC.

## Traps
- Every feature that acts on a cast card's targets must read this feature's result on the card (`flat.lost` for the whole spell, `flat.blocked` for each target the check failed against), and a feature that held back must be run again from `voidFlat`. Spell save results and the relief spells didn't in the first 0.12.1 test build; the live test found it only because the test scene had every creature undetected.

## Open items
- Action cards with no roll (Interact, Raise a Shield, an activation posted from the sheet) carry their traits only in their HTML: grabbed and deafened checks for them are left to the GM.
- A damage-taken card the Runner stamps (a monster hit during its own step, e.g. by a reaction) is skipped, so a confused monster gets no recovery check then; an Encounter Builder change could leave damage-taken cards unstamped.
