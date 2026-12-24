/* A creature's aura with a save and what it does as it dies (0.14.8: au-1 to au-16, au-20 to au-32), on PF2e 8.7.2's own texts (fixtures/auras.json), in
   the stand-in world with a square grid. `node tools/test/auras.mjs <repo>` runs them against another copy of the module. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { world } from "./world.mjs";

const ID = "angel-conditions-manager";
const TEXTS = JSON.parse(readFileSync(new URL("./fixtures/auras.json", import.meta.url)));
const OUTCOMES = ["criticalFailure", "failure", "success", "criticalSuccess"];

export async function auraTests(root = new URL("../../", import.meta.url).href) {
  const from = f => import(new URL(`scripts/${f}`, root).href);
  const w = world();
  const { later } = await from("shared.mjs");
  const AU = await from("aurasaves.mjs"),
    L = await from("auralogic.mjs"),
    RD = await from("riders.mjs"),
    SS = await from("spellsaves.mjs"),
    DC = await from("dcs.mjs");
  DC.dcHooks();
  AU.auraHooks();
  AU.DEATH_WAIT.ms = 1;
  const idle = async () => {
    for (let i = 0; i < 12; i++) {
      await new Promise(r => setTimeout(r, 1));
      await later(() => null, "idle");
    }
  };
  const failed = [];
  let n = 0;
  const check = async (name, fn) => {
    w.peace();
    try {
      await fn();
      n++;
    } catch (e) {
      failed.push(`${name}: ${String(e.message).split("\n").slice(0, 14).join("\n  ")}`);
    }
  };
  let made = 0;
  const stage = () => ({ id: `scene${++made}`, grid: { size: 100, distance: 5 }, tokens: [] });
  /* a creature at a square, whose save posts PF2e's own save card, as the real one does */
  const being = (scene, col, row, { powers = [], side = "opposition", elevation = 0, size = 1, ...o } = {}) => {
    const a = w.actor({ type: "npc", name: "Goblin", hp: 60, max: 60, ...o });
    a.alliance = side;
    a.isAllyOf = b => a.alliance != null && a !== b && a.alliance === b.alliance;
    a.auras = new Map();
    Object.assign(a.token, { parent: scene, x: col * 100, y: row * 100, elevation, width: size, height: size });
    scene.tokens.push(a.token);
    for (const p of powers) {
      const t = TEXTS[p],
        slug = p.toLowerCase().replace(/'/g, "").replace(/[^a-z]+/g, "-");
      const it = w.know({
        id: `aura${++made}`,
        uuid: `Item.aura${made}`,
        type: "action",
        name: p,
        slug,
        actor: a,
        system: { actionType: { value: t.type }, traits: { value: t.traits }, rules: t.feet ? [{ key: "Aura", radius: t.feet }] : [], description: { value: t.html } },
      });
      it.toMessage = async () => ChatMessage.implementation.create({ actor: a, content: it.name });
      a.items.set(it.uuid, it);
      if (t.feet) a.auras.set(slug, { slug, radius: t.feet });
    }
    a.rollSave = async (stat, opts) => {
      const degree = a.saveQueue.length ? a.saveQueue.shift() : 1;
      a.rolled.push({ stat, degree, dc: opts.dc.value, twice: opts.rollTwice ?? null });
      await ChatMessage.implementation.create({
        actor: a,
        token: a.token,
        author: game.user,
        flags: {
          pf2e: {
            origin: opts.item ? { type: opts.item.type, uuid: opts.item.uuid } : null,
            context: { type: "saving-throw", statistic: stat, dc: { value: opts.dc.value }, outcome: OUTCOMES[degree], options: opts.extraRollOptions },
          },
        },
      });
      return { degree };
    };
    return a;
  };
  const starts = async combat => {
    w.call("pf2e.startTurn", combat.combatant);
    await idle();
  };
  const next = async combat => {
    const was = combat.combatant;
    combat.next();
    w.call("pf2e.endTurn", was);
    w.call("pf2e.startTurn", combat.combatant);
    await idle();
  };
  const move = async (a, ...stops) => {
    const t = a.token,
      at = p => ({ x: p[0] * 100, y: p[1] * 100, elevation: p[2] ?? 0, action: p[3] ?? "walk" }),
      origin = { x: t.x, y: t.y, elevation: t.elevation },
      waypoints = stops.map(at),
      end = waypoints.at(-1);
    Object.assign(t, { x: end.x, y: end.y, elevation: end.elevation });
    w.call("moveToken", t, { origin, destination: end, passed: { waypoints }, method: "api" });
    await idle();
  };
  const conds = a => a.itemTypes.condition.map(c => `${c.slug}${c.value == null ? "" : ` ${c.value}`}`).sort().join(", ");
  const asks = a => game.messages.contents.filter(m => m.flags?.[ID]?.riderCard?.actor === a.uuid);
  const immune = a => a.itemTypes.effect.filter(e => e.flags?.[ID]?.tempImmune).length;
  CONFIG.Token = { movement: { actions: { walk: {}, blink: { teleport: true } } } };

  await check("au-1 a stench: entering asks once that turn, a turn's start asks, outside nothing (Xulgath Warrior)", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Stench"] }),
      h = being(s, 20, 0, { side: "party", saves: [1, 2] }),
      c = w.fight(h, x);
    await starts(c);
    assert.equal(h.rolled.length, 0);
    await move(h, [10, 0], [5, 0]);
    assert.deepEqual([h.rolled.length, conds(h)], [1, "sickened 1"]);
    assert.match(asks(h)[0].content, /Goblin enters Goblin&#39;s Stench: a Fortitude save\./);
    await move(h, [20, 0]);
    await move(h, [5, 0]);
    assert.equal(h.rolled.length, 1, "in and out in one turn");
    await next(c);
    await next(c);
    assert.deepEqual([h.rolled.length, immune(h)], [2, 1], "its next turn starts inside: a success makes it immune");
    await next(c);
    await next(c);
    assert.equal(h.rolled.length, 2, "immune: not asked");
  });
  await check("au-2 the bearer moving over a creature counts as entering; passing through counts; a teleport over it doesn't", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Stench"] }),
      h = being(s, 20, 0, { side: "party", saves: [1] }),
      c = w.fight(x, h);
    await starts(c);
    await move(x, [16, 0]);
    assert.equal(h.rolled.length, 1);
    const p = being(s, 16, 20, { side: "party" }),
      q = being(s, 17, 20, { side: "party" });
    w.fight(p, q, x);
    await move(p, [16, -20]);
    await move(q, [17, -20, 0, "blink"]);
    assert.deepEqual([p.rolled.length, q.rolled.length], [1, 0]);
  });
  await check("au-3 its own side is left alone; a text that names who is left out asks everybody else (Piteous Moan)", async () => {
    const s = stage(),
      x = being(s, 0, 0, { name: "Grothlut", powers: ["Stench", "Piteous Moan"], traits: ["mindless"] }),
      ally = being(s, 2, 0),
      kin = being(s, 3, 0, { name: "Grothlut", traits: ["mindless"] }),
      c = w.fight(ally, kin, x);
    await starts(c);
    await next(c);
    assert.deepEqual([ally.rolled.map(r => r.stat), kin.rolled.length], [["will"], 0]);
  });
  await check("au-4 a player's creature gets a Save button, listed as open until it is rolled", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Stench"] }),
      h = being(s, 2, 0, { type: "character", name: "Hero", side: "party", saves: [0] }),
      c = w.fight(h, x);
    await starts(c);
    const [card] = asks(h);
    assert.deepEqual([h.rolled.length, AU.asksOpen(c).map(a => [a.name, a.source])], [0, [["Hero", "Stench"]]]);
    await RD.rollRider(h, card);
    await idle();
    assert.deepEqual([AU.asksOpen(c).length, conds(h).includes("sickened")], [0, true]);
  });
  await check("au-5 an aura that asks on entering asks who the fight began inside, once (Frightful Presence)", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Frightful Presence"] }),
      h = being(s, 2, 0, { side: "party", saves: [1] }),
      c = w.fight(h, x);
    await starts(c);
    assert.deepEqual([h.rolled.length, conds(h), immune(h)], [1, "frightened 2", 1]);
    for (let i = 0; i < 4; i++) await next(c);
    assert.equal(h.rolled.length, 1);
  });
  await check("au-6 a basic save's damage: by degree, rolled anew, once a round for an aura that is only damage (Intense Heat)", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Intense Heat"] }),
      h = being(s, 5, 0, { side: "party", saves: [2, 1, 3], hp: 100, max: 100 }),
      c = w.fight(h, x);
    const hp = () => h.system.attributes.hp.value;
    foundry.applications = { ux: { TextEditor: { implementation: { enrichHTML: async () => "10" } } } };
    const doc = globalThis.document;
    globalThis.document = { createElement: () => ({ querySelectorAll: () => [{ dataset: { formula: "10[fire]" } }] }) };
    try {
      await starts(c);
      await move(h, [2, 0]);
      assert.equal(hp(), 95);
      await move(h, [5, 0]);
      await next(c);
      await move(h, [2, 0]);
      assert.equal(h.rolled.length, 1, "already this round");
      await next(c);
      assert.equal(hp(), 85);
      await next(c);
      await next(c);
      assert.deepEqual([h.rolled.length, hp()], [3, 85], "a critical success takes nothing");
      const m = game.messages.get(asks(h)[1].flags[ID].riderCard.used);
      await SS.undoSpellSaves(m, "save");
      assert.equal(hp(), 95, "the Undo gives it back");
    } finally {
      globalThis.document = doc;
    }
  });
  await check("au-7 a gaze asks at the end of a turn (Ripping Gaze); an aura of a dead creature, or before the fight, asks nothing", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Ripping Gaze", "Stench"] }),
      h = being(s, 1, 0, { side: "party", saves: [3, 3, 3, 3] });
    await move(h, [2, 0]);
    assert.equal(h.rolled.length, 0);
    const c = w.fight(h, x);
    await starts(c);
    assert.deepEqual(h.rolled.map(r => r.stat).length, 1);
    await next(c);
    assert.equal(h.rolled.length, 2);
    x.system.attributes.hp.value = 0;
    x.dead = true;
    await next(c);
    await next(c);
    assert.equal(h.rolled.length, 2);
  });
  await check("au-8 what lasts while it stays in the aura ends on the way out, and when the aura is gone (Heat of the Forge, Aura of Sobs)", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Heat of the Forge"] }),
      h = being(s, 1, 0, { side: "party", saves: [1, 1] }),
      c = w.fight(h, x);
    await starts(c);
    assert.equal(conds(h), "fatigued");
    await move(h, [2, 0]);
    assert.equal(conds(h), "fatigued");
    await move(h, [8, 0]);
    assert.equal(conds(h), "");
    const s2 = stage(),
      y = being(s2, 0, 0, { powers: ["Aura of Sobs"], hp: 5 }),
      g = being(s2, 1, 0, { side: "party", saves: [1] }),
      c2 = w.fight(g, y);
    await starts(c2);
    assert.equal(conds(g), "stupefied 1");
    await y.update({ "system.attributes.hp.value": 0 });
    await idle();
    await idle();
    assert.equal(conds(g), "");
  });
  await check("au-9 a stench got over gives the minute's immunity; the GM's Undo doesn't", async () => {
    const run = async undo => {
      const s = stage(),
        x = being(s, 0, 0, { powers: ["Stench"] }),
        h = being(s, 1, 0, { side: "party", saves: [1] }),
        c = w.fight(h, x);
      await starts(c);
      assert.equal(conds(h), "sickened 1");
      if (undo) await SS.undoSpellSaves(game.messages.get(asks(h)[0].flags[ID].riderCard.used), "save");
      else await h.decreaseCondition("sickened", { forceRemove: true });
      await idle();
      return [conds(h), immune(h)];
    };
    assert.deepEqual([await run(false), await run(true)], [["", 1], ["", 0]]);
  });
  await check("au-10 roll twice, a creature the text leaves out, the undead and a wall", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Unluck Aura", "Aura of Sobs"] }),
      h = being(s, 1, 0, { side: "party", saves: [2, 2] }),
      dog = being(s, 1, 1, { side: "party", traits: ["animal"], saves: [2] }),
      dead = being(s, 0, 1, { side: "party", traits: ["undead", "gremlin"] }),
      c = w.fight(h, dog, dead, x);
    await starts(c);
    await next(c);
    await next(c);
    assert.deepEqual(h.rolled.map(r => [r.dc, r.twice]), [[16, "keep-lower"], [19, null]]);
    assert.deepEqual([dog.rolled.map(r => r.dc), dead.rolled.length], [[19], 0]);
    CONFIG.Canvas = { polygonBackends: { move: { testCollision: () => true }, sound: { testCollision: () => false } } };
    canvas.scene = s;
    try {
      const k = being(s, 1, 1, { side: "party", saves: [2, 2] }),
        c2 = w.fight(k, x);
      await starts(c2);
      assert.deepEqual(k.rolled.map(r => r.dc), [19], "a wall stops the one, not the sound");
    } finally {
      delete CONFIG.Canvas;
      canvas.scene = null;
    }
  });
  await check("au-11 one line a fight for an aura it can't ask (Numbing Lights); a reaction with the aura trait says nothing", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Numbing Lights", "Petrifying Glance"] }),
      h = being(s, 1, 0, { side: "party" }),
      c = w.fight(x, h),
      notes = () => game.messages.contents.filter(m => m.flags?.[ID]?.auraNote).length,
      before = notes();
    await starts(c);
    for (let i = 0; i < 4; i++) await next(c);
    assert.deepEqual([notes() - before, h.rolled.length], [1, 0]);
  });
  await check("au-12 height and size count; a troop saves once", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Aura of Sobs"] }),
      up = being(s, 1, 0, { side: "party", elevation: 20 }),
      big = being(s, 2, 0, { side: "party", size: 3, saves: [2] }),
      t1 = being(s, 0, 1, { side: "party", saves: [2] }),
      t2 = being(s, 0, 2, { side: "party", saves: [2] });
    for (const t of [t1, t2]) t.token.flags = { pf2e: { troop: { id: "troop1" } } };
    const c = w.fight(up, big, t1, x);
    await starts(c);
    await next(c);
    await next(c);
    assert.deepEqual([up.rolled.length, big.rolled.length, t1.rolled.length + t2.rolled.length], [0, 1, 1]);
  });
  const dies = async a => {
    await a.update({ "system.attributes.hp.value": 0 });
    await idle();
    await idle();
  };
  const deaths = a => game.messages.contents.filter(m => [...a.items].some(i => i.uuid === m.flags?.[ID]?.deathCard?.ability));
  await check("au-13 a death power: one card for the GMs with who is near, both sides; its button asks them all once (Final Dance)", async () => {
    const s = stage(),
      x = being(s, 0, 0, { name: "Caligni Dancer", powers: ["Final Dance"], hp: 5 }),
      h = being(s, 1, 0, { side: "party", saves: [1] }),
      ally = being(s, 0, 2, { saves: [2] }),
      far = being(s, 9, 0, { side: "party" }),
      c = w.fight(h, x, ally, far);
    await dies(x);
    const [card, more] = deaths(x);
    assert.deepEqual([card.flags[ID].deathCard.near.length, more, h.rolled.length], [2, undefined, 0]);
    const { askActiveGM } = await from("shared.mjs");
    await askActiveGM(card, "deathSaves");
    await askActiveGM(card, "deathSaves");
    await idle();
    assert.deepEqual([h.rolled.length, ally.rolled.length, far.rolled.length], [1, 1, 0]);
    const save = game.messages.get(asks(h)[0].flags[ID].riderCard.used); /* "dazzled for 1d4 rounds": the time is rolled (0.14.7), nothing left for the GM */
    const row = save.flags[ID].spellSaves.save.rows[0];
    assert.deepEqual([row.state, row.cond, row.duration.dice], ["on", "dazzled", "1d4"]);
    for (const k of c.combatants) if (k.actor === x) w.call("updateCombatant", Object.assign(k, { isDefeated: true }), { defeated: true });
    await idle();
    await idle();
    assert.equal(deaths(x).length, 1, "marked defeated afterwards: not said again");
  });
  await check("au-14 a death power with no save is said, not asked (Verdant Burst); a creature still up, or with no such text, says nothing", async () => {
    const s = stage(),
      leshy = being(s, 0, 0, { name: "Root Leshy Groundskeeper", powers: ["Verdant Burst"], hp: 5 }),
      plain = being(s, 1, 0, { powers: ["Stench"], hp: 5 }),
      up = being(s, 2, 0, { name: "Living Wildfire", powers: ["Explosion"], hp: 5 });
    w.fight(leshy, plain, up);
    await dies(leshy);
    await dies(plain);
    w.call("updateActor", up, { system: { attributes: { hp: { value: 0 } } } });
    await idle();
    assert.deepEqual([deaths(leshy).length, deaths(leshy)[0].flags[ID].deathCard.ask, deaths(plain).length, deaths(up).length], [1, null, 0, 0]);
  });
  await check("au-15 each setting off: nothing asked, nothing said", async () => {
    w.settings.set("auraSaves", false);
    w.settings.set("deathPowers", false);
    try {
      const s = stage(),
        x = being(s, 0, 0, { name: "Caligni Dancer", powers: ["Stench", "Final Dance"], hp: 5 }),
        h = being(s, 1, 0, { side: "party" }),
        c = w.fight(h, x);
      await starts(c);
      await dies(x);
      assert.deepEqual([h.rolled.length, deaths(x).length], [0, 0]);
    } finally {
      w.settings.set("auraSaves", true);
      w.settings.set("deathPowers", true);
    }
  });
  await check("au-20 a hazard in the fight is asked nothing, a creature its aura may leave out only if it is an enemy; a save it hasn't got isn't asked", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Stench", "Distortion Field"], hp: 50 }),
      trap = being(s, 1, 0, { type: "hazard", side: null }),
      ally = being(s, 2, 0),
      odd = being(s, 0, 1, { side: "party", saves: [2] }),
      c = w.fight(trap, ally, odd, x);
    delete odd.saves.fortitude;
    await starts(c);
    await next(c);
    await next(c);
    assert.deepEqual([trap.rolled.length, ally.rolled.length, odd.rolled.map(r => r.stat), AU.asksOpen(c).length], [0, 0, ["will"], 0]);
    const save = asks(odd)[0].flags[ID].riderCard;
    assert.match(save.aside, /only its enemies are asked/);
  });
  await check("au-21 what lasts in the aura ends when the aura is switched off, its creature hidden, the fight deleted; the chat's cards don't matter", async () => {
    for (const how of ["off", "hidden", "deleted"]) {
      const s = stage(),
        x = being(s, 0, 0, { powers: ["Heat of the Forge"] }),
        h = being(s, 1, 0, { side: "party", saves: [1, 1, 1] }),
        c = w.fight(h, x);
      await starts(c);
      assert.equal(conds(h), "fatigued");
      for (const m of [...game.messages.contents]) await m.delete();
      if (how === "off") x.auras.clear();
      if (how === "hidden") x.token.hidden = true;
      if (how === "deleted") {
        w.peace();
        w.call("deleteCombat", c);
        await idle();
      } else await next(c);
      assert.equal(conds(h), "", how);
    }
  });
  await check("au-22 the last creature's turn end belongs to its own round", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Ripping Gaze"] }),
      h = being(s, 1, 0, { side: "party", saves: [3, 3] }),
      c = w.fight(x, h);
    await starts(c);
    await next(c);
    c.previous = { combatantId: c.combatant.id, round: c.round };
    await next(c);
    assert.equal(Object.values(c.flags[ID].auraAsks)[0].r, 1);
  });
  await check("au-23 a save rolled once it is out of the aura puts nothing on that lasts in it, and says so; an undone move and hiding end it at once", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Aura of Sobs"], hp: 5 }),
      h = being(s, 1, 0, { side: "party", type: "character", saves: [1] }),
      c = w.fight(h, x);
    await starts(c);
    const [card] = asks(h);
    assert.equal(h.rolled.length, 0, "a player's save waits");
    Object.assign(h.token, { x: 3000 });
    await RD.rollRider(h, card);
    await idle();
    assert.equal(conds(h), "");
    const rows = game.messages.contents.flatMap(m => Object.values(m.flags?.[ID]?.spellSaves ?? {})).flatMap(e => e.rows);
    assert.ok(rows.some(r => r.state === "gm" && /only lasts in the aura/.test(r.text)), JSON.stringify(rows));
    for (const how of ["undo", "hide"]) {
      const s2 = stage(),
        y = being(s2, 0, 0, { powers: ["Aura of Sobs"], hp: 5 }),
        g = being(s2, 1, 0, { side: "party", saves: [1] }),
        c2 = w.fight(g, y);
      await starts(c2);
      assert.equal(conds(g), "stupefied 1");
      if (how === "undo") {
        g.token.x = 3000;
        w.call("moveToken", g.token, { method: "undo" });
      } else {
        y.token.hidden = true;
        w.call("updateToken", y.token, { hidden: true });
      }
      await idle();
      assert.equal(conds(g), "", how);
    }
  });
  await check("au-24 failing again in the aura keeps one copy, and it still ends on the way out", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Aura of Sobs"], hp: 5 }),
      h = being(s, 1, 0, { side: "party", saves: [1, 1, 1] }),
      c = w.fight(h, x);
    await starts(c);
    await next(c);
    await next(c);
    assert.equal(h.rolled.length, 2);
    assert.equal(h.itemTypes.effect.filter(e => e.flags?.[ID]?.inAura).length, 1);
    await move(h, [30, 0]);
    assert.equal(conds(h), "");
  });
  await check("au-25 one ask that breaks costs nobody else theirs, and the GM is told", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Stench"] }),
      bad = being(s, 1, 0, { side: "party", name: "Broken" }),
      good = being(s, 2, 0, { side: "party", saves: [1] }),
      c = w.fight(x, bad, good);
    bad.rollSave = async () => {
      throw new Error("no");
    };
    const said = console.error;
    console.error = () => {};
    await starts(c);
    x.token.x = 5000;
    await move(x, [0, 0]);
    console.error = said;
    assert.equal(conds(good), "sickened 1");
    assert.equal(game.messages.contents.filter(m => /Broken's save against Stench couldn't be asked/.test((m.content ?? "").replace(/&#39;/g, "'"))).length, 1);
  });
  await check("au-26 a stench got over, then that undone: the sickened is back and the immunity gone", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Stench"] }),
      h = being(s, 1, 0, { side: "party", saves: [1] }),
      c = w.fight(h, x);
    await starts(c);
    const was = h.itemTypes.condition[0],
      kept = { _id: was.id, type: "condition", name: was.name, system: structuredClone(was.system), flags: structuredClone(was.flags) };
    await h.decreaseCondition("sickened", { forceRemove: true });
    await idle();
    assert.equal(immune(h), 1);
    await h.createEmbeddedDocuments("Item", [kept], { keepId: true });
    await idle();
    assert.deepEqual([conds(h), immune(h)], ["sickened 1", 0]);
  });
  await check("au-27 a kind by name: an NPC's own kind only (a grothlut), never a trait of PF2e's nor a player's name", async () => {
    const was = CONFIG.PF2E;
    CONFIG.PF2E = { ...was, creatureTraits: { goblin: "Goblin", fey: "Fey" } };
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Incessant Yammering"], traits: ["goblin"] }),
      dog = being(s, 1, 0, { side: "party", name: "Goblin Dog", traits: ["animal"], saves: [3] }),
      c = w.fight(dog, x);
    await starts(c);
    CONFIG.PF2E = was;
    assert.ok(dog.rolled.length, "asked: no goblin trait");
  });
  await check("au-28 immune to a kind's auras is immune to every such creature's; a critical failure the text leaves out is a failure; a result that can't be read is said", async () => {
    const IM = await from("immunitylogic.mjs"),
      SL = await from("spellsavelogic.mjs");
    assert.equal(IM.readImmunity(TEXTS["Unluck Aura"].html).some(i => i.all), true);
    const t = SL.degreeTexts(TEXTS["Mesmerizing Tale"].html);
    assert.deepEqual([t.fail, t[3] != null], [true, true]);
    assert.equal(SL.degreeTexts("<p><strong>Success</strong> The creature is unaffected.</p><p><strong>Failure</strong> Prone.</p>")[3], "The creature is unaffected.");
    assert.equal(SL.degreeTexts("<p><strong>Success</strong> Half damage.</p>")[3], undefined);
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Threatening Aura"] }),
      h = being(s, 1, 0, { side: "party", saves: [1] }),
      c = w.fight(h, x);
    await starts(c);
    const rows = game.messages.contents.flatMap(m => Object.values(m.flags?.[ID]?.spellSaves ?? {})).flatMap(e => e.rows);
    assert.ok(rows.some(r => r.state === "gm" && /what a failure does: .*Stunned 1/i.test(r.text)), JSON.stringify(rows));
  });
  await check("au-29 a creature that is up again and dies again is said again", async () => {
    const s = stage(),
      x = being(s, 0, 0, { name: "Caligni Dancer", powers: ["Final Dance"], hp: 5 }),
      h = being(s, 1, 0, { side: "party" });
    w.fight(h, x);
    const seen = [];
    for (const up of [false, false, true]) {
      if (up) {
        await x.update({ "system.attributes.hp.value": 5 });
        await idle();
      }
      await dies(x);
      seen.push(deaths(x).length);
    }
    assert.deepEqual(seen, [1, 1, 2]);
  });
  await check("au-30 the lasting condition ends with the setting off, its creature out of the fight, its aura deleted, or its fight long gone", async () => {
    for (const how of ["setting", "combatant", "item", "fight"]) {
      const s = stage(),
        x = being(s, 0, 0, { powers: ["Aura of Sobs"], hp: 5 }),
        h = being(s, 1, 0, { side: "party", saves: [1] }),
        c = w.fight(h, x);
      await starts(c);
      assert.equal(conds(h), "stupefied 1");
      if (how === "setting") {
        w.settings.set("auraSaves", false);
        await move(h, [30, 0]);
        w.settings.set("auraSaves", true);
      } else if (how === "combatant") {
        const gone = [...c.combatants].find(q => q.actor === x);
        c.combatants = [...c.combatants].filter(q => q !== gone);
        w.call("deleteCombatant", { parent: c, actor: x });
      } else if (how === "item") {
        const it = [...x.items.values()].find(i => i.name === "Aura of Sobs");
        x.auras.clear();
        w.call("deleteItem", { type: "action", actor: x, system: it.system });
      } else await AU.sweepInside({ id: "another", started: false });
      await idle();
      assert.equal(conds(h), how === "fight" ? "stupefied 1" : "", how);
      if (how === "fight") {
        const e = h.itemTypes.effect.find(q => q.flags?.[ID]?.inAura);
        await e.update({ [`flags.${ID}.inAura.combat`]: "deleted" });
        await AU.sweepInside({ id: null, started: false });
        assert.equal(conds(h), "", "a fight that is no more");
      }
    }
  });
  await check("au-31 a record Foundry refuses doesn't stop the asking", async () => {
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Stench"] }),
      a = being(s, 1, 0, { side: "party", saves: [1] }),
      b = being(s, 2, 0, { side: "party", saves: [1] }),
      c = w.fight(x, a, b),
      warn = console.warn;
    x.token.x = 5000;
    c.update = async () => {
      throw new Error("refused");
    };
    console.warn = () => {};
    await move(x, [0, 0]);
    console.warn = warn;
    assert.deepEqual([conds(a), conds(b)], ["sickened 1", "sickened 1"]);
  });
  await check("au-32 the words a critical failure takes from the failure are said; both numbers of a push; what else befalls those who fail", async () => {
    const SL = await from("spellsavelogic.mjs"),
      IM = await from("immunitylogic.mjs");
    const s = stage(),
      x = being(s, 0, 0, { powers: ["Mesmerizing Tale"] }),
      h = being(s, 1, 0, { side: "party", saves: [0] }),
      c = w.fight(h, x);
    await starts(c);
    const rows = Object.values(game.messages.get(asks(h)[0].flags[ID].riderCard.used).flags[ID].spellSaves).flatMap(e => e.rows);
    assert.ok(rows.length && rows.every(r => r.state !== "gm" || /Fascinated/.test(r.text)), JSON.stringify(rows));
    assert.match(SL.extraPlan(TEXTS["Death Flood"].html, 0).left, /5 feet \(or 10 feet on a critical failure\)/);
    assert.match(SL.extraPlan(TEXTS["Death Flood"].html, 1).left, /pushed 5 feet$/);
    const p = (d, t) => `<p><strong>${d}</strong> The creature ${t}.</p>`,
      twice = p("Critical Success", "is unaffected") + p("Success", "takes half damage") + p("Failure", "takes full damage") + p("Critical Success", "takes double damage");
    assert.deepEqual([0, 1, 2, 3].map(d => SL.baseShare(twice, d)), [2, 1, 0.5, 0], "Watery Void's own slip");
    const own = p("Success", "is unaffected") + p("Failure", "takes @Damage[2d6[fire]] damage");
    assert.deepEqual(SL.damagePlan(own, 0), SL.damagePlan(own, 1));
    const [k] = IM.readImmunity("<p>If the creature succeeds, it's temporarily immune for 24 hours.</p>");
    assert.deepEqual([k.gm, k.degrees], [false, [2, 3]]);
    const s2 = stage(),
      y = being(s2, 0, 0, { name: "Arboreal Archive", powers: ["Abeyance Rift"], hp: 5 }),
      g = being(s2, 1, 0, { side: "party", saves: [1], hp: 200, max: 200 });
    w.fight(g, y);
    foundry.applications = { ux: { TextEditor: { implementation: { enrichHTML: async () => "10" } } } };
    globalThis.document = { createElement: () => ({ querySelectorAll: () => [{ dataset: { formula: "10[mental]" } }] }) };
    await dies(y);
    await (await from("shared.mjs")).askActiveGM(deaths(y)[0], "deathSaves");
    await idle();
    const all = game.messages.contents.flatMap(m => Object.values(m.flags?.[ID]?.spellSaves ?? {})).flatMap(e => e.rows);
    assert.ok(all.some(r => r.state === "gm" && /those who fail also fall Prone/.test(r.text)));
  });
  await check("au-16 the reader: moments, who, distance", async () => {
    const m = k => L.auraMoments(TEXTS[k].html),
      on = k => m(k) && Object.keys(m(k)).filter(x => m(k)[x]).join("+");
    assert.deepEqual(
      ["Stench", "Frightful Presence", "Ripping Gaze", "Heat of the Forge", "Intense Heat", "Numbing Lights", "Unluck Aura"].map(on),
      ["enter+start", "enter", "end", "start", "enter+start+once", null, "enter"]
    );
    assert.deepEqual(L.auraWho(TEXTS["Unluck Aura"].html).not, ["animal", "gremlin", "kholo"]);
    assert.equal(L.auraFor({ enemies: false, living: false, not: [] }, { ally: true }), false);
    assert.equal(L.auraFor({ enemies: false, living: false, not: ["goblin"] }, { ally: true, traits: ["human"] }), true);
    const mummer = "<p>20 feet. An enemy that enters or starts its turn in the aura must succeed at a @Check[will|dc:25] save or become Dazzled until the start of its next turn.</p>";
    assert.deepEqual(L.auraMoments(mummer), { enter: true, start: true, end: false });
    assert.equal(L.deathPower("<p>If the revenant's murderer dies, the revenant is immediately destroyed.</p>", { name: "Revenant" }), null);
    /* the same as feetBetween on the flat; straight up is counted from the top of the space */
    const at = (col, row, z = 0) => ({ col, row, w: 1, h: 1, z, tall: 5 });
    assert.deepEqual([L.feetApart(at(0, 0), at(3, 1)), L.feetApart(at(0, 0), at(2, 2)), L.feetApart(at(0, 0), at(0, 0, 5)), L.feetApart(at(0, 0), at(0, 0, 20))], [15, 15, 5, 20]);
  });

  await check("au-33 an area and a save in a text the GM reads are words, not Foundry's code", async () => {
    const { plainText } = await from("dclogic.mjs");
    assert.equal(plainText("each creature in a @Template[emanation|distance:10|traits:fire] (@Check[reflex|dc:19|basic] save), in a @Template[type:burst|distance:80], a @Template[cone|distance:30]{30-foot cone}"), "each creature in a 10-foot emanation (DC 19 Reflex save), in an 80-foot burst, a 30-foot cone");
  });

  if (failed.length) throw new Error(`${failed.length} failed\n${failed.join("\n")}`);
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const other = process.argv[2] ? pathToFileURL(`${process.argv[2].replace(/\/$/, "")}/`).href : undefined;
  auraTests(other).then(
    n => {
      console.log(`auras: ${n} checks passed`);
      process.exit(0);
    },
    e => {
      console.error(e.message);
      process.exit(1);
    }
  );
}
