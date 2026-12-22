---
feature: spell-damage
files: [scripts/spelldamage.mjs, scripts/spelldamagelogic.mjs]
functions: []
dependsOn: [module, spell-saves, mirror-image, dying]
since: 0.13.11
---
Spell damage and healing for every caster: when a spell the party or the GM cast rolls its damage or healing, it is applied to each of its targets by that target's own result, with a line on the damage card and the GM's Undo. One damage system for players' and monsters' spells.

## Decisions
- **Why: one system** (a game review of 2026-12-12, item 8: the players' spells went through PF2e Toolbelt's Target Helper, where someone has to press Apply on each row and double a critical by hand, while the monsters' went through the Encounter Runner; a player said "the fact that there's two different systems is kinda annoying", an Electric Arc's second target never got its damage, a Phase Bolt critical hit wasn't doubled, and a Fireball's targets had to be picked by hand). Rhea, 2026-12-14, asked which way: "Whatever makes them work more reliable". Angel's call from that: this module applies spell damage and healing for every caster, players included, and Toolbelt's buttons stand down for every target it applied.
- **Toolbelt stays, its settings untouched** (Angel's call): its rows are where players roll their own saves, and in a friend's world its settings are the GM's, not ours. So this module never switches Toolbelt's Target Helper off; for each target it applied it marks Toolbelt's own row applied (Toolbelt's `applied` mark for that token on the card), which is what Toolbelt's button does, so Toolbelt shows it done. That mark alone doesn't stop Toolbelt's Apply buttons (found live: a second click applied the damage again), so on each row this module answered (applied, nothing, or applied by hand) Toolbelt's damage and Shield Block buttons are hidden and a small "done by Conditions Manager" or "applied by hand" note shows instead; a row still waiting on its save keeps its buttons. Nothing is applied twice. A target someone already applied with Toolbelt's button is left as it is ("applied by hand").
- **Targets** (Angel's call, in this order): Toolbelt's targets on the damage card; the roller's targets as the card was made (kept as `targets`, preCreate); PF2e's own target on the card; the creatures inside the spell's placed area (PF2e's effect-area region of that spell by that caster, placed from a cast card within 3 minutes); the cast card's targets. An area's creatures are written onto the card as Toolbelt's targets, so every player gets a save row without picking anyone. A creature is in an area when any square of its space is (Player Core: areas); creatures only (no loot or hazards); the caster is in its own burst when it covers them, never in its cone or line, and not in its emanation (the rules let the creator choose; the default is out, and a player who wants in can target themselves).
- **Players' picks in an area** (Angel's call, found live in 0.13.11): when the caster picked targets inside the placed area (Toolbelt's own area dialog, "Enemies" or "Both"), only those are applied, since some areas let the caster choose; a creature in the area hidden from the players is added anyway, because no player could have picked it (its save is rolled for the GM).
- **Results** (the rules): a basic save by its degree (critical success none, success half, failure full, critical failure double), read from Toolbelt's row on the damage card, else on the nearest earlier card of that spell (the cast card), else PF2e's own save card; until it is rolled the target waits ("waiting on its save") and is applied the moment it is. A spell attack by the caster's attack roll at that target with that spell (the newest within 3 minutes): a critical hit doubles, a hit is full, a miss nothing (0.14.4: unless its text still gives damage then, below); a damage roll already rolled as a critical (from the attack card's critical button) is taken as it is for a critical hit and halved back for a plain hit, so a two-target attack spell gets each right. No attack roll found: left to the GM (a line says so). A spell with no save and no attack (Force Barrage, Soothe) is full.
- **Healing and undead** (the rules): a healing roll heals the living; a vitality healing roll (Heal) harms a creature that void heals (undead) with its basic save and does nothing to a construct; a pure void roll (Harm) heals a creature that void heals. Read from the roll's kinds and damage types and the creature's `negativeHealing` and mode of being.
- **A save that isn't basic** is the spell saves feature's (its degree damage from the text, cm-16) or the GM's: a line says "left to you".
- **How it is applied**: PF2e's own way, the same as its Apply buttons (`applyDamageFromMessage`: the roll altered by the multiplier, or its total negated for healing with no IWR; ally or enemy and the target's roll options; the creature's contextual clone; PF2e's damage-taken card and its revert). Mirror Image, dying and the damage abilities see it as any other application. Not mirrored: PF2e's ephemeral damage-received effects from the caster (PF2e doesn't export that step).
- **A hero point's reroll of a save** after the damage was applied: the first application is taken back (PF2e's revert) and the new result applied.
- **Whose cards**: the Encounter Runner's cards and the monsters it plays stay the Runner's (cm-1); the spell saves feature's own degree-damage card is already applied. Only the active GM's page acts, in the module's queue.
- **What players see**: the card's line names who got what ("Goblin: success, half damage, applied; Orc: waiting on its save"), without a creature hidden from them or whose name they can't see; the GM's line has the rest and the Undo.
- **A setting**: "Apply spell damage and healing for every caster" (`spellDamage`, on by default). Off, Toolbelt's buttons work as before.
- **A sustained spell's damage counts each time it is rolled** (0.14.3): each new damage card goes with the save, or the attack, made since the last one, so the next round's damage is applied; the same save never counts twice, and a second roll by mistake still does nothing (the GM's line says so).
- **A hero point's reroll changes damage already dealt** (0.14.3), on PF2e's own save card too, where the first card is deleted and a new one comes.
- **Who an area caught is settled once it is applied** (0.14.3): a creature that walks in later isn't hit by an old roll.
- **A miss that still deals damage** (0.14.4): when a spell attack's text gives damage on that miss (Live Wire, Horizon Thunder Sphere, Warshard Shot, Pierce the Sky), the target is left to the GM with a line, and Toolbelt's buttons stay on its row.
- **Whose save counts** (0.14.4): only a save the spell's damage is for. A later save of another kind in its text (Phantasmal Calamity's Reflex save after its Will save) changes nothing; a save the creature may choose (Shadow Raid) counts.
- **A troop takes an area's damage once** (0.14.4): of its tokens caught in it, the first whose save is known takes the damage for all (they share hit points; before, a fireball counted once for each token); the others' rows stand down, and the card names it once.
- **A text's own "basic Reflex save" is the damage's** (0.14.4), whatever kind the spell's data names (Searing Rain).

## How it works
`spellDamageHooks` (active GM): `createChatMessage` of a spell's damage-roll card (`spellDamageKind`) queues `handleSpellDamage`; a PF2e save card, a Toolbelt row written on a damage or cast card (`updateChatMessage`), or a spell's area placed (`createRegion`) wakes that spell's waiting damage cards. `handleSpellDamage` finds the targets (`targetsOf`: Toolbelt, the roller's, PF2e's, the area by `areaOf` and `tokensIn` with `squareCentres` and `region.testPoint`, the cast card's), works out each target's plan (`planTarget` from `meets`, `saveOf`, `attackOf`), applies (`applyTo`) and writes the rows under the card's `spellDamage` (with Toolbelt's `applied` marks and, for an area, Toolbelt's `targets`) in one update. `renderSpellDamage` draws the line and the GM's Undo (`undoSpellDamage` through `undoOnce`: PF2e's revert of each damage-taken card, Toolbelt's marks taken off). API (test): `handleSpellDamage(cardId)`, `undoSpellDamage(cardId)`.

## Checks
- (sd-1) {unit} The pure logic: degrees, basic and attack multipliers, healing and undead, the plan, the card's words, squares, the caster in its own area.
- (sd-2) {live} {player} Electric Arc cast by Test Player's character at two enemies, both saves rolled from Toolbelt's rows: each takes its own degree's damage without any Apply click; Toolbelt's rows show applied; the line names both; the GM's Undo puts both back.
- (sd-3) {live} {player} Phase Bolt (a spell attack) by Test Player's character: a critical hit with the damage rolled from the cast card is doubled; a hit is full; a miss applies nothing.
- (sd-4) {live} {player} Fireball cast by Test Player's character with no targets, its area placed over two enemies and an ally: all three get Toolbelt save rows with nobody picking; each is applied as its save comes in; Test Player sees the line.
- (sd-5) {live} Heal (two actions, targeted) on a living ally heals it; on an undead it waits for its Fortitude save and harms it by degree.
- (sd-6) {live} A Runner monster's spell damage: nothing from this feature (no line, nothing doubled); a GM's own cast from the Angel page is applied.
- (sd-7) {live} A target applied by hand with Toolbelt's button before this module: left as it is ("applied by hand"), not applied twice.
- (sd-8) {live} 0.14.3: a sustained spell with a basic save (Floating Flame): the first round's damage, then a new save and a new damage roll the next round: both applied; a damage roll with no new save does nothing.
- (sd-9) {unit} 0.14.3: sustained rounds, rerolls, mistaken second rolls, a spell that attacks again: the whole-feature checks in a stand-in world (`tools/test/features.mjs`, run by the unit tests).
- (sd-10) {unit} 0.14.4: a miss that still deals damage, and a second save of another kind (`tools/test/sweep-a.mjs`).
- (sd-11) {live} 0.14.4: Live Wire misses: no damage by itself, the GM's line says why, and Toolbelt's damage buttons on that row still work.
- (sd-12) {live} 0.14.4: Phantasmal Calamity: Will critically failed, then the Reflex save rolled, then the damage: double damage.
- (sd-13) {live} 0.14.4: a fireball over all four tokens of a troop, their saves rolled: its hit points go down once; Undo gives them back. Down to 0: one card, its combatant defeated.

## Traps
- Toolbelt rolls a save from its row with no chat card: the row's `success` changes on the card (`updateChatMessage`).
- In Foundry 14 a PF2e spell area is a Region (PF2e's flags on it: `origin`, `messageId` naming the cast card, `areaShape`), not a MeasuredTemplate.

- Toolbelt fills its rows in late on a page load: the stand-down watches the card for 10 seconds (`standDown`).
- Toolbelt's own area dialog deletes the area on Cancel, and after Target unless Remove Template is unticked: then the targets it wrote are used.

## Open items
- Horizon Thunder Sphere halves on a miss only when cast with three actions; the card doesn't say how many, so every plain miss is the GM's (0.14.4).
- Line of effect inside an area (a wall between the burst's centre and a creature) is not checked.
- NPC saves on a Toolbelt row are still rolled by the GM's click (Toolbelt's roll-saves button); this feature waits for them.
- A damage card with more than one roll (splash) applies its first roll only.
- A sustained spell's second save in the same Toolbelt row can't be told from a reroll of the first; two attacks rolled before their two damages at one target: the second damage is the GM's.
