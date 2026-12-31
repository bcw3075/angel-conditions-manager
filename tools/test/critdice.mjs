/* Twice the dice on a spell attack's critical hit (0.14.23, sd-30 and sd-31) in the stand-in world, with a spell class whose rollDamage and
   getDamage go the way PF2e 8.7.2's do (read in its code 2026-12-31: a spell makes its variant first, which rolls itself). */
import assert from "node:assert/strict";
import { world } from "./world.mjs";

const w = world();
const L = await import("../../scripts/spelldamagelogic.mjs");
const C = await import("../../scripts/critdice.mjs");
let n = 0;
const ok = (a, b, why) => {
  assert.deepEqual(a, b, why);
  n++;
};

/* the formula: every shape PF2e's 86 attack spells with damage gave in the private copy, and the bonuses a sheet adds */
for (const [from, to] of [
  ["{1d8}", "{2d8[doubled]}"],
  ["{2d4[fire]}", "{(4d4[doubled])[fire]}"],
  ["{(2d4 + 4)[fire],1d4[fire,persistent]}", "{(4d4[doubled] + 2 * 4)[fire],(2d4[doubled])[fire,persistent]}"],
  ["{2d6,2[bleed,persistent]}", "{4d6[doubled],(2 * 2)[bleed,persistent]}"],
  ["{(1d6 + 1[splash])[acid]}", "{(2d6[doubled] + 1[splash])[acid]}"],
  ["{4d8[bludgeoning],(1d4[splash])[sonic]}", "{(8d8[doubled])[bludgeoning],(1d4[splash])[sonic]}"],
  ["{(2d8 + 1d6[precision] - 1)[cold,silver]}", "{(4d8[doubled] + (2d6[doubled])[precision] - 2 * 1)[cold,silver]}"],
  ["{2d6r1[fire]}", null],
  ["{2 * 2d6}", null],
  ["{max(1,2)}", null],
  ["{2d6[fire]", null],
  ["{1[splash]}", null],
  ["", null],
])
  ok(L.critFormula(from), to, from);

/* whose hit it is */
const A = (target, degree) => ({ target, degree });
ok(L.rolledAsCrit([A("a", 3)], ["a"]), true);
ok(L.rolledAsCrit([A("a", 2), A("a", 3)], ["a"]), false, "the newest attack counts");
ok(L.rolledAsCrit([A("a", 3)], []), true, "nobody targeted: the newest attack");
ok(L.rolledAsCrit([], []), false);
ok(L.rolledAsCrit([A("a", 3)], ["b"]), false, "nobody attacked b");
ok(L.rolledAsCrit([A("a", 3), A("b", 2)], ["a", "b"]), false, "one roll for a critical hit and a hit");
ok(L.rolledAsCrit([A("a", 3), A("b", 1)], ["a", "b"]), true, "the other was missed");
ok(L.rolledAsCrit([A("a", 1)], ["a"]), false);
ok(L.rolledAsCrit([A("a", 3)], ["a", "z"]), true, "a leftover target nobody attacked");
ok(L.rolledAsCrit([A("a", 3), A("b", null)], ["a", "b"]), false, "an attack with no result");

/* the roll itself */
class Roll {
  constructor(formula, data, options = {}) {
    Object.assign(this, { _formula: formula, options });
  }
}
let made = 0;
class Spell {
  constructor(over = {}) {
    Object.assign(this, { isAttack: true, uuid: "Item.s", system: { duration: { value: "" } }, actor: null }, over);
  }
  async rollDamage(event) {
    if (!this.variant) {
      made++;
      return new Spell({ ...this, variant: true }).rollDamage(event);
    }
    return this.getDamage({ target: null });
  }
  async getDamage(params) {
    if (params && this.busy) this.meanwhile = await this.getDamage(); /* a sheet asks while the dialog is open */
    return { template: { damage: { roll: new Roll(this.formula ?? "{2d4[fire]}", {}, { showBreakdown: true }) } }, context: { outcome: this.isAttack ? "success" : null } };
  }
}
CONFIG.PF2E = { Item: { documentClasses: { spell: Spell } } };
foundry.utils.isNewerVersion ??= (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0;
ok(C.wrapSpellDamage(), "plain,plain");
ok(C.wrapSpellDamage(), "", "once only");

const modules = game.modules;
let rule = "doubledice",
  runner = null;
const get = game.settings.get;
game.settings.get = (id, k) => (id === "pf2e" && k === "critRule" ? rule : get.call(game.settings, id, k));
game.modules = { get: id => (id === "lythara-encounter-builder" ? runner : (modules?.get?.(id) ?? null)) };
const token = uuid => ({ actor: { isOfType: () => true }, document: { uuid } });
const aim = (...u) => (game.user.targets = new Set(u.map(token)));
let cards = [];
Object.defineProperty(game, "messages", { value: { get contents() { return cards; } }, configurable: true });
const card = (context, more = {}) => ({ timestamp: Date.now(), flags: { pf2e: { origin: { uuid: "Item.s" }, ...(context ? { context } : { casting: {} }) } }, ...more });
const attack = (t, outcome, more) => card({ type: "attack-roll", outcome, target: t ? { token: t } : null }, more);
const roll = async (event, over) => {
  const d = await new Spell(over).rollDamage(event);
  return [d.template.damage.roll._formula, d.context.outcome];
};
const CRIT = ["{(4d4[doubled])[fire]}", "criticalSuccess"],
  HIT = ["{2d4[fire]}", "success"];

aim("t");
cards = [card(null), attack("t", "criticalSuccess")];
ok(await roll({}), CRIT);
ok(made, 1);
const r = (await new Spell().rollDamage({})).template.damage.roll.options;
ok([r.degreeOfSuccess, r.critRule, r.showBreakdown, r.rollerId], [3, "double-dice", true, game.userId]);
ok((await new Spell().getDamage()).context.outcome, "success", "an estimate, no roll: untouched");
rule = "doubledamage";
ok(await roll({}), HIT, "PF2e's own rule: untouched");
rule = "doubledice";
ok(await roll({}, { isAttack: false }), ["{2d4[fire]}", null], "a save spell");
cards = [card(null), attack("t", "criticalSuccess"), attack("t", "success")];
ok(await roll({}), HIT);
cards = [attack("t", "criticalSuccess"), card(null)];
ok(await roll({}), HIT, "cast again: the old critical is over");
cards = [card(null), attack("t", "criticalSuccess", { timestamp: Date.now() - 31 * 60 * 1000 })];
ok(await roll({}), HIT, "too long ago");
ok(await roll({}, { system: { duration: { value: "1 minute" } } }), CRIT, "a lasting spell");
const lost = attack("t", "criticalSuccess");
lost.flags["angel-conditions-manager"] = { flat: { blocked: ["t"] } };
cards = [card(null), lost];
ok(await roll({}), HIT, "lost to a flat check");
cards = [attack("t", "criticalSuccess"), card({ type: "spell-cast" })];
cards[1].flags.pf2e.casting = {};
ok(await roll({}), HIT, "cast again, on a card with a context of its own");
const lowered = attack("t", "criticalSuccess");
lowered.flags["lythara-encounter-builder"] = { degree: 2 };
cards = [card(null), lowered];
ok(await roll({}), HIT, "a reaction made it an ordinary hit");
cards = [card(null), attack("t", "criticalSuccess")];
ok(await roll({}, { system: { defense: { save: { statistic: "fortitude", basic: true } } } }), HIT, "Disintegrate: its save says how much");
ok(await roll({}, { formula: "{2d6r1[fire]}" }), ["{2d6r1[fire]}", "success"], "not read: an ordinary roll, its total doubled");
{
  const s = new Spell({ variant: true, busy: true });
  const d = await s.rollDamage({});
  ok([d.context.outcome, s.meanwhile.context.outcome], ["criticalSuccess", "success"], "only the roll itself");
}
/* the Encounter Runner's word, and an older one */
cards = [card(null), attack("t", "criticalSuccess")];
ok(await roll({ critical: false }), HIT, "a reaction made it an ordinary hit");
cards = [];
ok(await roll({ critical: true }), CRIT);
const played = { actor: { getActiveTokens: () => [{ flags: { "lythara-encounter-builder": { run: true } } }] } };
runner = { active: true, version: "0.87.1" };
ok(await roll({ critical: true }, played), HIT, "a Runner that would double it again");
ok(await roll({ critical: true }), CRIT, "a hero, whatever the Runner");
runner.version = "0.87.2";
ok(await roll({ critical: true }, played), CRIT);
console.log(`critdice: ${n} checks passed`);
