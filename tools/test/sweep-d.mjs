/* The bug sweep's checks for timers, turns, sources, dying and flat checks (0.14.4), in the stand-in world. Each expected answer comes
   from the rules' or the item's own words. `node tools/test/sweep-d.mjs <repo>` runs them against another copy of the module. */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { world } from "./world.mjs";

const ID = "angel-conditions-manager";
const COND = "Compendium.pf2e.conditionitems.Item.";

export async function sweepTests(root = new URL("../../", import.meta.url).href) {
  const from = f => import(new URL(`scripts/${f}`, root).href);
  const w = world();
  const LINES = {
    "PF2E.Encounter.Broadcast.FastHealing.fast-healing.ReceivedMessage": "Received fast healing",
    "PF2E.Encounter.Broadcast.FastHealing.regeneration.ReceivedMessage": "Received regeneration",
  };
  game.i18n.localize = k => LINES[k] ?? k;
  CONFIG.sounds = { dice: "" };
  const { later } = await from("shared.mjs");
  const D = await from("dying.mjs"),
    DL = await from("dyinglogic.mjs"),
    T = await from("turns.mjs"),
    TL = await from("turnlogic.mjs"),
    TM = await from("timers.mjs"),
    S = await from("sources.mjs"),
    SL = await from("sourcelogic.mjs"),
    LL = await from("lowerlogic.mjs"),
    LW = await from("lowering.mjs"),
    F = await from("flat.mjs"),
    TR = await from("triggers.mjs");
  D.dyingHooks();
  T.turnHooks();
  S.sourceHooks();
  TM.timerHooks();
  const idle = async () => {
    for (let i = 0; i < 10; i++) {
      await new Promise(r => setTimeout(r, 1));
      await later(() => null, "idle");
    }
  };
  const failed = [];
  let n = 0;
  const quietly = async fn => {
    const was = [console.error, console.warn];
    console.error = console.warn = () => {};
    try {
      return await fn();
    } finally {
      [console.error, console.warn] = was;
    }
  };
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
  const conds = a =>
    a.itemTypes.condition
      .map(c => `${c.slug}${c.value == null ? "" : ` ${c.value}`}`)
      .sort()
      .join(", ");
  const text = m => m?.content.replace(/<[^>]+>/g, "").replace(/&#39;/g, "'") ?? "";
  const lastCard = a => w.cards("dyingCard").findLast(m => m.flags[ID].dyingCard.actor === a.uuid);
  const hp = a => a.system.attributes.hp.value;
  /** Every message made while fn runs. */
  const said = async fn => {
    const seen = new Set(w.messages.map(m => m.id));
    await fn();
    await idle();
    return w.messages.filter(m => !seen.has(m.id));
  };
  const toGM = m => m.whisper.length > 0;
  /** A fight whose order follows initiative, as Foundry's does. */
  const fight = (...list) => {
    const c = w.fight(...list);
    for (const x of c.turns)
      x.update = async ch => {
        Object.assign(x, ch);
        if ("initiative" in ch) c.turns.sort((a, b) => b.initiative - a.initiative);
      };
    return c;
  };
  const turnOf = (c, a) => c.turns.find(x => x.actor === a);
  const ability = (a, name, description, { slug = null, actionType = "passive", rules = [] } = {}) =>
    a.createEmbeddedDocuments("Item", [
      { type: "action", name, system: { slug, actionType: { value: actionType }, description: { value: description }, rules } },
    ]);
  const heals = (a, amount, line = "Received fast healing") => {
    const r = new Roll(String(amount));
    r.total = amount;
    r.kinds = new Set(["healing"]);
    return ChatMessage.implementation.create({
      actor: a,
      isDamageRoll: true,
      rolls: [r],
      flavor: `<div>${line}</div>`,
      content: "",
      flags: {},
    });
  };
  const recovery = (a, outcome, dying, more = {}) =>
    ChatMessage.implementation.create({
      actor: a,
      content: "",
      flags: {
        pf2e: {
          modifierName: "dying-recovery",
          context: { type: "flat-check", outcome, options: [`self:condition:dying:${dying}`], ...more },
        },
      },
    });
  const down = async (a, opts = {}) => {
    const m = await a.applyDamage({ damage: 25, ...opts });
    await idle();
    return m;
  };
  /** A blow whose types triggers.mjs would have written on its card. */
  const typed = async (a, damage, types, more = {}) => {
    const create = ChatMessage.implementation.create;
    ChatMessage.implementation.create = d =>
      create(
        d.flags?.pf2e?.context?.type === "damage-taken"
          ? { ...d, flags: { ...d.flags, [ID]: { dealt: { types, traits: [], ...more } } } }
          : d
      );
    try {
      const out = await a.applyDamage({ damage });
      await idle();
      return out;
    } finally {
      ChatMessage.implementation.create = create;
    }
  };
  const put = (list, size = 100) => {
    const scene = {
      grid: { size, distance: 5 },
      tokens: Object.assign(
        list.map(([a]) => a.token),
        { contents: list.map(([a]) => a.token) }
      ),
    };
    for (const [a, squares] of list) Object.assign(a.token, { parent: scene, x: squares * size, y: 0, width: 1, height: 1, elevation: 0 });
    return scene;
  };

  /* ---------- D1: fear an aura holds ---------- */
  const DESPAIR =
    "<p>Living creatures are frightened 1 while in a despair aura. They can't naturally recover from this fear while in the area but recover instantly once they leave the area.</p>";
  const despair = {
    type: "effect",
    name: "Effect: Despair",
    flags: {},
    system: {
      duration: { unit: "unlimited", value: -1 },
      description: { value: DESPAIR },
      rules: [{ key: "GrantItem", onDeleteActions: { granter: "cascade" }, uuid: `${COND}Frightened` }],
    },
  };
  await check("D1 the fear a Despair aura gives stays; another frightened beside it still goes down", async () => {
    const a = w.actor({}),
      c = fight(a);
    const [e] = await a.createEmbeddedDocuments("Item", [despair]);
    await idle();
    await S.gainPlain(a, "frightened", 3);
    const seen = [];
    for (let i = 0; i < 4; i++) {
      await T.reduceFrightened(c.turns[0]);
      seen.push(conds(a));
      c.round++;
    }
    assert.deepEqual(seen, ["frightened 1, frightened 2", "frightened 1, frightened 1", "frightened 1", "frightened 1"]);
    await e.delete();
    await S.gainPlain(a, "frightened", 2);
    await T.reduceFrightened(c.turns[0]);
    assert.equal(conds(a), "frightened 1");
  });
  await check("D1 whose fear an aura keeps from going below 1, in the auras' own words", () => {
    const read = t =>
      LL.readTurnAura(t)
        .floor.map(f => `${f.who} ${f.min} ${f.feet}`)
        .join();
    const fr = `@UUID[${COND}Frightened]`;
    assert.deepEqual(
      [
        `<p>40 feet.</p><p>The scarecrow's eyes flicker with an unnerving glow. A creature can't reduce its ${fr} condition below 1 as long as it is in the aura's emanation.</p>`,
        `<p>60 feet. A creature in the aura can't reduce the value of its ${fr} condition below 1.</p>`,
        `<p>30 feet. Living creatures that enter the aura or start their turn within it become ${fr}{Frightened 1} and can't reduce their frightened value below 1 while within the aura.</p>`,
        `<p>You have a 30-foot aura for 1 minute or until you Dismiss it. Your enemies who end their turn within the aura can't reduce their ${fr} value below 1.</p>`,
        `<p>15 feet. Enemies in the aura take a –1 circumstance penalty to saves against fear, and an enemy that ends its turn in the aura can't reduce the value of its ${fr} condition below 1.</p>`,
        /* not everyone in the aura */
        `<p>60 feet.</p><p>Creatures in the aura who owe the loan shark money take a –3 circumstance penalty to their Will DC and can't reduce their ${fr} value below 1 while in the aura.</p>`,
        `<p>@Template[emanation|distance:30] A creature frightened by your Dark Persona's Presence can't decrease its frightened value below 1 while within the emanation.</p>`,
      ].map(read),
      ["creatures 1 40", "creatures 1 60", "living 1 30", "enemies 1 30", "enemies 1 15", "", ""]
    );
  });
  await check("D1 a champion NPC's aura lowers its allies' fear at the end of the champion's turn", () =>
    assert.deepEqual(
      LL.readTurnAura(
        `<p>15 feet.</p><p>At the end of the champion's turn, each ally in the aura reduces its @UUID[${COND}Frightened] value by 1.</p>`
      ).lower.map(l => [l.slug, l.by, l.when, l.feet]),
      [["frightened", 1, "own-turn-end", 15]]
    )
  );
  await check("D1 the scarecrow's glow at a turn end: anyone within 40 feet stops at 1, further off not", async () => {
    const near = w.actor({}),
      far = w.actor({}),
      s = w.actor({ type: "npc", name: "Scarecrow" });
    await ability(
      s,
      "Scarecrow's Leer",
      `<p>40 feet.</p><p>A creature can't reduce its @UUID[${COND}Frightened] condition below 1 as long as it is in the aura's emanation.</p>`
    );
    put([
      [s, 0],
      [near, 4],
      [far, 20],
    ]);
    assert.deepEqual([LW.auraAtTurnEnd(near).floor, LW.auraAtTurnEnd(far).floor, LW.auraAtTurnEnd(s).floor], [1, 0, 0]);
  });

  /* ---------- D2: what keeps a monster alive at 0 HP ---------- */
  const FEROCITY = "<p>@Localize[PF2E.NPC.Abilities.Glossary.Ferocity]</p>";
  const orc = async (name = "Orc") => {
    const a = w.actor({ type: "npc", name });
    await ability(a, "Ferocity", FEROCITY, { slug: "ferocity", actionType: "reaction" });
    return a;
  };
  await check("D2 Ferocity: 1 HP and wounded +1, until wounded 3; then it dies", async () => {
    const a = await orc(),
      c = fight(a),
      seen = [];
    for (let i = 0; i < 4; i++) {
      await down(a);
      seen.push(`${hp(a)} ${conds(a)} ${c.turns[0].isDefeated}`);
      c.next(); /* its reaction is back */
    }
    assert.deepEqual(seen, ["1 wounded 1 false", "1 wounded 2 false", "1 wounded 3 false", "0 wounded 3 true"]);
  });
  /* 0.14.8: a reaction, so once until its next turn starts */
  const stays = async a => (await down(a), `${hp(a)} ${conds(a)}`.trim());
  await check("dy-24 Ferocity once until its next turn starts: before its turn, on it and after it", async () => {
    for (const [first, steps, want] of [
      [0, 0, "0 wounded 1"] /* before its turn, twice */,
      [0, 1, "1 wounded 2"] /* its turn began between */,
      [1, 1, "0 wounded 1"] /* on its own turn, then on the next one's */,
      [1, 3, "1 wounded 2"] /* a round later, as its turn starts */,
      [2, 1, "0 wounded 1"] /* after its turn, then the top of the next round */,
      [2, 2, "1 wounded 2"],
    ]) {
      const a = await orc(),
        c = fight(w.actor({ name: "Hero" }), a, w.actor({ name: "Friend" }));
      for (let i = 0; i < first; i++) c.next();
      assert.equal(await stays(a), "1 wounded 1");
      for (let i = 0; i < steps; i++) c.next();
      assert.equal(await stays(a), want, `used at ${first}, ${steps} turns later`);
      const { facts, kind } = lastCard(a).flags[ID].dyingCard;
      assert.deepEqual([kind, facts.reactionSpent ?? null], want[0] === "0" ? ["enemy", "Ferocity"] : ["ferocity", null]);
      w.peace();
    }
  });
  await check("dy-24 the order moves between the two blows: only its own turn counts", async () => {
    const trio = async names => {
      const m = await orc();
      return [m, fight(...names.map(n => (n === "M" ? m : w.actor({ name: n }))))];
    };
    /* its turn came, then a knock-out moved the hero behind it: back */
    let [m, c] = await trio(["H", "M", "Z"]);
    assert.equal(await stays(m), "1 wounded 1");
    c.next();
    c.next();
    c.turns.splice(1, 0, c.turns.shift());
    assert.equal(await stays(m), "1 wounded 2");
    w.peace();
    /* used after its turn, the hero moved up in the next round, its turn still to come: not back */
    [m, c] = await trio(["X", "M", "H"]);
    c.next();
    c.next();
    assert.equal(await stays(m), "1 wounded 1");
    c.next();
    c.turns.unshift(c.turns.pop());
    c.turn = 1;
    assert.equal(await stays(m), "0 wounded 1");
    w.peace();
    /* the creature whose turn it was is gone from the fight, and its own turn has come: back */
    [m, c] = await trio(["S", "M", "Z"]);
    assert.equal(await stays(m), "1 wounded 1");
    c.next();
    c.turns.shift();
    c.turn = 0;
    assert.equal(await stays(m), "1 wounded 2");
  });
  await check(
    "dy-24 PF2e's undo of the blow gives the reaction back; another creature's, another fight's and no fight's don't count",
    async () => {
      const a = await orc(),
        b = await orc("Orc 2");
      fight(a, b);
      const m = await down(a);
      await a.undoDamage(m.flags.pf2e.appliedDamage);
      await m.update({ "flags.pf2e.appliedDamage.isReverted": true });
      await idle();
      assert.equal(await stays(a), "1 wounded 1");
      assert.equal(await stays(b), "1 wounded 1");
      fight(a, b);
      assert.equal(await stays(a), "1 wounded 2");
      w.peace();
      assert.equal(await stays(a), "1 wounded 3");
    }
  );
  await check("dy-24 the Encounter Builder's answer: false lets it fall, anything else is as without it", async () => {
    const EB = "lythara-encounter-builder",
      ask = async (api, want) => {
        const a = await orc();
        fight(a);
        game.modules.set(EB, { active: true, api });
        try {
          assert.equal(await quietly(() => stays(a)), want);
        } finally {
          game.modules.delete(EB);
          w.peace();
        }
      };
    await ask({ fight: { reactionReady: () => false } }, "0");
    for (const api of [{ fight: { reactionReady: () => true } }, { fight: { reactionReady: () => null } }, { fight: {} }, undefined])
      await ask(api, "1 wounded 1");
    const broken = () => {
      throw new Error("away");
    };
    await ask({ fight: { reactionReady: broken } }, "1 wounded 1");
  });
  await check("D2 Ferocity declined (Let it die): dead, wounded as before, and that has its own Undo", async () => {
    const a = await orc(),
      c = fight(a);
    await down(a);
    await D.undoDying(lastCard(a));
    await idle();
    assert.deepEqual([hp(a), conds(a), c.turns[0].isDefeated, lastCard(a).flags[ID].dyingCard.kind], [0, "", true, "enemy"]);
    assert.equal(await D.undoDying(lastCard(a)), true);
    assert.equal(c.turns[0].isDefeated, false);
  });
  await check("D2 PF2e's own undo of the blow Ferocity answered: as before it", async () => {
    const a = await orc();
    const m = await down(a);
    assert.equal(hp(a), 1);
    await a.undoDamage(m.flags.pf2e.appliedDamage);
    await m.update({ "flags.pf2e.appliedDamage.isReverted": true });
    await idle();
    assert.deepEqual([hp(a), conds(a), a.dead], [20, "", false]);
  });
  await check("D2 no Ferocity when killed outright, or knocked out already", async () => {
    const a = await orc();
    game.i18n.translations = { PF2E: { Actor: { ApplyDamage: { InstantDeath: {} } } } };
    const flat = foundry.utils.flattenObject;
    foundry.utils.flattenObject = () => ({ "InstantDeath.MassiveDamage": "The massive damage immediately kills them." });
    try {
      const create = ChatMessage.implementation.create;
      ChatMessage.implementation.create = d =>
        create(d.flags?.pf2e?.context?.type === "damage-taken" ? { ...d, content: "The massive damage immediately kills them." } : d);
      await down(a).finally(() => (ChatMessage.implementation.create = create));
    } finally {
      foundry.utils.flattenObject = flat;
      game.i18n.translations = {};
    }
    assert.deepEqual([hp(a), conds(a), a.dead], [0, "", true]);
  });
  await check("D2 a monster PF2e itself marked defeated at 0 HP keeps its Ferocity", async () => {
    const a = await orc(),
      c = fight(a),
      update = a.update.bind(a);
    a.update = async (ch, o) => {
      await update(ch, o);
      if (o && "finePowder" in o && hp(a) === 0) await c.turns[0].toggleDefeated({ to: true });
      return a;
    };
    await down(a);
    assert.deepEqual([hp(a), c.turns[0].isDefeated], [1, false]);
  });
  /* seen live (D15): in a started fight PF2e marks an NPC at 0 HP defeated before the damage card comes */
  const marking = async () => {
    const a = w.actor({ type: "npc", name: "Goblin", hp: 20, max: 20 }),
      c = fight(a),
      update = a.update.bind(a);
    a.update = async (ch, o) => {
      await update(ch, o);
      const now = hp(a);
      if (now === 0 && !c.turns[0].isDefeated && ch["system.attributes.hp.value"] === 0) await c.turns[0].toggleDefeated({ to: true });
      if (now > 0 && c.turns[0].isDefeated) await c.turns[0].toggleDefeated({ to: false });
      return a;
    };
    return { a, c };
  };
  await check("D15 a nonlethal blow knocks out a monster PF2e itself marked defeated; the Undo leaves no mark", async () => {
    const { a, c } = await marking();
    await a.applyDamage({ damage: 25, nonlethal: true });
    await idle();
    assert.deepEqual([conds(a), c.turns[0].isDefeated, lastCard(a)?.flags[ID].dyingCard.words.how], ["unconscious", false, "ko"]);
    await D.undoDying(lastCard(a));
    assert.deepEqual([conds(a), c.turns[0].isDefeated], ["", false]);
  });
  await check("D15 a lethal blow on one PF2e marked still brings the card, its Undo and Knocked out instead", async () => {
    const { a, c } = await marking();
    await a.applyDamage({ damage: 25 });
    await idle();
    assert.deepEqual([c.turns[0].isDefeated, lastCard(a)?.flags[ID].dyingCard.words.how], [true, "dies"]);
    await D.knockedOutInstead(lastCard(a));
    assert.deepEqual([c.turns[0].isDefeated, D.dyingOf(a).dying], [false, 1]);
  });
  await check("D15 PF2e taking the dead mark off at the same moment stops nothing: Ferocity still raises wounded", async () => {
    const a = await orc(),
      c = fight(a),
      t = c.turns[0],
      get = game.settings.get,
      update = a.update.bind(a);
    let busy = false;
    game.settings.get = (m, k) => (k === "automation.actorsDeadAtZero" ? "both" : get.call(game.settings, m, k));
    /* the host's own change, not awaited by the update; two at once throw, as live */
    const plain = t.toggleDefeated;
    t.toggleDefeated = async ({ to }) => {
      if (busy) throw new Error('ActiveEffect "x" does not exist!');
      busy = true;
      await new Promise(r => setTimeout(r, 20));
      await plain({ to });
      busy = false;
    };
    a.update = async (ch, o) => {
      await update(ch, o);
      if (hp(a) === 0 && !t.isDefeated) await t.toggleDefeated({ to: true });
      if (hp(a) > 0 && t.isDefeated) t.toggleDefeated({ to: false });
      return a;
    };
    try {
      await a.applyDamage({ damage: 25 });
      await new Promise(r => setTimeout(r, 900));
      await idle();
      assert.deepEqual([hp(a), a.getCondition("wounded")?.value, t.isDefeated], [1, 1, false]);
    } finally {
      game.settings.get = get;
    }
  });
  const troll = async (by = ["electricity", "fire"], name = "Troll") => {
    const a = w.actor({ type: "npc", name });
    await ability(a, "Regeneration 20 (Deactivated by Electricity or Fire)", "<p>@Localize[PF2E.NPC.Abilities.Glossary.Regeneration]</p>", {
      slug: "regeneration",
      rules: [{ key: "FastHealing", type: "regeneration", value: 20, deactivatedBy: by }],
    });
    return a;
  };
  const regenerate = async (a, c, amount = 20) => {
    const m = await heals(a, amount, "Received regeneration");
    w.call("pf2e.startTurn", turnOf(c, a));
    await idle();
    return m;
  };
  await check("D2 a regenerating troll is knocked out, told to the GMs only, and gets up at its turn", async () => {
    const a = await troll(),
      c = fight(a);
    const cards = await said(() => typed(a, 25, ["slashing"]));
    const mine = cards.find(m => m.flags[ID]?.dyingCard);
    assert.deepEqual(
      [conds(a), c.turns[0].isDefeated, mine.flags[ID].dyingCard.words.how, toGM(mine)],
      ["unconscious", false, "regen", true]
    );
    await typed(a, 5, ["slashing"]);
    assert.deepEqual([conds(a), c.turns[0].isDefeated], ["unconscious", false]);
    await regenerate(a, c);
    assert.deepEqual([hp(a), conds(a)], [20, ""]);
  });
  await check("D2 a troll brought down by fire, or after fire this round, dies", async () => {
    const a = await troll();
    await typed(a, 25, ["fire"]);
    const b = await troll();
    await typed(b, 3, ["fire"]);
    await typed(b, 25, ["slashing"]);
    assert.deepEqual([a.dead, b.dead], [true, true]);
  });
  await check("D2 Let it die on a knocked-out troll", async () => {
    const a = await troll(),
      c = fight(a);
    await typed(a, 25, ["slashing"]);
    assert.equal(await D.letDie(lastCard(a)), true);
    assert.deepEqual([conds(a), c.turns[0].isDefeated], ["", true]);
    assert.equal(await D.letDie(w.cards("dyingCard").findLast(m => m.flags[ID].dyingCard.words.how === "regen")), false);
  });
  await check("D2 with the dying rules, a working regeneration stops dying at 3", async () => {
    const a = await troll();
    await a.setFlag(ID, "dyingRules", true);
    await typed(a, 25, ["slashing"]);
    for (let i = 0; i < 4; i++) await typed(a, 5, ["slashing"]);
    assert.deepEqual([D.dyingOf(a).dying, a.dead], [3, false]);
    await typed(a, 5, ["fire"]);
    assert.deepEqual([D.dyingOf(a).dying, a.dead], [4, true]);
  });
  await check("D2 a vampire falls unconscious, and its fast healing waits for its coffin", async () => {
    const a = w.actor({ type: "npc", name: "Vampire" });
    await ability(
      a,
      "Coffin Restoration",
      `<p>Unlike other undead, a vampire isn't destroyed at 0 HP. Instead, it falls @UUID[${COND}Unconscious]. If its body rests in its coffin for 1 hour, the vampire gains 1 HP, after which its fast healing begins to function normally.</p>`
    );
    await down(a);
    await heals(a, 10);
    await idle();
    assert.deepEqual([hp(a), conds(a), a.dead], [0, "unconscious", false]);
  });
  await check("D2 another way of staying up is left to the GM, not taken for death", async () => {
    const a = w.actor({ type: "npc", name: "Manticore" });
    await ability(
      a,
      "Indomitable Beast",
      "<p><strong>Frequency</strong> once per day</p><p><strong>Trigger</strong> The desert manticore is reduced to 0 HP</p><hr /><p><strong>Effect</strong> The desert manticore avoids being knocked out and remains at 1 HP, then can make a stinger Strike against a creature in its reach.</p>",
      { actionType: "reaction" }
    );
    const [m] = (await said(() => down(a))).filter(x => x.flags[ID]?.dyingCard);
    assert.deepEqual([a.dead, m.flags[ID].dyingCard.words.how, toGM(m)], [false, "ask", true]);
    await D.letDie(m);
    assert.equal(a.dead, true);
  });

  /* ---------- D3, D4: creatures that act on their master's turn ---------- */
  await check("D3 a dying familiar gets its recovery check at its master's turn, once", async () => {
    const m = w.actor({}),
      f = w.actor({ type: "familiar", player: true, name: "Familiar" });
    m.familiar = f;
    const c = fight(m);
    await down(f);
    const prompts = await said(() => D.recoveryTurn(c.turns[0]));
    assert.deepEqual(
      prompts.map(p => p.flags[ID].recoveryTurn.actor),
      [f.uuid]
    );
    await recovery(f, "failure", 1);
    await idle();
    assert.equal(D.dyingOf(f).dying, 2);
    await recovery(f, "failure", 2);
    await idle();
    assert.equal(D.dyingOf(f).dying, 2);
  });
  await check("0.14.14: a familiar with its own place in the fight gets no check on its master's turn, one on its own", async () => {
    const m = w.actor({}),
      f = w.actor({ type: "familiar", player: true, name: "Familiar" });
    m.familiar = f;
    const c = fight(m, f);
    await down(f);
    const at = a => said(() => D.recoveryTurn(turnOf(c, a)));
    assert.deepEqual([(await at(m)).length, (await at(f)).length], [0, 1]);
  });
  await check("0.14.14: a Recovery Check card from before the hero got up, or from an earlier turn, no longer counts", async () => {
    const h = w.actor({}),
      c = fight(h);
    await down(h);
    const [first] = await said(() => D.recoveryTurn(c.turns[0]));
    assert.equal(D.overtaken(first), false);
    await h.applyDamage({ damage: -5 });
    await idle();
    assert.equal(D.overtaken(first), true);
    await down(h);
    assert.equal(D.overtaken(first), true);
    const [second] = await said(() => D.recoveryTurn(c.turns[0]));
    assert.equal(D.overtaken(second), false);
    await h.applyDamage({ damage: 3 }); /* hurt while dying: the check is still owed */
    await idle();
    assert.equal(D.overtaken(second), false);
    const [third] = await said(() => D.recoveryTurn(c.turns[0]));
    assert.deepEqual([D.overtaken(second), D.overtaken(third)], [true, false]);
  });
  await check("0.14.14: hit points the GM sets by hand while the knockout is still being worked through count", async () => {
    const h = w.actor({}),
      inc = h.increaseCondition;
    let once = true;
    h.increaseCondition = async function (...x) {
      if (once) {
        once = false;
        await h.update({ "system.attributes.hp.value": 6 });
      }
      return inc.apply(this, x);
    };
    await down(h);
    await idle();
    assert.equal(once, false);
    assert.deepEqual([hp(h), D.dyingOf(h).dying, h.hasCondition("unconscious")], [6, 0, false]);
  });
  await check("D4 an eidolon's frightened and stunned go down on its summoner's turn", async () => {
    const s = w.actor({}),
      e = w.actor({ traits: ["eidolon"] }),
      c = fight(s);
    e.master = s;
    put([
      [s, 0],
      [e, 1],
    ]);
    await e.increaseCondition("frightened", { value: 2 });
    await e.increaseCondition("stunned", { value: 1 });
    await T.reduceStunned(c.turns[0]);
    await T.reduceFrightened(c.turns[0]);
    assert.equal(conds(e), "frightened 1");
    const own = fight(s, e);
    await e.increaseCondition("stunned", { value: 1 });
    await T.reduceStunned(turnOf(own, s));
    assert.equal(conds(e), "frightened 1, stunned 1");
  });

  /* ---------- 0.14.8: a creature's own effect made before its turn ---------- */
  const lasts = async (owner, order, from, more = {}) => {
    const c = order ? fight(...order) : null;
    for (let i = 0; i < from; i++) c.next();
    const [e] = await owner.createEmbeddedDocuments("Item", [
      {
        name: "Effect: Raise a Shield",
        type: "effect",
        system: { rules: [], duration: { value: 1, unit: "rounds", expiry: "turn-start", sustained: false }, ...more },
      },
    ]);
    let n = 0;
    while (c && !e.isExpired && n < 9) (c.next(), n++);
    const value = e.system.duration.value;
    w.peace();
    return c ? n : value;
  };
  await check("tm-26 a raised shield comes down at the start of its owner's next turn, whoever's turn it was raised on", async () => {
    const [a, b, c] = ["Wolf", "Hero", "Friend"].map(name => w.actor({ name }));
    const turns = [];
    for (const from of [0, 1, 2]) turns.push(await lasts(b, [a, b, c], from));
    assert.deepEqual(turns, [1, 3, 2]);
    assert.equal(await lasts(b, null, 0), 1); /* no fight: as PF2e has it */
  });
  await check("tm-26 only what is surely its own: its own origin, not another's, nobody's, a longer unit or another ending", async () => {
    const [a, b, c] = ["Wolf", "Hero", "Friend"].map(name => w.actor({ name })),
      by = who => ({ context: { origin: { actor: who.uuid } } });
    const made = async (name, more, flags = {}) => {
      fight(a, b, c);
      const [e] = await b.createEmbeddedDocuments("Item", [
        { name, type: "effect", flags, system: { rules: [], duration: { value: 1, unit: "rounds", expiry: "turn-start" }, ...more } },
      ]);
      w.peace();
      return e.system.duration.value;
    };
    assert.equal(await made("Effect: Guard", by(b)), 0);
    assert.equal(await made("Effect: Guard", { ...by(b), duration: { value: 3, unit: "rounds", expiry: "turn-start" } }), 2);
    assert.equal(await made("Effect: Guard", by(c)), 1);
    assert.equal(await made("Effect: Guard", {}), 1);
    assert.equal(await made("Effect: Raise a Shield", { duration: { value: 1, unit: "minutes", expiry: "turn-start" } }), 1);
    assert.equal(await made("Effect: Raise a Shield", { duration: { value: 1, unit: "rounds", expiry: "turn-end" } }), 1);
    assert.equal(await made("Effect: Guard", by(b), { [ID]: { timed: {} } }), 1);
  });

  await check(
    "a troop's other tokens: their frightened goes down with the troop's turn, and their hit points falling with it bring no card of their own",
    async () => {
      const [x, y] = [0, 0].map(() => w.actor({ name: "Troop", type: "npc", hp: 20, max: 20 })),
        c = fight(x);
      put([
        [x, 0],
        [y, 2],
      ]);
      for (const a of [x, y]) a.token.flags = { pf2e: { troop: { id: "tr" } } };
      Object.assign(c.turns[0], { tokenId: null, actorId: null }); /* as PF2e's Toggle Combat makes a troop's combatant */
      await y.increaseCondition("frightened", { value: 2 });
      await T.reduceFrightened(c.turns[0]);
      assert.equal(conds(y), "frightened 1");
      const made = await said(() => y.update({ "system.attributes.hp.value": 0 }, { fromTroop: true }));
      assert.equal(made.length, 0);
      await x.update({ "system.attributes.hp.value": 0 }, { fromTroop: true });
      const hit = await said(() => down(y)); /* the token that was hit isn't the one in the fight */
      assert.ok(hit.length && (c.turns[0].defeated || c.turns[0].isDefeated));
    }
  );

  /* ---------- D5, D7 ---------- */
  await check("D5 Numb to Death waits for regained Hit Points", async () => {
    const a = w.actor({ feats: ["numb-to-death"] });
    await down(a);
    await recovery(a, "success", 1);
    await idle();
    assert.deepEqual([D.dyingOf(a).wounded, a.itemTypes.effect.length], [1, 0]);
    await a.applyDamage({ damage: -5 });
    await idle();
    await down(a);
    await a.applyDamage({ damage: -5 });
    await idle();
    assert.deepEqual([D.dyingOf(a).wounded, a.itemTypes.effect.length], [1, 1]);
    assert.equal(DL.sparedWounded(["numb-to-death", "bounce-back"], [], { healed: false }), "bounce");
  });
  await check("D7 a recovery check that lands on someone back up, or no longer dying, does nothing and says so", async () => {
    for (const how of ["healed", "stable", "dead"]) {
      const a = w.actor({});
      await down(a);
      if (how === "healed") await a.applyDamage({ damage: -5 });
      if (how === "stable") await D.stabilized(a);
      if (how === "dead") await a.increaseCondition("dying", { value: 3 });
      await idle();
      const before = conds(a);
      const lines = await said(() => recovery(a, how === "dead" ? "criticalSuccess" : "failure", 1));
      assert.equal(conds(a), before, how);
      assert.ok(
        lines.some(m => toGM(m) && /changes nothing/.test(text(m))),
        how
      );
    }
  });
  await check("D7 a hero point's reroll still replaces a success that ended dying", async () => {
    const a = w.actor({});
    await down(a);
    await recovery(a, "success", 1);
    await idle();
    await recovery(a, "failure", 1, { isReroll: true });
    await idle();
    assert.deepEqual([D.dyingOf(a).dying, D.dyingOf(a).wounded], [2, 0]);
  });

  /* ---------- D6, E1: fast healing and regeneration ---------- */
  await check("D6 fast healing leaves the dead alone, and still lifts the dying", async () => {
    const g = w.actor({ type: "npc" }),
      dead = w.actor({}),
      dying = w.actor({});
    fight(g, dead, dying);
    for (const a of [g, dead, dying]) await down(a);
    await dead.increaseCondition("dying", { value: 3 });
    for (const a of [g, dead, dying]) await heals(a, 5);
    await idle();
    assert.deepEqual([g, dead, dying].map(hp), [0, 0, 5]);
  });
  await check("E1 fire since its last turn: no regeneration this turn, said to the GMs; the turn after it works again", async () => {
    const a = await troll(),
      b = w.actor({}),
      c = fight(b, a);
    await typed(a, 10, ["fire"]);
    c.next();
    const lines = await said(() => regenerate(a, c));
    assert.equal(hp(a), 10);
    assert.ok(lines.some(m => toGM(m) && /^Nothing healed: .*regeneration doesn't work this turn, after the fire damage/.test(text(m))));
    c.next();
    c.next();
    await regenerate(a, c, 5);
    assert.equal(hp(a), 15);
  });
  await check("E1 still off to the end of that turn: a blow in it kills", async () => {
    const a = await troll(),
      b = w.actor({}),
      c = fight(b, a);
    await typed(a, 10, ["fire"]);
    c.next();
    await regenerate(a, c);
    await typed(a, 25, ["slashing"]);
    assert.equal(turnOf(c, a).isDefeated, true);
  });
  await check("E1 other types, unknown types, and a blow PF2e undid leave the regeneration on", async () => {
    const c0 = async (hit, undo = false) => {
      const a = await troll(),
        c = fight(a);
      const m = await hit(a);
      if (undo) {
        await a.undoDamage(m.flags.pf2e.appliedDamage);
        await m.update({ "flags.pf2e.appliedDamage.isReverted": true });
        await idle();
        await typed(a, 10, ["cold"]);
      }
      await regenerate(a, c, 5);
      return hp(a);
    };
    assert.deepEqual(
      [await c0(a => typed(a, 10, ["cold"])), await c0(a => down(a, { damage: 10 })), await c0(a => typed(a, 10, ["fire"]), true)],
      [15, 15, 15]
    );
  });
  await check("E1 materials and holy count, and only with damage that got through", () => {
    assert.equal(TL.regenStop({ types: ["slashing"], materials: ["cold-iron"] }, ["cold-iron"]), "cold-iron");
    assert.equal(TL.regenStop({ types: ["spirit"], traits: ["holy"] }, ["holy", "silver"]), "holy");
    assert.equal(TL.regenStop({ types: [], traits: ["holy"] }, ["holy", "silver"]), null);
    const roll = { instances: [{ type: "slashing", total: 5, materials: new Set(["silver"]) }] };
    assert.deepEqual(TR.dealtOf(roll).materials, ["silver"]);
  });

  /* ---------- D8, D9: timers ---------- */
  await check("D8 'until the encounter ends' ends for a creature outside the tracker, only when put on in that fight", async () => {
    const a = w.actor({}),
      out = w.actor({}),
      dur = { unit: "encounter" };
    await TM.putTimed(out, { slug: "clumsy", duration: dur });
    const c = fight(a);
    await TM.putTimed(out, { slug: "enfeebled", duration: dur });
    await TM.putTimed(out, { slug: "stupefied", duration: { value: 1, unit: "hours" } });
    w.peace();
    w.call("deleteCombat", c);
    await idle();
    assert.equal(conds(out), "clumsy 1, stupefied 1");
  });
  await check("D9 the effects counted on a knocked-out hero's turn move with its initiative, and the Undo puts them back", async () => {
    const h = w.actor({ name: "Hero" }),
      g = w.actor({ type: "npc", name: "Goblin" }),
      o = w.actor({ type: "npc", name: "Ogre" }),
      c = fight(h, g, o);
    const e = await TM.putTimed(g, { slug: "clumsy", duration: { value: 1, unit: "rounds", expiry: "turn-start" }, origin: h }),
      was = structuredClone(e.system.start);
    c.next();
    c.next();
    await h.applyDamage({ damage: 25, from: o.uuid });
    await idle();
    assert.deepEqual(e.system.start, { ...was, initiative: turnOf(c, h).initiative });
    let n = 0;
    while (!e.isExpired && n++ < 9) c.next();
    assert.deepEqual([c.round, c.combatant.actor.name], [2, "Hero"]);
    await D.undoDying(lastCard(h));
    assert.deepEqual([e.system.start, turnOf(c, h).initiative], [was, was.initiative]);
  });
  await check("D9 knocked out before its turn came: 'the end of its next turn' waits for the turn it still gets", async () => {
    const g = w.actor({ type: "npc", name: "Goblin" }),
      h = w.actor({ name: "Hero" }),
      o = w.actor({ type: "npc", name: "Ogre" }),
      c = fight(g, h, o);
    c.next();
    c.next();
    const e = await TM.putTimed(o, { slug: "clumsy", duration: { value: 1, unit: "rounds", expiry: "turn-end" }, origin: h }),
      was = structuredClone(e.system.start);
    c.next();
    await h.applyDamage({ damage: 25, from: g.uuid });
    await idle();
    assert.equal(e.isExpired, false);
    let n = 0;
    while (!e.isExpired && n++ < 9) c.next();
    /* the hero's next turn opens round 3; its end is the goblin's start */
    assert.deepEqual([c.round, c.combatant.actor.name], [3, "Goblin"]);
    await D.undoDying(lastCard(h));
    assert.deepEqual(e.system.start, was);
  });

  /* ---------- D10 to D14 ---------- */
  await check("D10 a dwarf NPC's Dwarven Doughtiness without a slug lowers frightened by 2", async () => {
    const a = w.actor({ type: "npc" }),
      c = fight(a);
    await ability(a, "Dwarven Doughtiness", "");
    await a.increaseCondition("frightened", { value: 3 });
    await T.reduceFrightened(c.turns[0]);
    assert.equal(conds(a), "frightened 1");
  });
  await check("D11 a spell whose target line is 'self' rolls no check against whoever is targeted", async () => {
    const me = w.actor({}),
      foe = w.actor({ type: "npc" });
    await foe.increaseCondition("concealed");
    const spell = target =>
      w.know({
        uuid: `Item.${target}`,
        type: "spell",
        name: "Nettleskin",
        system: { target: { value: target }, traits: { value: ["concentrate"] }, defense: null, area: null },
      });
    const cast = async target =>
      F.handleFlat(
        await ChatMessage.implementation.create({
          actor: me,
          item: spell(target),
          token: me.token,
          content: "",
          flags: {
            [ID]: { targets: [foe.token.uuid] },
            pf2e: { casting: {}, origin: { type: "spell", uuid: `Item.${target}`, rollOptions: ["origin:action:slug:cast-a-spell"] } },
          },
        })
      );
    assert.equal(await cast("self"), null);
    assert.ok(await cast("1 creature"));
  });
  await check("D12 an item that can't be dropped: the card, its Undo and the initiative move are there, the GM is told", () =>
    quietly(async () => {
      const h = w.actor({}),
        o = w.actor({ type: "npc" }),
        c = fight(o, h);
      h.inventory = [{ id: "sword", isHeld: true, type: "weapon", traits: [] }];
      h.items.set("sword", { id: "sword", type: "weapon", name: "Longsword", system: { equipped: {} }, flags: {} });
      h.changeCarryType = async () => {
        throw new Error("refused");
      };
      const cards = await said(() => h.applyDamage({ damage: 25, from: o.uuid }));
      assert.equal(cards.filter(m => m.flags[ID]?.dyingCard).length, 1);
      assert.ok(turnOf(c, h).initiative > turnOf(c, o).initiative);
      assert.ok(cards.some(m => toGM(m) && /dropping Longsword/.test(text(m))));
      assert.equal(await D.undoDying(lastCard(h)), true);
      assert.equal(D.dyingOf(h).dying, 0);
    })
  );
  await check("D12 a damage card deleted before its job runs still knocks out", () =>
    quietly(async () => {
      const a = w.actor({});
      let once = true;
      Hooks.on("createChatMessage", m => {
        if (!once || m.actor !== a) return;
        once = false;
        m.update = async () => {
          throw new Error("does not exist");
        };
      });
      await down(a);
      assert.equal(D.dyingOf(a).dying, 1);
    })
  );
  await check("D12 a knock-out that fails altogether is said to the GM", () =>
    quietly(async () => {
      const a = w.actor({});
      a.increaseCondition = async () => {
        throw new Error("refused");
      };
      const cards = await said(() => a.applyDamage({ damage: 25 }));
      assert.ok(cards.some(m => toGM(m) && /by hand/.test(text(m))));
    })
  );
  await check("D13 a stunned card's Undo says what really came back", async () => {
    const a = w.actor({}),
      c = fight(a);
    await a.increaseCondition("stunned", { value: 5 });
    await T.reduceStunned(c.turns[0]);
    await a.increaseCondition("stunned", { value: 1 });
    const m = w.cards("stunCard").at(-1);
    await T.undoStun(m);
    assert.deepEqual([conds(a), m.flags[ID].stunCard.undone, m.flags[ID].stunCard.back], ["stunned 3", true, "moved"]);
    const b = w.actor({}),
      c2 = fight(b);
    await b.increaseCondition("stunned", { value: 2 });
    await T.reduceStunned(c2.turns[0]);
    const m2 = w.cards("stunCard").at(-1);
    await T.undoStun(m2);
    assert.deepEqual([conds(b), m2.flags[ID].stunCard.back ?? null], ["stunned 2", null]);
  });
  await check("D14 a hold that can't be timed is said to the GMs", async () => {
    const a = w.actor({});
    const words =
      "Whenever you're within 60 feet of a celestial, you're Frightened 2 and can't reduce the value of the frightened condition below 2.";
    const lines = await said(() =>
      a.createEmbeddedDocuments("Item", [
        {
          type: "effect",
          name: "Effect: Demon's Knot",
          flags: {},
          system: { duration: { unit: "unlimited", value: -1 }, description: { value: `<p>${words}</p>` }, rules: [] },
        },
      ])
    );
    assert.deepEqual([S.holdsOf(a).length, lines.length, toGM(lines[0]), text(lines[0]).includes(words)], [0, 1, true, true]);
    assert.equal(SL.readHolds(words)[0].ties[0].k, "gm");
  });

  /* ---------- what the review of 0.14.4 found ---------- */
  const MV = await from("maneuvers.mjs"),
    AF = await from("afflict.mjs");
  MV.maneuverHooks();
  const condOf = game.pf2e.ConditionManager.getCondition;
  game.pf2e.ConditionManager.getCondition = s => Object.assign(condOf(s), { uuid: `${COND}${s}` });
  const speaker = ChatMessage.implementation.getSpeaker;
  ChatMessage.implementation.getSpeaker = (x = {}) => speaker(x);
  if (MV.DOWN_WAIT) MV.DOWN_WAIT.ms = 10;
  const settled = async () => {
    await new Promise(r => setTimeout(r, 30));
    await idle();
  };
  const grabbed = async (o, h) => {
    fight(o, h);
    canvas.scene = { tokens: [o.token, h.token] };
    await later(() => MV.grip(o.token, h.token, "grabbed", { card: null }));
    await idle();
    assert.equal(conds(h), "grabbed");
  };
  await check(
    "review: a grappler that Ferocity keeps up doesn't let go; a dead one does, and PF2e's Undo of the blow gives the hold back",
    async () => {
      const o = await orc(),
        h = w.actor({ name: "Hero" });
      await grabbed(o, h);
      await down(o);
      await settled();
      assert.deepEqual([hp(o), conds(h)], [1, "grabbed"]);
      const g = w.actor({ name: "Ogre", type: "npc", hp: 20, max: 20 }),
        k = w.actor({ name: "Hero" });
      await grabbed(g, k);
      const blow = await down(g);
      await settled();
      assert.equal(conds(k), "");
      const card = game.messages.contents.findLast(m => m.flags.pf2e?.appliedDamage?.uuid === g.uuid);
      await g.undoDamage(card.flags.pf2e.appliedDamage);
      await card.update({ "flags.pf2e.appliedDamage.isReverted": true });
      await settled();
      assert.deepEqual([hp(g), conds(k)], [20, "grabbed"], String(blow));
    }
  );
  await check("what lasts to a troop's turn ends then, whichever of its tokens it hangs on", async () => {
    const [x, y, h] = [w.actor({ name: "Troop", type: "npc" }), w.actor({ name: "Troop", type: "npc" }), w.actor({ name: "Hero" })],
      c = fight(x, h);
    canvas.scene = put([
      [x, 0],
      [y, 2],
      [h, 4],
    ]);
    for (const a of [x, y]) a.token.flags = { pf2e: { troop: { id: "tr2" } } };
    Object.assign(turnOf(c, x), { tokenId: null, actorId: null });
    await later(() => MV.grip(y.token, h.token, "grabbed", { card: null }));
    assert.equal(conds(h), "grabbed");
    await later(() => MV.turnEdge(turnOf(c, h), "end"));
    assert.equal(conds(h), "grabbed");
    await later(() => MV.turnEdge(turnOf(c, x), "end")); /* until the end of its next turn, or this one when it isn't its turn now */
    await later(() => MV.turnEdge(turnOf(c, x), "end"));
    assert.equal(conds(h), "");
  });
  await check("review: PF2e's Undo of an earlier blow brings no grip back", async () => {
    const g = w.actor({ name: "Ogre", type: "npc", hp: 20, max: 20 }),
      k = w.actor({ name: "Hero" });
    await grabbed(g, k);
    const first = { uuid: g.uuid, isHealing: false, updates: [{ path: "system.attributes.hp.value", value: 5 }] };
    await g.update({ "system.attributes.hp.value": 15 });
    const card = await ChatMessage.implementation.create({ actor: g, content: "", flags: { pf2e: { appliedDamage: first } } });
    await g.increaseCondition("unconscious");
    await settled();
    assert.equal(conds(k), "");
    await g.decreaseCondition("unconscious", { forceRemove: true });
    await g.undoDamage(first);
    await card.update({ "flags.pf2e.appliedDamage.isReverted": true });
    await settled();
    assert.deepEqual([hp(g), conds(k)], [20, ""]);
  });
  await check("review: a monster's Ferocity answers a nonlethal blow too", async () => {
    const o = await orc();
    await later(() => D.enemyDown(o, { nonlethal: true, dropped: true }).catch(() => null));
    await o.update({ "system.attributes.hp.value": 0 }, { finePowder: true });
    await later(() => D.enemyDown(o, { nonlethal: true, dropped: true }));
    assert.deepEqual([hp(o), o.hasCondition("unconscious")], [1, false]);
  });
  await check("review: the Undo of an old card never lifts a creature another blow brought down; the GM is told", async () => {
    const h = w.actor({ name: "Hero", hp: 20, max: 20 });
    await h.applyDamage({ damage: 5 });
    await idle();
    const first = game.messages.contents.findLast(m => m.flags.pf2e?.appliedDamage?.uuid === h.uuid);
    await down(h);
    assert.equal(conds(h).includes("dying"), true);
    const out = await said(() => AF.revertCard(first.id));
    assert.deepEqual([hp(h), out.filter(toGM).length], [0, 1]);
  });

  await check("no error reached the GM", () => assert.deepEqual(w.errors, []));
  if (failed.length) throw new Error(`${failed.length} of ${n + failed.length} sweep D checks failed:\n- ${failed.join("\n- ")}`);
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const other = process.argv[2] ? pathToFileURL(`${process.argv[2].replace(/\/$/, "")}/`).href : undefined;
  sweepTests(other).then(
    n => {
      console.log(`sweep D: ${n} checks passed`);
      process.exit(0);
    },
    e => {
      console.error(e.message);
      process.exit(1);
    }
  );
}
