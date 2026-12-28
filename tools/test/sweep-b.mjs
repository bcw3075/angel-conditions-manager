/* The 0.14.4 sweep's own checks for afflictions, after-effects and basic actions, run in the stand-in world as features.mjs does; the item
   texts are PF2e 8.7.2's own. `node tools/test/sweep-b.mjs <repo>` runs them against another copy of the module (to see a check fail without
   its fix). */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { world } from "./world.mjs";

const ID = "angel-conditions-manager";
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

/* ---------- the texts ---------- */
const c = (slug, value) => `@UUID[Compendium.pf2e.conditionitems.Item.${slug}]${value ? `{${slug} ${value}}` : ""}`;
const p = (label, text) => `<p><strong>${label}</strong> ${text}</p>`;
const save = (stat, dc) => p("Saving Throw", `@Check[${stat}|dc:${dc}]`);
const stages = (...list) => list.map((s, i) => p(`Stage ${i + 1}`, s)).join("");
const TEXT = {
  "Abyssal Plague": [
    ["disease"],
    "spell",
    p("Failure", "The target is afflicted with Abyssal plague at stage 1.") +
      p("Critical Failure", "The target is afflicted with Abyssal plague at stage 2.") +
      "<p><strong>Abyssal Plague</strong> (disease) <strong>Level</strong> 9. The target can't recover from the drained condition from Abyssal plague until the disease is cured</p>" +
      stages(`${c("Drained", 1)} (1 day)`, "Drained increases by 2 (1 day)"),
  ],
  "Giant Viper Venom": [["poison"], "action", save("fortitude", 17) + p("Maximum Duration", "6 rounds") + stages("@Damage[1d6[poison]] damage (1 round)", `@Damage[1d6[poison]] damage and ${c("Drained", 1)}`)],
  "Lethargy Poison": [
    ["poison", "sleep", "injury"],
    "consumable",
    "<p>Further exposure to lethargy poison does not require the target to attempt additional saving throws; only failing an saving throw against an ongoing exposure can progress its stage.</p>" +
      save("fortitude", 18) +
      p("Maximum Duration", "4 hours") +
      stages(`${c("Slowed", 1)} (1 round)`, "slowed 1 (1 minute)", `${c("Unconscious")} with no Perception check to wake up (1 round)`),
  ],
  "Horn of Rust": [
    [],
    "equipment",
    "<p><strong>Effect</strong> Creatures and objects that begin their turn in this area take @Damage[6d6[slashing]|options:area-damage] damage from the shards (@Check[reflex|dc:19|basic|showDC:all|options:area-effect] save). A creature damaged by this aura is exposed to a potent form of tetanus that has a DC 19 Fortitude save.</p>" +
      p("Saving Throw", "@Check[fortitude|dc:19|showDC:all|traits:disease]") +
      p("Onset", "10 days") +
      stages(`${c("Clumsy", 1)} (1 week)`, `${c("Clumsy", 2)} and can't speak (1 day)`),
  ],
  "Serpent Dagger": [
    ["poison", "magical"],
    "weapon",
    `<p>When you critically succeed at an attack roll with the <em>serpent dagger</em>, the target becomes ${c("Sickened", 1)} unless it succeeds at a @Check[fortitude|dc:19] save. This is a poison effect.</p>` +
      save("fortitude", 21) +
      p("Maximum Duration", "4 rounds") +
      stages(`@Damage[1d8[poison]] damage and ${c("Enfeebled", 1)}`),
  ],
  Grit: [
    ["drug", "ingested", "poison"],
    "consumable",
    "<p>The save for addiction to grit is @Check[fortitude|dc:15|name:Grit Addiction|traits:virulent|showDC:owner], and the addiction has the virulent trait.</p>" +
      p("Saving Throw", "@Check[fortitude|dc:15|showDC:owner]") +
      p("Onset", "1 minute") +
      stages("+1 item bonus to Athletics checks (10 minutes)", `${c("Confused").replace(/$/, "{Confusion}")} (1 round)`),
  ],
  "Goblin Pox": [
    ["disease"],
    "spell",
    "<p><strong>Goblin Pox</strong> (disease) <strong>Level</strong> 1. Goblins and goblin dogs are immune.</p>" +
      stages(`${c("Sickened", 1)} (1 round)`, `${c("Sickened", 1)} and ${c("Slowed", 1)} (1 round)`, `${c("Sickened", 1)} and the creature can't reduce its Sickened value below 1 (1 day)`),
  ],
  "Curse of Death": [
    ["curse", "death", "void"],
    "spell",
    p("Success", "The target is afflicted with the <em>curse of death</em> at stage 1, and the stage of the curse can't increase beyond stage 1.") +
      p("Failure", "The target is afflicted with the <em>curse of death</em> at stage 1.") +
      p("Critical Failure", "The target is afflicted with the <em>curse of death</em> at stage 2") +
      stages(
        `@Damage[(max(4,(@item.rank)-1))d6[void]] damage and ${c("Fatigued")} (1 round)`,
        "@Damage[(max(8,@item.rank+3))d6[void]] damage and fatigued (1 round)",
        "@Damage[(max(12,@item.rank+7))d6[void]] damage and fatigued (1 round)",
        "death"
      ),
  ],
  "Dread Mosquito Storm": [
    ["disease", "void"],
    "spell",
    p("Success", "The target is afflicted with necrotic blood at stage 1. It automatically recovers from the disease after 1 round, except that any sickened condition it has remains.") +
      p("Failure", "The target is afflicted with necrotic blood at stage 1.") +
      p("Critical Failure", "The target is afflicted with necrotic blood at stage 2.") +
      p("Maximum Duration", "6 rounds") +
      stages(`@Damage[3d10[void]] damage, ${c("Sickened", 1)}, and the creature gains weakness 5 to bleed damage (1 round)`, `@Damage[4d10[void]] damage, ${c("Sickened", 2)}`),
  ],
  "Ghoulish Cravings": [
    ["disease"],
    "spell",
    p("Success", "The target is afflicted with ghoul fever at stage 1.") +
      p("Failure", "The target is afflicted with ghoul fever at stage 2.") +
      p("Critical Failure", "The target is afflicted with ghoul fever at stage 3.") +
      stages("carrier with no ill effects (1 day)", "@Damage[3d8[void]] damage (1 day)", "as stage 2 (1 day)"),
  ],
  "Bog Rot": [
    ["curse", "disease"],
    "action",
    "<p>This affliction can't be reduced below stage 1, nor can the damage from it be healed, until it's successfully treated with @UUID[Compendium.pf2e.spells-srd.Item.Cleanse Affliction] or a similar effect; the affliction can then be removed as normal for a disease.</p>" +
      save("fortitude", 21) +
      stages("carrier with no ill effect (1 minute)", `@Damage[3d6[void]] damage and ${c("Clumsy", 1)} (1 day)`),
  ],
  "Yellow Mold Spores": [
    ["inhaled", "poison"],
    "action",
    "<p>Any drained condition from the spores persists after the poison's duration ends.</p>" +
      save("fortitude", 26) +
      p("Maximum Duration", "6 rounds") +
      stages(`@Damage[1d8[poison]] damage and ${c("Drained", 1)} (1 round)`, `@Damage[2d8[poison]] damage and ${c("Drained", 2)} (1 round)`),
  ],
  "Shadow Essence": [
    ["injury", "poison", "void"],
    "consumable",
    "<p>The enfeebled condition from shadow essence lasts for 24 hours.</p>" + save("fortitude", 29) + p("Maximum Duration", "6 rounds") + stages("@Damage[3d6[void]] damage (1 round)", `@Damage[3d6[void]] damage and ${c("Enfeebled", 1)} (1 round)`),
  ],
  "Goliath Spider Venom": [
    ["incapacitation", "poison"],
    "action",
    save("fortitude", 30) +
      p("Maximum Duration", "6 rounds") +
      stages(`@Damage[3d6[poison]] damage and ${c("Slowed", 1)} (1 round)`, `@Damage[3d8[poison]] damage and ${c("Slowed", 2)} (1 round)`, `@Damage[3d10[poison]] damage and ${c("Paralyzed")} for [[/br 2d4 #hours]]{2d4 hours}`),
  ],
  "Sloughing Toxin": [
    ["injury", "poison"],
    "consumable",
    save("fortitude", 25) +
      stages(
        "@Damage[1d6[poison]] damage for each action with the attack or move trait the victim uses (1 round)",
        "@Damage[1d6[poison]] damage and @Damage[1d6[slashing]] damage for each action with the attack, manipulate, or move trait the victim uses (1 round)",
        "as Stage 2, but @Damage[1d6[poison]] damage and @Damage[2d6[slashing]] damage, and forced movement also causes damage (1 hour)"
      ),
  ],
  "Fraudslayer Oil": [["contact", "poison"], "consumable", save("fortitude", 34) + stages(`${c("Stupefied", 1)}, @Damage[3d6[poison]] damage and @Damage[3d6[mental]] damage for lying (1 minute)`)],
  Brightshade: [["injury", "poison"], "consumable", save("fortitude", 21) + stages("@Damage[1d6[poison]] or @Damage[1d6[vitality]]{vitality} damage (1 round)")],
  Tetanus: [
    [],
    "action",
    "<p>A creature that takes damage from a wrathful armor's glaive or gauntlet strike must succeed at a @Check[fortitude|dc:14|traits:disease] save to resist contracting tetanus</p>" +
      p("Onset", "10 days") +
      stages(`${c("Clumsy", 1)} (1 week)`),
  ],
  "Royal Basilisk Venom": [["poison"], "action", p("Saving Throw", "DC 36") + p("Maximum Duration", "6 rounds") + stages(`@Damage[2d10[poison]] and ${c("Clumsy", 2)} (1 round)`)],
  "Sensory Fever": [["disease"], "action", save("fortitude", 36) + p("Stage1", "creature loses one sense determined randomly: taste, smell, hearing, or sight (1 day)") + p("Stage 2", "creature loses an additional sense from the stage 1 list (1 day)")],
  "Blightburn Sickness": [["disease"], "action", "<p>The target can't recover from the disease's drained or sickened condition except by magic.</p>" + save("fortitude", 30) + stages(`${c("Drained", 1)} and ${c("Sickened", 1)} (1 day)`)],
  "Blister Bomb": [["disease"], "spell", "<p>A creature can't reduce its sickened value below 1 while it's taking persistent bleed damage from blister pox</p>" + stages(`${c("Sickened", 1)} (1 day)`)],
  "Graveknight's Curse": [["curse"], "action", save("will", 30) + stages(`${c("Doomed", 1)} and cannot remove the armor (1 day)`)],
  Hype: [["drug", "poison"], "consumable", save("fortitude", 20) + stages("quickened and can use the additional action to Step or Stride (1 minute)", "blindness and deafness (1 hour)", "asleep (1 hour)")],
};
const html = name => TEXT[name][2];
const item = (name, more = {}) => ({
  uuid: `Item.${name}`,
  name,
  type: TEXT[name][1],
  img: "",
  level: 1,
  system: { traits: { value: TEXT[name][0] }, description: { value: html(name) } },
  ...more,
});
const ABILITY = {
  Scoundrel: "<p>When you successfully [[/act feint]]{Feint}, the target is @UUID[Compendium.pf2e.conditionitems.Item.Off-Guard] against melee attacks you attempt against it until the end of your next turn. On a critical success, the target is off-guard against all melee attacks for that time, not just yours.</p>",
  "Mirror Feint": "<p>If he succeeds at a Deception check to [[/act feint]] against a target who can see him, the target is @UUID[Compendium.pf2e.conditionitems.Item.Off-Guard] against melee attacks that he makes against them until the end of his next turn.</p>",
  "Ranged Feint": "<p>When the spy successfully Feints a creature, the target is @UUID[Compendium.pf2e.conditionitems.Item.Off-Guard] against the spy's ranged attacks as well as melee attacks.</p>",
  "Prayer Attack": "<p>Attempt to Feint an enemy within 30 feet. If your Feint is successful, when you use Prayer Attack on subsequent turns you automatically make the target Off-Guard against your melee attacks for that turn without rolling a check to Feint.</p>",
  "Unrelenting Terror": "<p>A creature you successfully Demoralize becomes temporarily immune to your further attempts to Demoralize for only 1 round, instead of 10 minutes. If you fail to Demoralize, they are temporarily immune for 10 minutes as normal.</p>",
  "Reincarnated Ridiculer": "<p>When you Demoralize an opponent, the target doesn't become temporarily immune to your attempts to Demoralize it unless you critically fail the check.</p>",
  "Insistent Heckling": "<p>Targets become immune to the dragon's attempts to Demoralize them for 1 minute after each attempt.</p>",
  "Blood-Fueled Titter": "<p>If the shatterling attempts an Intimidation check to Demoralize a target within 30 feet of a creature with persistent bleed damage, the shatterling has +4 circumstance bonus. In addition, the target isn't temporarily immune to the shatterling's attempts to Demoralize it unless the shatterling critically fails its Intimidation check.</p>",
  "Elven Aloofness": "<p>When a non-elf attempts to Demoralize you, you become temporarily immune for 1 day, instead of 10 minutes.</p>",
  "Fear of God": "<p>During that time, you ignore that creature's temporary immunity to your Demoralize attempts and whenever you successfully Demoralize the triggering enemy, you can instead increase their existing frightened condition by 1.</p>",
};

export async function sweepTests(root = new URL("../../", import.meta.url).href) {
  const from = f => import(new URL(`scripts/${f}`, root).href);
  const w = world();
  const { later } = await from("shared.mjs");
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
  };
  const conds = a =>
    a.itemTypes.condition
      .map(x => `${x.slug}${x.value == null ? "" : ` ${x.value}`}`)
      .sort()
      .join(", ");
  const hp = a => a.system.attributes.hp.value;
  const strip = m => (m?.content ?? "").replace(/<[^>]+>/g, "").replace(/&#39;/g, "'");

  /* what the stand-in leaves out: PF2e's drained takes level x value hit points when it is made (a write nobody waits for), and the difference
     when it rises; an actor's hitPoints and signature; a condition's uuid */
  Hooks.on("createItem", i => {
    if (i.type !== "condition" || i.slug !== "drained") return;
    const h = i.actor.system.attributes.hp;
    setTimeout(() => (h.value = Math.max(0, h.value - i.actor.level * i.value)), 3);
  });
  Hooks.on("preUpdateItem", (i, ch) => {
    const v = ch.system?.value?.value;
    if (i.type !== "condition" || i.slug !== "drained" || !(v > i.value)) return;
    const h = i.actor.system.attributes.hp;
    h.value = Math.max(0, h.value - i.actor.level * (v - i.value));
  });
  Object.defineProperty(w.Actor.prototype, "hitPoints", { get() { return this.system.attributes.hp; } });
  Object.defineProperty(w.Actor.prototype, "signature", { get() { return this.id; } });
  const made = game.pf2e.ConditionManager.getCondition;
  game.pf2e.ConditionManager.getCondition = s => Object.assign(made(s), { uuid: `Compendium.pf2e.conditionitems.Item.${s}` });
  ChatMessage.getSpeaker ??= ChatMessage.implementation.getSpeaker;
  const speaker = ChatMessage.implementation.getSpeaker;
  ChatMessage.implementation.getSpeaker = (x = {}) => speaker(x);
  canvas.scene = { tokens: [] };
  const fight = (...list) => {
    const f = w.fight(...list);
    game.combats.contents = [f];
    return f;
  };

  /* ---------- reading the texts ---------- */
  const L = await from("afflictlogic.mjs");
  const read = (name, opts = {}) => L.parseAffliction(html(name), { traits: TEXT[name][0], ...opts });
  const damage = s => s.damage.map(d => `${d.formula} ${d.type}`).join(", ");

  await check("B7: a text that says a further exposure does nothing", () => {
    assert.equal(read("Lethargy Poison").onceOnly, true);
    assert.equal(read("Giant Viper Venom").onceOnly, undefined);
  });
  await check("B9: locks and floors, the affliction's and one stage's; not armor", () => {
    assert.deepEqual(read("Abyssal Plague").noReduce, ["drained"]);
    const pox = read("Goblin Pox");
    assert.deepEqual(pox.noReduce, []);
    assert.deepEqual(pox.stages.map(s => s.holds ?? null), [null, null, [{ slug: "sickened", kind: "floor", min: 1 }]]);
    assert.deepEqual(read("Blightburn Sickness").holds, [
      { slug: "drained", kind: "lock", except: "magic" },
      { slug: "sickened", kind: "lock", except: "magic" },
    ]);
    assert.deepEqual(read("Blister Bomb").holds, [{ slug: "sickened", kind: "floor", min: 1, while: "bleed" }]);
    assert.deepEqual(read("Blister Bomb").noReduce, []);
    const knight = read("Graveknight's Curse");
    assert.deepEqual([knight.noReduce, knight.stages[0].holds], [[], undefined]);
  });
  await check("B11: dice by the cast's rank; not known, never the raw formula", () => {
    assert.deepEqual(read("Curse of Death", { rank: 9 }).stages.map(damage), ["8d6 void", "12d6 void", "16d6 void", ""]);
    assert.deepEqual(read("Curse of Death", { rank: 3 }).stages.map(damage), ["4d6 void", "8d6 void", "12d6 void", ""]);
    const bare = read("Curse of Death").stages[0];
    assert.deepEqual([bare.damage, bare.text], [[], "rank-based d6 void damage and Fatigued"]);
    assert.equal(L.rankSum("process.exit(1)"), null);
  });
  await check("B14: a condition with its own time, and one that outlasts the affliction", () => {
    const g = read("Goliath Spider Venom").stages[2];
    assert.deepEqual([g.conditions, g.timed], [[], [{ slug: "paralyzed", value: null, duration: { value: "2d4", unit: "hours" } }]]);
    assert.deepEqual(read("Yellow Mold Spores").lasting, [{ slug: "drained", duration: null }]);
    assert.deepEqual(read("Shadow Essence").lasting, [{ slug: "enfeebled", duration: { value: 24, unit: "hours" } }]);
    /* the stage's own length, and "once every", are neither */
    const same = L.parseAffliction(save("fortitude", 20) + stages(`${c("Confused")} for 1 round (1 round)`, `${c("Confused")} for 1 minute once every 1d4 hours (1 day)`), { traits: ["poison"] });
    assert.deepEqual(same.stages.map(s => [s.conditions.length, s.timed]), [[1, undefined], [1, undefined]]);
  });
  await check("B15: damage that waits or is one of two is the GM's", () => {
    const s = read("Sloughing Toxin").stages;
    assert.deepEqual(s.map(damage), ["", "", ""]);
    assert.deepEqual(s.map(x => x.waits.map(d => `${d.formula} ${d.type}`).join(", ")), ["1d6 poison", "1d6 poison, 1d6 slashing", "1d6 poison, 2d6 slashing"]);
    assert.deepEqual([damage(read("Fraudslayer Oil").stages[0]), read("Fraudslayer Oil").stages[0].waits.length], ["3d6 poison", 1]);
    assert.deepEqual([damage(read("Brightshade").stages[0]), read("Brightshade").stages[0].waits.length], ["", 2]);
  });
  await check("B16: saves with no save named, no label, and a stage with no space", () => {
    assert.deepEqual(read("Royal Basilisk Venom").save, { dc: 36, stat: "fortitude", guessed: true });
    assert.deepEqual(read("Tetanus").save, { dc: 14, stat: "fortitude" });
    assert.equal(read("Sensory Fever").stages.length, 2);
    assert.equal(L.parseAffliction("<p>DC 20 Fortitude or DC 25 Will</p>" + stages("clumsy 1 (1 day)"), { traits: ["poison"] }).save, null); /* two: not guessed */
  });
  await check("B19: quickened, and conditions by their nouns", () => {
    const words = read("Hype").stages.map(s => s.conditions.map(x => x.slug).join(" "));
    assert.deepEqual(words, ["quickened", "blinded deafened", "unconscious"]);
    assert.deepEqual(read("Grit").stages[1].conditions.map(x => x.slug), ["confused"]);
  });

  /* ---------- afflictions on creatures ---------- */
  const AF = await from("afflict.mjs");
  AF.afflictHooks();
  const affs = a => AF.afflictionsOf(a).map(e => e.name).join("; ");
  const cards = a => w.cards("afflictCard").filter(m => m.flags[ID].afflictCard.actor === a.uuid);
  const last = a => cards(a).at(-1);
  const flag = m => m.flags[ID].afflictCard;
  /* a save against an item, as dcs.mjs hands it on */
  let key = 0;
  const fail = async (a, name, degree, { stat = "fortitude", dc = 20, more = {}, card = null } = {}) => {
    w.know(item(name, more));
    const r = await later(() => AF.afflictFromSave(a, { origin: `Item.${name}`, dc, stat, degree, key: `k${++key}`, card }));
    await idle();
    return r?.state;
  };
  const saved = async a => {
    const { opts, degree } = a.rolled.shift();
    const [, , id, seq] = opts.extraRollOptions.find(o => o.startsWith("acm:afflict:")).split(":");
    const m = await ChatMessage.implementation.create({ actor: a, content: "save", flags: {} });
    await later(() => AF.handleStageSave(m, { afflict: { item: id, seq: Number(seq) }, degree, dc: opts.dc.value }));
    await idle();
  };
  const next = async (a, seconds) => {
    await w.pass(seconds);
    await idle();
    await saved(a);
  };
  const npc = (more = {}) => w.actor({ name: "Goblin", type: "npc", hp: 100, max: 100, ...more });

  await check("B2: drained takes hit points once, and every Undo gives back what its stage took", async () => {
    const a = npc({ saves: [1, 1, 1, 2] });
    await fail(a, "Abyssal Plague", 1);
    assert.deepEqual([conds(a), hp(a)], ["drained 1", 95]);
    await next(a, 86400);
    assert.deepEqual([conds(a), hp(a)], ["drained 3", 85]); /* 2 more */
    await AF.undoAfflict(last(a));
    await idle();
    assert.deepEqual([conds(a), hp(a)], ["drained 1", 95]);
    await saved(a); /* the Undo asks the save again at once */
    await next(a, 86400);
    assert.deepEqual([conds(a), hp(a)], ["drained 3", 85]); /* a failure at the last stage: the same drained */
    await next(a, 86400);
    assert.deepEqual([conds(a), hp(a)], ["drained 1", 85]); /* a success gives nothing back */
    await AF.undoAfflict(last(a));
    await idle();
    assert.deepEqual([conds(a), hp(a)], ["drained 3", 85]); /* and its Undo takes nothing */
  });
  await check("B2: the Undo of the first card, and of the save that ended it", async () => {
    const a = npc({ saves: [3] });
    await fail(a, "Abyssal Plague", 1);
    await next(a, 86400);
    assert.deepEqual([affs(a), conds(a), hp(a)], ["", "", 95]);
    await AF.undoAfflict(last(a));
    await idle();
    assert.deepEqual([affs(a), conds(a), hp(a)], ["Abyssal Plague (stage 1)", "drained 1", 95]);
    await AF.undoAfflict(cards(a).find(m => flag(m).kind === "start"));
    await idle();
    assert.deepEqual([affs(a), conds(a), hp(a)], ["", "", 100]);
  });
  await check("B7: a second dose of lethargy poison changes nothing; another poison's does", async () => {
    const a = npc();
    await fail(a, "Lethargy Poison", 1);
    assert.equal(await fail(a, "Lethargy Poison", 0), "already");
    assert.equal(affs(a), "Lethargy Poison (stage 1)");
    await fail(a, "Giant Viper Venom", 1);
    assert.equal(await fail(a, "Giant Viper Venom", 1), "again");
  });
  await check("B8: another save on the same item isn't the affliction's", async () => {
    const a = npc();
    assert.equal(await fail(a, "Horn of Rust", 1, { stat: "reflex", dc: 19 }), "other");
    assert.equal(await fail(a, "Serpent Dagger", 1, { dc: 19 }), "other");
    assert.equal(affs(a), "");
    assert.match(strip(last(a)), /DC 19 Fortitude.*isn't the one against its affliction \(DC 21 Fortitude\)/);
    assert.deepEqual(last(a).whisper, ["gm"]);
    assert.equal(await fail(a, "Grit", 1, { dc: 15 }), "unsure"); /* the addiction's save is the same */
    assert.equal(affs(a), "");
    assert.equal(await fail(a, "Horn of Rust", 1, { dc: 19 }), "on");
    assert.equal(await fail(a, "Serpent Dagger", 1, { dc: 23 }), "on"); /* a DC the GM changed */
  });
  await check("B9: a stage's floor holds its condition while that stage lasts", async () => {
    const { lowerCondition } = await from("sources.mjs");
    const a = npc({ saves: [1, 2] });
    await fail(a, "Goblin Pox", 0);
    await next(a, 6);
    assert.equal(affs(a), "Goblin Pox (stage 3)");
    assert.equal((await lowerCondition(a, "sickened", 1)).blocked, "floor");
    await next(a, 86400);
    assert.equal(affs(a), "Goblin Pox (stage 2)");
    assert.equal((await lowerCondition(a, "sickened", 1)).blocked, null);
  });
  await check("B10: a creature immune to poison or disease isn't afflicted; the GM is told, not the players", async () => {
    const a = npc();
    a.attributes.immunities = [{ type: "poison" }, { type: "disease", exceptions: ["magical"] }];
    assert.equal(await fail(a, "Lethargy Poison", 0), "immune");
    assert.equal(affs(a), "");
    assert.match(strip(last(a)), /immune to poison/);
    assert.equal(await fail(a, "Goblin Pox", 1), "on"); /* an immunity with exceptions is the GM's to judge */
    await AF.afflict(a, item("Giant Viper Venom"), { degree: 1 });
    assert.match(affs(a), /Giant Viper Venom/); /* the GM's own hand */
  });
  await check("B10, B16: a hit on an immune creature, or with a save that can't be read, tells the GM once and asks no save", async () => {
    const ogre = npc({ name: "Ogre" }),
      hero = w.actor({ name: "Hero" }),
      bone = npc({ name: "Skeleton" });
    bone.attributes.immunities = [{ type: "poison" }];
    const venom = { ...item("Giant Viper Venom"), slug: "venom", uuid: "Item.venom" },
      odd = { ...item("Giant Viper Venom"), name: "Odd Venom", slug: "odd-venom", uuid: "Item.odd" };
    odd.system = { ...odd.system, description: { value: stages("clumsy 1 (1 round)") } };
    ogre.items.set("v", venom);
    ogre.items.set("o", odd);
    const strike = slug => w.know({ uuid: `Item.fangs-${slug}`, actor: ogre, system: { attackEffects: { value: [slug] } } });
    const hit = async (slug, target) => {
      const m = await ChatMessage.implementation.create({
        actor: ogre,
        flags: { pf2e: { origin: { uuid: strike(slug).uuid }, context: { type: "attack-roll", outcome: "success", target: { token: target.token.uuid, actor: target.uuid } } } },
      });
      await idle();
      return m;
    };
    for (let i = 0; i < 2; i++) {
      await hit("venom", bone);
      await hit("odd-venom", hero);
    }
    assert.deepEqual(cards(bone).map(m => flag(m).kind), ["immune"]);
    assert.deepEqual(cards(hero).map(m => flag(m).kind), ["unread"]);
    assert.deepEqual(cards(hero)[0].whisper, ["gm"]);
    await hit("venom", hero);
    assert.equal(flag(last(hero)).kind, "exposed");
  });
  await check("B11, B12: stages by degree, the cast's rank, the stage a success can't pass", async () => {
    const a = npc({ saves: [1] }),
      cast = await ChatMessage.implementation.create({ flags: { pf2e: { origin: { uuid: "Item.Curse of Death", castRank: 9 } } } });
    await fail(a, "Curse of Death", 2, { card: cast.id });
    assert.equal(affs(a), "Curse of Death (stage 1)");
    assert.match(strip(last(a)), /8d6 void/);
    await next(a, 6);
    assert.equal(affs(a), "Curse of Death (stage 1)");
    const b = npc();
    assert.equal(await fail(b, "Ghoulish Cravings", 2), "on");
    assert.equal(affs(b), "Ghoulish Cravings (stage 1)");
    const g = npc();
    await fail(g, "Ghoulish Cravings", 0);
    assert.equal(affs(g), "Ghoulish Cravings (stage 3)");
    const d = npc();
    await fail(d, "Dread Mosquito Storm", 2);
    await w.pass(6);
    await idle();
    assert.deepEqual([affs(d), conds(d)], ["", "sickened 1"]);
    const e = npc();
    assert.equal(await fail(e, "Goblin Pox", 2), "saved");
  });
  await check("B13: not below stage 1 until Cleanse Affliction", async () => {
    const { reliefOptions } = await from("relieflogic.mjs");
    const a = npc({ saves: [2, 2] });
    await fail(a, "Bog Rot", 1);
    await next(a, 60);
    assert.equal(affs(a), "Bog Rot (stage 1)");
    assert.match(flag(last(a)).gm?.join(" ") ?? "", /not below stage 1 until/);
    const e = AF.afflictionsOf(a)[0];
    assert.equal(reliefOptions("cleanse-affliction", { afflictions: [{ id: e.id, name: "Bog Rot", stage: 1, locked: true, cleansed: false }] }).length, 1);
    assert.equal(await AF.lowerStage(a, e, 1, "restored"), null); /* Restoration does nothing at stage 1 */
    const done = await AF.lowerStage(a, e, 1, "cleansed");
    assert.equal(AF.afflictionOf(e).cleansed, true);
    await AF.restoreStage(a, e, done.was);
    assert.equal(AF.afflictionOf(e).cleansed, false);
    await AF.lowerStage(a, e, 1, "cleansed");
    await next(a, 60);
    assert.equal(affs(a), "");
  });
  await check("B14: drained stays after the poison; its Undo makes it the poison's again", async () => {
    const a = npc({ saves: [2] });
    await fail(a, "Yellow Mold Spores", 1);
    const before = hp(a);
    await next(a, 6);
    assert.deepEqual([affs(a), conds(a), hp(a)], ["", "drained 1", before]);
    assert.equal(a.getCondition("drained").flags[ID].afflicted ?? null, null);
    assert.match(strip(last(a)), /drained 1 stays/);
    await AF.undoAfflict(last(a));
    await idle();
    assert.deepEqual([affs(a), conds(a), hp(a)], ["Yellow Mold Spores (stage 1)", "drained 1", before]);
    assert.ok(a.getCondition("drained").flags[ID].afflicted);
    await AF.undoAfflict(cards(a).find(m => flag(m).kind === "start")); /* it never happened: nothing stays */
    await idle();
    assert.deepEqual([affs(a), conds(a), hp(a)], ["", "", 100]);
  });
  await check("B14: the first card's Undo after the poison ran out takes what it left; an onset's stage goes back too", async () => {
    const a = npc({ saves: [1, 1, 1, 1, 1, 1] });
    await fail(a, "Yellow Mold Spores", 1);
    for (let i = 0; i < 5; i++) await next(a, 6);
    await w.pass(6);
    await idle();
    assert.deepEqual([affs(a), conds(a)], ["", "drained 2"]);
    for (const m of cards(a).reverse()) await AF.undoAfflict(m);
    await idle();
    assert.deepEqual([affs(a), conds(a), hp(a)], ["", "", 100]);
    const b = npc();
    await AF.afflict(b, { ...item("Giant Viper Venom"), system: { traits: { value: ["poison"] }, description: { value: save("fortitude", 17) + p("Onset", "1 minute") + stages(`@Damage[1d6[poison]] damage and ${c("Drained", 1)} (1 day)`) } } }, { degree: 1 });
    await w.pass(60);
    await idle();
    assert.deepEqual([conds(b), hp(b)], ["drained 1", 94]);
    await AF.undoAfflict(cards(b)[0]);
    await idle();
    assert.deepEqual([affs(b), conds(b), hp(b)], ["", "", 100]);
  });
  await check("B14: a condition with its own time runs on, and Undo takes it off", async () => {
    const a = npc({ saves: [1] });
    await fail(a, "Goliath Spider Venom", 0);
    await next(a, 6);
    assert.equal(conds(a), "paralyzed");
    const start = last(a);
    await w.pass(60); /* past the maximum duration */
    await idle();
    assert.deepEqual([affs(a), conds(a)], ["", "paralyzed"]);
    await AF.undoAfflict(start);
    await idle();
    assert.doesNotMatch(conds(a), /paralyzed/);
  });
  await check("B14: enfeebled for 24 hours after the poison", async () => {
    const a = npc({ saves: [3] });
    await fail(a, "Shadow Essence", 0);
    await next(a, 6);
    assert.deepEqual([affs(a), conds(a)], ["", "enfeebled 1"]);
    const e = a.itemTypes.effect[0];
    assert.deepEqual([e.system.duration.value, e.system.duration.unit], [24, "hours"]);
    await AF.undoAfflict(last(a));
    await idle();
    assert.deepEqual([affs(a), conds(a), a.itemTypes.effect.length], ["Shadow Essence (stage 2)", "enfeebled 1", 1]);
  });
  await check("review: the first card's Undo takes a condition with its own time that a later stage gave", async () => {
    const a = npc({ saves: [1, 1, 1] });
    await fail(a, "Goliath Spider Venom", 1);
    const start = last(a);
    for (let i = 0; i < 3 && !/paralyzed/.test(conds(a)); i++) await next(a, 6);
    assert.match(conds(a), /paralyzed/);
    assert.notEqual(last(a).id, start.id);
    await AF.undoAfflict(start);
    await idle();
    assert.deepEqual([affs(a), conds(a)], ["", ""]);
  });
  await check("review: the Undo of a counteracted poison, or of a lowered drained, costs no hit points", async () => {
    const CT = await from("counteract.mjs"),
      S = await from("sources.mjs");
    const a = npc();
    await fail(a, "Yellow Mold Spores", 1);
    const before = hp(a),
      had = conds(a),
      read = { mode: "counteract", kinds: ["affliction"], traits: ["poison"], types: ["poison"] },
      [o] = CT.optionsOn(a, read);
    assert.match(had, /drained/);
    const m = await ChatMessage.implementation.create({ actor: a, content: "", flags: { [ID]: { counter: { actor: a.uuid, read, state: "done", changes: [], rows: [{ state: "gm", key: o.key }] } } } });
    await later(() => CT.gmEnd(m, 0));
    await idle();
    assert.equal(affs(a), "");
    await CT.undoCounter(m);
    await idle();
    assert.deepEqual([conds(a), hp(a)], [had, before]);
    const b = npc();
    await b.increaseCondition("drained", { value: 2 });
    await new Promise(r => setTimeout(r, 10));
    const was = hp(b),
      low = await later(() => S.lowerCondition(b, "drained", 1));
    await later(() => S.restoreLowered(b, low.changes));
    await new Promise(r => setTimeout(r, 10));
    assert.deepEqual([conds(b), hp(b)], ["drained 2", was]);
  });
  await check("review: a timed drained lowered before it ended comes back at its value and costs nothing; a lower second one holds nothing up", async () => {
    const S = await from("sources.mjs"),
      T = await from("timers.mjs"),
      settle = () => new Promise(r => setTimeout(r, 20));
    const a = npc();
    await T.putTimed(a, { slug: "drained", value: 3, duration: { value: 1, unit: "hours", expiry: "turn-start" } });
    await settle();
    await later(() => S.lowerCondition(a, "drained", 1));
    const was = hp(a),
      had = conds(a),
      ended = await later(() => S.lowerCondition(a, "drained", Infinity));
    assert.equal(conds(a), "");
    await later(() => S.restoreLowered(a, ended.changes));
    await settle();
    assert.deepEqual([conds(a), hp(a)], [had, was]);
    const { sameHp } = await from("shared.mjs"),
      two = { level: 5, system: { attributes: { hp: { value: 90, max: 100 } } }, itemTypes: { condition: [] } },
      t = Date.now();
    await sameHp(two, async () => void two.itemTypes.condition.push({ id: "low", slug: "drained", value: 1, active: false })); /* PF2e gives it no rules: nothing is taken */
    assert.ok(Date.now() - t < 500);
  });
  await check("B15: damage by hand is said to the GM", async () => {
    const a = npc();
    await fail(a, "Fraudslayer Oil", 1);
    assert.match(flag(last(a)).gm?.join(" ") ?? "", /3d6 mental damage for lying/);
    assert.equal(hp(a), 97); /* the stand-in's 3d6 is 3 */
  });
  await check("B17: a stage's damage that fails still posts its card, with what is left by hand", async () => {
    const a = npc({ saves: [1] }),
      apply = a.applyDamage,
      { error } = console;
    await fail(a, "Giant Viper Venom", 1);
    a.applyDamage = async () => {
      throw new Error("refused");
    };
    console.error = () => {};
    try {
      await next(a, 6);
    } finally {
      console.error = error;
      a.applyDamage = apply;
    }
    assert.equal(affs(a), "Giant Viper Venom (stage 2)");
    assert.equal(flag(last(a)).kind, "save");
    assert.match(flag(last(a)).gm?.join(" ") ?? "", /By hand: this stage's damage/);
  });

  /* ---------- basic actions ---------- */
  const MV = await from("maneuvers.mjs"),
    ML = await from("maneuverlogic.mjs"),
    AT = await from("after.mjs");
  MV.maneuverHooks();
  if (MV.DOWN_WAIT) MV.DOWN_WAIT.ms = 5; /* the dying feature's answer is waited for */
  w.know({
    uuid: ML.DISARM,
    toObject: () => ({ _id: "x", type: "effect", name: "Effect: Disarm (Success)", system: { rules: [{ key: "ChoiceSet" }], duration: { value: -1, unit: "unlimited" } } }),
  });
  const ability = (a, name) => a.createEmbeddedDocuments("Item", [{ type: "feat", name, system: { slug: null, description: { value: ABILITY[name] } } }]);
  const act = async (actor, target, action, degree, { reroll = false } = {}) => {
    const m = await ChatMessage.implementation.create({
      actor,
      token: actor.token,
      speaker: { actor: actor.id, token: actor.token.id },
      flags: { pf2e: { context: { type: "skill-check", outcome: DEGREES[degree], options: [`action:${action}`], target: { token: target.token.uuid, actor: target.uuid }, isReroll: reroll } } },
    });
    await later(() => (action === "demoralize" ? AT.handleAfter(m) : MV.handleManeuver(m)));
    await idle();
    return m;
  };
  const attack = async (actor, target, outcome, { type = "attack-roll", reroll = false, kind = "melee" } = {}) => {
    await ChatMessage.implementation.create({
      actor,
      flags: { pf2e: { context: { type, outcome, options: [`item:${kind}`], isReroll: reroll, target: { token: target.token.uuid, actor: target.uuid } } } },
    });
    await idle();
  };
  const turn = async f => {
    w.call("pf2e.endTurn", f.combatant);
    await idle();
    f.next();
    w.call("pf2e.startTurn", f.combatant);
    await idle();
  };
  const effects = a => a.itemTypes.effect.map(e => e.name).join("; ");
  const row = (m, i = 0) => m.flags[ID].maneuver.rows[i];

  await check("0.14.15: the fall of a critically successful Trip that drops a hero says so to the dying rules (dying 2)", async () => {
    const g = npc(),
      r = w.actor({ name: "Hero", hp: 1 });
    fight(g, r);
    await act(g, r, "trip", 3);
    const taken = [...w.messages].findLast(m => m.flags?.pf2e?.context?.type === "damage-taken");
    assert.deepEqual([r.system.attributes.hp.value, taken.flags.pf2e.context.options.includes("acm:critical")], [0, true]);
  });
  await check("B1: a Feint's off-guard is still there for the damage of the attack that hit", async () => {
    const r = w.actor({ name: "Hero" }),
      g = npc();
    fight(r, g);
    await act(r, g, "feint", 2);
    const rule = () => r.itemTypes.effect[0]?.system.rules[0];
    assert.deepEqual(rule().selectors, ["attack-roll", "strike-damage", "attack-spell-damage"]);
    await attack(r, g, "success");
    assert.deepEqual(rule()?.selectors, ["strike-damage", "attack-spell-damage"]); /* no second attack roll gets it */
    await attack(r, g, null, { type: "damage-roll" });
    assert.equal(effects(r), "");
    await act(r, g, "feint", 2);
    await attack(r, g, "success");
    await attack(r, g, "success"); /* no damage rolled: another attack */
    assert.equal(effects(r), "");
  });
  await check("B1: a miss uses it up; a hero point's reroll turns it round", async () => {
    const r = w.actor({ name: "Hero" }),
      g = npc();
    fight(r, g);
    await act(r, g, "feint", 2);
    await attack(r, g, "failure");
    assert.equal(effects(r), "");
    await attack(r, g, "success", { reroll: true });
    assert.deepEqual(r.itemTypes.effect[0]?.system.rules[0].selectors, ["strike-damage", "attack-spell-damage"]);
    await attack(r, g, null, { type: "damage-roll" });
    assert.equal(effects(r), "");
    await act(r, g, "feint", 2);
    await attack(r, g, "success");
    await attack(r, g, "failure", { reroll: true });
    assert.equal(effects(r), "");
  });
  await check("B3: a grappler that is down, defeated or gone lets go, and Undo puts the grip back", async () => {
    for (const out of [
      async (o, f) => {
        f.turns[0].isDefeated = true;
        w.call("updateCombatant", f.turns[0], { defeated: true });
      },
      async o => {
        o.dead = true; /* the dying feature's mark (sweep-d.mjs runs it with this) */
        await o.update({ "system.attributes.hp.value": 0 });
      },
      async o => o.increaseCondition("unconscious"),
      async (o, f) => w.call("deleteCombatant", f.turns[0]),
      async o => w.call("deleteToken", o.token),
    ]) {
      const o = npc({ name: "Ogre" }),
        h = w.actor({ name: "Hero" }),
        f = fight(o, h);
      await act(o, h, "grapple", 2);
      assert.equal(conds(h), "grabbed");
      await o.update({ "system.attributes.hp.value": 40 });
      await idle();
      assert.equal(conds(h), "grabbed"); /* hurt isn't out */
      await out(o, f);
      await new Promise(r => setTimeout(r, 15));
      await idle();
      assert.equal(conds(h), "", out.toString());
      await later(() => MV.undoManeuver(w.cards("maneuver").at(-1)));
      assert.equal(conds(h), "grabbed");
      w.peace();
    }
  });
  const sword = async (a, name = "Longsword", equipped = { carryType: "held", handsHeld: 1 }) => {
    const [x] = await a.createEmbeddedDocuments("Item", [{ type: "weapon", name, system: { slug: null, category: "martial", equipped, traits: { value: [] } } }]);
    return x;
  };
  const strikes = (a, ...list) => (a.system.actions = list.map(i => ({ type: "strike", slug: i.name.toLowerCase(), label: i.name, item: i })));
  const attackOf = (name, linkedWeapon) => ({ type: "melee", name, isMelee: true, system: { traits: { value: [] } }, flags: { pf2e: linkedWeapon ? { linkedWeapon } : {} } });
  await check("B4: a weakened grasp lasts while the weapon is held, and ends when its bearer changes its grip", async () => {
    const r = w.actor({ name: "Hero" }),
      g = npc(),
      s = await sword(g),
      f = fight(r, g);
    strikes(g, attackOf("Longsword", s.id));
    const m = await act(r, g, "disarm", 2);
    assert.equal(row(m).state, "weakened");
    for (let i = 0; i < 3; i++) await turn(f);
    assert.equal(effects(g), "Effect: Disarm (Success)");
    await s.update({ "system.equipped.handsHeld": 2 });
    await idle();
    assert.equal(effects(g), "");
    await later(() => MV.undoManeuver(w.cards("maneuver").at(-1)));
    assert.equal(effects(g), "Effect: Disarm (Success)");
    await s.update({ "system.equipped.carryType": "dropped" });
    await idle();
    assert.equal(effects(g), "");
  });
  await check("0.14.14: a fight that ends takes a badly failed Disarm's off-guard with it, and leaves a grip", async () => {
    const r = w.actor({ name: "Hero" }),
      g = npc(),
      s = await sword(g),
      f = fight(r, g);
    strikes(g, attackOf("Longsword", s.id));
    await act(r, g, "disarm", 0);
    assert.notEqual(effects(r), "");
    await act(r, g, "grapple", 2);
    const grip = effects(g);
    assert.notEqual(grip, "");
    w.peace();
    w.call("deleteCombat", f);
    await idle();
    assert.deepEqual([effects(r), effects(g)], ["", grip]);
  });
  await check("B20: Disarm never takes jaws for a weapon", async () => {
    const r = w.actor({ name: "Hero" }),
      wolf = npc({ name: "Wolf" }),
      orc = npc({ name: "Orc" });
    strikes(wolf, attackOf("Jaws"));
    assert.equal(row(await act(r, wolf, "disarm", 2)).state, "no-weapon");
    assert.equal(effects(wolf), "");
    /* a sword it wears (as most of PF2e's creatures do) and tusks: the sword */
    const s = await sword(orc, "Orc Sword", { carryType: "worn", handsHeld: 0 });
    strikes(orc, attackOf("Tusk"), attackOf("Orc Sword", s.id));
    const m = await act(r, orc, "disarm", 2);
    assert.deepEqual([row(m).state, row(m).what], ["weakened", "Orc Sword"]);
  });
  await check("B5: a scoundrel's Feint lasts, and a critical one opens the target to everyone", async () => {
    const r = w.actor({ name: "Hero" }),
      g = npc(),
      f = fight(r, g);
    await ability(r, "Scoundrel");
    await act(r, g, "feint", 2);
    await attack(r, g, "success");
    await attack(r, g, null, { type: "damage-roll" });
    await turn(f);
    await turn(f);
    assert.match(effects(r), /Feint/); /* its own next turn */
    await turn(f);
    assert.equal(effects(r), "");
    await turn(f);
    const m = await act(r, g, "feint", 3);
    const all = g.itemTypes.effect[0]?.system.rules[0];
    assert.deepEqual([all?.key, all?.inMemoryOnly, all?.predicate], ["GrantItem", true, ["item:melee"]]);
    await later(() => MV.undoManeuver(m));
    assert.deepEqual([effects(r), effects(g)], ["", ""]);
  });
  await check("B5: which Feints last longer or reach further", async () => {
    const { plainText } = await from("dclogic.mjs"),
      reach = name => ML.feintReach([plainText(ABILITY[name])]);
    assert.deepEqual(reach("Mirror Feint"), { turn: true, reach: "melee", critAll: null });
    assert.deepEqual(reach("Ranged Feint"), { turn: false, reach: "ranged", critAll: null });
    assert.deepEqual(reach("Prayer Attack"), { turn: false, reach: "melee", critAll: null });
  });
  await check("B18: the Undo of a critical Trip gives back the fall's damage after more damage", async () => {
    const r = w.actor({ name: "Hero" }),
      g = npc({ hp: 30, max: 30 });
    const m = await act(r, g, "trip", 3),
      fell = 30 - hp(g);
    assert.ok(fell > 0);
    await g.applyDamage({ damage: 10 });
    await later(() => MV.undoManeuver(m));
    await idle();
    assert.deepEqual([hp(g), conds(g)], [20, ""]);
    /* PF2e's own Undo pressed first: not twice */
    const m2 = await act(r, g, "trip", 3),
      card = w.messages.contents.findLast(x => x.flags.pf2e?.appliedDamage);
    await g.undoDamage(card.flags.pf2e.appliedDamage);
    await card.update({ "flags.pf2e.appliedDamage.isReverted": true });
    await later(() => MV.undoManeuver(m2));
    await idle();
    assert.equal(hp(g), 20);
  });

  /* ---------- Demoralize ---------- */
  await check("B6: how long a target is immune to Demoralize", async () => {
    const immunity = async (who, degree, { theirs = null, bleed = false } = {}) => {
      const a = w.actor({ name: "Hero" }),
        g = npc();
      if (who) await ability(a, who);
      if (theirs) await ability(g, theirs);
      if (bleed) await g.createEmbeddedDocuments("Item", [{ type: "condition", name: "Bleed", system: { slug: "persistent-damage", persistent: { damageType: "bleed" }, value: {} } }]);
      const m = await act(a, g, "demoralize", degree),
        e = g.itemTypes.effect[0];
      return [e ? `${e.system.duration.value} ${e.system.duration.unit}` : "none", g.getCondition("frightened")?.value ?? 0, m];
    };
    const short = async (...x) => (await immunity(...x)).slice(0, 2);
    assert.deepEqual(await short(null, 2), ["10 minutes", 1]);
    assert.deepEqual(await short("Unrelenting Terror", 2), ["1 rounds", 1]);
    assert.deepEqual(await short("Unrelenting Terror", 1), ["10 minutes", 0]);
    assert.deepEqual(await short("Reincarnated Ridiculer", 3), ["none", 2]);
    assert.deepEqual(await short("Reincarnated Ridiculer", 0), ["10 minutes", 0]);
    assert.deepEqual(await short("Insistent Heckling", 2), ["1 minutes", 1]);
    assert.deepEqual(await short("Blood-Fueled Titter", 2), ["10 minutes", 1]);
    assert.deepEqual(await short("Blood-Fueled Titter", 2, { bleed: true }), ["none", 1]);
    assert.deepEqual(await short(null, 2, { theirs: "Elven Aloofness" }), ["1 days", 1]);
    const { afterWords } = await from("afterlogic.mjs"),
      [length, , m] = await immunity("Fear of God", 2),
      rows = m.flags[ID].after.rows;
    assert.equal(length, "10 minutes");
    assert.match(afterWords(rows, { gm: true }).join(" "), /If Fear of God was in use/);
    assert.doesNotMatch(afterWords(rows, { gm: false }).join(" "), /Fear of God/);
  });
  await check("B6: a second Demoralize by a ridiculer counts, and its Undo takes the frightened back", async () => {
    const a = w.actor({ name: "Hero" }),
      g = npc();
    await ability(a, "Reincarnated Ridiculer");
    await act(a, g, "demoralize", 2);
    const m = await act(a, g, "demoralize", 3);
    assert.equal(conds(g), "frightened 2");
    await later(() => AT.undoAfter(m));
    assert.equal(conds(g), "frightened 1");
  });

  await check("review: a save the text calls the way to be infected is the affliction's own (Devil's Trident)", () => {
    const t = "<p>A creature damaged by the trident must succeed at a DC 25 Fortitude save or become infected with a rotting fever.</p>" + save("fortitude", 23) + stages(`${c("Clumsy", 1)} (1 day)`);
    assert.equal(L.otherSave(t, { stat: "fortitude", dc: 25 }, L.parseAffliction(t)), null);
    assert.equal(L.otherSave(t.replace("become infected with a rotting fever", "fall over"), { stat: "fortitude", dc: 25 }, L.parseAffliction(t)), "other");
  });
  await check("no error reached the GM", () => assert.deepEqual(w.errors, []));
  if (failed.length) throw new Error(`${failed.length} of ${n + failed.length} sweep B checks failed:\n- ${failed.join("\n- ")}`);
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const other = process.argv[2] ? pathToFileURL(`${process.argv[2].replace(/\/$/, "")}/`).href : undefined;
  sweepTests(other).then(
    n => {
      console.log(`sweep B: ${n} checks passed`);
      process.exit(0);
    },
    e => {
      console.error(e.message);
      process.exit(1);
    }
  );
}
