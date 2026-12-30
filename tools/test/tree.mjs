/* Protector Tree (0.14.20, pt-1 to pt-9) in the stand-in world: each expected number is worked out from the spell's text (Archives of
   Nethys, Spells ID 2015), not from the code. `node tools/test/tree.mjs <repo>` runs them against another copy of the module. */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { world } from "./world.mjs";

const ID = "angel-conditions-manager";

export async function treeTests(root = new URL("../../", import.meta.url).href) {
  const from = f => import(new URL(`scripts/${f}`, root).href);
  const w = world();
  const { later, askUndo } = await from("shared.mjs");
  const T = await from("protecttree.mjs"),
    L = await from("protecttreelogic.mjs"),
    { TREE_SOURCE } = L;
  const { wrapApplyDamage } = await from("triggers.mjs");
  const { mirrorWrap } = await from("mirror.mjs");

  /* PF2e's damage roll as this reads it: a pool of typed parts */
  const Base = CONFIG.Dice.rolls[0];
  class Part {
    constructor(total, type, o = {}) {
      Object.assign(this, { total, type, persistent: false, options: {} }, o);
    }
    componentTotal(k) {
      return k === "splash" ? (this.splash ?? 0) : 0;
    }
  }
  class Pool {
    static fromRolls(rolls) {
      return Object.assign(new Pool(), { rolls });
    }
  }
  class DamageRoll extends Base {
    static fromTerms([pool], options = {}) {
      const r = new DamageRoll("x", null);
      Object.assign(r, { terms: [pool], instances: pool.rolls, options });
      Object.defineProperty(r, "total", { get: () => Math.max(pool.rolls.every(p => p.persistent) ? 0 : 1, pool.rolls.reduce((n, p) => n + (p.persistent ? 0 : p.total), 0)), configurable: true } /* never less than 1, as PF2e's */);
      return r;
    }
    alter(by, add = 0) {
      const [first, ...rest] = this.instances;
      return DamageRoll.fromTerms([Pool.fromRolls([Object.assign(new Part(), first, { total: first.total * by + add }), ...rest])]);
    }
    async evaluate() {
      return DamageRoll.fromTerms([Pool.fromRolls([new Part(Number(/\d+/.exec(this.formula)[0]), "untyped")])]);
    }
  }
  CONFIG.Dice.rolls = [DamageRoll];
  const dice = (...parts) => DamageRoll.fromTerms([Pool.fromRolls(parts.map(p => (p instanceof Part ? p : new Part(p, "slashing"))))], { degreeOfSuccess: 2 });

  CONFIG.Actor = { documentClass: w.Actor };
  /* PF2e's own part, as far as the order matters: resistance first, then a Shield Block's 5; every call is noted */
  const own = w.Actor.prototype.applyDamage,
    calls = [];
  w.Actor.prototype.applyDamage = async function (p) {
    const n = p.damage.total;
    calls.push({ who: this.name, n, parts: p.damage.instances?.map(i => [i.type, i.total]), block: !!p.shieldBlockRequest, options: p.damage.options });
    const net = p.skipIWR ? n : Math.max(0, n - (this.resists ?? 0) - (p.shieldBlockRequest ? 5 : 0));
    return own.call(this, { ...p, damage: net });
  };
  wrapApplyDamage(function (wrapped, ...args) {
    return mirrorWrap.call(this, (...a) => T.treeWrap.call(this, wrapped, ...a), ...args);
  });
  Hooks.on("preCreateChatMessage", (m, d) => T.stampTree(m, d));
  /* Foundry asks preCreateChatMessage first, and PF2e writes no appliedDamage when nothing changed */
  const make = ChatMessage.implementation.create;
  ChatMessage.implementation.getSpeakerActor = sp => game.actors.get(sp?.actor);
  ChatMessage.implementation.create = async d => {
    const data = { ...d, speaker: d.speaker ?? { actor: d.actor?.id }, flags: structuredClone(d.flags ?? {}) },
      p = data.flags.pf2e;
    if (p?.appliedDamage && !p.appliedDamage.updates.length) p.appliedDamage = null;
    Hooks.callAll("preCreateChatMessage", { flags: data.flags, speaker: data.speaker, updateSource: c => foundry.utils.mergeObject(data, c) }, structuredClone({ flags: data.flags, speaker: data.speaker }));
    return make(data);
  };
  T.treeHooks();
  const idle = async () => {
    for (let i = 0; i < 6; i++) {
      await new Promise(r => setTimeout(r, 1));
      await later(() => null, "idle");
    }
  };

  let list = [];
  const scene = { id: "sc", grid: { size: 100, distance: 5 }, get tokens() {
    return Object.assign([...list], { get: i => list.find(t => t.id === i) });
  } };
  const place = (o, col, row = 0, elevation = 0) => {
    const a = w.actor({ hp: 50, max: 50, ...o });
    a.alliance = a.type === "npc" && !o.party ? "foe" : "party";
    a.isAllyOf = b => a !== b && a.alliance === b.alliance;
    Object.assign(a.token, { x: col * 100, y: row * 100, width: 1, height: 1, elevation, parent: scene });
    list.push(a.token);
    return a;
  };
  const plant = (caster, col, { hp = 10, max = hp, at = game.time.worldTime, row = 0, source = TREE_SOURCE, elevation = 0 } = {}) => {
    const t = place({ type: "npc", party: true, name: "Protector Tree", hp, max }, col, row, elevation);
    t._stats = { compendiumSource: source };
    t.flags ??= {};
    t.flags["pf2e-summons-assistant"] = { summoner: { uuid: caster.uuid, id: caster.id } };
    caster.flags[ID] ??= {};
    (caster.flags[ID].running ??= []).push({ key: `k${at}${col}`, slug: "protector-tree", at, seconds: 60, cast: null });
    return t;
  };
  const table = (o = {}) => {
    list = [];
    calls.length = 0;
    const animist = place({ name: "Animist" }, -1),
      ally = place({ name: "Ally" }, 1),
      far = place({ name: "Far" }, 3),
      foe = place({ type: "npc", name: "Foe" }, 1, 1),
      tree = plant(animist, 0, o);
    return { animist, ally, far, foe, tree };
  };
  const hp = a => a.system.attributes.hp.value;
  const hit = async (who, roll, o = {}) => {
    const before = hp(who),
      seen = game.messages.contents.length;
    await who.applyDamage({ damage: roll, token: who.token, rollOptions: new Set(["origin:action:slug:strike", "check:outcome:success", "item:type:melee"]), outcome: "success", ...o });
    await idle();
    return { lost: before - hp(who), card: game.messages.contents.slice(seen).at(-1) };
  };

  const failed = [];
  let n = 0;
  const check = async (name, fn) => {
    try {
      await fn();
      n++;
    } catch (e) {
      failed.push(`${name}: ${String(e.stack ?? e.message).split("\n").slice(0, 8).join("\n  ")}`);
    }
  };

  await check("pt-1 the tree takes 7 of 10, then 3 of the next 9 and the ally 6, then nothing more", async () => {
    const { ally, tree } = table();
    const one = await hit(ally, dice(7));
    assert.deepEqual([one.lost, hp(tree)], [0, 3]);
    assert.match(L.treeWords(one.card.flags[ID].tree, "Ally"), /takes all 7 damage \(3 HP left\)/);
    const two = await hit(ally, dice(9));
    assert.deepEqual([two.lost, hp(tree)], [6, 0]);
    assert.match(L.treeWords(two.card.flags[ID].tree, "Ally"), /takes 3 of the 9 damage first \(it has no HP left\); 6 goes on to Ally/);
    assert.deepEqual([(await hit(ally, dice(4))).lost, hp(tree)], [4, 0]);
  });
  await check("pt-2 a critical's total is not doubled again: 18 is 10 and 8", async () => {
    const { ally, tree } = table();
    const r = await hit(ally, dice(18), { outcome: "criticalSuccess" });
    assert.deepEqual([r.lost, hp(tree)], [8, 0]);
  });
  await check("pt-3 the ally's resistance and Shield Block come after the tree", async () => {
    const { ally, tree } = table();
    ally.resists = 3;
    const r = await hit(ally, dice(20), { shieldBlockRequest: true }); /* 20 - 10 = 10, - 3, - 5 */
    assert.deepEqual([r.lost, hp(tree)], [2, 0]);
    const t2 = table();
    await hit(t2.ally, dice(6), { shieldBlockRequest: true });
    assert.equal(calls.at(-1).block, false); /* nothing left to block */
  });
  await check("pt-4 what PF2e 8.7.2 says of a Strike, a character's and an NPC's, and of others", async () => {
    const o = (...x) => L.strikeHit({ options: new Set(x), outcome: "success" });
    assert.ok(o("action:strike", "self:action:slug:strike") && o("self:action:slug:strike") && o("origin:action:slug:strike"));
    assert.ok(!o("target:action:slug:strike") && !o("origin:action:slug:cast-a-spell", "attack") && !o());
  });
  await check("pt-4 only an ally beside the tree, only a Strike that hit", async () => {
    const { animist, ally, far, foe, tree } = table();
    assert.equal((await hit(far, dice(5))).lost, 5);
    assert.equal((await hit(foe, dice(5))).lost, 5);
    assert.equal((await hit(animist, dice(5))).lost, 5); /* the caster isn't their own ally */
    assert.equal((await hit(tree, dice(5))).lost, 5); /* the tree itself */
    assert.equal((await hit(ally, dice(5), { rollOptions: new Set(["item:type:spell"]) })).lost, 5);
    assert.equal((await hit(ally, dice(5), { outcome: "failure" })).lost, 5);
    assert.equal((await hit(ally, dice(5), { outcome: null, rollOptions: new Set(["origin:action:slug:strike"]) })).lost, 5);
    assert.equal(hp(tree), 5);
  });
  await check("pt-4 a tree 10 feet up is out of reach, a diagonal one isn't", async () => {
    const up = table({ elevation: 10 });
    assert.equal((await hit(up.ally, dice(5))).lost, 5);
    const side = table({ row: 1 });
    assert.equal((await hit(side.ally, dice(5))).lost, 0);
  });
  await check("pt-5 a minute after the cast it protects nobody; the last cast counts for a new tree", async () => {
    const old = table({ at: game.time.worldTime - 60 });
    assert.equal((await hit(old.ally, dice(5))).lost, 5);
    const live = table({ at: game.time.worldTime - 59 });
    assert.equal((await hit(live.ally, dice(5))).lost, 0);
  });
  await check("pt-6 two trees: the one with more HP takes the hit, the other nothing", async () => {
    const t = table({ hp: 4, max: 10 }),
      big = plant(t.animist, 2);
    const r = await hit(t.ally, dice(12));
    assert.deepEqual([r.lost, hp(big), hp(t.tree)], [2, 0, 4]);
  });
  await check("pt-7 the types left keep their kind; persistent damage isn't the tree's to take; a part brought to nothing goes", async () => {
    const { ally, tree } = table();
    await hit(ally, dice(new Part(8, "slashing"), new Part(5, "fire"), new Part(3, "bleed", { persistent: true })));
    assert.deepEqual(calls.at(-1).parts, [["fire", 3], ["bleed", 3]]);
    assert.equal(calls.at(-1).options.degreeOfSuccess, 2);
    assert.equal(hp(tree), 0);
  });
  await check("pt-7 splash on a creature beside the one hit isn't a hit", async () => {
    const { ally, tree } = table();
    assert.equal((await hit(ally, dice(new Part(2, "fire", { splash: 2 })))).lost, 2);
    assert.equal(hp(tree), 10);
  });
  await check("pt-8 the GM's Undo and PF2e's own undo give both their HP back, once", async () => {
    const { ally, tree } = table();
    const a = await hit(ally, dice(15));
    assert.deepEqual([a.lost, hp(tree)], [5, 0]);
    await askUndo(a.card, "tree");
    await idle();
    assert.deepEqual([hp(ally), hp(tree)], [50, 10]);
    await askUndo(a.card, "tree");
    await idle();
    assert.deepEqual([hp(ally), hp(tree)], [50, 10]);
    const b = await hit(ally, dice(15));
    await ally.undoDamage(b.card.flags.pf2e.appliedDamage);
    await b.card.update({ "flags.pf2e.appliedDamage.isReverted": true });
    await idle();
    assert.deepEqual([hp(ally), hp(tree), b.card.flags[ID].tree.undone], [50, 10, true]);
  });
  await check("pt-8 0.14.21: a hit taken back before the tree paid (the GM's page away) keeps none of its HP", async () => {
    const { ally, tree } = table();
    const gm = game.users.activeGM;
    const pays = later(() => new Promise(r => setTimeout(r, 30)), "busy"); /* the queue is busy: the tree hasn't paid yet */
    await ally.applyDamage({ damage: dice(8), token: ally.token, rollOptions: new Set(["action:strike"]), outcome: "success" });
    const card = game.messages.contents.at(-1);
    assert.equal(T.treeFor(ally, ally.token).hp, 2, "kept for it");
    await card.update({ "flags.pf2e.appliedDamage": { uuid: ally.uuid, isReverted: true, updates: [] } });
    assert.equal(T.treeFor(ally, ally.token).hp, 10, "free again");
    await pays;
    await idle();
    assert.deepEqual([hp(tree), card.flags[ID].tree, game.users.activeGM], [10, undefined, gm]);
  });
  await check("pt-8 0.14.21: the GM's page that had the work leaves: the one that takes over makes the tree pay, once", async () => {
    const { ally, tree } = table();
    const card = await ChatMessage.implementation.create({ actor: ally, flags: {} });
    card.flags = { [ID]: { treeHit: { tree: tree.token.uuid, took: 6, hit: 9 } }, pf2e: { context: { type: "damage-taken" } } };
    game.messages[Symbol.iterator] ??= () => game.messages.contents[Symbol.iterator]();
    Hooks.callAll("userConnected", { id: "gm2" }, true);
    await idle();
    assert.equal(hp(tree), 10);
    Hooks.callAll("userConnected", { id: "gm2" }, false);
    Hooks.callAll("userConnected", { id: "gm3" }, false);
    await idle();
    assert.equal(hp(tree), 4);
  });
  await check("pt-9 two hits at the same moment don't use the same HP", async () => {
    const { ally, tree } = table();
    const other = place({ name: "Other" }, 0, -1);
    const before = hp(ally) + hp(other);
    await Promise.all([ally, other].map(a => a.applyDamage({ damage: dice(8), token: a.token, rollOptions: new Set(["action:strike"]), outcome: "success" })));
    await idle();
    assert.deepEqual([before - hp(ally) - hp(other), hp(tree)], [6, 0]);
  });
  await check("pt-9 Kineticist's Companion's tree, and the setting off, are left alone", async () => {
    const { ally, tree } = table({ source: "Compendium.pf2e-kineticists-companion.actors.Actor.EaXKh9W9jU3g1xdy" });
    assert.equal((await hit(ally, dice(5))).lost, 5);
    const t = table(),
      get = game.settings.get;
    game.settings.get = (m, k) => (k === "protectorTree" ? false : get(m, k));
    try {
      assert.equal((await hit(t.ally, dice(5))).lost, 5);
    } finally {
      game.settings.get = get;
    }
    assert.equal(hp(tree), 10);
  });
  await check("pt-9 a second hit while the tree has paid but its card isn't written yet uses what is really left", async () => {
    const { ally, tree } = table();
    const other = place({ name: "Other" }, 0, -1),
      real = tree.update;
    let second = null;
    tree.update = async function (c) {
      const r = await real.call(this, c);
      second ??= other.applyDamage({ damage: dice(5), token: other.token, rollOptions: new Set(["action:strike"]), outcome: "success" });
      return r;
    };
    assert.equal((await hit(ally, dice(4))).lost, 0);
    await second;
    await idle();
    assert.deepEqual([hp(other), hp(tree)], [50, 1]);
  });
  await check("pt-8 a tree gone before it paid, a card taken back before it, a GM away: nothing is lost unseen", async () => {
    const t = table();
    const bare = { actor: t.ally, flags: { [ID]: { treeHit: { tree: "Token.gone", took: 6, hit: 9 } }, pf2e: { context: { type: "damage-taken", options: ["action:strike"] } } } };
    const gone = await ChatMessage.implementation.create(bare);
    await idle();
    assert.deepEqual([gone.flags[ID].tree.took, gone.flags[ID].tree.short], [0, 6]);
    assert.match(L.shortWords(gone.flags[ID].tree, "Ally"), /still takes 6/);
    const back = await ChatMessage.implementation.create({
      actor: t.ally,
      flags: { [ID]: { treeHit: { tree: t.tree.token.uuid, took: 6, hit: 9 } }, pf2e: { context: { type: "damage-taken", options: ["action:strike"] }, appliedDamage: { uuid: t.ally.uuid, isReverted: true, updates: [1] } } },
    });
    await idle();
    assert.deepEqual([hp(t.tree), back.flags[ID].tree], [10, undefined]);
    const ally = await ChatMessage.implementation.create({ actor: t.ally, flags: {} });
    ally.flags = { [ID]: { treeHit: { tree: t.tree.token.uuid, took: 6, hit: 9 } }, pf2e: { context: { type: "damage-taken" } } };
    game.messages[Symbol.iterator] ??= () => game.messages.contents[Symbol.iterator]();
    T.treeCatchUp();
    await idle();
    assert.equal(hp(t.tree), 4);
  });
  if (failed.length) throw new Error(`${failed.length} of ${n + failed.length} failed\n${failed.join("\n")}`);
  return n;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const root = process.argv[2] ? pathToFileURL(`${process.argv[2].replace(/\/$/, "")}/`).href : undefined;
  treeTests(root).then(
    n => console.log(`tree: ${n} checks passed`),
    e => {
      console.error(e.message);
      process.exit(1);
    }
  );
}
