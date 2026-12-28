/* The rule sweep of 0.14.4, part E, run in the stand-in world: abilities that fire on damage, Mirror Image, a champion's reactions, one-Strike
   effects, gains on a hit, effects that end on a hostile action, and the outside list. Ability, effect and item texts are PF2e's own; each
   expected answer is worked out from them. `node tools/test/sweep-e.mjs <repo>` runs the checks against another copy of the module. */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { world } from "./world.mjs";

const ID = "angel-conditions-manager";
const FE = "Compendium.pf2e.feat-effects.Item.",
  SE = "Compendium.pf2e.spell-effects.Item.",
  EE = "Compendium.pf2e.equipment-effects.Item.";

/** The stand-in world with a scene, sides, flat checks and PF2e's Strike, damage and damage-taken cards, and the whole module on. */
async function table(from) {
  const w = world(),
    reg = new Map(),
    Forced = foundry.data.operators.ForcedReplacement;
  game.settings.register = (_m, k, d) => reg.set(k, d);
  game.settings.get = (m, k) => (m === "pf2e" ? false : reg.has(k) ? reg.get(k).default : true);
  game.settings.set = async () => {};
  foundry.data.operators.ForcedDeletion = class extends Forced {
    constructor() {
      super(undefined);
    }
  };
  foundry.utils.flattenObject = o => {
    const out = {},
      walk = (x, p) => {
        for (const [k, v] of Object.entries(x ?? {})) v && typeof v === "object" ? walk(v, `${p}${k}.`) : (out[p + k] = v);
      };
    walk(o, "");
    return out;
  };
  game.i18n.translations = { PF2E: { Actor: { ApplyDamage: { TakesNoDamage: "<actor>{actor}</actor> takes no damage." } } } };
  globalThis.CONST = { TOKEN_DISPLAY_MODES: {} };
  CONFIG.sounds = {};
  CONFIG.Actor = { documentClass: w.Actor };
  const list = [],
    scene = {
      id: "sc",
      grid: { size: 100, distance: 5 },
      tokens: {
        contents: list,
        get: i => list.find(t => t.id === i),
        find: f => list.find(f),
        some: f => list.some(f),
        filter: f => list.filter(f),
        [Symbol.iterator]: () => list[Symbol.iterator](),
      },
    };
  game.scenes = Object.assign([scene], { get: i => (i === "sc" ? scene : null) });
  canvas.scene = scene;
  const P = w.Actor.prototype;
  P.isAllyOf = function (o) {
    return this !== o && this.alliance === o.alliance;
  };
  P.isEnemyOf = function (o) {
    return this.alliance !== o.alliance;
  };
  P.getRollOptions = () => [];
  P.getActiveTokens = function () {
    return [this.token];
  };
  /* the HP read before a change stay as they were read, as PF2e's prepared data does */
  const update = P.update;
  P.update = function (ch, o) {
    this.system.attributes = { ...this.system.attributes, hp: { ...this.system.attributes.hp } };
    return update.call(this, ch, o);
  };
  Object.defineProperty(P, "hitPoints", {
    get() {
      return this.system.attributes.hp;
    },
    configurable: true,
  });
  /* dice: the next results, else a 20 (a flat check that passes) */
  w.dice = [];
  Roll.prototype.evaluate = async function () {
    this.total = w.dice.length ? w.dice.shift() : 20;
    return this;
  };
  Roll.prototype.toJSON = function () {
    return { formula: this.formula, total: this.total };
  };
  const { later, askUndo } = await from("shared.mjs");
  w.idle = async () => {
    for (let i = 0; i < 10; i++) {
      await new Promise(r => setTimeout(r, 1));
      await later(() => null, "idle");
    }
  };
  /* the answer of Mirror Image is waited for outside the queue, looked at every 150 ms */
  w.settle = async () => {
    await new Promise(r => setTimeout(r, 200));
    await w.idle();
  };
  w.undo = async (m, key) => {
    await askUndo(m, key);
    await w.idle();
  };
  await from("main.mjs");
  w.call("init");

  w.fresh = () => {
    list.length = 0;
    w.messages.clear();
    w.dice = [];
    w.peace();
  };
  w.mk = (name, side, x, o = {}) => {
    const a = w.actor({ name, type: side === "party" ? "character" : "npc", hp: 50, max: 50, ...o });
    a.alliance = side;
    Object.assign(a.token, { x: x * 100, y: 0, width: 1, height: 1, parent: scene, documentName: "Token", isOwner: true });
    list.push(a.token);
    return a;
  };
  w.concealed = async a => {
    await a.increaseCondition("concealed");
    a.conditions = { active: a.itemTypes.condition };
  };
  const post = async (actor, pf2e, more = {}) => {
    const m = await ChatMessage.implementation.create({
      actor,
      token: actor.token,
      speaker: { scene: "sc", token: actor.token.id },
      content: "",
      flags: { pf2e },
      ...more,
    });
    await w.idle();
    return m;
  };
  w.post = post;
  const weaponOf = (a, wp) => ({ actor: a.uuid, uuid: `${a.uuid}.Item.${wp.id ?? wp}`, type: wp.type ?? "weapon" });
  const optsOf = wp => ["action:strike", `item:id:${wp.id ?? wp}`, ...(wp.options ?? [])];
  /** Weapons are { id, options } or an id. */
  w.strike = (a, t, wp, outcome, ctx = {}) =>
    post(a, {
      context: { type: "attack-roll", outcome, options: optsOf(wp), target: { actor: t.uuid, token: t.token.uuid }, ...ctx },
      origin: weaponOf(a, wp),
    });
  w.damageRoll = (a, t, wp) =>
    post(a, {
      context: { type: "damage-roll", options: optsOf(wp), target: { actor: t.uuid, token: t.token.uuid } },
      origin: weaponOf(a, wp),
    });
  /** PF2e's damage-taken card (actor/base.ts): appliedDamage is null when nothing landed. shield: what a Shield Block took. */
  w.hurt = async (t, n, by, { wp = "blade", type = "slashing", options = null, crit = false, origin = "weapon", temp = 0, shield = 0, dealt = {} } = {}) => {
    const resist = t.itemTypes.effect.some(e => /Champion's Resistance/.test(e.name)) ? (t.resists ?? 0) : 0,
      net = n > 0 ? Math.max(0, n - resist - shield) : n,
      hp = t.system.attributes.hp,
      to = Math.max(0, Math.min(hp.max, hp.value - (net - temp))),
      off = hp.value - to;
    const updates = [
      ...(temp ? [{ path: "system.attributes.hp.temp", value: temp }] : []),
      ...(off ? [{ path: "system.attributes.hp.value", value: off }] : []),
    ];
    if (updates.length) await t.update({ "system.attributes.hp.value": to, "system.attributes.hp.temp": (hp.temp || 0) - temp }, { finePowder: true });
    const pf2e = {
      context: {
        type: "damage-taken",
        domains: [n < 0 ? "healing-received" : "damage-received"],
        options: [...(options ?? optsOf(wp)), ...(crit ? ["check:outcome:critical-success"] : [])],
      },
      origin: by ? { ...weaponOf(by, wp), type: origin } : null,
      appliedDamage: updates.length || shield ? { uuid: t.uuid, isHealing: n < 0, isReverted: false, updates, persistent: [], shield: null } : null,
    };
    return post(t, pf2e, {
      content: !net
        ? `${t.name} takes no damage.`
        : shield
          ? `${t.name}'s shield absorbs ${shield} damage, with an additional ${net} making it through.`
          : `${t.name} takes ${net} damage.`,
      flags: {
        pf2e,
        [ID]: { dealt: { types: [type], perType: { [type]: n }, total: n, crit, traits: [], attack: true, ...dealt } },
      },
    });
  };
  w.revert = async (a, m) => {
    await a.undoDamage(m.flags.pf2e.appliedDamage);
    await m.update({ "flags.pf2e.appliedDamage.isReverted": true });
    await w.idle();
  };
  w.effect = (name, slug, uuid = null, system = {}, flags = {}) => ({
    type: "effect",
    name,
    _stats: { compendiumSource: uuid },
    flags,
    system: { slug, rules: [], duration: { value: 1, unit: "rounds", expiry: "turn-start" }, ...system },
  });
  w.give = async (a, src) => (await a.createEmbeddedDocuments("Item", [src]))[0];
  w.knowEffect = (uuid, name, slug, system = {}) => {
    const src = w.effect(name, slug, uuid, system);
    w.know({ ...src, uuid, toObject: () => structuredClone(src) });
  };
  w.ability = (a, name, html, traits = []) => {
    const id = `ab${name.replace(/\W/g, "")}`;
    const it = { _id: id, id, uuid: `${a.uuid}.Item.${id}`, type: "action", name, slug: null, flags: {}, actor: a };
    it.system = { actionType: { value: "passive" }, traits: { value: traits }, description: { value: html } };
    a.items.set(id, it);
    w.know(it);
  };
  w.effects = a =>
    a.itemTypes.effect
      .map(e => e.name.replace(/^(Spell )?Effect: /, ""))
      .sort()
      .join(", ");
  return w;
}

export async function sweepTests(root = new URL("../../", import.meta.url).href) {
  const from = f => import(new URL(`scripts/${f}`, root).href);
  const w = await table(from),
    failed = [];
  let n = 0;
  const check = async (name, fn) => {
    w.fresh();
    try {
      await fn();
      n++;
    } catch (e) {
      failed.push(`${name}: ${String(e.message).split("\n").slice(0, 8).join("\n  ")}`);
    }
  };
  const hp = a => a.system.attributes.hp.value;

  /* ---------- E9, E13, E14: which blows fire an ability ---------- */
  const uuid = s => `@UUID[Compendium.pf2e.conditionitems.Item.${s}]`;
  const TEXTS = {
    protean: ["Protean Anatomy 10", "<p>Immediately after the goblin takes acid, electricity, or sonic damage, it gains the listed amount of resistance to that damage type. This lasts for 1 hour.</p>"],
    armor: ["Shimmering Armor", "<p>When the dragon takes a critical hit from any attack that deals physical damage, its hide chips, releasing sharp slivers. All creatures in a @Template[type:emanation|distance:15] take @Damage[16d8[piercing]|options:area-damage] damage with a @Check[reflex|dc:38|basic|options:area-effect] save.</p>"],
    metal: ["Countered by Metal", "<p>If the forest dragon takes damage from a metal item or effect with the metal trait, they lose woodland passage until the end of their next turn.</p>"],
    scamps: ["Sycophantic Scamps", "<p>If the goblin takes 40 or more damage from an area effect, the scamps scatter and seek cover for 1d6 rounds, during which time the goblin can't make scamp Strikes and loses all-around vision.</p>"],
    tallow: ["Congealed", `<p>Whenever the tallow ooze takes fire damage, it becomes ${uuid("Quickened")}{Quickened} for 1 round (it can only Stride or Strike with the extra action).</p> <p>Whenever the tallow ooze is dealt cold damage (even if that damage is prevented by its resistance), it becomes ${uuid("Slowed")}{Slowed 1} for 1 round and can't use its Engulf ability.</p>`],
  };
  const fires = async (key, { amount = 9, ...blow }) => {
    w.fresh();
    const t = w.mk("Goblin", "opposition", 0, { name: "Goblin" }),
      h = w.mk("Fighter", "party", 1),
      [name, html] = TEXTS[key];
    w.ability(t, name, html.replace(/the (goblin|dragon|tallow ooze|forest dragon)\b/gi, "the goblin"));
    await w.hurt(t, amount, h, blow);
    return { t, h, n: w.cards("trigger").length };
  };
  await check("E9: 'Immediately after it takes electricity damage' fires on it, and only on it", async () => {
    assert.equal((await fires("protean", { type: "electricity" })).n, 1);
    assert.equal((await fires("protean", { type: "cold" })).n, 0);
  });
  await check("E9: 'takes a critical hit' that deals physical damage", async () => {
    assert.equal((await fires("armor", { type: "slashing", crit: true, dealt: { crit: true } })).n, 1);
    assert.equal((await fires("armor", { type: "slashing" })).n, 0);
    assert.equal((await fires("armor", { type: "fire", crit: true, dealt: { crit: true } })).n, 0);
  });
  await check("0.14.12: a splash past a wall: who is wholly behind it is left out, and the GM is told", async () => {
    CONFIG.Canvas = { polygonBackends: { move: { testCollision: () => true } } };
    try {
      await fires("armor", { type: "slashing", crit: true, dealt: { crit: true } });
      const c = w.cards("trigger")[0].flags[ID].trigger;
      assert.deepEqual([c.rows.length, c.done], [0, ["(GM) Fighter is close enough but wholly behind a wall, so not affected."]]);
    } finally {
      delete CONFIG.Canvas;
    }
    await fires("armor", { type: "slashing", crit: true, dealt: { crit: true } });
    assert.equal(w.cards("trigger")[0].flags[ID].trigger.rows.length, 1);
  });
  await check("E9: 'damage from an effect with the metal trait' fires", async () => {
    assert.equal((await fires("metal", { type: "slashing", options: ["item:type:spell", "item:trait:metal"], dealt: { traits: ["metal"], attack: false } })).n, 1);
  });
  await check("E13: both of an ability's triggers work", async () => {
    const fire = await fires("tallow", { type: "fire" });
    assert.ok(fire.t.hasCondition("quickened") && !fire.t.hasCondition("slowed"));
    const cold = await fires("tallow", { type: "cold" });
    assert.ok(cold.t.hasCondition("slowed") && !cold.t.hasCondition("quickened"));
  });
  await check("E14: '40 or more damage from an area effect' is read from PF2e's options, not from any blow", async () => {
    const area = { type: "fire", options: ["item:type:spell", "area-damage"], dealt: { attack: false } };
    assert.equal((await fires("scamps", { ...area, amount: 45 })).n, 1);
    assert.equal((await fires("scamps", { ...area, amount: 39 })).n, 0);
    assert.equal((await fires("scamps", { amount: 45 })).n, 0);
  });

  await check("review: what only the GM can tell of a weapon is asked once a weapon, not at every hit", async () => {
    w.fresh();
    const t = w.mk("Goblin", "opposition", 0),
      h = w.mk("Fighter", "party", 1);
    w.ability(t, TEXTS.metal[0], TEXTS.metal[1].replace("the forest dragon", "the goblin"));
    for (let i = 0; i < 3; i++) await w.hurt(t, 9, h, { dealt: { weapon: true, melee: true }, options: ["item:type:weapon", "item:melee"] });
    const one = w.cards("trigger").length;
    await w.hurt(t, 9, h, { wp: "axe", dealt: { weapon: true, melee: true }, options: ["item:type:weapon", "item:melee"] });
    assert.deepEqual([one, w.cards("trigger").length], [1, 2]);
  });
  await check("review: beside a linked effect the GM hears what no effect does, and the card names the effect", async () => {
    const { readAbilities } = await from("triggerlogic.mjs");
    const fx = `<p>@UUID[Compendium.pf2e.bestiary-effects.Item.Effect: Stoked]</p>`,
      read = t => readAbilities({ html: `<p>${t}</p>${fx}`, actionType: "passive", names: ["Goblin"], traits: [], kinds: [] })[0];
    assert.equal(read("If the goblin takes fire damage, it is stoked until the end of its next turn. Its Red Breath recharges.").gm, true);
    assert.equal(read("If the goblin takes fire damage, it is stoked until the end of its next turn. While burning, its Strikes deal an additional 1d6 fire damage.").gm, false);
    w.fresh();
    w.knowEffect("Compendium.pf2e.bestiary-effects.Item.Effect: Stoked", "Effect: Stoked", "effect-stoked");
    const t = w.mk("Goblin", "opposition", 0);
    w.ability(t, "Fed by Fire", `<p>If the goblin takes fire damage, it is stoked until the end of its next turn.</p>${fx}`);
    await w.hurt(t, 5, w.mk("Fighter", "party", 1), { type: "fire" });
    assert.deepEqual(w.cards("trigger")[0].flags[ID].trigger.done, ["Goblin gets Stoked."]);
  });

  /* ---------- E2, E3, E4: flat checks and Mirror Image ---------- */
  const images = a => a.itemTypes.effect.find(e => e.slug === "spell-effect-mirror-image")?.system.badge.value ?? 0;
  const { mirrorCheck, renderMirror } = await from("mirror.mjs");
  const mirrored = async () => {
    const a = w.mk("Monk", "party", 0),
      b = w.mk("Goblin", "opposition", 1);
    await w.give(b, w.effect("Spell Effect: Mirror Image", "spell-effect-mirror-image", `${SE}0PO5mFRhh9HxGAtv`, { badge: { type: "counter", value: 3, max: 3 } }));
    return [a, b, { uuid: `${a.uuid}.Item.fist` }];
  };
  const voidIt = async m => {
    const { voidFlat } = await from("flat.mjs");
    const card = w.cards("flatCard").find(c => c.flags[ID].flatCard.source === m.id),
      i = card.flags[ID].flatCard.rows.findIndex(r => !r.ok);
    await voidFlat(card, i);
    await w.idle();
  };
  const surge = wp => w.effect("Spell Effect: Weapon Surge", "spell-effect-weapon-surge", null, {}, { system: { rulesSelections: { spellEffectWeaponSurge: wp } } });
  await check("E2: a hit lost to the target being concealed ends Weapon Surge as a miss does, and a Void puts it back", async () => {
    const a = w.mk("Cleric", "party", 0),
      b = w.mk("Goblin", "opposition", 1);
    await w.give(a, surge("mace"));
    await w.concealed(b);
    w.dice = [2];
    const m = await w.strike(a, b, "mace", "success");
    assert.equal(m.flags[ID].flat.blocked.length, 1);
    assert.equal(w.effects(a), "");
    await voidIt(m);
    assert.equal(w.effects(a), "Weapon Surge");
    await w.damageRoll(a, b, "mace");
    assert.equal(w.effects(a), "");
  });
  w.knowEffect(`${FE}EgOcWruvNdVIpNAC`, "Effect: Revitalizing Finisher", "effect-revitalizing-finisher");
  await check("E2: a finisher lost to the concealed target gives its failure's share; a Void gives the hit's", async () => {
    const a = w.mk("Swashbuckler", "party", 0, { feats: ["revitalizing-finisher"] }),
      al = w.mk("Cleric", "party", 2),
      b = w.mk("Goblin", "opposition", 1);
    await w.concealed(b);
    await w.post(a, { origin: { type: "feat", actor: a.uuid, rollOptions: ["origin:item:slug:revitalizing-finisher"] } });
    w.dice = [2];
    const m = await w.strike(a, b, "rapier", "success");
    assert.deepEqual([w.effects(a), w.effects(al)], ["Revitalizing Finisher", ""]);
    await voidIt(m);
    assert.deepEqual([w.effects(a), w.effects(al)], ["Revitalizing Finisher", "Revitalizing Finisher"]);
    await w.undo(m, "hitBoon");
    assert.deepEqual([w.effects(a), w.effects(al)], ["", ""]);
  });
  await check("review: a finisher's Void after another Strike is told to the GM, once", async () => {
    const a = w.mk("Swashbuckler", "party", 0, { feats: ["revitalizing-finisher"] }),
      b = w.mk("Goblin", "opposition", 1);
    w.mk("Cleric", "party", 2);
    await w.concealed(b);
    await w.post(a, { origin: { type: "feat", actor: a.uuid, rollOptions: ["origin:item:slug:revitalizing-finisher"] } });
    w.dice = [2, 20];
    const m = await w.strike(a, b, "rapier", "success");
    await w.post(a, { origin: { type: "feat", actor: a.uuid, rollOptions: ["origin:item:slug:revitalizing-finisher"] } });
    await w.strike(a, b, "rapier", "failure");
    const told = () => w.messages.filter(x => /hit after all/.test(x.content));
    await voidIt(m);
    assert.deepEqual([told().length, told()[0]?.whisper], [1, ["gm"]]);
  });
  await check("review: a poisoned hit lost to a flat check exposes its target when the GM Voids the check", async () => {
    const a = w.mk("Snake", "opposition", 0),
      b = w.mk("Fighter", "party", 1);
    w.ability(a, "Venom", `<p><strong>Saving Throw</strong> @Check[fortitude|dc:17]</p><p><strong>Stage 1</strong> @Damage[1d6[poison]] damage (1 round)</p>`, ["poison"]);
    const venom = a.items.contents?.find(i => i.name === "Venom") ?? a.items.find(i => i.name === "Venom");
    venom.slug = "venom";
    const fang = { id: "fang", uuid: `${a.uuid}.Item.fang`, type: "melee", name: "Fangs", actor: a, flags: {}, system: { attackEffects: { value: ["venom"] }, traits: { value: [] }, description: { value: "" } } };
    a.items.set("fang", fang);
    w.know(fang);
    await w.concealed(b);
    w.dice = [2];
    const m = await w.strike(a, b, { id: "fang", type: "melee" }, "success");
    await w.settle();
    assert.equal(w.cards("afflictCard").length, 0);
    await voidIt(m);
    await w.settle();
    assert.deepEqual(w.cards("afflictCard").map(x => x.flags[ID].afflictCard.kind), ["exposed"]);
  });
  await check("E3: a hit lost to concealed destroys no image; the Void rolls for one", async () => {
    const [a, b] = await mirrored();
    await w.concealed(b);
    w.dice = [2];
    const m = await w.strike(a, b, "fist", "success");
    assert.equal(images(b), 3);
    assert.equal(m.flags[ID].mirror, undefined);
    w.dice = [3];
    await voidIt(m);
    assert.equal(images(b), 2);
  });
  await check("E4: two Strikes rolled before their damage: the first got through, so its damage lands, and the second's doesn't", async () => {
    const [a, b, item] = await mirrored();
    w.dice = [1, 3];
    await w.strike(a, b, "fist", "success");
    await w.strike(a, b, "fist", "success");
    assert.equal(images(b), 2);
    assert.equal(mirrorCheck(b, { item, damage: {} }), null);
    const card = await w.hurt(b, 6, a, { wp: "fist" });
    assert.equal(mirrorCheck(b, { item, damage: {} }), "block");
    await w.revert(b, card); /* the GM takes it back to apply it again */
    assert.equal(mirrorCheck(b, { item, damage: {} }), null);
  });
  await check("review: of two hits, the one whose damage hasn't come is never blocked by a later image; its line tells the GM", async () => {
    const [a, b, item] = await mirrored();
    w.dice = [1, 1, 3];
    await w.strike(a, b, "fist", "success");
    await w.strike(a, b, "fist", "success");
    await new Promise(r => setTimeout(r, 3));
    await w.hurt(b, 6, a, { wp: "fist" });
    const third = await w.strike(a, b, "fist", "success");
    assert.equal(images(b), 2);
    assert.equal(mirrorCheck(b, { item, damage: {} }), null);
    assert.equal(third.flags[ID].mirror.waits, true);
    await w.hurt(b, 6, a, { wp: "fist" });
    assert.equal(mirrorCheck(b, { item, damage: {} }), "block");
  });
  await check("review: an image takes a blow while an older hit still waits: its line tells the GM", async () => {
    const [a, b] = await mirrored();
    w.dice = [1, 3];
    await w.strike(a, b, "fist", "success");
    const second = await w.strike(a, b, "fist", "success");
    assert.equal(second.flags[ID].mirror.waits, true);
  });
  await check("E4: a plain miss after a hit that got through holds nothing back either", async () => {
    const [a, b, item] = await mirrored();
    w.dice = [1];
    await w.strike(a, b, "fist", "success");
    await w.strike(a, b, "fist", "failure");
    assert.equal(images(b), 2);
    assert.equal(mirrorCheck(b, { item, damage: {} }), null);
  });
  await check("E4: a critical an image turned into a hit is halved, though another Strike came after it", async () => {
    const [a, b, item] = await mirrored();
    w.dice = [3, 1];
    await w.strike(a, b, "fist", "criticalSuccess");
    await w.strike(a, b, "fist", "success");
    assert.equal(mirrorCheck(b, { item, damage: {}, outcome: "criticalSuccess" }), "halve");
    await w.hurt(b, 6, a, { wp: "fist", crit: true });
    assert.equal(mirrorCheck(b, { item, damage: {}, outcome: "success" }), null);
  });
  await check("E4: after the last image is gone, a real hit lands", async () => {
    const [a, b, item] = await mirrored();
    w.dice = [3, 3, 4];
    for (let i = 0; i < 3; i++) await w.strike(a, b, "fist", "success");
    assert.equal(images(b), 0);
    assert.equal(mirrorCheck(b, { item, damage: {} }), "block");
    await w.strike(a, b, "fist", "success");
    assert.equal(mirrorCheck(b, { item, damage: {} }), null);
  });
  await check("E4: a reroll of the first of two Strikes gives back only its own image", async () => {
    const [a, b] = await mirrored();
    w.dice = [3];
    const first = await w.strike(a, b, "fist", "success");
    await w.strike(a, b, "claw", "failure");
    assert.equal(images(b), 1);
    w.messages.delete(first.id);
    w.dice = [1];
    await w.strike(a, b, "fist", "success", { isReroll: true });
    assert.equal(images(b), 2);
  });
  await check("E4: Undo of the first of two Strikes gives back one image, once, and its damage may land", async () => {
    const [a, b, item] = await mirrored();
    w.dice = [3, 3];
    const first = await w.strike(a, b, "fist", "success");
    await w.strike(a, b, "fist", "success");
    await w.undo(first, "mirror");
    await w.undo(first, "mirror");
    assert.equal(images(b), 2);
    assert.equal(mirrorCheck(b, { item, damage: {} }), null);
  });
  await check("the Undo button isn't on a line where nothing changed", async () => {
    const buttons = [];
    const made = () => ({ style: {}, dataset: {}, append(...x) { buttons.push(...x.filter(y => y.type === "button")); }, addEventListener() {} });
    globalThis.document = { createElement: made };
    const html = { querySelector: () => null, append() {} };
    const line = why => (renderMirror({ flags: { [ID]: { mirror: { why, words: "x" } } } }, html), buttons.splice(0).length);
    assert.deepEqual([line("you"), line("image")], [0, 1]);
    delete globalThis.document;
  });

  /* ---------- E5 to E8: champion ---------- */
  w.knowEffect(`${FE}DawVHfoPKbPJsz4k`, "Effect: Champion's Resistance", "effect-champions-resistance");
  const react = c => w.post(c, { origin: { actor: c.uuid, type: "action", rollOptions: ["origin:item:slug:retributive-strike"] } });
  const trio = (x = 1) => {
    const c = w.mk("Champion", "party", 0),
      al = w.mk("Cleric", "party", x),
      f = w.mk("Goblin", "opposition", x + 1);
    al.resists = 7; /* 2 + level 5 */
    return [c, al, f];
  };
  await check("E5: a blow the resistance stops whole takes the resistance off", async () => {
    const [c, al, f] = trio();
    await w.damageRoll(f, al, "blade");
    await react(c);
    assert.equal(w.effects(al), "Champion's Resistance");
    await w.hurt(al, 6, f);
    assert.equal(hp(al), 50);
    assert.equal(w.effects(al), "");
  });
  await check("E5: healing or persistent damage before the blow leaves the resistance on", async () => {
    const [c, al, f] = trio();
    al.system.attributes.hp.value = 20;
    await w.damageRoll(f, al, "blade");
    await react(c);
    await w.hurt(al, -5, c, { wp: "heal", origin: "spell" });
    await w.hurt(al, 9, f, { origin: "condition", type: "fire" });
    assert.equal(w.effects(al), "Champion's Resistance");
  });
  await check("E6: with Expand Aura an ally 25 feet away counts; without it, not", async () => {
    for (const [aura, on] of [[30, "Champion's Resistance"], [15, ""]]) {
      w.fresh();
      const [c, al, f] = trio(5);
      c.flags.pf2e = c.flags.system = { champion: { aura } };
      await w.damageRoll(f, al, "blade");
      await react(c);
      assert.equal(w.effects(al), on);
    }
  });
  await check("E7: a blow a Shield Block took part of is given back from what really came off, and Undo takes it again", async () => {
    const [c, al, f] = trio();
    await w.hurt(al, 15, f, { shield: 5 });
    assert.equal(hp(al), 40);
    const m = await react(c);
    assert.equal(hp(al), 47);
    await w.undo(m, "champion");
    await w.undo(m, "champion");
    assert.equal(hp(al), 40);
  });
  await check("E7: temporary HP a blow took are given back too", async () => {
    const [c, al, f] = trio();
    al.system.attributes.hp.temp = 5;
    await w.hurt(al, 8, f, { temp: 5 });
    assert.deepEqual([hp(al), al.system.attributes.hp.temp], [47, 0]);
    await react(c);
    assert.deepEqual([hp(al), al.system.attributes.hp.temp], [50, 4]);
  });
  await check("E8: a blow the GM took back gives no HP: the resistance goes on for when it is applied again", async () => {
    const [c, al, f] = trio();
    al.system.attributes.hp.value = 40;
    await w.damageRoll(f, al, "blade");
    await w.revert(al, await w.hurt(al, 20, f));
    assert.equal(hp(al), 40);
    await react(c);
    assert.equal(hp(al), 40);
    assert.equal(w.effects(al), "Champion's Resistance");
  });
  await check("E8: a blow that did nothing is no blow to answer", async () => {
    const [c, al, f] = trio();
    await w.damageRoll(f, al, "blade");
    await w.hurt(al, 0, f);
    const m = await react(c);
    assert.equal(w.effects(al), "");
    assert.equal(m.flags[ID].champion.state, "gm");
  });

  /* ---------- E10: one-Strike effects ---------- */
  const one = [
    /* slug, name, chosen flag, the Strike it waits for, one it doesn't, does a miss end it */
    ["spell-effect-precious-gleam", "Precious Gleam", "weapon", { id: "mace" }, { id: "bow" }, false],
    ["spell-effect-thrall-charge", "Thrall Charge", null, { id: "mace" }, null, true],
    ["effect-envenom-fangs", "Envenom Fangs", null, { id: "f", options: ["item:slug:fangs"] }, { id: "mace" }, false],
    ["effect-tail-toxin", "Tail Toxin", "effectTailToxin", { id: "mace" }, { id: "bow" }, true],
    ["effect-fulminating-shot", "Fulminating Shot", null, { id: "c", options: ["item:group:crossbow"] }, { id: "mace" }, true],
    ["effect-light-harvest", "Light Harvest", null, { id: "s", options: ["item:slug:void-sickle", "item:melee"] }, { id: "mace", options: ["item:melee"] }, true],
    ["effect-lightning-rod", "Lightning Rod", null, { id: "g", options: ["item:slug:fulmination-fang", "item:melee"] }, { id: "g", options: ["item:slug:fulmination-fang", "item:ranged"] }, true],
    ["effect-magnetic-bola-damage", "Magnetic Bola (Damage)", "weapon", { id: "mace" }, { id: "bow" }, true],
  ];
  for (const [slug, name, flag, right, wrong, missEnds] of one)
    await check(`E10: ${name} ends with its Strike`, async () => {
      const a = w.mk("Fighter", "party", 0),
        b = w.mk("Goblin", "opposition", 1);
      await w.give(a, w.effect(`Effect: ${name}`, slug, null, {}, flag ? { system: { rulesSelections: { [flag]: "mace" } } } : {}));
      if (wrong) {
        await w.strike(a, b, wrong, "success");
        await w.damageRoll(a, b, wrong);
        assert.equal(w.effects(a), name, "another Strike leaves it");
      }
      const miss = await w.strike(a, b, right, "failure");
      assert.equal(w.effects(a), missEnds ? "" : name, "a miss");
      if (missEnds) {
        await w.undo(miss, "oneStrike");
        assert.equal(w.effects(a), name, "the Undo");
      }
      await w.strike(a, b, right, "success");
      assert.equal(w.effects(a), name, "a hit keeps it for the damage");
      const d = await w.damageRoll(a, b, right);
      assert.equal(w.effects(a), "", "the damage ends it");
      await w.undo(d, "oneStrike");
      await w.undo(d, "oneStrike");
      assert.equal(w.effects(a), name);
    });

  /* ---------- E11: effects that end on a hostile action ---------- */
  const fey = level =>
    w.effect("Spell Effect: Fey Disappearance", "spell-effect-fey-disappearance", `${SE}8RNzAHZ8tBPbL9hF`, {
      level: { value: level },
      rules: [{ key: "GrantItem", uuid: "Compendium.pf2e.conditionitems.Item.Invisible" }],
    });
  await check("E11: Fey Disappearance's invisibility ends on a hostile action, the rest stays; Undo, twice", async () => {
    const a = w.mk("Druid", "party", 0),
      b = w.mk("Goblin", "opposition", 1);
    await w.give(a, fey(3));
    assert.ok(a.hasCondition("invisible"));
    await w.strike(a, b, "staff", "failure");
    assert.ok(!a.hasCondition("invisible"));
    assert.equal(w.effects(a), "Fey Disappearance");
    const m = w.cards("smiteCard").at(-1);
    await w.undo(m, "smiteCard");
    await w.undo(m, "smiteCard");
    assert.equal(a.itemTypes.condition.filter(c => c.slug === "invisible").length, 1);
  });
  await check("E11: at rank 5 it doesn't end", async () => {
    const a = w.mk("Druid", "party", 0),
      b = w.mk("Goblin", "opposition", 1);
    await w.give(a, fey(5));
    await w.strike(a, b, "staff", "success");
    assert.ok(a.hasCondition("invisible"));
  });
  await check("E11: Viper Rapier's concealment and Unassuming Face Paint end on their bearer's hostile action only", async () => {
    const a = w.mk("Rogue", "party", 0),
      b = w.mk("Goblin", "opposition", 1);
    await w.give(a, w.effect("Effect: Viper Rapier", "effect-viper-rapier", `${EE}yykiQBIGqwxIDRZq`));
    await w.give(a, w.effect("Effect: Unassuming Face Paint", "effect-unassuming-face-paint", `${EE}aA2JwRWclQJbfVMT`));
    await w.strike(b, a, "blade", "failure");
    assert.equal(w.effects(a), "Unassuming Face Paint, Viper Rapier");
    await w.strike(a, b, "rapier", "failure");
    assert.equal(w.effects(a), "");
  });

  /* ---------- E12: gains on a hit ---------- */
  const answers = (...v) => ({ rules: [{ key: "ChoiceSet", flag: "x", choices: v.map(value => ({ value })) }] });
  w.knowEffect(`${FE}BJc494USeyM011p3`, "Effect: Replenishment of War", "effect-replenishment-of-war", answers(2, 1));
  w.knowEffect(`${FE}eJyyBqrXLOE4R9JI`, "Effect: Aldori Swordlord (Temporary Hit Points)", "effect-aldori", answers(10, 5));
  w.knowEffect(`${FE}v2HDcrxQF2Dncjbs`, "Effect: Flamboyant Cruelty", "effect-flamboyant-cruelty");
  w.knowEffect(`${SE}mrSulUdNbwzGSwfu`, "Spell Effect: Glutton's Jaws", "spell-effect-gluttons-jaws", { level: { value: 1 } });
  const choice = a => a.itemTypes.effect.map(e => e.system.rules[0]?.selection);
  await check("E12: Replenishment of War on damage with the favored weapon, by the hit's degree", async () => {
    const a = w.mk("Cleric", "party", 0, { feats: ["replenishment-of-war"] }),
      b = w.mk("Goblin", "opposition", 1),
      sword = { id: "s", options: ["item:deity-favored"] };
    await w.strike(a, b, sword, "success");
    assert.equal(w.effects(a), "", "the hit alone gives nothing");
    await w.hurt(b, 0, a, { wp: sword });
    await w.hurt(b, 5, a, { wp: "club" });
    assert.equal(w.effects(a), "");
    const m = await w.hurt(b, 5, a, { wp: sword });
    assert.deepEqual(choice(a), [2]);
    await w.undo(m, "hitGain");
    await w.undo(m, "hitGain");
    assert.equal(w.effects(a), "");
    await w.hurt(b, 5, a, { wp: sword, crit: true });
    assert.deepEqual(choice(a), [1]);
  });
  const dueling = { id: "d", options: ["item:base:aldori-dueling-sword", "item:melee", "item:type:weapon"] };
  await check("review: a second hit that gives the same temporary Hit Points keeps them (Aldori Swordlord)", async () => {
    w.fresh();
    /* PF2e's TempHP rule: gives only more than there is, and takes its own away when its effect goes */
    Hooks.on("createItem", i => {
      const hp = i.actor?.system.attributes.hp;
      if (/Aldori/.test(i.name) && 5 > (hp.temp || 0)) Object.assign(hp, { temp: 5, tempSource: i.id });
    });
    Hooks.on("deleteItem", i => {
      const hp = i.actor?.system.attributes.hp;
      if (hp?.tempSource === i.id) Object.assign(hp, { temp: 0, tempSource: null });
    });
    const a = w.mk("Hero", "party", 0, { feats: ["aldori-swordlord"] }),
      b = w.mk("Goblin", "opposition", 1);
    for (let i = 0; i < 2; i++) {
      await w.strike(a, b, { id: "duel", options: ["item:base:aldori-dueling-sword", "item:melee"] }, "success");
      await w.settle();
    }
    assert.deepEqual([w.effects(a), a.system.attributes.hp.temp], ["Aldori Swordlord (Temporary Hit Points)", 5]);
  });
  await check("E12: Aldori Swordlord on a hit; a reroll that misses takes it back", async () => {
    const a = w.mk("Duelist", "party", 0, { feats: ["aldori-swordlord"] }),
      b = w.mk("Goblin", "opposition", 1);
    await w.strike(a, b, "club", "success");
    await w.strike(a, b, dueling, "failure");
    assert.equal(w.effects(a), "");
    const m = await w.strike(a, b, dueling, "criticalSuccess");
    assert.deepEqual(choice(a), [10]);
    w.messages.delete(m.id);
    await w.strike(a, b, dueling, "failure", { isReroll: true });
    assert.equal(w.effects(a), "");
    await w.strike(a, b, dueling, "success");
    assert.deepEqual(choice(a), [5]);
  });
  await check("E12: a hit an image took, or lost to a flat check, gives nothing until the GM Voids the check", async () => {
    const [, b] = await mirrored(),
      a = w.mk("Duelist", "party", 2, { feats: ["aldori-swordlord"] });
    w.dice = [3];
    await w.strike(a, b, dueling, "success");
    await w.settle();
    assert.deepEqual([images(b), w.effects(a)], [2, ""]);
    await w.concealed(b);
    w.dice = [2];
    const m = await w.strike(a, b, dueling, "success");
    await w.settle();
    assert.equal(w.effects(a), "");
    w.dice = [1];
    await voidIt(m);
    await w.settle();
    assert.deepEqual(choice(a), [5]);
  });
  await check("E12: Flamboyant Cruelty needs two of the six conditions and a melee weapon", async () => {
    const a = w.mk("Swashbuckler", "party", 0, { feats: ["flamboyant-cruelty"] }),
      b = w.mk("Goblin", "opposition", 1);
    await b.increaseCondition("frightened");
    await b.increaseCondition("prone");
    await w.strike(a, b, dueling, "success");
    assert.equal(w.effects(a), "");
    await b.increaseCondition("sickened");
    await w.strike(a, b, { id: "fist", options: ["item:melee", "item:category:unarmed"] }, "success");
    assert.equal(w.effects(a), "");
    await w.strike(a, b, dueling, "success");
    assert.equal(w.effects(a), "Flamboyant Cruelty");
  });
  await check("E12: Glutton's Jaws on a spell attack's hit, at the spell's rank", async () => {
    const a = w.mk("Oracle", "party", 0),
      b = w.mk("Goblin", "opposition", 1),
      bite = outcome =>
        w.post(a, {
          context: { type: "attack-roll", outcome, options: ["item:slug:gluttons-jaws", "item:rank:3"], target: { actor: b.uuid, token: b.token.uuid } },
          origin: { actor: a.uuid, uuid: `${a.uuid}.Item.gj`, type: "spell" },
        });
    await bite("failure");
    assert.equal(w.effects(a), "");
    await bite("success");
    assert.equal(w.effects(a), "Glutton's Jaws");
    assert.equal(a.itemTypes.effect[0].system.level.value, 3);
  });

  /* ---------- E15: the outside list ---------- */
  await check("E15: every PF2e id these features lean on is on the outside list", async () => {
    const { OUTSIDE } = await from("outsidelogic.mjs"),
      ids = new Set(OUTSIDE.map(e => e.id));
    const { RESIST_EFFECT } = await from("championlogic.mjs"),
      { MIRROR_SOURCE } = await from("mirrorlogic.mjs"),
      H = await from("hitboonlogic.mjs"),
      { ONE_STRIKE } = await from("onestrikelogic.mjs"),
      { ENDS_ON_HOSTILE } = await from("smitelogic.mjs");
    const want = [RESIST_EFFECT, MIRROR_SOURCE, ...Object.values({ ...H.HIT_BOONS, ...H.HIT_GAINS }).map(d => d.effect), ...Object.keys(ONE_STRIKE), ...Object.keys(ENDS_ON_HOSTILE)];
    assert.deepEqual(want.filter(id => !ids.has(id)), []);
  });

  await check("no error reached the GM", () => assert.deepEqual(w.errors, []));
  if (failed.length) throw new Error(`${failed.length} of ${n + failed.length} sweep E checks failed:\n- ${failed.join("\n- ")}`);
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const other = process.argv[2] ? pathToFileURL(`${process.argv[2].replace(/\/$/, "")}/`).href : undefined;
  sweepTests(other).then(
    n => {
      console.log(`sweep E: ${n} checks passed`);
      process.exit(0);
    },
    e => {
      console.error(e.message);
      process.exit(1);
    }
  );
}
