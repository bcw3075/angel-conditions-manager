/* What a first-level party really brings to a fight (0.14.11), in the stand-in world: PF2e 8.7.2's own spells, stances, drinks and effects
   (fixtures/heroes.json), played as a table does. Each expected answer is worked out from the rules (Archives of Nethys) and the text, not
   from the code. `node tools/test/heroes.mjs <repo>` runs them against another copy of the module. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { world } from "./world.mjs";

const ID = "angel-conditions-manager",
  TB = "pf2e-toolbelt",
  DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"],
  BOOK = JSON.parse(readFileSync(new URL("./fixtures/heroes.json", import.meta.url)));

export async function heroTests(root = new URL("../../", import.meta.url).href) {
  const from = f => import(new URL(`scripts/${f}`, root).href);
  const w = world();
  const { later } = await from("shared.mjs");
  foundry.applications = { ux: { TextEditor: { implementation: { enrichHTML: async t => t } } } };
  foundry.data.operators.ForcedDeletion ??= class {};
  const formulas = s => [...s.matchAll(/@Damage\[((?:[^[\]]|\[[^\]]*\])*)\]/g)].map(m => m[1].split("|")[0]);
  globalThis.document = {
    createElement: () => ({
      querySelectorAll() {
        return formulas(this.innerHTML).map(formula => ({ dataset: { formula } }));
      },
    }),
  };
  /* every roll the module makes itself comes to 10, so what it adds (persistent damage here comes off as 10) stands apart */
  CONFIG.Dice.rolls[0].prototype.evaluate = async function () {
    Object.defineProperty(this, "total", { value: 10, configurable: true, writable: true });
    return this;
  };
  game.pf2e.Predicate = class {
    constructor(p) {
      this.p = p;
    }
    test(o) {
      const has = new Set(o),
        t = x => (typeof x === "string" ? has.has(x) : x.not ? !t(x.not) : x.or ? x.or.some(t) : x.and ? x.and.every(t) : false);
      return (Array.isArray(this.p) ? this.p : [this.p]).every(t);
    }
  };
  const BU = await from("buffs.mjs"),
    LO = await from("logic.mjs"),
    SD = await from("spelldamage.mjs"),
    SS = await from("spellsaves.mjs"),
    SL = await from("spellsavelogic.mjs"),
    DC = await from("dcs.mjs"),
    SE = await from("spellend.mjs"),
    SFL = await from("selfeffectlogic.mjs"),
    SO = await from("sources.mjs"),
    AL = await from("auralogic.mjs"),
    LG = await from("spelldamagelogic.mjs");
  const AR = await from("attackriders.mjs").catch(() => null),
    SF = await from("selfeffects.mjs").catch(() => null); /* not in 0.14.10 */
  DC.dcHooks();
  SD.spellDamageHooks();
  SE.spellEndHooks();
  SS.tiedHooks?.();
  SF?.selfEffectHooks();
  Hooks.on("createChatMessage", m => {
    if (LO.isCastCard(m))
      later(async () => {
        await SO.recordRunning(m);
        await BU.handleCast(m);
      });
  });
  if (AR) Hooks.on("createChatMessage", m => queueMicrotask(() => AR.attackRider(m)));
  AR?.attackRiderHooks?.();
  for (const [uuid, e] of Object.entries(BOOK.effects))
    w.know({
      uuid,
      name: e.name,
      type: "effect",
      system: e.system,
      toObject: () =>
        structuredClone({ name: e.name, type: "effect", img: "", flags: {}, _stats: { compendiumSource: uuid }, system: e.system }),
    });
  const idle = async () => {
    for (let i = 0; i < 8; i++) {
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
    w.peace();
    canvas.scene = null;
  };
  const actor = (o = {}) => {
    const a = w.actor({ hp: 50, max: 50, ...o });
    a.alliance = a.type === "npc" ? "foe" : "party";
    a.isAllyOf = b => a.alliance === b.alliance;
    a.level = 1;
    a.toggleRollOption = async () => null;
    if (o.undead) {
      a.modeOfBeing = "undead";
      a.traits.add("undead");
      a.attributes.hp.negativeHealing = true;
    }
    if (o.at) Object.assign(a.token, { x: o.at[0] * 100, y: o.at[1] * 100, width: 1, height: 1 });
    return a;
  };
  const goblin = (o = {}) => actor({ type: "npc", name: "Goblin", ...o });
  const merge = (a, b) => {
    for (const [k, v] of Object.entries(b))
      if (v && typeof v === "object" && !Array.isArray(v) && a[k] && typeof a[k] === "object") merge(a[k], v);
      else a[k] = v;
  };
  let made = 0;
  const item = (name, who, { overlay = null } = {}) => {
    const src = structuredClone(BOOK.spells[name] ?? BOOK.actions[name] ?? BOOK.items[name]),
      system = src.system;
    if (overlay) merge(system, Object.values(system.overlays).find(x => x.name === overlay || x.system.time?.value === overlay).system);
    /* SpellPF2e#prepareBaseData, 8.7.2 */
    for (const p of Object.values(system.damage ?? {})) {
      p.kinds = new Set(p.kinds?.length ? p.kinds : ["damage"]);
      if (system.defense?.save?.statistic) p.kinds.add("damage");
    }
    /* the packs' build gives every item its slug */
    system.slug ??= name
      .toLowerCase()
      .replace(/['’]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const id = `h${++made}`;
    return w.know({
      id,
      uuid: `Item.${id}`,
      type: src.type,
      name,
      slug: system.slug,
      rank: system.level?.value ?? 1,
      actor: who,
      flags: {},
      system,
      description: system.description.value,
      spellcasting: { statistic: { dc: { value: 17 } } },
      toObject: () => structuredClone({ name, type: src.type, flags: {}, system: src.system }),
    });
  };
  /* 0.14.18: every card here is a player's, so what the guard takes off such a card is gone here too (the healing bonus's number was, live).
     byGM: a mark the GM's page puts on it itself (a mirror image) */
  const { forgedKeys } = await from("guardlogic.mjs");
  const post = async (who, it, context, { flags = {}, pf2e = {}, byGM = false, ...more } = {}) => {
    if (flags[ID] && !byGM) {
      const forged = forgedKeys(flags[ID]);
      flags = { ...flags, [ID]: Object.fromEntries(Object.entries(flags[ID]).filter(([k]) => !forged.includes(k))) };
    }
    const m = await ChatMessage.implementation.create({
      actor: who,
      item: it,
      token: who.token,
      speaker: { token: who.token.id },
      ...more,
      flags: {
        pf2e: {
          origin: { type: it.type, uuid: it.uuid, castRank: it.rank, rollOptions: context ? [] : ["origin:action:slug:cast-a-spell"] },
          ...(context ? { context } : { casting: { id: "x" } }),
          ...pf2e,
        },
        ...flags,
      },
    });
    await idle();
    return m;
  };
  const at = list => ({ [ID]: { targets: list.map(a => a.token.uuid) } });
  /* the marks a person sets on the damage card with PF2e Toolbelt */
  const picks = (...list) => ({ ...at(list), [TB]: { targetHelper: { targets: list.map(a => a.token.uuid) } } });
  const cast = (who, it, ...t) => post(who, it, null, { flags: at(t) });
  const save = (who, it, d, { stat = it.system.defense?.save?.statistic ?? "reflex", options = [], context = {} } = {}) =>
    post(who, it, {
      type: "saving-throw",
      outcome: DEGREES[d],
      dc: { value: 17, slug: stat },
      domains: ["saving-throw", stat],
      options,
      ...context,
    });
  const attack = (who, it, t, d, more = {}) =>
    post(who, it, { type: "attack-roll", outcome: DEGREES[d], target: { token: t.token.uuid, actor: t.uuid }, ...more });
  const damage = (who, it, total, t = [], flags = at(t), pf2e = {}) => {
    const parts = Object.values(it.system.damage ?? {}),
      r = new w.DamageRoll("1d8", total);
    r.kinds = new Set(parts.flatMap(p => [...p.kinds]));
    r.instances = parts.map(p => ({ type: p.type }));
    return post(who, it, { type: "damage-roll", options: [] }, { rolls: [r], flags, pf2e });
  };
  const persistentLink = (who, it, t, total) => {
    const r = new w.DamageRoll("1", total);
    r.instances = [{ type: "fire", persistent: true }];
    return post(who, it, { type: "damage-roll", options: [] }, { rolls: [r], flags: at([t]) });
  };
  const lost = a => a.system.attributes.hp.value - 50;
  const conds = a =>
    a.itemTypes.condition
      .map(c => `${c.slug}${c.value == null ? "" : ` ${c.value}`}`)
      .sort()
      .join(", ");
  const fx = a =>
    a.itemTypes.effect
      .map(e => e.name)
      .sort()
      .join(", ");
  const rows = m => Object.values(m.flags[ID]?.spellSaves ?? {}).flatMap(s => s.rows);
  const me = actor({ name: "Caster" });

  /* ---------- spell attacks: Player Core ---------- */
  await check("he-1 Tangle Vine: a critical hit immobilizes and slows, a hit only slows, a miss nothing; the Undo clears it", async () => {
    for (const [d, on, cond] of [
      [3, "Spell Effect: Tangle Vine", "immobilized"],
      [2, "Spell Effect: Tangle Vine", ""],
      [1, "", ""],
    ]) {
      const g = goblin(),
        s = item("Tangle Vine", me);
      await cast(me, s, g);
      const m = await attack(me, s, g, d);
      assert.deepEqual([fx(g), conds(g)], [on, cond], DEGREES[d]);
      if (d > 1) {
        assert.ok(
          rows(m).some(r => /Escape/.test(r.text ?? "")),
          "the Escape isn't said"
        );
        await SS.undoSpellSaves(m, "attack");
        assert.deepEqual([fx(g), conds(g)], ["", ""], "undone");
      }
    }
  });
  await check("he-2 Ignition and Needle Darts: persistent damage on a critical hit only, beside the doubled damage", async () => {
    for (const name of ["Ignition", "Needle Darts"])
      for (const [d, want] of [
        [3, -26],
        [2, -8],
        [1, 0],
      ]) {
        const g = goblin(),
          s = item(name, me);
        await cast(me, s, g);
        await attack(me, s, g, d);
        await damage(me, s, 8, [g]);
        assert.equal(lost(g), want, `${name}, ${DEGREES[d]}`);
      }
  });
  await check("he-3b (0.14.24) a reaction turns the critical into a hit, or a miss, after the card posted", async () => {
    const EBF = "flags.lythara-encounter-builder.degree";
    for (const [name, to] of [["Ignition", 2], ["Ignition", 1], ["Needle Darts", 2]]) {
      const g = goblin(),
        s = item(name, me);
      await cast(me, s, g);
      const m = await attack(me, s, g, 3);
      assert.notEqual(lost(g), 0, `${name}: the critical's persistent damage is on`);
      await m.update({ [EBF]: to });
      await idle();
      assert.equal(lost(g), 0, `${name}: and off again`);
      await damage(me, s, 8, [g]);
      assert.equal(lost(g), to === 2 ? -8 : 0);
    }
    const g = goblin(),
      s = item("Tangle Vine", me);
    await cast(me, s, g);
    const m = await attack(me, s, g, 3),
      crit = [fx(g), conds(g)].join();
    await m.update({ [EBF]: 2 });
    await idle();
    assert.equal(fx(g), "Spell Effect: Tangle Vine");
    assert.notEqual([fx(g), conds(g)].join(), crit);
  });
  await check("he-3 a spell attack rerolled with a hero point: the first result's rider comes off, the second's goes on", async () => {
    const g = goblin(),
      s = item("Tangle Vine", me);
    await cast(me, s, g);
    let m = await attack(me, s, g, 3);
    await m.delete();
    m = await attack(me, s, g, 1, { isReroll: true });
    assert.deepEqual([fx(g), conds(g)], ["", ""]);
    const h = goblin();
    m = await attack(me, s, h, 1);
    await m.delete();
    await attack(me, s, h, 2, { isReroll: true });
    assert.equal(fx(h), "Spell Effect: Tangle Vine");
  });
  await check("he-4 Percussive Impact deafens in its plain sentence on a critical hit only", async () => {
    for (const [d, want] of [
      [3, /deafened/],
      [2, /^$/],
    ]) {
      const g = goblin(),
        s = item("Percussive Impact", me);
      await cast(me, s, g);
      await attack(me, s, g, d);
      assert.match(conds(g), want, DEGREES[d]);
    }
  });

  /* ---------- saves and damage ---------- */
  await check(
    "he-5 Earth's Bile: the persistent damage rolled from its link first doesn't stand in for the spell's own damage",
    async () => {
      const g = goblin(),
        s = item("Earth's Bile", me);
      await cast(me, s, g);
      await save(g, s, 1);
      await persistentLink(me, s, g, 1);
      await damage(me, s, 8, [g]);
      assert.equal(lost(g), -18);
    }
  );
  await check("he-33 a Toolbelt save row that moves to the damage card is the same save: its persistent damage goes on once, a reroll there replaces it, the next round's save counts anew", async () => {
    const s = item("Earth's Bile", me),
      row = (d, die) => ({ null: { dc: 17, basic: true, statistic: "reflex", saves: { [g.token.id]: { die, value: die + 7, success: ["criticalFailure", "failure", "success", "criticalSuccess"][d], statistic: "reflex", roll: `r${die}` } } } }),
      g = goblin(),
      write = async (m, saveVariants) => {
        await m.update({ [`flags.${TB}.targetHelper`]: { item: s.uuid, targets: [`Scene.s.Token.${g.token.id}`], saveVariants } });
        await idle();
      },
      clear = async m => {
        delete m.flags[TB];
        await idle();
      };
    canvas.scene = { tokens: { get: id => (id === g.token.id ? g.token : null) } };
    const known = globalThis.fromUuid;
    globalThis.fromUuid = async u => (u.endsWith(`.Token.${g.token.id}`) ? g.token : known(u));
    const c = await cast(me, s, g);
    await write(c, row(1, 5));
    assert.equal(lost(g), -10);
    await clear(c);
    const d = await damage(me, s, 8, [g]);
    await write(d, row(1, 5));
    assert.equal(lost(g), -18, "moved, not saved again");
    /* the page is loaded again (the module's memory is gone), then Toolbelt touches the damage card */
    const again = await import(new URL("scripts/dcs.mjs?again", root).href);
    await again.onToolbeltSaves(d);
    await idle();
    assert.equal(lost(g), -18, "not put on again after a reload");
    await write(d, row(2, 12));
    assert.equal(lost(g), -4, "rerolled into a success");
    await write(d, row(1, 6));
    const d2 = await damage(me, s, 8, [g]);
    await write(d2, row(1, 6));
    assert.equal(lost(g), -36, "a second round's save with the same die");
    /* the chat is cleared: the same roll on a new cast is a new save */
    const before = lost(g);
    game.messages.delete?.(d2.id);
    if (game.messages.get(d2.id)) await d2.delete();
    const c3 = await cast(me, s, g);
    await write(c3, row(1, 6));
    assert.equal(lost(g), before - 10, "after the cards were deleted");
    globalThis.fromUuid = known;
  });
  await check("he-6 Force Barrage: three shards rolled one by one at one target all count", async () => {
    const g = goblin(),
      s = item("Force Barrage", me);
    await cast(me, s, g);
    for (let i = 0; i < 3; i++) await damage(me, s, 3, [g]);
    assert.equal(lost(g), -9);
  });
  await check(
    "he-7 basic saves (Electric Arc, Frostbite): nothing, half, all, double; Frostbite's weakness only on a critical failure",
    async () => {
      for (const name of ["Electric Arc", "Frostbite"])
        for (const [d, want] of [
          [3, 0],
          [2, -4],
          [1, -8],
          [0, -16],
        ]) {
          const g = goblin(),
            s = item(name, me);
          await cast(me, s, g);
          await save(g, s, d);
          await damage(me, s, 8, [g]);
          assert.deepEqual([lost(g), fx(g)], [want, name === "Frostbite" && !d ? "Spell Effect: Frostbite" : ""], `${name}, ${DEGREES[d]}`);
        }
    }
  );
  await check("he-8 Fear by degree, and nothing on a mindless undead", async () => {
    for (const [d, want] of [
      [3, ""],
      [2, "frightened 1"],
      [1, "frightened 2"],
      [0, "fleeing, frightened 3"],
    ]) {
      const g = goblin(),
        s = item("Fear", me);
      await cast(me, s, g);
      await save(g, s, d);
      assert.equal(conds(g), want);
    }
    const z = goblin({ undead: true }),
      s = item("Fear", me);
    z.attributes.immunities = [{ type: "mental" }];
    await cast(me, s, z);
    await save(z, s, 0);
    assert.equal(conds(z), "");
  });
  await check("he-9 Grease: falling prone from its Reflex save or an Acrobatics check to Balance; an object's save never", async () => {
    for (const [type, stat] of [
      ["saving-throw", "reflex"],
      ["skill-check", "acrobatics"],
    ])
      for (const [d, want] of [
        [2, ""],
        [1, "prone"],
        [0, "prone"],
      ]) {
        const g = goblin(),
          s = item("Grease", me);
        await cast(me, s, g);
        await save(g, s, d, { stat, options: ["area-effect", "inflicts:prone"], context: { type, domains: [stat] } });
        assert.equal(conds(g), want, `${type} ${DEGREES[d]}`);
      }
    const g = goblin(),
      s = item("Grease", me);
    await cast(me, s, g);
    await save(g, s, 0);
    assert.equal(conds(g), "");
  });

  /* ---------- healing ---------- */
  await check(
    "he-10 Heal by kind: heals the living, harms the undead by its save, and says so when the wrong version is rolled",
    async () => {
      for (const [overlay, undead, want] of [
        ["1", false, 12],
        ["1", true, -12],
        ["3", false, 12],
        ["3", true, -12],
        ["Heal (vs. Living)", false, 12],
        ["Heal (vs. Living)", true, 0],
        ["Heal (vs. Undead)", false, 0],
        ["Heal (vs. Undead)", true, -12],
      ]) {
        const t = actor({ name: "Target", type: undead ? "npc" : "character", max: 100, undead }),
          s = item("Heal", me, { overlay });
        await cast(me, s, t);
        await damage(me, s, 12, [t]);
        if (undead) await save(t, s, 1);
        assert.equal(lost(t), want, `${overlay} at ${undead ? "undead" : "living"}`);
      }
    }
  );
  await check("he-50 one Heal for the living and the undead in Channeler's Stance: the healing bonus heals, and never harms", async () => {
    const heals = { slug: "channelers-stance-healing", selectors: ["spell-healing"] },
      hurts = { slug: "channelers-stance-damage", selectors: ["spell-damage"] },
      mod = (slug, more = {}) => ({ slug, type: "status", modifier: 3, enabled: true, ignored: false, ...more });
    const only = LG.healingOnly;
    /* as PF2e 8.7.2 makes the card: the damage bonus tested and ignored, the healing one on */
    assert.equal(only([mod("channelers-stance-damage", { enabled: false, ignored: true }), mod("channelers-stance-healing")], [heals, hurts]), 3);
    /* Heal as an apparition spell: its damage has a bonus of its own, which only gave way to the healing one */
    assert.equal(only([mod("channelers-stance-damage", { enabled: false }), mod("channelers-stance-healing")], [heals, hurts]), 0);
    assert.equal(only([mod("channelers-stance-damage", { enabled: false, modifier: 1 }), mod("channelers-stance-healing")], [heals, hurts]), 2);
    assert.equal(only([mod("channelers-stance-healing", { enabled: false })], [heals]), 0, "switched off");
    assert.equal(only([mod("both")], [{ slug: "both", selectors: ["spell-healing", "spell-damage"] }]), 0, "a bonus to both");
    assert.equal(only([mod("unknown")], [heals]), 0, "a modifier nobody can place stays");
    for (const [name, undead, d, want] of [["Heal", false, null, 12], ["Heal", true, 1, -9], ["Heal", true, 0, -18], ["Heal", true, 2, -4], ["Heal", true, 3, 0]]) {
      const t = actor({ name: "Target", type: undead ? "npc" : "character", max: 100, undead }),
        s = item(name, me, { overlay: "3" });
      await cast(me, s, t);
      /* a player's roll: the number is the GM's page's own, read as the card arrives, though the stance ends before the save */
      me.rules = [{ key: "FlatModifier", slug: "channelers-stance-healing", selector: ["spell-healing"] }];
      const m = await damage(me, s, 12, [t], at([t]), { modifiers: [mod("channelers-stance-healing")] });
      me.rules = [];
      if (d != null) await save(t, s, d);
      assert.equal(lost(t), want, `${name} ${undead ? "undead" : "living"} ${d}`);
      if (want < 0) assert.deepEqual(LG.damageWords(Object.values(m.flags[ID].spellDamage.rows)), ["Target (3): the healing bonus taken off before the save, since this harms."]);
      assert.ok(!LG.damageWords(Object.values(m.flags[ID].spellDamage.rows), { gm: false }).join().includes("bonus"), "not on a player's page");
    }
    /* what the roller's page writes on its card is only what the guard lets through, and no number of its own */
    const change = {},
      card = { rolls: [{ kinds: new Set(["damage", "healing"]) }], actor: me, updateSource: c => Object.assign(change, c) },
      foe = goblin();
    game.user.targets = [{ document: foe.token }];
    SD.stampDamageTargets(card, { flags: { pf2e: { context: { type: "damage-roll" }, origin: { type: "spell" }, modifiers: [mod("channelers-stance-healing")] } } }, game.user.id);
    delete game.user.targets;
    assert.deepEqual(Object.keys(change), [`flags.${ID}.targets`]);
    /* a player's own number on the card counts for nothing */
    const t = actor({ name: "Target", type: "npc", max: 100, undead: true }),
      s = item("Heal", me, { overlay: "3" });
    await cast(me, s, t);
    await damage(me, s, 12, [t], { [ID]: { targets: [t.token.uuid], healingOnly: 9 } });
    await save(t, s, 1);
    assert.equal(lost(t), -12, "forged");
  });
  await check("he-51 Force Barrage with both foes targeted: a shard is for one creature, so nobody takes it and the player is told; aimed anew each counts; an ally left targeted is no foe", async () => {
    const g = goblin(),
      h = goblin({ name: "Wolf" }),
      ally = actor({ name: "Ally" }),
      s = item("Force Barrage", me);
    await cast(me, s, g, h);
    const m = await damage(me, s, 5, [g, h]);
    assert.deepEqual([lost(g), lost(h)], [0, 0]);
    const said = gm => LG.damageWords(Object.values(m.flags[ID].spellDamage.rows), { gm }).join(" ");
    for (const gm of [true, false]) assert.match(said(gm), /^Goblin, Wolf: each shot has a target of its own.*roll the damage again\.$/, `gm ${gm}`);
    /* aimed one at a time, the refused roll is no shard used up */
    await damage(me, s, 5, [g]);
    await damage(me, s, 3, [h]);
    await damage(me, s, 2, [g]);
    assert.deepEqual([lost(g), lost(h)], [-7, -3]);
    const n = await damage(me, item("Force Barrage", me), 4, [g, ally]);
    assert.deepEqual([lost(g), lost(ally)], [-11, 0]);
    const words = gm => LG.damageWords(Object.values(n.flags[ID].spellDamage.rows), { gm }).join(" ");
    assert.match(words(true), /Ally: not an enemy/);
    assert.equal(words(false), "", "nothing for the player to do");
    /* the GM takes one off the card's targets instead */
    const o = await damage(me, item("Force Barrage", me), 4, [g, h], picks(g, h));
    await o.update({ [`flags.${TB}.targetHelper.targets`]: [g.token.uuid] });
    await idle();
    assert.deepEqual([lost(g), lost(h), Object.keys(o.flags[ID].spellDamage.rows).length], [-15, -3, 1]);
    /* refused, and then one of the two dies: the old roll still hurts nobody */
    const d = goblin({ name: "Doomed" }),
      q = await damage(me, item("Force Barrage", me), 4, [g, d]);
    Object.defineProperty(d, "isDead", { value: true });
    d.system.attributes.hp.value = 0;
    await later(() => SD.handleSpellDamage(q));
    await idle();
    assert.equal(lost(g), -15);
    /* 0.14.21: refused, rolled again, and then the mark taken off the old card: that card stays void; not one whose damage wasn't rolled again (above) */
    const v = goblin({ name: "Victim" }),
      x = goblin({ name: "Other" }),
      vb = item("Force Barrage", me);
    await cast(me, vb, v, x);
    const old = await damage(me, vb, 5, [v, x], picks(v, x));
    await damage(me, vb, 4, [v]);
    await old.update({ [`flags.${TB}.targetHelper.targets`]: [v.token.uuid] });
    await idle();
    assert.deepEqual([lost(v), lost(x)], [-4, 0]);
    assert.match(LG.damageWords(Object.values(old.flags[ID].spellDamage.rows), { gm: true }).join(" "), /roll the damage again/);
    await old.update({ [`flags.${TB}.targetHelper.targets`]: [x.token.uuid] });
    await idle();
    assert.deepEqual([lost(v), lost(x)], [-4, 0], "aimed at the other one");
    /* all three rolled before anyone noticed: each counts once its mark is off, the newest first too */
    const vc = item("Force Barrage", me);
    await cast(me, vc, v, x);
    const three = [];
    for (const n of [2, 3, 4]) three.push(await damage(me, vc, n, [v, x], picks(v, x)));
    for (const c of [...three].reverse()) {
      await c.update({ [`flags.${TB}.targetHelper.targets`]: [v.token.uuid] });
      await idle();
    }
    assert.deepEqual([lost(v), lost(x)], [-13, 0], "all three shards");
    /* one struck, another added after it */
    const j = await damage(me, item("Force Barrage", me), 1, [g], picks(g));
    await j.update({ [`flags.${TB}.targetHelper.targets`]: [g.token.uuid, h.token.uuid] });
    await idle();
    assert.deepEqual([lost(g), lost(h)], [-16, -3]);
    assert.match(LG.damageWords(Object.values(j.flags[ID].spellDamage.rows), { gm: true }).join(" "), /struck another already/);
    /* a hidden creature isn't named to the player */
    h.token.hidden = true;
    const k = await damage(me, item("Force Barrage", me), 4, [g, h]);
    assert.doesNotMatch(LG.damageWords(Object.values(k.flags[ID].spellDamage.rows), { gm: false }).join(" "), /Wolf/);
  });
  await check("he-52 Electric Arc takes two: a third foe targeted stops the roll, two and an ally or a dead goblin don't; saves rolled before still count", async () => {
    const g = goblin(),
      h = goblin({ name: "Wolf" }),
      k = goblin({ name: "Boar" }),
      dead = goblin({ name: "Corpse", hp: 0 }),
      ally = actor({ name: "Ally" }),
      s = item("Electric Arc", me);
    Object.defineProperty(dead, "isDead", { value: true });
    await cast(me, s, g, h, k);
    for (const x of [g, h, k]) await save(x, s, 1);
    const m = await damage(me, s, 6, [g, h, k]);
    assert.deepEqual([g, h, k].map(lost), [0, 0, 0]);
    assert.match(LG.damageWords(Object.values(m.flags[ID].spellDamage.rows), { gm: false }).join(" "), /it takes 2 creatures and more are targeted/);
    await damage(me, s, 6, [g, h]);
    assert.deepEqual([g, h, k].map(lost), [-6, -6, 0]);
    const s2 = item("Electric Arc", me),
      was = lost(dead);
    await cast(me, s2, g, h, ally, dead);
    for (const x of [g, h, ally]) await save(x, s2, 1);
    await damage(me, s2, 6, [g, h, ally, dead]);
    assert.deepEqual([lost(g), lost(h), lost(ally), lost(dead)], [-12, -12, 0, was]);
    for (const [line, html, want] of [
      ["1 or 2 creatures", "<p>Each target takes damage.</p>", 2],
      ["1 creature", "<p>The target and each creature in a cone take damage.</p>", null],
      ["1 creature", "<p>You can target two additional creatures.</p>", null],
      ["your familiar", "", null],
      ["1 willing creature", "", null],
      ["1 item of 2 Bulk or less", "", null],
    ])
      assert.equal(LG.harmLimit(LO.targetLimit(line, html, 1), line, html), want, line);
  });
  await check("he-53 a weapon spell takes the weapon in hand, not the one in its sheath; two in hand are asked about, on the owner's page too", async () => {
    const weapon = (a, id, ...opts) =>
        a.items.set(id, { id, _id: id, type: "weapon", category: "simple", flags: {}, system: { traits: {} }, getRollOptions: () => opts }),
      chosen = a => a.itemTypes.effect[0]?.system.rules.find(r => r.key === "ChoiceSet").selection,
      a = actor({ name: "Wizard" });
    weapon(a, "staff", "item:melee", "item:equipped");
    weapon(a, "dagger", "item:melee");
    let m = await cast(me, item("Runic Weapon", me), a);
    assert.deepEqual([m.flags[ID].buff.rows[0].state, chosen(a)], ["on", "staff"]);
    const b = actor({ name: "Fighter" });
    weapon(b, "staff", "item:melee", "item:equipped");
    weapon(b, "dagger", "item:melee", "item:equipped");
    m = await cast(me, item("Runic Weapon", me), b);
    const row = m.flags[ID].buff.rows[0];
    assert.equal(row.state, "choice");
    assert.deepEqual(LO.cardWords("Spell Effect: Runic Weapon", [row], { gm: false }), []);
    assert.match(LO.cardWords("Spell Effect: Runic Weapon", [{ ...row, mine: true }], { gm: false }).join(), /drag it onto Fighter/);
    const two = [{ id: "bow", options: ["item:ranged", "item:equipped"] }, { id: "staff", options: ["item:melee", "item:equipped"] }],
      ids = two.map(i => i.id);
    assert.deepEqual(LO.inHand(ids, two, "<p>You hurl a held melee weapon with which you are trained at the target</p>"), ["staff"]);
    assert.deepEqual(LO.inHand(ids, two, "1 weapon that is unattended or wielded by a willing creature"), ids);
    assert.deepEqual(LO.inHand(ids, two, "1 weapon"), ids, "a text that asks for no hand");
    assert.deepEqual(LO.inHand(ids, two.map(i => ({ ...i, options: [] })), "a held melee weapon"), ids, "nothing in hand: the table chooses");
  });
  await check("he-54 Hand of the Apprentice lasts for its one throw: gone when the spell misses or the weapon's damage is rolled; a reroll that hits brings it back", async () => {
    const OS = await from("onestrike.mjs"),
      slug = "spell-effect-hand-of-the-apprentice",
      a = actor({ name: "Wizard" }),
      g = goblin(),
      s = item("Ignition", a);
    s.slug = "hand-of-the-apprentice";
    const put = () => a.createEmbeddedDocuments("Item", [{ name: "Spell Effect: Hand of the Apprentice", type: "effect", flags: { system: { rulesSelections: { weapon: "staff" } } }, system: { slug, rules: [] } }]),
      on = () => fx(a) !== "",
      see = async m => {
        const step = OS.oneStrikeKind(m);
        if (step) await later(() => OS.handleOneStrike(m, step));
        return step;
      },
      strike = (type, id, outcome) => post(a, s, { type, outcome, options: ["action:strike", `item:id:${id}`] });
    await put();
    assert.equal(await see(await attack(a, s, g, 2)), "hit");
    assert.ok(on(), "a hit waits for the damage");
    await see(await strike("damage-roll", "dagger"));
    assert.ok(on(), "another weapon's damage");
    await see(await strike("damage-roll", "staff"));
    assert.ok(!on(), "the thrown weapon's damage");
    await put();
    await see(await attack(a, s, g, 1));
    assert.ok(!on(), "a miss");
    await see(await attack(a, s, g, 2, { isReroll: true }));
    assert.ok(on(), "rerolled into a hit");
    assert.equal(OS.oneStrikeKind(await attack(a, item("Ignition", a), g, 1)), null, "another spell's miss");
  });
  await check("he-55 Escape from Tangle Vine: by the spell DC, whatever DC the card had; a failure, another creature's Escape and another target change nothing; the Undo and a reroll put it back", async () => {
    const MV = await from("maneuvers.mjs"),
      ML = await from("maneuverlogic.mjs"),
      esc = async (who, t, total, outcome, { die = 10, ...more } = {}) => {
        const roll = new w.DamageRoll("1d20", total);
        roll.dice = [{ total: die }];
        const m = await post(who, item("Tangle Vine", who), { type: "skill-check", outcome, options: ["action:escape"], target: { token: t.token.uuid, actor: t.uuid }, ...more }, { rolls: [roll] });
        await later(() => MV.handleManeuver(m));
        await idle();
        return m;
      },
      vine = async d => {
        const g = goblin(),
          s = item("Tangle Vine", me);
        await cast(me, s, g);
        await attack(me, s, g, d);
        return g;
      },
      VINE = "Spell Effect: Tangle Vine",
      say = (m, gm = true) => ML.maneuverWords(m.flags[ID].maneuver.rows, { gm }).join(" ");
    /* her spell DC is 17; PF2e's card asked 12 */
    let g = await vine(3);
    assert.deepEqual([fx(g), conds(g)], [VINE, "immobilized"]);
    let m = await esc(g, me, 14, "success");
    assert.deepEqual([fx(g), conds(g)], [VINE, "immobilized"], "14 is enough for 12, not for 17");
    assert.equal(say(m), "Goblin doesn't escape Caster: Tangle Vine stays (14 against the spell DC 17).");
    assert.equal(say(m, false), "Goblin doesn't escape Caster: Tangle Vine stays (against the spell DC).");
    const other = actor({ name: "Other" });
    await esc(g, other, 30, "criticalSuccess");
    assert.equal(fx(g), VINE, "escaping somebody else");
    const h = goblin({ name: "Friend" });
    await esc(h, me, 30, "criticalSuccess");
    assert.equal(fx(g), VINE, "somebody else escaping");
    m = await esc(g, me, 17, "success");
    assert.deepEqual([fx(g), conds(g)], ["", ""]);
    assert.equal(say(m), "Goblin escapes Caster: Tangle Vine ends (17 against the spell DC 17).");
    await later(() => MV.undoManeuver(m));
    assert.equal(fx(g), VINE, "undone");
    /* a plain hit; a natural 20 one short; a hero point's reroll into a failure */
    g = await vine(2);
    m = await esc(g, me, 16, "success", { die: 20 });
    assert.equal(fx(g), "", "a natural 20");
    /* a feat that makes the card's failure a success does so here too; a monster's own plain hold goes before its spell's */
    const f = await vine(2);
    await esc(f, me, 11, "success", { dc: { value: 12 } });
    assert.equal(fx(f), "", "shifted");
    const mage = goblin({ name: "Mage" }),
      hero = actor({ name: "Hero" }),
      s2 = item("Tangle Vine", mage);
    await cast(mage, s2, hero);
    await attack(mage, s2, hero, 2);
    assert.equal(fx(hero), VINE);
    await hero.increaseCondition("grabbed");
    await esc(hero, mage, 12, "success");
    assert.deepEqual([fx(hero), conds(hero)], [VINE, ""], "the monster's grab");
    await m.delete();
    await esc(g, me, 12, "success", { isReroll: true });
    assert.equal(fx(g), VINE, "rerolled into a failure");
    m = await esc(g, me, 7, "failure");
    assert.match(say(m), /can't try to Escape again/, "10 under the spell DC");
    /* 0.14.21: a critical failure on its own turn: the card's Escape button waits for its next turn; an undone one doesn't count */
    {
      const DC = await from("dcs.mjs"),
        k = await vine(2),
        kept = [game.combat, game.combats],
        c = w.fight(k, me);
      c.started = true;
      const bad = await esc(k, me, 3, "criticalFailure");
      assert.ok(bad.flags[ID].maneuver.rows.some(r => r.state === "no-escape"));
      assert.deepEqual([DC.escapeBarred(k), DC.escapeBarred(me)], [true, false]);
      c.next();
      assert.equal(DC.escapeBarred(k), true, "the other's turn");
      c.next();
      assert.equal(DC.escapeBarred(k), false, "its next turn");
      const again = await esc(k, me, 3, "criticalFailure");
      assert.equal(DC.escapeBarred(k), true);
      await later(() => MV.undoManeuver(again));
      assert.equal(DC.escapeBarred(k), false, "undone");
      [game.combat, game.combats] = kept;
    }
    for (const [text, want] of [
      ["It can attempt to Escape against your spell DC to remove the penalty.", true],
      ["makes it Immobilized for 1 round or until the creature Escapes (against your spell DC), whichever comes first.", true],
      ["This ends if the target Escapes against your spell DC or breaks the Rope.", true],
      ["Creatures can attempt to Escape to remove these effects.", true],
      ["A creature encased in rock can attempt to Escape against your spell DC to end the effect.", true],
      ["Immobilized until the end of your next turn, but it can Escape.", true],
      ["Grabbed until the spell ends or it Escapes.", true],
      ["until the spell's duration or until the target Escapes.", true],
      ["A creature can remove this penalty with a successful Escape against your spell DC.", true],
      ["If the target Escapes from the mass of tentacles (using your spell DC as the Escape DC), the spell ends.", true],
      ["The targeted foe can attempt to Escape against your spell DC. If it succeeds, the spell ends.", true],
      ["to determine the counteract DC (for example, the Escape DC for grabbed).", false],
      ["to checks to Grapple, and to the DC for creatures to Escape from you.", false],
      ["When they attempt to Escape an effect that has them Immobilized, Grabbed, or Restrained, they automatically succeed", false],
      ["automatically succeed at attempts to Escape an effect that has you Immobilized", false],
    ])
      assert.equal(ML.letsEscape(text), want, text);
  });
  await check("he-11 Lay on Hands: an ally is healed and gets +2 AC; the champion's own body is healed with no AC bonus", async () => {
    const champion = actor({ name: "Champion", max: 100 }),
      ally = actor({ name: "Ally", max: 100 }),
      s = item("Lay on Hands", champion, { overlay: "Lay on Hands (Healing)" });
    await cast(champion, s, ally);
    await damage(champion, s, 6, [ally]);
    assert.deepEqual([lost(ally), fx(ally)], [6, "Spell Effect: Lay on Hands"]);
    await cast(champion, s, champion);
    await damage(champion, s, 6, [champion]);
    assert.deepEqual([lost(champion), fx(champion)], [6, ""]);
  });
  await check(
    "he-12 Garden of Healing heals those picked; when it ends they can't be healed by another for 10 minutes; the Undo clears that",
    async () => {
      const a = actor({ name: "Healer", max: 100 }),
        b = actor({ name: "Ally", max: 100 }),
        s = item("Garden of Healing", a);
      await cast(a, s);
      await damage(a, s, 3, [], picks(a, b));
      assert.deepEqual([lost(a), lost(b)], [3, 3]);
      await w.pass(61);
      await idle();
      const ended = w.cards("spellEnd").at(-1);
      assert.deepEqual([fx(a), fx(b)], ["Spell Effect: Garden of Healing", "Spell Effect: Garden of Healing"]);
      await cast(a, s);
      await damage(a, s, 3, [], picks(b));
      assert.equal(lost(b), 3, "healed again inside the 10 minutes");
      await SE.undoSpellEnd(ended);
      assert.equal(fx(b), "");
    }
  );
  const table = (...list) => {
    const tokens = [],
      scene = { id: "s1", grid: { size: 100, distance: 5 }, tokens, regions: [] };
    tokens.contents = tokens;
    tokens.get = i => tokens.find(t => t.id === i);
    canvas.scene = scene;
    for (const a of list) {
      a.token.parent = scene;
      tokens.push(a.token);
    }
    return scene;
  };
  const area = (scene, card, it, areaShape, x, y, feet) => {
    /* an emanation is placed around a token: its shape keeps that token's square */
    const base = { type: "token", x: (x - 0.5) * 100, y: (y - 0.5) * 100, width: 1, height: 1 };
    const r = {
      shapes: [areaShape === "emanation" ? { type: "emanation", base } : { type: "circle" }],
      id: `r${++made}`,
      parent: scene,
      flags: { pf2e: { messageId: card.id, origin: { type: "spell", uuid: it.uuid }, areaShape } },
      testPoint: p => Math.hypot(p.x - x * 100, p.y - y * 100) <= feet * 20,
    };
    scene.regions.push(r);
    Hooks.call("createRegion", r);
    return r;
  };
  await check("he-13 an emanation follows its caster: after a move, the allies beside them now are healed", async () => {
    const a = actor({ name: "Healer", max: 100, at: [10, 10] }),
      b = actor({ name: "Near", max: 100, at: [11, 10] }),
      c = actor({ name: "Far", max: 100, at: [21, 10] }),
      scene = table(a, b, c),
      s = item("Garden of Healing", a),
      m = await cast(a, s);
    area(scene, m, s, "emanation", 10.5, 10.5, 12);
    await damage(a, s, 3, [], picks(a, b));
    await w.pass(6);
    Object.assign(a.token, { x: 2000, y: 1000 });
    await damage(a, s, 3, [], picks(c));
    assert.deepEqual([lost(b), lost(c)], [3, 3]);
  });
  await check("he-58 0.14.26: an emanation still follows its caster after its first roll was undone", async () => {
    const { undoSpellDamage } = await from("spelldamage.mjs");
    const a = actor({ name: "Healer", max: 100, at: [10, 10] }),
      b = actor({ name: "Near", max: 100, at: [11, 10] }),
      c = actor({ name: "Far", max: 100, at: [21, 10] }),
      scene = table(a, b, c),
      s = item("Garden of Healing", a),
      m = await cast(a, s);
    area(scene, m, s, "emanation", 10.5, 10.5, 12);
    const one = await damage(a, s, 3);
    await undoSpellDamage(one);
    await idle();
    await w.pass(6);
    Object.assign(a.token, { x: 2000, y: 1000 });
    await damage(a, s, 3);
    assert.deepEqual([lost(b), lost(c)], [0, 3]);
  });
  await check("he-34 Garden of Healing as PF2e plays it (an aura spell has no area to place): each creature within 10 feet of the caster now, whoever is targeted; a dead goblin stays dead", async () => {
    const a = actor({ name: "Healer", max: 100, at: [10, 10] }),
      b = actor({ name: "Near", max: 100, at: [11, 10] }),
      c = actor({ name: "Far", max: 100, at: [21, 10] }),
      g = goblin({ max: 100, at: [10, 11] }),
      dead = goblin({ max: 100, hp: 0, at: [9, 10] }),
      s = item("Garden of Healing", a);
    Object.defineProperty(dead, "isDead", { value: true });
    table(a, b, c, g, dead);
    const was = lost(dead);
    await cast(a, s);
    await damage(a, s, 3, [], at([g]));
    assert.deepEqual([a, b, c, g].map(lost), [3, 3, 0, 3]);
    assert.equal(lost(dead), was);
    await w.pass(6);
    Object.assign(a.token, { x: 2000, y: 1000 });
    await damage(a, s, 3);
    assert.deepEqual([a, b, c, g].map(lost), [6, 3, 3, 3]);
    b.token.elevation = 60;
    Object.assign(b.token, { x: 2000, y: 1100 });
    const high = lost(b);
    const last = await damage(a, s, 3);
    assert.equal(lost(b), high, "flying 60 feet up");
    /* a card settled by the release before keeps its own list */
    b.token.elevation = 0;
    await last.update({ [`flags.${ID}.spellDamage.from`]: "toolbelt" });
    await last.update({ [`flags.${TB}.targetHelper.targets`]: [a.token.uuid] });
    await idle();
    assert.equal(lost(b), high, "an old card touched again");
    for (const [n, want] of [["Garden of Healing", true], ["Heal", false], ["Earth's Bile", false]])
      assert.equal(LG.pulses(BOOK.spells[n].system.description.value, BOOK.spells[n].system.traits.value), want, n);
    assert.equal(LG.pulses("<p>A creature other than you that enters the area or ends its turn within the area takes 2d6 cold damage.</p>", ["aura"]), false);
  });
  await check("he-14 a sustained burst aimed anew each round (Earth's Bile) strikes who is in the new burst, not the old one", async () => {
    const a = actor({ name: "Caster", at: [10, 10] }),
      g = goblin({ at: [20, 20] }),
      h = goblin({ at: [30, 30] }),
      scene = table(a, g, h),
      s = item("Earth's Bile", a),
      m = await cast(a, s);
    w.fight(a, g, h);
    area(scene, m, s, "burst", 20.5, 20.5, 10);
    await damage(a, s, 6);
    await save(g, s, 2);
    await w.pass(6);
    area(scene, m, s, "burst", 30.5, 30.5, 10);
    await damage(a, s, 6);
    await save(h, s, 2);
    assert.deepEqual([lost(g), lost(h)], [-3, -3]);
  });
  await check("he-15 an impulse's area damage (Flying Flame) waits for its save", async () => {
    const g = goblin(),
      s = item("Flying Flame", me),
      r = new w.DamageRoll("1d6", 4);
    r.instances = [{ type: "fire" }];
    await post(me, s, { type: "damage-roll", options: [] }, { rolls: [r], flags: at([g]) });
    assert.equal(lost(g), 0);
    await save(g, s, 1, { stat: "reflex" });
    assert.equal(lost(g), -4);
  });
  await check("he-16 Runic Weapon: the one weapon an ally holds is taken; with two the choice is asked", async () => {
    const weapon = (a, id) =>
        a.items.set(id, { id, _id: id, type: "weapon", category: "simple", flags: {}, system: { traits: {} }, getRollOptions: () => [] }),
      a = actor({ name: "Fighter" }),
      s = item("Runic Weapon", me);
    weapon(a, "sword");
    let m = await cast(me, s, a);
    assert.equal(m.flags[ID].buff.rows[0].state, "on");
    weapon(a, "dagger");
    m = await cast(me, item("Runic Weapon", me), a);
    assert.equal(m.flags[ID].buff.rows[0].state, "choice");
  });

  /* ---------- 0.14.14: an outside review's findings ---------- */
  await check("he-40 how many creatures a spell takes, on PF2e's own target lines", () => {
    const h = (r, t) => `<p>Text.</p><hr />${r.map((x, i) => `<p><strong>Heightened (${x})</strong> ${t[i]}</p>`).join("")}`;
    for (const [line, want, html = "", rank = 1] of [
      ["1 creature", 1],
      ["1 willing living creature or 1 undead creature", 1],
      ["1 weapon that is unattended or wielded by a willing creature", 1],
      ["1 to 3 willing creatures", 3],
      ["up to 5 willing creatures who would be harmed by the triggering effect", 5],
      ["4 creatures", 4],
      ["you and up to 5 willing creatures", 5],
      ["you or 1 ally", 1],
      ["your familiar", 1],
      ["the triggering creature", 1],
      ["you and any number of willing allies", null],
      ["1 or more creatures", null],
      ["all living creatures", null],
      ["up to 50 feet of rope or a nonliving rope-like object", null],
      ["1 square mile", null],
      ["", null],
      ["1 creature", 1, h(["7th"], ["You can target up to 6 creatures."]), 6],
      ["1 creature", 6, h(["7th"], ["You can target up to 6 creatures."]), 7],
      ["1 creature", 2, h(["4th", "7th"], ["The resistance increases to 10, and you can target up to two creatures.", "The resistance increases to 15, and you can target up to five creatures."]), 5],
      ["1 creature", 5, h(["4th", "7th"], ["The resistance increases to 10, and you can target up to two creatures.", "The resistance increases to 15, and you can target up to five creatures."]), 9],
      ["1 creature", 2, h(["5th"], ["You can target two creatures instead of one."]), 5],
      ["1 willing creature", 10, h(["4th", "7th"], ["You can target up to 10 willing creatures. If you target multiple creatures, you can choose.", "As 4th, but you can choose disguises."]), 8],
      ["1 willing creature", 6, h(["4th"], ["The spell can affect up to 6 willing creatures."]), 4],
      ["1 willing creature", 10, h(["4th", "6th"], ["The creature becomes Huge.", "Choose either the 2nd-level or 4th-level version, and apply its effects to up to 10 willing creatures."]), 6],
      ["yourself or your animal companion", 2, h(["5th"], ["The spell's duration increases to 1 hour, and you can target both yourself and your animal companion with a single casting."]), 5],
    ])
      assert.equal(LO.targetLimit(line, html, rank), want, `${line}, rank ${rank}`);
  });
  const usable = a => a.items.set("sword", { id: "sword", _id: "sword", type: "weapon", category: "simple", flags: {}, system: { traits: {} }, getRollOptions: () => [] });
  await check("he-41 Runic Weapon with a leftover target: on nobody until the GM picks, then on that one; the Undo takes it off", async () => {
    const a = actor({ name: "Fighter" }),
      b = actor({ name: "Rogue" }),
      foe = goblin();
    [a, b, foe].forEach(usable);
    const m = await cast(me, item("Runic Weapon", me), a, b, foe),
      states = () => m.flags[ID].buff.rows.map(r => `${r.name} ${r.state}`).join(", ");
    assert.equal(states(), "Fighter pick, Rogue pick, Goblin foe");
    assert.equal(fx(a) + fx(b), "");
    assert.match(LO.cardWords("Spell Effect: Runic Weapon", m.flags[ID].buff.rows).join(" "), /More are targeted than the one it takes: pick who gets it \(Fighter and Rogue\)/);
    assert.doesNotMatch(LO.cardWords("Spell Effect: Runic Weapon", m.flags[ID].buff.rows, { gm: false }).join(" "), /Rogue|Fighter/);
    await later(() => BU.handleCast(m, { only: [b.token.uuid], picked: true }));
    assert.deepEqual([fx(a), fx(b)], ["", "Spell Effect: Runic Weapon"]);
    assert.equal(states(), "Fighter spare, Goblin foe, Rogue on");
    assert.doesNotMatch(LO.cardWords("Spell Effect: Runic Weapon", m.flags[ID].buff.rows).join(" "), /Fighter/);
    /* the wrong one pressed: the Undo asks again, and the other can have it */
    await later(() => BU.undo(m));
    assert.deepEqual([fx(b), m.flags[ID].buff.undone], ["", false]);
    assert.equal(states(), "Fighter pick, Goblin foe, Rogue pick");
    await later(() => BU.handleCast(m, { only: [a.token.uuid], picked: true }));
    assert.deepEqual([fx(a), fx(b)], ["Spell Effect: Runic Weapon", ""]);
    /* a plain cast's Undo is done with, as before */
    const p = await cast(me, item("Runic Weapon", me), b);
    await later(() => BU.undo(p));
    assert.deepEqual([fx(b), p.flags[ID].buff.undone], ["", true]);
  });
  await check("he-42 one ally and a foe left targeted: the ally gets it, nobody is asked", async () => {
    const a = actor({ name: "Fighter" }),
      foe = goblin();
    [a, foe].forEach(usable);
    await cast(me, item("Runic Weapon", me), foe, a);
    assert.deepEqual([fx(a), fx(foe)], ["Spell Effect: Runic Weapon", ""]);
  });
  await check("he-43 Heal on two targeted allies is left to the GM; on one ally beside a targeted foe it heals the ally", async () => {
    const a = actor({ name: "Fighter", hp: 30 }),
      b = actor({ name: "Rogue", hp: 30 }),
      hurt = x => x.system.attributes.hp.value;
    let s = item("Heal", me);
    await cast(me, s, a, b);
    const m = await damage(me, s, 8, [a, b]);
    assert.deepEqual([hurt(a), hurt(b)], [30, 30]);
    assert.ok(Object.values(m.flags[ID].spellDamage.rows).every(r => r.state === "gm" && /one creature/.test(r.why)));
    s = item("Heal", me);
    await cast(me, s, a);
    await damage(me, s, 8, [a]);
    assert.equal(hurt(a), 38);
    const foe = goblin();
    foe.system.attributes.hp.value -= 3;
    const had = hurt(foe);
    s = item("Heal", me);
    await cast(me, s, a, foe);
    const n = await damage(me, s, 8, [foe, a]);
    assert.deepEqual([hurt(a), hurt(foe)], [46, had]);
    assert.ok(Object.values(n.flags[ID].spellDamage.rows).some(r => r.state === "gm" && /not an ally/.test(r.why)));
    /* two enemies and no ally: neither; one alone is healed, as whoever cast it meant */
    const foe2 = goblin();
    s = item("Heal", me);
    await cast(me, s, foe, foe2);
    await damage(me, s, 8, [foe, foe2]);
    assert.deepEqual([hurt(foe), hurt(foe2)], [had, 50]);
  });
  await check("he-49 Lay on Hands on the champion and an ally: the AC waits for the GM as the healing does; a pick with no fitting weapon leaves it to the other; targets that are gone never mean the caster", async () => {
    const a = actor({ name: "Fighter" }),
      b = actor({ name: "Rogue" }),
      states = m => m.flags[ID].buff.rows.map(r => `${r.name} ${r.state}`).join(", ");
    const lay = await cast(me, item("Lay on Hands", me), me, a);
    assert.equal(states(lay), "Caster notself, Fighter pick");
    assert.equal(fx(a), "");
    usable(b);
    const m = await cast(me, item("Runic Weapon", me), a, b);
    await later(() => BU.handleCast(m, { only: [a.token.uuid], picked: true }));
    assert.equal(states(m), "Rogue pick, Fighter choice");
    await later(() => BU.handleCast(m, { only: [b.token.uuid], picked: true }));
    assert.equal(fx(b), "Spell Effect: Runic Weapon");
    assert.equal(states(m), "Fighter spare, Rogue on"); /* the GM isn't told to drag it onto the first one any more */
    const twice = await post(me, item("Runic Weapon", me), null, { flags: { [ID]: { targets: ["Scene.s.Token.gone1", "Scene.s.Token.gone2"] } } });
    assert.equal(states(twice), "Caster gm");
  });
  await check("he-50 Heal on a lone enemy, then the ally added to the card: only one is healed; a construct that got nothing uses nothing up", async () => {
    const hurt = x => x.system.attributes.hp.value,
      aim = async (m, ...list) => {
        await m.update({ [`flags.${TB}.targetHelper.targets`]: list.map(x => x.token.uuid) });
        await idle();
      };
    const foe = goblin(),
      a = actor({ name: "Fighter", hp: 30 });
    foe.system.attributes.hp.value -= 10;
    const had = hurt(foe);
    let s = item("Heal", me);
    await cast(me, s, foe);
    let m = await damage(me, s, 8, [foe]);
    assert.equal(hurt(foe), had + 8);
    await aim(m, foe, a);
    assert.equal(hurt(a), 30);
    const golem = goblin();
    golem.traits.add("construct");
    golem.modeOfBeing = "construct";
    s = item("Heal", me);
    await cast(me, s, golem);
    m = await damage(me, s, 8, [golem]);
    assert.equal(Object.values(m.flags[ID].spellDamage.rows)[0].state, "none");
    await aim(m, a);
    assert.equal(hurt(a), 38);
  });
  await check("he-47 Heal beside a dead creature leaves the dead one; two tokens of one actor are healed once", async () => {
    const hurt = x => x.system.attributes.hp.value,
      a = actor({ name: "Fighter", hp: 30 }),
      dead = goblin();
    dead.system.attributes.hp.value = 0;
    dead.dead = true;
    let s = item("Heal", me);
    await cast(me, s, a, dead);
    await damage(me, s, 8, [dead, a]);
    assert.deepEqual([hurt(a), hurt(dead)], [38, 0]);
    const twin = w.know({ ...a.token, uuid: `${a.token.uuid}b`, id: `${a.token.id}b`, actor: a });
    s = item("Heal", me);
    await cast(me, s, a);
    const m = await damage(me, s, 8, [a], { [TB]: { targetHelper: { targets: [a.token.uuid, twin.uuid] } } });
    assert.equal(hurt(a), 46);
    assert.equal(Object.keys(m.flags[ID].spellDamage.rows).length, 2);
  });
  await check("he-48 Percussive Impact's deafness is longer at higher ranks; a reroll that an image took takes the first hit's effect off", async () => {
    const html = BOOK.spells["Percussive Impact"].system.description.value;
    for (const [rank, want] of [[3, "for 1 round."], [4, "for 1 round."], [5, "for 3 rounds."], [7, "for 5 rounds."], [9, "for 7 rounds."]])
      assert.ok(LO.longerConditions(html, 3, rank).includes(`{Deafened} ${want}`), `rank ${rank}`);
    const g = goblin(),
      s = item("Tangle Vine", me);
    await cast(me, s, g);
    await (await attack(me, s, g, 2)).delete();
    assert.equal(fx(g), "Spell Effect: Tangle Vine");
    await post(me, s, { type: "attack-roll", outcome: "success", isReroll: true, target: { token: g.token.uuid, actor: g.uuid } }, { byGM: true, flags: { [ID]: { mirror: { why: "image" } } } });
    assert.equal(fx(g), "");
  });
  await check("he-44 Tangle Vine lasts a round at 1st rank, two from 2nd, a minute from 4th", async () => {
    for (const [rank, value, unit] of [
      [1, 1, "rounds"],
      [2, 2, "rounds"],
      [3, 2, "rounds"],
      [5, 1, "minutes"],
    ]) {
      const g = goblin(),
        s = item("Tangle Vine", me);
      s.rank = rank;
      await cast(me, s, g);
      await attack(me, s, g, 2);
      const d = g.itemTypes.effect[0].system.duration;
      assert.deepEqual([d.value, d.unit, d.expiry], [value, unit, "turn-start"], `rank ${rank}`);
    }
  });
  await check("he-45 heightened durations, as PF2e's texts say them; an effect with a time of its own keeps it", () => {
    const h = t => `<hr /><p><strong>Heightened (3rd)</strong> ${t}</p>`,
      dur = (t, own, baseText, rank = 3) => LO.effectDuration({ html: h(t), rank, own, baseText });
    const ten = { value: 10, unit: "minutes" };
    assert.deepEqual(dur("The duration increases to 1 hour.", ten, "10 minutes"), { value: 1, unit: "hours" });
    assert.deepEqual(dur("This spell has a duration of 8 hours.", ten, "10 minutes"), { value: 8, unit: "hours" });
    assert.deepEqual(dur("Increase the duration to 1 hour.", ten, "10 minutes"), { value: 1, unit: "hours" });
    assert.deepEqual(dur("The spell's duration lasts until the next time you make your daily preparations.", ten, "10 minutes"), { value: 24, unit: "hours" });
    assert.equal(dur("The duration increases to 1 hour.", ten, "10 minutes", 2), null, "below its rank");
    assert.equal(dur("The duration increases to 1 hour.", { value: 1, unit: "rounds" }, "10 minutes"), null, "its own time");
    assert.equal(dur("The damage increases, and the target is frightened for 1 minute.", ten, "10 minutes"), null);
    assert.equal(LO.effectDuration({ html: "<p>Text</p>", rank: 9, own: ten, baseText: "10 minutes" }), null);
  });
  await check("he-46 a critical that a mirror image took gives a hit's rider, not a critical's", async () => {
    const g = goblin(),
      s = item("Tangle Vine", me);
    await cast(me, s, g);
    await post(me, s, { type: "attack-roll", outcome: "criticalSuccess", target: { token: g.token.uuid, actor: g.uuid } }, { byGM: true, flags: { [ID]: { mirror: { why: "crit" } } } });
    assert.deepEqual([fx(g), conds(g)], ["Spell Effect: Tangle Vine", ""]);
  });

  /* ---------- an action's own effect ---------- */
  const use = async (a, name, { plain = false } = {}) => {
    const it = item(name, a);
    a.items.set(it.id, it);
    const m = await ChatMessage.implementation.create({
      actor: a,
      item: it,
      token: a.token,
      speaker: { token: a.token.id },
      content: '<button type="button" data-action="applyEffect"></button>',
      flags: { pf2e: { origin: { type: it.type, uuid: it.uuid }, ...(plain ? {} : { context: { type: "self-effect", item: it.id } }) } },
    });
    await idle();
    return m;
  };
  await check(
    "he-17 a stance goes on as it is entered and the old one goes; the Undo brings it back; a hit-first action waits",
    async () => {
      const a = actor({ name: "Monk" });
      await use(a, "Channeler's Stance");
      assert.equal(fx(a), "Effect: Channeler's Stance");
      const m = await use(a, "Wolf Stance");
      assert.equal(fx(a), "Stance: Wolf Stance");
      await BU.undo(m);
      await idle();
      assert.equal(fx(a), "Effect: Channeler's Stance");
      await use(a, "Intimidating Strike");
      assert.equal(fx(a), "Effect: Channeler's Stance");
    }
  );
  await check("he-18 Channel Elements puts the kinetic aura on; an overflow impulse ends it; the Undo brings it back", async () => {
    const a = actor({ name: "Kineticist" });
    await use(a, "Channel Elements");
    assert.equal(fx(a), "Effect: Kinetic Aura");
    await use(a, "Hail of Splinters", { plain: true });
    assert.equal(fx(a), "");
    await SE.undoSpellEnd(w.cards("spellEnd").at(-1));
    await idle();
    assert.equal(fx(a), "Effect: Kinetic Aura");
  });
  await check("he-56 Dismiss ends the kinetic aura (Channel Elements says so), its stance impulse with it, never another stance; the Undo; beside a power it can't end it asks", async () => {
    const a = actor({ name: "Kineticist" });
    a.toggleRollOption = async () => null;
    const dismiss = async () => {
      const m = await ChatMessage.implementation.create({ actor: a, item: { type: "action", slug: "dismiss" }, speaker: { token: a.token.id }, flags: {} });
      await idle();
      return m;
    };
    await use(a, "Wolf Stance");
    let m = await dismiss();
    assert.match(fx(a), /Wolf/); /* a stance's text never says Dismiss */
    assert.equal(m.flags[ID]?.spellPick, undefined);
    await use(a, "Channel Elements");
    await a.createEmbeddedDocuments("Item", [{ type: "effect", name: "Stance: Some Impulse", system: { traits: { value: ["impulse", "stance"] } }, flags: { [ID]: {} } }]);
    m = await dismiss();
    assert.equal(m.flags[ID]?.spellPick, undefined);
    assert.doesNotMatch(fx(a), /Aura|Impulse/);
    assert.match(fx(a), /Wolf/);
    await SE.undoSpellEnd(w.cards("spellEnd").at(-1));
    await idle();
    assert.match(fx(a), /Aura/);
    assert.match(fx(a), /Impulse/);
    /* Metal Carapace as Kineticist's Companion makes it: armour named like the feat. Dismiss may mean that one, so it asks */
    const own = (type, name, extra = {}) => {
      const it = item("Channel Elements", a);
      Object.assign(it, { type, name });
      it.system.description = { value: "<p>You can Dismiss this impulse.</p>" };
      it.system.selfEffect = null;
      Object.assign(it.system, extra);
      a.items.set(it.id, it);
      return it;
    };
    own("feat", "Some Armor");
    const armour = own("armor", "Some Armor");
    m = await dismiss();
    assert.deepEqual(m.flags[ID]?.spellPick?.choices.map(c => c.name), ["Channel Elements"]);
    assert.match(fx(a), /Aura/);
    const { key } = m.flags[ID].spellPick.choices[0],
      cards = w.cards("spellEnd").length;
    assert.match(key, /^power:aura:\w/);
    assert.ok(await SE.endSpell(a, key, "dismissed"));
    assert.equal(w.cards("spellEnd").length, cards + 1);
    assert.doesNotMatch(fx(a), /Aura/);
    a.items.delete(armour.id);
    /* 0.14.21: an old card's question, answered once that aura is gone and a new one is on: the new one stays */
    await a.createEmbeddedDocuments("Item", [{ type: "effect", name: "Effect: Kinetic Aura", _stats: { compendiumSource: "Compendium.pf2e.feat-effects.Item.pLurcSPQb2gjAzoP" }, system: {}, flags: {} }]);
    await SE.endSpell(a, key, "dismissed");
    assert.match(fx(a), /Kinetic Aura/, "the new aura stays");
    for (const e of [...a.itemTypes.effect].filter(e => /Kinetic Aura/.test(e.name))) await a.deleteEmbeddedDocuments("Item", [e.id]);
    /* a power that isn't the aura, its effect dragged on with no origin */
    own("action", "Some Form", { selfEffect: { uuid: "Compendium.x.y.Item.form" } });
    await a.createEmbeddedDocuments("Item", [{ type: "effect", name: "Effect: Some Form", _stats: { compendiumSource: "Compendium.x.y.Item.form" }, system: {}, flags: {} }]);
    m = await dismiss();
    assert.equal(m.flags[ID]?.spellPick, undefined);
    assert.doesNotMatch(fx(a), /Form/);
  });
  await check("he-57 which texts let a creature Dismiss its own power", async () => {
    const SEL = await from("spellendlogic.mjs");
    for (const [t, want] of [
      ["your kinetic aura deactivates if you're knocked out, or you @UUID[Compendium.pf2e.actionspf2e.Item.AjLSHZSWQ90exdLo]{Dismiss} the aura.", true],
      ["You can also Dismiss the effect as a free action.", true],
      ["You can attempt to Dismiss your trance, but your attempt fails unless you succeed.", false],
      ["You Dismiss a Spell of 4th level or lower.", false],
      ["This lasts for 1 minute or until you Dismiss it.", true],
      ["You have completed your active course of action but haven't Dismissed it.", false],
      ["You enter a stance that allows power to flow through you.", false],
    ])
      assert.equal(SEL.dismissesOwn(`<p>${t}</p>`), want, t);
  });
  await check("he-19 knocked unconscious: a stance, the kinetic aura and Rage end on one card, one Undo", async () => {
    const a = actor({ name: "Barbarian" });
    a.toggleRollOption = async () => null;
    for (const x of ["Wolf Stance", "Channel Elements", "Rage"]) await use(a, x);
    const before = fx(a),
      cards = w.cards("spellEnd").length;
    assert.match(before, /Aura.*Rage.*Wolf/);
    await a.createEmbeddedDocuments("Item", [{ type: "condition", name: "Unconscious", system: { slug: "unconscious" } }]);
    await idle();
    assert.doesNotMatch(fx(a), /Aura|Wolf|Effect: Rage(?:,|$)/);
    assert.equal(w.cards("spellEnd").length, cards + 1);
    await SE.undoSpellEnd(w.cards("spellEnd").at(-1));
    await idle();
    assert.equal(fx(a), before);
  });
  await check("he-20 a drink's effect goes on whoever drank it: the user, or the ally in reach it was fed to, never an enemy", async () => {
    for (const [name, fed, on] of [
      ["Elixir of Life (Minor)", null, "me"],
      ["Bestial Mutagen (Lesser)", null, "me"],
      ["Healing Potion (Minor)", null, null],
      ["Elixir of Life (Minor)", "ally", "ally"],
      ["Elixir of Life (Minor)", "foe", "me"],
    ]) {
      const a = actor({ name: "Drinker" }),
        who = { me: a, ally: actor({ name: "Ally" }), foe: goblin() };
      for (const x of Object.values(who)) x.token.object = { distanceTo: () => 5 };
      const it = item(name, a);
      await ChatMessage.implementation.create({
        actor: a,
        token: a.token,
        speaker: { token: a.token.id },
        content: "",
        flags: { pf2e: { origin: { type: "consumable", uuid: it.uuid } }, ...at(fed ? [who[fed]] : []) },
      });
      await idle();
      assert.deepEqual(
        Object.entries(who)
          .filter(([, x]) => fx(x))
          .map(([k]) => k),
        on ? [on] : [],
        `${name}, fed to ${fed ?? "nobody"}`
      );
    }
  });

  /* ---------- what a monster's words say, read whole ---------- */
  const words = (own, slugs) => {
    const html = BOOK.powers[own].html;
    return slugs ? SL.whileIt(html, slugs) : SL.readSaves(html, { basic: /\|basic/.test(html) });
  };
  await check("he-21 a swarm's bites say the venom a failed save brings; a display's off-guard while frightened is said", async () => {
    assert.match(JSON.stringify(words("Centipede Swarm: Swarming Bites").degrees[1]), /centipede swarm venom/i);
    assert.match(words("Gorilla: Frightening Display", ["frightened"]).join(" "), /off-guard/i);
    assert.deepEqual(words("Gorilla: Frightening Display", ["prone"]), []);
  });
  await check("he-22 powers at death are read however they are worded", async () => {
    for (const [k, name] of [
      ["Tooth Fairy Swarm: Plaque Burst", "Tooth Fairy Swarm"],
      ["Flaming Skull: Fiery Explosion", "Flaming Skull"],
    ])
      assert.ok(AL.deathPower(BOOK.powers[k].html, { name }), k);
  });

  /* ---------- found by the review of 0.14.11 ---------- */
  await check("he-23 a second casting that misses, rerolled into another miss, leaves the first casting's effect alone", async () => {
    const g = goblin(),
      s = item("Tangle Vine", me);
    await cast(me, s, g);
    await attack(me, s, g, 2);
    await cast(me, s, g);
    const m = await attack(me, s, g, 1);
    await m.delete();
    await attack(me, s, g, 1, { isReroll: true });
    assert.equal(fx(g), "Spell Effect: Tangle Vine");
  });
  await check("he-24 the healing a power gives its user isn't given to the enemies still targeted", async () => {
    const g = goblin({ max: 100 }),
      s = item("Desiccating Inhalation", me),
      r = new w.DamageRoll("5", 5);
    r.kinds = new Set(["healing"]);
    r.instances = [{ type: "untyped" }];
    await save(g, s, 1);
    await post(me, s, { type: "damage-roll", options: [] }, { rolls: [r], flags: at([g]) });
    assert.equal(lost(g), 0);
  });
  await check("he-25 a power's persistent damage rolled first doesn't use up its save", async () => {
    const g = goblin(),
      s = item("Hail of Splinters", me),
      r = new w.DamageRoll("1d4", 4);
    r.instances = [{ type: "piercing" }];
    await save(g, s, 1, { stat: "reflex" });
    await persistentLink(me, s, g, 1);
    await post(me, s, { type: "damage-roll", options: [] }, { rolls: [r], flags: at([g]) });
    assert.ok(lost(g) === -4 || lost(g) === -14, `lost ${lost(g)}`);
  });
  await check("he-26 after a move, an emanation placed anew, or dragged along by hand, is read where it is, not moved twice", async () => {
    for (const way of ["anew", "dragged"]) {
      const a = actor({ name: "Healer", max: 100, at: [10, 10] }),
        near = actor({ name: "Near", max: 100, at: [21, 10] }),
        far = actor({ name: "Far", max: 100, at: [31, 10] }),
        scene = table(a, near, far),
        s = item("Garden of Healing", a),
        m = await cast(a, s);
      const r = area(scene, m, s, "emanation", 10.5, 10.5, 12);
      await damage(a, s, 3);
      await w.pass(6);
      Object.assign(a.token, { x: 2000, y: 1000 });
      if (way === "anew") area(scene, m, s, "emanation", 20.5, 10.5, 12);
      else {
        r.shapes[0].base.x += 1000;
        r.testPoint = p => Math.hypot(p.x - 2050, p.y - 1050) <= 240;
      }
      await damage(a, s, 3);
      assert.deepEqual([lost(near), lost(far)], [3, 0], way);
    }
  });
  await check("he-27 an emanation around somebody else doesn't follow the caster", async () => {
    const a = actor({ name: "Healer", max: 100, at: [10, 10] }),
      b = actor({ name: "Centre", max: 100, at: [11, 10] }),
      scene = table(a, b),
      s = item("Garden of Healing", a),
      m = await cast(a, s);
    area(scene, m, s, "emanation", 11.5, 10.5, 12);
    await damage(a, s, 3);
    await w.pass(6);
    Object.assign(a.token, { x: 3000, y: 1000 });
    await damage(a, s, 3);
    assert.equal(lost(b), 6);
  });
  await check(
    "he-28 only a text that lets the caster aim again does so (Earth's Bile); a target left over elsewhere is no aim for the rest",
    async () => {
      assert.equal(LG.aimedAnew(BOOK.spells["Earth's Bile"].system.description.value), true);
      assert.equal(LG.aimedAnew(BOOK.spells["Garden of Healing"].system.description.value), false);
    }
  );
  await check("he-29 a second roll of one cast after the Encounter Builder applied the first is left to the GM", async () => {
    const g = goblin(),
      s = item("Force Barrage", me);
    s.description = s.system.description.value = "<p>The target takes damage.</p>";
    await cast(me, s, g);
    const m = await damage(me, s, 3, [g]);
    await m.update({ [`flags.${ID}.spellDamage.rows.${g.token.id}.state`]: "skip" });
    await damage(me, s, 3, [g]);
    assert.equal(lost(g), -3);
  });
  await check("he-30 a mark on a creature (Hunt Prey) is left to the player's own button", async () => {
    const a = actor({ name: "Ranger" }),
      m = await use(a, "Hunt Prey");
    assert.deepEqual([fx(a), m.flags[ID]?.buff], ["", undefined]);
  });
  await check("he-31 a stance put on by PF2e's own button ends the one before it; the Undo brings that back", async () => {
    const a = actor({ name: "Magus" });
    await use(a, "Wolf Stance");
    const uuid = BOOK.actions["Arcane Cascade"].system.selfEffect.uuid;
    await a.createEmbeddedDocuments("Item", [
      { type: "effect", name: BOOK.effects[uuid].name, flags: {}, system: structuredClone(BOOK.effects[uuid].system) },
    ]);
    await idle();
    assert.equal(fx(a), "Stance: Arcane Cascade");
    await SE.undoSpellEnd(w.cards("spellEnd").at(-1));
    await idle();
    assert.match(fx(a), /Wolf Stance/);
  });
  await check("he-35 a stance PF2e Toolbelt's Use button put on (from the player's page): its own switch goes on too", async () => {
    const a = actor({ name: "Animist" }),
      uuid = BOOK.actions["Channeler's Stance"].system.selfEffect.uuid,
      act = item("Channeler's Stance", a),
      flips = [];
    a.toggleRollOption = async (...x) => flips.push(x);
    const known = globalThis.fromUuidSync;
    globalThis.fromUuidSync = u => (u === "its-action" ? { ...act, actor: a, system: act.system } : known?.(u));
    const [e] = await a.createEmbeddedDocuments("Item", [
      { type: "effect", name: BOOK.effects[uuid].name, flags: {}, _stats: { compendiumSource: uuid }, system: { ...structuredClone(BOOK.effects[uuid].system), context: { origin: { item: "its-action" } } } },
    ]);
    await idle();
    globalThis.fromUuidSync = known;
    assert.deepEqual(flips, [["all", "channelers-stance", e.id, true]]);
    /* 0.14.18: dragged onto the sheet, with no action behind it */
    flips.length = 0;
    const sys = structuredClone(e.system);
    delete sys.context;
    const [f] = await a.createEmbeddedDocuments("Item", [{ type: "effect", name: e.name, flags: {}, system: sys, _stats: e._stats }]);
    await idle();
    assert.deepEqual(flips, [["all", "channelers-stance", f.id, true]], "dragged on");
  });
  await check("he-37 Channeler's Stance: the apparition list's spells get the tag its bonus asks for, whoever puts it on; no other list's do", async () => {
    const stance = BOOK.actions["Channeler's Stance"].system.selfEffect.uuid,
      TAG = "apparition-spell",
      list = (name, kind, daily) => ({ _id: `l${name}`, type: "spellcastingEntry", name, flags: daily ? { "pf2e-dailies": { identifier: daily } } : {}, system: { prepared: { value: kind } } }),
      spell = (name, on, otherTags = []) => ({ type: "spell", name, flags: {}, system: { location: { value: `l${on}` }, traits: { value: [], otherTags }, rules: [] } }),
      put = a => a.createEmbeddedDocuments("Item", [{ type: "effect", name: BOOK.effects[stance].name, flags: {}, system: structuredClone(BOOK.effects[stance].system) }]),
      keep = { keepId: true },
      tagged = a => a.items.filter(i => i.type === "spell" && i.system.traits.otherTags.includes(TAG)).map(i => i.name).sort().join();
    /* what the installed effect asks for: if PF2e renames it, this fails first */
    assert.ok(SFL.asksApparitionTag(BOOK.effects[stance].system.rules));
    assert.ok(!SFL.asksApparitionTag(BOOK.effects["Compendium.pf2e.feat-effects.Item.MeXyXqWY9qN42bSQ"].system.rules));
    const a = actor({ name: "Animist" });
    a.class = { slug: "animist" };
    await a.createEmbeddedDocuments("Item", [list("Prepared", "prepared"), list("Vessel", "focus", "animist-focus"), list("Renamed", "spontaneous", "animist-spontaneous"), list("Other", "spontaneous")], keep);
    await a.createEmbeddedDocuments("Item", [spell("Heal", "Prepared"), spell("Earth's Bile", "Vessel"), spell("Ignition", "Renamed", ["mine"]), spell("Fireball", "Other")]);
    await idle();
    assert.equal(tagged(a), "", "nothing before the stance");
    await use(a, "Channeler's Stance");
    await idle();
    assert.equal(tagged(a), "Ignition");
    assert.deepEqual(a.items.find(i => i.name === "Ignition").system.traits.otherTags, ["mine", TAG]);
    await a.createEmbeddedDocuments("Item", [spell("Acid Grip", "Renamed"), spell("Frostbite", "Other")]);
    await idle();
    assert.equal(tagged(a), "Acid Grip,Ignition", "one that comes while the stance is on");
    await a.items.find(i => i.name === "Acid Grip").update({ "system.location.value": "lOther" });
    await a.items.find(i => i.name === "Frostbite").update({ "system.location.value": "lRenamed" });
    await idle();
    assert.equal(tagged(a), "Frostbite,Ignition", "moved from list to list");
    assert.ok(!SFL.isApparitionList({ kind: "spontaneous", name: "Apparition", daily: "sorcerer-spontaneous", alone: true, animist: true }));
    /* no Dailies: by the list's name; the only list of an animist; not when an archetype could own it, nor another class's */
    for (const [name, cls, feats, want] of [
      ["Animist Apparition", "animist", [], "Ignition"],
      ["Spontaneous", "animist", [], "Ignition"],
      ["Spontaneous", "animist", ["dedication"], ""],
      ["Spontaneous", "sorcerer", [], ""],
    ]) {
      const b = actor({ name: "Import" });
      b.class = { slug: cls };
      await b.createEmbeddedDocuments("Item", [list(name, "spontaneous"), ...feats.map(t => ({ type: "feat", name: t, flags: {}, system: { traits: { value: [t] } } }))], keep);
      await b.createEmbeddedDocuments("Item", [spell("Ignition", name)]);
      await put(b);
      await idle();
      assert.equal(tagged(b), want, `${name}, ${cls}, ${feats}`);
    }
  });
  await check("he-36 Grease as PF2e 8.7.2 prints it (no links to tell its saves apart): prone when it stands in the grease, else both results go to the GM", async () => {
    const printed =
      "<p>You conjure grease, choosing an area or target.</p><ul><li><p><strong>Area</strong> <strong>[4 contiguous @Template[square|distance:5]{5-foot squares}]</strong> All solid ground in the area is covered with grease. Each creature standing on the greasy surface must succeed at a Reflex save or an Acrobatics check against your spell DC or fall @UUID[Compendium.pf2e.conditionitems.Item.j91X7x0XSomq8d60]{Prone}. Creatures using an action to move onto the greasy surface during the spell's duration must attempt either a Reflex save or an Acrobatics check to @UUID[Compendium.pf2e.actionspf2e.Item.M76ycLAqHoAgbcej]{Balance}. A creature that Steps or Crawls doesn't have to attempt a check or save.</p></li><li><p><strong>Target</strong> <strong>[1 object of Bulk 1 or less]</strong> If you Cast the Spell on an unattended object, anyone trying to pick up the object must succeed at an Acrobatics check or Reflex save against your spell DC to do so. If you target an attended object, the creature that has the object must attempt an Acrobatics check or Reflex save. On a failure, the holder or wielder takes a –2 circumstance penalty to all checks that involve using the object; on a critical failure, the holder or wielder releases the item. The object lands in an adjacent square of the GM's choice.</p></li></ul>";
    for (const [inside, d, want] of [
      [true, 2, ""],
      [true, 1, "prone"],
      [true, 0, "prone"],
      [false, 1, ""],
    ]) {
      const wizard = actor({ name: "Wizard", at: [2, 2] }),
        g = goblin({ at: [10, 10] }),
        scene = table(wizard, g),
        s = item("Grease", wizard);
      s.description = s.system.description.value = printed;
      s.system.defense = { save: { statistic: "reflex", basic: false } };
      const m = await cast(wizard, s, g);
      area(scene, m, s, "square", inside ? 10.5 : 20.5, 10.5, 2);
      const c = await save(g, s, d);
      assert.equal(conds(g), want, `${inside ? "in" : "out of"} the grease, ${DEGREES[d]}`);
      const rows = c.flags[ID]?.spellSaves?.save?.rows ?? [];
      if (inside) assert.ok(!rows.some(r => r.state !== "on"), JSON.stringify(rows));
      else assert.match(rows[0].text, /in the area: It falls Prone.*for an object: .*–2 circumstance penalty/);
    }
  });
  await check("he-32 an overflow impulse with an effect of its own (Lava Leap) ends the kinetic aura; its own effect, beside a save, stays on its button", async () => {
    const a = actor({ name: "Kineticist" });
    await use(a, "Channel Elements");
    await use(a, "Lava Leap");
    assert.equal(fx(a), "");
  });

  /* a wall as Foundry tests it: does the line cross it? squares: where it stands, in squares */
  const walls = (scene, ...list) => {
    canvas.scene = scene;
    const side = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
    CONFIG.Canvas = {
      polygonBackends: {
        move: {
          testCollision: (p, q) =>
            list.some(([x0, y0, x1, y1]) => {
              const a = { x: x0 * 100, y: y0 * 100 },
                b = { x: x1 * 100, y: y1 * 100 };
              return side(p, q, a) !== side(p, q, b) && side(a, b, p) !== side(a, b, q);
            }),
        },
      },
    };
  };
  await check("he-37 a slab 5 feet wide beside the healer (Garden of Healing): only those straight behind it are cut off, and the GM is told who", async () => {
    try {
      const a = actor({ name: "Healer", max: 100, at: [7, 5] }),
        b = actor({ name: "Aside", max: 100, at: [8, 7] }),
        g = goblin({ max: 100, at: [6, 6] }),
        c = actor({ name: "Corner", max: 100, at: [6, 7] }),
        d = actor({ name: "Behind", max: 100, at: [7, 7] }),
        h = goblin({ max: 100, at: [7, 6] }),
        s = item("Garden of Healing", a),
        scene = table(a, b, g, c, d, h);
      walls(scene, [7, 6, 8, 6]);
      await cast(a, s);
      const m = await damage(a, s, 3);
      assert.deepEqual([a, b, g, c, d, h].map(lost), [3, 3, 3, 3, 0, 0]);
      assert.deepEqual(m.flags[ID].spellDamage.walled, ["Behind", "Goblin"]);
      /* a closed wall the whole way cuts them all off; one that runs through the healer's own square too */
      for (const y of [6, 5.8]) {
        walls(scene, [-50, y, 50, y]);
        await w.pass(6);
        const was = [b, g, c, d, h].map(lost);
        const n = await damage(a, s, 3);
        assert.deepEqual([b, g, c, d, h].map(lost), was, `a long wall at ${y}`);
        assert.equal(n.flags[ID].spellDamage.walled.length, 5);
      }
      /* a pulse of vitality doesn't heal its undead caster either: with everyone else behind the wall nobody is, whoever was targeted */
      const z = actor({ name: "Undead healer", max: 100, undead: true, at: [7, 5] }),
        e = actor({ name: "Targeted", max: 100, at: [7, 6] }),
        r = item("Garden of Healing", z);
      for (const p of Object.values(r.system.damage)) p.type = "vitality";
      walls(table(z, e), [-50, 6, 50, 6]);
      await cast(z, r, e);
      const k = await damage(z, r, 3, [], at([e]));
      assert.deepEqual([z, e].map(lost), [0, 0]);
      assert.deepEqual(k.flags[ID].spellDamage.walled, ["Targeted"]);
      await k.update({ [`flags.${TB}.targetHelper.targets`]: [e.token.uuid] });
      await idle();
      assert.equal(lost(e), 0, "the card touched again");
    } finally {
      delete CONFIG.Canvas;
    }
  });

  /* ---------- 0.14.27: a spell Sustained does again what it does as it is cast ---------- */
  /* the sheet's own roll as PF2e makes it on this page: its card passes this module's preCreate mark first */
  const rolls = (who, it, total) => {
    const got = [];
    it.loadVariant = ({ castRank }) => ({ rollDamage: ev => it.rollDamage(ev, castRank) });
    it.rollDamage = async (ev, castRank = 1) => {
      got.push(castRank);
      const parts = Object.values(it.system.damage),
        r = new w.DamageRoll("1d4", total);
      r.kinds = new Set(parts.flatMap(p => [...p.kinds]));
      r.instances = parts.map(p => ({ type: p.type }));
      const data = {
        actor: who,
        item: it,
        token: who.token,
        speaker: { token: who.token.id },
        rolls: [r],
        flags: { pf2e: { origin: { type: "spell", uuid: it.uuid, castRank }, context: { type: "damage-roll", options: [] } } },
      };
      SE.stampPulse({ updateSource: ch => Object.entries(ch).forEach(([k, v]) => foundry.utils.setProperty(data, k, v)) }, data, "gm");
      await ChatMessage.implementation.create(data);
      return r;
    };
    return got;
  };
  const garden = () => {
    const a = actor({ name: "Healer", max: 100, at: [10, 10] }),
      b = actor({ name: "Near", max: 100, at: [11, 10] }),
      c = actor({ name: "Far", max: 100, at: [30, 10] });
    table(a, b, c);
    const s = item("Garden of Healing", a),
      f = w.fight(a, b, c);
    return { a, b, c, s, f, got: rolls(a, s, 3) };
  };
  const round = async f => {
    for (let i = 0; i < f.turns.length; i++) {
      const was = f.combatant;
      f.previous = { round: f.round, combatantId: was.id };
      f.next();
      w.call("pf2e.endTurn", was);
      w.call("pf2e.startTurn", f.combatant);
      await idle();
    }
  };
  const sustainAction = who =>
    post(who, { type: "action", uuid: "Item.sustain", slug: "sustain", name: "Sustain", system: { traits: { value: [] } } }, { type: "action" });
  const press = async a => {
    const m = w.cards("sustainCard").at(-1);
    await SE.markKept(a, m.flags[ID].sustainCard.rows[0].key, m.flags[ID].sustainCard.turn);
    await idle();
  };
  await check("he-60 Garden of Healing Sustained heals each creature around the healer now, once a round, at its rank; the Undo takes it back", async () => {
    const { a, b, c, s, f, got } = garden();
    await cast(a, s);
    await damage(a, s, 3);
    assert.deepEqual([a, b, c].map(lost), [3, 3, 0]);
    await SE.markKept(a, SO.runningOf(a)[0].key);
    await idle();
    assert.equal(got.length, 0, "Sustained in the turn it was cast");
    await round(f);
    Object.assign(a.token, { x: 2900, y: 1000 });
    await press(a);
    assert.deepEqual([a, b, c].map(lost), [6, 3, 3]);
    await press(a);
    await sustainAction(a);
    assert.deepEqual([got, lost(a)], [[1], 6], "a second Sustain in the same round");
    await damage(a, s, 3);
    assert.equal(lost(a), 6, "the healing rolled by hand as well");
    await SD.undoSpellDamage(w.cards("pulse").at(-1));
    assert.deepEqual([a, c].map(lost), [3, 0]);
    await round(f);
    await sustainAction(a);
    assert.deepEqual([a, b, c].map(lost), [6, 3, 3], "the next round, by PF2e's own action");
    await round(f);
    await round(f);
    assert.equal(SO.runningOf(a).length, 0, "not Sustained");
  });
  await check("he-61 healing rolled by hand before the Sustain isn't rolled again; nobody in reach the last time is no reason to lose the spell", async () => {
    const { a, b, s, f, got } = garden();
    a.attributes.hp.negativeHealing = true;
    Object.assign(b.token, { x: 5000 });
    a.modeOfBeing = "undead";
    await cast(a, s);
    await damage(a, s, 3);
    await round(f);
    Object.assign(b.token, { x: 1100 });
    const was = lost(b);
    await press(a);
    assert.equal(lost(b), was + 3);
    await round(f);
    await damage(a, s, 3);
    await press(a);
    assert.deepEqual([got.length, lost(b)], [1, was + 6]);
  });
  await check("he-62 with Earth's Bile running too, a Sustain asks which; only Garden of Healing is rolled by it", async () => {
    const { a, b, s, f, got } = garden(),
      e = item("Earth's Bile", a),
      bile = rolls(a, e, 5);
    await cast(a, s);
    await cast(a, e);
    await round(f);
    const m = await sustainAction(a);
    assert.deepEqual(m.flags[ID].spellPick?.choices.map(c => c.name).sort(), ["Earth's Bile", "Garden of Healing"]);
    assert.equal(got.length + bile.length, 0);
    for (const r of SO.runningOf(a).filter(r => r.name === "Earth's Bile")) await SE.markKept(a, r.key);
    await idle();
    assert.equal(bile.length, 0);
    assert.equal(lost(b), 0);
  });
  await check("he-63 the Encounter Runner's own healer: it asks once, the healing is applied here; a mark on another's card changes nothing", async () => {
    const { a, b, s, f, got } = garden();
    a.token.flags = { "lythara-encounter-builder": { run: true } };
    const on = game.modules.get;
    game.modules.get = id => (id === "lythara-encounter-builder" ? { active: true } : on.call(game.modules, id));
    try {
      const id = await SE.sustainPulse({ caster: a, spell: s, rank: 2 });
      await idle();
      assert.ok(id);
      assert.deepEqual([got, lost(a), lost(b)], [[2], 3, 3]);
      assert.equal(await SE.sustainPulse({ caster: a.token, spell: s.uuid }), null, "asked twice in a round");
      await damage(a, s, 3);
      assert.equal(lost(b), 3, "the Runner's own card stays the Runner's");
      await round(f);
      assert.ok(await SE.sustainPulse({ caster: a, spell: s }));
      await idle();
      assert.equal(lost(b), 6);
      assert.equal(await SE.sustainPulse({ caster: a, spell: item("Earth's Bile", a) }), null);
    } finally {
      game.modules.get = on;
      delete a.token.flags;
    }
  });
  await check("he-65 rolled just before the fight, or late, after the next round began: the Sustain still heals; a hidden healer's card is the GMs'", async () => {
    const a = actor({ name: "Healer", max: 100, at: [10, 10] }),
      b = actor({ name: "Near", max: 100, at: [11, 10] });
    table(a, b);
    const s = item("Garden of Healing", a);
    rolls(a, s, 3);
    await cast(a, s);
    await damage(a, s, 3);
    const f = w.fight(a, b);
    w.call("pf2e.startTurn", f.combatant);
    await idle();
    await press(a);
    assert.equal(lost(b), 6, "no time has passed since the first roll");
    assert.deepEqual(w.cards("pulse").at(-1).whisper, []);
    await round(f);
    f.turn = 1;
    await damage(a, s, 3);
    f.turn = 0;
    a.token.hidden = true;
    await press(a);
    assert.equal(lost(b), 12);
    assert.ok(w.cards("pulse").at(-1).whisper.length);
    await round(f);
    /* no roll to be had: said, and nothing stuck */
    s.loadVariant = () => null;
    s.rollDamage = async () => null;
    await press(a);
    assert.match(w.cards("handled").at(-1).content, /roll it again: roll it from the sheet/);
  });
  await check("he-66 a Sustain whose question nobody answered ends neither spell that turn; an earlier casting never takes the place of one that ended", async () => {
    const { a, b, s, f } = garden(),
      e = item("Earth's Bile", a);
    await cast(a, s);
    await cast(a, e);
    await round(f);
    const m = await sustainAction(a),
      held = m.flags[ID].spellPick.choices.length;
    w.call("pf2e.endTurn", f.combatant);
    await idle();
    assert.deepEqual([held, SO.runningOf(a).some(r => r.name === "Garden of Healing")], [2, true]);
    await cast(a, s);
    const last = SO.runningOf(a).at(-1);
    await SE.endSpell(a, last.key, "dismissed");
    assert.equal(SO.runningOf(a).some(r => r.name === "Garden of Healing"), false);
    assert.equal(lost(b), 0);
  });
  await check("he-64 which texts do it again by themselves", async () => {
    const em = { area: "emanation" };
    assert.equal(LG.pulsesAgain(BOOK.spells["Garden of Healing"].system.description.value, em), true);
    assert.equal(LG.pulsesAgain(BOOK.spells["Earth's Bile"].system.description.value, { area: "burst" }), false);
    const flame = "<p>When you Cast the Spell and the first time you sustain it each round, each creature in the area takes @Damage[3d6[fire]] damage (basic Reflex save).</p>";
    assert.equal(LG.pulsesAgain(flame, em), true);
    assert.equal(LG.pulsesAgain(flame, { ...em, attack: true }), false);
    assert.equal(LG.pulsesAgain("<p>All creatures in the area take 6d4 piercing damage with a basic Reflex save. Each time you Sustain the spell, you can increase the radius of the storm by 10 feet.</p>", em), false);
    assert.equal(LG.pulsesAgain("<p>The first time each turn you Sustain the Spell, the radius increases by 5 feet. Each enemy that enters the area takes 2d6 void damage.</p>", em), false);
  });

  if (failed.length) throw new Error(`${failed.length} failed\n${failed.join("\n")}`);
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const other = process.argv[2] ? pathToFileURL(`${process.argv[2].replace(/\/$/, "")}/`).href : undefined;
  heroTests(other).then(
    n => {
      console.log(`heroes: ${n} checks passed`);
      process.exit(0);
    },
    e => {
      console.error(e.message);
      process.exit(1);
    }
  );
}
