/* Lowering by feats, actions and items, and what a creature's own abilities do to conditions as they arrive (0.13.0, cm-9):
   B5 reduced as it arrives (Bravery), B6 a flat check when it would arrive (Evade Doom), D5 a feat, action or consumable that lowers
   when used (Coin of Comfort, Face Your Fears), turn-end auras (Aura of Courage lowers allies' frightened; Aura of Despair holds
   enemies' at 1), and spells whose enemies in the area gain a condition with a floor (Dirge of Doom, Spiral of Horrors). Everything
   lowers through the source record's one path. Automatic work runs on the active GM's page; B5 runs on the page that makes the
   condition, before it is made. */
import { ID, nameHidden } from "./effect.mjs";
import { actorsOfTurn } from "./turns.mjs";
import {
  askActiveGM,
  button as cardButton,
  askUndo,
  docSync,
  esc,
  isActiveGM,
  later,
  onAsk,
  tokenOf,
  trusted,
  undoFor,
  undoOnce,
  tellAsker,
  oncePerTroop,
  sameTroop,
} from "./shared.mjs";
import { isCastCard, feetBetween, spaceOf, isEmanation } from "./logic.mjs";
import { ownedElsewhere } from "./buffs.mjs";
import { readOnGain, readWouldGain, readTurnAura, readUse, lowerWords, readInstead } from "./lowerlogic.mjs";
import { putTimed } from "./timers.mjs";
import { readHolds, sentences } from "./sourcelogic.mjs";
import {
  lowerCondition,
  turnEndTime,
  restoreLowered,
  addHolds,
  dropHolds,
  runningOf,
  recordRunning,
  copiesOf,
  gainPlain,
} from "./sources.mjs";
import { counteractSlugs } from "./counteract.mjs";
import { MAGIC } from "./commonlogic.mjs";
import { CARD_LINE } from "./ui.mjs";

export const loweringOn = () => {
  try {
    return game.settings.get(ID, "lowering");
  } catch {
    return false;
  }
};
const isDead = actor => !!actor?.isDead || (actor?.hitPoints?.value === 0 && actor?.hasCondition?.("dead"));
const enemyOf = (a, b) => (typeof a?.isEnemyOf === "function" ? a.isEnemyOf(b) : !a?.isAllyOf?.(b) && a !== b);

/* ---------- a creature's own texts ---------- */

/** The spells running from this creature that the clock hasn't ended. */
const liveRunning = actor => runningOf(actor).filter(r => !(Number.isFinite(r.seconds) && game.time.worldTime - r.at >= r.seconds));
/** The texts of a creature's own abilities that act on its conditions: passive feats and actions, effects on it (with the spell or
    feat that gave each), invested or worn items, and its own running spells on itself (Veil of Confidence). [{ name, text }] */
function ownTexts(actor) {
  const out = [];
  for (const i of actor?.items ?? []) {
    if (["feat", "action"].includes(i.type) && (i.system?.actionType?.value ?? "passive") === "passive")
      out.push({ name: i.name, text: i.system?.description?.value ?? "" });
    else if (i.type === "effect" && !i.flags?.[ID]?.timed && !i.flags?.[ID]?.affliction) {
      const o = i.system?.context?.origin?.item ? docSync(i.system.context.origin.item) : null;
      out.push({ name: i.name, text: `${i.system?.description?.value ?? ""} ${o?.system?.description?.value ?? ""}` });
    } else if (i.isOfType?.("physical") && i.isInvested === true) out.push({ name: i.name, text: i.system?.description?.value ?? "" });
  }
  for (const r of liveRunning(actor)) {
    if ((r.targets ?? []).length && !(r.targets.length === 1 && r.targets[0] === r.token)) continue; /* only a spell on its caster itself */
    const s = r.uuid ? docSync(r.uuid) : null;
    if (s) out.push({ name: s.name, text: s.system?.description?.value ?? "" });
  }
  return out;
}
const cache = new Map();
/** What a creature's own abilities say: { gains: [{ slug, by, min, avoid, name }], woulds: [...], auras: { lower, floor } with names }. */
export function ownRules(actor) {
  if (!actor) return { gains: [], woulds: [], auras: { lower: [], floor: [] }, insteads: [] };
  /* code review CM-11 (0.13.6): keyed on each item's last change (an edited description counts) and on the running spells still
     going, not on the world clock, which threw the cache away at every tick */
  const stamp = `${actor.items.map(i => `${i.id}:${i._stats?.modifiedTime ?? 0}`).join(",")}|${liveRunning(actor)
    .map(r => r.key ?? r.uuid)
    .join(",")}`;
  const hit = cache.get(actor.uuid);
  if (hit?.stamp === stamp) return hit.rules;
  const rules = { gains: [], woulds: [], auras: { lower: [], floor: [] }, insteads: [] };
  for (const { name, text } of ownTexts(actor)) {
    if (/\binstead\b/i.test(text)) rules.insteads.push(...readInstead(text).map(r => ({ ...r, name }))); /* 0.14.2 (part 3) */
    if (!/\b(?:reduc|flat|aura|decreas)/i.test(text)) continue;
    rules.gains.push(...readOnGain(text).map(r => ({ ...r, name })));
    rules.woulds.push(...readWouldGain(text).map(r => ({ ...r, name })));
    const a = readTurnAura(text);
    rules.auras.lower.push(...a.lower.map(r => ({ ...r, name })));
    rules.auras.floor.push(...a.floor.map(r => ({ ...r, name })));
  }
  /* 0.14.2 (part 3): a reaction whose trigger is gaining a condition and that becomes another instead (Commitment to Valor) */
  for (const i of actor.items)
    if (["feat", "action"].includes(i.type) && i.system?.actionType?.value === "reaction") {
      const text = i.system?.description?.value ?? "";
      if (/\binstead\b/i.test(text)) rules.insteads.push(...readInstead(text, { reaction: true }).map(r => ({ ...r, name: i.name })));
    }
  if (cache.size > 500) cache.clear(); /* code review CM-11: bounded */
  cache.set(actor.uuid, { stamp, rules });
  return rules;
}

/* ---------- B5: reduced as it arrives ---------- */

const raw = new Set();
/** Run a change that puts a condition back (an Undo) without reducing it as it arrives. */
export async function asRaw(actor, fn) {
  const k = actor?.uuid;
  raw.add(k);
  try {
    return await fn();
  } finally {
    raw.delete(k);
  }
}

/** The reduction a creature's own abilities give a condition as it arrives: { by, min, names } or null. Several abilities don't add
    up (each says "reduce it by 1"): the biggest one counts. */
function onGain(actor, slug) {
  const rules = ownRules(actor).gains.filter(r => r.slug === slug);
  if (!rules.length) return null;
  return {
    by: Math.max(...rules.map(r => r.by)),
    min: Math.max(...rules.map(r => r.min ?? 0)),
    names: [...new Set(rules.map(r => r.name))],
  };
}

/** A short card about a condition that arrived lower (or not at all): to the GMs and the creature's owners. */
function gainCard(actor, slug, from, to, names) {
  const tok = tokenOf(actor),
    name = tok?.name ?? actor.name;
  const whisper = game.users.filter(u => u.isGM || (!tok?.hidden && actor.testUserPermission?.(u, "OWNER"))).map(u => u.id);
  const what = to <= 0 ? `${name} doesn't become ${slug} (${from} reduced to 0)` : `${name}'s ${slug} ${from} arrives as ${slug} ${to}`;
  ChatMessage.implementation
    .create({
      speaker: ChatMessage.implementation.getSpeaker({ actor, token: tok }),
      whisper,
      content: `<p>${esc(names.join(", "))}: ${esc(what)}.</p>`,
      flags: { [ID]: { handled: true, gained: { actor: actor.uuid, slug, from, to, names } } },
    })
    .catch(e => console.warn(`${ID} | reduced on arrival`, e));
}

function preCreate(item, data, options, userId) {
  if (userId !== game.user.id || item.type !== "condition" || options?.[ID]?.raw) return;
  const actor = item.parent;
  if (!actor || raw.has(actor.uuid) || !loweringOn() || !item.system?.value?.isValued) return;
  const r = onGain(actor, item.slug);
  if (!r) return;
  const v = Number(item.system?.value?.value ?? 1) || 1,
    granted = !!(data?.flags?.pf2e?.grantedBy ?? item.flags?.pf2e?.grantedBy);
  let to = Math.max(r.min, v - r.by);
  if (granted) to = Math.max(1, to); /* an effect's grant can't be refused: it stays at 1 at least */
  if (to >= v) return;
  if (to <= 0) {
    gainCard(actor, item.slug, v, to, r.names);
    return false;
  } /* refused here: nothing else can make it fail */
  item.updateSource({ "system.value.value": to });
  laterCard(actor, item.slug, v, to, r.names);
}
/* code review CM-15 (0.13.6): the card for a condition that arrives lower waits for the write (createItem or updateItem on this
   page, matched by creature and condition within 10 seconds), so a write that fails posts nothing. Kept on this page, not in the
   operation's options (review 0.13.6, finding 2: whether those reach the hooks wasn't proved). */
const gainsDue = [];
function laterCard(actor, slug, from, to, names) {
  const t = Date.now();
  while (gainsDue.length && t - gainsDue[0].t > 10000) gainsDue.shift();
  gainsDue.push({ actor: actor.uuid, slug, from, to, names, t });
}
function gainWritten(item, userId) {
  if (userId !== game.user.id || item?.type !== "condition" || !gainsDue.length) return;
  const i = gainsDue.findIndex(g => g.actor === item.parent?.uuid && g.slug === item.slug && Date.now() - g.t < 10000);
  if (i < 0) return;
  const [g] = gainsDue.splice(i, 1);
  gainCard(item.parent, g.slug, g.from, g.to, g.names);
}
function preUpdate(item, changes, options, userId) {
  if (userId !== game.user.id || item.type !== "condition" || options?.[ID]?.raw || !item.system?.value?.isValued) return;
  const actor = item.parent;
  if (!actor || raw.has(actor.uuid) || !loweringOn()) return;
  const next = foundry.utils.getProperty(changes, "system.value.value"),
    old = Number(item.value ?? 0);
  if (!(Number(next) > old)) return;
  const r = onGain(actor, item.slug);
  if (!r) return;
  const to = Math.max(old, r.min, Number(next) - r.by);
  if (to >= Number(next)) return;
  foundry.utils.setProperty(changes, "system.value.value", to);
  /* already at that value: no write follows (Foundry sends no empty update), so the card goes now (review 0.13.6, finding 1) */
  if (to === old) gainCard(actor, item.slug, Number(next), to, r.names);
  else laterCard(actor, item.slug, Number(next), to, r.names);
}

/* ---------- B6: a flat check when it would arrive ---------- */

/** A condition was made on a creature with an ability that rolls a flat check against gaining it (active GM). */
export async function wouldGain(item) {
  if (!isActiveGM() || !loweringOn() || item?.type !== "condition") return null;
  const actor = item.actor;
  if (!actor || raw.has(actor.uuid) || !actor.items.has(item.id)) return null; /* review A5: gone meanwhile */
  const rule = ownRules(actor).woulds.find(w => w.slugs.includes(item.slug));
  if (!rule) return null;
  if (copiesOf(actor, item.slug).some(c => c.id !== item.id)) return null; /* it had it already: not "gaining" it */
  const roll = await new Roll("1d20").evaluate(),
    ok = roll.total >= rule.dc;
  const tok = tokenOf(actor),
    name = tok?.name ?? actor.name,
    value = item.value ?? null;
  let change = null;
  if (ok) {
    const c = copiesOf(actor, item.slug).find(x => x.id === item.id);
    if (rule.success === "reduce" && Number(value) > 1) {
      await item.update({ "system.value.value": Number(value) - 1 });
      change = { kind: "value", id: item.id, slug: item.slug, from: value, to: Number(value) - 1 };
    } else if (c?.kind === "timed") {
      change = { kind: "effect", kept: c.giver.toObject(), slug: item.slug, from: value };
      await actor.deleteEmbeddedDocuments("Item", [c.giver.id]);
    } else if (c?.kind === "granted" && item.isLocked) change = null;
    else {
      change = { kind: "item", kept: item.toObject(), slug: item.slug, from: value };
      await actor.deleteEmbeddedDocuments("Item", [item.id]);
    }
  }
  const words = `${rule.name}: DC ${rule.dc} flat check against ${item.slug}${value ? ` ${value}` : ""}: ${roll.total}, ${ok ? (change ? (change.kind === "value" ? `success, ${item.slug} ${value - 1} instead` : `success, ${name} doesn't become ${item.slug}`) : "success, but an effect holds it: the GM's call") : "failure, it stays"}.`;
  const whisper = game.users.filter(u => u.isGM || (!tok?.hidden && actor.testUserPermission?.(u, "OWNER"))).map(u => u.id);
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor, token: tok }),
    rolls: [roll],
    whisper,
    content: `<p>${esc(words)}</p>`,
    flags: {
      [ID]: {
        handled: true,
        lowering: {
          source: rule.name,
          kind: "would",
          actor: actor.uuid,
          rows: [],
          changes: change ? [{ actor: actor.uuid, changes: [change] }] : [],
          words: [words],
          undone: false,
        },
      },
    },
  });
}

/* ---------- 0.14.2 (part 3, B7): another condition instead, as one arrives ---------- */

/** The condition's time if this module timed it ({ value, unit, expiry }), else null. */
const timeOf = giver => {
  const d = giver?.system?.duration;
  if (!(d && Number(d.value) > 0 && d.unit && d.unit !== "unlimited")) return null;
  const expiry = d.expiry ?? "turn-start";
  /* review 15: what is left of it (a reaction pressed later in the fight), in minutes when whole ones, else rounds */
  const left = Number(giver.remainingDuration?.remaining);
  if (Number.isFinite(left) && left > 0) {
    if (left >= 60 && left % 60 === 0) return { value: left / 60, unit: "minutes", expiry };
    return { value: Math.max(1, Math.ceil(left / 6)), unit: "rounds", expiry };
  }
  return { value: Number(d.value), unit: d.unit, expiry };
};

/** Swap an arrived condition for the rule's: take it off (a timed copy's effect with it), put the other on for the same time, and lower
    what the rule lowers. Answers { changes, made, words } for the lowering card (its Undo), or { gm } when it can't be swapped. */
async function swapInstead(actor, item, rule) {
  const c = copiesOf(actor, item.slug).find(x => x.id === item.id);
  if (!c) return { gm: `${item.slug} is no longer there` };
  if (c.kind === "granted" || c.kind === "affliction" || c.locked)
    return { gm: `${item.slug} comes from an effect that would give it again` };
  const time = c.kind === "timed" ? timeOf(c.giver) : null;
  const value = item.value ?? null,
    changes = [],
    made = [];
  if (c.kind === "timed") {
    changes.push({ kind: "effect", kept: c.giver.toObject(), slug: item.slug, from: value });
    await actor.deleteEmbeddedDocuments("Item", [c.giver.id]);
  } else {
    changes.push({ kind: "item", kept: item.toObject(), slug: item.slug, from: value });
    await actor.deleteEmbeddedDocuments("Item", [item.id]);
  }
  const to = rule.value ?? null;
  let said = `${rule.to}${to ? ` ${to}` : ""}`;
  if (time) {
    const g = c.giver.system ?? {},
      by = g.context?.origin?.actor ? docSync(g.context.origin.actor) : null;
    /* 0.14.3: the same clock goes on (its start, and whose turn it ends on) */
    const eff = await putTimed(tokenOf(actor) ?? actor, {
      slug: rule.to,
      value: to ?? 1,
      duration: g.start ? { value: g.duration.value, unit: g.duration.unit, expiry: g.duration.expiry } : time,
      source: rule.name,
      ...(g.start ? { start: { ...g.start } } : {}),
      ...(by ? { origin: { actor: by, token: g.context.origin.token ? docSync(g.context.origin.token) : null } } : {}),
    });
    if (eff) made.push({ actor: actor.uuid, item: eff.id });
    said += ` for ${time.value} ${time.value === 1 ? time.unit.replace(/s$/, "") : time.unit}`;
  } else {
    const got = await gainPlain(actor, rule.to, to); /* 0.14.3: a copy that ends by itself is no reason to skip this one */
    if (got.state === "already") said += " (it had that already)";
    else if (got.state === "raised") made.push({ actor: actor.uuid, raised: got.id, from: got.from, to: got.to });
    else if (got.state === "made") made.push({ actor: actor.uuid, item: got.id, to: got.to });
    if (got.state !== "already") said += " (with no end time: yours to end)"; /* review 15 */
  }
  const lowered = [];
  for (const l of rule.lower ?? []) {
    const res = await lowerCondition(actor, l.slug, l.by);
    if (res.changes?.length) {
      changes.push(...res.changes);
      lowered.push(`${l.slug} ${res.from} → ${res.to}`);
    }
  }
  return {
    changes,
    made,
    words: `${said} instead of ${item.slug}${value ? ` ${value}` : ""}${lowered.length ? `; ${lowered.join(", ")}` : ""}`,
  };
}

/** A condition arrived (active GM, queued): a creature rule that swaps it does so now, or offers the swap (a reaction: a button for the
    creature's owners and the GM). */
export async function insteadArrive(item) {
  if (!isActiveGM() || !loweringOn() || item?.type !== "condition") return null;
  const actor = item.actor;
  if (!actor || raw.has(actor.uuid) || !actor.items.has(item.id)) return null;
  const rule = ownRules(actor).insteads.find(r => r.from === item.slug);
  if (!rule) return null;
  if (copiesOf(actor, item.slug).some(c => c.id !== item.id)) return null; /* it had it already: not "gaining" it */
  const tok = tokenOf(actor),
    name = tok?.name ?? actor.name;
  const whisper = game.users.filter(u => u.isGM || (!tok?.hidden && actor.testUserPermission?.(u, "OWNER"))).map(u => u.id);
  const rec = { source: rule.name, kind: "instead", actor: actor.uuid, rows: [], changes: [], made: [], undone: false, words: [] };
  if (rule.choice) {
    rec.offer = { item: item.id, slug: item.slug, value: item.value ?? null, rule, done: false };
    rec.words = [
      `${rule.name}: ${name} may become ${rule.to}${rule.value ? ` ${rule.value}` : ""} instead of ${item.slug}${item.value ? ` ${item.value}` : ""} (a reaction).`,
    ];
  } else {
    const res = await swapInstead(actor, item, rule);
    if (res.gm) rec.words = [`${rule.name}: ${name} would become ${rule.to} instead of ${item.slug}, but ${res.gm}: left to the GM.`];
    else {
      rec.changes = [{ actor: actor.uuid, changes: res.changes }];
      rec.made = res.made;
      rec.words = [`${rule.name}: ${name} becomes ${res.words}.`];
    }
  }
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor, token: tok }),
    whisper,
    content: `<p>${esc(rule.name)}</p>`,
    flags: { [ID]: { handled: true, lowering: rec } },
  });
}

/** The swap a reaction offers, pressed (on the active GM's page). */
export async function pickInstead(message) {
  const rec = message?.flags?.[ID]?.lowering;
  if (!isActiveGM() || rec?.kind !== "instead" || !rec.offer || rec.offer.done || rec.undone) return null;
  if (!trusted(message)) return null; /* review 14: only a card the active GM's page wrote */
  const actor = await fromUuid(rec.actor).catch(() => null),
    item = actor?.items.get(rec.offer.item);
  const name = tokenOf(actor)?.name ?? actor?.name ?? "";
  if (!actor || !item) {
    return message.update({
      [`flags.${ID}.lowering.offer.done`]: true,
      [`flags.${ID}.lowering.words`]: [...rec.words, `${rec.offer.slug} is gone already.`],
    });
  }
  const res = await swapInstead(actor, item, rec.offer.rule);
  return message.update({
    [`flags.${ID}.lowering`]: {
      ...rec,
      offer: { ...rec.offer, done: true },
      changes: res.gm ? [] : [{ actor: actor.uuid, changes: res.changes }],
      made: res.gm ? [] : res.made,
      words: [...rec.words, res.gm ? `Not swapped: ${res.gm}.` : `${name} becomes ${res.words}.`],
    },
  });
}

/* ---------- D5: a feat, action or consumable used ---------- */

/** Is this card the use of a feat, action or consumable (not a roll, not a spell, not one another module owns)? Answers its kind. */
export function useCardKind(message) {
  if (!loweringOn() || ownedElsewhere(message) || isCastCard(message)) return null;
  const o = message?.flags?.pf2e?.origin;
  if (!o || message.flags?.pf2e?.context) return null;
  if (o.type === "consumable" && !o.rollOptions)
    return "consumable"; /* PF2e's "used" card names the item only (its own card has roll options) */
  if (["feat", "action"].includes(o.type) && ["action", "reaction", "free"].includes(message.item?.system?.actionType?.value))
    return "feat";
  return null;
}

/** On the page that makes it: keep the user's targets on a feat, action or consumable card (the target of "reduce the ally's"). */
export function stampUse(message, data, userId) {
  const o = data?.flags?.pf2e?.origin;
  if (userId !== game.user.id || !o || !["feat", "action", "consumable"].includes(o.type) || data.flags?.pf2e?.context) return;
  message.updateSource({ [`flags.${ID}.targets`]: [...(game.user.targets ?? [])].map(t => t.document?.uuid).filter(Boolean) });
}

/** The creatures a row reaches: [{ actor, token }] or a reason it goes to the GM. */
async function reach(message, row, user) {
  const tok = message.token ?? tokenOf(user);
  if (row.who === "self") return { list: [{ actor: user, token: tok }] };
  if (row.who === "target") {
    const t = (await Promise.all((message.flags?.[ID]?.targets ?? []).map(u => fromUuid(u).catch(() => null)))).filter(x => x?.actor);
    /* a foe still targeted from the last Strike isn't who the salts are for */
    if (row.orSelf && !t.some(x => x.actor === user || !enemyOf(x.actor, user)))
      return { list: [{ actor: user, token: tok }] }; /* 0.14.3: "used on yourself or a creature within your reach" */
    return t.length === 1
      ? { list: [{ actor: t[0].actor, token: t[0] }] }
      : { gm: t.length ? "more than one creature targeted" : "no creature targeted" };
  }
  if (!row.feet) return { gm: "no distance in its text" };
  if (!tok?.parent) return { gm: "the user has no token on a scene" };
  const scene = tok.parent,
    grid = scene.grid?.size ?? 100,
    sq = scene.grid?.distance ?? 5,
    here = spaceOf(tok, grid);
  const list = oncePerTroop(
    scene.tokens.contents.filter(
      t =>
        !sameTroop(t, tok) &&
        t.actor?.isOfType?.("creature") &&
        t.actor.isAllyOf?.(user) &&
        !isDead(t.actor) &&
        feetBetween(here, spaceOf(t, grid), sq) <= row.feet
    )
  ).map(t => ({ actor: t.actor, token: t }));
  if (row.who === "self+allies") list.unshift({ actor: user, token: tok });
  return { list };
}

/** Lower what a row says on each creature it reaches. Answers card rows. */
async function applyRow(message, row, user, magic, slugs = row.slugs, by = row.by) {
  const r = await reach(message, row, user);
  if (r.gm) return [{ name: user.name, slug: slugs.join(", "), blocked: "gm", why: r.gm, hidden: true }];
  const out = [];
  for (const { actor, token } of r.list) {
    for (const slug of slugs) {
      const res = await lowerCondition(actor, slug, by ?? 1, { magic });
      if (res.blocked === "none" && row.who !== "self" && r.list.length > 1) continue; /* an ally without it: not worth a line */
      out.push({
        name: token?.name ?? actor.name,
        actor: actor.uuid,
        slug,
        from: res.from,
        to: res.to,
        blocked: res.blocked,
        why: res.why,
        floor: res.floor,
        hidden: !!token?.hidden || nameHidden(token),
        changes: res.changes,
      });
    }
  }
  return out;
}

/** Act on a use card (active GM, queued). */
export async function handleUse(message, kind = useCardKind(message)) {
  if (!isActiveGM() || !kind || message.flags?.[ID]?.lowering) return null;
  const user = message.actor;
  if (!user) return null;
  let item = message.item;
  if (!item) {
    const o = message.flags.pf2e.origin;
    item = (await fromUuid(o.uuid).catch(() => null)) ?? (o.sourceId ? await fromUuid(o.sourceId).catch(() => null) : null);
  }
  if (!item) return null;
  const countered = counteractSlugs(item); /* 0.13.1: Treat Condition, a Surging Serum: counteracted, not lowered (counteract.mjs) */
  const read = readUse(item.system?.description?.value ?? "");
  /* 0.14.4: but what it lowers besides is lowered (Tender Ministrations: frightened by 1, and for an animal a counteract of confused) */
  if (countered) read.rows = read.rows.filter(r => !r.slugs.some(x => countered.includes(x)));
  if (!read.rows.length) return null;
  const magic = (item.system?.traits?.value ?? []).some(t => MAGIC.has(t));
  const rows = [],
    picks = [];
  for (const row of read.rows) {
    if (row.pick) {
      picks.push({
        row,
        options: (row.options ?? row.slugs.map(slug => ({ slug, by: row.by }))).map((o, i) => ({
          key: i,
          slug: o.slug,
          by: o.by === Infinity ? null : o.by,
        })),
      });
      continue;
    }
    rows.push(...(await applyRow(message, row, user, magic)));
  }
  const rec = {
    source: item.name,
    kind,
    actor: user.uuid,
    magic,
    rows: rows.map(({ changes, ...x }) => x),
    changes: rows.filter(r => r.changes?.length).map(r => ({ actor: r.actor, changes: r.changes })),
    picks: picks.map(p => ({ who: p.row.who, ...(p.row.orSelf ? { orSelf: true } : {}), feet: p.row.feet, options: p.options })),
    gm: read.gm,
    undone: false,
  };
  if (!rows.length && !picks.length) return null;
  await message.update({ [`flags.${ID}.lowering`]: rec });
  return rec;
}

/** A choice on a use card (Heartripper Blade, Glitter Crystals): done on the active GM's page. */
export async function pickLowering(message, p, key) {
  const rec = message?.flags?.[ID]?.lowering;
  if (!isActiveGM() || !rec?.picks?.[p] || rec.picks[p].done != null || rec.undone) return null;
  const user = await fromUuid(rec.actor).catch(() => null);
  if (!user) return null;
  const pick = rec.picks[p],
    o = pick.options.find(x => x.key === Number(key));
  if (!o) return null;
  const rows = await applyRow(
    message,
    { who: pick.who, orSelf: pick.orSelf, feet: pick.feet, slugs: [o.slug] },
    user,
    rec.magic,
    [o.slug],
    o.by == null ? Infinity : o.by
  );
  const picks = rec.picks.map((x, i) => (i === p ? { ...x, done: o.key } : x));
  return message.update({
    [`flags.${ID}.lowering`]: {
      ...rec,
      picks,
      rows: [...rec.rows, ...rows.map(({ changes, ...x }) => x)],
      changes: [...rec.changes, ...rows.filter(r => r.changes?.length).map(r => ({ actor: r.actor, changes: r.changes }))],
    },
  });
}

/** The GM's Undo of a lowering card (a use, a would-gain check, a turn-end aura, an area spell's foes). */
export async function undoLowering(message) {
  /* code review CM-2 (0.13.5): the one Undo ("undoing" on the card, in the active GM's queue; review A3's "undone once the restores are done") */
  return undoOnce(message, "lowering", async rec => {
    let gone = 0;
    for (const c of rec.changes ?? []) {
      const a = await fromUuid(c.actor).catch(() => null);
      if (a) await asRaw(a, () => restoreLowered(a, c.changes));
      else gone++;
    }
    if (gone) tellAsker(`${gone === 1 ? "One creature on this card is" : `${gone} creatures on this card are`} no longer there, so nothing was put back on ${gone === 1 ? "it" : "them"}.`); /* 0.14.11 */
    if (gone && gone === rec.changes.length && !rec.made?.length) return false;
    for (const m of rec.made ?? []) {
      /* an area spell's conditions and holds */
      const a = await fromUuid(m.actor).catch(() => null);
      if (!a) continue;
      if (m.holds?.length) await dropHolds(a, m.holds);
      if (m.item && a.items.has(m.item) && (m.to == null || Number(a.items.get(m.item).value ?? m.to) === Number(m.to)))
        await a.deleteEmbeddedDocuments("Item", [m.item]);
      else if (m.raised && a.items.has(m.raised) && Number(a.items.get(m.raised).value) === m.to)
        await a.items.get(m.raised).update({ "system.value.value": m.from }, { [ID]: { raw: true } });
    }
  });
}
undoFor("lowering", undoLowering);

/* ---------- turn-end auras ---------- */

/** The tokens of creatures on a token's scene within `feet`, with their actors. */
const near = (tok, feet, test) => {
  const scene = tok?.parent;
  if (!scene) return [];
  const grid = scene.grid?.size ?? 100,
    sq = scene.grid?.distance ?? 5,
    here = spaceOf(tok, grid);
  return oncePerTroop(
    scene.tokens.contents.filter(
      t =>
        !sameTroop(t, tok) &&
        t.actor?.isOfType?.("creature") &&
        !isDead(t.actor) &&
        test(t.actor) &&
        feetBetween(here, spaceOf(t, grid), sq) <= feet
    )
  );
};

/** At the end of a creature's turn, what auras of others do to its own frightened drop: { by (2 with "by 2 instead of 1"), floor,
    names }. For turns.mjs (reduceFrightened). */
export function auraAtTurnEnd(actor) {
  const tok = tokenOf(actor),
    out = { by: null, floor: 0, names: [] };
  if (!tok || !loweringOn()) return out;
  const scene = tok.parent;
  if (!scene) return out;
  const grid = scene.grid?.size ?? 100,
    sq = scene.grid?.distance ?? 5,
    here = spaceOf(tok, grid);
  for (const t of scene.tokens.contents) {
    const a = t.actor;
    if (!a || a === actor || sameTroop(t, tok) || isDead(a)) continue;
    const rules = ownRules(a).auras;
    if (!rules.lower.length && !rules.floor.length) continue;
    const d = feetBetween(here, spaceOf(t, grid), sq);
    for (const f of rules.floor)
      /* 0.14.4: "a creature in the aura" is anyone in it, "living creatures" every living one */
      if ((f.who === "creatures" || (f.who === "living" ? actor.modeOfBeing === "living" : enemyOf(a, actor))) && d <= f.feet) {
        out.floor = Math.max(out.floor, f.min);
        out.names.push(f.name);
      }
    for (const l of rules.lower)
      if (l.when === "their-turn-end" && l.instead && a.isAllyOf?.(actor) && d <= l.feet && actor.getCondition?.(l.slug)) {
        out.by = Math.max(out.by ?? 0, l.by);
        out.names.push(l.name);
      }
  }
  return out;
}

/** At the end of a creature's own turn: its auras that lower its allies' conditions (Aura of Courage). Active GM. */
export async function auraTurnEnd(combatant, end = {}) {
  if (!isActiveGM() || !loweringOn()) return null;
  let first = null;
  for (const actor of actorsOfTurn(combatant)) first = (await auraTurnEndOf(actor, combatant, end)) ?? first; /* 0.14.11: a minion's too */
  return first;
}
async function auraTurnEndOf(actor, combatant, end) {
  const rules = ownRules(actor).auras.lower.filter(l => l.when === "own-turn-end");
  if (!rules.length) return null;
  const tok = (actor === combatant.actor ? combatant.token : null) ?? tokenOf(actor),
    rows = [];
  for (const l of rules)
    for (const t of near(tok, l.feet, a => a.isAllyOf?.(actor))) {
      if (!t.actor.getCondition?.(l.slug)) continue;
      const res = await lowerCondition(t.actor, l.slug, l.by, { at: end?.at, pos: end?.pos });
      rows.push({
        name: t.name,
        actor: t.actor.uuid,
        slug: l.slug,
        from: res.from,
        to: res.to,
        blocked: res.blocked,
        why: res.why,
        floor: res.floor,
        hidden: !!t.hidden || nameHidden(t),
        changes: res.changes,
        src: l.name,
      });
    }
  if (!rows.length) return null;
  const source = [...new Set(rows.map(r => r.src))].join(", ");
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor, token: tok }),
    content: `<p>${esc(source)}</p>`,
    whisper: tok?.hidden ? game.users.filter(u => u.isGM).map(u => u.id) : [] /* review A8: a hidden bearer's aura is the GM's */,
    flags: {
      [ID]: {
        handled: true,
        lowering: {
          source,
          kind: "aura",
          actor: actor.uuid,
          rows: rows.map(({ changes, src, ...x }) => x),
          changes: rows.filter(r => r.changes?.length).map(r => ({ actor: r.actor, changes: r.changes })),
          undone: false,
        },
      },
    },
  });
}

/* ---------- spells whose enemies in the area gain a condition, with a floor (Dirge of Doom, Spiral of Horrors) ---------- */

/** "Enemies within the area are Frightened 1" on an emanation spell with no save, attack or damage: [{ slug, value }] or null. */
export function areaFoesOf(spell) {
  const sys = spell?.system ?? {};
  if (sys.defense?.save || sys.defense?.passive || (sys.traits?.value ?? []).includes("attack") || Object.keys(sys.damage ?? {}).length)
    return null;
  if (!isEmanation(sys.area) || !Number(sys.area?.value)) return null;
  for (const s of sentences(sys.description?.value ?? "")) {
    const m = /^enemies (?:with)?in the (?:area|emanation) are ([a-z-]+)(?: (\d+))?\b/i.exec(s);
    if (m) return [{ slug: m[1].toLowerCase(), value: m[2] ? Number(m[2]) : null }];
  }
  return null;
}

/** A real cast of such a spell (active GM, queued): the condition on each enemy in the emanation, the spell's holds on them. */
export async function handleAreaFoes(message) {
  if (!isActiveGM() || !loweringOn() || !isCastCard(message) || ownedElsewhere(message) || message.flags?.[ID]?.lowering)
    return null; /* review A11: the condition is lowering's; its floor needs holds too */
  if (message.flags?.[ID]?.flat?.lost) return null; /* 0.14.4: a spell lost to its flat check; the GM's Void runs this again (flat.mjs) */
  const spell = message.item,
    caster = message.actor,
    tok = message.token ?? tokenOf(caster);
  const give = areaFoesOf(spell);
  if (!give || !tok) return null;
  const run = runningOf(caster).find(r => r.key === message.id) ?? (await recordRunning(message));
  const feet = Number(spell.system.area.value),
    traits = new Set(spell.system?.traits?.value ?? []);
  const holds = readHolds(spell.system?.description?.value ?? "", { given: give.map(g => g.slug) }).map(h => ({
    ...h,
    ties: [...h.ties.filter(t => t.k !== "running" && t.k !== "gm"), { k: "running" }],
  })); /* review A-B: with no running record the hold is the GM's, never for ever */
  const rows = [],
    made = [],
    left = new Set();
  for (const t of near(tok, feet, a => enemyOf(a, caster))) {
    const a = t.actor,
      name = t.name;
    const imm = (a.attributes?.immunities ?? []).map(x => x.type);
    if (give.some(g => imm.includes(g.slug)) || [...traits].some(x => imm.includes(x) || imm.includes(`${x}-effects`))) {
      rows.push({ name, slug: give[0].slug, blocked: "immune", hidden: true });
      continue;
    }
    const m = { actor: a.uuid, holds: [] };
    for (const g of give) {
      const got = await gainPlain(a, g.slug, g.value); /* review A6: what it really is now (Bravery may have lowered it) */
      if (got.state === "raised") Object.assign(m, { raised: got.id, from: got.from, to: got.to });
      else if (got.state === "made") Object.assign(m, { item: got.id, to: got.to });
      rows.push({
        name,
        slug: g.slug,
        from: got.from,
        to: got.to,
        ...(got.state === "already" ? { already: true } : got.state === "kept" ? { kept: true } : { gained: true }),
        hidden: !!t.hidden || nameHidden(t),
      });
    }
    const res = await addHolds(a, holds, {
      name: spell.name,
      actor: caster.uuid,
      token: tok.uuid,
      running: run?.key ?? null,
      center: tok.uuid,
      feet,
    });
    for (const h of res.left ?? []) left.add(h.words);
    m.holds = res.added.map(h => h.id);
    made.push(m);
  }
  const rec = {
    source: spell.name,
    kind: "area",
    actor: caster.uuid,
    rows,
    made,
    holds: holds
      .map(h => h.words)
      .filter(Boolean)
      .slice(0, 1),
    gm: [...left].filter(Boolean),
    changes: [],
    undone: false,
  };
  await message.update({ [`flags.${ID}.lowering`]: rec });
  return rec;
}

/* ---------- the card ---------- */

/** Words of a lowering card's rows (an area spell's rows say what went on). */
function cardLines(rec, gm) {
  if (rec.kind === "would" || rec.kind === "instead") return [...(rec.words ?? []), ...(rec.undone ? ["(Undone by the GM.)"] : [])];
  const rows = (rec.rows ?? []).filter(r => gm || !r.hidden);
  if (rec.kind === "area") {
    const line2 = r =>
      r.blocked === "immune"
        ? `${r.name}: immune`
        : r.already
          ? `${r.name}: already ${r.slug} ${r.from}`
          : r.kept
            ? `${r.name}: kept from ${r.slug}`
            : `${r.name}: ${r.slug} ${r.to}`;
    return [
      `${rec.source}${rec.undone ? " (undone by the GM)" : ""}: ${rows.map(line2).join("; ") || "no enemies in the area"}.`,
      ...(rec.holds?.length && rows.some(r => r.gained || r.already) && !rec.gm?.length && !rec.undone ? [`Held: ${rec.holds[0]}`] : []),
      ...(gm && rec.gm?.length ? [`Not kept by itself (the GM's): ${rec.gm.join(" ")}`] : []),
    ];
  }
  const lines = lowerWords(
    rec.source,
    rows.filter(r => r.blocked !== "gm" && !(r.blocked === "none" && rows.length > 1)),
    { gm, undone: rec.undone }
  );
  if (gm) for (const r of rows.filter(x => x.blocked === "gm")) lines.push(`Left to the GM: ${r.slug} (${r.why}).`);
  if (gm && rec.gm?.length) lines.push(`Not done by itself (the GM's): ${rec.gm.join(" ")}`);
  return lines;
}

const button = (label, fn) => cardButton(label, fn, { what: "lowering" });
const mayPick = (message, user) => !!user?.isGM || !!message.actor?.testUserPermission?.(user, "OWNER");
/* code review CM-2 (0.13.5): a pick goes to the active GM's page by the one request (shared.mjs askActiveGM) */
onAsk(
  "lowerPick",
  (card, d) => pickLowering(card, d.p, d.key),
  (card, user) => mayPick(card, user)
);
const ask = (message, p, key) => askActiveGM(message, "lowerPick", { p, key });
/* 0.14.2 (part 3): the reaction's swap, pressed by the creature's player or a GM */
onAsk(
  "insteadPick",
  card => pickInstead(card),
  (card, user) => !!user?.isGM || !!fromUuidSync(card.flags?.[ID]?.lowering?.actor ?? "")?.testUserPermission?.(user, "OWNER")
);

export function renderLowering(message, html) {
  const rec = message?.flags?.[ID]?.lowering;
  if (!rec || !html?.querySelector) return;
  html.querySelector(".acm-lowering")?.remove();
  const lines = cardLines(rec, game.user.isGM);
  const box = document.createElement("div");
  box.className = "acm-lowering";
  box.style.cssText = CARD_LINE;
  for (const l of lines) {
    const p = document.createElement("p");
    p.style.margin = "0";
    p.textContent = l;
    box.append(p);
  }
  (rec.picks ?? []).forEach((pk, i) => {
    if (pk.done != null || rec.undone || !mayPick(message, game.user)) return;
    for (const o of pk.options)
      box.append(button(o.by == null ? `Remove ${o.slug}` : `Reduce ${o.slug} by ${o.by}`, () => ask(message, i, o.key)));
  });
  if (rec.kind === "instead" && rec.offer && !rec.offer.done && !rec.undone) {
    const a = fromUuidSync(rec.actor ?? "");
    if (game.user.isGM || a?.testUserPermission?.(game.user, "OWNER"))
      box.append(
        button(`Become ${rec.offer.rule.to}${rec.offer.rule.value ? ` ${rec.offer.rule.value}` : ""} instead`, () =>
          askActiveGM(message, "insteadPick", {})
        )
      );
  }
  const undoable = (rec.changes ?? []).length || (rec.made ?? []).length;
  if (game.user.isGM && !rec.undone && undoable) box.append(button("Undo", () => askUndo(message, "lowering")));
  if (!box.childElementCount) return;
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}

/** Wire the hooks (main.mjs, at init). */
export function loweringHooks() {
  Hooks.on("preCreateItem", preCreate);
  Hooks.on("preUpdateItem", preUpdate);
  Hooks.on("createItem", (item, _options, userId) => {
    gainWritten(item, userId);
  });
  Hooks.on("updateItem", (item, _changes, _options, userId) => {
    gainWritten(item, userId);
  });
  Hooks.on("createItem", (item, options) => {
    /* review A2: an Undo's write (options raw, or asRaw on this page) is never checked again */
    if (isActiveGM() && item.type === "condition" && !options?.[ID]?.raw && !raw.has(item.actor?.uuid)) {
      later(() => wouldGain(item)).catch(e => console.error(`${ID} | lowering`, e));
      later(() => insteadArrive(item)).catch(e => console.error(`${ID} | instead`, e)); /* 0.14.2 (part 3) */
    }
  });
  Hooks.on("pf2e.endTurn", combatant => {
    if (!isActiveGM()) return;
    const end = turnEndTime(combatant);
    later(() => auraTurnEnd(combatant, end));
  }); /* 0.13.3 */
  Hooks.on("createChatMessage", m => {
    if (!isActiveGM()) return;
    if (isCastCard(m)) {
      if (ownedElsewhere(m)) return;
      if (loweringOn() && areaFoesOf(m.item)) later(() => handleAreaFoes(m));
      return;
    }
    const kind = useCardKind(m);
    if (kind) later(() => handleUse(m, kind));
  });
}
