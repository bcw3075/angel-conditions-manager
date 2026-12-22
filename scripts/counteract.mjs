/* Counteract (0.13.1, cm-9's second half; audit row D4 and the part of D8 where a spell's conditions end with it): a spell, feat,
   action or item that counteracts conditions. Each condition's source comes from the source record (a timed copy's effect, a granting
   effect and its origin, a remembered save's DC, an affliction, a grip): its DC and counteract rank. The check is the caster's: a
   button for a player's caster, rolled at once for the GM's (cm-10, decided: docs/features/counteract.md). The result follows
   the rules' degree table; what is counteracted ends (the whole effect that gave it), a failure that would have worked 2 ranks lower
   suppresses it until the caster's next turn (Sound Body, Clear Mind, Sure Footing). The GM has an Undo. Automatic work runs on the
   active GM's page. */
import { ID, restoreCopies, nameHidden } from "./effect.mjs";
import {
  actorsAround,
  askActiveGM,
  askUndo,
  button as cardButton,
  docSync,
  isActiveGM,
  later,
  onAsk,
  sameHp,
  tokenOf,
  undoFor,
  undoOnce,
} from "./shared.mjs";
import { isCastCard, ownedElsewhere } from "./buffs.mjs";
import { readCounteract, myRank, theirRank, reaches, outcomeFor, counterWords, nameOf } from "./counteractlogic.mjs";
import { copiesOf, lowerCondition, restoreLowered } from "./sources.mjs";
import { asRaw } from "./lowering.mjs";
import { RELIEF } from "./relieflogic.mjs";
import { MAGIC } from "./commonlogic.mjs";

export const counterOn = () => {
  try {
    return game.settings.get(ID, "counteract");
  } catch {
    return false;
  }
};
const RAW = { [ID]: { raw: true } };
const sync = u => {
  try {
    return u ? docSync(u) : null;
  } catch {
    return null;
  }
};
const actorOf = d => d?.actor ?? (d?.documentName === "Actor" ? d : null);
const slugOf = item =>
  item?.slug ??
  item?.system?.slug ??
  String(item?.name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");

/* ---------- which cards ---------- */

/** The item a card is about, now (a consumable's card may outlive it: its uuid or source then). */
async function itemOf(message) {
  if (message.item) return message.item;
  const o = message.flags?.pf2e?.origin;
  if (!o) return null;
  return (await fromUuid(o.uuid).catch(() => null)) ?? (o.sourceId ? await fromUuid(o.sourceId).catch(() => null) : null);
}
const kindOf = item =>
  item?.type === "spell"
    ? "spell"
    : item?.type === "consumable"
      ? "consumable"
      : item?.isOfType?.("physical")
        ? "equipment"
        : (item?.type ?? null);
const castRankOf = message => Number(message.flags?.pf2e?.origin?.castRank) || Number(message.item?.rank) || null;

/** Is this card one this feature acts on? "cast" (a real cast of a counteracting spell), "use" (a feat, action or consumable used), or null. */
export function counterCardKind(message) {
  if (!counterOn() || !message || ownedElsewhere(message) || message.flags?.pf2e?.context) return null;
  if (isCastCard(message)) {
    const s = message.item;
    if (s?.type !== "spell" || (s.system?.traits?.value ?? []).includes("ritual") || s.isRitual || RELIEF[slugOf(s)])
      return null; /* Restoration and its kin are the restoration feature's */
    return readCounteract(s.system?.description?.value, { rank: castRankOf(message), slug: slugOf(s), kind: "spell" }) ? "cast" : null;
  }
  const o = message.flags?.pf2e?.origin;
  if (!o) return null;
  if (o.type === "consumable" && !o.rollOptions) return "use";
  if (["feat", "action"].includes(o.type) && ["action", "reaction", "free"].includes(message.item?.system?.actionType?.value)) return "use";
  return null;
}
/** Does an item counteract a condition (so lowering's use reader leaves it alone)? */
export const counteracts = item => !!counteractSlugs(item);
/** The conditions it counteracts ([] when it names effects by trait or whole afflictions), or null when it counteracts nothing (0.14.4: a
    feat may counteract one and plainly lower another, Tender Ministrations). */
export const counteractSlugs = item =>
  item && counterOn() ? (readCounteract(item.system?.description?.value, { kind: kindOf(item), slug: slugOf(item) })?.slugs ?? null) : null;

/* ---------- sources ---------- */

/** The spell behind an effect, or null: { spell: true, rank, dc, traits, from }. 0.14.4: the spell in a scroll or wand is none of its
    caster's items (PF2e builds it for the cast alone), so what the module kept on the effect counts, and PF2e's own "Spell Effect:" items
    are a spell's wherever they came from (with no DC to be found, the GM compares). */
function spellBehind(e) {
  const origin = e.system?.context?.origin ?? {},
    item = sync(origin.item),
    kept = e.flags?.[ID]?.spell ?? null,
    live = item?.type === "spell" ? item : null;
  const packed =
    /^Spell Effect:/i.test(e.name ?? "") &&
    String(e._stats?.compendiumSource ?? e.flags?.core?.sourceId ?? "").startsWith("Compendium.pf2e.spell-effects.");
  if (!live && !kept && !packed) return null;
  return {
    spell: true,
    rank: Number(e.system?.level?.value) || kept?.rank || live?.rank || null,
    dc: kept?.dc ?? live?.spellcasting?.statistic?.dc?.value ?? actorOf(sync(origin.actor))?.attributes?.spellDC?.value ?? null,
    traits: live?.system?.traits?.value ?? kept?.traits ?? [],
    from: origin.item ?? null,
  };
}

/** Where a copy of a condition came from: { key, giver, kind, name, dc, rank, level, spell, traits, afflictionTraits, running }.
    timed: the module's timed effect (a spell save's result, the GM's tool); granted: another effect (a spell effect, a grip);
    affliction: this module's poison or disease; base: a plain condition with a remembered save; unknown: nothing kept. */
export function sourceOfCopy(actor, c) {
  if (c.kind === "affliction") {
    const a = c.giver.flags[ID].affliction;
    return {
      key: c.giver.id,
      giver: c.giver.id,
      kind: "affliction",
      name: a.source,
      dc: a.dc ?? null,
      level: Number(c.giver.system?.level?.value) || 0,
      spell: false,
      traits: a.traits ?? [],
      afflictionTraits: a.traits ?? [],
    };
  }
  if (c.kind === "timed") {
    const t = c.giver.flags[ID].timed;
    const item = sync(t.item);
    return {
      key: c.giver.id,
      giver: c.giver.id,
      kind: "timed",
      name: t.source ?? c.giver.name,
      dc: t.dc ?? null,
      rank: t.rank ?? null,
      spell: !!t.spell || item?.type === "spell",
      level: t.spell ? null : (t.level ?? null),
      traits: t.traits ?? item?.system?.traits?.value ?? [],
      running: t.running ?? null,
      from: t.item ?? null,
    };
  }
  if (c.kind === "granted") {
    const g = c.giver,
      m = g.flags?.[ID]?.maneuver;
    if (m?.grip) {
      const grappler = sync(m.by)?.actor ?? null;
      return {
        key: g.id,
        giver: g.id,
        kind: "grip",
        name: grappler ? `${grappler.name}'s grip` : g.name,
        dc: grappler?.skills?.athletics?.dc?.value ?? null,
        level: grappler?.level ?? null,
        spell: false,
        traits: [],
      };
    }
    const origin = g.system?.context?.origin ?? {},
      item = sync(origin.item),
      by = actorOf(sync(origin.actor));
    const sp = spellBehind(g);
    if (sp) return { key: g.id, giver: g.id, kind: "effect", name: g.name, ...sp };
    return {
      key: g.id,
      giver: g.id,
      kind: "effect",
      name: g.name,
      spell: false,
      level: item?.level ?? by?.level ?? null,
      dc: Number(g.flags?.[ID]?.dc?.dc ?? g.flags?.[ID]?.dc) || null,
      traits: [...(g.system?.traits?.value ?? []), ...(item?.system?.traits?.value ?? [])],
    };
  }
  const rec = c.item.flags?.[ID]?.dc;
  if (rec?.dc) {
    const item = sync(rec.origin),
      spell = item?.type === "spell",
      by = actorOf(sync(rec.by));
    return {
      key: `base:${c.id}`,
      giver: null,
      kind: "base",
      name: rec.source ?? item?.name ?? null,
      dc: rec.dc,
      spell,
      rank: rec.rank ?? (spell ? item.rank : null),
      level: spell ? null : (item?.level ?? by?.level ?? null),
      traits: item?.system?.traits?.value ?? [],
      guessed: spell && !rec.rank,
      from: rec.origin ?? null,
    };
  }
  return { key: `base:${c.id}`, giver: null, kind: "unknown", name: null, dc: null, rank: null, level: null, spell: false, traits: [] };
}

/** The spell effects on a creature that give no condition (Dispel Magic: Haste, Bless...): sources too. */
function spellEffects(actor) {
  const out = [];
  for (const e of actor?.itemTypes?.effect ?? []) {
    if (e.flags?.[ID]?.timed || e.flags?.[ID]?.affliction || e.flags?.[ID]?.maneuver) continue;
    const sp = spellBehind(e);
    if (!sp) continue;
    out.push({
      key: e.id,
      giver: e.id,
      kind: "effect",
      name: e.name,
      ...sp,
      slugs: [],
      copies: [],
      values: {},
    });
  }
  return out;
}

/** One entry for each spell or ability (0.14.3; "What is counteracted ends whole"): Befuddle's clumsy, stupefied and confused are three
    effects here but one to the rules. The members keep their givers and copies, so ending it ends them all; its rank and DC are those of
    the member with the highest known rank. */
function bySource(groups) {
  const out = [],
    by = new Map();
  for (const g of groups) {
    const same = g.from && g.kind !== "affliction" ? by.get(g.from) : null,
      other = !!(same?.running && g.running && same.running !== g.running), /* two casts of one spell are two */
      had = other ? by.get(`${g.from}:${g.running}`) : same;
    if (!had) {
      const one = { ...g, givers: [g.giver].filter(Boolean) };
      if (g.from && g.kind !== "affliction") {
        one.key = `from:${g.from}${g.running ? `:${g.running}` : ""}`; /* each cast keeps its key when another one ends */
        if (!same) by.set(g.from, one);
        else by.set(`${g.from}:${g.running}`, one);
      }
      out.push(one);
      continue;
    }
    had.givers.push(...[g.giver].filter(Boolean));
    had.copies = [...had.copies, ...g.copies];
    for (const s of g.slugs) {
      if (!had.slugs.includes(s)) had.slugs = [...had.slugs, s];
      had.values = { ...had.values, [s]: Math.max(had.values[s] ?? 0, g.values[s] ?? 0) || null };
    }
    had.traits = [...new Set([...(had.traits ?? []), ...(g.traits ?? [])])];
    const sure = x => (x.dc != null && !x.guessed ? (theirRank(x) ?? -1) : -1);
    if (sure(g) > sure(had)) Object.assign(had, { dc: g.dc, rank: g.rank, level: g.level, guessed: g.guessed, spell: g.spell });
  }
  return out;
}

/** The options a reading can reach on a creature: [{ key, giver, kind, name, slugs, copies, rank, dc, known, label, spell, ... }]. */
export function optionsOn(actor, read) {
  if (!actor || !read) return [];
  const groups = new Map();
  for (const slug of [...new Set((actor.itemTypes?.condition ?? []).map(c => c.slug))]) {
    if (slug === "persistent-damage") continue;
    for (const c of copiesOf(actor, slug)) {
      if (c.item.system?.references?.parent)
        continue; /* a condition another condition gives (unconscious' blinded): goes with its parent */
      const s = sourceOfCopy(actor, c);
      const g = groups.get(s.key) ?? { ...s, slugs: [], copies: [], values: {} };
      if (!g.slugs.includes(slug)) g.slugs.push(slug);
      g.copies.push(c.id);
      g.values[slug] = Math.max(g.values[slug] ?? 0, Number(c.value ?? 0) || 0) || null;
      groups.set(s.key, g);
    }
  }
  /* an affliction with no condition yet (onset), for Cleansing Flames' poison and Panacea's diseases */
  for (const e of actor.itemTypes?.effect ?? []) {
    const a = e.flags?.[ID]?.affliction;
    if (!a || groups.has(e.id)) continue;
    groups.set(e.id, {
      key: e.id,
      giver: e.id,
      kind: "affliction",
      name: a.source,
      dc: a.dc ?? null,
      level: Number(e.system?.level?.value) || 0,
      spell: false,
      traits: a.traits ?? [],
      afflictionTraits: a.traits ?? [],
      slugs: [],
      copies: [],
      values: {},
    });
  }
  if (read.any === "spell") for (const s of spellEffects(actor)) if (!groups.has(s.key)) groups.set(s.key, s);
  const out = [];
  /* lowering one condition's value (Treat Condition) keeps each by itself; ending counteracts the whole spell */
  for (const g of read.mode === "reduce" ? groups.values() : bySource([...groups.values()])) {
    if (!reaches(read, g)) continue;
    /* only the slugs the reading names (a granting effect may give others too; ending the effect ends them all) */
    const named =
      read.any || g.kind === "affliction" || (read.traits ?? []).some(t => (g.traits ?? []).includes(t))
        ? g.slugs
        : g.slugs.filter(s => read.slugs.includes(s));
    const rank = theirRank(g),
      known = g.dc != null && rank != null && !g.guessed; /* review A2: a spell's base rank is only a guess at its cast rank: the GM's */
    /* 0.14.3: everything that ends with it is named ("Clumsy 3, Stupefied 3 and Confused") */
    const said = (read.onlyCondition || read.mode === "reduce" ? named : g.slugs).map(s => nameOf(s) + (g.values[s] ? ` ${g.values[s]}` : ""));
    const what = named.length ? (said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : said[0]) : g.name;
    out.push({ ...g, named, rank, known, label: what, src: g.name ?? "no source kept" });
  }
  return out;
}

/** The option a card's key names: a card made before 0.14.3 kept the key of one giver or copy, which is now part of a whole spell. */
const optionFor = (options, key) =>
  options.find(o => o.key === key) ?? options.find(o => o.givers?.includes(key) || o.copies?.some(id => key === `base:${id}`));

/* ---------- the card ---------- */

async function targetsOf(message) {
  const tb = message.flags?.["pf2e-toolbelt"]?.targetHelper?.targets ?? [];
  const uuids = [...new Set([...(message.flags?.[ID]?.targets ?? []), ...tb])];
  return (await Promise.all(uuids.map(u => fromUuid(u).catch(() => null)))).filter(t => t?.actor);
}

/** The roll: { fixed } a plain d20 + n rolled on the GM's page; { stat } a statistic rolled by the caster (a button for a player's). */
function rollerOf(read, user, item) {
  const m = read.mod ?? {};
  if (Number.isFinite(m.fixed)) return { fixed: m.fixed };
  if (m.classDC) {
    const dc = user?.classDC?.dc?.value ?? user?.attributes?.classDC?.value;
    return Number(dc) ? { fixed: Number(dc) - 10 } : null;
  }
  if (m.skills?.length) {
    const best = m.skills
      .map(s => user?.skills?.[s] ?? user?.getStatistic?.(s))
      .filter(Boolean)
      .sort((a, b) => (b.mod ?? 0) - (a.mod ?? 0))[0];
    return best ? { stat: best.slug, label: best.label ?? best.slug } : null;
  }
  if (m.spell) return item?.spellcasting ? { stat: "spell" } : null;
  return null;
}

/** Act on a card (active GM, queued). */
export async function handleCounter(message, kind = counterCardKind(message)) {
  if (!isActiveGM() || !kind || message.flags?.[ID]?.counter) return null;
  const user = message.actor;
  if (!user) return null;
  const item = await itemOf(message);
  if (!item) return null;
  const castRank = kind === "cast" ? castRankOf(message) : null;
  const read = readCounteract(item.system?.description?.value, { rank: castRank, slug: slugOf(item), kind: kindOf(item) });
  if (!read) return null;
  const set = rec => message.update({ [`flags.${ID}.counter`]: rec }).then(() => rec);
  const base = { source: item.name, kind, caster: user.uuid, read, cast: castRank, undone: false };
  /* 0.12.1's rule: a spell lost to its flat check, or a target the targeting check failed against, gets nothing */
  if (message.flags?.[ID]?.flat?.lost) return null;
  let tok = null;
  if (read.who === "self") tok = message.token ?? tokenOf(user);
  else {
    const t = await targetsOf(message);
    if (t.length !== 1) return set({ ...base, state: "gm", why: t.length ? "more than one creature targeted" : "no creature targeted" });
    tok = t[0];
  }
  if ((message.flags?.[ID]?.flat?.blocked ?? []).includes(tok?.uuid)) return null;
  const actor = tok?.actor ?? (read.who === "self" ? user : null);
  if (!actor) return set({ ...base, state: "gm", why: "the creature has no token" });
  const roller = rollerOf(read, user, message.item ?? item);
  const mine = myRank(read, { castRank, level: user.level, itemLevel: item.level ?? item.system?.level?.value });
  const seen = !nameHidden(tok); /* review A13: a name players can't see stays the GM's */
  const rec = {
    ...base,
    target: tok?.uuid ?? null,
    actor: actor.uuid,
    targetName: tok?.name ?? actor.name,
    publicName: seen ? (tok?.name ?? actor.name) : "the target",
    hidden: !!tok?.hidden,
    mine,
    roller,
    player: !!user.hasPlayerOwner,
    magic: kind === "cast" || (item.system?.traits?.value ?? []).some(t => MAGIC.has(t)),
  };
  if (!roller) return set({ ...rec, state: "gm", why: "its counteract modifier isn't one it can read" });
  const options = optionsOn(actor, read).map(o => ({ key: o.key, label: o.label, src: o.src }));
  if (!options.length) return set({ ...rec, state: "nothing" });
  const picked = read.choose === "each" ? options.map(o => o.key) : options.length === 1 ? [options[0].key] : [];
  await set({ ...rec, options, picked, state: picked.length ? "roll" : "choose" });
  if (picked.length) return startRoll(message);
  return message.flags[ID].counter;
}

/** The pick of what to counteract (active GM). */
export async function pickCounter(message, key) {
  const rec = message?.flags?.[ID]?.counter;
  if (!isActiveGM() || rec?.state !== "choose" || !rec.options.some(o => o.key === key)) return null;
  await message.update({ [`flags.${ID}.counter.picked`]: [key], [`flags.${ID}.counter.state`]: "roll" });
  return startRoll(message);
}

/** After the pick: the GM's caster (or an item's own modifier) rolls at once; a player's caster gets the button (cm-10). */
async function startRoll(message) {
  const rec = message.flags[ID].counter;
  if (rec.roller?.fixed != null || !rec.player) return rollCounter(message, { auto: true });
  return rec;
}

/** Roll the counteract check on this page (a button, or at once for the GM's casters). */
export async function rollCounter(message, { auto = false } = {}) {
  const rec = message?.flags?.[ID]?.counter;
  if (rec?.state !== "roll") return null;
  const user = await fromUuid(rec.caster).catch(() => null);
  if (!user) return null;
  const label = `Counteract: ${rec.source}`;
  if (rec.roller.fixed != null) {
    if (!isActiveGM()) return null;
    const roll = await new Roll(`1d20 + ${rec.roller.fixed}`).evaluate();
    /* trap: a whisper in a roll's toMessage data is dropped; ChatMessage.create with the roll keeps it */
    const shown = await ChatMessage.implementation.create({
      speaker: ChatMessage.getSpeaker({ actor: user }),
      flavor: label,
      rolls: [roll],
      flags: { [ID]: { counterRoll: message.id } },
      ...(rec.hidden || !user.hasPlayerOwner ? { whisper: game.users.filter(u => u.isGM).map(u => u.id) } : {}),
    });
    return resolveCounter(message, { total: roll.total, die: roll.dice[0]?.total ?? null, check: shown?.id ?? null });
  }
  const item = rec.roller.stat === "spell" ? (message.item ?? (await itemOf(message))) : null;
  const stat =
    rec.roller.stat === "spell"
      ? (item?.spellcasting?.counteraction ?? item?.spellcasting?.statistic)
      : (user.skills?.[rec.roller.stat] ?? user.getStatistic?.(rec.roller.stat));
  if (!stat) return null;
  const traits = [...new Set([...(item?.system?.traits?.value ?? []), item?.spellcasting?.tradition].filter(Boolean))];
  return (stat.check ?? stat).roll({
    label,
    traits,
    extraRollOptions: [`acm:counter:${message.id}`, "counteract-check"],
    ...(auto ? { skipDialog: true } : {}),
    ...(rec.hidden || (auto && !user.hasPlayerOwner) ? { messageMode: "gm" } : {}),
  }); /* trap: PF2e checks take messageMode */
}

/** The active GM's page: a counteract check's card (ours). A hero point's reroll takes the first result back first. */
export async function onCounterRoll(check) {
  const ctx = check.flags?.pf2e?.context,
    opt = (ctx?.options ?? []).find(o => o.startsWith("acm:counter:"));
  if (!opt || !isActiveGM()) return null;
  const card = game.messages.get(opt.split(":")[2]);
  if (!card) return null;
  const rec = card.flags?.[ID]?.counter; /* review A14: only the caster's own check, rolled by its owner or a GM */
  if (!rec || (check.actor?.uuid !== rec.caster && check.actor?.token?.actor?.uuid !== rec.caster)) return null;
  if (!check.author?.isGM && !check.actor?.testUserPermission?.(check.author, "OWNER")) return null;
  const roll = check.rolls?.[0];
  if (!roll) return null;
  return resolveCounter(card, { total: roll.total, die: roll.dice?.[0]?.total ?? null, check: check.id, reroll: !!ctx.isReroll });
}

/** Apply a counteract check's result to each picked option (active GM). */
export async function resolveCounter(message, roll) {
  let rec = message?.flags?.[ID]?.counter;
  if (!isActiveGM() || !rec || rec.undone) return null;
  if (rec.state === "done") {
    if (!roll.reroll) return null;
    await undoChanges(rec);
  } else if (rec.state !== "roll") return null;
  const actor = await fromUuid(rec.actor).catch(() => null);
  if (!actor) return null;
  const opts = optionsOn(actor, rec.read),
    rows = [],
    changes = [],
    suppressed = [];
  const name = rec.targetName,
    pub = rec.publicName ?? rec.targetName;
  const met = new Set();
  for (const key of rec.picked ?? []) {
    const o = optionFor(opts, key);
    if (o && met.has(o)) continue;
    met.add(o);
    if (!o) {
      rows.push({ state: "failed", name, label: rec.options.find(x => x.key === key)?.label ?? "it", gone: true });
      continue;
    }
    const res = outcomeFor(o, roll, rec.read, rec.mine);
    const row = {
      state: res.state,
      name,
      pub,
      label: o.label,
      slug: o.named[0] ?? null,
      dc: o.dc,
      rank: o.rank,
      degree: res.degree,
      key,
      hidden: rec.hidden,
    };
    try {
      if (res.state === "counteracted") Object.assign(row, await endOption(actor, o, rec, changes));
      else if (res.state === "suppressed") Object.assign(row, await suppressOption(actor, o, rec, message, changes, suppressed));
      else if (res.state === "reduced" || res.state === "raised")
        Object.assign(row, await changeValue(actor, o, res.state === "raised" ? -res.by : res.by, rec, changes));
    } catch (e) {
      /* 0.14.4: a refused write is said, and what did change still has its Undo */
      console.error(`${ID} | counteract`, e);
      Object.assign(row, { state: "stuck", did: res.state });
    }
    rows.push(row);
  }
  const user = await fromUuid(rec.caster).catch(() => null);
  return message.update({
    [`flags.${ID}.counter`]: {
      ...rec,
      state: "done",
      roll: { total: roll.total, die: roll.die, check: roll.check ?? null, gmOnly: rec.hidden || !user?.hasPlayerOwner },
      rows,
      changes,
      suppressed,
    },
  });
}

/** End an option's source: the effect that gives it (with everything it gives), else the plain copies through the source record. */
async function endOption(actor, o, rec, changes) {
  /* review A1: only an effect is taken off whole; a feat, a worn item or an ability that grants a condition is never deleted */
  const givers = (o.givers ?? [o.giver])
    .map(id => (id ? actor.items.get(id) : null))
    .filter(g => g?.type === "effect" && !rec.read.onlyCondition);
  for (const giver of givers) {
    const kept = [giver.toObject()];
    if (o.kind === "affliction")
      for (const c of actor.items.filter(i => i.type === "condition" && i.flags?.[ID]?.afflicted === giver.id)) kept.push(c.toObject());
    /* review A3: each granted condition's own value, for the Undo */
    const values = Object.fromEntries(
      actor.items
        .filter(i => i.type === "condition" && i.flags?.pf2e?.grantedBy?.id === giver.id && i.value != null)
        .map(i => [i.slug, Number(i.value)])
    );
    await actor.deleteEmbeddedDocuments("Item", [giver.id], RAW);
    if (actor.items.has(giver.id)) throw new Error(`${giver.name} was not taken off`); /* 0.14.4: another module can refuse without an error */
    changes.push({ actor: actor.uuid, kind: "effects", kept, values });
  }
  /* 0.14.3: what is left of it: plain copies (each of its conditions, when an effect of the same spell ended with it) */
  const out = [],
    rest = o.copies.filter(id => actor.items.has(id));
  if (!rest.length && givers.length) return { state: "counteracted" };
  for (const slug of rec.read.onlyCondition ? o.named : [...new Set([...o.named, ...o.slugs])]) {
    const low = await lowerCondition(actor, slug, Infinity, { magic: rec.magic, only: rest });
    if (low.changes?.length) changes.push({ actor: actor.uuid, kind: "lowered", changes: low.changes });
    if (low.blocked && low.blocked !== "none") out.push(low);
  }
  return out.length
    ? {
        state: "held",
        why:
          out
            .map(l => l.why)
            .filter(Boolean)
            .join(", ") || null,
      }
    : { state: "counteracted" };
}

/** Lower (by > 0) or raise (by < 0) an option's copies: Treat Condition's degrees, Moon Radish Soup. */
async function changeValue(actor, o, by, rec, changes) {
  const slug = o.named[0];
  if (!slug) return { state: "failed" };
  if (by > 0) {
    const low = await lowerCondition(actor, slug, by, { magic: rec.magic, only: o.copies });
    if (low.changes?.length) changes.push({ actor: actor.uuid, kind: "lowered", changes: low.changes });
    return low.rows.length ? { from: low.from, to: low.to } : { state: "held", from: low.from, to: low.from, why: low.why ?? null };
  }
  const c = copiesOf(actor, slug)
    .filter(x => o.copies.includes(x.id))
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0];
  if (!c) return { state: "failed" };
  const from = Number(c.value ?? 1) || 1,
    to = from - by;
  await c.item.update({ "system.value.value": to }, RAW);
  if (c.kind === "timed") await c.giver.update({ [`flags.${ID}.timed.value`]: to });
  changes.push({
    actor: actor.uuid,
    kind: "lowered",
    changes: [{ kind: "value", id: c.id, slug, from, to, effect: c.kind === "timed" ? c.giver.id : null }],
  });
  return { from, to };
}

/** Suppress an option until the start of the caster's next turn: its effect (or copies) is taken off and kept, then put back with
    the time it was off added to its start, so its duration doesn't elapse while suppressed. Out of a fight: the GM's. */
async function suppressOption(actor, o, rec, message, changes, suppressed) {
  const caster = await fromUuid(rec.caster).catch(() => null),
    combat = game.combat;
  /* review A10: an unlinked caster by its token's actor (three goblins share one actor id) */
  const who = combat?.started
    ? (combat.combatants.find(c => c.token?.actor?.uuid === caster?.uuid) ??
      (caster?.isToken ? null : combat.combatants.find(c => c.actorId === caster?.id)))
    : null;
  if (!who) return { state: "nosuppress" }; /* review A11: no End button: the rules allow only a suppression */
  const before = changes.length,
    r = await endOption(actor, o, { ...rec, magic: true }, changes);
  if (r.state !== "counteracted") return r;
  const mine = changes.slice(before);
  const id = foundry.utils.randomID();
  for (const c of mine) c.held = id; /* 0.14.3: the Undo puts these back only while they are still off */
  const list = [
    ...(actor.flags?.[ID]?.suppressed ?? []),
    { id, card: message.id, combat: combat.id, who: who.id, at: game.time.worldTime, changes: mine },
  ];
  await actor.update({ [`flags.${ID}.suppressed`]: list });
  suppressed.push({ actor: actor.uuid, id });
  return { state: "suppressed", until: who.name };
}

/** Put back what a suppression took off (its turn came, the fight ended, or an Undo). */
export async function liftSuppression(actor, id, { now = true } = {}) {
  const list = actor?.flags?.[ID]?.suppressed ?? [],
    s = list.find(x => x.id === id);
  if (!s) return false;
  const shift = now ? Math.max(0, game.time.worldTime - (s.at ?? game.time.worldTime)) : 0;
  await actor.update({ [`flags.${ID}.suppressed`]: list.map(x => (x.id === id ? { ...x, lifting: true } : x)) });
  await putBack(
    s.changes.map(c =>
      c.kind !== "effects"
        ? c
        : {
            ...c,
            kept: c.kept.map(k =>
              k.system?.start?.value != null
                ? foundry.utils.mergeObject(foundry.utils.deepClone(k), { "system.start.value": k.system.start.value + shift })
                : k
            ),
          }
    )
  );
  /* review A12: the record goes only once everything is back */
  await actor.update({ [`flags.${ID}.suppressed`]: (actor.flags?.[ID]?.suppressed ?? []).filter(x => x.id !== id) });
  return true;
}

/** Put changes back. */
async function putBack(changes) {
  for (const c of [...changes].reverse()) {
    const actor = await fromUuid(c.actor).catch(() => null);
    if (!actor) continue;
    if (c.kind === "lowered") {
      await asRaw(actor, () => restoreLowered(actor, c.changes));
      continue;
    }
    if (c.kind === "effects") {
      const [eff, ...rest] = c.kept;
      if (actor.items.has(eff._id)) continue;
      await sameHp(actor, () => asRaw(actor, async () => {
        const [made] = await restoreCopies(actor, [eff], RAW);
        const back = rest.filter(k => !actor.items.has(k._id));
        if (back.length) await actor.createEmbeddedDocuments("Item", back, { ...RAW, keepId: true });
        /* a grant comes back at its badge value: give each the value it had */
        for (const [slug, v] of Object.entries(c.values ?? {})) {
          const cond = made
            ? actor.items.find(i => i.type === "condition" && i.flags?.pf2e?.grantedBy?.id === made.id && i.slug === slug)
            : null;
          if (cond && Number(cond.value) !== v) await cond.update({ "system.value.value": v }, RAW);
        }
      }));
    }
  }
}

async function undoChanges(rec) {
  /* 0.14.3: a suppression whose turn has come is over: what it kept off went back then, and may have run out since */
  const off = new Set(),
    /* a card made before 0.14.3 didn't mark them: all it did was suppress */
    unmarked = !!rec.suppressed?.length && !rec.changes?.some(c => c.held) && rec.rows?.every(r => r.state === "suppressed" || r.state === "failed");
  for (const s of rec.suppressed ?? []) {
    const a = await fromUuid(s.actor).catch(() => null),
      list = a?.flags?.[ID]?.suppressed ?? [];
    if (!list.some(x => x.id === s.id)) continue;
    off.add(s.id);
    await a.update({ [`flags.${ID}.suppressed`]: list.filter(x => x.id !== s.id) });
  }
  await putBack((rec.changes ?? []).filter(c => (c.held ? off.has(c.held) : !unmarked || off.size > 0)));
}

/** The GM's Undo. */
export async function undoCounter(message) {
  if (message?.flags?.[ID]?.counter?.state !== "done") return false;
  return undoOnce(message, "counter", rec => undoChanges(rec)); /* code review CM-2 (0.13.5): the one Undo */
}
undoFor("counter", undoCounter);

/** The GM ends a row whose source wasn't known ("End it"), on the active GM's page. */
export async function gmEnd(message, i) {
  const rec = message?.flags?.[ID]?.counter,
    row = rec?.rows?.[i];
  if (!isActiveGM() || !row || row.state !== "gm" || row.done || rec.undone) return null;
  const actor = await fromUuid(rec.actor).catch(() => null);
  if (!actor) return null;
  const o = optionFor(optionsOn(actor, rec.read), row.key);
  if (!o) return null;
  const changes = [...(rec.changes ?? [])];
  let r;
  try {
    r =
      rec.read.mode === "reduce"
        ? await changeValue(actor, o, rec.read.reduce?.[2] ?? 1, rec, changes)
        : await endOption(actor, o, rec, changes);
  } catch (e) {
    console.error(`${ID} | counteract`, e); /* 0.14.4: said on the card */
    r = { state: "stuck" };
  }
  const rows = rec.rows.map((x, j) =>
    j === i ? { ...x, done: r.state === "stuck" ? "it couldn't be changed: by hand" : r.state === "held" ? "held" : rec.read.mode === "reduce" ? `lowered by the GM` : "ended by the GM" } : x
  );
  return message.update({ [`flags.${ID}.counter.rows`]: rows, [`flags.${ID}.counter.changes`]: changes });
}

/** At the start of a turn: the suppressions waiting for this combatant come back; at a fight's end, all of that fight's. */
async function onTurnStart(combatant) {
  const combat = combatant?.parent ?? combatant?.combat;
  if (!combat) return;
  for (const { actor } of actorsAround())
    for (const s of actor.flags?.[ID]?.suppressed ?? [])
      if (s.combat === combat.id && s.who === combatant.id) await liftSuppression(actor, s.id);
}
async function onCombatEnd(combat) {
  for (const { actor } of actorsAround())
    for (const s of actor.flags?.[ID]?.suppressed ?? []) if (s.combat === combat.id) await liftSuppression(actor, s.id);
}
/** On load: a suppression whose fight is gone comes back (review A12: the fight was deleted while no GM was on, or the creature moved scene). */
async function sweepSuppressed() {
  for (const { actor: a } of actorsAround())
    for (const s of a.flags?.[ID]?.suppressed ?? []) if (!game.combats?.get(s.combat)?.started) await liftSuppression(a, s.id);
}

/* ---------- picks from players, rendering, hooks ---------- */

const mayAct = (message, user) => !!user?.isGM || !!message.actor?.testUserPermission?.(user, "OWNER");
/* code review CM-2 (0.13.5): picks and the GM's End go to the active GM's page by the one request (review A15) */
onAsk(
  "counterPick",
  (card, d) => pickCounter(card, d.pick),
  (card, user) => mayAct(card, user)
);
onAsk("counterEnd", (card, d) => gmEnd(card, d.i));
const askGM = (message, what) =>
  what.undo
    ? askUndo(message, "counter")
    : what.pick != null
      ? askActiveGM(message, "counterPick", { pick: what.pick })
      : askActiveGM(message, "counterEnd", { i: what.gmEnd });

const button = (label, fn) => cardButton(label, fn, { what: "counteract" });

export function renderCounter(message, html) {
  const rec = message?.flags?.[ID]?.counter;
  if (!rec || !html?.querySelector) return;
  html.querySelector(".acm-counter")?.remove();
  const gm = game.user.isGM,
    words = rec.hidden && !gm ? [] : counterWords(rec, { gm });
  if (!words.length) return;
  const box = document.createElement("div");
  box.className = "acm-counter";
  box.style.cssText =
    "margin-top:4px;padding:4px 6px;border-top:1px solid var(--color-border-light-2, #999);font-size:var(--font-size-12, 12px);";
  for (const w of words) {
    const p = document.createElement("p");
    p.style.margin = "0";
    p.textContent = w;
    box.append(p);
  }
  const may = mayAct(message, game.user);
  if (rec.state === "choose" && may)
    for (const o of rec.options ?? []) box.append(button(gm ? `${o.label} (${o.src})` : o.label, () => askGM(message, { pick: o.key })));
  if (rec.state === "roll" && may && rec.roller?.fixed == null) box.append(button("Roll counteract", () => rollCounter(message)));
  if (rec.state === "done" && gm && !rec.undone) {
    (rec.rows ?? []).forEach((r, i) => {
      if (r.state === "gm" && !r.done)
        box.append(button(rec.read?.mode === "reduce" ? `Lower ${r.label}` : `End ${r.label}`, () => askGM(message, { gmEnd: i })));
    });
    if ((rec.changes ?? []).length)
      box.append(button("Undo", () => askGM(message, { undo: true }))); /* review A15: on the active GM's page */
  }
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}

export function counterHooks() {
  Hooks.on("createChatMessage", (m, _o, userId) => {
    if (!isActiveGM()) return;
    if ((m.flags?.pf2e?.context?.options ?? []).some(o => o.startsWith("acm:counter:"))) {
      later(() => onCounterRoll(m));
      return;
    }
    const kind = counterCardKind(m);
    if (kind) later(() => handleCounter(m, kind));
  });
  Hooks.once("ready", () => {
    if (!isActiveGM()) return;
    later(sweepSuppressed);
  });
  Hooks.on("pf2e.startTurn", combatant => {
    if (isActiveGM()) later(() => onTurnStart(combatant));
  });
  Hooks.on("deleteCombat", combat => {
    if (isActiveGM()) later(() => onCombatEnd(combat));
  });
}
