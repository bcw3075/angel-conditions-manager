/* Whole features run in the stand-in world (0.14.3): each expected answer is worked out from the rules and the feature docs, not from the
   code. `node tools/test/features.mjs <repo>` runs them against another copy of the module (to see a check fail without its fix). */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { world } from "./world.mjs";

const ID = "angel-conditions-manager";

export async function featureTests(root = new URL("../../", import.meta.url).href) {
  const from = f => import(new URL(`scripts/${f}`, root).href);
  const w = world();
  const { later } = await from("shared.mjs");
  const idle = async () => {
    for (let i = 0; i < 6; i++) {
      await new Promise(r => setTimeout(r, 1));
      await later(() => null, "idle");
    }
  };
  const failed = [];
  let n = 0;
  const check = async (name, fn) => {
    try {
      await fn();
      n++;
    } catch (e) {
      failed.push(`${name}: ${String(e.message).split("\n").slice(0, 12).join("\n  ")}`);
    }
  };
  const conds = a =>
    a.itemTypes.condition
      .map(c => `${c.slug}${c.value == null ? "" : ` ${c.value}`}`)
      .sort()
      .join(", ");
  const text = m => m?.content.replace(/<[^>]+>/g, "") ?? "";

  /* ---------- dying: PF2e's own undo of a damage or healing card ---------- */
  const { dyingHooks, dyingOf, undoDying, knockedOutInstead } = await from("dying.mjs");
  dyingHooks();
  const state = a => ({
    ...dyingOf(a),
    dead: a.dead,
    prone: a.hasCondition("prone"),
    temp: a.system.attributes.hp.temp,
    used: a.itemTypes.effect.length,
  });
  const undoDamage = async (a, m) => {
    await a.undoDamage(m.flags.pf2e.appliedDamage);
    await m.update({ "flags.pf2e.appliedDamage.isReverted": true });
    await idle();
  };
  const hits = async (a, ...list) => {
    const out = [];
    for (const [damage, opts] of list) {
      out.push(await a.applyDamage({ damage, ...(opts ?? {}) }));
      await idle();
    }
    return out;
  };
  /* damage or healing, then PF2e's undo, is back at the state before: one case for every kind of dying card */
  for (const [name, creature, list, kind] of [
    ["knocked out", {}, [[20]], "knockout"],
    ["knocked out by a critical", {}, [[20, { options: ["check:outcome:critical-success"] }]], "knockout"],
    ["a monster killed", { type: "npc" }, [[25]], "enemy"],
    ["a monster knocked out by a nonlethal blow", { type: "npc" }, [[25, { nonlethal: true }]], "enemy"],
    ["Orc Ferocity", { feats: ["orc-ferocity"], temp: 3 }, [[30]], "ferocity"],
    ["healed from dying", {}, [[20], [-5]], "healed"],
    ["healed from a nonlethal knock-out", {}, [[20, { nonlethal: true }], [-5]], "healed"],
    ["hurt while dying", {}, [[20], [4]], "hurt"],
    ["woken by damage", { hp: 15, asleep: true }, [[3]], "woke"],
    ["no dying at all", { hp: 10 }, [[-4], [3]], null],
  ])
    await check(`undo: ${name}`, async () => {
      const a = w.actor(creature),
        seen = w.cards("dyingCard").length;
      if (creature.asleep) await a.increaseCondition("unconscious");
      const states = [state(a)],
        cards = [];
      for (const h of list) {
        cards.push(...(await hits(a, h)));
        states.push(state(a));
      }
      const last = w.cards("dyingCard").slice(seen).at(-1);
      assert.equal(last?.flags[ID].dyingCard.kind ?? null, kind);
      while (cards.length) {
        await undoDamage(a, cards.pop());
        states.pop();
        assert.deepEqual(state(a), states.at(-1));
      }
    });
  await check("undo of a later hit leaves Orc Ferocity alone", async () => {
    const a = w.actor({ feats: ["orc-ferocity"] });
    const [, , last] = await hits(a, [30], [-10], [2]);
    await undoDamage(a, last);
    assert.deepEqual([a.system.attributes.hp.value, dyingOf(a).wounded, a.itemTypes.effect.length], [11, 1, 1]);
  });
  await check("undo of a healing after later damage drops the creature", async () => {
    const a = w.actor({});
    const [, heal] = await hits(a, [20], [-6], [3]);
    await undoDamage(a, heal);
    const s = dyingOf(a);
    assert.equal(s.hp, 0);
    assert.ok(s.dying >= 1 && s.unconscious);
  });
  await check("undo of the knock-out takes the damage while dying along", async () => {
    const a = w.actor({});
    const [ko] = await hits(a, [20], [3]);
    await undoDamage(a, ko);
    assert.deepEqual([dyingOf(a).dying, dyingOf(a).unconscious, dyingOf(a).wounded], [0, false, 0]);
  });
  await check("undo of an earlier knock-out, with a healing and a second one since: up again, never dying above 0 HP", async () => {
    const a = w.actor({}),
      [first] = await hits(a, [20], [-3], [4]);
    assert.deepEqual([state(a).dying, state(a).wounded], [2, 1]);
    await undoDamage(a, first);
    const s = state(a);
    assert.deepEqual([a.system.attributes.hp.value > 0, s.dying, s.unconscious, s.wounded], [true, 0, false, 0]);
  });
  await check("undo of a healing whose card the GM already undid: down again as it was, not knocked out anew", async () => {
    const a = w.actor({}),
      [, heal] = await hits(a, [20, { options: ["check:outcome:critical-success"] }], [-5]);
    await undoDying(w.cards("dyingCard").at(-1));
    await idle();
    const n = w.cards("dyingCard").length;
    await undoDamage(a, heal);
    const s = state(a);
    assert.deepEqual([a.system.attributes.hp.value, s.dying, s.wounded, w.cards("dyingCard").length], [0, 2, 0, n]);
  });
  await check("the GM's Undo on a back up card keeps the HP and takes back the wounded", async () => {
    const a = w.actor({});
    await hits(a, [20], [-5], [-3]);
    await undoDying(w.cards("dyingCard").at(-1));
    assert.deepEqual([dyingOf(a).hp, dyingOf(a).wounded, dyingOf(a).dying], [8, 0, 0]);
  });
  await check("the GM's Undo on a lost card leaves it unconscious at 0 HP", async () => {
    const a = w.actor({});
    await hits(a, [20]);
    await a.decreaseCondition("dying", { forceRemove: true });
    await idle();
    await undoDying(w.cards("dyingCard").at(-1));
    assert.deepEqual([dyingOf(a).unconscious, dyingOf(a).wounded], [true, 0]);
  });
  await check("knocked out instead, after an instant death, only knocks out", async () => {
    const a = w.actor({ type: "npc" });
    await hits(a, [25]);
    const m = w.cards("dyingCard").at(-1);
    m.flags[ID].dyingCard.facts.instant = "PF2e's instant death";
    await knockedOutInstead(m);
    assert.deepEqual([a.dead, dyingOf(a).dying], [false, 1]);
  });
  await check("doomed gained while dying kills at the new limit, not below it", async () => {
    const a = w.actor({});
    await hits(a, [20]);
    await a.increaseCondition("doomed", { value: 2 });
    await idle();
    assert.equal(a.dead, false);
    await a.increaseCondition("doomed");
    await idle();
    assert.equal(a.dead, true);
  });

  /* ---------- stunned that lasts a time ---------- */
  const { reduceStunned, undoStun } = await from("turns.mjs");
  const timed = (slug, value) => ({
    type: "effect",
    name: slug,
    flags: { [ID]: { timed: { slug, value } } },
    system: {
      slug: null,
      duration: { value: 1, unit: "minutes" },
      rules: [
        {
          key: "GrantItem",
          uuid: `Compendium.pf2e.conditionitems.Item.${slug}`,
          onDeleteActions: { grantee: "restrict" },
          alterations: [{ mode: "override", property: "badge-value", value }],
        },
      ],
    },
  });
  await check("a timed stunned wears off as actions are lost, and the Undo puts it back", async () => {
    const a = w.actor({}),
      combat = w.fight(a);
    await a.createEmbeddedDocuments("Item", [timed("stunned", 4)]);
    await reduceStunned(combat.turns[0]);
    assert.equal(conds(a), "stunned 1");
    combat.round = 2;
    const [r] = await reduceStunned(combat.turns[0]);
    assert.deepEqual([conds(a), r.lose, a.itemTypes.effect.length], ["", 1, 0]);
    combat.round = 3;
    assert.deepEqual(await reduceStunned(combat.turns[0]), []);
    await undoStun(w.cards("stunCard").at(-1));
    assert.deepEqual([conds(a), a.itemTypes.effect.length], ["stunned 1", 1]);
  });
  await check("stunned for a round, with no value, takes every action and stays until its time is up", async () => {
    const a = w.actor({}),
      combat = w.fight(a);
    const { putTimed } = await from("timers.mjs");
    await putTimed(a, { slug: "stunned", value: null, rules: { whole: true } });
    const [r] = await reduceStunned(combat.turns[0]);
    assert.deepEqual([r.lose, conds(a)], [3, "stunned 1"]);
    assert.match(text(w.cards("stunCard").at(-1)), /loses all its actions/);
  });
  w.peace();

  /* ---------- afflictions ---------- */
  const AF = await from("afflict.mjs");
  AF.afflictHooks();
  const poison = (stages, { max = "", onset = "", name = "Test Poison" } = {}) => ({
    uuid: `Item.${name}`,
    name,
    img: "",
    level: 1,
    system: {
      traits: { value: ["poison"] },
      description: {
        value: `<p><strong>Saving Throw</strong> DC 20 Fortitude</p>${onset ? `<p><strong>Onset</strong> ${onset}</p>` : ""}${max ? `<p><strong>Maximum Duration</strong> ${max}</p>` : ""}${stages.map((s, i) => `<p><strong>Stage ${i + 1}</strong> ${s}</p>`).join("")}`,
      },
    },
  });
  const aff = a => AF.afflictionOf(AF.afflictionsOf(a)[0]);
  /* PF2e's save card, as main.mjs hands it on */
  const saved = async a => {
    const { opts, degree } = a.rolled.shift();
    const [, , item, seq] = opts.extraRollOptions.find(o => o.startsWith("acm:afflict:")).split(":");
    const m = await ChatMessage.implementation.create({ actor: a, content: "save", flags: {} });
    await later(() => AF.handleStageSave(m, { afflict: { item, seq: Number(seq) }, degree, dc: opts.dc.value }));
    await idle();
  };
  await check("a clock jump past the maximum duration rolls the saves that came first", async () => {
    const a = w.actor({ type: "npc", saves: [1, 1, 1] });
    await AF.afflict(a, poison(["1d6 poison damage (1 minute)", "2d6 poison damage (1 minute)", "3d6 poison damage (1 minute)"], { max: "3 minutes" }), { degree: 1, dc: 20 });
    await w.pass(3600);
    await idle();
    let n = 0;
    while (a.rolled.length && n < 9) {
      n++;
      await saved(a);
    }
    assert.equal(n, 2); /* minutes 1 and 2; at minute 3 the maximum ends it */
    assert.equal(AF.afflictionsOf(a).length, 0);
  });
  await check("applyDamage is wrapped once, with Mirror Image's part round the note of what a blow deals", async () => {
    const T = await from("triggers.mjs");
    const seen = [],
      had = globalThis.libWrapper;
    /* libWrapper takes one wrapper of a function from each module */
    globalThis.libWrapper = {
      register: (id, path, fn, type) => {
        if (seen.some(r => r.path === path)) throw new Error("already registered");
        seen.push({ path, fn, type });
      },
    };
    try {
      let block = false;
      const outer = async function (wrapped, params) {
        return block ? this : wrapped({ ...params, halved: true });
      };
      assert.equal(T.wrapApplyDamage(outer), "libWrapper");
      assert.deepEqual([seen.length, seen[0].type], [1, "MIXED"]);
      const a = w.actor({ type: "npc" }),
        got = [];
      const real = p => (got.push(p), "applied");
      assert.equal(await seen[0].fn.call(a, real, { damage: 5 }), "applied");
      assert.deepEqual(got, [{ damage: 5, halved: true }]);
      block = true;
      assert.equal(await seen[0].fn.call(a, real, { damage: 5 }), a);
      assert.equal(got.length, 1);
    } finally {
      if (had === undefined) delete globalThis.libWrapper;
      else globalThis.libWrapper = had;
    }
  });
  await check("an affliction's own \"can't reduce\" isn't left to the GM: its lock is held by the affliction", async () => {
    const SO = await from("sources.mjs");
    const a = w.actor({ type: "npc", saves: [1] });
    const arsenic = poison(["sickened 1 (1 minute)"], { name: "Locked" });
    arsenic.system.description.value = `<p>You can't reduce your sickened condition while affected.</p>${arsenic.system.description.value}`;
    await AF.afflict(a, arsenic, { degree: 1, dc: 20 });
    const effect = AF.afflictionsOf(a)[0];
    assert.deepEqual(aff(a).noReduce, ["sickened"]);
    const before = w.cards("holdLeft").length;
    assert.equal(await SO.holdsFromEffect(effect), null);
    assert.equal(w.cards("holdLeft").length, before);
    /* the same words on another effect are still the GM's */
    const [other] = await a.createEmbeddedDocuments("Item", [
      { type: "effect", name: "Other", system: { description: { value: "<p>You can't reduce your sickened condition while affected.</p>" } }, flags: {} },
    ]);
    await SO.holdsFromEffect(other);
    assert.equal(w.cards("holdLeft").length, before + 1);
  });
  await check("a dead creature stops saving, and its stage starts again when it lives", async () => {
    const a = w.actor({ type: "npc", saves: [1, 1, 1] });
    await AF.afflict(a, poison(["clumsy 1 (1 day)", "clumsy 2 (1 day)"]), { degree: 1, dc: 20 });
    a.system.attributes.hp.value = 0;
    await w.pass(86400 * 5);
    await idle();
    assert.equal(a.rolled.length, 0);
    a.system.attributes.hp.value = 5;
    await w.pass(60);
    await idle();
    assert.equal(a.rolled.length, 0);
    await w.pass(86400);
    await idle();
    assert.equal(a.rolled.length, 1);
  });
  await check("a character its own stage's damage drops isn't dead: the stage keeps its clock", async () => {
    const a = w.actor({ hp: 10, saves: [1] });
    await AF.afflict(a, poison(["clumsy 1 (1 day)", "30 poison damage (1 day)"], { name: "Fourth" }), { degree: 1, dc: 20 });
    await w.pass(86400);
    await idle();
    await AF.rollStageSave(a, AF.afflictionsOf(a)[0]);
    await saved(a);
    assert.deepEqual([a.system.attributes.hp.value, aff(a).stage, aff(a).waiting ?? false, aff(a).seq], [0, 2, false, 2]);
  });
  await check("a save nobody rolls doesn't keep an affliction past its maximum for ever", async () => {
    const a = w.actor({});
    await AF.afflict(a, poison(["clumsy 1 (1 minute)", "clumsy 2 (1 minute)"], { max: "2 minutes" }), { degree: 1, dc: 20 });
    await w.pass(300);
    await idle();
    assert.equal(AF.afflictionsOf(a).length, 1); /* its Save card is out: there is time to press it */
    await w.pass(3600);
    await idle();
    assert.equal(AF.afflictionsOf(a).length, 0);
  });
  await check("in a fight: a failed roll is tried again, and the Undo of a save asks again at once", async () => {
    const a = w.actor({ type: "npc", saves: ["fail", 1, 1] }),
      combat = w.fight(a);
    await AF.afflict(a, poison(["clumsy 1 (1 round)", "clumsy 2 (1 round)"]), { degree: 1, dc: 20 });
    const error = console.error;
    console.error = () => {};
    w.call("pf2e.startTurn", combat.turns[0]);
    w.call("pf2e.endTurn", combat.turns[0]);
    await idle();
    console.error = error;
    assert.equal(a.rolled.length, 0);
    await w.pass(6);
    await idle();
    assert.equal(a.rolled.length, 1);
    await saved(a);
    assert.equal(conds(a), "clumsy 2");
    await AF.undoAfflict(w.cards("afflictCard").findLast(m => m.flags[ID].afflictCard.kind === "save"));
    await idle();
    assert.equal(conds(a), "clumsy 1");
    assert.equal(a.rolled.length, 1);
    w.peace();
  });
  await check("one of these: one goes on; without 'at random' the GM says which, once", async () => {
    const a = w.actor({ type: "npc", saves: [1] });
    await AF.afflict(a, poison(["one of the following at random: clumsy 1, enfeebled 1, or stupefied 1 (1 day)"]), { degree: 1, dc: 20 });
    assert.equal(a.itemTypes.condition.length, 1);
    const b = w.actor({ type: "npc", saves: [1] });
    await AF.afflict(b, poison(["clumsy 1, enfeebled 1, or stupefied 1 (1 day)", "clumsy 2, enfeebled 2, or stupefied 2 (1 day)"], { name: "Other" }), { degree: 1, dc: 20 });
    assert.equal(conds(b), "");
    const { askActiveGM } = await from("shared.mjs");
    await askActiveGM(w.cards("afflictCard").at(-1), "afflictPick", { slug: "enfeebled" });
    await idle();
    assert.equal(conds(b), "enfeebled 1");
    await w.pass(86400);
    await idle();
    await saved(b);
    assert.equal(conds(b), "enfeebled 2");
  });
  await check("one of these, still to be said after an Undo: the card still asks", async () => {
    const a = w.actor({ type: "npc", saves: [1, 1] });
    await AF.afflict(a, poison(["clumsy 1, enfeebled 1, or stupefied 1 (1 day)", "slowed 1 (1 day)"], { name: "Third" }), { degree: 1, dc: 20 });
    const start = w.cards("afflictCard").at(-1);
    await w.pass(86400);
    await idle();
    await saved(a);
    assert.equal(conds(a), "slowed 1");
    await AF.undoAfflict(w.cards("afflictCard").findLast(m => m.flags[ID].afflictCard.kind === "save"));
    await idle();
    const { askActiveGM } = await from("shared.mjs");
    await askActiveGM(start, "afflictPick", { slug: "enfeebled" });
    await idle();
    assert.equal(conds(a), "enfeebled 1");
  });
  await check("as stage N keeps the earlier stage's conditions; what has no time is said", async () => {
    const a = w.actor({ type: "npc", saves: [1] });
    await AF.afflict(a, poison(["clumsy 1 (1 day)", "as stage 1 and slowed 1"], { onset: "one full moon" }), { degree: 1, dc: 20 });
    assert.match(text(w.cards("afflictCard").at(-1)), /by hand.*full moon/i);
    await w.pass(86400);
    await idle();
    await saved(a);
    assert.equal(conds(a), "clumsy 1, slowed 1");
  });

  /* ---------- a spell's damage, its saves, and the spells that go on ---------- */
  const SD = await from("spelldamage.mjs");
  SD.spellDamageHooks();
  const spell = ({ name = "Test Spell", save = { statistic: "reflex", basic: true }, duration = null, traits = [] } = {}) =>
    w.know({ uuid: `Item.${name.replace(/ /g, "")}.${Math.random()}`, type: "spell", name, rank: 4, system: { defense: { save }, duration: duration ?? {}, traits: { value: traits } } });
  const post = async (actor, item, context, more = {}) => {
    const m = await ChatMessage.implementation.create({
      actor,
      item,
      speaker: { token: actor?.token.id },
      ...more,
      flags: { pf2e: { origin: { type: "spell", uuid: item.uuid, rollOptions: context ? [] : ["origin:action:slug:cast-a-spell"] }, ...(context ? { context } : { casting: true }) }, ...(more.flags ?? {}) },
    });
    await idle();
    return m;
  };
  const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
  const cast = (caster, item, ...targets) => post(caster, item, null, { flags: { [ID]: { targets: targets.map(t => t.token.uuid) } } });
  const save = (who, item, degree, more = {}) => post(who, item, { type: "saving-throw", outcome: DEGREES[degree], ...more });
  const attackAt = (caster, item, target, degree) =>
    post(caster, item, { type: "attack-roll", outcome: DEGREES[degree], target: { token: target.token.uuid } });
  const damage = (caster, item, total) => post(caster, item, { type: "damage-roll", options: [] }, { rolls: [new w.DamageRoll("4d6", total)] });
  const hp = a => a.system.attributes.hp.value;
  const row = (m, a) => m.flags[ID].spellDamage.rows[a.token.id];
  const big = () => w.actor({ type: "npc", hp: 100, max: 100 });

  const shown = (actor, item) => post(actor, item, null, { flags: { pf2e: { origin: { type: "spell", uuid: item.uuid, rollOptions: [] }, casting: {} } } });
  await check("0.14.24: a spell shown in chat between its attack and its damage is no new cast", async () => {
    for (const [degree, left] of [[3, 84], [2, 92], [1, 100]]) {
      const [me, foe, s] = [w.actor({}), big(), spell({ save: null, traits: ["attack"] })];
      await cast(me, s, foe);
      await attackAt(me, s, foe, degree);
      await shown(me, s);
      await damage(me, s, 8);
      assert.equal(hp(foe), left, DEGREES[degree]);
    }
  });
  await check("0.14.24: a spell shown before or after its damage keeps the save", async () => {
    const [me, a, b, s] = [w.actor({}), big(), big(), spell()];
    await cast(me, s, a, b);
    await save(a, s, 0);
    await shown(me, s);
    await damage(me, s, 10);
    await shown(me, s);
    await save(b, s, 2);
    assert.deepEqual([hp(a), hp(b)], [80, 95]);
  });
  await check("0.14.24: at a table that only ever shows the spell, each showing is a new use", async () => {
    const [me, foe, s] = [w.actor({}), big(), spell({ save: null, traits: ["attack"] })];
    const at = { flags: { [ID]: { targets: [foe.token.uuid] } } };
    const roll = total => post(me, s, { type: "damage-roll", options: [] }, { rolls: [new w.DamageRoll("4d6", total)], ...at });
    await shown(me, s);
    await attackAt(me, s, foe, 3);
    await roll(8);
    assert.equal(hp(foe), 84);
    await shown(me, s);
    await attackAt(me, s, foe, 2);
    await roll(8);
    assert.equal(hp(foe), 76);
    await shown(me, s);
    await roll(8);
    assert.equal(hp(foe), 76, "shown and rolled with no attack: the GM's");
  });
  await check("0.14.24: healing shown and rolled again the same moment heals once; at a later moment it is a new use", async () => {
    const [me, a] = [w.actor({}), w.actor({ type: "npc", hp: 50, max: 100 })];
    const s = spell({ save: null });
    await cast(me, s, a);
    await damage(me, s, 10);
    assert.equal(hp(a), 40);
    await shown(me, s);
    await post(me, s, { type: "damage-roll", options: [] }, { rolls: [new w.DamageRoll("4d6", 10)], flags: { [ID]: { targets: [a.token.uuid] } } });
    assert.equal(hp(a), 40);
    await w.pass(6);
    await shown(me, s);
    await post(me, s, { type: "damage-roll", options: [] }, { rolls: [new w.DamageRoll("4d6", 10)], flags: { [ID]: { targets: [a.token.uuid] } } });
    assert.equal(hp(a), 30);
  });
  await check("0.14.24: only the GM reads that a secret flat check stopped the damage", async () => {
    const { damageWords } = await from("spelldamagelogic.mjs");
    for (const secret of [true, false]) {
      const [me, foe, s] = [w.actor({}), big(), spell({ save: null, traits: ["attack"] })];
      await cast(me, s, foe);
      const m = await attackAt(me, s, foe, 3);
      await m.update({ [`flags.${ID}.flat`]: { blocked: [foe.token.uuid], secret: secret ? [foe.token.uuid] : [] } });
      const r = row(await damage(me, s, 16), foe);
      assert.deepEqual([hp(foe), r.state, damageWords([r], { gm: false }).length], [100, "none", secret ? 0 : 1]);
      assert.match(damageWords([r]).join(), /flat check failed/);
    }
  });
  await check("a hero point's reroll of PF2e's own save card changes the damage already dealt", async () => {
    const [me, foe, s] = [w.actor({}), big(), spell()];
    await cast(me, s, foe);
    const first = await save(foe, s, 1);
    await damage(me, s, 20);
    assert.equal(hp(foe), 80);
    await first.delete(); /* PF2e takes the first card away and posts the new one */
    await save(foe, s, 2, { isReroll: true });
    assert.equal(hp(foe), 90);
  });
  await check("0.14.15: a hero dropped by their own critical failure or a critical spell attack is dying 2, by a plain failure or hit dying 1", async () => {
    const low = () => w.actor({ hp: 5, max: 20 }),
      foe = w.actor({ type: "npc" });
    for (const [degree, dying] of [[0, 2], [1, 1]]) {
      const [h, s] = [low(), spell()];
      await cast(foe, s, h);
      await damage(foe, s, 9);
      await save(h, s, degree);
      assert.deepEqual([hp(h), h.getCondition("dying")?.value], [0, dying], `save ${DEGREES[degree]}`);
    }
    for (const [degree, dying] of [[3, 2], [2, 1]]) {
      const [h, s] = [low(), spell({ save: null, traits: ["attack"] })];
      await cast(foe, s, h);
      await attackAt(foe, s, h, degree);
      await damage(foe, s, 9);
      assert.deepEqual([hp(h), h.getCondition("dying")?.value], [0, dying], `attack ${DEGREES[degree]}`);
    }
  });
  await check("a sustained spell with a save: each round's new save counts, an old one never does", async () => {
    const [me, foe, s] = [w.actor({}), big(), spell({ duration: { value: "1 minute", sustained: true } })];
    w.fight(me, foe);
    await cast(me, s, foe);
    await save(foe, s, 1);
    const one = await damage(me, s, 20);
    assert.equal(hp(foe), 80);
    await w.pass(6);
    const two = await damage(me, s, 10); /* damage first, the save after it */
    assert.deepEqual([hp(foe), row(two, foe).state], [80, "wait"]);
    const second = await save(foe, s, 2);
    assert.equal(hp(foe), 75);
    await w.pass(6);
    await save(foe, s, 0); /* the save first */
    await damage(me, s, 10);
    assert.equal(hp(foe), 55);
    /* a late reroll of the second save changes the second damage only */
    await second.delete();
    await save(foe, s, 3, { isReroll: true });
    assert.deepEqual([hp(foe), row(one, foe).state], [60, "applied"]);
    w.peace();
  });
  await check("0.14.26: after an Undo, the same round's new roll keeps the save, the next round's waits for its own", async () => {
    const { undoSpellDamage } = await from("spelldamage.mjs");
    const undo = async m => (await undoSpellDamage(m), await idle());
    const start = async () => {
      const [me, foe, s] = [w.actor({}), big(), spell({ duration: { value: "1 minute", sustained: true } })];
      w.fight(me, foe);
      await cast(me, s, foe);
      await save(foe, s, 1);
      return { me, foe, s, one: await damage(me, s, 20) };
    };
    /* the damage first, the save after it; and the round after that */
    let { me, foe, s, one } = await start();
    await undo(one);
    assert.equal(hp(foe), 100);
    await w.pass(6);
    const two = await damage(me, s, 10);
    assert.deepEqual([hp(foe), row(two, foe).state], [100, "wait"], "waits for the new save");
    await save(foe, s, 2);
    assert.equal(hp(foe), 95, "by the new save");
    await w.pass(6);
    const three = await damage(me, s, 10);
    assert.deepEqual([hp(foe), row(three, foe).state], [95, "wait"], "the round after");
    await save(foe, s, 0);
    assert.equal(hp(foe), 75);
    assert.equal(row(one, foe).state, "applied", "the undone card stays as it was");
    w.peace();
    /* undone only in the next round, the save first */
    ({ me, foe, s, one } = await start());
    await w.pass(6);
    await undo(one);
    await save(foe, s, 3);
    await damage(me, s, 10);
    assert.equal(hp(foe), 100, "a critical success");
    w.peace();
    /* rolled again in the same round: the save stands */
    ({ me, foe, s, one } = await start());
    await undo(one);
    await damage(me, s, 30);
    assert.equal(hp(foe), 70, "the same round");
    await w.pass(6);
    /* the second round's undone and rolled again in it: its own save, not the first's */
    const again = await damage(me, s, 10);
    await save(foe, s, 2);
    assert.equal(hp(foe), 65);
    await undo(again);
    await damage(me, s, 20);
    assert.equal(hp(foe), 60);
    w.peace();
    /* Toolbelt's rows sit on the damage card: one rolled only after the Undo is that round's too */
    const [it, a, b, t] = [w.actor({}), big(), big(), spell({ duration: { value: "1 minute", sustained: true } })],
      TB = "pf2e-toolbelt",
      onRow = (m, who, d) => m.update({ [`flags.${TB}.targetHelper.saveVariants.null.saves.${who.token.id}`]: { success: DEGREES[d], statistic: "reflex" } });
    w.fight(it, a, b);
    await cast(it, t, a, b);
    const first = await damage(it, t, 20);
    await onRow(first, a, 1);
    await idle();
    assert.deepEqual([hp(a), hp(b)], [80, 100]);
    await undo(first);
    await onRow(first, b, 1);
    await idle();
    await w.pass(6);
    const next = await damage(it, t, 10);
    assert.deepEqual([hp(a), hp(b)], [100, 100], "both wait");
    await onRow(next, a, 2);
    await onRow(next, b, 1);
    await idle();
    assert.deepEqual([hp(a), hp(b)], [95, 90]);
    w.peace();
    /* a spell with one save, whose effect lasts: undone, rolled again a round later, by the save it had */
    const [you, orc, f] = [w.actor({}), big(), spell({ duration: { value: "1 round", sustained: false } })];
    w.fight(you, orc);
    await cast(you, f, orc);
    await save(orc, f, 1);
    await undo(await damage(you, f, 20));
    await w.pass(6);
    await damage(you, f, 30);
    assert.equal(hp(orc), 70);
    w.peace();
  });
  await check("0.14.26: after an Undo, a spell that attacks again needs its new attack in the next round", async () => {
    const { undoSpellDamage } = await from("spelldamage.mjs");
    const [me, foe, s] = [w.actor({}), big(), spell({ save: null, traits: ["attack"], duration: { value: "1 minute", sustained: true } })];
    w.fight(me, foe);
    await cast(me, s, foe);
    await attackAt(me, s, foe, 2);
    const one = await damage(me, s, 10);
    await undoSpellDamage(one);
    await idle();
    await damage(me, s, 20);
    assert.equal(hp(foe), 80, "the same round: that attack again");
    await w.pass(6);
    await attackAt(me, s, foe, 2);
    const two = await damage(me, s, 10);
    assert.equal(hp(foe), 70);
    await undoSpellDamage(two);
    await idle();
    await w.pass(6);
    const three = await damage(me, s, 10);
    assert.deepEqual([hp(foe), row(three, foe).state], [80, "gm"], "no attack this round");
    w.peace();
  });
  await check("0.14.10: damage waits while the party's reactions to a monster's spell are asked, then the rest is applied", async () => {
    const EB = "lythara-encounter-builder";
    const [me, one, two, s] = [w.actor({}), big(), big(), spell({ duration: { value: "1 minute", sustained: true } })];
    const modules = game.modules;
    game.modules = { get: id => (id === EB ? { active: true } : modules.get(id)) };
    try {
      w.fight(me, one, two);
      await cast(me, s, one, two);
      await save(one, s, 1);
      const m = await post(me, s, { type: "damage-roll", options: [] }, { rolls: [new w.DamageRoll("4d6", 20)], flags: { [EB]: { hand: { hold: true } } } });
      await save(two, s, 2);
      assert.deepEqual([hp(one), hp(two)], [100, 100], "held");
      await m.update({ [`flags.${EB}.hand`]: { hold: false, mine: [one.token.id] } });
      await idle();
      assert.deepEqual([hp(one), hp(two), row(m, one).state], [100, 90, "skip"], "the Encounter Builder applies its own");
      await w.pass(6);
      await damage(me, s, 10); /* the next round, no new save: the old one isn't read again */
      assert.deepEqual([hp(one), hp(two)], [100, 90], "an old save");
      const free = await post(me, spell(), { type: "damage-roll", options: [], target: { token: one.token.uuid } }, { rolls: [new w.DamageRoll("4d6", 20)], flags: { [EB]: { hand: { hold: true } } } });
      await free.update({ [`flags.${EB}.hand`]: { hold: false, mine: [] } });
      await idle();
      assert.equal(row(free, one).state, "wait", "nobody reacted: as ever");
    } finally {
      game.modules = modules;
      w.peace();
    }
  });
  await check("a second roll by mistake never takes the next round's save", async () => {
    const [me, foe, s] = [w.actor({}), big(), spell({ duration: { value: "1 minute", sustained: true } })];
    w.fight(me, foe);
    await cast(me, s, foe);
    await save(foe, s, 1);
    await damage(me, s, 20);
    const wrong = await damage(me, s, 30);
    await w.pass(6);
    await save(foe, s, 1);
    await damage(me, s, 10);
    assert.deepEqual([hp(foe), row(wrong, foe).state], [70, "gm"]);
    w.peace();
  });
  await check("a reroll that comes out the same, then a later round's reroll: each changes its own round", async () => {
    const [me, foe, s] = [w.actor({}), big(), spell({ duration: { value: "1 minute", sustained: true } })];
    w.fight(me, foe);
    await cast(me, s, foe);
    const first = await save(foe, s, 1);
    const one = await damage(me, s, 20);
    await first.delete();
    await save(foe, s, 1, { isReroll: true });
    assert.equal(hp(foe), 80);
    await w.pass(6);
    const second = await save(foe, s, 1);
    await damage(me, s, 10);
    assert.equal(hp(foe), 70);
    await second.delete();
    await save(foe, s, 3, { isReroll: true });
    assert.deepEqual([hp(foe), row(one, foe).degree], [80, 1]);
    w.peace();
  });
  await check("a second damage roll by mistake still does nothing", async () => {
    const [me, foe, s] = [w.actor({}), big(), spell()];
    await cast(me, s, foe);
    await save(foe, s, 1);
    await damage(me, s, 20);
    const two = await damage(me, s, 20);
    assert.deepEqual([hp(foe), row(two, foe).state], [80, "gm"]);
  });
  await check("a spell that attacks again: one damage for each attack that hits", async () => {
    const [me, foe, s] = [w.actor({}), big(), spell({ save: null, traits: ["attack"], duration: { value: "1 minute", sustained: true } })];
    await cast(me, s, foe);
    await attackAt(me, s, foe, 2);
    await damage(me, s, 10);
    await attackAt(me, s, foe, 3);
    await damage(me, s, 10);
    await attackAt(me, s, foe, 1);
    await damage(me, s, 10);
    assert.equal(hp(foe), 70);
    await damage(me, s, 10); /* no new attack */
    assert.equal(hp(foe), 70);
  });

  /* ---------- how long a timed condition lasts ---------- */
  const T = await from("timers.mjs");
  await check("the Timers button sits with the fight tools when that group is there, else in the token controls", () => {
    const both = { tokens: { tools: {} }, encounters: { tools: {} } },
      alone = { tokens: { tools: {} } };
    T.timersTool(both);
    T.timersTool(alone);
    const [a, b] = [Object.values(both.encounters.tools), Object.values(alone.tokens.tools)];
    assert.deepEqual([a.length, a[0].order, a[0].title, Object.keys(both.tokens.tools).length], [1, 3, "Timers", 0]);
    assert.deepEqual([b.length, b[0].order, b[0].title], [1, 90, "Timers"]);
  });
  await check("a creature deleted while the timed-condition form is open, or one that fails, is said by name and the others get it", async () => {
    const [here, gone] = [w.actor({ name: "Here" }), w.actor({ name: "Gone" })],
      said = [],
      was = [globalThis.foundry, ui.notifications.warn];
    ui.notifications.warn = m => said.push(m);
    globalThis.foundry = {
      ...foundry,
      applications: {
        api: {
          DialogV2: {
            input: async () => {
              w.forget(gone);
              return { slug: "frightened", value: 1, dvalue: 1, unit: "rounds", expiry: "turn-start" };
            },
          },
        },
      },
    };
    const stuck = w.actor({ name: "Stuck" });
    stuck.createEmbeddedDocuments = async () => {
      throw new Error("refused");
    };
    const log = console.error;
    console.error = () => {};
    const made = await T.openTool({ tokens: [stuck.token, gone.token, here.token] });
    console.error = log;
    [globalThis.foundry, ui.notifications.warn] = was;
    assert.deepEqual([made.length, here.itemTypes.effect.length, gone.itemTypes.effect.length], [1, 1, 0]);
    assert.deepEqual(said, ["Nothing was put on Stuck: Foundry refused it (the reason is in the console).", "Gone is gone, so nothing was put on it."]);
  });
  await check("a player's \"Whose turn\" list leaves out a creature hidden in the tracker or on the map; the GM's names everyone", async () => {
    const names = ["Mine", "Seen", "Tracker", "Token", "Owned"],
      made = names.map(name => w.actor({ name })),
      was = [globalThis.foundry, game.user, game.combat];
    const asked = [];
    globalThis.foundry = { ...foundry, applications: { api: { DialogV2: { input: async o => (asked.push(o.content), null) } } } };
    const contents = made.map((actor, i) => ({
      id: `c${i}`,
      name: names[i],
      actor,
      hidden: i === 2 || i === 4,
      token: { name: names[i], hidden: i === 3 },
      isOwner: i === 0 || i === 4,
    }));
    const list = async (isGM, current) => {
      game.user = { ...was[1], isGM };
      for (const [i, a] of made.entries()) Object.defineProperty(a, "isOwner", { value: isGM || i === 0 || i === 4, configurable: true });
      game.combat = { combatant: contents[current], combatants: { contents } };
      await T.openTool({ tokens: [made[0]] });
      const select = asked.at(-1).match(/<select name="origin"[^>]*>(.*?)<\/select>/s)[1];
      return [...select.matchAll(/<option value="(\w+)"\s*(selected)?[^>]*>([^<]*)/g)].map(m => m[3] + (m[2] ? "*" : ""));
    };
    try {
      assert.deepEqual(await list(false, 2), ["Mine", "Seen", "Owned"]);
      assert.deepEqual(await list(false, 3), ["Mine", "Seen", "Owned"]);
      assert.deepEqual(await list(false, 1), ["Mine", "Seen*", "Owned"]);
      assert.deepEqual(await list(true, 2), ["Mine", "Seen", "Tracker*", "Token", "Owned"]);
    } finally {
      [globalThis.foundry, game.user, game.combat] = was;
    }
  });
  /* three creatures in order 0, 1, 2; the condition is put on in `now`'s turn and ends at the start (or the end) of `owner`'s next turn */
  await check("a round ends on the right creature's next turn, whoever's turn it was put on in", async () => {
    const wrong = [];
    for (const now of [0, 1, 2])
      for (const bearer of [0, 1, 2])
        for (const caster of [null, 0, 1, 2])
          for (const expiry of ["turn-start", "turn-end"]) {
            const list = [w.actor({}), w.actor({}), w.actor({})],
              combat = w.fight(...list);
            combat.turn = now;
            const owner = caster ?? bearer,
              eff = await T.putTimed(list[bearer], {
                slug: "clumsy",
                duration: { value: 1, unit: "rounds", expiry },
                origin: caster == null || caster === bearer ? null : list[caster],
              });
            let turns = 0;
            while (!eff.isExpired && turns < 12) {
              combat.next();
              turns++;
            }
            const wait = (owner - now + 3) % 3 || 3,
              want = expiry === "turn-start" ? wait : wait + 1;
            if (turns !== want) wrong.push(`${expiry} now ${now} bearer ${bearer} caster ${caster}: ${turns}, not ${want}`);
          }
    w.peace();
    assert.deepEqual(wrong, []);
  });

  /* ---------- what a save puts on ---------- */
  const SS = await from("spellsaves.mjs");
  const LOW = await from("lowering.mjs");
  LOW.loweringHooks();
  const cond = (slug, value) => `@UUID[Compendium.pf2e.conditionitems.Item.${slug}]{${slug[0].toUpperCase()}${slug.slice(1)}${value ? ` ${value}` : ""}}`;
  const fear = (failure, more = {}) => {
    const s = spell({ save: { statistic: "will", basic: false }, ...more });
    s.system.description = {
      value: `<p>The target saves.</p><p><strong>Success</strong> The target is unaffected.</p><p><strong>Failure</strong> ${failure}</p><p><strong>Critical Failure</strong> ${failure}</p>`,
    };
    return s;
  };
  const saves = async (who, s, degree, key, more = {}) => {
    const m = await post(who, s, { type: "saving-throw", outcome: DEGREES[degree] });
    await later(() => SS.onSpellSave(who.token, { dc: 20, stat: "will", degree, origin: s.uuid, card: m.id, key: key ?? m.id, ...more }, m, "save"));
    await idle();
    return m;
  };
  const brave = async () => {
    const a = w.actor({});
    await a.createEmbeddedDocuments("Item", [
      {
        type: "feat",
        name: "Bravery",
        system: {
          actionType: { value: "passive" },
          description: { value: "<p>Anytime you gain the frightened condition, reduce its value by 1.</p>" },
        },
      },
    ]);
    return a;
  };
  await check("a condition that arrives lower (Bravery): the card has the value it arrived at, and the Undo takes it off", async () => {
    const a = await brave(),
      s = fear(`The target is ${cond("frightened", 2)}.`);
    const m = await saves(a, s, 1);
    assert.equal(conds(a), "frightened 1");
    assert.equal(m.flags[ID].spellSaves.save.rows.find(r => r.cond === "frightened").value, 1);
    await SS.undoSpellSaves(m, "save");
    assert.equal(conds(a), "");
    await saves(a, fear(`The target is ${cond("frightened", 3)}.`), 1); /* raised: 0, then 2 */
    assert.equal(conds(a), "frightened 2");
  });
  await check("a lasting condition goes on beside a short one, and stays when the short one ends", async () => {
    const a = w.actor({});
    await T.putTimed(a, { slug: "drained", value: 2, duration: { value: 1, unit: "rounds", expiry: "turn-start" } });
    const s = fear(`The target is ${cond("drained", 1)}.`);
    const m = await saves(a, s, 1);
    assert.equal(conds(a), "drained 1, drained 2");
    await a.deleteEmbeddedDocuments("Item", [a.itemTypes.effect[0].id]);
    assert.equal(conds(a), "drained 1");
    await SS.undoSpellSaves(m, "save");
    assert.equal(conds(a), "");
  });

  await check("a build-up raises the timed copy it has, with its time, and the Undo lowers it again", async () => {
    const a = w.actor({}),
      s = fear(`The target is ${cond("drained", 1)} for 1 minute (or its drained value increases by 1, to a maximum of drained 3).`);
    await saves(a, s, 1);
    assert.equal(conds(a), "drained 1");
    s.system.description.value = s.system.description.value.replaceAll(" for 1 minute", "");
    const m = await saves(a, s, 1);
    assert.deepEqual([conds(a), a.itemTypes.effect.length], ["drained 2", 1]);
    await SS.undoSpellSaves(m, "save");
    assert.equal(conds(a), "drained 1");
    await saves(a, s, 1);
    await a.deleteEmbeddedDocuments("Item", [a.itemTypes.effect[0].id]); /* its time is up */
    assert.equal(conds(a), "");
  });
  await check("a creature's own ability set off by a blow: a round counts on the attacker's turns", async () => {
    const TR = await from("triggers.mjs");
    const foe = w.actor({ type: "npc", name: "Tester", hp: 50, max: 50 }),
      me = w.actor({}),
      combat = w.fight(foe, me);
    await foe.createEmbeddedDocuments("Item", [
      { type: "action", name: "Test Weakness", system: { actionType: { value: "passive" }, description: { value: `<p>When the tester takes fire damage, it becomes ${cond("slowed", 1)} for 1 round.</p>` } } },
    ]);
    combat.turn = 1; /* the attacker's turn */
    const m = await foe.applyDamage({ damage: 5, from: me.uuid });
    await m.update({ [`flags.${ID}.dealt`]: { types: ["fire"], perType: { fire: 5 }, total: 5 } });
    await later(() => TR.onDamageTaken(m));
    await idle();
    const e = foe.itemTypes.effect[0];
    assert.equal(conds(foe), "slowed 1");
    combat.next(); /* its own turn: still slowed */
    assert.equal(e.isExpired, false);
    combat.next();
    assert.equal(e.isExpired, true);
    w.peace();
  });

  /* ---------- counteracting ---------- */
  const CT = await from("counteract.mjs"),
    CL = await from("counteractlogic.mjs"),
    SL = await from("spellsavelogic.mjs");
  const clear = CL.readCounteract("<p>You attempt to counteract a single effect imposing the confused, controlled, fleeing, frightened, paralyzed, slowed, or stupefied condition on the target. If you fail but would have succeeded were its rank 2 lower, instead suppress the effect until the beginning of your next turn.</p>", { rank: 4, kind: "spell" });
  /* a counteract card ready for its roll */
  const counter = async (caster, target, read, pick = o => o) => {
    const m = await ChatMessage.implementation.create({ actor: caster, speaker: { token: caster.token.id }, flags: {} });
    const options = pick(CT.optionsOn(target, read)).map(o => ({ key: o.key, label: o.label, src: o.src }));
    await m.update({
      [`flags.${ID}.counter`]: { source: "Test Counter", caster: caster.uuid, read, actor: target.uuid, target: target.token.uuid, targetName: target.name, mine: 4, magic: true, options, picked: options.map(o => o.key), state: "roll" },
    });
    return m;
  };
  const befuddle = () => fear(`The target is ${cond("clumsy", 2)}, ${cond("stupefied", 2)} and ${cond("confused")}.`, { duration: { value: "1 minute" } });
  await check("counteracting ends the whole spell: one choice that names all it gave, and the Undo gives it all back", async () => {
    const [me, foe, s] = [w.actor({}), w.actor({}), befuddle()];
    await saves(foe, s, 1);
    assert.equal(conds(foe), "clumsy 2, confused, stupefied 2");
    const options = CT.optionsOn(foe, clear);
    assert.deepEqual(options.map(o => o.label), ["Clumsy 2, Stupefied 2 and Confused"]);
    const m = await counter(me, foe, clear);
    await CT.resolveCounter(m, { total: 35, die: 15 });
    assert.equal(conds(foe), "");
    await CT.undoCounter(m);
    assert.equal(conds(foe), "clumsy 2, confused, stupefied 2");
  });
  await check("counteracting ends one spell, not another one's condition", async () => {
    const [me, foe] = [w.actor({}), w.actor({})];
    await saves(foe, befuddle(), 1);
    await saves(foe, fear(`The target is ${cond("frightened", 2)}.`), 1);
    assert.equal(CT.optionsOn(foe, clear).length, 2);
    const m = await counter(me, foe, clear, o => o.filter(x => x.label.startsWith("Clumsy")));
    await CT.resolveCounter(m, { total: 35, die: 15 });
    assert.equal(conds(foe), "frightened 2");
  });
  await check("a counteract card from before 0.14.3 still finds what it named", async () => {
    const [me, foe, s] = [w.actor({}), w.actor({}), befuddle()];
    await saves(foe, s, 1);
    const m = await counter(me, foe, clear);
    const old = foe.itemTypes.effect.slice(0, 2).map(e => e.id);
    await m.update({ [`flags.${ID}.counter.picked`]: old, [`flags.${ID}.counter.options`]: old.map(key => ({ key, label: "Clumsy" })) });
    await CT.resolveCounter(m, { total: 35, die: 15 });
    assert.deepEqual([conds(foe), m.flags[ID].counter.rows.length], ["", 1]);
  });
  await check("a late Undo of a counteract doesn't bring back a condition that ran out after its suppression", async () => {
    const [me, foe] = [w.actor({}), w.actor({})],
      combat = w.fight(me, foe);
    await saves(foe, befuddle(), 1);
    const m = await counter(me, foe, { ...clear, suppress: true });
    const options = CT.optionsOn(foe, clear);
    assert.equal(options.length, 1);
    await foe.update({ "flags.x": 1 });
    /* fails by its rank alone: a failure (total under the DC) counteracts only a lower rank; mine 4 against rank 4 */
    const rec = m.flags[ID].counter;
    await m.update({ [`flags.${ID}.counter`]: { ...rec, mine: options[0].rank - 1 } });
    await CT.resolveCounter(m, { total: 12, die: 10 });
    assert.equal(m.flags[ID].counter.rows[0].state, "suppressed");
    assert.equal(conds(foe), "");
    await CT.liftSuppression(foe, foe.flags[ID].suppressed[0].id);
    assert.equal(conds(foe), "clumsy 2, confused, stupefied 2");
    await foe.deleteEmbeddedDocuments("Item", foe.itemTypes.effect.map(e => e.id)); /* its time runs out */
    assert.equal(conds(foe), "");
    await CT.undoCounter(m);
    assert.equal(conds(foe), "");
    void combat;
    w.peace();
  });

  /* ---------- one ability used twice within minutes ---------- */
  await check("one ability used twice in a few minutes: each use has its own damage roll; one use shares it", async () => {
    const DR = CONFIG.Dice.rolls[0],
      rolled = [7, 13, 21];
    /* PF2e's enricher and the page, as far as this reads them */
    foundry.applications = { ...foundry.applications, ux: { TextEditor: { implementation: { enrichHTML: async t => t } } } };
    globalThis.document = {
      createElement: () => ({ querySelectorAll() { return [...this.innerHTML.matchAll(/@Damage\[(\d+d\d+)/g)].map(m => ({ dataset: { formula: m[1] } })); } }),
    };
    const old = DR.prototype.evaluate;
    DR.prototype.evaluate = async function () {
      Object.defineProperty(this, "total", { value: rolled.shift(), configurable: true, writable: true });
      return this;
    };
    try {
      const [me, a, b] = [w.actor({ type: "npc" }), big(), big()];
      const breath = w.know({
        uuid: "Item.breath",
        type: "action",
        name: "Test Breath",
        actor: me,
        system: { traits: { value: [] }, description: { value: "<p>Each creature attempts a @Check[reflex|dc:20] save.</p><p><strong>Failure</strong> The creature takes @Damage[4d6[fire]] damage.</p>" } },
      });
      const use = () => ChatMessage.implementation.create({ actor: me, item: breath, speaker: { token: me.token.id }, flags: { pf2e: { origin: { type: "action", uuid: breath.uuid } } } });
      await use();
      await saves(a, breath, 1);
      await saves(b, breath, 1);
      assert.deepEqual([hp(a), hp(b)], [93, 93]);
      await use();
      await saves(a, breath, 1);
      await saves(b, breath, 1);
      assert.deepEqual([hp(a), hp(b)], [80, 80]);
    } finally {
      DR.prototype.evaluate = old;
    }
  });

  /* ---------- the readers, on PF2e's own words ---------- */
  await check("a condition twice in one result, each with its own time: both go on, and the lasting one stays (Spiritual Epidemic)", async () => {
    const foe = w.actor({});
    const m = await saves(foe, fear(`The target is ${cond("enfeebled", 3)} for 1 minute and ${cond("enfeebled", 2)} permanently.`), 1);
    assert.equal(conds(foe), "enfeebled 2, enfeebled 3");
    const short = foe.itemTypes.effect.find(e => e.system.duration.unit !== "unlimited");
    await foe.deleteEmbeddedDocuments("Item", [short.id]);
    assert.equal(conds(foe), "enfeebled 2");
    await SS.undoSpellSaves(m, "save");
    assert.equal(conds(foe), "");
  });
  const failure = (words, opts) => SL.readResults(`<p><strong>Failure</strong> ${words}</p>`, opts)[1].conds;
  await check("a time said before the condition is its time (Entrancing Eyes)", () => {
    const got = failure(`Until the end of its next turn, the target is ${cond("stupefied", 2)} and ${cond("fascinated")}.`, { durationText: "1 minute" });
    assert.deepEqual(got.map(c => [c.slug, c.duration.expiry, c.duration.whose]), [["stupefied", "turn-end", "self"], ["fascinated", "turn-end", "self"]]);
  });
  await check("prone isn't timed by the condition named after it", () => {
    const got = failure(`The creature is knocked prone and ${cond("clumsy", 2)} for 1 round.`);
    assert.deepEqual(got.map(c => [c.slug, c.duration?.value ?? null]), [["prone", null], ["clumsy", 1]]);
  });
  await check("an Escape written as PF2e's action link is read (Crushing Ground)", () => {
    const got = failure(`The target is ${cond("immobilized")}. It can attempt to [[/act escape]] against your spell DC.`, { durationText: "1 minute" });
    assert.deepEqual(got[0].escape, { dc: "save" });
  });
  await check("counteract words: paralysis, a fear effect, and rules that aren't an attempt", () => {
    const slugs = (t, kind = "spell") => CL.readCounteract(`<p>${t}</p>`, { kind, rank: 3 });
    assert.deepEqual(slugs("The salve attempts to counteract the paralysis (counteract rank 3rd, counteract modifier +22).", "consumable").slugs, ["paralyzed"]);
    assert.deepEqual(slugs("You can attempt to counteract a single fear effect that the target suffers from.").traits, ["fear"]);
    assert.equal(slugs("Attempts made by allies to counteract illusions or to save against confusion effects are attempted at mythic proficiency.", "equipment"), null);
  });
  const LL = await from("lowerlogic.mjs");
  await check("what a use lowers, and on whom", () => {
    const use = t => LL.readUse(`<p>${t}</p>`).rows.map(r => `${r.who}${r.orSelf ? " or self" : ""}${r.feet ? ` ${r.feet}` : ""}: ${r.slugs.join(", ")} ${r.by}`);
    assert.deepEqual(
      [
        "You reduce the value of your drained condition by 1, and gain a +1 circumstance bonus to saving throws against that creature's spells for 1 minute.",
        "Reduce the frightened and stupefied condition values of adjacent allies by 1, and increase your frightened and stupefied condition values by the same amount.",
        "When used on yourself or a creature within your reach, that target reduces the value of its frightened condition by 1.",
        "The creature can use an Interact action to acclimate and remove the dazzled condition.",
        "You can't remove the slowed condition from deterioration through any other means.",
        "You gain a +2 circumstance bonus to saving throws against effects that inflict the sickened condition or to remove the sickened condition.",
        "You are reduced to 1 Hit Point, gain temporary Hit Points equal to your level for 1 round, and increase your wounded value by 1.",
        "You remove the frightened condition.",
      ].map(t => use(t).join(" / ")),
      ["self: drained 1", "allies 5: frightened, stupefied 1", "target or self: frightened 1", "", "", "", "", "self: frightened Infinity"]
    );
  });

  await check("no error reached the GM", () => assert.deepEqual(w.errors, []));
  if (failed.length) throw new Error(`${failed.length} of ${n + failed.length} feature checks failed:\n- ${failed.join("\n- ")}`);
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const other = process.argv[2] ? pathToFileURL(`${process.argv[2].replace(/\/$/, "")}/`).href : undefined;
  featureTests(other).then(
    n => {
      console.log(`features: ${n} checks passed`);
      process.exit(0);
    },
    e => {
      console.error(e.message);
      process.exit(1);
    }
  );
}
