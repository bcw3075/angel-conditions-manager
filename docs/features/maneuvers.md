---
feature: maneuvers
files: [scripts/maneuvers.mjs, scripts/maneuverlogic.mjs]
functions: []
dependsOn: [module]
since: 0.10.0
---
Basic actions' results and fascinated: Grapple, Trip, Shove, Disarm, Feint and Escape results by the rules for the party's and the GM's own checks, the held-over effects ending on the right turn (a grip also when its grappler moves), and fascinated ending on a hostile action, for every creature.

## Decisions
- **What it is for** (cm-7, Rhea, 2026-11-30, 6:31 PM: "update the conditions module to handle all conditions, including enemies ... if you're doing something manually, you still want to have the conditions be automated"): PF2e 8.7.2's Grapple, Trip, Shove, Disarm, Feint and Escape cards only carry the rules as notes (checked live: the actions put nothing on), so the GM and the players did these by hand.
- **No feel round** (Rhea, 2026-11-28, 6:01 PM: "it's just, does it work"): self-tested in PF2 Test.
- **Whose cards** (cm-1): a card the Encounter Runner stamped (its monster's Grab, Knockdown or Trip, which it applies itself) is never acted on; the API's `handleManeuver(id, { force: true })` lets the Runner hand one over (its monster's Escape, Encounter Builder 0.49.0), and `api.grip(grappler, target, what)` lets it put a grip on that then ends by these rules.
- **The results** (Player Core, Remaster, as PF2e 8.7.2's action notes quote them):
  - Grapple: critical success restrained, success grabbed, until the end of the grappler's next turn unless it moves or the target Escapes; a new result on a creature it already holds replaces the old grip. Failure: a grip it already had ends. Critical failure: that grip ends, and the target may grab the grappler or knock it prone: the GM's choice, two buttons on her card (Angel's call: it is the target's choice, so it isn't rolled or guessed).
  - Trip: success prone; critical success prone and 1d6 bludgeoning, rolled and applied (PF2e's own damage card follows, so dying and the rest see it); critical failure the tripper falls prone.
  - Shove: critical failure the shover falls prone. A success moves the target: that is the player's move, not a condition.
  - Disarm: success puts PF2e's own "Effect: Disarm (Success)" on the target (−2 to attacks with the weapon, +2 to the disarmer's next Disarm), for its one weapon in hand, ending at the start of the target's turn; with two weapons in hand the card asks the GM to put it on by hand for the one aimed at. Critical success: a single held weapon is dropped (carried "dropped"); otherwise the GM drops it. Critical failure: the disarmer is off-guard until the start of its next turn.
  - Feint: critical success, the target is off-guard to the feinter's melee attacks until the end of the feinter's next turn; success, to its next melee attack before the end of its current turn (used up by that attack); critical failure, the feinter is off-guard to the target's melee attacks until the end of its next turn. Off-guard to one creature only is PF2e's `EphemeralEffect` on the attacker, keyed to the other's `target:signature`.
  - Escape: success or critical success ends the grips the escaped creature holds on it (this module's), or, when it has none from anyone, a plain grabbed or restrained (one the Encounter Runner's monster put on); a plain immobilized is left (it may come from something else). Critical failure: the card says it can't Escape again until its next turn.
- **Names players can't see** (0.10.0 review): a line that names a creature whose name players can't see (a hidden token, or PF2e's name rule) is the GM's only, and an effect on a player's creature calls it "a creature". The Trip's fall damage roll goes to the GMs (it is applied already; PF2e's damage-taken card is public).
- **A grappler's move** (Angel's call): any move of its token ends its grips, a forced one too (the hold can't follow it); a GM who moved it only to fix its place uses Undo on the card.
- **The Runner's hand-overs** (0.11.0): its monster's Escape check card, stamped `handled` with `handOver: "escape"`, is acted on like a player's (only an Escape); `api.grip` works from any GM's page (the Runner's page may not be the active GM's), so the Runner's own Grab and Grapple results become grips that end by these rules.
- **Out of a fight** (Angel's call): nothing ends a held-over effect on turns; the GM takes it off (the timers list shows it).
- **Fascinated** (Player Core: it ends "if a creature uses a hostile action against you or any of your allies"): for every creature, whoever made the card (bookkeeping, cm-7): an attack roll or a hostile check (Grapple, Trip, Shove, Disarm, Feint, Reposition, Demoralize, anything with the attack trait) against it or an ally (the same PF2e alliance; a neutral creature only for itself), damage it or an ally takes on someone else's turn (a damage card names no source, so damage on its own turn, like persistent damage, doesn't count), or a save it or an ally rolls against an effect of a creature of another side. A fascinated an effect grants ends with that effect.
- **Cards** (as after-effects): the result line goes under the action's own card, every page; hidden creatures' lines are the GM's only. What ends on a turn, a move or a hostile action gets its own small card. Every card that changed something has the GM's Undo (only a GM's click counts); a non-active GM's click is asked of the active GM's page through the card. A hero point's reroll puts back what the first card did, then counts its own result (as after-effects, 0.6.1).
- **Fascination's check on cards that can be hostile only** (0.13.6, code review CM-11): a card with no check, damage or save context is not looked at (it could never be a hostile act).

- **Who a damage-taken card's blow came from** (0.13.11, code review CM-18): `hostileAct` takes the card's `origin.actor` as who did it when PF2e names one (applied from a card); fascination and Smite both read it.

## How it works
- **Which creatures it looks through** (0.13.5, code review CM-10, kept on purpose): grips, Feint's off-guard and fascinated are found among every started fight's combatants and the viewed scene's tokens, not shared.mjs's `actorsAround`: they are about who is in the fight or on the scene, and the fascination check runs on every chat card.
- Pure logic in `maneuverlogic.mjs` (`maneuverKind`, `maneuverResult`, `endsOn`, `turnEdgeEnds`, `fascinationEnds`, `hostileCheck`, `maneuverWords`), the unit tests run it.
- `main.mjs`'s `createChatMessage` hands a card `maneuverCardKind` names to `handleManeuver` after the flat checks (a lost action does nothing). The result is written on the card as the module flag `maneuver` `{ kind, rows, undone, at, picked?, replaces? }`; each row says what changed (`made` effect ids, `removed` effect copies, `added` / `cleared` condition slugs, a dropped item's carry, HP before and after the fall).
- A held-over effect is an effect item with the module flag `maneuver` `{ card, kind, grip ("grabbed" | "restrained" | null), by (the grappler's token uuid), ends ({ by: token id, when: "start" | "end", skip, combat }), endsOnMove, oneAttack }`; a grip grants its condition by `GrantItem` (as the timed-condition tool's effects do), so deleting the effect takes the condition with it.
- `maneuverHooks()`: `pf2e.startTurn` / `pf2e.endTurn` run `turnEdge` (an effect whose `ends` names this creature's turn goes, a skipped edge counts down), `moveToken` with a real change of place runs `grapplerMoved` (every grip by that token ends), `createChatMessage` uses up a Feint's one-attack effect on a melee attack roll at its target and runs `fascinationCheck` on every card. Since 0.13.5 a non-active GM's click (the Undo, the target's choice) goes by shared.mjs's one request (`askUndo`, `askActiveGM` "maneuverChoice").
- API (`game.modules.get("angel-conditions-manager").api`): `handleManeuver(id, { force })`, `undoManeuver(id)`, `maneuverChoice(id, "grab" | "prone")`, `grip(grapplerToken, targetToken, "grabbed" | "restrained")`, `holdersOf(actor)` (0.11.0: the token ids whose grips hold it), `turnEdge(combatant, "start" | "end")`. The world setting `maneuvers` (on by default) switches it all off.

`hostileAct` is exported since 0.12.1: the smite feature reads the same hostile actions.

## Checks
- (mv-1) {live} {player} Test Player Grapples a goblin (success, then critical success): grabbed, then restrained replacing it, by Test Hero; the card says so; the grip ends at the end of Test Hero's next turn (not the current one), and at once when Test Hero's token moves; the GM's Undo puts it back as it was.
- (mv-2) {live} A Grapple's failure lets an existing grip go; a critical failure shows the GM's two buttons: "Target grabs back" grabs the grappler, "Knock prone" knocks it prone; a player sees no buttons.
- (mv-3) {live} {player} Escape from that grip (success): the grip and its condition end; Escape from a plain grabbed with no grip from anyone ends it too; a failure changes nothing.
- (mv-4) {live} Trip: success prone; critical success prone and 1d6 bludgeoning applied (PF2e's damage card follows); critical failure the tripper is prone; Undo takes the prone off and gives the HP back. Shove's critical failure: the shover is prone.
- (mv-5) {live} Disarm: success puts PF2e's Effect: Disarm (Success) on the target for its weapon (−2 on that strike's attack shows), gone at the start of the target's turn; critical success drops a single held weapon; critical failure off-guard on the disarmer until the start of its next turn.
- (mv-6) {live} Feint: critical success, the target is off-guard to the feinter's melee Strike (the attack's modifiers show it) but not to another creature's; a success's off-guard goes after one melee attack; a critical failure makes the feinter off-guard to the target's melee attacks.
- (mv-7) {live} Fascinated on a goblin ends when Test Hero attacks it or another goblin; damage to it on its own turn doesn't end it; an ally's attack on the party doesn't end a party member's.
- (mv-8) {live} A card the Encounter Runner stamped gets nothing; the setting off does nothing.
- (mv-9) {unit} The results, the turn counting, fascinated's reach and the words.
- (mv-10) {live} A Runner monster's Escape step: its stamped check card ("escape") ends the grip; a stamped Grapple card with a hand-over gets nothing; `api.grip` from the Runner's page makes a grip that ends at the end of the grappler's next turn.

## Traps
- PF2e's action cards (Grapple, Trip, Shove, Disarm, Feint, Escape) are `skill-check` cards with `action:<slug>` options; Escape's target (the creature escaped from) is the card's context target but has no `target:signature` option (read live, PF2e 8.7.2).
- A damage-taken card names no source (`flags.pf2e.appliedDamage` has `uuid`, `isHealing`, `shield`, `persistent`, `updates`; `persistent` lists persistent damage it started, not whether it was persistent).

## Open items
- A hero point's reroll of the melee attack that used up a Feint's one-attack off-guard rolls without it (the effect went with the first roll); the GM puts it back by hand (Undo on the feint card, then roll).
