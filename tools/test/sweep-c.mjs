/* The 0.14.4 sweep, slice C: buffs, endings, counteract and lowering run in the stand-in world, on PF2e's own words. The expected answers
   are worked out from those words and the rules. `node tools/test/sweep-c.mjs <repo>` runs them against another copy of the module. */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { world } from "./world.mjs";

const ID = "angel-conditions-manager";
const EFFECTS = "Compendium.pf2e.spell-effects.Item.";

export async function sweepC(root = new URL("../../", import.meta.url).href) {
  const from = f => import(new URL(`scripts/${f}`, root).href);
  const w = world();
  const [L, B, SE, SEL, SRC, CT, CL, LOW, LL, F] = await Promise.all(
    [
      "logic.mjs",
      "buffs.mjs",
      "spellend.mjs",
      "spellendlogic.mjs",
      "sources.mjs",
      "counteract.mjs",
      "counteractlogic.mjs",
      "lowering.mjs",
      "lowerlogic.mjs",
      "flat.mjs",
    ].map(from)
  );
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
  /* what the stand-in creature lacks: sides, and the calls applyEffect makes */
  const P = w.Actor.prototype;
  P.documentName = "Actor";
  P.getRollOptions = () => [];
  P.toggleRollOption = async () => {};
  P.isAllyOf = function (o) {
    return (this.side ?? "party") === (o?.side ?? "party");
  };
  const someone = (name, { side = "party", at = 0, ...o } = {}) => {
    const a = w.actor({ name, ...o });
    a.side = side;
    Object.assign(a.token, { x: at * 100, y: 0, width: 1, height: 1 });
    return a;
  };
  const scene = (...list) => {
    const s = { id: "scene", grid: { size: 100, distance: 5 }, tokens: { contents: list.map(a => a.token) } };
    for (const a of list) a.token.parent = s;
    return list;
  };
  let uid = 0;
  /** A spell on its caster's sheet whose text ends with its effect's link, as PF2e's do. */
  const spell = (caster, name, { text = "", target = "", area = null, duration = {}, effect = name, traits = [], sustained = false, rank = 3 } = {}) => {
    const link = effect ? `${EFFECTS}x${effect.replace(/\W/g, "")}` : null;
    if (link)
      w.know({
        uuid: link,
        toObject: () => ({
          type: "effect",
          name: `Spell Effect: ${effect}`,
          system: { level: { value: 1 }, duration: { value: 1, unit: "minutes", expiry: "turn-start", sustained: sustained && sustained !== "unmarked" }, rules: [] },
        }),
      });
    return w.know({
      uuid: `${caster.uuid}.Item.sp${++uid}`,
      type: "spell",
      name,
      slug: name.toLowerCase().replace(/[^a-z]+/g, "-"),
      rank,
      actor: caster,
      system: {
        traits: { value: traits },
        target: { value: target },
        area,
        duration: { value: typeof duration === "string" ? duration : "", sustained: !!sustained },
        description: { value: `<p>${text}</p>${link ? `<p>@UUID[${link}]{Spell Effect: ${effect}}</p>` : ""}` },
      },
    });
  };
  const castCard = (caster, s, targets, flags = {}) =>
    ChatMessage.implementation.create({
      actor: caster,
      item: s,
      token: caster.token,
      speaker: { token: caster.token.id },
      flags: {
        pf2e: { casting: {}, origin: { type: "spell", uuid: s.uuid, castRank: s.rank, rollOptions: ["origin:action:slug:cast-a-spell"] } },
        [ID]: { targets: targets.map(t => t.token.uuid), ...flags },
      },
    });
  const cast = async (caster, s, ...targets) => {
    const m = await castCard(caster, s, targets);
    await later(() => SRC.recordRunning(m));
    await later(() => B.handleCast(m));
    await idle();
    return m;
  };
  const rows = m => m.flags[ID].buff?.rows?.map(r => `${r.name} ${r.state}`).join(", ") ?? null;
  const effects = a => a.itemTypes.effect.map(e => e.name.replace("Spell Effect: ", "")).join(", ");
  const conds = a =>
    a.itemTypes.condition
      .map(c => `${c.slug}${c.value == null ? "" : ` ${c.value}`}`)
      .sort()
      .join(", ");
  const gmLine = m => L.cardWords(m.flags[ID].buff.effect, m.flags[ID].buff.rows).join(" ");
  const playerLine = m => L.cardWords(m.flags[ID].buff.effect, m.flags[ID].buff.rows, { gm: false }).join(" ");

  /* ---------- who gets a buff ---------- */
  await check("C1: with no target, a buff for something else is the GM's; one the caster may have is the caster's", () => {
    const gm = [
      "your eidolon",
      "your familiar",
      "your animal companion",
      "1 animal companion in your service",
      "your eidolon, or a creature with the minion trait under your control",
      "1 creature you summoned",
      "1 of your thralls",
      "1 to 3 non-magical stones or sling bullets",
      "1 door, lock, or container",
      "the triggering creature",
      "the creature that would take fire damage",
      "1 willing undead creature",
      "1 creature other than yourself",
      "1 ally",
    ];
    const own = [
      "1 creature",
      "1 willing creature",
      "1 willing living creature",
      "up to 5 willing creatures",
      "1 to 3 willing creatures",
      "1 or more creatures",
      "1 creature touched",
      "you or 1 ally",
      "you or the triggering ally",
      "yourself or your animal companion",
      "you and up to 5 willing targets",
      "1 unattended object or willing creature",
      "1 weapon that is unattended or wielded by a willing creature",
      "1 metal weapon that is unattended or is wielded by you or a willing ally",
    ];
    assert.deepEqual(gm.filter(t => L.noTargetFallback(t) !== "gm"), []);
    assert.deepEqual(own.filter(t => L.noTargetFallback(t) !== "caster"), []);
  });
  await check("C1: Reinforce Eidolon with no target puts nothing on, and only the GM is told", async () => {
    const [me] = scene(someone("Summoner"));
    const m = await cast(me, spell(me, "Reinforce Eidolon", { target: "your eidolon", duration: "1 round" }));
    assert.deepEqual([effects(me), rows(m), playerLine(m)], ["", "Summoner gm", ""]);
    assert.match(gmLine(m), /No target was picked/);
  });
  await check("C4: Web fills an area that isn't its caster's: nothing on the caster", async () => {
    const [me] = scene(someone("Wizard"));
    const m = await cast(me, spell(me, "Web", { area: { type: "burst", value: 10 }, duration: "1 minute" }));
    assert.deepEqual([effects(me), rows(m)], ["", "Wizard gm"]);
  });
  await check("C7: an emanation that names no ally is its caster's alone (Spirit Sense); Circle of Protection reaches allies", async () => {
    const [me, ally] = scene(someone("Oracle"), someone("Fighter", { at: 1 }));
    const area = { type: "emanation", value: 30 };
    await cast(me, spell(me, "Spirit Sense", { area, duration: "10 minutes", text: "Even if you aren't Searching, you get a check to find haunts and spirits in the area. You gain a +1 status bonus to AC and saving throws against haunts and spirits." }));
    assert.deepEqual([effects(me), effects(ally)], ["Spirit Sense", ""]);
    await cast(me, spell(me, "Circle of Protection", { area, duration: "1 minute", text: "Creatures in the area gain a +1 status bonus to AC against attacks by creatures of the chosen alignment." }));
    assert.equal(effects(ally), "Circle of Protection");
  });
  await check("C9: \"you and ...\" is on the caster too, whoever is targeted, and once when targeted as well", async () => {
    const [me, ally] = scene(someone("Druid"), someone("Fighter", { at: 1 }));
    const s = spell(me, "Primal Herd", { target: "you and up to 5 willing targets", duration: "1 minute" });
    assert.equal(rows(await cast(me, s, ally)), "Druid on, Fighter on");
    assert.equal(rows(await cast(me, s, me, ally)), "Druid renewed, Fighter renewed");
  });
  await check("C14: Frenzied Revelry at 4th rank keeps its emanation (PF2e's areaType)", async () => {
    const [me, ally] = scene(someone("Cleric"), someone("Fighter", { at: 2 }));
    const s = spell(me, "Frenzied Revelry", {
      target: "you and allies in the area",
      area: { areaType: "emanation", type: "burst", value: 10 },
      duration: "1 minute",
      text: "You and your allies gain a +1 status bonus to saving throws against mental effects while in the area.",
    });
    assert.equal(rows(await cast(me, s)), "Cleric on, Fighter on");
    const dirge = { system: { area: { areaType: "emanation", type: "burst", value: 30 }, description: { value: "<p>Enemies within the area are Frightened 1.</p>" } } };
    assert.deepEqual(LOW.areaFoesOf(dirge), [{ slug: "frightened", value: 1 }]);
  });
  await check("0.14.12: an emanation's allies past a wall: a short slab cuts off only who is straight behind it, on the GM's line alone", async () => {
    const [me, aside, behind] = scene(someone("Bard"), someone("Fighter", { at: 1 }), someone("Monk", { at: 2 }));
    const was = canvas.scene;
    canvas.scene = me.token.parent;
    /* a slab on the right side of the Fighter's square; the Fighter is in the way of nothing */
    CONFIG.Canvas = { polygonBackends: { move: { testCollision: (a, b) => Math.min(a.x, b.x) < 200 && Math.max(a.x, b.x) > 200 } } };
    try {
      const m = await cast(me, spell(me, "Rallying Song", { target: "you and allies in the area", area: { type: "emanation", value: 60 }, duration: "1 round", text: "You and all allies in the area gain a +1 status bonus to attack rolls." }));
      assert.equal(rows(m), "Bard on, Fighter on, Monk wall");
      assert.equal(effects(behind), "");
      assert.match(gmLine(m), /Monk is close enough but wholly behind a wall, so not affected\./);
      assert.doesNotMatch(playerLine(m), /Monk/);
    } finally {
      delete CONFIG.Canvas;
      canvas.scene = was;
    }
    assert.ok(aside);
  });
  await check("C15: Foresight goes on its caster; Lay on Hands still doesn't", async () => {
    const [me] = scene(someone("Oracle"));
    const text =
      "If you choose a creature other than yourself as the target, you create a psychic link through which you can inform the target of danger. While foresight is in effect, the target gains a +2 status bonus to initiative rolls.";
    assert.equal(rows(await cast(me, spell(me, "Foresight", { target: "1 creature", duration: "1 hour", text }), me)), "Oracle on");
    assert.equal(L.onlyForOthers("<p>The target regains 6 Hit Points. If the target is someone other than yourself, it also gains a +2 status bonus to AC for 1 round.</p>"), true);
  });
  await check("C16: a spell for undead goes on undead, not on the living; Lay on Hands is the other way round", async () => {
    const [me, dead, living] = scene(someone("Cleric"), someone("Skeleton", { at: 1, traits: ["undead"] }), someone("Fighter", { at: 2 }));
    const s = spell(me, "Malignant Sustenance", { target: "1 willing undead creature", duration: "1 minute" });
    const m = await cast(me, s, dead, living);
    assert.equal(rows(m), "Skeleton on, Fighter living");
    assert.match(gmLine(m), /Fighter isn't undead.*left to the GM/);
    assert.equal(playerLine(m), "Malignant Sustenance is on Skeleton.");
    const organs = spell(me, "Organsight", { target: "1 living or undead creature that has organs", duration: "1 minute" });
    for (const [who, want] of [
      [dead, "Skeleton on"],
      [living, "Fighter on"],
    ])
      assert.equal(rows(await cast(me, organs, who)), want);
    const hands = spell(me, "Lay on Hands", { target: "1 willing living creature or 1 undead creature" });
    assert.equal(rows(await cast(me, hands, dead, living)), "Skeleton undead, Fighter on");
  });
  await check("C17: one of several versions, or an effect that comes later, is the GM's, said in a line", async () => {
    const [me] = scene(someone("Wizard"));
    const gravity = await cast(me, spell(me, "Variable Gravity", { duration: "5 minutes", effect: "Variable Gravity (High Gravity)" }));
    assert.equal(effects(me), "");
    assert.match(gmLine(gravity), /more than one version/);
    assert.equal(playerLine(gravity), "");
    const renewal = await cast(me, spell(me, "Euphoric Renewal", { duration: "10 minutes" }));
    assert.equal(effects(me), "");
    assert.match(gmLine(renewal), /comes later/);
    /* Inside Ropes: "Heightened (3rd) You gain a +1 item bonus" */
    const ropes = { duration: "10 minutes", effect: "Inside Ropes (3rd Rank)" };
    assert.equal(rows(await cast(me, spell(me, "Inside Ropes", { ...ropes, rank: 2 }))), null);
    assert.equal(rows(await cast(me, spell(me, "Inside Ropes", { ...ropes, rank: 3 }))), "Wizard on");
  });
  await check("D11: a target line of \"self\" is the caster, whoever is targeted (Consecrate Flesh)", async () => {
    const [me, foe] = scene(someone("Cleric"), someone("Goblin", { side: "foes", at: 1 }));
    assert.equal(rows(await cast(me, spell(me, "Consecrate Flesh", { target: "self", duration: "1 minute" }), foe)), "Cleric on");
  });
  await check("C11: Undo takes the buff off a creature whose token is gone, and says when nobody can be found", async () => {
    const [me, ally] = scene(someone("Bard"), someone("Fighter", { at: 1 }));
    const heroism = () => cast(me, spell(me, "Heroism", { target: "1 creature", duration: "10 minutes" }), ally);
    const real = globalThis.fromUuid,
      without = async (gone, fn) => {
        globalThis.fromUuid = async u => (gone.includes(u) ? null : real(u));
        try {
          return await fn();
        } finally {
          globalThis.fromUuid = real;
        }
      };
    const one = await heroism();
    assert.equal(await without([ally.token.uuid], () => B.undo(one)), true);
    assert.equal(effects(ally), "");
    const two = await heroism();
    assert.equal(await without([ally.token.uuid, ally.uuid], () => B.undo(two)), false);
    assert.equal(two.flags[ID].buff.undone, false);
    assert.equal(await B.undo(two), true); /* found again: the Undo still works, once */
    assert.equal(effects(ally), "");
    assert.equal(await B.undo(two), false);
  });

  /* ---------- a spell's end ---------- */
  SE.spellEndHooks();
  LOW.loweringHooks();
  CT.counterHooks();
  const dismiss = async who => {
    const m = await ChatMessage.implementation.create({ actor: who, item: { type: "action", slug: "dismiss" }, speaker: { token: who.token.id }, flags: {} });
    await idle();
    return m;
  };
  const asked = m => m.flags[ID]?.spellPick?.choices.map(c => c.name) ?? null;
  const YOU = "You can @UUID[Compendium.pf2e.actionspf2e.Item.AjLSHZSWQ90exdLo]{Dismiss} the spell.";
  await check("C2: Dismiss ends an unsustained buff, with its Undo; Light too, whose duration is no time to count", async () => {
    const [me, ally] = scene(someone("Wizard"), someone("Fighter", { at: 1 }));
    await cast(me, spell(me, "Pest Form", { duration: "10 minutes", text: YOU }));
    assert.equal(asked(await dismiss(me)), null);
    assert.equal(effects(me), "");
    await SE.undoSpellEnd(w.cards("spellEnd").at(-1));
    assert.equal(effects(me), "Pest Form");
    await dismiss(me);
    await cast(me, spell(me, "Light", { target: "1 creature", duration: "until your next daily preparations", text: "You can Dismiss the spell." }), ally);
    await dismiss(me);
    assert.equal(effects(ally), "");
    await SE.undoSpellEnd(w.cards("spellEnd").at(-1));
    assert.equal(effects(ally), "Light");
  });
  await check("review: a spell cast again and then Dismissed ends without asking", async () => {
    const [me] = scene(someone("Wizard"));
    const s = spell(me, "Pest Form", { duration: "10 minutes", text: YOU });
    await cast(me, s);
    await cast(me, s);
    assert.equal(effects(me), "Pest Form");
    assert.equal(asked(await dismiss(me)), null);
    assert.equal(effects(me), "");
  });
  await check("review: a spell for all living creatures for miles isn't its caster's alone (Halt Death)", async () => {
    const [me, ally] = scene(someone("Wizard"), someone("Fighter", { at: 1 }));
    const m = await cast(me, spell(me, "Halt Death", { target: "all living creatures", area: { type: "emanation", value: 5280 }, duration: "1 day" }));
    assert.deepEqual([effects(me), effects(ally), rows(m)], ["", "", "Wizard all"]);
    assert.match(gmLine(m), /drag it/);
  });
  await check("C2: a Dismiss never ends a spell that may not be the one meant: it asks", async () => {
    const [me, ally] = scene(someone("Wizard"), someone("Fighter", { at: 1 }));
    await cast(me, spell(me, "Pest Form", { duration: "10 minutes", text: YOU }));
    await cast(me, spell(me, "Ghostly Shift", { target: "1 creature", duration: "1 minute", sustained: true }), ally);
    const m = await dismiss(me);
    assert.deepEqual(asked(m), ["Pest Form", "Ghostly Shift"]);
    assert.deepEqual([effects(me), effects(ally)], ["Pest Form", "Ghostly Shift"]);
    /* a buff whose text never lets it be Dismissed is only asked about */
    const [bard, friend] = scene(someone("Bard"), someone("Rogue", { at: 1 }));
    await cast(bard, spell(bard, "Heroism", { target: "1 creature", duration: "10 minutes", text: "The target gains a +1 status bonus." }), friend);
    assert.deepEqual(asked(await dismiss(bard)), ["Heroism"]);
    assert.equal(effects(friend), "Heroism");
    /* and a sustained spell the module put nothing on from may be the one meant */
    const [druid] = scene(someone("Druid"));
    await cast(druid, spell(druid, "Pest Form", { duration: "10 minutes", text: YOU }));
    await cast(druid, spell(druid, "Floating Flame", { duration: "1 minute", sustained: true, effect: null }));
    assert.deepEqual(asked(await dismiss(druid)), ["Pest Form"]);
  });
  await check("C2: \"The target can Dismiss the spell\" (Vapor Form): the target's Dismiss ends it, its caster's doesn't", async () => {
    const [me, ally] = scene(someone("Wizard"), someone("Fighter", { at: 1 }));
    await cast(me, spell(me, "Vapor Form", { target: "1 willing creature", duration: "5 minutes", text: "The target can Dismiss the spell." }), ally);
    await dismiss(me);
    assert.equal(effects(ally), "Vapor Form");
    await dismiss(ally);
    assert.equal(effects(ally), "");
  });
  await check("C2: who may Dismiss, from the words", () => {
    assert.deepEqual(
      ["You can Dismiss the spell.", "Each target can Dismiss the spell's effects on itself.", "The target gains a +1 status bonus."].map(t => SEL.dismissedBy(`<p>${t}</p>`)),
      ["you", "target", null]
    );
  });
  await check("C2: Guidance's immunity isn't the spell: a Dismiss leaves it on", async () => {
    const { SPELL_COOLDOWN } = await from("afterlogic.mjs");
    w.know({
      uuid: SPELL_COOLDOWN.guidance.uuid,
      toObject: () => ({ type: "effect", name: "Effect: Guidance Immunity", system: { duration: { value: 1, unit: "hours" }, rules: [] } }),
    });
    const [me, ally] = scene(someone("Cleric"), someone("Fighter", { at: 1 }));
    await cast(me, spell(me, "Guidance", { target: "1 creature", duration: "1 round" }), ally);
    const m = await dismiss(me);
    await SE.endSpell(me, m.flags[ID].spellPick.choices[0].key, "dismissed");
    assert.equal(effects(ally), "Effect: Guidance Immunity");
  });
  await check("0.14.14: Guidance's hour that has run out but stays on the sheet blocks nothing; one still running does", async () => {
    const { SPELL_COOLDOWN } = await from("afterlogic.mjs");
    w.know({
      uuid: SPELL_COOLDOWN.guidance.uuid,
      toObject: () => ({ type: "effect", name: "Effect: Guidance Immunity", system: { duration: { value: 1, unit: "hours" }, rules: [] } }),
    });
    const [me, ally] = scene(someone("Cleric"), someone("Fighter", { at: 1 })),
      guidance = () => spell(me, "Guidance", { target: "1 creature", duration: "until the start of your next turn" });
    assert.equal(rows(await cast(me, guidance(), ally)), "Fighter on");
    assert.equal(rows(await cast(me, guidance(), ally)), "Fighter cooldown");
    for (const e of ally.itemTypes.effect) Object.defineProperty(e, "isExpired", { value: true, configurable: true });
    assert.equal(rows(await cast(me, guidance(), ally)).replace("renewed", "on"), "Fighter on");
  });
  await check("0.14.14: Guidance with two allies targeted: neither gets it nor its hour, the GM picks; two foes and an ally: the ally", async () => {
    const [me, one, two, foe] = scene(someone("Cleric"), someone("Fighter", { at: 1 }), someone("Rogue", { at: 2 }), someone("Bandit", { side: "foe", at: 3 })),
      m = await cast(me, spell(me, "Guidance", { target: "1 creature", duration: "until the start of your next turn" }), one, two);
    assert.deepEqual([rows(m), effects(one), effects(two), playerLine(m)], ["Fighter pick, Rogue pick", "", "", ""]);
    await later(() => B.handleCast(m, { only: [two.token.uuid], picked: true }));
    assert.equal(rows(m), "Fighter spare, Rogue on");
    assert.match(playerLine(m), /Guidance is on Rogue/);
    /* one still under an earlier Guidance isn't who was meant */
    for (const e of [...two.itemTypes.effect]) if (e.name === "Spell Effect: Guidance") await two.deleteEmbeddedDocuments("Item", [e.id]);
    assert.equal(rows(await cast(me, spell(me, "Guidance", { target: "1 creature", duration: "until the start of your next turn" }), two, one)), "Rogue cooldown, Fighter on");
    const { cardWords, pickedCount } = await from("logic.mjs"),
      row = (name, state, more = {}) => ({ name, state, limit: 6, ...more });
    assert.equal(pickedCount([row("A", "on", { picked: true }), row("B", "cooldown", { picked: true }), row("C", "on")]), 1);
    assert.match(cardWords("Haste", [...["A", "B", "C", "D"].map(x => row(x, "on", { picked: true })), ...["E", "F", "G"].map(x => row(x, "pick"))]).join(" "), /2 more can get it: pick from E, F and G/);
    assert.equal(rows(await cast(me, spell(me, "Heroism", { target: "1 creature", duration: "10 minutes" }), foe, one)), "Bandit foe, Fighter on");
  });
  await check("0.14.14: a pick stays used when a voided check comes later; one it can't go on leaves the pick; the Undo takes the picks off first", async () => {
    const [me, one, two] = scene(someone("Cleric"), someone("Fighter", { at: 1 }), someone("Rogue", { at: 2 })),
      s = (target = "1 creature") => spell(me, "Heroism", { target, duration: "10 minutes" }),
      pick = (m, a) => later(() => B.handleCast(m, { only: [a.token.uuid], picked: true }));
    let m = await cast(me, s(), one, two);
    await m.update({ [`flags.${ID}.flat`]: { blocked: [two.token.uuid], secret: [] } });
    await pick(m, one);
    one.dead = true;
    await m.update({ [`flags.${ID}.flat`]: { blocked: [], secret: [] } });
    await later(() => B.handleCast(m, { only: [two.token.uuid] }));
    assert.equal(effects(two), "");
    one.dead = false;
    /* the caster always has it: the first Undo asks the pick again, the second ends it */
    const [cleric, a, b, c] = scene(someone("Cleric"), someone("A", { at: 1 }), someone("B", { at: 2 }), someone("C", { at: 3 })),
      herd = spell(cleric, "Heroism", { target: "you and up to 2 willing creatures", duration: "10 minutes" });
    m = await cast(cleric, herd, a, b, c);
    assert.equal(rows(m), "Cleric on, A pick, B pick, C pick");
    await pick(m, a);
    await later(() => B.undo(m));
    assert.deepEqual([rows(m), effects(a), effects(cleric) !== "", m.flags[ID].buff.undone], ["Cleric on, B pick, C pick, A pick", "", true, false]);
    await later(() => B.undo(m));
    assert.deepEqual([effects(cleric), m.flags[ID].buff.undone], ["", true]);
  });
  await check("0.14.14: a spell that takes three, with four targeted: the GM picks three, then nobody is asked about", async () => {
    const [me, ...four] = scene(someone("Cleric"), ...["A", "B", "C", "D"].map((x, i) => someone(x, { at: i + 1 }))),
      s = () => spell(me, "Infuse Vitality", { target: "1 to 3 willing creatures", duration: "1 minute" });
    assert.equal(rows(await cast(me, s(), ...four.slice(0, 3))), "A on, B on, C on");
    const m = await cast(me, s(), ...four);
    assert.equal(rows(m), "A pick, B pick, C pick, D pick");
    for (const x of [four[3], four[0], four[1]]) await later(() => B.handleCast(m, { only: [x.token.uuid], picked: true }));
    assert.equal(rows(m).replaceAll("renewed", "on"), "C spare, D on, A on, B on");
  });
  await check("C3: two casts of one sustained buff end one by one, and the card tells them apart", async () => {
    const [me, one, two] = scene(someone("Psychic"), someone("Fighter", { at: 1 }), someone("Rogue", { at: 2 }));
    const f = w.fight(me, one, two),
      round = () => [f.next(), f.next(), f.next()];
    const s = spell(me, "Ghostly Shift", { target: "1 creature", duration: "1 minute", sustained: true });
    await cast(me, s, one);
    round();
    await SE.markKept(me, me.flags[ID].running[0].key);
    await cast(me, s, two);
    round();
    w.call("pf2e.startTurn", f.turns[0]);
    await idle();
    const card = w.cards("sustainCard").at(-1);
    assert.deepEqual(card.flags[ID].sustainCard.rows.map(r => r.name), ["Ghostly Shift (Fighter)", "Ghostly Shift (Rogue)"]);
    await SE.markKept(me, me.flags[ID].running[0].key);
    w.call("pf2e.endTurn", f.turns[0]);
    await idle();
    assert.deepEqual([effects(one), effects(two)], ["Ghostly Shift", ""]);
    w.peace();
  });
  await check("C3: a sustained spell's own effect ends with it though PF2e doesn't mark the effect sustained (Word of Truth)", async () => {
    const [me] = scene(someone("Cleric"));
    const f = w.fight(me);
    await cast(me, spell(me, "Word of Truth", { duration: "1 minute", sustained: "unmarked" }));
    f.next();
    w.call("pf2e.endTurn", f.turns[0]);
    await idle();
    assert.equal(effects(me), "");
    w.peace();
  });
  await check("C18: an effect that won't come off at a spell's end is named to the GM", async () => {
    const [me, ally] = scene(someone("Wizard"), someone("Fighter", { at: 1 }));
    const before = w.cards("spellEnd").length;
    await cast(me, spell(me, "Ghostly Shift", { target: "1 creature", duration: "1 minute", sustained: true }), ally);
    const warn = console.warn;
    console.warn = () => {};
    ally.deleteEmbeddedDocuments = async () => {
      throw new Error("no");
    };
    try {
      await SE.endSpell(me, me.flags[ID].running[0].key, "dismissed");
    } finally {
      delete ally.deleteEmbeddedDocuments;
      console.warn = warn;
    }
    assert.equal(w.cards("spellEnd").length, before + 1);
    const rec = w.cards("spellEnd").at(-1).flags[ID].spellEnd;
    assert.match(SEL.endWords(rec, { gm: true }).join(" "), /Couldn't be taken off: Ghostly Shift on Fighter\. Left to the GM/);
    assert.doesNotMatch(SEL.endWords(rec).join(" "), /Couldn't|Fighter/);
  });

  /* ---------- counteract ---------- */
  const link = (slug, label) => `@UUID[Compendium.pf2e.conditionitems.Item.${slug}]{${label}}`;
  const reads = (text, kind = "feat") => CL.readCounteract(text, { kind, rank: 10 });
  await check("C8: a condition a counteract brings, or names its creature by, is no condition it counteracts", () => {
    const grabbed = `${link("grabbed", "Grabbed")} or ${link("restrained", "Restrained")}`;
    const none = {
      "Form Lock": `<p><strong>Requirements</strong> You have a creature ${grabbed}.</p><hr /><p>Attempt an Athletics check to counteract a polymorph effect currently affecting the creature you have grabbed or restrained.</p>`,
      "Consume Magic": `<p>Attempt a counteract check against the triggering effect; your counteract rank equals half your level (rounded up). If you counteract the triggering effect, you end the effect for all other creatures in the area, but you become ${link("sickened", "Sickened 1")} as your body struggles.</p>`,
      "Challenge Insight": `<p>Attempt a counteract check against the triggering spell. Your counteract rank is half your level rounded up.</p><p>If you successfully counteract the spell, the caster becomes ${link("stupefied", "Stupefied 1")} until the end of their next turn.</p>`,
      "Skeptic's Defense": `<p>You scoff and verbally refute the triggering effect, attempting a counteract check using your Intimidation modifier with a counteract rank of half your level rounded up. If the source of the effect you successfully counteracted has an Intelligence modifier of –3 or higher, that creature becomes ${link("stupefied", "Stupefied")} for 1 round.</p>`,
      "Mortal Reflection": "<p><strong>Effect</strong> If the grabbed or restrained creature has an ongoing emotion or mental effect with a counteract rank of 4 or lower, the imperfect automaton can gain a copy of that effect that lasts for 1 minute.</p>",
      "Amber Strikes": "<p>As long as the target is sickened, the blood will attempt to counteract any effect that could restore Hit Points to the target (counteract rank 10, counteract modifier +38).</p>",
      "Ravage Heretic": `<p><strong>Effect</strong> The deathless zealot attempts to counteract the triggering spell using their spell attack modifier and a counteract rank of 5. If the spell is counteracted, the caster is ${link("stunned", "Stunned 3")} from the pain of the backlash.</p>`,
      "Set Free": `<p><strong>Trigger</strong> You attempt a check to remove or counteract an effect with the ${link("confused", "Confused")} or ${link("paralyzed", "Paralyzed")} conditions</p><hr /><p><strong>Effect</strong> You roll twice and use the better result.</p>`,
    };
    assert.deepEqual(Object.keys(none).filter(k => reads(none[k])), []);
    const bond = reads("<p>Attempt to counteract the effect that confused or controlled your construct companion, using your @Check[crafting|options:counteract] modifier for the counteract check and half your level rounded up for the counteract rank.</p>");
    assert.deepEqual([bond.slugs, bond.who], [["confused", "controlled"], "target"]);
  });
  await check("C12: \"all curses, diseases, and poisons\" (Panacea Fruit)", () => {
    const got = reads("<p>When you consume the fruit, it attempts to counteract all curses, diseases, and poisons affecting you. The fruit has a counteract rank of 9 and a [[/r 1d20+30 #Counteract]]{+30} modifier.</p>", "consumable");
    assert.deepEqual([got.afflictions, got.choose], [["curse", "disease", "poison"], "each"]);
  });
  await check("C6: Dispel Magic sees a buff cast from a scroll or wand, with the DC and rank it was cast at", async () => {
    const [foe, ally] = scene(someone("Goblin", { type: "npc" }), someone("Orc", { type: "npc", at: 1 }));
    const s = spell(foe, "Heroism", { target: "1 creature", duration: "10 minutes" });
    s.spellcasting = { statistic: { dc: { value: 20 } } };
    await cast(foe, s, ally);
    const read = CL.readCounteract("", { slug: "dispel-magic" });
    const options = () => CT.optionsOn(ally, read).map(o => [o.label, o.dc, o.rank, o.known]);
    assert.deepEqual(options(), [["Spell Effect: Heroism", 20, 3, true]]);
    ally.itemTypes.effect[0].system.context.origin.item = `${foe.uuid}.Item.gone`;
    assert.deepEqual(options(), [["Spell Effect: Heroism", 20, 3, true]]);
    /* one PF2e's own card put on keeps no DC: still offered, for the GM to compare */
    delete ally.itemTypes.effect[0].flags[ID];
    ally.itemTypes.effect[0]._stats = { compendiumSource: `${EFFECTS}xHeroism` };
    assert.deepEqual(options(), [["Spell Effect: Heroism", null, 3, false]]);
  });
  await check("C18: a refused removal leaves no counteract card waiting for its roll: it says so", async () => {
    const [me, foe] = scene(someone("Cleric"), someone("Goblin", { at: 1 }));
    const rules = [{ key: "GrantItem", uuid: "Compendium.pf2e.conditionitems.Item.frightened", onDeleteActions: { grantee: "restrict" } }];
    await foe.createEmbeddedDocuments("Item", [{ type: "effect", name: "Dread", flags: { [ID]: { dc: 22 } }, system: { level: { value: 5 }, duration: { unit: "unlimited" }, context: { origin: { actor: me.uuid } }, rules } }]);
    const read = { slugs: ["frightened"], traits: [], afflictions: [], mode: "end", choose: "each", who: "target" };
    const [o] = CT.optionsOn(foe, read);
    const m = await ChatMessage.implementation.create({ actor: me, flags: {} });
    const rec = { source: "Clear Mind", caster: me.uuid, read, actor: foe.uuid, targetName: "Goblin", mine: 7, options: [{ key: o.key, label: o.label }], picked: [o.key], state: "roll" };
    await m.update({ [`flags.${ID}.counter`]: rec });
    const error = console.error;
    console.error = () => {};
    foe.deleteEmbeddedDocuments = async () => {
      throw new Error("no");
    };
    try {
      await CT.resolveCounter(m, { total: 35, die: 15 });
    } finally {
      delete foe.deleteEmbeddedDocuments;
      console.error = error;
    }
    const now = m.flags[ID].counter;
    assert.deepEqual([now.state, now.rows[0].state, conds(foe)], ["done", "stuck", "frightened 1"]);
    assert.match(CL.counterWords(now, { gm: true }).join(" "), /couldn't be changed .*left to the GM/);
  });
  await check("C5: a Void gives back a counteract its flat check stopped, and an area's fear, each once", async () => {
    const voided = async (source, row) => {
      const card = await ChatMessage.implementation.create({ flags: { [ID]: { handled: true, flatCard: { source: source.id, kind: "cast", rows: [row] } } } });
      await F.voidFlat(card, 0);
      await idle();
    };
    const [me, ally] = scene(someone("Cleric"), someone("Fighter", { at: 1 }));
    await ally.increaseCondition("blinded");
    const body = spell(me, "Sound Body", { effect: null, target: "1 willing creature", text: `Attempt to counteract an effect of your choice imposing one of these conditions on the target: ${link("blinded", "Blinded")} or ${link("dazzled", "Dazzled")}.` });
    const m = await castCard(me, body, [ally], { flat: { blocked: [ally.token.uuid], secret: [], lost: false } });
    await idle();
    assert.equal(m.flags[ID].counter ?? null, null);
    await voided(m, { kind: "target", ok: false, token: ally.token.uuid, why: "concealed" });
    assert.equal(m.flags[ID].counter?.targetName, "Fighter");
    const [bard, foe] = scene(someone("Bard"), someone("Goblin", { side: "foes", at: 1 }));
    const dirge = spell(bard, "Dirge of Doom", { effect: null, area: { type: "emanation", value: 30 }, duration: "1 round", text: `Enemies within the area are ${link("frightened", "Frightened 1")}.` });
    const lost = await castCard(bard, dirge, [], { flat: { blocked: [], secret: [], lost: true } });
    await idle();
    assert.equal(conds(foe), "");
    await voided(lost, { kind: "action", ok: false, why: "stupefied" });
    assert.equal(conds(foe), "frightened 1");
    await later(() => LOW.handleAreaFoes(lost));
    assert.equal(conds(foe), "frightened 1");
  });

  /* ---------- lowering ---------- */
  const use = async (who, name, text, ...targets) => {
    const it = w.know({ uuid: `${who.uuid}.Item.use${++uid}`, type: "feat", name, slug: name.toLowerCase(), actor: who, system: { actionType: { value: "action" }, traits: { value: [] }, description: { value: text } } });
    const m = await ChatMessage.implementation.create({ actor: who, item: it, token: who.token, speaker: {}, flags: { pf2e: { origin: { type: "feat", uuid: it.uuid } }, [ID]: { targets: targets.map(t => t.token.uuid) } } });
    await idle();
    return m;
  };
  await check("C10: Shake it Off lowers frightened; what hangs on its save is said to the GM", async () => {
    const [me] = scene(someone("Barbarian"));
    await me.increaseCondition("frightened", { value: 2 });
    await me.increaseCondition("sickened", { value: 2 });
    const m = await use(
      me,
      "Shake it Off",
      `<p>You concentrate on your rage. Reduce your ${link("frightened", "Frightened")} condition value by 1, and attempt a @Check[fortitude] save to recover from the ${link("sickened", "Sickened")} condition as if you had spent an action retching; you reduce your sickened condition value by 1 on a failure (but not on a critical failure), by 2 on a success, or by 3 on a critical success.</p>`
    );
    assert.equal(conds(me), "frightened 1, sickened 2");
    assert.match(m.flags[ID].lowering.gm.join(" "), /attempt a .*save/);
    await LOW.undoLowering(m);
    assert.equal(conds(me), "frightened 2, sickened 2");
  });
  await check("C13: Tender Ministrations lowers frightened and leaves confused to its counteract", async () => {
    const [me, ally] = scene(someone("Druid"), someone("Wolf", { at: 1 }));
    await ally.increaseCondition("frightened", { value: 2 });
    await ally.increaseCondition("confused");
    const m = await use(
      me,
      "Tender Ministrations",
      `<p>If your next action is to Cast a non-cantrip Spell that targets a single creature, you can reduce the target's frightened condition by 1. If the target is an animal, you can also attempt to counteract an effect imposing the ${link("confused", "Confused")} or ${link("fleeing", "Fleeing")} condition.</p>`,
      ally
    );
    assert.equal(conds(ally), "confused, frightened 1");
    assert.ok(m.flags[ID].counter);
  });
  await check("C19: Steal Death offers doomed and hands dying to the GM", async () => {
    const [me, ally] = scene(someone("Rider"), someone("Fighter", { at: 1 }));
    await ally.increaseCondition("doomed", { value: 2 });
    const m = await use(me, "Steal Death", "<p>The triggering creature reduces their doomed or dying condition by 1.</p>", ally);
    assert.equal(conds(ally), "doomed 2"); /* it may be the dying that is lowered */
    assert.match(m.flags[ID].lowering.gm.join(" "), /doomed or dying/);
    await later(() => LOW.pickLowering(m, 0, 0));
    assert.equal(conds(ally), "doomed 1");
  });
  await check("C20: only a value reduced as it comes is shrugged off", () => {
    const gains = t => LL.readOnGain(`<p>${t}</p>`).map(r => `${r.slug} ${r.by}`);
    assert.deepEqual(gains("If they aren't at that location at sunset, they become Drained 1, increasing the value by 1 for each missed sunset and reducing by 1 only when they see the sunset."), []);
    assert.deepEqual(gains("If you use a darkness effect while wielding it, you become enfeebled 4; this condition's value reduces by 1 at the start of each day."), []);
    assert.deepEqual(gains("If the target is holding any weapons, they become Clumsy 3, and the objects' Hardness is reduced by 5."), []);
    assert.deepEqual(gains("Whenever you gain the Sickened condition, you reduce the value of that condition by 1; if this reduces the value to 0, you avoid becoming sickened entirely."), ["sickened 1"]);
    assert.deepEqual(gains("Whenever you would become Frightened during the duration, reduce the amount by 1."), ["frightened 1"]);
    assert.deepEqual(gains("Whenever you become Frightened, reduce the condition value by 1 (to a minimum of 0)."), ["frightened 1"]);
  });

  await check("no error reached the GM", () => assert.deepEqual(w.errors, []));
  if (failed.length) throw new Error(`${failed.length} of ${n + failed.length} checks failed:\n- ${failed.join("\n- ")}`);
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const other = process.argv[2] ? pathToFileURL(`${process.argv[2].replace(/\/$/, "")}/`).href : undefined;
  sweepC(other).then(
    n => {
      console.log(`sweep C: ${n} checks passed`);
      process.exit(0);
    },
    e => {
      console.error(e.message);
      process.exit(1);
    }
  );
}
