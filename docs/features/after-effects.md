---
feature: after-effects
files: [scripts/after.mjs, scripts/afterlogic.mjs]
functions: []
dependsOn: [effects]
since: 0.3.0
---
What an action leaves behind, put on by itself: Treat Wounds and Battle Medicine immunity, Shield Immunity after a Shield Block, Guidance's immunity, Demoralize's frightened and immunity, Treat Poison's and Treat Disease's bonus.

## Decisions
- **Automatic, with an Undo** (cm-4, Rhea 2026-11-28, "Automatic, with an Undo"), as for buffs: the after-effect goes on the moment the card posts, the card says what went on, and the GM has an Undo. The world setting `afterEffects` (on by default) switches it off.
- **No feel round** (Rhea, 2026-11-28, 6:01 PM: "it's just, does it work"): R3 is self-tested and installed in PF2 Test with no round of hers.
- **Which after-effects** (Angel's call from the design's "immunities first" and Rhea's wish "the hour of immunity after Treat Wounds"; rules read from PF2e 8.7.0's remaster texts in the compendium):
  - Treat Wounds: every patient is immune to Treat Wounds for 1 hour, whatever the result; 10 minutes when the healer has Continual Recovery. Immunity to every healer's Treat Wounds, as the remaster text says ("immune to Treat Wounds actions").
  - Battle Medicine: the patient is immune to that healer's Battle Medicine for 1 day, whatever the result; 1 hour when the patient has Robust Health or Godless Healing, or on a success by a healer with Forensic Medicine Methodology.
  - Shield: after a Shield Block made with the Shield spell, the spell ends and its caster gets Shield Immunity for 10 minutes ("After you use Shield Block, the spell ends and you can't cast it again for 10 minutes").
  - Guidance: every target that gets its spell effect is also immune for 1 hour ("Either way, the target is then temporarily immune for 1 hour").
  - A cast of Shield or Guidance on a creature that still has that spell's immunity puts nothing on (row `cooldown`, on both lines: "Not on X: still immune to Shield from an earlier one.").
  - Demoralize: the target is immune to that demoralizer's Demoralize for 10 minutes, whatever the result (unless an ability says otherwise, 0.14.4 below; an effect the module makes: PF2e has none), and frightened 1 on a success, 2 on a critical success, never lowered; a target immune to frightened, fear effects, emotion or mental effects isn't frightened (the GM's line says so). A target already immune to that demoralizer gets nothing: "this Demoralize has no effect".
  - Treat Poison and Treat Disease: PF2e's "Effect: Treat Poison" / "Effect: Treat Disease" on the patient with the result's bonus (+4 critical success, +2 success, −2 critical failure; nothing on a failure); a new one replaces an older one.
  - Not in R3: Administer First Aid (no after-effect), Aid (PF2e's own), the Rage temporary HP immunity (PF2e's own), outcome conditions of other actions.
- **More targeted than one check treats** (0.14.14; a target left over from the last action got the immunity and lost its wounded): one patient, or with Ward Medic 2, 4 or 8 by rank for Treat Wounds (Battle Medicine always one; Treat Poison and Treat Disease one). Enemies and the dead are left out first; if still too many remain nobody gets anything until the GM picks on the card, a button for each. The Undo asks again. A single target is taken as targeted, an enemy too; a neutral creature counts as a possible patient.
- **Never a second copy** (cm-1's second guard): an effect counts as already there when it is from the same compendium source (for Battle Medicine and Demoralize: from the same giver, by origin or by the name PF2e Workbench's macros give it) and was made by this card, or by another module or a person in the last 10 seconds ("already": nothing added). An older one means the patient was already immune: nothing new is put on, and the card says so; for Treat Wounds and Battle Medicine "the GM decides whether this one counts".
- **PF2e Workbench's names** (Angel's call, read in Workbench 7.7.5's Treat Wounds and Battle Medicine macro): the immunities are named as Workbench names them ("Treat Wounds", "Battle Medicine by <healer>", "Demoralize Immunity from <name>"), so Workbench's own macro sees a patient the module made immune, and the module sees Workbench's. On Workbench's result card its "Apply ... Immunity" link is hidden while the module's immunity stands (pressing it would add a second copy); after the GM's Undo it shows again.
- **Battle Medicine through PF2e's own sheet** (seen live 2026-11-28): PF2e 8.7.0 has no Battle Medicine action; the feat's card links Treat Wounds' check, and that check looks like a Treat Wounds. It counts as Battle Medicine when the healer has the feat and their last card before it, within 2 minutes, is the feat's card, or when the healer is in a started encounter (Treat Wounds takes 10 minutes).
- **After the flat checks** (0.2.0): an action a flat check lost (grabbed, deafened) leaves nothing behind; the GM's Void on that check puts its after-effect on then (found in test build 2).
- **Whose card** (cm-1): a card stamped `handled`, or one by the Runner's account (except a damage-taken card), is the Runner's and is left alone.

- **A hero point's reroll replaces the first result** (found in the 0.6.1 mixed-fight test: Kyra's Demoralize rerolled from a critical failure to a critical success left the target unfrightened). PF2e deletes the first card, so the roller keeps what its latest after-effect did (actor flag `lastAfter`: kind, card, rows, patients); a reroll of the same kind within 5 minutes takes that off (immunity, frightened, the bonus) and its own result counts, on the same patients. Treat Wounds' immunity, which comes whatever the result, goes back on as it was.
- **Wounded ends on Treat Wounds** (0.8.0, the rules: wounded ends when someone restores HP to you with Treat Wounds): a success or critical success of Treat Wounds (PF2e's action or Workbench's macro), not Battle Medicine, on a patient below full HP and not already immune, takes wounded off; a row on the card says so and the Undo (or a hero point's reroll) puts it back (`dying.md`'s `treatWoundsEnds`).
- **Someone else's Battle Medicine rolled on the wrong sheet** (0.13.10, found in play 2026-12-12: the GM pressed the check on the Encounter Runner's Battle Medicine card with the patient's token selected; the patient "rolled" it and got Treat Wounds' 1-hour immunity instead of the healer's 1-day Battle Medicine one). A Treat Wounds check whose roller isn't doing their own Battle Medicine (no feat card of their own just before it) and either lacks the feat or is the patient counts as the Battle Medicine of the creature whose Battle Medicine card (feat, or an NPC's action) came in the last 2 minutes, named a patient of this check and has no Treat Wounds check after it. The immunity is that healer's; a line says the check was rolled on the other sheet, so the GM may reroll it with the healer's Medicine.
- **Windows by the server's clock** (0.13.6, code review CM-13): "an effect made in the last 10 seconds" and Battle Medicine's two minutes compare server-stamped times with the server's time (`clock.mjs`).

- **The healer's own later check** (0.13.11, code review CM-22): a Medicine check isn't handed to another creature's Battle Medicine when that creature rolled its own Medicine check after its card, even one naming nobody.

- **An NPC's Battle Medicine** (0.13.11, code review CM-23): an NPC keeps Battle Medicine as an action item, so the feat test reads action items too and its card may be an action's. **A hidden healer** (CM-24): players read "the healer" when the healer's token is hidden or its name is; the immunity effect's name stays "Battle Medicine by <healer>" (PF2e Workbench matches by it), so a player who opens the patient's effects can see it.
- **Demoralize beside a timed frightened** (0.14.3): a frightened that ends by itself (a spell's 1 round) is no reason to skip Demoralize's own, which goes on beside it; the Undo takes off only that one.
- **How long a target is immune to Demoralize** (0.14.4) follows both creatures' own abilities, read from their texts (`demoralizeImmunity`): 1 round on a success (Unrelenting Terror), 1 minute (Insistent Heckling), none unless it critically fails (Reincarnated Ridiculer; Blood-Fueled Titter with a bleeding creature within 30 feet), 1 day against a non-elf (Elven Aloofness); otherwise 10 minutes. An ability used only now and then (Fear of God, Ominous Mien, Oppressive Might) changes nothing by itself: a GM-only line says the immunity may not count.
- **Two creatures with one name are two creatures** (0.14.11): a second Bandit may Demoralize the hero the first one did. The name only speaks for an effect that doesn't say whose it is.
- **Demoralize is auditory, so a deafened creature isn't frightened by it** (0.14.14), unless the one who does it has Intimidating Glare, which needs no words.
- **A Demoralize or Battle Medicine immunity that has run out blocks nothing** (0.14.14), where a world keeps such effects on the sheet.
- **A glare is visual** (0.14.14): with Intimidating Glare a creature immune to visual effects (a blinded one) isn't frightened, in place of the auditory test.
- **A demoralizer whose name the players don't see isn't named** (0.14.25): the effect is then called only "Demoralize Immunity" and the players' line says "the demoralizer"; the GM's line names it, and the effect still knows whose it is. Seen with PF2e's rule that tokens decide which names show, or a hidden token.

## How it works
- Cards (`afterKind`, pure): `medicine` is PF2e's own Treat Wounds check (a check with `action:treat-wounds` and the action's healing trait; the healing roll that follows copies that context but points back at the check, and Workbench's own check is a bare Medicine roll with no traits); `workbench` is Workbench's result card (`flags.treat_wounds_battle_medicine` `{ id: the patient's token id, healerId, dos }`, Battle Medicine when its flavor says so); `treat-poison`, `treat-disease`, `demoralize` by their roll options; `damage` a damage-taken card.
- Patients: a Treat Wounds, Treat Poison or Treat Disease check names no patient, so `preCreateChatMessage` on the rolling page keeps the roller's targets on it (module flag `targets`); Demoralize's target is in the check's context.
- Shield Block: a damage-taken card whose speaker has Spell Effect: Shield as its raised shield and whose words match PF2e's `Actor.ApplyDamage.DamagedForNShield` or `ShieldAbsorbsAll` lines (`shieldBlocked`, built from the language file).
- `handleAfter` (active GM, queued after the flat checks and buffs) puts the effects on (`putAfter`: the compendium effect, or the module's own Demoralize immunity, with the name, duration, giver as origin and a ChoiceSet's answer) and writes the module's flag `after` `{ kind, rows, undone, at }` on the card; `renderAfter` draws `afterWords(...)` and the GM's Undo; `undoAfter` takes off what it made, gives back the Shield spell, the bonus it replaced and the frightened it raised (only when the value is still the one it set).
- Guidance's immunity and the cooldown rows are in `buffs.mjs` (`SPELL_COOLDOWN`): the row keeps the immunity's id (`imm`) so the cast's Undo takes it off too.

## Checks
- (ae-bm2) {live} A Battle Medicine card by one creature naming a patient, then the Treat Wounds check rolled from that card with the patient's token selected: the patient gets Battle Medicine by the card's creature for 1 day (not Treat Wounds' hour), and the line says the check was rolled on the patient's sheet. With nothing targeted and only the patient selected, the selected token counts as the patient.
- (ae-1) {live} {player} Treat Wounds by PF2e's action (as Test Player, a patient targeted): the patient gets Treat Wounds immunity for 1 hour; with the healer's Continual Recovery 10 minutes; Test Player sees the line, no Undo; the GM's Undo takes it off.
- (ae-2) {live} Treat Wounds on a patient already immune: nothing new; the card says already immune. With no patient targeted: the card says so.
- (ae-3) {live} Battle Medicine from the feat's card (its Treat Wounds link) and in an encounter: Battle Medicine immunity from that healer for 1 day, not Treat Wounds immunity; a second healer's Battle Medicine on the same patient still works.
- (ae-4) {live} PF2e Workbench's Treat Wounds and Battle Medicine macro: its result card puts the immunity on once, under Workbench's name, and hides Workbench's Apply Immunity link (back after Undo); Workbench's own check card adds nothing.
- (ae-5) {live} Shield Block with the Shield spell (a damage card applied with Shield Block): the spell's effect ends, Shield Immunity goes on for 10 minutes; casting Shield again then puts nothing on ("still immune"); Undo gives the spell back.
- (ae-6) {live} {player} Guidance cast at an ally: Spell Effect: Guidance and Guidance Immunity (1 hour) on the ally; cast again: nothing ("still immune"); the cast's Undo takes both off.
- (ae-7) {live} {player} Demoralize at a foe: success frightened 1, critical success 2, failure none; immune to that demoralizer for 10 minutes; a second Demoralize by the same character does nothing; another character's works; a mindless or fear-immune target isn't frightened.
- (ae-8) {live} Treat Poison and Treat Disease: the result's bonus effect on the patient; a failure puts nothing on; rolled with no DC, nothing, and the GM's line says so.
- (ae-9) {live} With the setting off, nothing; a Runner card (stamped `handled`) is left alone; a grabbed healer whose flat check fails leaves no immunity, and the GM's Void on that check puts it on.
- (ae-10) {unit} The pure logic: which cards, Shield Block's words, durations, results, the card's words.
- (ae-11) {live} {player} A hero point's reroll (Test Player's real right-click) of a Demoralize that failed, to a success: the target is frightened by the new result, immune once; of one that succeeded, to a failure: the frightened it raised goes.
- (ae-12) {unit} 0.14.3: Demoralize's frightened through `gainPlain`: covered by sources' whole-feature checks (`tools/test/features.mjs`).
- (ae-13) {live} 0.14.4: Test Hero with Reincarnated Ridiculer Demoralizes the same goblin twice: both count, no immunity on it; with Unrelenting Terror the immunity ends after a round.
- (ae-14) {unit} 0.14.4: every ability above, on PF2e's own texts (`tools/test/sweep-b.mjs`).
- (ae-15) {unit} 0.14.11: two creatures with one name, the Undo with the token off the scene, hidden names (`tools/test/sweep-f.mjs`).
- (ae-16) {unit} 0.14.14: a deafened hero Demoralized with words and with a glare; an immunity that has run out (`tools/test/sweep-f.mjs`).
- (ae-17) {live} {player} 0.14.14: Test Player's Treat Wounds with two allies targeted: nothing for the players, the GM picks one, the other keeps wounded and gets no immunity; the Undo asks again; Battle Medicine the same in a fight; with a goblin left targeted the ally is the patient.
- (ae-18) {unit} 0.14.14: the same, Ward Medic, a neutral creature, a hero point's reroll (`tools/test/sweep-f.mjs`).
- (ae-19) {unit} 0.14.25: a demoralizer with a hidden name, and its second try (`tools/test/sweep-f.mjs`).

## Traps
- PF2e's `treatWoundsMacroFlag` on its Treat Wounds check is written by an update after the card renders on the rolling page, so it isn't there when the GM's page sees the card made (test build 1: nothing happened).
- PF2e 8.7.0's Treat Wounds check records no target (the check's context target is null): the patient comes only from the roller's targets kept on the card, or from Toolbelt's targets on the healing roll that follows.
- A Shield Block that takes all the damage makes a damage-taken card with `appliedDamage: null`: read the speaker, not the applied damage's uuid.
- `increaseCondition` adds its value to a frightened already there (1 + 2 = 3): raise by the difference with `max`, and set it back on Undo with `ConditionManager.updateConditionValue`.
- A cast or check made from the Runner's account (the Bridge's page) is the Runner's and gets nothing: self-test from the gm or player sessions.

## Open items
- A Battle Medicine rolled from the feat card's link outside an encounter more than 2 minutes after the feat's card counts as Treat Wounds.
- Medic Dedication's once-a-day Battle Medicine on an immune patient: the card says the patient was already immune; the GM decides.
