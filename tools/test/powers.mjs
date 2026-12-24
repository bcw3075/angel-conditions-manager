/* Monsters' powers read and answered by degree (0.14.7: pw-1 to pw-9), on PF2e 8.7.2's own texts (fixtures/powers.json), in the stand-in
   world: each expected answer is worked out from the rules and the text, not from the code. `node tools/test/powers.mjs <repo>` runs them
   against another copy of the module (to see a check fail without its fix). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { world } from "./world.mjs";

const ID = "angel-conditions-manager";
/* made up in PF2e's own form: each result a share of the damage and something more */
const DEGREES_11 = `<p>@Damage[6d6[fire]] damage, @Check[fortitude|dc:20].</p><p><strong>Critical Success</strong> The creature takes no damage.</p>
<p><strong>Success</strong> The creature takes half damage and a \u20135-foot penalty to its Speeds.</p><p><strong>Failure</strong> The creature takes full damage and is pushed 10 feet and can't Fly.</p>
<p><strong>Critical Failure</strong> As failure, but the creature takes double damage.</p>`;
const TEXTS = JSON.parse(readFileSync(new URL("./fixtures/powers.json", import.meta.url)));

export async function powerTests(root = new URL("../../", import.meta.url).href) {
  const from = f => import(new URL(`scripts/${f}`, root).href);
  const w = world();
  const { later } = await from("shared.mjs");
  const [SS, SL, SD, DC] = [await from("spellsaves.mjs"), await from("spellsavelogic.mjs"), await from("spelldamage.mjs"), await from("dcs.mjs")];
  DC.dcHooks();
  SD.spellDamageHooks();
  SS.tiedHooks?.();
  /* PF2e's enricher and the page, as far as this reads them; every roll comes to 10 a damage formula */
  foundry.applications = { ...foundry.applications, ux: { TextEditor: { implementation: { enrichHTML: async t => t } } } };
  const formulas = s => [...s.matchAll(/@Damage\[((?:[^[\]]|\[[^\]]*\])*)\]/g)].map(m => m[1].split("|")[0]);
  globalThis.document = {
    createElement: () => ({
      querySelectorAll() {
        return formulas(this.innerHTML).map(formula => ({ dataset: { formula } }));
      },
    }),
  };
  const Roll = CONFIG.Dice.rolls[0];
  Roll.prototype.evaluate = async function () {
    Object.defineProperty(this, "total", { value: 10, configurable: true, writable: true });
    return this;
  };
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
  const goblin = (o = {}) => w.actor({ type: "npc", name: "Goblin", hp: 200, max: 200, ...o });
  const caster = goblin({ name: "Ogre" });
  let made = 0;
  const power = name =>
    w.know({
      uuid: `Item.power${++made}`,
      type: "action",
      name,
      actor: caster,
      system: { traits: { value: TEXTS[name].traits }, description: { value: TEXTS[name].html } },
    });
  const STAT = name => /@Check\[(\w+)/.exec(TEXTS[name].html)[1];
  /* the Runner's own card (stamped, its job handed over or not), or a card the GM posted */
  const card = async (it, handOver = "powerSaves") =>
    ChatMessage.implementation.create({
      actor: caster,
      item: it,
      author: game.user,
      flags: { pf2e: { origin: { type: "action", uuid: it.uuid } }, ...(handOver === null ? {} : { [ID]: { handled: true, ...(handOver ? { handOver } : {}) } }) },
    });
  /* one creature's Toolbelt row on it */
  const row = async (m, it, who, degree, { basic = /\|basic/.test(it.system.description.value), stat = STAT(it.name), key = null } = {}) => {
    await later(() =>
      SS.onSpellSave(who.token, { dc: 20, stat, degree, origin: it.uuid, card: m.id, key: key ?? `${m.id}:${who.token.id}`, value: 12, basic }, m, who.token.id)
    );
    await idle();
    return m.flags[ID]?.spellSaves?.[who.token.id] ?? null;
  };
  const conds = a =>
    a.itemTypes.condition
      .map(c => {
        const d = a.items.get(c.flags.pf2e?.grantedBy?.id)?.system.duration;
        return `${c.slug}${c.value == null ? "" : ` ${c.value}`}${!d ? "" : d.unit === "unlimited" ? " (unlimited)" : ` (${d.value} ${d.unit})`}`;
      })
      .sort()
      .join(", ");
  const hurt = a => 200 - a.system.attributes.hp.value;
  const all = async name => {
    const out = {};
    for (const d of [3, 2, 1, 0]) {
      const a = goblin(),
        it = power(name),
        m = await card(it),
        e = await row(m, it, a, d);
      out[d] = { conds: conds(a), hurt: hurt(a), left: (e?.rows ?? []).filter(r => ["gm", "rest"].includes(r.state)).map(r => r.text), rows: e?.rows, a, m, it };
    }
    return out;
  };

  /* ---------- the reader: one check a shape ---------- */
  await check("pw-1 Terrifying Croak: frightened 1 on both failures, nothing on a success, the minute's immunity on a critical success only", async () => {
    const r = await all("Terrifying Croak");
    assert.deepEqual([r[3].conds, r[2].conds, r[1].conds, r[0].conds], ["", "", "frightened 1", "frightened 1"]);
    assert.deepEqual([3, 2, 1, 0].map(d => r[d].left), [[], [], [], []]);
    const immune = d => r[d].a.itemTypes.effect.map(e => [e.system.duration.value, e.system.duration.unit]);
    assert.deepEqual([immune(3), immune(2), immune(1)], [[[1, "minutes"]], [], []]);
  });
  await check("pw-2 Shock Mind: the aside about the incapacitation trait doesn't hide 'or become Confused for 1 round'", async () => {
    const r = await all("Shock Mind");
    assert.deepEqual([r[2].conds, r[1].conds, r[0].conds], ["", "confused (1 rounds)", "confused (1 rounds)"]);
  });
  await check("pw-3 a stench: sickened 1, a critical failure slowed 1 too, which ends when sickened does and not before", async () => {
    const r = await all("Stench");
    assert.deepEqual([r[2].conds, r[1].conds, r[0].conds], ["", "sickened 1", "sickened 1, slowed 1 (unlimited)"]);
    assert.deepEqual(r[0].left, []);
    const a = r[0].a;
    await a.decreaseCondition("sickened");
    await idle();
    assert.equal(conds(a), "");
  });
  await check("pw-3 the Undo of that takes both off; slowed from elsewhere stays when sickened ends", async () => {
    const r = await all("Stench");
    await SS.undoSpellSaves(r[0].m, r[0].a.token.id);
    await idle();
    assert.equal(conds(r[0].a), "");
    const b = goblin();
    await b.increaseCondition("slowed", { value: 2 });
    const it = power("Stench");
    await row(await card(it), it, b, 0);
    assert.equal(conds(b), "sickened 1, slowed 1 (unlimited), slowed 2");
    await b.decreaseCondition("sickened");
    await idle();
    assert.equal(conds(b), "slowed 2");
  });
  await check("pw-3 a creature immune to sickened isn't slowed for as long as it is sickened", async () => {
    const a = goblin();
    a.attributes.immunities = [{ type: "sickened" }];
    const it = power("Stench");
    await row(await card(it), it, a, 0);
    assert.equal(conds(a), "");
  });
  await check("pw-4 Flame Breath: a failed basic save adds its 1d4 persistent fire once, never the breath's own dice, never doubled", async () => {
    const r = await all("Flame Breath");
    assert.deepEqual([3, 2, 1, 0].map(d => r[d].hurt), [0, 0, 10, 10]);
    assert.deepEqual([r[1].rows[0].formula, r[0].rows[0].formula], ["1d4[persistent,fire]", "1d4[persistent,fire]"]);
    assert.deepEqual([r[1].left, r[0].left], [[], []]);
    await SS.undoSpellSaves(r[1].m, r[1].a.token.id);
    await idle();
    assert.equal(hurt(r[1].a), 0);
  });
  await check("pw-4 what a basic save's failure adds in words is said: pushed 10 feet, a slower Speed beside the acid that is dealt", async () => {
    const s = await all("Sirocco Breath");
    assert.deepEqual([s[2].left, s[1].left, s[1].hurt], [[], ["is also pushed back 10 feet"], 0]);
    const c = await all("Caustic Mucus");
    assert.equal(c[1].hurt, 10);
    assert.deepEqual(c[1].left, ["take a \u20135-foot status penalty to their Speed"]);
    const b = await all("Swarming Bites");
    assert.deepEqual(b[0].left, ["is exposed to putrid plague"]);
  });
  await check("pw-4 damage that comes again each turn isn't dealt once: the whole result is left to the GM", async () => {
    const r = await all("Chill Breath");
    assert.deepEqual([r[1].conds, r[1].hurt, r[1].left.length], ["", 0, 1]);
    assert.match(r[1].left[0], /Immobilized and takes 2d6 cold damage at the end of each of its turns/);
  });
  await check("pw-4 a basic save with nothing more to say puts nothing on and says nothing (Worry)", async () => {
    const r = await all("Worry");
    for (const d of [0, 1, 2, 3]) assert.deepEqual([r[d].conds, r[d].hurt, r[d].left], ["", 0, []]);
  });
  await check("pw-5 Invoke Haunter of the Dark: stupefied by degree; the half, full and double damage is the caller's", async () => {
    const r = await all("Invoke Haunter of the Dark");
    assert.deepEqual([r[2].conds, r[1].conds, r[0].conds], ["", "stupefied 1 (1 rounds)", "stupefied 1 (1 minutes)"]);
    assert.deepEqual([r[2].hurt, r[1].hurt, r[0].hurt], [0, 0, 0]);
    const p = SS.saveReads(power("Invoke Haunter of the Dark")).degrees;
    assert.deepEqual([p[3].base, p[2].base, p[1].base, p[0].base], [0, 0.5, 1, 2]);
    /* "As failure, except ...": the failure's share */
    const f = SS.saveReads(power("Fireworks Barrage")).degrees;
    assert.deepEqual([f[2].base, f[1].base, f[0].base], [0.5, 1, 1]);
  });

  /* ---------- the walk and the preview ---------- */
  const EXPECT = {
    /* conditions, damage, the base damage's share, and is anything left to the GM: critical success, success, failure, critical failure */
    "Terrifying Croak": [null, null, "frightened 1|none||", "frightened 1|none||"],
    "Tripping Tide": [null, null, "prone|none||", "prone|none||"],
    "Stench": [null, null, "sickened 1|none||", "sickened 1,slowed 1|none||"],
    "Goblin Breath": [null, null, "sickened 1|none||", "sickened 1,slowed 1|none||"],
    "Shock Mind": [null, null, "confused|none||", "confused|none||"],
    "Flame Breath": [null, null, "|own||", "|own||"],
    "Caustic Mucus": [null, null, "|own||left", "|own||left"],
    "Sirocco Breath": [null, null, "|none||left", "|none||left"],
    "Swarming Bites": [null, null, "|none||left", "|none||left"],
    "Chill Breath": [null, null, "|gm||left", "|gm||left"],
    "Giant Rat Trap": [null, null, "immobilized,off-guard|own||", "|gm||left"],
    "Punchout Bolts": [null, null, "|none||left", "|none||left"],
    "Worry": [null, null, null, null],
    "Deafening Blow": ["|none|0|", "|none|0|", "deafened|none||", "deafened|none||"],
    "Cursed Gaze": ["|none|0|", "frightened 1|own||", "|gm||left", "frightened 2,stunned 2|own||"], /* a failure is the aghash's choice of the two */
    "Poison Gasp": ["|none|0|", "sickened 1|none||", "enfeebled 1|own||", "enfeebled 1|own||"],
    "Invoke Haunter of the Dark": ["|none|0|", "|none|0.5|", "stupefied 1|none|1|", "stupefied 1|none|2|"],
    "Fireworks Barrage": ["|gm|0|left", "|none|0.5|", "dazzled,deafened|none|1|", "dazzled,deafened,stunned 1|none|1|"],
    "Cast Out": ["|none|0|", "|none|0.5|", "|gm|1|left", "|own|1|left"], /* the failure's "ends if the creature moves" is the GM's; the critical failure says its own 6d6 */
  };
  const short = d => (d ? `${d.conds.join(",")}|${d.damage}|${d.base ?? ""}|${d.left ? "left" : ""}` : null);
  await check("pw-6 the walk: every text of the fixture, each degree", async () => {
    const got = {};
    for (const name of Object.keys(TEXTS)) {
      const p = SS.saveReads(power(name));
      got[name] = [3, 2, 1, 0].map(d => short(p.degrees[d]));
    }
    assert.deepEqual(got, EXPECT);
    assert.equal(SS.saveReads(power("Terrifying Croak")).immunity, true);
    assert.equal(SS.saveReads(power("Flame Breath")).immunity, false);
  });
  await check("pw-7 the preview is what the save then does, for every text and degree", async () => {
    const wrong = [];
    for (const name of Object.keys(TEXTS)) {
      const p = SS.saveReads(power(name)).degrees,
        r = await all(name);
      for (const d of [0, 1, 2, 3]) {
        const said = p[d] ?? { conds: [], damage: "none", left: "" },
          did = r[d].rows ?? [];
        const on = did.filter(x => x.state === "on").map(x => `${x.cond}${x.value ? ` ${x.value}` : ""}`);
        const damage = did.some(x => x.state === "damage");
        if (on.join() !== said.conds.join()) wrong.push(`${name} ${d}: said ${said.conds}, did ${on}`);
        if (damage !== (said.damage === "own")) wrong.push(`${name} ${d}: damage said ${said.damage}, did ${damage}`);
        if (!!r[d].left.length !== !!said.left) wrong.push(`${name} ${d}: left said "${said.left}", did "${r[d].left.join(" / ")}"`);
      }
    }
    assert.deepEqual(wrong, []);
  });

  /* ---------- the gate ---------- */
  await check("pw-8 a power's save: read on a card handed over and on the GM's own; never on a Runner card that keeps it, nor with the setting off", async () => {
    const it = power("Terrifying Croak"),
      go = async over => {
        const a = goblin();
        await row(await card(it, over), it, a, 1);
        return conds(a);
      };
    game.modules.set("lythara-encounter-builder", { active: true });
    caster.token.getFlag = (_m, k) => k === "run"; /* ticked for the Runner */
    assert.equal(await go("powerSaves"), "frightened 1");
    assert.equal(await go(null), "frightened 1"); /* played by hand from its sheet */
    assert.equal(await go(""), "");
    assert.equal(await go("spellSaves"), "");
    w.settings.set("otherSaves", false);
    assert.equal(await go("powerSaves"), "");
    assert.equal(SS.saveReads(it), null);
    w.settings.set("otherSaves", true);
    game.modules.delete("lythara-encounter-builder");
  });
  await check("pw-9 saveSettled: null when nothing answers in time, else the degree, what went on and what is left; a save with nothing to say answers too", async () => {
    const it = power("Caustic Mucus"),
      m = await card(it),
      a = goblin(),
      b = goblin();
    assert.equal(await SS.saveSettled(m.id, a.token.id, { wait: 30 }), null);
    const soon = SS.saveSettled(m.id, a.token.id, { wait: 2000 });
    await row(m, it, a, 1);
    const got = await soon;
    assert.deepEqual([got.degree, got.left, got.undone], [1, ["take a \u20135-foot status penalty to their Speed"], false]);
    assert.match(got.on.join(" "), /takes 10 .*damage/);
    await row(m, it, b, 2);
    assert.deepEqual(await SS.saveSettled(m.id, b.token.id, { wait: 30 }), { degree: 2, on: [], left: [], undone: false });
  });
  await check("pw-11 what is left never repeats the share of the damage, which is the caller's: none for \"takes no damage\", the rest of a mixed result", async () => {
    const L = SL,
      left = Object.values(L.readSaves(DEGREES_11, {}).degrees).map(d => d?.left);
    assert.deepEqual(left, ["The creature is pushed 10 feet and can't Fly.", "The creature is pushed 10 feet and can't Fly.", "The creature takes a \u20135-foot penalty to its Speeds.", ""]);
    assert.equal(L.beyondBase("The ghost takes half damage, and the hungry ghost regains HP equal to it."), "The hungry ghost regains HP equal to it.");
    assert.equal(L.beyondBase("The target is unaffected."), "The target is unaffected.");
  });

  await check("pw-12 a spell handed over: a result with no condition in it is said too; less the damage's share when the Runner deals it", async () => {
    const SPELL = `<p>Wind batters the target, which must attempt a @Check[fortitude|dc:20] save.</p><p><strong>Success</strong> The target takes half damage.</p><p><strong>Failure</strong> The target takes full damage and is pushed 10 feet.</p><p><strong>Critical Failure</strong> The target can't speak for 1 round.</p>`;
    const spell = w.know({ uuid: "Item.gust", type: "spell", name: "Gust", actor: caster, isOfType: (...t) => t.includes("spell"), system: { traits: { value: [] }, duration: { value: "" }, defense: { save: { statistic: "fortitude", basic: false } }, description: { value: SPELL } } });
    const left = async (degree, handBase, handOver = "spellSaves") => {
      const m = await card(spell, handOver);
      if (handBase) m.flags[ID].handBase = true;
      const e = await row(m, spell, goblin(), degree, { stat: "fortitude" });
      return (e?.rows ?? []).filter(r => ["gm", "rest"].includes(r.state)).map(r => r.text);
    };
    assert.deepEqual(await left(0, true), ["The target can't speak for 1 round."]);
    assert.equal((await left(1, true)).length, 1);
    assert.deepEqual(await left(2, true), []);
    assert.deepEqual(await left(2, false), []);
  });

  await check("pw-13 a row rolled again after the creature has saved against something else since: the first result comes off", async () => {
    const croak = power("Terrifying Croak"),
      stench = power("Stench"),
      a = goblin(),
      m = await card(croak);
    await row(m, croak, a, 1);
    await row(await card(stench), stench, a, 1);
    assert.equal(conds(a).replace(/ \([^)]*\)/g, ""), "frightened 1, sickened 1");
    await row(m, croak, a, 3);
    assert.equal(conds(a).replace(/ \([^)]*\)/g, ""), "sickened 1");
    /* after the GM's Undo of the first result nothing is taken off twice */
    const b = goblin(),
      m2 = await card(croak);
    await row(m2, croak, b, 1);
    await row(await card(stench), stench, b, 1);
    await SS.undoSpellSaves(m2, b.token.id);
    await row(m2, croak, b, 0);
    assert.equal(conds(b).replace(/ \([^)]*\)/g, ""), "frightened 1, sickened 1");
  });
  await check("pw-14 the card deleted before the result could be written on it: `saveSettled` finds the card that holds it", async () => {
    const it = power("Terrifying Croak"),
      m = await card(it),
      a = goblin(),
      b = goblin(),
      gone = m.update.bind(m);
    m.update = async (...x) => {
      if (Object.keys(x[0] ?? {}).some(k => k.includes("spellSaves"))) throw new Error("the card is gone");
      return gone(...x);
    };
    await row(m, it, a, 1);
    await row(m, it, b, 0);
    const i = game.messages.contents.indexOf(m);
    if (typeof m.delete === "function") await m.delete();
    else game.messages.contents.splice(i, 1);
    const got = await SS.saveSettled(m.id, a.token.id, { wait: 30 });
    assert.deepEqual([got?.degree, got?.on.length], [1, 1]);
    assert.equal((await SS.saveSettled(m.id, b.token.id, { wait: 30 }))?.degree, 0);
  });

  await check("pw-15 hit points and conditions together: a reroll gives back the first result's and deals the new one's; Undo gives back all, once", async () => {
    const see = a => `${hurt(a)}/${conds(a).replace(/ \([^)]*\)/g, "")}`;
    for (const [name, second, want] of [
      ["Poison Gasp", 3, "0/"],
      ["Poison Gasp", 2, "0/sickened 1"],
      ["Cursed Gaze", 2, "10/frightened 1"],
      ["Flame Breath", 2, "0/"],
    ]) {
      const it = power(name),
        m = await card(it),
        a = goblin();
      await row(m, it, a, 0);
      const first = see(a);
      assert.notEqual(first, "0/", `${name} did nothing at first`);
      await row(m, it, a, second);
      assert.equal(see(a), want, `${name}, ${first} then ${second}`);
      await SS.undoSpellSaves(m, a.token.id);
      await SS.undoSpellSaves(m, a.token.id);
      assert.equal(see(a), "0/", `${name} undone`);
    }
  });
  await check("pw-16 a creature removed, or the setting switched off, before its save is answered: nothing breaks and nothing goes on", async () => {
    const it = power("Terrifying Croak"),
      a = goblin(),
      b = goblin(),
      m = await card(it);
    w.settings.set("otherSaves", false);
    await row(m, it, a, 1);
    w.settings.set("otherSaves", true);
    assert.equal(conds(a), "");
    await SS.onSpellSave(null, { dc: 20, stat: "will", degree: 1, origin: it.uuid, card: m.id, key: "gone", value: 3 }, m, b.token.id);
    assert.equal(conds(b), "");
  });

  if (failed.length) throw new Error(`${failed.length} failed\n${failed.join("\n")}`);
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const other = process.argv[2] ? pathToFileURL(`${process.argv[2].replace(/\/$/, "")}/`).href : undefined;
  powerTests(other).then(
    n => {
      console.log(`powers: ${n} checks passed`);
      process.exit(0);
    },
    e => {
      console.error(e.message);
      process.exit(1);
    }
  );
}
