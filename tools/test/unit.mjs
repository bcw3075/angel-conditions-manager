/* Unit tests for the pure logic: node tools/test/unit.mjs */
import assert from "node:assert/strict";
import { isCastCard, spellEffectLinks, effectWords, buffShape, noTargetFallback, areaIncludesCaster, feetBetween, spaceOf, cardWords, onlyForOthers, undeadDiffers } from "../../scripts/logic.mjs";
import { readFileSync, readdirSync } from "node:fs";

let n = 0; const t = (name, f) => { f(); n++; };

const shieldText = '<p>... @UUID[Compendium.pf2e.spell-effects.Item.Jemq5UknGdMO7b73]{Spell Effect: Shield} ... @UUID[Compendium.pf2e.spell-effects.Item.QF6RDlCoTvkVHRo4]{Effect: Shield Immunity} @UUID[Compendium.pf2e.spell-effects.Item.Jemq5UknGdMO7b73]{Spell Effect: Shield}</p>';
t("links: only Spell Effect labels, once each", () => {
  assert.deepEqual(spellEffectLinks(shieldText), [{ uuid: "Compendium.pf2e.spell-effects.Item.Jemq5UknGdMO7b73", name: "Spell Effect: Shield" }]);
  assert.deepEqual(spellEffectLinks(""), []);
  assert.equal(spellEffectLinks('@UUID[Compendium.pf2e.conditionitems.Item.x]{Frightened}').length, 0);
});
t("a cast card, not a spell shown in chat", () => {
  const card = ro => ({ flags: { pf2e: { origin: { type: "spell", rollOptions: ro }, casting: { id: "e" } } } });
  assert.equal(isCastCard(card(["origin:item:shield", "origin:action:slug:cast-a-spell"])), true);
  assert.equal(isCastCard(card(["origin:item:shield"])), false);
  assert.equal(isCastCard({ flags: { pf2e: { origin: { type: "consumable", rollOptions: ["origin:action:slug:cast-a-spell"] }, casting: {} } } }), false);
  assert.equal(isCastCard({ flags: {} }), false); assert.equal(isCastCard(null), false);
});
t("effect words", () => { assert.equal(effectWords("Spell Effect: Courageous Anthem"), "Courageous Anthem"); assert.equal(effectWords(""), "the effect"); });

const one = [{ uuid: "U", name: "Spell Effect: X" }];
t("shape: not a buff", () => {
  assert.equal(buffShape({ damage: 1, links: one }), null);
  assert.equal(buffShape({ damage: 0, save: "will", links: one }), null);
  assert.equal(buffShape({ damage: 0, attack: true, links: one }), null);
  assert.equal(buffShape({ damage: 0, links: [] }), null);
  assert.equal(buffShape({ damage: 0, links: [...one, { uuid: "V", name: "Spell Effect: Y" }] }), null);
});
t("shape: modes", () => {
  assert.deepEqual(buffShape({ damage: 0, links: one, targetText: "", area: null }), { effect: one[0], mode: "self" });
  assert.deepEqual(buffShape({ damage: 0, links: one, targetText: "1 creature", area: null }), { effect: one[0], mode: "target" });
  assert.deepEqual(buffShape({ damage: 0, links: one, targetText: "", area: { type: "emanation", value: 60 } }), { effect: one[0], mode: "area", radius: 60 });
  assert.deepEqual(buffShape({ damage: 0, links: one, targetText: "you and allies in the area", area: { type: "emanation", value: 15 } }), { effect: one[0], mode: "area", radius: 15 });
  assert.deepEqual(buffShape({ damage: 0, links: one, targetText: "", area: { type: "burst", value: 10 } }), { effect: one[0], mode: "target" });
});
t("no target picked", () => {
  assert.equal(noTargetFallback("1 creature"), "caster");
  assert.equal(noTargetFallback("1 willing creature"), "caster");
  assert.equal(noTargetFallback("1 ally"), "gm");
  assert.equal(noTargetFallback("you or 1 ally"), "caster");
  assert.equal(noTargetFallback("another creature"), "gm");
  assert.equal(noTargetFallback("1 creature other than you"), "gm");
  assert.equal(noTargetFallback("1 willing creature other than you"), "gm");
});
t("a target line of 'you' alone is the caster", () => { assert.equal(buffShape({ damage: 0, links: one, targetText: "you" }).mode, "self"); assert.equal(buffShape({ damage: 0, links: one, targetText: "You" }).mode, "self"); });
t("does an emanation include its caster", () => {
  assert.equal(areaIncludesCaster(""), true); assert.equal(areaIncludesCaster("you and allies in the area"), true);
  assert.equal(areaIncludesCaster("allies in the area"), false); assert.equal(areaIncludesCaster("allies in the area other than you"), false);
});
t("feet between spaces (5-10 diagonals)", () => {
  const at = (col, row, w = 1, h = 1) => ({ col, row, w, h });
  assert.equal(feetBetween(at(0, 0), at(1, 0)), 5);
  assert.equal(feetBetween(at(0, 0), at(1, 1)), 5);
  assert.equal(feetBetween(at(0, 0), at(2, 2)), 15);
  assert.equal(feetBetween(at(0, 0), at(3, 0)), 15);
  assert.equal(feetBetween(at(0, 0), at(4, 0)), 20);
  assert.equal(feetBetween(at(0, 0, 2, 2), at(3, 0)), 10);
  assert.equal(feetBetween(at(5, 5, 2, 2), at(3, 3)), 15);
  assert.equal(feetBetween(at(0, 0), at(0, 0)), 0);
  assert.equal(feetBetween(at(0, 0), at(12, 0)), 60);
  assert.equal(feetBetween(at(0, 0), at(13, 0)), 65);
});
t("space of a token", () => { assert.deepEqual(spaceOf({ x: 300, y: 200, width: 2, height: 2 }, 100), { col: 3, row: 2, w: 2, h: 2 }); assert.deepEqual(spaceOf({ x: 50, y: 0, width: 0.5, height: 0.5 }, 100), { col: 1, row: 0, w: 1, h: 1 }); });
t("card words", () => {
  assert.deepEqual(cardWords("Spell Effect: Shield", [{ name: "Wiz", state: "on" }]), ["Shield is on Wiz."]);
  assert.deepEqual(cardWords("Spell Effect: Courageous Anthem", [{ name: "A", state: "on" }, { name: "B", state: "renewed" }, { name: "C", state: "on" }, { name: "Skel", state: "immune", immune: "mental" }]),
    ["Courageous Anthem is on A, B and C.", "Skel is immune (mental)."]);
  assert.deepEqual(cardWords("Spell Effect: Bless", [{ name: "Cleric", state: "on" }], { aura: true }), ["Bless is on Cleric (its aura gives it to allies inside it)."]);
  assert.deepEqual(cardWords("Spell Effect: Haste", [{ name: "Gob", state: "foe" }]), ["Gob isn't an ally: left to the GM."]);
  assert.deepEqual(cardWords("Spell Effect: Haste", [{ name: "x", state: "gm" }]), ["No target was picked: drag it from the card onto who gets it."]);
  assert.deepEqual(cardWords("Spell Effect: Haste", [{ name: "A", state: "on" }], { undone: true }), ["Haste: undone by the GM."]);
  assert.deepEqual(cardWords("Spell Effect: Haste", []), ["Haste: nobody in reach to put it on."]);
  assert.deepEqual(cardWords("Spell Effect: Heroism", [{ name: "A", state: "already" }]), ["A already had it from this cast."]);
  const mix = [{ name: "A", state: "on" }, { name: "Hid", state: "on", hidden: true }, { name: "Skel", state: "immune", immune: "mental" }, { name: "Gob", state: "foe", hidden: true }];
  assert.deepEqual(cardWords("Spell Effect: X", mix, { gm: false }), ["X is on A."]);
  assert.deepEqual(cardWords("Spell Effect: X", mix), ["X is on A and Hid.", "Skel is immune (mental).", "Gob isn't an ally: left to the GM."]);
  assert.deepEqual(cardWords("Spell Effect: X", [{ name: "Skel", state: "immune" }], { gm: false }), []);
  assert.deepEqual(cardWords("Spell Effect: X", [{ name: "B", state: "error" }]), ["Something went wrong putting it on B (see the console): drag it from the card."]);
});
t("only-for-others and undead-differs spells (Lay on Hands, live 2026-11-28)", () => {
  assert.equal(onlyForOthers("<p>The target regains 6 Hit Points. If the target is someone other than yourself, it also gains a +2 status bonus to AC</p>"), true);
  assert.equal(onlyForOthers("<p>You and allies in the area gain a +1 status bonus</p>"), false);
  assert.equal(onlyForOthers("<p>a creature other than <strong>you</strong></p>"), true);
  assert.equal(undeadDiffers("1 willing living creature or 1 undead creature"), true);
  assert.equal(undeadDiffers("1 creature"), false);
  assert.deepEqual(cardWords("Spell Effect: Lay on Hands", [{ name: "Champ", state: "notself", hidden: true }]), ["Not on Champ: the spell gives it only to others."]);
  assert.deepEqual(cardWords("Spell Effect: Lay on Hands", [{ name: "Skel", state: "undead", hidden: true }]), ["Skel is undead: the spell works differently on undead, left to the GM."]);
  assert.deepEqual(cardWords("Spell Effect: Lay on Hands", [{ name: "Skel", state: "undead", hidden: true }], { gm: false }), []);
});
t("hook handlers have block bodies (a handler returning false stops every later one)", () => {
  for (const f of readdirSync(new URL("../../scripts/", import.meta.url))) {
    const src = readFileSync(new URL(`../../scripts/${f}`, import.meta.url), "utf8");
    for (const m of src.matchAll(/Hooks\.(?:on|once)\(\s*"[^"]+",\s*(?:async\s*)?\([^)]*\)\s*=>\s*(.)/g)) assert.equal(m[1], "{", `${f}: ${m[0]}`);
  }
});
console.log(`unit: ${n} groups passed`);
