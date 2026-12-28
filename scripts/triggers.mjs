/* Abilities that fire when their creature takes damage (0.12.0, cm-8; Rhea, 2026-12-04: "whenever it takes damage" abilities, like a
   festrog's Diseased Pustules, are this module's, for every creature, whoever plays it). PF2e's damage-taken card says a creature took
   damage; the page that applied it writes what it dealt (types, a critical) onto that card; the active GM's page reads the creature's
   passive abilities and fires each one the blow sets off: a splash on everyone in reach (one damage roll, a basic save each: a Save
   button for a creature a player owns, rolled at once for any other, damage by degree), a creature effect, condition or persistent
   damage on itself. Whatever it can't do goes to the GMs as a reminder with the ability's text. Every card has the GM's Undo. */
import { ID, applyEffect, restoreCopies, nameHidden } from "./effect.mjs";
import {
  askUndo,
  button as cardButton,
  damageCardAfter,
  damageRollClass,
  docSync,
  esc,
  drainCount,
  giveBack,
  isActiveGM,
  later,
  tokenOf,
  undoFor,
  undoOnce,
  sameTroop,
  oncePerTroop,
  takeDamageBack,
  damageKept,
} from "./shared.mjs";
import { readAbilities, setsOff, dealtFromOptions, basicMultiplier, triggerWords, wordsOf, takenTypes } from "./triggerlogic.mjs";
import { traitOptions } from "./dclogic.mjs";
import { feetBetween, spaceOf, wallWords } from "./logic.mjs";
import { lineOfEffect } from "./buffs.mjs";
import { CRITICAL, damageWords } from "./dyinglogic.mjs";
import { degreeOf } from "./afterlogic.mjs";
import { putTimed } from "./timers.mjs";
import { gainPlain } from "./sources.mjs";

export const triggersOn = () => {
  try {
    return game.settings.get(ID, "damageAbilities");
  } catch {
    return false;
  }
};
const isDead = actor => !!actor?.isDead || (actor?.hitPoints?.value === 0 && actor?.hasCondition?.("dead"));
/* PF2e's playersCanSeeName is false for every NPC token unless its name rule is on (traps; dying.mjs 0.9.0): found live in 0.12.0's test build */
const secretName = t => nameHidden(t);
const gms = () => game.users.filter(u => u.isGM).map(u => u.id);
const MAX_DEPTH = 2; /* a splash that sets off another creature's ability may set off one more, no further */

/* ---------- what a blow dealt, written by the page that applied it ---------- */
/** Each applyDamage under way on this page, by the uuid of the creature taking it: [{ dealt }]. */
const applying = new Map();

/** What a damage roll deals now (persistent damage that only starts isn't taken yet; the end-of-turn roll of it is). */
export function dealtOf(damage, { outcome = null, rollOptions = null, item = null } = {}) {
  const types = new Set(),
    perType = {};
  let total = 0,
    fresh = false;
  if (typeof damage === "number") {
    fresh = true;
    if (damage > 0) {
      types.add("untyped");
      perType.untyped = damage;
      total = damage;
    }
  }
  for (const i of damage?.instances ?? []) {
    if (i.persistent && !i.options?.evaluatePersistent) continue;
    const v = Number(i.total) || 0;
    if (v <= 0) continue;
    if (!i.persistent) fresh = true;
    types.add(i.type);
    perType[i.type] = (perType[i.type] ?? 0) + v;
    total += v;
  }
  const opts = rollOptions instanceof Set ? [...rollOptions] : Array.isArray(rollOptions) ? rollOptions : [];
  const traits = new Set([...opts.filter(o => o.startsWith("item:trait:")).map(o => o.slice(11)), ...(item?.system?.traits?.value ?? [])]);
  const crit = outcome === "criticalSuccess" || opts.includes("check:outcome:critical-success") || damage?.options?.degreeOfSuccess === 3;
  const attack =
    opts.includes("action:strike") || opts.some(o => o === "attack" || o.startsWith("item:type:weapon") || o.startsWith("item:type:melee"));
  /* 0.14.4: the materials too (cold iron, silver switch a regeneration off) */
  const materials = [...new Set((damage?.instances ?? []).filter(i => i.materials && types.has(i.type)).flatMap(i => [...i.materials]))];
  /* 0.14.4: persistent: true when all of it is the end-of-turn roll of persistent damage */
  return { types: [...types], perType, total, crit, traits: [...traits], materials, attack, persistent: total > 0 && !fresh };
}

async function applyDamageWrap(wrapped, params = {}, ...rest) {
  const uuid = this?.uuid,
    list = uuid ? (applying.get(uuid) ?? []) : null;
  let entry = null;
  try {
    /* review 0.12.0, 3: the types it really takes, after its immunities and resistances */
    const iwr = {
      immunities: (this?.attributes?.immunities ?? []).map(i => i.type),
      resistances: (this?.attributes?.resistances ?? []).map(r => ({ type: r.type, value: r.value })),
    };
    entry = { dealt: takenTypes(dealtOf(params?.damage, params ?? {}), iwr) };
  } catch (e) {
    console.warn(`${ID} | damage read`, e);
  }
  if (list && entry) {
    list.push(entry);
    applying.set(uuid, list);
  }
  try {
    return await wrapped(params, ...rest);
  } finally {
    if (list && entry) {
      const i = list.indexOf(entry);
      if (i >= 0) list.splice(i, 1);
      if (!list.length) applying.delete(uuid);
    }
  }
}

/** PF2e's applyDamage, wrapped on every page (it runs where the damage is applied): libWrapper when it is on, otherwise a plain wrap.
    outer: a wrap to put round this one (Mirror Image's, which may skip the damage). Both go in as one, since libWrapper takes a single
    wrapper of a function from each module, and MIXED, since a WRAPPER must always call on (0.14.5). */
export function wrapApplyDamage(outer = null) {
  const path = "CONFIG.Actor.documentClass.prototype.applyDamage";
  const wrap = outer
    ? function (wrapped, ...args) {
        return outer.call(this, (...a) => applyDamageWrap.call(this, wrapped, ...a), ...args);
      }
    : applyDamageWrap;
  if (globalThis.libWrapper) {
    try {
      libWrapper.register(ID, path, wrap, outer ? "MIXED" : "WRAPPER");
      return "libWrapper";
    } catch (e) {
      console.warn(`${ID} | libWrapper`, e);
    }
  }
  const proto = CONFIG.Actor.documentClass?.prototype;
  if (!proto?.applyDamage || proto.applyDamage[`${ID}Wrapped`]) return null;
  const orig = proto.applyDamage;
  proto.applyDamage = function (...args) {
    return wrap.call(this, (...a) => orig.apply(this, a), ...args);
  };
  proto.applyDamage[`${ID}Wrapped`] = true;
  return "plain";
}

/** The creatures whose next damage-taken card on this page goes to the GMs only (a hidden creature's splash damage, review 0.12.0, 6). */
const hideFor = new Set();

/** preCreateChatMessage on the page making the card: a damage-taken card gets what its blow dealt. */
export function stampDealt(message, data) {
  const pf2e = data?.flags?.pf2e ?? message?.flags?.pf2e;
  if (pf2e?.context?.type !== "damage-taken") return;
  const uuid = pf2e.appliedDamage?.uuid ?? ChatMessage.implementation.getSpeakerActor?.(data?.speaker ?? message.speaker)?.uuid;
  if (uuid && hideFor.has(uuid)) message.updateSource({ whisper: gms() });
  const list = uuid ? applying.get(uuid) : null,
    entry = list?.findLast?.(e => !e.used);
  if (!entry) return;
  entry.used = true;
  message.updateSource({ [`flags.${ID}.dealt`]: entry.dealt });
}

/* ---------- the abilities ---------- */
/** A creature's passive abilities that fire on damage: [{ item, reading }], one for each trigger an ability holds (0.14.4). */
export function abilitiesOf(actor) {
  const tok = tokenOf(actor),
    names = [actor?.name, tok?.name, actor?.prototypeToken?.name].filter(Boolean);
  const out = [];
  for (const item of actor?.itemTypes?.action ?? []) {
    try {
      const all = readAbilities({
        html: item.system?.description?.value,
        actionType: item.system?.actionType?.value,
        names,
        traits: item.system?.traits?.value ?? [],
        kinds: [...(actor.traits ?? [])],
      });
      for (const reading of all) out.push({ item, reading });
    } catch (e) {
      console.warn(`${ID} | ${item.name}`, e);
    }
  }
  return out;
}

/** The active GM's page: a damage-taken card. Fires each ability the blow sets off, once a card. */
export async function onDamageTaken(message) {
  if (!isActiveGM() || !triggersOn() || message.flags?.[ID]?.triggered) return null;
  const actor = message.actor;
  if (!actor?.isOfType?.("creature")) return null;
  const list = abilitiesOf(actor);
  if (!list.length) return null;
  const ctx = message.flags?.pf2e?.context ?? {},
    opts = ctx.options ?? [];
  if ((ctx.domains ?? []).includes("healing-received") || message.flags?.pf2e?.appliedDamage?.isHealing) return null;
  const depth = Number(opts.find(o => o.startsWith("acm:trigger-depth:"))?.split(":")[2]) || 0;
  if (depth >= MAX_DEPTH) return null;
  const fromItem = opts.find(o => o.startsWith("acm:trigger-item:"))?.slice("acm:trigger-item:".length) ?? null;
  const flat = foundry.utils.flattenObject(game.i18n.translations?.PF2E?.Actor?.ApplyDamage ?? {});
  const none = damageWords(message.content, { none: [flat.TakesNoDamage, flat.ShieldAbsorbsAll, flat.StartsTakingDamage] }) === "none";
  const stamp = message.flags?.[ID]?.dealt;
  /* 0.14.4: what the stamp doesn't say (an area, a spell, a melee weapon) is read from PF2e's own options on the card */
  const dealt = { ...dealtFromOptions(opts), ...(stamp ?? {}), none };
  if (fromItem) dealt.source = (await fromUuid(fromItem).catch(() => null))?.name ?? null;
  if (!stamp) dealt.total = (message.flags?.pf2e?.appliedDamage?.updates ?? []).reduce((a, u) => a + Math.max(0, Number(u.value) || 0), 0);
  /* review 0.12.0, 8: the token that took it, from the card (not whichever scene this page shows) */
  const sp = message.speaker ?? {},
    token = (sp.scene && sp.token ? game.scenes.get(sp.scene)?.tokens?.get(sp.token) : null) ?? tokenOf(actor);
  const origin = message.flags?.pf2e?.origin?.actor ? await fromUuid(message.flags.pf2e.origin.actor).catch(() => null) : null;
  dealt.enemy = origin ? origin.uuid !== actor.uuid && !(origin.isAllyOf?.(actor) ?? false) : null;
  const fire = [];
  for (const f of list) {
    const off = f.item.uuid !== fromItem && setsOff(f.reading.trigger, dealt);
    /* 0.14.4: "ask": only the GM can tell (what a weapon is made of), so nothing goes on by itself */
    if (!off) continue;
    const by = message.flags?.pf2e?.origin?.uuid ?? null,
      one = off === "ask" ? { ...f, reading: { ...f.reading, auto: [], gm: true }, asked: by } : f;
    /* 0.14.4: once an ability and weapon, not at every hit */
    if (
      by &&
      one.asked &&
      game.messages.contents.some(
        m => m.flags?.[ID]?.trigger?.asked === by && m.flags[ID].trigger.item === f.item.uuid && m.flags[ID].trigger.actor === actor.uuid
      )
    )
      continue;
    /* and one reminder a blow: a second reading of the same ability that puts nothing on says nothing new */
    if (!one.reading.auto.length && fire.some(x => x.item.id === f.item.id)) continue;
    fire.push(one);
  }
  if (!fire.length) return null;
  await message.update({ [`flags.${ID}.triggered`]: [...new Set(fire.map(f => f.item.id))] });
  const out = [];
  for (const f of fire) {
    try {
      out.push(await fireAbility(actor, f.item, f.reading, { from: message, dealt, depth, token, origin, asked: f.asked }));
    } catch (e) {
      console.error(`${ID} | ${f.item.name}`, e);
    }
  }
  return out;
}

/** The answers of an effect's ChoiceSets whose choices are damage types, when the blow dealt just one of them: { rule index: type }. */
async function typeAnswers(uuid, dealt) {
  const out = {},
    src = await fromUuid(uuid).catch(() => null);
  (src?.system?.rules ?? []).forEach((r, i) => {
    if (r.key !== "ChoiceSet" || !Array.isArray(r.choices)) return;
    const fit = r.choices.map(c => c.value).filter(v => (dealt?.types ?? []).includes(v));
    if (fit.length === 1) out[i] = fit[0];
  });
  return out;
}

const tookWords = dealt => ((dealt?.types ?? []).length ? dealt.types.join(" and ") : "");

/** Fire one ability: the card first (saves point at it), then the splash's saves and what goes on the creature itself. */
export async function fireAbility(
  actor,
  item,
  reading,
  { from = null, dealt = null, depth = 0, token: tok = null, origin = null, asked = null } = {}
) {
  const token = tok ?? tokenOf(actor),
    scene = token?.parent ?? null,
    name = token?.name ?? actor.name,
    hidden = !!token?.hidden;
  const parts = [],
    rows = [],
    done = [],
    undo = { made: [], conds: [], old: [] };
  let gmLeft = reading.gm,
    walls = true;
  const walled = new Map(); /* 0.14.12: in reach, but wholly behind a wall */
  /* an elite creature's ability: DC +2 and damage +2; a weak one's -2 (as PF2e's own inline links show them, seen live 2026-12-04) */
  const adj = actor.isElite ? 2 : actor.isWeak ? -2 : 0;
  for (const [pi, p0] of reading.auto.entries()) {
    if (p0.kind !== "splash") continue;
    const p = adj
      ? {
          ...p0,
          save: { ...p0.save, dc: p0.save.dc + adj },
          damage: p0.damage.map((d, i) => (i ? d : { ...d, formula: `${d.formula} ${adj > 0 ? "+" : "-"} ${Math.abs(adj)}` })),
        }
      : p0;
    const f =
      p.damage.length > 1
        ? `{${p.damage.map(d => `(${d.formula})[${d.type}]`).join(",")}}`
        : `(${p.damage[0].formula})[${p.damage[0].type}]`;
    /* review 0.12.0, 12: the creature's roll data; a formula that won't roll leaves the splash to the GM, with the card still posted */
    let roll = null;
    try {
      roll = await new (damageRollClass() ?? Roll)(f, actor.getRollData?.() ?? {}).evaluate();
    } catch (e) {
      console.error(`${ID} | ${item.name} damage`, e);
      gmLeft = true;
      continue;
    }
    parts.push({ ...p, total: roll.total, roll: roll.toJSON(), at: pi });
    if (!scene || !token) continue;
    const grid = scene.grid?.size ?? 100,
      feet = scene.grid?.distance ?? 5,
      here = spaceOf(token, grid);
    if (p.reach > 5 && canvas?.scene?.id !== scene.id) walls = false;
    const mine = []; /* a troop is splashed once, and never by its own */
    for (const t of scene.tokens.contents) {
      if (
        (sameTroop(t, token) && !(p.self && t.id === token.id)) ||
        mine.some(x => sameTroop(x, t)) ||
        !t.actor?.isOfType?.("creature") ||
        isDead(t.actor)
      )
        continue;
      if (feetBetween(here, spaceOf(t, grid), feet) > p.reach) continue;
      if (p.reach > 5 && !lineOfEffect(scene, token, t)) {
        walled.set(t.id, t);
        continue;
      }
      mine.push(t);
      rows.push({
        token: t.uuid,
        actor: t.actor.uuid,
        name: t.name,
        secret: secretName(t),
        hidden: !!t.hidden,
        part: parts.length - 1,
        state: "waiting",
        degree: null,
        amount: null,
        card: null,
        /* a hidden creature's splash is rolled for everyone (a player's button would show it) */
        player: !!t.actor.hasPlayerOwner && !hidden && !t.hidden,
      });
    }
  }
  const struck = rows.map(r => r.token),
    behind = oncePerTroop([...walled.values()].filter(t => !scene.tokens.contents.some(x => struck.includes(x.uuid) && (x.uuid === t.uuid || sameTroop(t, x)))));
  if (behind.length) done.push(`(GM) ${wallWords(behind.map(t => t.name))}`);
  if (!walls) done.push("(GM) Walls weren't checked: the scene isn't open on the GM's page.");
  const gmOnly = hidden || !reading.auto.length;
  const c = {
    actor: actor.uuid,
    token: token?.uuid ?? null,
    item: item.uuid,
    ability: item.name,
    name,
    secret: secretName(token),
    hidden,
    took: tookWords(dealt),
    from: from?.id ?? null,
    depth,
    traits: item.system?.traits?.value ?? [],
    ...(asked ? { asked } : {}),
    parts,
    rows,
    done,
    gm: gmLeft,
    text: gmLeft ? wordsOf(item.system?.description?.value) : "",
    undo,
    undone: false,
    at: Date.now(),
  };
  const card = await ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor, token }),
    content: `<p><strong>${esc(item.name)}</strong></p>`,
    ...(gmOnly ? { whisper: gms() } : {}),
    flags: { [ID]: { handled: true, trigger: c } },
  });
  if (!card) return null;
  /* on itself */
  for (const p of reading.auto) {
    try {
      if (p.kind === "effect") {
        /* 0.14.4: the creature is the effect's origin (Fed by Metal reads its bonus from there, and "until the end of its next turn" is its
           own); an effect that asks for a damage type takes the one that set it off (Protean Anatomy) */
        const r = await applyEffect(actor, p.uuid, {
          caster: actor,
          token,
          self: true,
          cast: card.id,
          selections: await typeAnswers(p.uuid, dealt),
        });
        if (r.effect) undo.made.push(r.effect.id);
        if (r.old?.length) undo.old.push(...r.old); /* review 0.12.0, 5: a renewed effect's earlier copy comes back on Undo */
        const what =
          r.effect?.name?.replace(/^(?:Spell )?Effect:\s*/i, "") || (p.name === "its effect" ? `the effect of ${item.name}` : p.name);
        done.push(
          r.state === "on" || r.state === "renewed"
            ? `${name} gets ${what}.`
            : r.state === "already"
              ? `${name} already has ${what}.`
              : `${what}: for the GM to put on (${r.state}).`
        );
      } else if (p.kind === "condition") {
        const word = `${p.slug}${p.value ? ` ${p.value}` : ""}`;
        if (p.duration) {
          /* 0.14.3: "for N rounds" counts on the turns of whoever set it off (the damage's origin, else the creature whose turn it is), so
             "slowed 1 for 1 round" from a blow is still there on its own next turn; "until the end of its next turn" is its own */
          const by = p.duration.expiry === "turn-end" ? null : origin?.combatant ? origin : (game.combat?.combatant?.actor ?? null);
          const { out: eff, took } = await drainCount(actor, () =>
            putTimed(actor, {
              slug: p.slug,
              value: p.value ?? 1,
              duration: p.duration,
              origin: by && by.uuid !== actor.uuid ? by : null,
              rules: p.value == null ? { whole: true } : null,
              hidden,
              source: item.name,
              label: item.name,
            })
          );
          undo.took = (undo.took ?? 0) + took;
          if (eff) {
            undo.made.push(eff.id);
            done.push(`${name} is ${word} for ${p.duration.value} ${p.duration.unit.replace(/s$/, p.duration.value === 1 ? "" : "s")}.`);
          }
        } else {
          /* 0.14.3: a copy that ends by itself is no reason to skip this one, and the value is the one that arrived */
          const { out: got, took } = await drainCount(actor, () =>
            gainPlain(actor, p.slug, p.value ?? null, { source: { [`flags.${ID}.trigger`]: card.id } })
          );
          undo.took = (undo.took ?? 0) + took; /* 0.14.4: the hit points drained took, for the Undo */
          if (got.state === "already") {
            done.push(`${name} is already ${p.value ? `${p.slug} ${got.to}` : p.slug}.`);
            continue;
          }
          if (got.state === "kept") {
            done.push(`${name} doesn't become ${p.slug}: its own ability keeps it off.`);
            continue;
          }
          if (got.state === "made") undo.made.push(got.id);
          else undo.conds.push({ id: got.id, slug: p.slug, was: got.from, to: got.to });
          done.push(`${name} is ${p.slug}${p.value ? ` ${got.to}` : ""}.`);
        }
      } else if (p.kind === "persistent") {
        const cond = game.pf2e.ConditionManager.getCondition("persistent-damage");
        if (!cond) continue;
        /* 0.14.4 (Flammable): burning already, or its own burning is what hurt it: not a second fire */
        const same = (actor.itemTypes?.condition ?? []).some(
          x => x.slug === "persistent-damage" && x.system?.persistent?.damageType === p.type && x.system.persistent.formula === p.formula
        );
        if (same || (dealt?.persistent && dealt.types?.includes(p.type))) {
          done.push(`${name} already takes persistent ${p.type} damage.`);
          continue;
        }
        cond.updateSource({ system: { persistent: { formula: p.formula, damageType: p.type, dc: 15 } }, [`flags.${ID}.trigger`]: card.id });
        const [made] = await actor.createEmbeddedDocuments("Item", [cond.toObject()]);
        if (made) {
          undo.made.push(made.id);
          done.push(`${name} takes ${p.formula} persistent ${p.type} damage.`);
        }
      }
    } catch (e) {
      console.error(`${ID} | ${item.name}`, e);
      done.push(`${item.name}: part of it failed; the GM applies it.`);
    }
  }
  await card.update({ [`flags.${ID}.trigger.done`]: done, [`flags.${ID}.trigger.undo`]: undo });
  /* the splash: any creature no player owns saves at once, privately; a player's creature gets the Save button */
  for (const [i, r] of rows.entries())
    if (!r.player) await rollTriggerSave(card, i, { auto: true }).catch(e => console.error(`${ID} | save`, e));
  return card.id;
}

/** Roll one row's basic save on this page (a button, or at once for the GM's creatures). */
export async function rollTriggerSave(card, i, { auto = false } = {}) {
  const c = card?.flags?.[ID]?.trigger,
    r = c?.rows?.[i];
  if (!r || c.undone || r.state !== "waiting") return null;
  const p = c.parts[r.part],
    doc = await fromUuid(r.token).catch(() => null),
    actor = doc?.actor ?? (await fromUuid(r.actor).catch(() => null));
  const save = actor?.saves?.[p.save.stat];
  if (!save) return null;
  return save.roll({
    dc: { value: p.save.dc },
    label: `${c.ability}: basic ${p.save.stat.charAt(0).toUpperCase()}${p.save.stat.slice(1)} save`,
    extraRollOptions: [`acm:trigger:${card.id}:${i}`, "area-effect", ...(p.options ?? []), ...traitOptions(c.traits)],
    ...(auto ? { skipDialog: true } : {}),
    /* review 0.12.0, 6: a hidden creature's save, or one against a hidden creature's ability, stays with the GMs */
    ...(auto || r.hidden || c.hidden ? { messageMode: actor.hasPlayerOwner && !r.hidden && !c.hidden ? "public" : "gm" } : {}),
  });
}

/** The active GM's page: a save card made by a row's roll. Damage by degree; a hero point's reroll takes the first result back. */
export async function onTriggerSave(message) {
  const ctx = message.flags?.pf2e?.context,
    opt = (ctx?.options ?? []).find(o => o.startsWith("acm:trigger:"));
  if (!opt || !isActiveGM()) return null;
  const [, , cardId, idx] = opt.split(":"),
    card = game.messages.get(cardId),
    c = card?.flags?.[ID]?.trigger;
  const rows = foundry.utils.deepClone(c?.rows ?? []),
    r = rows[Number(idx)];
  if (
    !r ||
    c.undone ||
    (message.actor?.uuid !== r.actor && message.actor?.uuid !== (await fromUuid(r.token).catch(() => null))?.actor?.uuid)
  )
    return null;
  if (!message.author?.isGM && !message.actor?.testUserPermission?.(message.author, "OWNER"))
    return null; /* code review CMS-3 (0.13.4): rolled by its owner or a GM, as counteract checks */
  if (r.state === "saved" && !ctx.isReroll) return null;
  const doc = await fromUuid(r.token).catch(() => null),
    target = doc?.actor;
  if (!target) return null;
  const DR = damageRollClass();
  if (!DR) return null; /* code review CM-6 (0.13.5): no class, no throw inside the queue (warned once) */
  if (r.card) await revert([r]);
  const degree = degreeOf(ctx.outcome),
    mult = basicMultiplier(degree),
    p = c.parts[r.part];
  const roll = DR.fromData(p.roll),
    dmg = mult === 1 ? roll : roll.alter(mult, 0);
  r.state = "saved";
  r.degree = degree;
  r.amount = mult ? dmg.total : 0;
  r.card = null;
  if (mult) {
    try {
      const before = new Set(game.messages.contents.slice(-20).map(m => m.id));
      if (r.hidden) hideFor.add(target.uuid);
      /* live test 0.12.0: an immune festrog's row said "2 damage" when it took none; the row says what it really lost */
      const hpNow = () => (target.hitPoints?.value ?? 0) + (target.hitPoints?.temp ?? 0),
        hp0 = hpNow();
      try {
        await target.applyDamage({
          damage: dmg,
          token: doc,
          rollOptions: new Set([
            "area-damage",
            ...c.traits,
            ...c.traits.map(t => `item:trait:${t}`),
            `acm:trigger-depth:${(c.depth ?? 0) + 1}`,
            `acm:trigger-item:${c.item}`,
            ...(degree === 0 ? [CRITICAL] : []),
          ]),
        });
      } finally {
        hideFor.delete(target.uuid);
      }
      const made = damageCardAfter(before, target);
      r.card = made?.id ?? null;
      r.kept = damageKept(made);
      const lost = Math.max(0, hp0 - hpNow());
      r.amount = lost && hpNow() <= 0 ? Math.max(lost, dmg.total) : lost; /* HP stops at 0 */
    } catch (e) {
      console.error(`${ID} | splash damage`, e);
      r.state = "error";
    }
  }
  await card.update({ [`flags.${ID}.trigger.rows`]: rows });
  return r;
}

/** PF2e's own damage Undo for damage-taken cards. */
async function revert(rows) {
  for (const r of rows) {
    const applied = game.messages.get(r.card)?.flags?.pf2e?.appliedDamage ?? r.kept;
    await takeDamageBack(applied ? docSync(applied.uuid) : null, r.card, r.kept);
  }
}

/** The GM's Undo: the splash's damage taken back, and what went on the creature itself removed or put back. */
export async function undoTrigger(message) {
  return undoOnce(message, "trigger", async c => {
    /* code review CM-2 (0.13.5): the one Undo */
    await revert(c.rows.filter(r => r.card));
    const doc = await fromUuid(c.actor).catch(() => null),
      actor = doc?.actor ?? doc;
    if (actor) {
      const gone = (c.undo?.made ?? []).filter(id => actor.items.has(id));
      if (gone.length) await actor.deleteEmbeddedDocuments("Item", gone);
      const back = (c.undo?.old ?? []).filter(d => !actor.items.has(d._id));
      if (back.length) await restoreCopies(actor, back);
      for (const k of c.undo?.conds ?? []) {
        const it = actor.items.get(k.id);
        /* 0.14.11: only while it is still as this put it: lowered or raised since, it is left alone */
        const v = Number(it?.value ?? it?.system?.value?.value ?? 0);
        if (it && k.was != null && (k.to != null ? v === k.to : v > k.was))
          await game.pf2e.ConditionManager.updateConditionValue(it.id, actor, k.was);
      }
      await giveBack(actor, c.undo?.took ?? 0);
    }
  });
}
undoFor("trigger", undoTrigger);

/* ---------- drawing ---------- */
const showDC = () => {
  if (game.user.isGM) return true;
  try {
    return !!game.settings.get("pf2e", "metagame_showDC");
  } catch {
    return false;
  }
};

export function renderTrigger(message, html) {
  const c = message?.flags?.[ID]?.trigger;
  if (!c || !html?.querySelector) return;
  const content = html.querySelector(".message-content");
  if (!content) return;
  content.querySelectorAll(".acm-trigger").forEach(n => n.remove());
  const box = document.createElement("div");
  box.className = "acm-trigger";
  const gm = game.user.isGM;
  const shown = gm
    ? c
    : {
        ...c,
        name: c.secret ? "A creature" : c.name,
        rows: c.rows.map(r => (r.secret ? { ...r, name: "a creature" } : r)),
      }; /* review 0.12.0, 7 */
  for (const w of triggerWords(shown, { gm, showDC: showDC() })) {
    const p = document.createElement("p");
    p.style.margin = "2px 0";
    p.textContent = w;
    box.append(p);
  }
  if (gm && c.gm && c.text) {
    const d = document.createElement("details"),
      s = document.createElement("summary");
    s.textContent = "Ability text";
    d.append(s);
    const p = document.createElement("p");
    p.textContent = c.text;
    d.append(p);
    box.append(d);
  }
  const button = (label, title, fn) => cardButton(label, fn, { title, again: true, what: "trigger" });
  if (!c.undone)
    for (const [i, r] of c.rows.entries()) {
      if (r.state !== "waiting" || (r.hidden && !gm)) continue;
      const doc = docSync(r.token),
        actor = doc?.actor ?? docSync(r.actor);
      if (!actor || !(gm || actor.isOwner)) continue;
      const p = c.parts[r.part];
      box.append(button(`Save: ${r.name}`, `Basic ${p.save.stat} save`, () => rollTriggerSave(message, i)));
    }
  if (gm && !c.undone && (c.rows.some(r => r.card) || c.undo?.made?.length || c.undo?.conds?.length))
    box.append(button("Undo", "Take back what this did", () => askUndo(message, "trigger")));
  content.append(box);
}

/* ---------- hooks ---------- */
export function triggerHooks() {
  Hooks.on("createChatMessage", message => {
    if (!isActiveGM() || !triggersOn()) return;
    const type = message.flags?.pf2e?.context?.type;
    if (type === "damage-taken") later(() => onDamageTaken(message));
    else if (type === "saving-throw" && (message.flags.pf2e.context.options ?? []).some(o => o.startsWith("acm:trigger:")))
      later(() => onTriggerSave(message));
  });
}
