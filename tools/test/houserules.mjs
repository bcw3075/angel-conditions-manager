/* The house rules (0.14.22, hr-1 to hr-3) in the stand-in world. */
import assert from "node:assert/strict";
import { world } from "./world.mjs";

const ID = "angel-conditions-manager";
const w = world();
const { later } = await import("../../scripts/shared.mjs");
const H = await import("../../scripts/houserules.mjs");
const L = await import("../../scripts/houseruleslogic.mjs");
const { flatToTarget } = await import("../../scripts/flat.mjs");
const idle = async () => {
  for (let i = 0; i < 5; i++) await later(() => null);
};
let n = 0;
const ok = (a, b) => {
  assert.deepEqual(a, b);
  n++;
};
w.settings.set("houseRules", true);
H.houseRuleHooks();

/* logic */
ok(L.findAnswer({ targets: 0 }), "none");
ok(L.findAnswer({ targets: 2, ally: true }), "many");
ok(L.findAnswer({ targets: 1, self: true, ally: true }), "self");
ok(L.findAnswer({ targets: 1, ally: false }), "foe");
ok(L.findAnswer({ targets: 1, ally: true, distance: 10, reach: 5 }), "far");
ok(L.findAnswer({ targets: 1, ally: true, distance: 5, reach: 5 }), "found");
ok(L.findAnswer({ targets: 1, ally: true, distance: null }), "found");
ok(L.fightStarts({ round: 1, turn: 0 }, { round: 0 }), true);
ok(L.fightStarts({ round: 1 }, { round: 2 }), false);
ok(L.fightStarts({ turn: 1 }, { round: 1 }), false);

/* find an ally */
const hero = w.actor({ name: "Hero" }),
  ally = w.actor({ name: "Ally" }),
  other = w.actor({ name: "Other" });
hero.isAllyOf = a => a.type === "character";
hero.getReach = () => 5;
const scene = { grid: { size: 100, distance: 5 } };
[hero, ally, other].forEach(a => Object.assign(a.token, { parent: scene, x: 0, y: 0, width: 1, height: 1 }));
ally.token.x = 100;
other.token.y = 100;
for (const a of [ally, other]) await a.increaseCondition("hidden");
const use = async (targets, more = {}) => {
  const m = await ChatMessage.implementation.create({ flags: { [ID]: { targets, ...more } } });
  Object.assign(m, { actor: hero, token: hero.token, item: { type: "action", slug: "find-an-ally" } });
  w.call("createChatMessage", m, {}, "gm");
  await idle();
  return m;
};
const dc = a => flatToTarget(hero, hero.token, a.token).dc;
ok(dc(ally), 11);
ally.token.x = 300;
let m = await use([ally.token.uuid]);
ok([dc(ally), /out of reach/.test(m.flags[ID].houseLine)], [11, true]);
ally.token.parent = { grid: scene.grid };
ok(/out of reach/.test((await use([ally.token.uuid])).flags[ID].houseLine), true); /* on another scene */
ally.token.parent = scene;
ally.token.x = 100;
ok(/Target the ally/.test((await use([])).flags[ID].houseLine), true);
m = await use([ally.token.uuid], { handled: true });
ok([dc(ally), m.flags[ID].houseLine], [11, undefined]);
const fight = w.fight(hero, ally, other);
m = await use([ally.token.uuid]);
ok([dc(ally), dc(other), m.flags[ID].houseLine], [0, 11, "Found Ally: no flat check to affect them until the end of this turn."]);
ok(flatToTarget(other, other.token, ally.token).dc, 11); /* only for the one who felt for them */
await use([other.token.uuid]);
ok([dc(ally), dc(other), hero.itemTypes.effect.length], [0, 0, 2]); /* two allies found this turn both stay found */
await use([other.token.uuid]);
ok(hero.itemTypes.effect.length, 2); /* felt for again: renewed, not doubled */
w.settings.set("houseRules", false);
ok(dc(ally), 11);
w.call("pf2e.endTurn", { actor: ally }, null, "gm");
await idle();
ok(hero.itemTypes.effect.length, 2);
w.call("pf2e.endTurn", { actor: hero }, null, "gm");
await idle();
ok(hero.itemTypes.effect.length, 0);

/* investigate */
const start = async () => {
  fight.previous = { round: 0 };
  w.call("updateCombat", fight, { round: 1, turn: 0 }, {}, "gm");
  await idle();
};
for (const a of [hero, ally]) {
  const [i] = await a.createEmbeddedDocuments("Item", [{ type: "action", name: "Investigate", system: { slug: "investigate" } }]);
  if (a === hero) a.system.exploration = [i.id];
}
await start();
ok(hero.itemTypes.effect.length, 0); /* the setting is off */
w.settings.set("houseRules", true);
const cards = game.messages.contents.length;
await start();
ok([hero.itemTypes.effect.map(e => e.name), ally.itemTypes.effect.length], [["Investigating: free Recall Knowledge"], 0]);
ok(game.messages.contents.length, cards + 1);
await start();
ok(hero.itemTypes.effect.length, 1);
w.call("deleteCombatant", { actor: hero });
await idle();
ok(hero.itemTypes.effect.length, 0);
await start();
w.call("deleteCombat", fight);
await idle();
ok(hero.itemTypes.effect.length, 0);
await start();
w.call("pf2e.endTurn", { actor: hero }, null, "gm");
await idle();
ok(hero.itemTypes.effect.length, 0);
console.log(`houserules: ${n} checks passed`);
