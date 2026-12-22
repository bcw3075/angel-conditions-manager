/* The source record (0.13.0, cm-9): what holds each condition (a floor, a lock, a stop on its own decline), the running spells that
   have no effect item (so a hold can last "for the spell's duration"), and the one path that lowers or ends a condition. Every
   feature that lowers or ends a condition goes through lowerCondition, so floors and locks count and every copy is lowered (Rules
   2456: "lowering a value lowers every copy"), the module's own timed copies included. Writes run on the active GM's page. */
import { ID, restoreCopies } from "./effect.mjs";
import { docSync, esc, gmIds, isActiveGM, later, sameHp, tokenOf } from "./shared.mjs";
import { readHolds, tieStands, holdOn, lowerPlan, holdWords, turnEndAt, roundsAlive } from "./sourcelogic.mjs";
import { feetBetween, spaceOf, isCastCard } from "./logic.mjs";
import { spellDuration } from "./spellsavelogic.mjs";

const WORKBENCH = "xdy-pf2e-workbench";
const now = () => game.time?.worldTime ?? 0;
const SECONDS = { rounds: 6, minutes: 60, hours: 3600, days: 86400 };
/** The "holds" setting: floors, locks and steady holds are kept and counted. Off: none is made and none counts. */
export const holdsSettingOn = () => {
  try {
    return game.settings.get(ID, "holds");
  } catch {
    return false;
  }
};

/* ---------- running spells (a spell with a duration and no effect item of its own) ---------- */

/** A caster's running spells: [{ key, uuid, name, slug, rank, dc, at, seconds, targets, token }]. */
export const runningOf = actor => actor?.flags?.[ID]?.running ?? [];
/** Is a running spell still going? In the fight it was cast in, a duration of whole rounds is counted by turns, as the rules time it
    (0.13.3: it ends at the start of its caster's turn, N rounds on; the world clock moves only when a round changes, so a spell cast late in
    a round read as over a turn early); otherwise by world time (a sustained spell counts its whole duration until 0.15.0 reads a missed
    Sustain). at / pos: a turn end's own time and place (turnEndTime), else now. */
export const runningAlive = (actor, key, at = now(), pos = null) => {
  const r = runningOf(actor).find(x => x.key === key);
  if (!r) return false;
  if (!Number.isFinite(r.seconds)) return true;
  const rt = CONFIG.time?.roundTime || 6,
    combat = r.cast?.combat ? game.combats?.get(r.cast.combat) : null;
  const casterIdx = combat ? combat.turns.findIndex(t => t.id === r.cast.who) : -1;
  if (combat?.started && casterIdx >= 0 && r.seconds % rt === 0 && Number.isFinite(r.cast.round)) {
    const here = pos?.combat === combat.id ? pos : { round: combat.round, idx: combat.turn };
    return roundsAlive({ round: r.cast.round, rounds: r.seconds / rt, casterIdx }, here);
  }
  return at - r.at < r.seconds;
};

/** A turn end's own time and place (0.13.3), read in the pf2e.endTurn hook before anything awaits (`combat.previous` moves on):
    { at: the world time before core's advance for this turn change (it sends the time before the fight's update, so a 1-round hold would
    read as over before the turn that closes the round has ended), pos: { combat, round, idx } of the turn that ended }. */
export function turnEndTime(combatant) {
  const combat = combatant?.parent ?? combatant?.combat,
    p = combat?.previous;
  const mine = !!combat && !!p && p.combatantId === combatant.id && Number.isFinite(p.round);
  const closed = mine && (p.round < combat.round || (p.round === combat.round && Number.isFinite(p.turn) && p.turn < combat.turn));
  let delta = null;
  if (closed) {
    try {
      delta = combat.getTimeDelta(p.round, p.turn, combat.round, combat.turn);
    } catch (e) {
      delta = null;
    }
  }
  const at = turnEndAt(now(), { closed, rounds: closed ? combat.round - p.round : 0, delta, roundTime: CONFIG.time?.roundTime ?? 6 });
  const idx = mine ? combat.turns.findIndex(t => t.id === combatant.id) : -1;
  return { at, pos: mine && idx >= 0 ? { combat: combat.id, round: p.round, idx } : null };
}

/** The turn a spell is cast in, when its caster is in a running encounter: { combat, round, who } (0.13.2: a sustained spell cast
    this turn lasts until the end of the next). */
export function castTurn(caster) {
  const has = c => !!c?.started && c.combatants.some(x => x.actor === caster || x.actor?.uuid === caster?.uuid);
  const combat = has(game.combat)
    ? game.combat
    : (game.combats?.find(has) ?? null); /* live test 1: the viewed fight first, when a creature is in two */
  const who = combat?.combatants.find(x => x.actor === caster || x.actor?.uuid === caster?.uuid) ?? null;
  /* review E2: a cast outside the caster's own turn (a reaction) must be Sustained on its next turn */
  return combat && who ? { combat: combat.id, round: combat.round, who: who.id, own: combat.combatant?.id === who.id } : null;
}

/** Keep a real cast with a duration as a running spell on its caster (active GM). Answers the record or null. Since 0.13.2 every real
    cast is recorded as its card posts (main.mjs), and a recast of the same card keeps the first record. */
export async function recordRunning(message, { cast } = {}) {
  if (!isActiveGM() || !isCastCard(message)) return null;
  const had = message.actor ? runningOf(message.actor).find(r => r.key === message.id) : null;
  if (had) return had;
  const spell = message.item,
    caster = message.actor;
  if (!spell || !caster) return null;
  const d = spell.system?.duration ?? {},
    sustained = !!d.sustained;
  const dur = spellDuration(d.value, false) ?? (sustained ? spellDuration(String(d.value ?? "").replace(/^up to\s+/i, ""), false) : null);
  if (!dur) return null; /* instantaneous, "until the next time you make your daily preparations", varies: nothing to time */
  const rec = {
    key: message.id,
    uuid: spell.uuid ?? message.flags?.pf2e?.origin?.uuid ?? null,
    name: spell.name,
    slug: spell.slug ?? null,
    rank: Number(message.flags?.pf2e?.origin?.castRank) || spell.rank || null,
    dc: spell.spellcasting?.statistic?.dc?.value ?? null,
    at: now(),
    seconds: dur.value * (SECONDS[dur.unit] ?? 0),
    sustained,
    token: message.token?.uuid ?? null,
    targets: [...new Set(message.flags?.[ID]?.targets ?? [])],
    cast: cast !== undefined ? cast : castTurn(caster),
    kept: null,
  }; /* review B2: the turn as the card arrived, when the hook read it */
  const list = runningOf(caster)
    .filter(r => r.key !== rec.key && (!Number.isFinite(r.seconds) || now() - r.at < r.seconds + 86400))
    .slice(-19);
  await caster.update({ [`flags.${ID}.running`]: [...list, rec] });
  return rec;
}

/* ---------- holds ---------- */

/** A creature's holds: [{ id, slug, kind, min, except, ties, words, source: { name, item, actor, token, effect, running, center, feet }, at, turn }]. */
export const holdsOf = actor => actor?.flags?.[ID]?.holds ?? [];

const docOf = t => t?.document ?? t ?? null;

/** Has the turn a "turn" tie waits for come? turn: { combat, round, at (turn index when made), who (combatant id), edge }. */
function turnPassed(t) {
  const combat = game.combats?.get(t?.combat);
  if (!combat) return true; /* the fight is over */
  const idx = combat.turns.findIndex(c => c.id === t.who);
  if (idx < 0) return true;
  const cur = t.cur ? combat.turns.findIndex(c => c.id === t.cur) : -1,
    at = cur >= 0 ? cur : t.at; /* review A10: by id, so a re-sort doesn't shift it */
  const round = idx > at ? t.round : t.round + 1; /* its next turn: later this round, else next round */
  if (combat.round > round) return true;
  if (combat.round < round) return false;
  return t.edge === "end" ? combat.turn > idx : combat.turn >= idx;
}

/** Whether each of a hold's ties stands, as tieStands reads it. */
function stateFor(actor, h, at = now(), pos = null) {
  const s = h.source ?? {},
    st = { now: at, at: h.at };
  const conds = actor.itemTypes?.condition ?? [];
  st.conditions = conds.map(c => c.slug);
  st.persistentTypes = conds
    .filter(c => c.slug === "persistent-damage")
    .map(c => c.system?.persistent?.damageType)
    .filter(Boolean);
  if (s.effect) st.effectAlive = actor.items.has(s.effect);
  if (s.running) {
    const caster = s.actor ? docSync(s.actor) : null;
    st.runningAlive = caster ? runningAlive(caster, s.running, at, pos) : false;
  }
  if (s.affliction) st.afflictionAlive = actor.items.has(s.affliction);
  if (s.item) {
    const it = actor.items.get(s.item);
    st.itemKept = !!it && (it.isInvested ?? it.isEquipped ?? true) !== false;
  }
  if (h.turn) st.turnPassed = turnPassed(h.turn);
  else if ((h.ties ?? []).some(t => t.k === "turn")) st.turnPassed = true; /* review A-C: a turn tie with no fight to count it in ends */
  if ((h.ties ?? []).some(t => t.k === "area")) {
    const center = s.center ? docSync(s.center) : null,
      me = tokenOf(actor);
    const feet = h.ties.find(t => t.k === "area")?.feet ?? s.feet;
    if (center && me && center.parent && center.parent === me.parent && Number.isFinite(feet)) {
      const grid = center.parent.grid?.size ?? 100,
        sq = center.parent.grid?.distance ?? 5;
      st.inArea = feetBetween(spaceOf(center, grid), spaceOf(me, grid), sq) <= feet;
    } else st.inArea = false; /* the source's token is gone or elsewhere: it no longer holds */
  }
  return st;
}

/** Does a hold stand now? Every tie must; a tie the module can't test ("gm") stands while its condition does. */
export function holdStands(actor, h, { at, pos } = {}) {
  const st = stateFor(actor, h, at ?? now(), pos ?? null);
  if (!st.conditions.includes(h.slug) && Date.now() - (h.made ?? 0) > 3000) return false; /* nothing left to hold */
  return (h.ties ?? []).every(t => tieStands(t, st));
}

/** The holds on one condition, each marked standing or not (no write). */
export const holdsOn = (actor, slug, { at, pos } = {}) =>
  !holdsSettingOn()
    ? []
    : holdsOf(actor)
        .filter(h => h.slug === slug)
        .map(h => ({ ...h, standing: holdStands(actor, h, { at, pos }) }));

/** Drop the holds that no longer stand (active GM). */
export async function pruneHolds(actor) {
  if (!isActiveGM() || !actor) return 0;
  const all = holdsOf(actor),
    keep = all.filter(h => holdStands(actor, h));
  if (keep.length !== all.length) await actor.update({ [`flags.${ID}.holds`]: keep });
  return all.length - keep.length;
}

/** Add holds to a creature. holds: readHolds' rows; source: { name, item, actor, token, effect, running, affliction, center, feet };
    turnOf: the combatant whose next turn a "turn" tie waits for. A hold whose ties can't be tested here (gm, or an area with no
    center) is not kept: it goes back in `left` for the GM's line (a hold nothing ends would keep a condition for ever). */
export async function addHolds(actor, holds, source = {}, { turnOf = null } = {}) {
  if (!actor || !holds?.length) return { added: [], left: [] };
  if (!holdsSettingOn()) return { added: [], left: [...holds] }; /* setting off: the GM's line says it */
  const added = [],
    left = [];
  for (const h of holds) {
    const ties = (h.ties ?? []).map(t => (t.k === "running" && !source.running && source.effect ? { k: "effect" } : t));
    const testable = ties.every(
      t =>
        t.k === "time" ||
        (t.k === "turn" && turnOf) ||
        (t.k === "running" && source.running) ||
        (t.k === "effect" && source.effect) ||
        (t.k === "area" && source.center && (t.feet || source.feet)) ||
        t.k === "persistent" ||
        (t.k === "affliction" && source.affliction) ||
        (t.k === "item" && source.item) ||
        t.k === "condition"
    );
    if (!testable) {
      left.push(h);
      continue;
    }
    const combat = turnOf?.parent ?? turnOf?.combat ?? null;
    added.push({
      id: foundry.utils.randomID(),
      slug: h.slug,
      kind: h.kind,
      min: h.min ?? null,
      except: h.except ?? null,
      ties,
      ...(h.own ? { own: true } : {}),
      words: h.words ?? "",
      source,
      at: now(),
      made: Date.now(),
      turn:
        ties.some(t => t.k === "turn") && combat
          ? {
              combat: combat.id,
              round: combat.round,
              at: combat.turn,
              cur: combat.combatant?.id ?? null,
              who: turnOf.id,
              edge: ties.find(t => t.k === "turn").edge,
            }
          : null,
    });
  }
  if (added.length) await actor.update({ [`flags.${ID}.holds`]: [...holdsOf(actor).filter(h => holdStands(actor, h)), ...added] });
  return { added, left };
}

/** Take holds off again by id (an Undo). */
export async function dropHolds(actor, ids = []) {
  if (!actor || !ids.length) return;
  const keep = holdsOf(actor).filter(h => !ids.includes(h.id));
  await actor.update({ [`flags.${ID}.holds`]: keep });
}

/** Holds read from an effect's own text and its source's, for the creature that bears it ("You can't reduce the value of your
    sickened condition below 1 for 1 hour": Fungal Rot; the Deadweight Mutagen's encumbered; a spell effect "for the spell's
    duration"). Sentences about enemies or allies are someone else's (an aura's): left out. Active GM, on createItem. */
export async function holdsFromEffect(effect) {
  const actor = effect?.actor;
  /* 0.14.5 (live test): the module's own afflictions keep their locks themselves (afflict.mjs), so nothing is left to the GM */
  const flags = effect?.flags?.[ID];
  if (!isActiveGM() || !holdsSettingOn() || !actor || effect.type !== "effect" || flags?.timed || flags?.affliction) return null;
  const parts = [effect.system?.description?.value ?? ""];
  const link = /@UUID\[([^\]]+)\]/.exec(parts[0])?.[1],
    from = /conditionitems/.test(link ?? "") ? null : link, /* a condition's own text holds nothing */
    origin = effect.system?.context?.origin?.item ?? null;
  for (const u of [from, origin].filter(Boolean)) {
    const it = await fromUuid(u).catch(() => null);
    if (it?.system?.description?.value) parts.push(it.system.description.value);
  }
  const given = (effect.system?.rules ?? [])
    .filter(r => r.key === "GrantItem" && /conditionitems/i.test(r.uuid ?? ""))
    .map(r => String(r.uuid).split(".").pop().toLowerCase());
  const own = s => !/\b(?:enem(?:y|ies)|all(?:y|ies)|creatures? (?:in|within) (?:the|your))\b/i.test(s.words);
  /* live test: a paragraph that opens with a bold label is one case of several (Fungal Rot's "Severe Backlash"), not what the effect
     always does: left out, so a moderate backlash's sickened isn't held; and the same sentence read twice (the effect and its
     source both quote it) makes one hold */
  const plain = parts.map(h => String(h).replace(/<p>\s*<strong>[\s\S]*?<\/p>/gi, " ")).join(" ");
  const seen = new Set(),
    holds = readHolds(plain, { given })
      .filter(own)
      .filter(h => {
        const k = `${h.slug}|${h.kind}|${h.min}|${h.except}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      /* 0.14.4: an effect that says "while in the area" is the area: PF2e takes it off as the creature leaves */
      .map(h => ({ ...h, ties: h.ties.map(t => (t.k === "area" ? { k: "effect" } : t)) }));
  if (!holds.length) return null;
  const res = await addHolds(actor, holds, { name: effect.name, effect: effect.id, item: null, actor: actor.uuid });
  /* 0.14.4: what can't be timed was dropped without a word: the GM is told */
  const left = [...new Set(res.left.map(h => h.words).filter(Boolean))],
    tok = tokenOf(actor);
  if (left.length)
    await ChatMessage.implementation
      .create({
        speaker: ChatMessage.implementation.getSpeaker({ actor, token: tok }),
        whisper: gmIds(),
        content: `<p>${esc(`Yours to keep track of: ${effect.name} on ${tok?.name ?? actor.name}, "${left.join(" ")}" When that ends can't be told here, so nothing is held.`)}</p>`,
        flags: { [ID]: { handled: true, holdLeft: { actor: actor.uuid, effect: effect.id } } },
      })
      .catch(e => console.warn(`${ID} | holds`, e));
  return res.added.length ? res : null;
}

/* ---------- the one lowering path ---------- */

/** The module's timed-condition effect that gives a condition, or null. */
const timedGiver = c => {
  const g = c?.flags?.pf2e?.grantedBy?.id ? c.actor?.items?.get(c.flags.pf2e.grantedBy.id) : null;
  return g?.flags?.[ID]?.timed ? g : null;
};
const afflictionGiver = c => {
  const id = c?.flags?.[ID]?.afflicted;
  const e = id ? c.actor?.items?.get(id) : null;
  return e?.flags?.[ID]?.affliction ? e : null;
};

/** Every copy of a condition on a creature: [{ id, value, item, kind: "base"|"timed"|"affliction"|"granted", giver, locked }]. A
    poison or disease whose text says its condition can't be reduced locks the copy it gives (0.6.0's noReduce). */
export function copiesOf(actor, slug) {
  return (actor?.itemTypes?.condition ?? [])
    .filter(c => c.slug === slug)
    .map(c => {
      const timed = timedGiver(c),
        aff = afflictionGiver(c),
        granted = !timed && !aff && !!c.flags?.pf2e?.grantedBy?.id;
      const kind = timed ? "timed" : aff ? "affliction" : granted ? "granted" : "base";
      const locked = aff ? (aff.flags[ID].affliction.noReduce ?? []).includes(slug) : false;
      return {
        id: c.id,
        value: c.value ?? null,
        item: c,
        kind,
        giver: timed ?? aff ?? (granted ? c.actor.items.get(c.flags.pf2e.grantedBy.id) : null),
        locked,
      };
    });
}

/** Put a plain condition (one with no end of its own) on a creature at a value (0.14.3). A copy that an effect, a timed condition or an
    affliction gives ends with it, so it never counts as having it already: the plain copy goes on beside it. source: more data for a
    new one ({ flags }). Answers { state: "made" | "raised" | "already" | "kept", id, from, to }: from and to are the plain copy's own
    values, to what it really arrived at (Bravery lowers it on the way in); kept: refused altogether. */
export async function gainPlain(actor, slug, value = null, { source = null } = {}) {
  const had =
      copiesOf(actor, slug)
        .filter(c => c.kind === "base")
        .sort((a, b) => (Number(b.value) || 0) - (Number(a.value) || 0))[0]?.item ?? null,
    from = had ? Number(had.value ?? 1) || 1 : 0;
  if (had && (!value || from >= value)) return { state: "already", id: had.id, from, to: from };
  if (had) {
    await game.pf2e.ConditionManager.updateConditionValue(had.id, actor, value);
    const to = Number(actor.items.get(had.id)?.value ?? from) || from;
    return { state: to > from ? "raised" : "already", id: had.id, from, to };
  }
  const cond = game.pf2e.ConditionManager.getCondition(slug);
  if (!cond) return { state: "kept", id: null, from: 0, to: 0 };
  if (value && cond.system?.value?.isValued) cond.updateSource({ "system.value.value": Number(value) });
  if (source) cond.updateSource(source);
  const [made] = await actor.createEmbeddedDocuments("Item", [cond.toObject()]);
  const now = made ? actor.items.get(made.id) : null;
  return now ? { state: "made", id: now.id, from: 0, to: Number(now.value ?? 1) || 1 } : { state: "kept", id: null, from: 0, to: 0 };
}

/** Lower a condition by `by` (Infinity: end it) on every copy, through its holds. opts: magic (opens an "except by magic" lock),
    turnEnd (the condition's own decline: a "steady" hold stops it), floor (a floor from outside: an aura at turn end), ignore (the
    holds a feature itself is ending), only: the ids of the copies to touch (ending one source's copy, not the others'). Answers { slug, from, to, rows: [{ id, from, to }], blocked, why, changes } where changes is
    what the Undo needs (restoreLowered). Active GM only. */
export async function lowerCondition(
  actor,
  slug,
  by = 1,
  { magic = false, turnEnd = false, floor = 0, why = null, only = null, at, pos } = {}
) {
  const out = { slug, from: 0, to: 0, rows: [], blocked: null, why: null, changes: [] };
  if (!actor) return { ...out, blocked: "none" };
  const copies = copiesOf(actor, slug).filter(
    c => !only || only.includes(c.id)
  ); /* only: one source's copy (a new save ends that source's) */
  if (!copies.length) return { ...out, blocked: "none" };
  out.from = Math.max(...copiesOf(actor, slug).map(c => Number(c.value ?? 1) || 1)); /* review A4: from and to both over every copy */
  const holds = holdsOn(actor, slug, { at, pos }),
    hold = holdOn(holds, { magic }); /* at, pos: a turn end's own time and place (turnEndTime) */
  if (slug === "frightened") hold.floor = Math.max(hold.floor, Number(actor.flags?.[WORKBENCH]?.condition?.frightened?.min) || 0);
  hold.floor = Math.max(hold.floor, Number(floor) || 0);
  const standing = hold.by;
  /* 0.14.4: a steady hold of "this fear" keeps only the copy its own effect gives; the others go down as always */
  const steady = standing.filter(h => h.kind === "steady"),
    ownBy = turnEnd ? steady.filter(h => h.own && h.source?.effect).map(h => h.source.effect) : [];
  if (turnEnd && steady.length > ownBy.length)
    return {
      ...out,
      to: out.from,
      blocked: "steady",
      why:
        standing
          .filter(h => h.kind === "steady")
          .map(h => h.source?.name)
          .filter(Boolean)
          .join(", ") || null,
    };
  /* a frightened an effect grants and won't let go (another module's or PF2e's) is the effect's to end: its own decline leaves it
     alone, as Workbench did (turns feature); this module's own timed copies do decline (review B10) */
  const kept = copies.filter(c => ownBy.includes(c.item.flags?.pf2e?.grantedBy?.id));
  if (kept.length === copies.length) return { ...out, to: out.from, blocked: "steady", why: kept[0].giver?.name ?? null };
  const free = copies.filter(c => !c.locked && !kept.includes(c) && !(turnEnd && c.kind === "granted" && c.item.isLocked));
  if (!free.length) return { ...out, to: out.from, blocked: "lock", why: copies[0].giver?.name ?? null };
  const plan = lowerPlan(free, by, hold);
  if (plan.blocked)
    return {
      ...out,
      to: out.from,
      blocked: plan.blocked,
      why:
        standing
          .filter(h => h.kind === (plan.blocked === "lock" ? "lock" : "floor"))
          .map(h => h.source?.name)
          .filter(Boolean)
          .join(", ") || why,
    };
  for (const r of plan.rows) {
    const c = copies.find(x => x.id === r.id),
      item = c.item;
    if (r.to <= 0) {
      if (c.kind === "timed") {
        out.changes.push({ kind: "effect", kept: c.giver.toObject(), slug, from: r.from });
        await actor.deleteEmbeddedDocuments("Item", [c.giver.id]);
      } else if (c.kind === "granted" && item.isLocked) {
        r.to = r.from;
        r.held = c.giver?.name ?? "an effect";
        continue;
      } /* an effect's grant won't let it go alone: the GM's */
      else {
        out.changes.push({ kind: "item", kept: item.toObject(), slug, from: r.from });
        await actor.deleteEmbeddedDocuments("Item", [item.id]);
      }
    } else {
      out.changes.push({ kind: "value", id: item.id, slug, from: r.from, to: r.to, effect: c.kind === "timed" ? c.giver.id : null });
      await item.update({ "system.value.value": r.to });
      if (c.kind === "timed") await c.giver.update({ [`flags.${ID}.timed.value`]: r.to });
    }
    out.rows.push(r);
  }
  const left = copiesOf(actor, slug);
  out.to = left.length ? Math.max(...left.map(c => Number(c.value ?? 1) || 1)) : 0;
  if (!out.rows.length) out.blocked = plan.rows.some(r => r.held) ? "held" : "floor";
  out.floor = hold.floor || null;
  out.why = out.blocked
    ? standing
        .map(h => h.source?.name)
        .filter(Boolean)
        .join(", ") || why
    : null;
  return out;
}

/** End a condition (every copy), through its holds. */
export const endCondition = (actor, slug, opts = {}) => lowerCondition(actor, slug, Infinity, opts);

/** Put back what a lowering did (the GM's Undo), only where nothing has moved it since. Answers how many changes were put back. */
export async function restoreLowered(actor, changes = []) {
  if (!actor) return 0;
  return changes.some(c => c.slug === "drained") ? sameHp(actor, () => putBackLowered(actor, changes)) : putBackLowered(actor, changes);
}
async function putBackLowered(actor, changes) {
  const RAW = { [ID]: { raw: true } }; /* review A2: every page's on-gain hooks (lowering) leave an Undo's writes alone */
  let n = 0;
  for (const c of [...changes].reverse()) {
    if (c.kind === "value") {
      const it = actor.items.get(c.id);
      if (!it || Number(it.value) !== Number(c.to)) continue;
      await it.update({ "system.value.value": c.from }, RAW);
      if (c.effect && actor.items.has(c.effect)) await actor.items.get(c.effect).update({ [`flags.${ID}.timed.value`]: c.from });
      n++;
    } else if (c.kind === "effect") {
      if (actor.items.has(c.kept._id)) continue;
      const [eff] = await restoreCopies(actor, [c.kept], RAW);
      /* the grant makes a new condition at the effect's badge value: give it the value it had */
      const cond = eff ? actor.items.find(i => i.type === "condition" && i.flags?.pf2e?.grantedBy?.id === eff.id) : null;
      if (cond && c.from && Number(cond.value) !== Number(c.from)) await cond.update({ "system.value.value": c.from }, RAW);
      n++;
    } else if (c.kind === "item") {
      if (actor.items.has(c.kept._id)) continue;
      await actor.createEmbeddedDocuments("Item", [c.kept], { ...RAW, keepId: true });
      n++;
    }
  }
  return n;
}

/* ---------- hold cards from the GM's timed-condition tool, and the Timers list's lines ---------- */

/** Holds the GM asks for in the timed-condition tool (cm-11: a hand-placed condition is plain; the GM gives it a hold here when it
    matters): tied to the tool's effect. kind: floor (min), lock, steady. */
export async function holdFromTool(actor, effect, { slug, floor = null, lock = false, steady = false, source = "" } = {}) {
  const holds = [];
  if (Number(floor) > 0) holds.push({ slug, kind: "floor", min: Math.floor(Number(floor)), ties: [{ k: "effect" }] });
  if (lock) holds.push({ slug, kind: "lock", except: null, ties: [{ k: "effect" }] });
  if (steady) holds.push({ slug, kind: "steady", ties: [{ k: "effect" }] });
  if (!holds.length) return null;
  return addHolds(actor, holds, { name: source || effect.name, effect: effect.id, actor: actor.uuid });
}

/** The Timers list's hold lines for a creature: ["Frightened can't go below 1 (Dirge of Doom, while in the area)"]. */
export const holdLines = actor =>
  holdsOf(actor)
    .filter(h => holdStands(actor, h))
    .map(h => holdWords({ ...h, source: h.source?.name }));

/** Wire the hooks (main.mjs, at init). */
export function sourceHooks() {
  Hooks.on("createItem", item => {
    if (isActiveGM() && item.type === "effect") later(() => holdsFromEffect(item)).catch?.(e => console.error(`${ID} | holds`, e));
  });
}
