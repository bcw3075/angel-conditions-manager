/* The sweep of 0.14.11, part F, run in the stand-in world: Undo when a token or a card is gone, two creatures with one name, a second GM's
   page, frightened when turns are ended fast, a familiar's Retch, First Aid lost to a flat check, a recovery check rolled again, basic
   actions by degree with a reroll and the Undo. Each expected answer is worked out from the rules. `node tools/test/sweep-f.mjs <repo>`
   runs the checks against another copy of the module (0.14.10 fails most of them). */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { world } from "./world.mjs";

const ID = "angel-conditions-manager",
  DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

export async function sweepF(root = new URL("../../", import.meta.url).href) {
  const from = f => import(new URL(`scripts/${f}`, root).href);
  const w = world();
  CONFIG.sounds = { dice: "" };
  game.i18n.localize = k => k;
  canvas.scene = { tokens: [] };
  foundry.data.operators.ForcedDeletion ??= class {};
  game.settings.settings = new Map();
  game.settings.get = (m, k) =>
    k === "automation.actorsDeadAtZero"
      ? (w.deadRule ?? "both")
      : k === "metagame_tokenSetsNameVisibility"
        ? !!w.nameRule
        : k === "gmWrote" || /Was$/.test(k)
          ? {}
          : true;
  Object.defineProperty(w.Actor.prototype, "hitPoints", {
    configurable: true,
    get() {
      return this.system.attributes.hp;
    },
  });
  Object.defineProperty(w.Actor.prototype, "signature", {
    configurable: true,
    get() {
      return this.id;
    },
  });
  const plainCondition = game.pf2e.ConditionManager.getCondition;
  game.pf2e.ConditionManager.getCondition = s => Object.assign(plainCondition(s), { uuid: `Compendium.pf2e.conditionitems.Item.${s}` });
  const { later, askHooks } = await from("shared.mjs");
  askHooks();
  const A = await from("after.mjs"),
    HB = await from("hitboons.mjs"),
    SS = await from("spellsaves.mjs"),
    SD = await from("spelldamage.mjs"),
    D = await from("dying.mjs"),
    AL = await from("afterlogic.mjs"),
    R = await from("relief.mjs"),
    TR = await from("triggers.mjs"),
    FL = await from("flat.mjs"),
    H = await from("helps.mjs"),
    T = await from("turns.mjs"),
    S = await from("sources.mjs"),
    DC = await from("dcs.mjs"),
    MV = await from("maneuvers.mjs"),
    ML = await from("maneuverlogic.mjs");
  const said = [];
  ui.notifications.warn = m => said.push(m);
  const idle = async (n = 12) => {
    for (let i = 0; i < n; i++) {
      await new Promise(r => setTimeout(r, 1));
      await later(() => null, "idle");
    }
  };
  const failed = [];
  let n = 0;
  const check = async (name, fn) => {
    said.length = 0;
    const quiet = [console.error, console.warn];
    console.error = console.warn = () => {};
    try {
      await fn();
      n++;
    } catch (e) {
      failed.push(`${name}: ${String(e.message).split("\n").slice(0, 12).join("\n  ")}`);
    } finally {
      [console.error, console.warn] = quiet;
      w.peace();
      w.nameRule = false;
      w.deadRule = null;
    }
  };
  const conds = a =>
    a.itemTypes.condition
      .map(c => `${c.slug}${c.value == null ? "" : ` ${c.value}`}`)
      .sort()
      .join(", ");
  const card = (actor, flags, extra = {}) =>
    ChatMessage.implementation.create({
      actor,
      token: actor?.token,
      speaker: { actor: actor?.id, token: actor?.token?.id },
      flags,
      ...extra,
    });
  const demoralize = (who, target, outcome) =>
    card(who, {
      pf2e: {
        context: { type: "skill-check", outcome, options: ["action:demoralize"], target: { actor: target.uuid, token: target.token.uuid } },
      },
    });
  const without = async (uuids, fn) => {
    const f = globalThis.fromUuid,
      s = globalThis.fromUuidSync;
    globalThis.fromUuid = async u => (uuids.includes(u) ? null : f(u));
    globalThis.fromUuidSync = u => (uuids.includes(u) ? null : s(u));
    try {
      return await fn();
    } finally {
      globalThis.fromUuid = f;
      globalThis.fromUuidSync = s;
    }
  };
  const effect = (name, id, slug = null) => ({
    _id: id,
    type: "effect",
    name,
    flags: {},
    system: { slug, duration: { value: 10, unit: "minutes", expiry: "turn-start" }, rules: [], description: { value: "" } },
  });

  await check("sf-1 two bandits with one name Demoralize one hero: the second counts too", async () => {
    const pc = w.actor({ name: "Hero" }),
      b1 = w.actor({ name: "Bandit", type: "npc" }),
      b2 = w.actor({ name: "Bandit", type: "npc" });
    const m1 = await demoralize(b1, pc, "failure");
    await A.handleAfter(m1, "demoralize");
    const m2 = await demoralize(b2, pc, "success");
    await A.handleAfter(m2, "demoralize");
    assert.equal(m1.flags[ID].after.rows[0].state, "on");
    assert.deepEqual([m2.flags[ID].after.rows[0].state, pc.getCondition("frightened")?.value ?? 0], ["on", 1]);
  });
  await check("sf-23 0.14.14: a deafened hero isn't frightened by a Demoralize, unless it is a glare", async () => {
    for (const [glare, want] of [
      [false, 0],
      [true, 1],
    ]) {
      const pc = w.actor({ name: "Hero" }),
        b = w.actor({ name: "Bandit" });
      pc.attributes.immunities = pc.system.attributes.immunities = [{ type: "auditory" }];
      if (glare) b.items.set("ig", { id: "ig", _id: "ig", type: "feat", slug: "intimidating-glare", name: "Intimidating Glare", system: { description: { value: "" } } });
      const m = await demoralize(b, pc, "success");
      await A.handleAfter(m, "demoralize");
      assert.equal(pc.getCondition("frightened")?.value ?? 0, want, `glare ${glare}`);
    }
  });
  await check("sf-24 0.14.14: a Demoralize immunity that has run out but stays on the sheet blocks nothing", async () => {
    const pc = w.actor({ name: "Hero" }),
      b = w.actor({ name: "Bandit" });
    await A.handleAfter(await demoralize(b, pc, "failure"), "demoralize");
    assert.equal((await demoralize(b, pc, "success").then(async m => (await A.handleAfter(m, "demoralize"), m))).flags[ID].after.rows[0].state, "before");
    for (const e of pc.itemTypes.effect) Object.defineProperty(e, "isExpired", { value: true, configurable: true });
    const m = await demoralize(b, pc, "success");
    await A.handleAfter(m, "demoralize");
    assert.deepEqual([m.flags[ID].after.rows[0].state, pc.getCondition("frightened")?.value ?? 0], ["on", 1]);
  });
  await check("sf-1b control: two bandits with different names", async () => {
    const pc = w.actor({ name: "Hero" }),
      b1 = w.actor({ name: "Bandit A", type: "npc" }),
      b2 = w.actor({ name: "Bandit B", type: "npc" });
    await A.handleAfter(await demoralize(b1, pc, "failure"), "demoralize");
    const m2 = await demoralize(b2, pc, "success");
    await A.handleAfter(m2, "demoralize");
    assert.equal(pc.getCondition("frightened")?.value, 1);
  });
  await check("sf-2 after-effects' Undo with the token off the scene: undone for real, or not marked undone", async () => {
    const pc = w.actor({ name: "Hero" }),
      b = w.actor({ name: "Goblin", type: "npc" });
    const m = await demoralize(b, pc, "success");
    await A.handleAfter(m, "demoralize");
    assert.equal(pc.getCondition("frightened")?.value, 1);
    await without([pc.token.uuid], () => A.undoAfter(m));
    const left = pc.itemTypes.effect.length + (pc.getCondition("frightened") ? 1 : 0);
    assert.ok(
      left === 0 || !m.flags[ID].after.undone,
      `marked undone: ${m.flags[ID].after.undone}, still on the hero: ${left} (frightened, immunity)`
    );
  });
  await check("sf-2b hit boon's Undo, the same", async () => {
    const pc = w.actor({ name: "Hero" });
    const [e] = await pc.createEmbeddedDocuments("Item", [effect("Boon", null)]);
    const m = await card(pc, {
      [ID]: { hitBoon: { rows: [{ token: pc.token.uuid, actor: pc.uuid, effect: e.id, state: "on" }], undone: false } },
    });
    await without([pc.token.uuid], () => HB.undoHitBoon(m));
    assert.ok(!pc.items.has(e.id) || !m.flags[ID].hitBoon.undone, "marked undone, the effect is still on");
  });
  await check("sf-2c relief's Undo with the token gone tells the GM or works", async () => {
    const pc = w.actor({ name: "Hero" });
    const m = await card(pc, {
      [ID]: { relief: { state: "done", token: pc.token.uuid, slug: "restoration", changes: [], undone: false } },
    });
    const r = await without([pc.token.uuid], () => R.undoRelief(m));
    assert.ok(r || said.length, "nothing done, nothing said");
  });
  await check("sf-3 spell damage's Undo when the damage-taken card was deleted: not 'undone' with the hit points still gone", async () => {
    const g = w.actor({ name: "Goblin", type: "npc", hp: 20 });
    const taken = await g.applyDamage({ damage: 8 });
    const m = await card(g, {
      [ID]: {
        spellDamage: {
          rows: { [g.token.id]: { state: "applied", taken: taken.id, actor: g.uuid, token: g.token.id, name: "Goblin" } },
          undone: false,
        },
      },
    });
    await taken.delete();
    await SD.undoSpellDamage(m);
    assert.ok(
      g.system.attributes.hp.value === 20 || !m.flags[ID].spellDamage.undone || said.length,
      `HP ${g.system.attributes.hp.value} of 20, undone: ${m.flags[ID].spellDamage.undone}, said: ${said.length}`
    );
  });
  await check("sf-4 a save's effect Undone after a later cast replaced it: no second, older copy", async () => {
    const g = w.actor({ name: "Goblin", type: "npc" });
    const old = effect("Spell Effect: X", "older", "x");
    const [now] = await g.createEmbeddedDocuments("Item", [effect("Spell Effect: X", null, "x")]);
    const m = await card(g, {
      [ID]: { spellSaves: { save: { rows: [{ state: "effect", actor: g.uuid, effect: "gone-already", old: [old] }], undone: false } } },
    });
    await SS.undoSpellSaves(m, "save");
    assert.deepEqual(
      g.itemTypes.effect.map(e => e.id),
      [now.id]
    );
  });
  await check("sf-5 an ability's Undo leaves a condition that has changed since", async () => {
    const g = w.actor({ name: "Goblin", type: "npc" });
    const f = await g.increaseCondition("frightened", { value: 3 });
    const m = await card(g, {
      [ID]: { trigger: { rows: [], actor: g.uuid, undo: { made: [], conds: [{ id: f.id, slug: "frightened", was: 2 }] }, undone: false } },
    });
    await f.update({ "system.value.value": 1 }); /* two turns later */
    await TR.undoTrigger(m);
    assert.equal(g.getCondition("frightened").value, 1);
  });
  await check("sf-6 name rule on: players don't read a creature's hidden name on after-effect and buff lines", async () => {
    w.nameRule = true;
    const pc = w.actor({ name: "Hero" }),
      g = w.actor({ name: "Secret Assassin", type: "npc" });
    g.token.playersCanSeeName = false;
    const m = await demoralize(pc, g, "success");
    await A.handleAfter(m, "demoralize");
    const pub = AL.afterWords(m.flags[ID].after.rows, { gm: false }).join(" ");
    assert.ok(!pub.includes("Secret Assassin"), `players read: ${pub}`);
  });
  /* PF2e's own dead mark, from actor/base.ts _onUpdate and encounter/combatant.ts toggleDefeated, with the server a few ms away */
  const pf2eDead = (a, c, reds) => {
    const wire = () => new Promise(r => setTimeout(r, 15));
    let ae = null;
    Object.defineProperty(a, "dead", { get: () => !!ae, set() {}, configurable: true });
    const server = { ae: null };
    a.toggleStatusEffect = async (s, { active } = {}) => {
      if (ae) {
        if (active) return true;
        const id = ae;
        await wire();
        if (server.ae !== id) {
          reds.push(`ActiveEffect "${id}" does not exist!`);
          throw new Error(reds.at(-1));
        }
        server.ae = ae = null;
        return false;
      }
      if (active === false) return;
      await wire();
      server.ae = ae = "ae" + Math.random().toString(36).slice(2, 6);
      return true;
    };
    c.toggleDefeated = async ({ to = !c.isDefeated } = {}) => {
      if (to === c.isDefeated) return;
      await wire();
      c.isDefeated = to;
      await a.toggleStatusEffect("dead", { overlay: true });
    };
    c.update = async ch => {
      await wire();
      if ("defeated" in ch) c.isDefeated = ch.defeated;
    };
    const up = a.update.bind(a);
    a.update = async (ch, o) => {
      const r = await up(ch, o);
      const v = ch["system.attributes.hp.value"];
      if (v > 0 && a.dead) c.toggleDefeated({ to: false }).catch(() => {});
      return r;
    };
  };
  for (const [started, rule] of [
    [true, "both"],
    [true, "neither"],
    [false, "both"],
  ])
    await check(
      `sf-7 a monster's Ferocity in a fight that is ${started ? "running" : "set up, not begun"}, PF2e's dead at 0 "${rule}": alive, no red error`,
      async () => {
        w.deadRule = rule;
        const o = w.actor({ name: "Orc", type: "npc", hp: 0 }),
          x = w.actor({ name: "Hero" });
        o.items.set("fer", {
          id: "fer",
          type: "action",
          name: "Ferocity",
          system: {
            slug: "ferocity",
            actionType: { value: "reaction" },
            description: {
              value:
                "<p><strong>Trigger</strong> The monster is reduced to 0 HP.</p><p><strong>Effect</strong> The monster avoids being knocked out and remains at 1 HP, but its wounded value increases by 1. When it is wounded 3, it can no longer use this ability.</p>",
            },
          },
        });
        const f = w.fight(x, o);
        f.started = started;
        const c = f.turns[1],
          reds = [];
        pf2eDead(o, c, reds);
        await c.toggleDefeated({ to: true });
        await D.enemyDown(o, { dropped: true }).catch(() => {});
        await new Promise(r => setTimeout(r, 120));
        assert.deepEqual(
          { hp: o.system.attributes.hp.value, dead: o.dead, defeated: c.isDefeated, reds: reds.length },
          { hp: 1, dead: false, defeated: false, reds: 0 }
        );
      }
    );
  await check("sf-8 a nonlethal blow in a fight not begun: knocked out, not left marked defeated", async () => {
    const o = w.actor({ name: "Goblin", type: "npc", hp: 0 }),
      f = w.fight(w.actor({ name: "Hero" }), o);
    f.started = false;
    const c = f.turns[1];
    pf2eDead(o, c, []);
    await c.toggleDefeated({ to: true });
    await D.enemyDown(o, { dropped: true, nonlethal: true });
    await new Promise(r => setTimeout(r, 60));
    assert.deepEqual([o.hasCondition("unconscious"), c.isDefeated, o.dead], [true, false, false]);
  });
  await check("sf-9 the hero has a token on another scene the GM is looking at: still in the fight when knocked out", async () => {
    const h = w.actor({ name: "Hero", hp: 0 }),
      g = w.actor({ name: "Goblin", type: "npc" }),
      f = w.fight(g, h),
      t = h.token;
    h.token = null;
    h.getActiveTokens = () => [{ id: "other", uuid: "Token.other", name: "Hero", actor: h, hidden: false }];
    await D.knockout(h, { dropped: true, origin: g.uuid });
    assert.ok(
      f.turns[1].initiative !== 19,
      `initiative stays ${f.turns[1].initiative} (the rules: just before the goblin's ${f.turns[0].initiative})`
    );
    void t;
  });
  await check("sf-9b control: the GM looks at the fight", async () => {
    const h = w.actor({ name: "Hero", hp: 0 }),
      g = w.actor({ name: "Goblin", type: "npc" }),
      f = w.fight(g, h);
    await D.knockout(h, { dropped: true, origin: g.uuid });
    assert.ok(f.turns.find(c => c.actor === h).initiative > 19);
  });
  for (const active of [true, false])
    await check(
      `sf-10 Void on ${active ? "the active GM's page (control)" : "a second GM page"}: the counteract the check held back is done`,
      async () => {
        const me = w.actor({ name: "Cleric" }),
          ally = w.actor({ name: "Fighter" });
        await ally.increaseCondition("blinded");
        const text = `Attempt to counteract an effect of your choice imposing one of these conditions on the target: @UUID[Compendium.pf2e.conditionitems.Item.Blinded]{Blinded} or @UUID[Compendium.pf2e.conditionitems.Item.Dazzled]{Dazzled}.`;
        const item = w.know({
          uuid: me.uuid + ".Item.sb" + active,
          actor: me,
          type: "spell",
          name: "Sound Body",
          slug: "sound-body",
          rank: 1,
          system: {
            slug: "sound-body",
            description: { value: text },
            traits: { value: [] },
            duration: { value: "" },
            target: { value: "1 willing creature" },
          },
        });
        const m = await card(
          me,
          {
            pf2e: {
              casting: {},
              origin: { type: "spell", castRank: 1, uuid: item.uuid, rollOptions: ["origin:action:slug:cast-a-spell"] },
            },
            [ID]: { targets: [ally.token.uuid], flat: { blocked: [ally.token.uuid], secret: [], lost: false } },
          },
          { item }
        );
        const f = await card(null, {
          [ID]: {
            handled: true,
            flatCard: { source: m.id, kind: "cast", rows: [{ kind: "target", ok: false, token: ally.token.uuid, why: "concealed" }] },
          },
        });
        const was = game.users.activeGM;
        if (!active) game.users.activeGM = { id: "gm2", isGM: true };
        try {
          await FL.voidFlat(f, 0);
          await idle();
        } finally {
          game.users.activeGM = was;
        }
        if (!active) {
          /* the second page only asks: the active GM's page hears it and answers */
          const asked = w.cards("ask").at(-1);
          assert.equal(asked?.flags[ID].ask.what, "voidFlat");
          Hooks.call("createChatMessage", asked, {}, "gm");
          await idle();
        }
        assert.ok(
          m.flags[ID].counter,
          `void: ${f.flags[ID].flatCard.rows[0].void}, blocked now: ${m.flags[ID].flat.blocked.length}, no counteract, nothing said`
        );
      }
    );
  await check("sf-11 a stunned card's Undo twice, and an Undo clicked twice at once, act once", async () => {
    const pc = w.actor({ name: "Hero" }),
      b = w.actor({ name: "Goblin", type: "npc" });
    const m = await demoralize(b, pc, "success");
    await A.handleAfter(m, "demoralize");
    const r = await Promise.all([later(() => A.undoAfter(m)), later(() => A.undoAfter(m))]);
    assert.deepEqual(r, [true, false]);
  });
  await check("sf-12 four Goblin Warriors: one's death and its Undo touch no other", async () => {
    const gs = [1, 2, 3, 4].map(() => w.actor({ name: "Goblin Warrior", type: "npc", hp: 6, max: 6 }));
    w.fight(w.actor({}), ...gs);
    gs[1].system.attributes.hp.value = 0;
    const m = await D.enemyDown(gs[1], { dropped: true });
    assert.deepEqual(
      gs.map(g => g.dead),
      [false, true, false, false]
    );
    await D.undoDying(m);
    assert.deepEqual(
      gs.map(g => g.dead),
      [false, false, false, false]
    );
  });

  await check("sf-21 a fight nobody ended on another scene doesn't lend its token to the hero in view", async () => {
    const { tokenOf } = await from("shared.mjs");
    const h = w.actor({ name: "Hero" }),
      here = { id: "here", uuid: "Token.here", actor: h },
      old = { id: "old", uuid: "Token.old", actor: h };
    h.token = null;
    h.getActiveTokens = () => [here];
    const fight = (token, modifiedTime) => ({ started: true, _stats: { modifiedTime }, combatants: [{ actor: h, token }] });
    game.combats = [fight(old, Date.now() - 864e5)];
    assert.equal(tokenOf(h).id, "here");
    game.combats = [fight(old, Date.now()), fight(here, Date.now())];
    assert.equal(tokenOf(h).id, "here");
    game.combats = [fight(old, Date.now())];
    assert.equal(tokenOf(h).id, "old");
  });
  /* ---------- with the module's own hooks on ---------- */
  T.turnHooks();
  DC.dcHooks();
  D.dyingHooks();
  Hooks.on("createChatMessage", m => {
    const k = FL.flatCardKind(m);
    if (k) later(() => FL.handleFlat(m, k));
  }); /* first, as in main.mjs */
  H.helpHooks();
  MV.maneuverHooks();
  const next = c => {
    const old = c.combatant,
      previous = { round: c.round, turn: c.turn, combatantId: old.id };
    c.next();
    c.previous = previous;
    c.getTimeDelta = () => 0;
    w.call("pf2e.endTurn", old, c, "gm");
  };
  for (const slow of [0, 30])
    await check(
      `sf-13 frightened goes down at the end of each of the creature's turns, the GM pressing Next Turn fast (the queue ${slow ? "busy" : "free"})`,
      async () => {
        const a = w.actor({}),
          c = w.fight(w.actor({ name: "First" }), a, w.actor({ name: "Last" }));
        await S.gainPlain(a, "frightened", 3);
        next(c);
        if (slow) later(() => new Promise(r => setTimeout(r, slow)), "something slow");
        next(c);
        if (!slow) await idle();
        next(c);
        await new Promise(r => setTimeout(r, 2 * slow));
        await idle();
        assert.equal(conds(a), "frightened 2");
        next(c);
        next(c);
        await idle();
        assert.equal(conds(a), "frightened 1");
      }
    );
  await check("sf-14 a sickened familiar gets its Retch reminder on its master's turn", async () => {
    const m = w.actor({ name: "Master" }),
      f = w.actor({ name: "Familiar", type: "familiar", player: true });
    m.familiar = f;
    const c = w.fight(m, w.actor({ name: "Last" })),
      s = await f.increaseCondition("sickened");
    await s.update({ [`flags.${ID}.dc`]: { dc: 15, stat: "fortitude", how: "retch" } });
    await idle();
    const before = w.messages.contents.length;
    w.call("pf2e.startTurn", c.turns[0], c, "gm");
    await idle();
    assert.ok(w.messages.contents.slice(before).some(x => x.flags[ID]?.dcCard?.kind === "remind"));
  });
  const die = v => {
    Roll.prototype.evaluate = async function () {
      this.total = v;
      this.dice = [{ total: v }];
      return this;
    };
  };
  const aid = async (healer, patient, outcome, more = {}) => {
    const m = await card(
      healer,
      {
        pf2e: {
          context: {
            type: "skill-check",
            outcome,
            traits: ["manipulate"],
            options: ["action:administer-first-aid", "action:administer-first-aid:stabilize"],
            target: { actor: patient.uuid, token: patient.token.uuid },
            ...more,
          },
        },
      },
      { item: null, content: "", rolls: [] }
    );
    await idle();
    return m;
  };
  const fallen = async () => {
    const p = w.actor({ name: "Patient" }),
      h = w.actor({ name: "Healer" });
    w.fight(h, p);
    await p.applyDamage({ damage: 25 });
    await idle();
    assert.match(conds(p), /dying 1/);
    return [p, h];
  };
  /* "If you're grabbed and attempt a manipulate action, you must succeed at a DC 5 flat check or the action is lost" */
  for (const [flat, outcome, want] of [
    [3, "success", /dying 1/],
    [3, "criticalFailure", /dying 1/],
    [12, "success", /^(?!.*dying)/],
    [12, "criticalFailure", /dying 2/],
  ])
    await check(`sf-15 a grabbed healer's First Aid (${outcome}), flat check ${flat}`, async () => {
      const [p, h] = await fallen();
      await h.increaseCondition("grabbed");
      die(flat);
      await aid(h, p, outcome);
      assert.match(conds(p), want);
    });
  await check("sf-16 First Aid rerolled with a hero point counts once", async () => {
    die(12);
    let [p, h] = await fallen();
    await aid(h, p, "criticalFailure");
    assert.match(conds(p), /dying 2/);
    await aid(h, p, "success", { isReroll: true });
    assert.equal(conds(p), "unconscious, wounded 1");
    w.peace();
    [p, h] = await fallen();
    await aid(h, p, "criticalFailure");
    await aid(h, p, "criticalFailure", { isReroll: true });
    assert.match(conds(p), /dying 2/);
  });
  await check("sf-17 the GM undoes a recovery check: the next one the same turn counts", async () => {
    const p = w.actor({ name: "Patient" }),
      c = w.fight(p, w.actor({ name: "Last" }));
    await p.applyDamage({ damage: 25 });
    await idle();
    const recovery = async outcome => {
      await card(
        p,
        { pf2e: { modifierName: "dying-recovery", context: { type: "flat-check", outcome, options: ["self:condition:dying:1"] } } },
        { content: "" }
      );
      await idle();
    };
    w.call("pf2e.startTurn", c.turns[0], c, "gm");
    await idle();
    await recovery("failure");
    assert.match(conds(p), /dying 2/);
    await D.undoDying(w.cards("dyingCard").at(-1));
    await idle();
    assert.match(conds(p), /dying 1/);
    await recovery("success");
    assert.doesNotMatch(conds(p), /dying/);
  });

  /* ---------- basic actions: a reroll ends as if only the second roll was made; the Undo ends as if none was ---------- */
  w.know({
    uuid: ML.DISARM,
    toObject: () => ({
      _id: "x",
      type: "effect",
      name: "Effect: Disarm (Success)",
      system: { rules: [], duration: { value: -1, unit: "unlimited" } },
    }),
  });
  const state = a =>
    [
      ...a.itemTypes.condition.map(x => x.slug + (x.value == null ? "" : ` ${x.value}`)),
      ...a.itemTypes.effect.map(e => `[${e.name}]`),
      `hp${a.system.attributes.hp.value}`,
    ]
      .sort()
      .join(", ");
  const act = async (a, t, action, d, old = null, stamp = null) => {
    if (old) await old.delete();
    const m = await card(a, {
      pf2e: {
        context: {
          type: "skill-check",
          outcome: DEGREES[d],
          options: [`action:${action}`],
          target: { token: t.token.uuid, actor: t.uuid },
          isReroll: !!old,
        },
      },
      ...(stamp ? { [ID]: { ...stamp } } : {}),
    });
    await later(() => (action === "demoralize" ? A.handleAfter(m, "demoralize") : MV.handleManeuver(m)));
    await idle();
    return m;
  };
  const undo = (m, action) => later(() => (action === "demoralize" ? A.undoAfter(m) : MV.undoManeuver(m))).then(idle);
  const pair = async action => {
    const h = w.actor({ name: "Hero" }),
      g = w.actor({ type: "npc", name: "Goblin", player: false }),
      f = w.fight(h, g);
    game.combats.contents = [f];
    const [s] = await g.createEmbeddedDocuments("Item", [
      { type: "weapon", name: "Dogslicer", system: { slug: null, equipped: { carryType: "held", handsHeld: 1 }, traits: { value: [] } } },
    ]);
    g.system.actions = [
      {
        type: "strike",
        slug: "dogslicer",
        label: "Dogslicer",
        item: {
          type: "melee",
          name: "Dogslicer",
          isMelee: true,
          system: { traits: { value: [] } },
          flags: { pf2e: { linkedWeapon: s.id } },
        },
      },
    ];
    g.changeCarryType = async (i, c) => i.update({ "system.equipped.carryType": c.carryType, "system.equipped.handsHeld": c.handsHeld });
    if (action === "escape") await act(g, h, "grapple", 2);
    return { h, g, s };
  };
  const all = q => [state(q.h), state(q.g), q.s.system.equipped.carryType].join(" | ");
  await check("sf-22 the Runner's hand-over \"maneuvers\": its monster's Grapple and Feint end as a hand-rolled one, every degree; nothing else on a stamped card does", async () => {
    const wrong = [];
    for (const action of ["grapple", "feint", "trip", "shove", "disarm", "escape"])
      for (let d = 0; d < 4; d++) {
        const by = async (handled, handOver) => {
          const q = await pair(action),
            before = all(q),
            m = await act(q.g, q.h, action, d, null, handled ? { handled, handOver } : null),
            out = { before, after: all(q), rows: (m.flags[ID]?.maneuver?.rows ?? []).map(r => r.state), answered: !!m.flags[ID]?.maneuver };
          w.peace();
          return out;
        };
        const plain = await by(false),
          given = await by(true, "maneuvers"),
          ours = ["grapple", "feint"].includes(action);
        if (ours ? given.after !== plain.after || given.rows.join() !== plain.rows.join() || !given.answered : given.after !== given.before || given.answered)
          wrong.push(`${action} ${DEGREES[d]}: ${given.after} (${given.rows}), by hand ${plain.after} (${plain.rows})`);
        for (const other of [undefined, "retch", action === "escape" ? "maneuvers" : "escape"]) {
          const x = await by(true, other);
          if (x.after !== x.before || x.answered) wrong.push(`${action} ${DEGREES[d]}, stamped ${other}: ${x.after}`);
        }
      }
    assert.deepEqual(wrong, []);
    /* they do something, once, and the Undo takes it back */
    const stamp = { handled: true, handOver: "maneuvers" };
    for (const [action, word] of [["grapple", /grabbed/], ["feint", /Feint|off-guard/i]]) {
      const q = await pair(action),
        before = all(q),
        m = await act(q.g, q.h, action, 2, null, stamp),
        after = all(q);
      assert.match(after, word);
      await later(() => MV.handleManeuver(m));
      await idle();
      assert.equal(all(q), after, `${action} read twice`);
      await undo(m, action);
      assert.equal(all(q), before, `${action} undone`);
      w.peace();
    }
    /* a stamped Escape still frees */
    const q = await pair("escape");
    await act(q.g, q.h, "escape", 2, null, { handled: true, handOver: "escape" });
    assert.doesNotMatch(state(q.g), /grabbed/);
    w.peace();
    /* an error is an answer of its own */
    const z = await pair("grapple"),
      make = z.h.createEmbeddedDocuments;
    z.h.createEmbeddedDocuments = async () => {
      throw new Error("refused");
    };
    let bad = null;
    try {
      bad = await act(z.g, z.h, "grapple", 2, null, stamp);
    } catch {
      bad = game.messages.contents.filter(m => m.flags[ID]?.handOver === "maneuvers").at(-1);
    }
    z.h.createEmbeddedDocuments = make;
    assert.deepEqual(bad.flags[ID].maneuver.rows.map(r => r.state), ["error"]);
  });
  for (const action of ["grapple", "trip", "shove", "disarm", "feint", "demoralize", "escape"])
    await check(`sf-18 ${action}: every degree undone, and rerolled into every other`, async () => {
      const wrong = [];
      for (let d = 3; d >= 0; d--) {
        const q = await pair(action),
          before = all(q),
          m = await act(q.h, q.g, action, d);
        await undo(m, action);
        if (all(q) !== before) wrong.push(`${DEGREES[d]} undone: ${all(q)}, before: ${before}`);
        w.peace();
        for (let e = 0; e < 4; e++) {
          const x = await pair(action),
            o = await act(x.h, x.g, action, d);
          await act(x.h, x.g, action, e, o);
          const got = all(x);
          w.peace();
          const y = await pair(action);
          await act(y.h, y.g, action, e);
          if (all(y) !== got) wrong.push(`${DEGREES[d]} to ${DEGREES[e]}: ${got}, want ${all(y)}`);
          w.peace();
        }
      }
      assert.deepEqual(wrong, []);
    });
  await check("sf-19 a critically failed Grapple's pick by the GM is taken back by a reroll", async () => {
    for (const pick of ["grab", "prone"]) {
      const { h, g } = await pair("grapple"),
        m = await act(h, g, "grapple", 0);
      await later(() => MV.gmChoice(m, pick));
      await idle();
      assert.match(conds(h), pick === "grab" ? /grabbed/ : /prone/);
      await act(h, g, "grapple", 2, m);
      assert.equal(conds(h), "", pick);
      w.peace();
    }
  });
  await check("sf-20 a creature immune to mental effects isn't fooled by a Feint, nor Demoralized", async () => {
    for (const action of ["feint", "demoralize"]) {
      const { h, g } = await pair(action);
      g.attributes.immunities = g.system.attributes.immunities = [{ type: "mental" }];
      g.traits.add("mindless");
      g.isImmuneTo = x => (x?.slug ?? x) === "mental";
      await act(h, g, action, 2);
      assert.equal(conds(g), "", action);
      w.peace();
    }
  });

  /* ---------- 0.14.14: what a first-level fight uses most (an outside review) ---------- */
  const party = (...list) => {
    for (const x of list) x.alliance = x.type === "npc" ? "opposition" : "party";
    for (const x of list) {
      x.isAllyOf = o => x !== o && x.alliance === o.alliance;
      x.isEnemyOf = o => x.alliance !== o.alliance;
    }
    return list;
  };
  /** A Treat Wounds check with these creatures targeted; it is Battle Medicine for a healer with the feat in a fight. */
  const treatWounds = (healer, outcome, targets, action = "treat-wounds") =>
    ChatMessage.implementation.create({
      actor: healer,
      token: healer.token,
      speaker: { actor: healer.id, token: healer.token.id },
      flags: {
        [ID]: { targets: targets.map(t => t.token.uuid) },
        pf2e: { context: { type: "skill-check", outcome, options: [`action:${action}`], traits: ["healing", "manipulate"] } },
      },
    });
  const feat = (a, slug) => a.createEmbeddedDocuments("Item", [{ type: "feat", name: slug, system: { slug, description: { value: "" } } }]);
  const fx = a => a.itemTypes.effect.map(e => e.name).join("; ");
  const after = m => (m.flags[ID].after?.rows ?? []).map(r => `${r.name} ${r.state}`);
  const pick = (m, a) => S2.askActiveGM(m, "afterPatient", { token: a.token.uuid });
  const S2 = await from("shared.mjs");
  for (const [uuid, name] of [
    [AL.FX.treatWounds, "Treat Wounds Immunity"],
    [AL.FX.battleMedicine, "Battle Medicine Immunity"],
  ])
    w.know({ uuid, toObject: () => ({ _id: "x", type: "effect", name, system: { rules: [], duration: { value: 1, unit: "hours" } } }) });
  const crew = async () => {
    const h = w.actor({ name: "Healer" }),
      a = w.actor({ name: "Ana", hp: 10, max: 20 }),
      b = w.actor({ name: "Bo", hp: 10, max: 20 }),
      g = w.actor({ name: "Goblin", type: "npc" });
    party(h, a, b, g);
    for (const x of [a, b]) await x.increaseCondition("wounded");
    return { h, a, b, g };
  };
  await check("ae: Treat Wounds with two heroes targeted waits for the GM's pick; the other keeps wounded", async () => {
    const { h, a, b } = await crew(),
      m = await treatWounds(h, "success", [a, b]);
    await A.handleAfter(m, "medicine");
    assert.deepEqual(after(m), ["Ana pick", "Bo pick"]);
    assert.deepEqual([conds(a), conds(b), fx(a), fx(b)], ["wounded 1", "wounded 1", "", ""]);
    assert.match(AL.afterWords(m.flags[ID].after.rows).join(" "), /pick the patient \(Ana, Bo\)/);
    assert.deepEqual(AL.afterWords(m.flags[ID].after.rows, { gm: false }), []);
    await pick(m, b);
    assert.deepEqual([conds(a), conds(b), fx(a), fx(b)], ["wounded 1", "", "", "Treat Wounds"]);
    assert.deepEqual(after(m), ["Bo on", "Bo wounded"]);
    await pick(m, a); /* pressed late on another page: nobody else */
    assert.equal(fx(a), "");
    await later(() => A.undoAfter(m));
    assert.deepEqual([conds(b), fx(b), ...after(m)], ["wounded 1", "", "Ana pick", "Bo pick"]);
    await pick(m, a);
    assert.deepEqual([conds(a), conds(b), fx(a), fx(b)], ["", "wounded 1", "Treat Wounds", ""]);
  });
  await check("ae: a goblin left targeted isn't the patient; one alone is taken as targeted", async () => {
    const { h, a, g } = await crew(),
      m = await treatWounds(h, "success", [g, a]);
    await A.handleAfter(m, "medicine");
    assert.deepEqual([fx(a), fx(g), conds(a)], ["Treat Wounds", "", ""]);
    const m2 = await treatWounds(h, "success", [g]);
    await A.handleAfter(m2, "medicine");
    assert.equal(fx(g), "Treat Wounds");
  });
  await check("ae: a neutral villager beside a hero is asked about, not passed over", async () => {
    const { h, a, g } = await crew();
    g.isEnemyOf = () => false;
    const m = await treatWounds(h, "success", [g, a]);
    await A.handleAfter(m, "medicine");
    assert.deepEqual(after(m), ["Goblin pick", "Ana pick"]);
  });
  await check("ae: Ward Medic treats two as an expert; Battle Medicine is one all the same", async () => {
    const { h, a, b } = await crew();
    await feat(h, "ward-medic");
    h.skills = { medicine: { rank: 2 } };
    const m = await treatWounds(h, "success", [a, b]);
    await A.handleAfter(m, "medicine");
    assert.deepEqual([fx(a), fx(b)], ["Treat Wounds", "Treat Wounds"]);
    const c = await crew();
    await feat(c.h, "ward-medic");
    await feat(c.h, "battle-medicine");
    c.h.skills = { medicine: { rank: 2 } };
    w.fight(c.h, c.a, c.b);
    const m2 = await treatWounds(c.h, "success", [c.a, c.b]);
    await A.handleAfter(m2, "medicine");
    assert.deepEqual(after(m2), ["Ana pick", "Bo pick"]);
    await pick(m2, c.a);
    assert.deepEqual([fx(c.a), fx(c.b), conds(c.a)], ["Battle Medicine by Healer", "", "wounded 1"]);
    w.peace();
  });
  await check("ae: a hero point's reroll of a picked check stays on the picked one", async () => {
    const { h, a, b } = await crew(),
      m = await treatWounds(h, "failure", [a, b]);
    await A.handleAfter(m, "medicine");
    await pick(m, b);
    assert.deepEqual([fx(b), conds(b)], ["Treat Wounds", "wounded 1"]);
    const m2 = await treatWounds(h, "success", [a, b]);
    m2.flags.pf2e.context.isReroll = true;
    w.messages.delete(m.id);
    await A.handleAfter(m2, "medicine");
    assert.deepEqual([fx(a), fx(b), conds(a), conds(b)], ["", "Treat Wounds", "wounded 1", ""]);
  });
  await check("ae: the reroll's Undo asks again; Ward Medic beside a goblin; a pick already immune leaves the other; the fight over before the pick", async () => {
    let { h, a, b, g } = await crew();
    const m = await treatWounds(h, "failure", [a, b]);
    await A.handleAfter(m, "medicine");
    await pick(m, b);
    const m2 = await treatWounds(h, "success", [a, b]);
    m2.flags.pf2e.context.isReroll = true;
    w.messages.delete(m.id);
    await A.handleAfter(m2, "medicine");
    await later(() => A.undoAfter(m2));
    assert.deepEqual([fx(b), conds(b), ...after(m2)], ["", "wounded 1", "Ana pick", "Bo pick"]);
    await pick(m2, a);
    assert.deepEqual([fx(a), fx(b)], ["Treat Wounds", ""]);
    /* Ana is immune now: picked by mistake, Bo can still be picked */
    const m3 = await treatWounds(h, "success", [a, b]);
    await A.handleAfter(m3, "medicine");
    await pick(m3, a);
    assert.deepEqual(after(m3), ["Bo pick", "Ana before"]);
    await pick(m3, b);
    assert.equal(fx(b), "Treat Wounds");
    ({ h, a, b, g } = await crew());
    await feat(h, "ward-medic");
    h.skills = { medicine: { rank: 2 } };
    await A.handleAfter(await treatWounds(h, "success", [a, g]), "medicine");
    assert.deepEqual([fx(a), fx(g)], ["Treat Wounds", ""]);
    ({ h, a, b } = await crew());
    await feat(h, "battle-medicine");
    w.fight(h, a, b);
    const m4 = await treatWounds(h, "success", [a, b]);
    await A.handleAfter(m4, "medicine");
    w.peace();
    await pick(m4, a);
    assert.deepEqual([fx(a), conds(a)], ["Battle Medicine by Healer", "wounded 1"]);
  });
  await check("dy: its own persistent damage, rolled as the next turn begins, doesn't move it; the turn is the one the blow came in", async () => {
    const h = w.actor({ name: "Hero", hp: 0 }),
      g = w.actor({ name: "Goblin", type: "npc" }),
      p = w.actor({ name: "Friend" });
    let f = w.fight(h, g, p);
    f.next();
    const was = f.turns[0].initiative;
    await D.knockout(h, { dropped: true, origin: h.uuid });
    assert.equal(f.turns.find(c => c.actor === h).initiative, was);
    w.peace();
    const h2 = w.actor({ name: "Hero", hp: 0 });
    f = w.fight(g, p, h2);
    const turn = f.combatant.id;
    f.next(); /* the queue was slow: the friend's turn by now */
    await D.knockout(h2, { dropped: true, origin: g.uuid, turn });
    assert.ok(f.turns.find(c => c.actor === h2).initiative > f.turns.find(c => c.actor === g).initiative);
    w.peace();
  });
  await check("dy: dropped by a reaction on a friend's turn: just before that turn, not before the attacker", async () => {
    const h = w.actor({ name: "Hero", hp: 0 }),
      g = w.actor({ name: "Goblin", type: "npc" }),
      p = w.actor({ name: "Friend" }),
      f = w.fight(g, h, p);
    f.next();
    f.next(); /* the friend's turn */
    const [ig, , ip] = f.turns.map(c => c.initiative);
    await D.knockout(h, { dropped: true, origin: g.uuid });
    const i = f.turns.find(c => c.actor === h).initiative;
    assert.ok(i > ip && i < ig, `${i}, between ${ip} and ${ig}`);
    w.peace();
  });
  await check("dy: dropped on its own turn by a reaction: its initiative stays", async () => {
    const h = w.actor({ name: "Hero", hp: 0 }),
      g = w.actor({ name: "Goblin", type: "npc" }),
      f = w.fight(h, g),
      was = f.turns[0].initiative;
    await D.knockout(h, { dropped: true, origin: g.uuid });
    assert.equal(f.turns.find(c => c.actor === h).initiative, was);
    w.peace();
  });
  await check("dy: healed and hit to 0 again before the first job ran: wounded went up, so dying 2", async () => {
    const h = w.actor({ name: "Hero", hp: 0 });
    await D.knockout(h, { dropped: true });
    assert.match(conds(h), /dying 1/);
    await D.healedUp(h, { hp: 5 }); /* HP is 0 again by now */
    assert.match(conds(h), /wounded 1/);
    assert.doesNotMatch(conds(h), /dying/);
    await D.knockout(h, { dropped: true });
    assert.match(conds(h), /dying 2/);
    assert.equal(await D.healedUp(h, {}), null);
  });
  await check("dy: Orc Ferocity needs a reaction: not when stunned, nor when the Encounter Builder saw it used", async () => {
    const orc = async () => {
      const h = w.actor({ name: "Orc Hero", hp: 0 });
      await feat(h, "orc-ferocity");
      return h;
    };
    const free = await orc();
    await D.knockout(free, { dropped: true });
    assert.deepEqual([free.system.attributes.hp.value, conds(free)], [1, "wounded 1"]);
    const st = await orc();
    await st.increaseCondition("stunned");
    await D.knockout(st, { dropped: true });
    assert.match(conds(st), /dying 1/);
    const get = game.modules.get;
    try {
      for (const used of [true, false]) {
        const h = await orc();
        w.fight(w.actor({ name: "Goblin", type: "npc" }), h);
        const c = game.combat.turns.find(x => x.actor === h),
          id = c.token?.id ?? c.tokenId;
        game.modules.get = k =>
          k === "lythara-encounter-builder"
            ? { active: true, api: { fight: { reactionReady: () => null, partyReactions: { list: () => [{ id, used, cant: "at 0 HP" }] } } } }
            : get.call(game.modules, k);
        await D.knockout(h, { dropped: true });
        assert.equal(/dying/.test(conds(h)), used, `used: ${used}`);
        const card = w.messages.contents?.at(-1) ?? [...w.messages].at(-1);
        assert.equal(card.flags[ID].dyingCard.facts?.reactionSpent ?? null, used ? "Orc Ferocity" : null);
        w.peace();
      }
    } finally {
      game.modules.get = get;
    }
  });

  /* ---------- 0.14.15: dying by the rules (AoN Conditions 86, Rules 2324) ---------- */
  const burnsAtTurnEnd = async (h, c, list) => {
    const made = [];
    for (const { id, total } of list) {
      const cond = { id, uuid: `${h.uuid}.Item.${id}`, actor: null, isOfType: t => t === "condition", getRollOptions: () => [`item:id:${id}`] };
      const uuidSync = globalThis.fromUuidSync;
      globalThis.fromUuidSync = u => (u === cond.uuid ? cond : uuidSync(u));
      try {
        const m = await card(h, { pf2e: { origin: { uuid: cond.uuid } } }, { rolls: [{ total }], isDamageRoll: true });
        made.push(await T.handleTurnCard(m, "damage", T.turnEndKey?.(h) ?? null));
        await idle();
      } finally {
        globalThis.fromUuidSync = uuidSync;
      }
    }
    return made;
  };
  const inFight = hp => {
    const h = w.actor({ name: "Hero", hp }),
      x = w.actor({ name: "Other", type: "npc" }),
      c = w.fight(h, x);
    return { h, x, c };
  };
  await check("two persistent damages at one turn's end raise dying once", async () => {
    const { h, c } = inFight(3);
    await burnsAtTurnEnd(h, c, [{ id: "fire", total: 5 }, { id: "bleed", total: 5 }]);
    assert.match(conds(h), /dying 1/);
    c.round += 1;
    await burnsAtTurnEnd(h, c, [{ id: "fire", total: 5 }, { id: "bleed", total: 5 }]);
    assert.match(conds(h), /dying 2/, "the next turn's end raises it once more");
  });
  await check("the same persistent damage twice, or damage from elsewhere, still raises dying", async () => {
    const { h, c } = inFight(3);
    await burnsAtTurnEnd(h, c, [{ id: "fire", total: 5 }, { id: "fire", total: 5 }]);
    assert.match(conds(h), /dying 2/);
    await h.applyDamage({ damage: 4 });
    await idle();
    assert.match(conds(h), /dying 3/);
  });
  await check("a critical by this module's own mark gives dying 2", async () => {
    const h = w.actor({ hp: 3 });
    await h.applyDamage({ damage: 5, options: ["acm:critical"] });
    await idle();
    assert.match(conds(h), /dying 2/);
  });
  await check("the GM's Undo of a knock-out leaves the hero unconscious at 0 HP, and raising the HP wakes it with no wounded", async () => {
    const h = w.actor({ hp: 3 });
    await h.applyDamage({ damage: 5 });
    await idle();
    await D.undoDying(w.cards("dyingCard").at(-1));
    await idle();
    assert.equal(/unconscious/.test(conds(h)), true, conds(h));
    assert.equal(/dying|wounded/.test(conds(h)), false, conds(h));
    await h.update({ "system.attributes.hp.value": 6 });
    await idle();
    assert.equal(/dying|wounded|unconscious/.test(conds(h)), false, conds(h));
  });
  await check("the GM's Undo of a knock-out, then PF2e's undo of an earlier blow: awake above 0 HP", async () => {
    const h = w.actor({ hp: 12 });
    const m = await h.applyDamage({ damage: 10 });
    await h.applyDamage({ damage: 5 });
    await idle();
    await D.undoDying(w.cards("dyingCard").at(-1));
    await idle();
    await h.undoDamage(m.flags.pf2e.appliedDamage);
    await m.update({ "flags.pf2e.appliedDamage.isReverted": true });
    await idle(30);
    assert.deepEqual([h.system.attributes.hp.value, conds(h)], [10, ""]);
  });
  const undoBlow = async (h, m) => {
    await h.undoDamage(m.flags.pf2e.appliedDamage);
    await m.update({ "flags.pf2e.appliedDamage.isReverted": true });
    await idle(60);
  };
  const dyingHtml = m => {
    const text = [];
    const el = () => ({ style: {}, classList: { add() {} }, append(...x) { for (const i of x) if (i?.textContent) text.push(i.textContent); }, after() {}, addEventListener() {}, setAttribute() {}, dataset: {} });
    const was = globalThis.document;
    globalThis.document = { createElement: el };
    try {
      D.renderDying(m, { querySelector: () => null, append() {} });
    } finally {
      globalThis.document = was;
    }
    return text.join(" ");
  };
  await check("0.14.25: PF2e's undo of an earlier blow brings back a hero whom a later one dropped, with no wounded", async () => {
    const h = w.actor({ hp: 8 });
    const m = await h.applyDamage({ damage: 3 });
    await h.applyDamage({ damage: 5 });
    await idle();
    assert.match(conds(h), /dying 1/);
    await undoBlow(h, m);
    assert.deepEqual([h.system.attributes.hp.value, conds(h)], [3, ""]);
    const c = w.cards("dyingCard").at(-1);
    assert.equal(c.flags[ID].dyingCard.undone, true);
    assert.doesNotMatch(dyingHtml(c), /by hand/, "nothing went beyond 0 HP");
  });
  await check("0.14.25: the same when it was hit again while dying, and the GM reads what the drop did beyond 0 HP", async () => {
    const h = w.actor({ hp: 8 });
    const m = await h.applyDamage({ damage: 6 });
    await h.applyDamage({ damage: 5 });
    await idle();
    await h.applyDamage({ damage: 4 });
    await idle();
    assert.match(conds(h), /dying 2/);
    const ko = w.cards("dyingCard").find(x => x.flags[ID].dyingCard.actor === h.uuid && x.flags[ID].dyingCard.kind === "knockout");
    await undoBlow(h, m);
    assert.deepEqual([h.system.attributes.hp.value, conds(h)], [6, ""]);
    assert.match(dyingHtml(ko), /3 more damage.*Take 3 more off by hand/);
    game.user.isGM = false;
    try {
      assert.doesNotMatch(dyingHtml(ko), /by hand/, "the GM's only");
    } finally {
      game.user.isGM = true;
    }
  });
  await check("0.14.25: a hero healed since, one still at 0 HP, and a blow undone that came after the drop are left as they are", async () => {
    const h = w.actor({ hp: 8 });
    const m = await h.applyDamage({ damage: 3 });
    await h.applyDamage({ damage: 5 });
    await idle();
    await h.applyDamage({ damage: -4 });
    await idle();
    assert.equal(/wounded 1/.test(conds(h)), true, conds(h));
    await undoBlow(h, m);
    assert.deepEqual([h.system.attributes.hp.value, conds(h)], [7, "wounded 1"]);
    const g = w.actor({ hp: 8 });
    await g.applyDamage({ damage: 8 });
    await idle();
    const late = await g.applyDamage({ damage: 4 });
    await idle();
    await undoBlow(g, late);
    assert.match(conds(g), /dying 1/);
  });
  await check("0.14.25: a hit that would have dropped it anyway says so; healed and then asleep, nothing is taken back", async () => {
    const h = w.actor({ hp: 8 });
    const m = await h.applyDamage({ damage: 3 });
    await h.applyDamage({ damage: 14, options: ["acm:critical"] });
    await idle();
    await undoBlow(h, m);
    assert.deepEqual([h.system.attributes.hp.value, conds(h)], [3, ""]);
    assert.match(dyingHtml(w.cards("dyingCard").at(-1)), /9 more damage.*set their Hit Points to 0 by hand, and dying to 2/);
    const g = w.actor({ hp: 8 });
    const first = await g.applyDamage({ damage: 3 });
    await g.applyDamage({ damage: 5 });
    await idle();
    await g.applyDamage({ damage: -2 });
    await idle();
    await g.increaseCondition("unconscious");
    await idle();
    await undoBlow(g, first);
    assert.deepEqual([g.system.attributes.hp.value, conds(g)], [5, "unconscious, wounded 1"]);
  });
  await check("0.14.25: a monster a later blow killed stands again too", async () => {
    const g = w.actor({ name: "Goblin", type: "npc", hp: 8 });
    const m = await g.applyDamage({ damage: 3 });
    await g.applyDamage({ damage: 5 });
    await idle();
    assert.equal(!!w.cards("dyingCard").at(-1)?.flags[ID].dyingCard.kind.match(/enemy/), true);
    await undoBlow(g, m);
    assert.deepEqual([g.system.attributes.hp.value, !!g.dead, w.cards("dyingCard").at(-1).flags[ID].dyingCard.undone], [3, false, true]);
  });
  await check("0.14.25: an earlier cast's critical failure isn't read for a later cast of the same spell; this cast's own still is", async () => {
    const spell = "Actor.gob.Item.arc",
      casts = rows => card(null, {
        pf2e: { casting: { id: "x" }, origin: { type: "spell", uuid: spell, rollOptions: ["origin:action:slug:cast-a-spell"] } },
        "pf2e-toolbelt": { targetHelper: { item: spell, ...(rows ? { saveVariants: { null: { saves: rows } } } : {}) } },
      });
    const hit = async h => {
      await h.update({ "system.attributes.hp.value": 0 }, { finePowder: true });
      await ChatMessage.implementation.create({
        content: "<p>takes 5 damage</p>",
        actor: h,
        speaker: { token: h.token.id },
        flags: { pf2e: { context: { type: "damage-taken", options: [] }, origin: { uuid: spell }, appliedDamage: { uuid: h.uuid, isHealing: false, updates: [{ path: "system.attributes.hp.value", value: 5 }] } } },
      });
      await idle();
      return conds(h);
    };
    const a = w.actor({ hp: 5 });
    await casts({ [a.token.id]: { success: "criticalFailure" } });
    await casts(null);
    assert.match(await hit(a), /dying 1/);
    const b = w.actor({ hp: 5 });
    await casts(null);
    await casts({ [b.token.id]: { success: "criticalFailure" } });
    assert.match(await hit(b), /dying 2/);
  });
  await check("0.14.25: a demoralizer whose name is hidden is named neither by the effect nor to the players", async () => {
    w.nameRule = true;
    const pc = w.actor({ name: "Hero" }),
      g = w.actor({ name: "Skrag", type: "npc" });
    g.token.playersCanSeeName = false;
    const m = await demoralize(g, pc, "success");
    await A.handleAfter(m, "demoralize");
    await idle();
    const e = pc.itemTypes.effect[0],
      rows = m.flags[ID].after.rows;
    assert.equal(e.name, "Demoralize Immunity");
    assert.equal(e.flags[ID].after.by, g.uuid);
    assert.doesNotMatch(AL.afterWords(rows, { gm: false }).join(" "), /Skrag/);
    assert.match(AL.afterWords(rows, { gm: true }).join(" "), /Skrag/);
    const again = await demoralize(g, pc, "success");
    await A.handleAfter(again, "demoralize");
    await idle();
    assert.deepEqual([pc.itemTypes.effect.length, again.flags[ID].after.rows[0].state], [1, "before"]);
  });
  await check("0.14.25: the Undo of an old Trip leaves the prone of a later one", async () => {
    const h = w.actor({ name: "Hero" }),
      g = w.actor({ name: "Goblin", type: "npc" });
    const trip = async () => {
      const m = await card(g, { pf2e: { context: { type: "skill-check", outcome: "success", options: ["action:trip"], target: { actor: h.uuid, token: h.token.uuid } } } });
      await later(() => MV.handleManeuver(m));
      await idle();
      return m;
    };
    const first = await trip();
    assert.match(conds(h), /prone/);
    await h.decreaseCondition("prone", { forceRemove: true });
    const second = await trip();
    await MV.undoManeuver(first);
    await idle();
    assert.match(conds(h), /prone/, "the second Trip's");
    await MV.undoManeuver(second);
    await idle();
    assert.doesNotMatch(conds(h), /prone/);
  });
  await check("PF2e's own Undo of the blow after the GM's Undo of the knock-out: awake again", async () => {
    const h = w.actor({ hp: 3 });
    const m = await h.applyDamage({ damage: 5 });
    await idle();
    await D.undoDying(w.cards("dyingCard").at(-1));
    await idle();
    await h.undoDamage(m.flags.pf2e.appliedDamage);
    await m.update({ "flags.pf2e.appliedDamage.isReverted": true });
    await idle(30);
    assert.deepEqual([h.system.attributes.hp.value, conds(h)], [3, ""]);
  });

  if (failed.length) throw new Error(`${failed.length} failed\n${failed.join("\n")}`);
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const other = process.argv[2] ? pathToFileURL(`${process.argv[2].replace(/\/$/, "")}/`).href : undefined;
  sweepF(other).then(
    n => {
      console.log(`sweep-f: ${n} checks passed`);
      process.exit(0);
    },
    e => {
      console.error(e.message);
      process.exit(1);
    }
  );
}
