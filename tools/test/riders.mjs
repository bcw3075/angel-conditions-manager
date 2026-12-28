/* What a Strike's hit gives beyond its damage (0.14.7: rd-1 to rd-6), on PF2e 8.7.2's own texts (fixtures/riders.json), in the stand-in
   world. `node tools/test/riders.mjs <repo>` runs them against another copy of the module (to see a check fail without its fix). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { world } from "./world.mjs";

const ID = "angel-conditions-manager";
const TEXTS = JSON.parse(readFileSync(new URL("./fixtures/riders.json", import.meta.url)));
const OUTCOMES = ["criticalFailure", "failure", "success", "criticalSuccess"];

export async function riderTests(root = new URL("../../", import.meta.url).href) {
  const from = f => import(new URL(`scripts/${f}`, root).href);
  const w = world();
  const { later } = await from("shared.mjs");
  const AF = await from("afflict.mjs"),
    RD = await from("riders.mjs"),
    DC = await from("dcs.mjs");
  DC.dcHooks();
  AF.afflictHooks();
  const idle = async () => {
    for (let i = 0; i < 10; i++) {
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
  /* a creature whose save posts PF2e's own save card, as the real one does */
  const being = (o = {}) => {
    const a = w.actor({ type: "npc", name: "Goblin", hp: 60, max: 60, ...o });
    a.rollSave = async (stat, opts) => {
      const degree = a.saveQueue.length ? a.saveQueue.shift() : 1;
      a.rolled.push({ stat, degree, dc: opts.dc.value });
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
  let made = 0;
  /* a monster whose attack carries these abilities */
  const striker = (...names) => {
    const a = w.actor({ type: "npc", name: "Monster" }),
      slugs = [];
    for (const name of names) {
      const t = TEXTS[name],
        slug = name.toLowerCase().replace(/[^a-z]+/g, "-"),
        it = w.know({ uuid: `Item.rider${++made}`, type: "action", name, slug, actor: a, system: { actionType: { value: t.type }, traits: { value: t.traits }, description: { value: t.html } } });
      a.items.set(it.uuid, it);
      slugs.push(slug);
    }
    a.weapon = w.know({ uuid: `Item.fangs${++made}`, type: "melee", actor: a, system: { attackEffects: { value: [...slugs, ...(a.more ?? [])] } } });
    return a;
  };
  const strike = async (a, b, degree = 2, handOver = null, mirror = null) => {
    const m = await ChatMessage.implementation.create({
      actor: a,
      author: game.user,
      flags: {
        pf2e: { origin: { type: "melee", uuid: a.weapon.uuid }, context: { type: "attack-roll", outcome: OUTCOMES[degree], target: { token: b.token.uuid, actor: b.uuid } } },
        ...(handOver ? { [ID]: { handled: true, handOver } } : mirror ? { [ID]: { mirror: { why: mirror } } } : {}),
      },
    });
    await idle();
    return m;
  };
  const conds = a => a.itemTypes.condition.map(c => `${c.slug}${c.value == null ? "" : ` ${c.value}`}`).sort().join(", ");
  const asks = a => game.messages.contents.filter(m => m.flags?.[ID]?.riderCard?.actor === a.uuid);
  const exposed = a => game.messages.contents.filter(m => m.flags?.[ID]?.afflictCard?.actor === a.uuid);

  await check("rd-1 a hit asks the save its text gives, once, and the result goes on (Deafening Blow, Grotesque Gift)", async () => {
    const a = being({ saves: [1] });
    await strike(striker("Deafening Blow"), a);
    assert.deepEqual([a.rolled.map(r => `${r.stat} ${r.dc}`), conds(a)], [["fortitude 16"], "deafened"]);
    const b = being({ saves: [0] });
    await strike(striker("Grotesque Gift"), b, 3);
    assert.equal(conds(b), "sickened 2");
    const c = being({ saves: [2] });
    await strike(striker("Grotesque Gift"), c);
    assert.deepEqual([c.rolled.length, conds(c)], [1, ""]);
    const d = being();
    await strike(striker("Deafening Blow"), d, 1);
    assert.equal(d.rolled.length, 0);
  });
  await check("rd-2 a creature a player owns gets a Save button, not a roll; pressed twice it counts once", async () => {
    const h = being({ type: "character", name: "Hero", saves: [1, 0] });
    await strike(striker("Deafening Blow"), h);
    const [card] = asks(h);
    assert.deepEqual([h.rolled.length, asks(h).length, conds(h)], [0, 1, ""]);
    assert.match(card.content, /Hero is hit by Deafening Blow: a Fortitude save against it\./);
    await RD.rollRider(h, card);
    await idle();
    assert.equal(conds(h), "deafened");
    assert.ok(card.flags[ID].riderCard.used);
    assert.equal(await RD.rollRider(h, card), null);
  });
  await check("0.14.14: a critical a mirror image took asks no critical hit's save; one that got past the images does", async () => {
    const a = being({ saves: [2] }),
      b = being({ saves: [2] });
    await strike(striker("Stunning Shock"), a, 3, null, "crit");
    await strike(striker("Stunning Shock"), b, 3, null, "you");
    assert.deepEqual([a.rolled.length, b.rolled.length], [0, 1]);
  });
  await check("rd-3 (af-40) a card handed over for strikeHit asks nothing until the call; a miss or a blow that dealt nothing exposes nobody", async () => {
    const m = striker("Viper Venom", "Grotesque Gift");
    const a = being({ saves: [2, 2] }),
      hit = await strike(m, a, 2, "strikeHit");
    assert.equal(a.rolled.length, 0);
    assert.deepEqual(await RD.strikeHit({ card: hit, degree: 1, dealt: true }), { took: [], left: [] });
    await idle();
    assert.equal(a.rolled.length, 0);
    const none = await RD.strikeHit({ card: hit.id, degree: 2, dealt: false });
    await idle();
    assert.deepEqual([a.rolled.length, none.took, none.left.map(l => [l.name, l.nothing])], [0, [], [["Viper Venom", true]]]);
    assert.deepEqual(await RD.strikeHit({ card: hit, degree: 2, dealt: true }), { took: ["Viper Venom", "Grotesque Gift"], left: [] });
    await idle();
    assert.deepEqual([a.rolled.length, exposed(a).length, asks(a).length], [2, 1, 1]);
    /* asked twice (a reload): once is enough */
    await RD.strikeHit({ card: hit, degree: 2, dealt: true });
    await idle();
    assert.equal(a.rolled.length, 2);
    /* the card said a miss, the Runner made it a hit (an image, a reaction): its word counts */
    const b = being({ saves: [2] }),
      odd = await strike(striker("Viper Venom"), b, 1, "strikeHit");
    await RD.strikeHit({ card: odd, degree: 2, dealt: true });
    await idle();
    assert.equal(exposed(b).length, 1);
    /* a Strike with no damage of its own (a guardian naga's Spit) gives its venom by the hit alone */
    const spitter = striker("Viper Venom"),
      c = being({ saves: [2] });
    spitter.weapon.dealsDamage = false;
    const spit = await strike(spitter, c, 2, "strikeHit");
    assert.deepEqual((await RD.strikeHit({ card: spit, degree: 2, dealt: false })).took, ["Viper Venom"]);
    await idle();
    assert.deepEqual([exposed(c).length, c.rolled.length], [1, 1]);
  });
  await check("rd-4 (af-41) what it can't ask is named with why; an action of its own is not a rider", async () => {
    const a = being({ saves: [2] }),
      m = striker("Tongue Grab", "Wicked Bite", "Camel Spit", "Calcification"),
      hit = await strike(m, a, 2, "strikeHit"),
      r = await RD.strikeHit({ card: hit, degree: 2, dealt: true });
    assert.deepEqual(r, {
      took: ["Camel Spit"],
      left: [
        { name: "Tongue Grab", why: "If the boggard scout hits a creature with their tongue, that creature becomes Grabbed by the boggard" },
        { name: "Camel Spit", why: "On a hit, the target is Dazzled for 1 round" },
        { name: "Calcification", why: "its text has more than one save" },
      ],
    });
    await idle();
  });
  await check("rd-5 only the hits that give it: a critical hit (Stunning Shock), damage dealt, a living creature (Siphon Life); a dead one rolls nothing", async () => {
    const call = async (name, target, degree, dealt) => {
      const hit = await strike(striker(name), target, degree, "strikeHit");
      const r = await RD.strikeHit({ card: hit, degree, dealt });
      await idle();
      return [r.took.length, r.left.length, target.rolled.length];
    };
    assert.deepEqual(await call("Stunning Shock", being(), 2, true), [0, 0, 0]);
    assert.deepEqual(await call("Stunning Shock", being(), 3, true), [1, 0, 1]);
    assert.deepEqual(await call("Siphon Life", being(), 2, false), [0, 0, 0]);
    assert.deepEqual(await call("Siphon Life", being({ traits: ["undead"] }), 2, true), [0, 0, 0]);
    assert.deepEqual(await call("Siphon Life", being(), 2, true), [1, 1, 1]);
    const dead = being();
    dead.dead = true;
    assert.equal((await call("Deafening Blow", dead, 2, true))[2], 0);
  });
  await check("rd-6 an older Encounter Runner's card (poison) asks its poisons alone; saves switched off, the riders are named instead", async () => {
    const m = striker("Viper Venom", "Grotesque Gift"),
      a = being({ saves: [2] });
    await strike(m, a, 2, "poison");
    assert.deepEqual([exposed(a).length, asks(a).length], [1, 0]);
    w.settings.set("otherSaves", false);
    const b = being({ saves: [2] }),
      hit = await strike(m, b, 2, "strikeHit"),
      r = await RD.strikeHit({ card: hit, degree: 2, dealt: true });
    await idle();
    w.settings.set("otherSaves", true);
    assert.deepEqual([r.took, r.left.map(l => l.name), asks(b).length], [["Viper Venom"], ["Grotesque Gift"], 0]);
  });

  await check("rd-9 a failed save whose result names no condition this module puts on (Bonecrunching Bite's wounded) is said on its card, on a failure only; a card that is gone answers null", async () => {
    const said = async degree => {
      const a = being({ saves: [degree] }),
        before = new Set(game.messages.contents),
        hit = await strike(striker("Bonecrunching Bite"), a, 3, "strikeHit");
      const r = await RD.strikeHit({ card: hit, degree: 3, dealt: true });
      await idle();
      const rows = game.messages.contents.filter(m => !before.has(m)).flatMap(m => Object.values(m.flags?.[ID]?.spellSaves ?? {})).flatMap(e => e.rows ?? []);
      return [r.took, a.rolled.length, rows.filter(x => ["gm", "rest"].includes(x.state)).map(x => x.text)];
    };
    const [took, rolled, rows] = await said(1);
    assert.deepEqual([took, rolled, rows.length], [["Bonecrunching Bite"], 1, 1]);
    assert.match(rows[0], /Wounded 1/);
    assert.deepEqual((await said(2))[2], []);
    assert.equal(await RD.strikeHit({ card: "gone", degree: 2, dealt: true }), null);
  });

  await check("rd-12 what the save leaves the GM is answered from the save's own card (api.riderLeft), nothing after a success, null for another card", async () => {
    const SP = await from("spellsaves.mjs"),
      said = async degree => {
        const a = being({ saves: [degree] }),
          before = new Set(game.messages.contents),
          hit = await strike(striker("Bonecrunching Bite"), a, 3, "strikeHit");
        await RD.strikeHit({ card: hit, degree: 3, dealt: true });
        await idle();
        return [hit, game.messages.contents.filter(m => !before.has(m)).map(m => SP.riderLeft(m)).filter(Boolean)];
      };
    const [hit, [got, ...more]] = await said(1);
    assert.deepEqual([more.length, got.hit, got.source, got.degree, got.left.length], [0, hit.id, "Bonecrunching Bite", 1, 1]);
    assert.match(got.left[0], /Wounded 1/);
    assert.deepEqual((await said(2))[1].map(x => [x.degree, x.left]), [[2, []]]);
    /* a second save against the same card isn't taken, so it is no answer */
    const h = being({ type: "character", name: "Hero", saves: [1, 2] });
    await strike(striker("Bonecrunching Bite"), h, 3);
    const [card] = asks(h);
    await RD.rollRider(h, card);
    await idle();
    const n = game.messages.contents.length;
    await h.rollSave("fortitude", { dc: { value: 20 }, item: await fromUuid(card.flags[ID].riderCard.ability), extraRollOptions: [`acm:rider:${card.id}`] });
    await idle();
    assert.deepEqual(game.messages.contents.slice(n).map(m => SP.riderLeft(m)).filter(Boolean), []);
    assert.equal(SP.riderLeft(hit), null);
  });

  await check("rd-14 a tongue that deals no damage still names its Grab; what a critical hit only makes worse comes with any hit; an action written like a hit's own gift is asked", async () => {
    const call = async (name, dealt, degree = 2) => {
      const m = striker(name);
      if (!dealt) m.weapon.dealsDamage = false;
      const hit = await strike(m, being({ saves: [1] }), degree, "strikeHit"),
        r = await RD.strikeHit({ card: hit, degree, dealt });
      await idle();
      return [r.took, r.left.map(l => l.name)];
    };
    assert.deepEqual(await call("Tongue Grab", false), [[], ["Tongue Grab"]]);
    assert.deepEqual(await call("Weakening Strike", true), [[], ["Weakening Strike"]]);
    assert.deepEqual(await call("Exquisite Pain", true), [["Exquisite Pain"], []]);
    assert.deepEqual(await call("Confounding Lash", true), [[], ["Confounding Lash"]]);
    assert.deepEqual(await call("Primal Fear", true), [[], ["Primal Fear"]]);
    assert.deepEqual(await call("Regurgitate", false), [[], ["Regurgitate"]]);
    const { readRider } = await from("riderlogic.mjs");
    assert.equal(readRider(TEXTS["Befuddling Visions"].html).why, "no save in its text"); /* its results aren't the hit's */
    /* a failure whose text gives nothing the reader knows is left to the GM in its own words */
    const b = being({ saves: [1] });
    await strike(striker("Radiant Blow"), b);
    await idle();
    const { riderLeft } = await from("spellsaves.mjs");
    assert.match(game.messages.contents.map(m => riderLeft(m)).filter(Boolean).at(-1).left.join(), /can't use any teleportation effects/);
  });
  await check("rd-16 what a failed save against a hit does is said short and whole: a critical failure that is \"also\" something names the failure too, how a fatigue ends is said; a wave's Push or Pull is its own action, a green man's Absorb Magic the hit's", async () => {
    const { riderLeft } = await from("spellsaves.mjs"),
      last = () => game.messages.contents.map(m => riderLeft(m)).filter(Boolean).at(-1).left.join(" | ");
    await strike(striker("Radiant Blow"), being({ saves: [1] }));
    await idle();
    assert.match(last(), /The creature can't use any teleportation effects for 1 minute\./);
    assert.doesNotMatch(last(), /permanently|When a creature is hit/);
    await strike(striker("Radiant Blow"), being({ saves: [0] }));
    await idle();
    assert.match(last(), /The creature can't use any teleportation effects for 1 minute\. The creature is also permanently Blinded\./);
    const b = being({ saves: [1] });
    await strike(striker("Withering Touch"), b);
    await idle();
    assert.ok(b.hasCondition("fatigued"));
    assert.match(last(), /This fatigue ends when the creature drinks/);
    /* a failure named in the middle of a sentence is never cut out of it: the whole text is said */
    const mid = striker("Radiant Blow");
    for (const i of mid.items.values())
      i.system.description.value =
        "<p>A creature hit must attempt a @Check[will|dc:20] save, being marked on a failure or doomed on a critical failure. On a critical failure, the creature is also permanently Blinded.</p>";
    await strike(mid, being({ saves: [1] }));
    await idle();
    assert.match(last(), /must attempt a .* save, being marked on a failure or doomed/);
    const left = async name => {
      const hit = await strike(striker(name), being({ saves: [1] }), 2, "strikeHit"),
        r = await RD.strikeHit({ card: hit, degree: 2, dealt: true });
      await idle();
      return r?.left?.map(l => l.name) ?? [];
    };
    assert.deepEqual(await left("Push or Pull 10 feet"), []);
    assert.deepEqual(await left("Absorb Magic"), ["Absorb Magic"]);
  });

  await check("rd-13 a time that is rolled (1d4 rounds) is rolled once for the creature, and the condition goes on for it", async () => {
    const L = await from("spellsavelogic.mjs");
    let rolls = 0;
    const t = { dice: "1d4", value: null, unit: "rounds" },
      out = await L.rolledTimes([{ slug: "a", duration: t }, { slug: "b", duration: t }, { slug: "c" }], async () => (rolls++, 3));
    assert.deepEqual([rolls, out.map(c => c.duration?.value)], [1, [3, 3, undefined]]);
  });

  await check("rd-10 a player's Save pressed twice at once counts once; the ask card deleted; the asking breaking is said to the caller", async () => {
    const h = being({ type: "character", name: "Hero", saves: [1, 1] });
    await strike(striker("Grotesque Gift"), h);
    const [card] = asks(h);
    await Promise.all([RD.rollRider(h, card), RD.rollRider(h, card)]);
    await idle();
    assert.equal(h.itemTypes.condition.length, 1);
    const m = striker("Deafening Blow"),
      a = being(),
      hit = await strike(m, a, 2, "strikeHit"),
      make = ChatMessage.implementation.create;
    ChatMessage.implementation.create = async () => {
      throw new Error("no");
    };
    const got = await RD.strikeHit({ card: hit, degree: 2, dealt: true });
    ChatMessage.implementation.create = make;
    assert.equal(got, null);
  });

  await check("rd-11 an elite creature's bite and venom ask 2 higher, a weak one's 2 lower", async () => {
    const got = [];
    for (const how of [{}, { isElite: true }, { isWeak: true }]) {
      const a = being({ saves: [2, 2] }),
        m = striker("Viper Venom", "Deafening Blow");
      Object.assign(m, how);
      await strike(m, a);
      got.push(a.rolled.map(r => r.dc));
    }
    assert.deepEqual(got[1], got[0].map(d => d + 2));
    assert.deepEqual(got[2], got[0].map(d => d - 2));
    assert.equal(got[0].length, 2);
  });

  await check("rd-18 every save this module asks for names its source's traits both ways PF2e's rules look for them (TF-24)", async () => {
    const TR = await from("triggers.mjs"),
      kind = { stat: null, roll: o => o },
      actor = { uuid: "Actor.brave", name: "Brave", hasPlayerOwner: true, saves: { fortitude: kind, will: kind } },
      src = w.know({ uuid: "Item.scare", type: "spell", name: "Scare", slug: "scare", actor: null, system: { traits: { value: ["emotion", "fear"] } } }),
      both = (o, ...ts) => ts.every(t => o.extraRollOptions.includes(t) && o.extraRollOptions.includes(`item:trait:${t}`));
    w.know(actor);
    const effect = { id: "e1", type: "effect", flags: { [ID]: { affliction: { stage: 1, seq: 2, dc: 17, stat: "fortitude", source: "Venom", traits: ["poison"], stages: [{}] } } } },
      cond = how => ({ id: "c1", slug: how === "retch" ? "sickened" : "stupefied", name: "Stupefied", flags: { [ID]: { dc: { dc: 18, stat: "will", how, origin: src.uuid } } } }),
      card = flags => ({ id: "m1", flags: { [ID]: flags } });
    const rider = await RD.rollRider(actor, card({ riderCard: { stat: "will", dc: 18, ability: src.uuid } })),
      first = await AF.rollExposure(actor, card({ afflictCard: { kind: "exposed", stat: "fortitude", dc: 17, ability: src.uuid } })),
      stage = await AF.rollStageSave(actor, effect),
      burst = await TR.rollTriggerSave(card({ trigger: { ability: "Burst", traits: ["emotion", "fear"], parts: [{ save: { stat: "will", dc: 18 } }], rows: [{ part: 0, state: "waiting", actor: actor.uuid }] } }), 0),
      retch = await DC.rollReduce(actor, cond("retch"));
    assert.deepEqual([both(rider, "emotion", "fear"), both(first, "emotion", "fear"), both(stage, "poison"), both(burst, "emotion", "fear")], [true, true, true, true]);
    assert.equal(retch.extraRollOptions.some(o => o.includes("fear")), false);
    /* a new save at the turn's end: against the same spell. Its card must stand in the log */
    const m = await ChatMessage.implementation.create({ flags: { [ID]: { dcCard: { kind: "retry", item: "c1", slug: "stupefied", actor: actor.uuid } } } }),
      again = await DC.rollReduce(actor, cond("end"), "end", m.id);
    assert.equal(both(again, "emotion", "fear"), true);
  });

  if (failed.length) throw new Error(`${failed.length} failed\n${failed.join("\n")}`);
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const other = process.argv[2] ? pathToFileURL(`${process.argv[2].replace(/\/$/, "")}/`).href : undefined;
  riderTests(other).then(
    n => {
      console.log(`riders: ${n} checks passed`);
      process.exit(0);
    },
    e => {
      console.error(e.message);
      process.exit(1);
    }
  );
}
