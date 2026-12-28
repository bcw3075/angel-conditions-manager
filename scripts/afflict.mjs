/* Afflictions (0.6.0): a poison or disease from a failed save goes on as an effect that keeps its stages; the conditions of each
   stage go on with it and its damage is applied; when a stage's time is up (the clock, or the creature's own turns in an encounter)
   the creature saves again and the stage goes up or down. A creature a player owns gets a Save button; any other is rolled on the
   active GM's page. A Strike that hits with a poison (its attack effects) asks for the first save the same way. All automatic work
   on the active GM's page. (PF2e 8.7.0's own affliction item throws in a release build.) */
import { ID, restoreCopies, handedOver } from "./effect.mjs";
import { actorsOfTurn } from "./turns.mjs";
import { mirrorSettled } from "./mirror.mjs";
import { traitOptions } from "./dclogic.mjs";
import { usesDying } from "./dying.mjs";
import { CRITICAL } from "./dyinglogic.mjs";
import { addHolds, dropHolds, holdsOf } from "./sources.mjs";
import { putTimed } from "./timers.mjs";
import {
  button as cardButton,
  actorsAround,
  askUndo,
  damageCardAfter,
  damageRollClass,
  docSync,
  inlineDc,
  drainedTook,
  esc,
  giveBack,
  hpOf,
  isActiveGM,
  later,
  lostToFlat,
  askActiveGM,
  onAsk,
  pause,
  tokenOf,
  undoFor,
  undoOnce,
} from "./shared.mjs";
import {
  parseAffliction,
  isAfflictionItem,
  initialStage,
  exposeAgain,
  stageAfterSave,
  afflictWords,
  gmWords,
  otherSave,
  immuneTo,
  nextDue,
  secondsOf,
  stageWords,
  pickOneOf,
  conditionWords,
  durationWords,
} from "./afflictlogic.mjs";
import { otherSavesOn } from "./spellsaves.mjs";
import { onStrikeRiders } from "./riders.mjs";
import { REROLL_WITHIN, cap } from "./commonlogic.mjs";

export const afflictOn = () => {
  try {
    return game.settings.get(ID, "afflictions");
  } catch {
    return false;
  }
};
const now = () => game.time.worldTime;
const Forced = v => new foundry.data.operators.ForcedReplacement(v);
const slugOf = s =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const TRAITS = ["poison", "disease", "curse", "virulent", "inhaled", "ingested", "injury", "contact"];

/** The affliction kept on an effect, or null. */
export const afflictionOf = item => (item?.type === "effect" ? (item.flags?.[ID]?.affliction ?? null) : null);
/** A creature's affliction effects. */
export const afflictionsOf = actor => (actor?.itemTypes?.effect ?? []).filter(e => afflictionOf(e));
/** The affliction effect that gave a condition (0.6.0), or null. */
export function afflictedBy(item) {
  const id = item?.flags?.[ID]?.afflicted;
  if (!id) return null;
  const e = item.actor?.items?.get(id);
  return afflictionOf(e) ? e : null;
}
/** Is the creature in the running encounter? Then rounds count on its own turns. */
const fighting = actor => {
  const c = actor?.combatant;
  return !!(c && c.parent?.started);
};
const maxStage = aff => Math.min(aff.cap ?? Infinity, Math.max(...aff.stages.map(s => s.n))); /* 0.14.4: cap: Curse of Death on a success */
const stageLen = aff => {
  const s = aff.stages.find(x => x.n === aff.stage);
  return s?.rolled ?? s?.duration ?? null;
};
const turnsFor = (actor, len) =>
  len?.unit === "rounds" && Number.isFinite(Number(len.value)) && fighting(actor) ? { left: Number(len.value), armed: false } : null;
/** A length with dice in it, rolled ({ value: "1d4", unit } to { value: 3, unit }). */
async function rolled(len) {
  if (!len || Number.isFinite(Number(len.value))) return len;
  const r = await new Roll(String(len.value)).evaluate();
  return { value: r.total, unit: len.unit, formula: String(len.value) };
}

/** Whom an affliction's cards go to: a creature a player owns, the GMs and its owners; any other, the GMs only. */
export function recipients(actor) {
  const gms = game.users.filter(u => u.isGM).map(u => u.id);
  if (!actor?.hasPlayerOwner) return gms;
  return [...new Set([...gms, ...game.users.filter(u => !u.isGM && actor.testUserPermission?.(u, "OWNER")).map(u => u.id)])];
}

/** The module's card about an affliction. kind: start, onset, again, save, due, max, cured, exposed; to the GM alone (0.14.4): immune, other,
    unsure, unread. extra: { kept, seq, undo, ... }; gm in it: more lines only the GM sees. */
const GM_ONLY = ["immune", "other", "unsure", "unread"];
async function postCard(actor, effect, kind, r, extra = {}) {
  const token = tokenOf(actor),
    name = token?.name ?? actor.name;
  const words = afflictWords({ ...r, name, kind }),
    gm = [...gmWords({ ...r, name, kind }), ...(extra.gm ?? [])];
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ token: token?.document ?? token, actor }),
    content: `<p>${esc(words)}</p>`,
    whisper: GM_ONLY.includes(kind) ? game.users.filter(u => u.isGM).map(u => u.id) : recipients(actor),
    flags: {
      [ID]: {
        handled: true,
        afflictCard: { kind, actor: actor.uuid, effect: effect?.id ?? null, words, at: Date.now(), undone: false, stageSeq: r.aff?.seq ?? null, ...extra, ...(gm.length ? { gm } : {}) },
      },
    },
  });
}

/** The effect's name: the affliction, with its stage. */
const effectName = aff => `${aff.source} (${aff.stage ? `stage ${aff.stage}` : "onset"})`;

const givenBy = (actor, effect) => actor.items.filter(i => i.type === "condition" && i.flags?.[ID]?.afflicted === effect.id);

/** Put a stage's conditions on, with the effect as their giver: the last stage's others go, one both stages have only changes its value
    (0.14.4: put on anew, drained took its hit points again at every save). Its floors and locks go with it. Answers the hit points taken. */
async function stageConditions(actor, effect, aff) {
  const s = aff.stages.find(x => x.n === aff.stage),
    want = new Map();
  for (const c of [...(s?.conditions ?? []), ...(s?.picked ?? [])]) {
    const had = want.get(c.slug);
    if (!had || Number(c.value) > Number(had.value ?? 1)) want.set(c.slug, c);
  }
  const old = givenBy(actor, effect),
    keep = old.filter((i, n) => want.has(i.slug) && old.findIndex(x => x.slug === i.slug) === n),
    gone = old.filter(i => !keep.includes(i)).map(i => i.id);
  if (gone.length) await actor.deleteEmbeddedDocuments("Item", gone);
  const before = hpOf(actor)?.value ?? null;
  let steps = 0;
  for (const i of keep) {
    const v = Number(want.get(i.slug).value) || 1;
    if (!i.system?.value?.isValued || Number(i.value) === v) continue;
    if (i.slug === "drained") steps += Math.max(0, v - Number(i.value));
    await i.update({ "system.value.value": v });
  }
  const make = [];
  for (const c of want.values()) {
    if (keep.some(i => i.slug === c.slug)) continue;
    const cond = game.pf2e.ConditionManager.getCondition(c.slug);
    if (!cond) continue;
    cond.updateSource({ "flags.pf2e.grantedBy.id": effect.id, [`flags.${ID}.afflicted`]: effect.id });
    if (cond.system?.value?.isValued && Number(c.value) > 1) cond.updateSource({ "system.value.value": Number(c.value) });
    make.push(cond.toObject());
  }
  const made = make.length ? await actor.createEmbeddedDocuments("Item", make) : [];
  for (const m of made) if (m?.slug === "drained") steps += Number(actor.items.get(m.id)?.value ?? m.value) || 1;
  const took = steps ? await drainedTook(actor, before, steps) : 0;
  await stageHolds(actor, effect, aff, s);
  return took;
}

/** The floors and the locks that magic opens (0.14.4: "can't reduce its sickened value below 1"), on the creature while the affliction, or
    this stage of it, lasts. A plain lock is on the affliction's own copy instead (noReduce). */
async function stageHolds(actor, effect, aff, s) {
  const old = holdsOf(actor).filter(h => h.source?.affliction === effect.id).map(h => h.id);
  if (old.length) await dropHolds(actor, old);
  const rows = [...(aff.holds ?? []), ...(s?.holds ?? []).filter(h => !plainLock(h))].map(h => ({
    ...h,
    ties: [{ k: "affliction" }, ...(h.while ? [{ k: "persistent", type: h.while }] : [])],
  }));
  if (rows.length) await addHolds(actor, rows, { name: aff.source, affliction: effect.id });
}
const plainLock = h => h.kind === "lock" && !h.except && !h.while;

/** A stage's damage, applied through PF2e (immunities and resistances count); persistent damage goes on as its condition.
    critical (0.14.15): the save that brought the stage was a critical failure, so a knock-out by it gives dying 2.
    Answers its words; undo ({ cards: [damage-taken card ids], items: [persistent condition ids] }) is filled as it goes, for a later Undo
    or reroll. */
async function stageDamage(actor, aff, undo, critical = false) {
  const s = aff.stages.find(x => x.n === aff.stage),
    out = [];
  if (!s?.damage?.length) return "";
  const plain = s.damage.filter(d => !d.persistent);
  if (plain.length) {
    const DamageRoll = damageRollClass() ?? Roll; /* code review CM-6 (0.13.5): warned once when PF2e no longer has it */
    const f = plain.length > 1 ? `{${plain.map(d => `${d.formula}[${d.type}]`).join(",")}}` : `${plain[0].formula}[${plain[0].type}]`;
    const roll = await new DamageRoll(f).evaluate();
    const token = tokenOf(actor),
      doc = token?.document ?? token,
      what = `${roll.total} ${plain.map(d => d.type).join(" and ")} damage (${roll.formula})`;
    if (doc) {
      const before = new Set(game.messages.contents.slice(-20).map(m => m.id));
      await actor.applyDamage({
        damage: roll,
        token: doc,
        rollOptions: new Set([...aff.traits.map(t => `item:trait:${t}`), ...aff.traits, ...(critical ? [CRITICAL] : [])]),
        breakdown: [`${aff.source}, stage ${aff.stage}: ${roll.formula}`],
      });
      const card = damageCardAfter(before, actor);
      if (card) undo.cards.push(card.id);
      /* PF2e posts the damage-taken card to everyone: a creature no player owns keeps its affliction's damage to the GMs */
      if (card && aff.hidden && !card.whisper?.length) await card.update({ whisper: game.users.filter(u => u.isGM).map(u => u.id) });
      out.push(`${what} applied`);
    } else out.push(`${what} to apply by hand (no token on this scene)`);
  }
  for (const d of s.damage.filter(x => x.persistent)) {
    const c = game.pf2e.ConditionManager.getCondition("persistent-damage");
    if (!c) continue;
    c.updateSource({ system: { persistent: { formula: d.formula, damageType: d.type, dc: 15 } } });
    const [made] = await actor.createEmbeddedDocuments("Item", [c.toObject()]);
    if (made) undo.items.push(made.id);
    out.push(`persistent ${d.formula} ${d.type}`);
  }
  return out.join("; ");
}

/** A stage's conditions with a time of their own (0.14.4: "paralyzed for 2d4 hours"): timed conditions, which the affliction's end leaves. */
async function stageTimed(actor, aff, undo) {
  const out = [];
  for (const c of aff.stages.find(x => x.n === aff.stage)?.timed ?? []) {
    const len = await rolled(c.duration),
      made = await putTimed(actor, {
        slug: c.slug,
        value: c.value ?? 1,
        duration: { value: len.value, unit: len.unit, expiry: "turn-start" },
        hidden: aff.hidden,
        source: aff.source,
      });
    if (!made) continue;
    undo.items.push(made.id);
    out.push(`${conditionWords([c])} for ${durationWords(len)}`);
  }
  return out;
}

/** Take back what a card's stage did to hit points (PF2e's own damage Undo) and the persistent damage it put on. */
async function revertDamage(actor, undo) {
  /* 0.14.4: what its drained took */
  if (undo?.took > 0 && downedSince(actor, undo.cards)) await tellKept(actor, undo.took);
  else await giveBack(actor, undo?.took);
  for (const id of undo?.cards ?? []) await revertCard(id);
  const items = (undo?.items ?? []).filter(id => actor.items.has(id));
  if (items.length) await actor.deleteEmbeddedDocuments("Item", items);
}
/** Is the creature at 0 HP from another blow than these damage cards (0.14.4)? Then hit points given back would put it on its feet. */
function downedSince(actor, own = []) {
  if (!((hpOf(actor)?.value ?? 1) <= 0)) return false;
  const last = game.messages.contents.findLast(m => {
    const d = m.flags?.[ID]?.dyingCard;
    return d?.actor === actor.uuid && !d.undone && ["knockout", "enemy", "hurt"].includes(d.kind);
  })?.flags[ID].dyingCard;
  return !!last?.from && !(own ?? []).includes(last.from);
}
const tellKept = (actor, n) =>
  ChatMessage.implementation.create({
    content: `<p>Give ${esc(tokenOf(actor)?.name ?? actor.name)} ${n} Hit Points back by hand if it should have them: it is down from something else, so the Undo left them alone.</p>`,
    whisper: game.users.filter(u => u.isGM).map(u => u.id),
    flags: { [ID]: { handled: true } },
  });
/** PF2e's own Undo of a damage-taken card, once (0.14.4: maneuvers.mjs uses it too). Answers false when the card is gone. */
export async function revertCard(id) {
  const m = game.messages.get(id),
    applied = m?.flags?.pf2e?.appliedDamage;
  if (!applied) return false;
  if (!applied.isReverted) {
    const target = docSync(applied.uuid);
    const lost = (applied.updates ?? []).filter(u => /hp\.value$/.test(u.path)).reduce((n, u) => n + (Number(u.value) || 0), 0);
    if (target && lost > 0 && downedSince(target, [id])) await tellKept(target, lost); /* the card keeps PF2e's own Undo */
    else if (target?.undoDamage) {
      const was = hpOf(target)?.value,
        back = (applied.updates ?? []).some(u => /hp\.value$/.test(u.path) && u.value);
      await target.undoDamage(applied);
      /* 0.14.4: PF2e doesn't wait for its own write; the next stage's damage must count from the hit points it gives back */
      for (let i = 0; back && i < 20 && hpOf(target)?.value === was && was < hpOf(target)?.max; i++) await pause(50);
      await m.update({ "flags.pf2e.appliedDamage.isReverted": true });
    }
  }
  return true;
}

/** Write the affliction on its effect whole (a merge would keep keys of an older stage). */
const writeAff = (effect, aff) => effect.update({ name: effectName(aff), [`flags.${ID}.affliction`]: Forced(aff) });

/** Move an affliction to a stage at a time: its length (dice rolled), which of its "one of these" conditions go on (0.14.3: at random, or
    the GM's answer; keepPick: as they were), the next save, the conditions, and its damage when asked. */
async function enterStage(actor, effect, aff, stage, { at = now(), damage = true, passes = 0, keepPick = false, critical = false } = {}) {
  aff = foundry.utils.deepClone(aff);
  aff.locks ??= aff.noReduce ?? []; /* 0.14.4: the affliction's own locks; a stage may add some ("can't recover from drained until cured") */
  aff.stage = stage;
  aff.passes = passes;
  aff.seq = (aff.seq ?? 0) + 1;
  aff.asked = null;
  aff.stageAt = at;
  const s = aff.stages.find(x => x.n === stage);
  aff.noReduce = [...new Set([...aff.locks, ...(s?.holds ?? []).filter(plainLock).map(h => h.slug)])];
  if (s) {
    delete s.rolled;
    if (s.duration && !Number.isFinite(Number(s.duration.value))) s.rolled = await rolled(s.duration);
    if (s.oneOf && !(keepPick && s.picked)) s.picked = pickOneOf(s.oneOf, { choice: aff.choice ?? [] });
  }
  if (aff.stagesFrom == null) {
    aff.stagesFrom = at;
    aff.endsAt = aff.maxSeconds != null ? at + aff.maxSeconds : null;
  }
  aff.nextAt = nextDue(aff, at);
  aff.turns = turnsFor(actor, stageLen(aff));
  await writeAff(effect, aff);
  const undo = { cards: [], items: [], took: 0 },
    gm = [];
  /* 0.14.4: the stage has moved, so a write that fails is said to the GM on the card, which still goes out */
  const step = async (what, job) => {
    try {
      return await job();
    } catch (e) {
      console.error(`${ID} | ${aff.source}, stage ${stage}: ${what}`, e);
      gm.push(`By hand: this stage's ${what} couldn't be put on (${e?.message ?? "an error"}).`);
      return null;
    }
  };
  const took = (await step("conditions", () => stageConditions(actor, effect, aff))) ?? 0;
  if (!damage) {
    await giveBack(actor, took); /* a stage lowered or put back takes nothing */
    return { aff, hurt: "", undo, gm };
  }
  undo.took = took;
  const timed = (await step("timed conditions", () => stageTimed(actor, aff, undo))) ?? [],
    hurt = (await step("damage", () => stageDamage(actor, aff, undo, critical))) ?? "";
  return { aff, hurt, undo, gm, timed };
}

/** Lower an affliction by stages (Restoration, Cleanse Affliction: 0.12.1): never below stage 1 and no damage; marked (`restored`, `cleansed`) so it happens once. At stage 1 only
    Cleanse Affliction does something, and only to one that can't go below it until then (0.14.4: its mark). Answers { was, to } (the affliction as it was, for the Undo), or null. */
export async function lowerStage(actor, effect, by, mark = "restored") {
  const aff = afflictionOf(effect);
  if (!actor || !aff?.stage || aff[mark]) return null;
  const was = foundry.utils.deepClone(aff);
  if (aff.stage <= 1) {
    if (mark !== "cleansed" || aff.floor?.by !== "cleanse") return null;
    await writeAff(effect, { ...aff, cleansed: true });
    return { was, to: aff.stage };
  }
  const
    to = Math.max(1, aff.stage - by);
  const done = await enterStage(actor, effect, aff, to, { damage: false });
  await writeAff(effect, { ...done.aff, [mark]: true });
  await carryPick(actor, effect);
  return { was, to };
}

/** The Undo of lowerStage: the stage it was at, with its conditions, timed from now. */
export async function restoreStage(actor, effect, was) {
  if (!actor || !effect || !was?.stage) return;
  const live = afflictionOf(effect);
  if (live?.stage === was.stage && live.seq === was.seq) return void (await writeAff(effect, { ...live, cleansed: !!was.cleansed })); /* 0.14.4: only its mark was set */
  /* review: the stage starts again from now (as lowerStage did), so an old next-save time in the past doesn't fire at once */
  const done = await enterStage(actor, effect, was, was.stage, { damage: false, keepPick: true });
  await writeAff(effect, { ...done.aff, restored: !!was.restored, cleansed: !!was.cleansed });
  await carryPick(actor, effect);
}

/** The exposures already acted on, by the save's key (a reload reading a card's rows again changes nothing), with the card that
    says what it did (so a reroll can take that back). */
const exposures = actor => actor?.flags?.[ID]?.exposures ?? [];
async function keepExposure(actor, rec) {
  const list = [...exposures(actor).filter(x => x.key !== rec.key), rec].slice(-20);
  await actor.update({ [`flags.${ID}.exposures`]: Forced(list) });
}

/** A failed save against a poison or disease (or the GM's drop): the affliction goes on, at stage 1 (2 on a critical failure) or
    in its onset; a poison already in its stages goes up instead; a disease or curse already there changes nothing. A reroll of a
    save already acted on (Toolbelt's row: the same key; PF2e: a new card, so the latest exposure from the same source) takes back
    what the first result did and acts on the new one. Answers { state, effect }. opts: { degree, dc, stat, key, by, reroll; 0.14.4: rank (the rank
    the spell was cast at), saved (a save on the item brought it, not the GM's own hand: immunity and "is it this save?" are asked) }. */
export async function afflict(actor, item, { degree = 1, dc = null, stat = null, key = null, by = null, reroll = false, rank = null, saved = false } = {}) {
  if (!actor || !item) return { state: "none" };
  const traits = item.system?.traits?.value ?? [];
  const html = item.system?.description?.value,
    parsed = parseAffliction(html, { traits, rank });
  if (!isAfflictionItem(traits, parsed)) return { state: "none" };
  let had = key ? exposures(actor).find(x => x.key === key) : null;
  if (!had && reroll)
    had =
      exposures(actor)
        .filter(x => x.origin === item.uuid && Date.now() - x.at < REROLL_WITHIN && !x.replaced)
        .at(-1) ?? null;
  if (had && had.key === key && had.degree === degree) return { state: "seen" };
  if (had) {
    /* the first result never happened: put back what its card did (the damage too), then act on this one */
    const card = had.card ? game.messages.get(had.card) : null;
    if (card && !card.flags?.[ID]?.afflictCard?.undone) {
      await restore(actor, card, { bump: false });
      await card.update({ [`flags.${ID}.afflictCard.undone`]: true, [`flags.${ID}.afflictCard.rerolled`]: true });
    }
    if (had.key !== key) await keepExposure(actor, { ...had, replaced: true });
  }
  const keep = (state, effect = null, card = null) =>
    key
      ? keepExposure(actor, { key, origin: item.uuid, degree, state, effect: effect?.id ?? null, card: card?.id ?? null, at: Date.now() })
      : null;
  /* 0.14.4: a save on the item that isn't the affliction's (a Horn of Rust, a Serpent Dagger's critical hit) starts nothing. A spell's own save
     is the one that starts it, whatever DC its text shows */
  const other = saved && item.type !== "spell" ? otherSave(html, { stat, dc }, parsed) : null;
  if (other) {
    if (degree >= 2) return { state: "saved" };
    const card = await postCard(actor, null, other, { source: item.name, save: parsed.save, rolled: { stat, dc } });
    await keep(other, null, card);
    return { state: other };
  }
  const poison = traits.includes("poison");
  const same = afflictionsOf(actor).find(e => {
    const a = afflictionOf(e);
    return a.origin === item.uuid || a.source === item.name;
  });
  if (same) {
    const a = afflictionOf(same);
    if (!a.stage && degree < 2 && had) {
      /* a reroll in the onset: the stage it will start at */
      const to = initialStage(degree, maxStage(a), parsed.start);
      if (to && to !== a.onsetStage) await writeAff(same, { ...a, onsetStage: to });
      await keep("again", same);
      return { state: "again", effect: same };
    }
    const to = exposeAgain(a.stage, degree, { maxStage: maxStage(a), poison, onceOnly: parsed.onceOnly });
    if (to === a.stage) {
      await keep("already", same);
      return { state: "already", effect: same };
    }
    const kept = same.toObject();
    const { aff, hurt, undo, gm, timed } = await enterStage(actor, same, { ...a, restored: false }, to, {
      damage: true,
      critical: degree === 0,
    }); /* a new exposure: Restoration may lessen it again (0.12.1); Cleanse Affliction's mark stays for the case */
    const card = await postCard(actor, same, "again", { source: aff.source, from: a.stage, to, aff, hurt, timed }, { kept, hurt, undo, gm });
    await keep("again", same, card);
    return { state: "again", effect: same };
  }
  const began = parsed.start?.[degree] ?? {}, /* 0.14.4: what its text says of this degree: its stage, a highest one, its end */
    first = initialStage(degree, maxStage({ stages: parsed.stages, cap: began.cap }), parsed.start);
  if (!first) {
    await keep("saved");
    return { state: "saved" };
  }
  const immune = saved ? immuneTo(traits, actor.attributes?.immunities ?? []) : null;
  if (immune) {
    const card = await postCard(actor, null, "immune", { source: item.name, immune });
    await keep("immune", null, card);
    return { state: "immune" };
  }
  const save = { dc: Number(dc) > 0 ? Number(dc) : (parsed.save?.dc ?? null), stat: stat || parsed.save?.stat || "fortitude" };
  if (!save.dc) return { state: "nodc" };
  const onset = await rolled(parsed.onset),
    max = await rolled(began.max ?? parsed.max); /* a length in dice ("1d4 days") is rolled once */
  const hidden = !actor.hasPlayerOwner;
  const aff = {
    source: item.name,
    origin: item.uuid,
    by: by ?? item.actor?.uuid ?? null,
    traits: traits.filter(t => TRAITS.includes(t)),
    dc: save.dc,
    stat: save.stat,
    virulent: parsed.virulent,
    noReduce: parsed.noReduce,
    ...(parsed.holds ? { holds: parsed.holds } : {}),
    ...(parsed.lasting || began.lasting ? { lasting: [...(parsed.lasting ?? []), ...(began.lasting ?? [])] } : {}),
    ...(parsed.floor ? { floor: parsed.floor } : {}),
    ...(parsed.unhealed ? { unhealed: parsed.unhealed } : {}),
    ...(began.cap ? { cap: began.cap } : {}),
    ...(parsed.save?.guessed && !stat ? { guessed: true } : {}),
    stages: parsed.stages,
    onset,
    onsetSeconds: secondsOf(onset),
    max,
    maxSeconds: secondsOf(max),
    unread: parsed.unread,
    stage: 0,
    onsetStage: first,
    startedAt: now(),
    stagesFrom: null,
    endsAt: null,
    stageAt: now(),
    nextAt: null,
    turns: null,
    passes: 0,
    seq: 0,
    asked: null,
    hidden,
  };
  if (aff.onsetSeconds) {
    aff.nextAt = now() + aff.onsetSeconds;
    aff.turns = turnsFor(actor, onset);
  }
  const [effect] = await actor.createEmbeddedDocuments("Item", [
    {
      type: "effect",
      name: effectName(aff),
      img: item.img,
      /* a creature no player owns: its affliction is the GM's to know (no token icon, unidentified to players) */
      system: {
        duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
        tokenIcon: { show: !hidden },
        unidentified: hidden,
        rules: [],
        level: { value: Number(item.level ?? item.system?.level?.value) || 0 },
        description: { value: item.system?.description?.value ?? "" },
        /* PF2e wants an origin actor: a poison from the compendium or the GM's drop has none */
        context: aff.by
          ? { origin: { actor: aff.by, token: null, item: item.uuid, spellcasting: null, rollOptions: [] }, target: null, roll: null }
          : null,
      },
      flags: { [ID]: { affliction: aff } },
    },
  ]);
  if (!effect) return { state: "error" };
  const words = { source: aff.source, to: 0, aff, onsetStage: first };
  let hurt = "",
    undo = null,
    gm = [];
  if (!aff.onsetSeconds) {
    const done = await enterStage(actor, effect, aff, first, { damage: true, critical: degree === 0 });
    words.aff = done.aff;
    words.to = first;
    words.timed = done.timed;
    ({ hurt, undo, gm } = done);
  }
  const card = await postCard(actor, effect, "start", { ...words, hurt }, { created: true, hurt, undo, gm });
  await keep("on", effect, card);
  return { state: "on", effect };
}

/** The conditions an affliction leaves behind when it ends (0.14.4: "the drained condition persists after the poison's duration ends"): its copy
    becomes a plain condition; one with a time ("lasts for 24 hours") becomes a timed one. Answers { ids: [conditions let go], items: [timed
    effects made], words }. */
async function leaveBehind(actor, effect, aff) {
  const out = { ids: [], items: [], words: [] };
  for (const { slug, duration } of aff?.lasting ?? []) {
    const c = givenBy(actor, effect).find(i => i.slug === slug);
    if (!c) continue;
    const was = conditionWords([{ slug, value: c.value }]);
    if (duration) {
      const made = await putTimed(actor, { slug, value: Number(c.value) || 1, duration: { ...duration, expiry: "turn-start" }, hidden: aff.hidden, source: aff.source });
      if (!made) continue;
      await made.update({ [`flags.${ID}.leftBy`]: effect.id });
      out.items.push(made.id);
    } else {
      await c.update({ "flags.pf2e.grantedBy": null, [`flags.${ID}.afflicted`]: null, [`flags.${ID}.leftBy`]: effect.id });
      out.ids.push(c.id);
    }
    out.words.push(`${was} ${duration ? `for ${durationWords(duration)}` : "stays"}`);
  }
  return out;
}

/** End an affliction: its conditions, then the effect. never: it never happened (an Undo), so it leaves nothing behind. */
async function endAffliction(actor, effect, { never = false } = {}) {
  const left = never ? { ids: [], items: [], words: [] } : await leaveBehind(actor, effect, afflictionOf(effect));
  const ids = givenBy(actor, effect).map(i => i.id);
  if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
  if (actor.items.has(effect.id)) await actor.deleteEmbeddedDocuments("Item", [effect.id]);
  return left;
}

/** Roll the save at a stage's end against the affliction's DC, on this page (the Save button, or the active GM for a creature no
    player owns). The active GM's page reads the save card. */
export async function rollStageSave(actor, effect, { auto = false } = {}) {
  const aff = afflictionOf(effect);
  if (!actor || !aff?.stage) return null;
  const save = actor.saves?.[aff.stat || "fortitude"];
  if (!save) {
    ui.notifications?.warn(`${actor.name} has no ${aff.stat} save.`);
    return null;
  }
  return save.roll({
    dc: { value: aff.dc },
    label: `${aff.source}: ${stageWords(aff.stage, aff).replace(/:.*$/, "")}`,
    extraRollOptions: [`acm:afflict:${effect.id}:${aff.seq}`, ...traitOptions(aff.traits), `item:slug:${slugOf(aff.source)}`],
    ...(auto ? { skipDialog: true, messageMode: aff.hidden ? "gm" : "public" } : {}) /* PF2e 8.7.0 checks take messageMode, not rollMode */,
  });
}

/** A stage's time is up: a creature a player owns gets the Save card (once), any other saves now. Marked asked only once the
    card or the roll is made (a failed roll is tried again at the next clock tick). */
async function saveDue(actor, effect) {
  const aff = afflictionOf(effect);
  if (!aff?.stage || aff.asked === aff.seq) return;
  let done = null;
  if (actor.hasPlayerOwner)
    done = await postCard(actor, effect, "due", { source: aff.source, from: aff.stage, aff, stat: cap(aff.stat) }, { seq: aff.seq });
  else
    done = await rollStageSave(actor, effect, { auto: true }).catch(e => {
      console.error(`${ID} | stage save`, e);
      return null;
    });
  const live = actor.items.get(effect.id),
    now2 = afflictionOf(live);
  if (now2?.seq !== aff.seq) return;
  const due = now2.due?.seq === aff.seq ? now2.due : { seq: aff.seq, at: now() }; /* when it was first asked */
  if (done || due !== now2.due) await writeAff(live, { ...now2, due, ...(done ? { asked: aff.seq } : {}) });
}

/** A dead creature saves against nothing (0.14.3): its affliction waits, and its stage starts again from now if it comes back to life.
    Answers true while it waits. */
async function heldByDeath(actor, effect) {
  const aff = afflictionOf(effect),
    /* PF2e calls any creature at 0 HP dead until it has dying or unconscious, and those come a moment after the damage (its own stage's
       too): one that goes dying is dead only when marked so */
    dead = usesDying(actor) ? !!actor.hasCondition?.("dead") || !!actor.statuses?.has?.("dead") || !!actor.combatant?.isDefeated : !!actor.isDead;
  if (!aff || dead === !!aff.waiting) return dead;
  if (dead) {
    await writeAff(effect, { ...aff, waiting: true });
    return true;
  }
  const back = { ...aff, waiting: false, asked: null, seq: (aff.seq ?? 0) + 1, stageAt: now() };
  back.nextAt = nextDue(back, now());
  back.turns = turnsFor(actor, back.stage ? stageLen(back) : back.onset);
  await writeAff(effect, back);
  await carryPick(actor, effect);
  return false;
}

/** How long past its maximum duration an affliction waits for a save that was asked and not made, in seconds of the world's clock. */
const ANSWER_WITHIN = 600;

/** What is due on one affliction now (the clock, an encounter's end): its maximum duration, the onset's end, a stage's save. */
async function checkOne(actor, effect) {
  for (let guard = 0; guard < 100; guard++) {
    const live = actor.items.get(effect?.id);
    if (!afflictionOf(live) || (await heldByDeath(actor, live))) return;
    const aff = afflictionOf(live);
    const t = now(),
      inFight = fighting(actor),
      byTurns = inFight && (aff.turns?.left ?? 0) > 0, /* rounds count on its own turns; 0 left: its save is due (0.14.3: asked again after an Undo or a roll that failed) */
      due = !byTurns && aff.nextAt != null && t >= aff.nextAt;
    /* 0.14.3: a jump of the clock past the maximum duration: the saves that came before its end are rolled first. One still not made when
       the clock has gone on for ANSWER_WITHIN since it was asked is not waited for */
    const tooLate = aff.due?.seq === aff.seq && t >= aff.due.at + ANSWER_WITHIN;
    if (aff.endsAt != null && t >= aff.endsAt && (!due || aff.nextAt >= aff.endsAt || (inFight && aff.asked === aff.seq) || tooLate)) {
      const left = await endAffliction(actor, live);
      await postCard(actor, null, "max", { source: aff.source, aff, left: left.words });
      return;
    }
    if (!due) return;
    if (!aff.stage) {
      const { aff: a2, hurt, undo, gm, timed } = await enterStage(actor, live, aff, aff.onsetStage ?? 1, { at: aff.nextAt, damage: true });
      await postCard(actor, live, "onset", { source: a2.source, to: a2.stage, aff: a2, hurt, timed }, { hurt, undo, gm });
      continue;
    }
    await saveDue(actor, live);
    return; /* the save's card moves it on, and checks again */
  }
}

/** Every afflicted creature: the world's creatures and every scene's unlinked tokens (code review CM-10, 0.13.5: shared.mjs's one set). */
const afflicted = () =>
  actorsAround()
    .map(x => x.actor)
    .filter(a => afflictionsOf(a).length);
/** Check every affliction against the clock (active GM). */
export async function sweep() {
  if (!isActiveGM() || !afflictOn()) return;
  for (const actor of afflicted())
    for (const e of afflictionsOf(actor)) await checkOne(actor, e).catch(err => console.error(`${ID} | affliction`, err));
}

/** The creature's own turn (active GM): a turn that starts after a stage began counts; at its end, a stage in rounds counts down. */
async function onTurn(combatant, when) {
  for (const actor of actorsOfTurn(combatant)) await onTurnOf(actor, when); /* 0.14.11: its familiar and minions too */
}
async function onTurnOf(actor, when) {
  for (const e of afflictionsOf(actor)) {
    if (await heldByDeath(actor, e)) continue;
    const aff = afflictionOf(actor.items.get(e.id));
    if (!aff?.turns) continue;
    if (when === "start") {
      if (!aff.turns.armed) await writeAff(e, { ...aff, turns: { ...aff.turns, armed: true } });
      continue;
    }
    if (!aff.turns.armed) continue;
    const left = aff.turns.left - 1;
    if (left > 0) {
      await writeAff(e, { ...aff, turns: { left, armed: false } });
      continue;
    }
    await writeAff(e, { ...aff, turns: { left: 0, armed: false }, nextAt: Math.min(aff.nextAt ?? now(), now()) });
    const live = actor.items.get(e.id);
    if (!aff.stage) {
      const { aff: a2, hurt, undo, gm, timed } = await enterStage(actor, live, afflictionOf(live), aff.onsetStage ?? 1, { at: now(), damage: true });
      await postCard(actor, live, "onset", { source: a2.source, to: a2.stage, aff: a2, hurt, timed }, { hurt, undo, gm });
    } else await saveDue(actor, live);
  }
}

/** The stage a creature's affliction can't go below now (0.14.4): "until it's successfully treated with Cleanse Affliction" (its mark lets go),
    "until it has been restored to full HP"; anything else is the GM's to end. */
function floorOf(actor, aff) {
  const f = aff.floor;
  if (!f || (f.by === "cleanse" && aff.cleansed) || (f.by === "hp" && hpOf(actor) && hpOf(actor).value >= hpOf(actor).max)) return 0;
  return f.n ?? aff.stage;
}

/** The active GM's page: a stage save's card moves the affliction on (a reroll replaces the result it rerolls, its damage too). */
export async function handleStageSave(message, facts) {
  if (!facts?.afflict || message.flags?.[ID]?.afflictSave) return null;
  const actor = message.actor;
  if (!actor) return null;
  let effect = actor.items.get(facts.afflict.item),
    aff = afflictionOf(effect);
  if (facts.reroll) {
    /* put back what the first roll did (the last result card of this affliction at that save number) */
    const prev = game.messages.contents
      .filter(m => {
        const c = m.flags?.[ID]?.afflictCard;
        return c?.kind === "save" && c.effect === facts.afflict.item && c.seq === facts.afflict.seq && !c.undone;
      })
      .at(-1);
    if (!prev || !(await restore(actor, prev, { bump: false }))) return null;
    await prev.update({ [`flags.${ID}.afflictCard.undone`]: true, [`flags.${ID}.afflictCard.rerolled`]: true });
    effect = actor.items.get(facts.afflict.item);
    aff = afflictionOf(effect);
  }
  if (!aff || aff.seq !== facts.afflict.seq || Number(aff.dc) !== facts.dc) return null; /* an old card's save, or not this one */
  await message.update({ [`flags.${ID}.afflictSave`]: true });
  const kept = effect.toObject(),
    from = aff.stage;
  const r = stageAfterSave(aff.stage, facts.degree, { maxStage: maxStage(aff), virulent: aff.virulent, passes: aff.passes ?? 0, floor: floorOf(actor, aff) });
  const at = aff.nextAt != null && aff.nextAt <= now() ? aff.nextAt : now(); /* the clock may have run past several stages */
  let hurt = "",
    undo = null,
    gm = [],
    timed = [],
    left = [],
    a2 = aff;
  if (r.ended) {
    const gone = await endAffliction(actor, effect);
    left = gone.words;
    undo = { cards: [], items: gone.items, left: gone.ids };
  } else if (r.same && facts.degree >= 2) {
    /* virulent: one success, the stage stays and its time starts again */
    a2 = { ...aff, passes: r.passes, seq: aff.seq + 1, asked: null, stageAt: at };
    a2.nextAt = nextDue(a2, at);
    a2.turns = turnsFor(actor, stageLen(a2));
    await writeAff(effect, a2);
  } else ({ aff: a2, hurt, undo, gm, timed } = await enterStage(actor, effect, aff, r.stage, { at, damage: true, passes: r.passes, critical: facts.degree === 0 }));
  await postCard(
    actor,
    r.ended ? null : effect,
    "save",
    { source: aff.source, from, to: r.ended ? 0 : r.stage, ended: r.ended, degree: facts.degree, passes: r.passes, held: r.held, aff: a2, hurt, timed, left },
    { kept, seq: facts.afflict.seq, effect: effect.id, hurt, undo, gm, save: message.id }
  );
  if (!r.ended) await checkOne(actor, actor.items.get(effect.id));
  return { from, to: r.ended ? 0 : r.stage, ended: r.ended };
}

/** Put an affliction back as a card found it (the GM's Undo, a reroll): the effect as it was, with its stage's conditions, and the
    card's damage taken back. A card that made the affliction takes it off. bump (the Undo): the save count moves on, so the save due
    is asked again (a card or a roll) rather than waiting for one already made. */
async function restore(actor, card, { bump = true } = {}) {
  const c = card?.flags?.[ID]?.afflictCard;
  if (!actor || !c) return false;
  const live = actor.items.get(c.effect ?? c.kept?._id);
  if (c.created && !c.kept) {
    if (live) await endAffliction(actor, live, { never: true });
    const left = actor.items.filter(i => i.flags?.[ID]?.leftBy === c.effect).map(i => i.id); /* 0.14.4: ended already (its maximum): what it left */
    if (left.length) await actor.deleteEmbeddedDocuments("Item", left);
    /* 0.14.4: a condition with a time of its own that a later stage gave */
    for (const m of game.messages.contents) {
      const o = m.flags?.[ID]?.afflictCard;
      if (m.id === card.id || o?.undone || !o?.undo?.items?.length || o.effect !== c.effect || o.actor !== c.actor) continue;
      const items = o.undo.items.filter(id => actor.items.has(id));
      if (items.length) await actor.deleteEmbeddedDocuments("Item", items);
    }
    await revertDamage(actor, c.undo); /* 0.14.4: after the conditions, so drained no longer lowers the most it can have */
    /* 0.14.4: with an onset, the first stage came with its own card, which has no Undo: what it did goes back here */
    for (const m of game.messages.contents) {
      const o = m.flags?.[ID]?.afflictCard;
      if (o?.kind !== "onset" || o.undone || !o.undo || o.effect !== c.effect || o.actor !== c.actor) continue;
      await revertDamage(actor, o.undo);
      await m.update({ [`flags.${ID}.afflictCard.undone`]: true });
    }
    return true;
  }
  if (!c.kept) return false;
  /* 0.14.4: what it left behind at its end is its own again */
  for (const id of c.undo?.left ?? [])
    await actor.items.get(id)?.update({ "flags.pf2e.grantedBy": { id: c.kept._id }, [`flags.${ID}.afflicted`]: c.kept._id, [`flags.${ID}.leftBy`]: null });
  const back = foundry.utils.deepClone(c.kept.flags[ID].affliction);
  if (bump) {
    back.seq = Math.max(back.seq ?? 0, afflictionOf(live)?.seq ?? 0) + 1;
    back.asked = null;
  }
  let effect = live;
  if (effect) await effect.update({ name: c.kept.name, [`flags.${ID}.affliction`]: Forced(back) });
  else
    [effect] = await restoreCopies(actor, [
      foundry.utils.mergeObject(foundry.utils.deepClone(c.kept), { [`flags.${ID}.affliction`]: back }),
    ]);
  if (!effect) return false;
  const took = await stageConditions(actor, effect, afflictionOf(effect));
  await revertDamage(actor, { ...c.undo, took: (c.undo?.took ?? 0) + took }); /* putting drained back took hit points of its own */
  await carryPick(actor, effect, card);
  return true;
}

/** The GM says which of a stage's "one of these" conditions it is (0.14.3: "either clumsy 1, enfeebled 1 or stupefied 1"): kept for the
    affliction's later stages, and put on once enough are said. */
async function pickCondition(message, { slug } = {}) {
  const c = message?.flags?.[ID]?.afflictCard,
    actor = docSync(c?.actor)?.actor ?? docSync(c?.actor),
    effect = actor?.items?.get(c?.effect),
    aff = foundry.utils.deepClone(afflictionOf(effect)),
    s = pendingPick(c, aff);
  if (!s?.oneOf.of.some(x => x.slug === slug)) return null;
  aff.choice = [...new Set([...(aff.choice ?? []), slug])];
  s.picked = pickOneOf(s.oneOf, { choice: aff.choice });
  await writeAff(effect, aff);
  const took = s.picked ? await stageConditions(actor, effect, aff) : 0;
  if (took) await message.update({ [`flags.${ID}.afflictCard.undo`]: { ...(c.undo ?? { cards: [], items: [] }), took: (c.undo?.took ?? 0) + took } });
  return s.picked;
}
onAsk("afflictPick", (message, data) => pickCondition(message, data));
/** The stage a card can still ask the GM about: the affliction is at the stage this card put it at, and nothing is picked. */
const pendingPick = (c, aff) => {
  const s = aff?.stages?.find(x => x.n === aff.stage);
  return s?.oneOf && !s.picked && c?.stageSeq === aff.seq ? s : null;
};

/** The stage moved on with no card of its own (an Undo, Restoration, back from the dead) and one of its conditions is still to be said:
    the affliction's newest card asks (0.14.3). but: the card being undone. */
async function carryPick(actor, effect, but = null) {
  const aff = afflictionOf(actor.items.get(effect.id));
  if (!pendingPick({ stageSeq: aff?.seq }, aff)) return;
  const card = game.messages.contents.findLast(m => {
    const c = m.flags?.[ID]?.afflictCard;
    return c?.effect === effect.id && c.actor === actor.uuid && c.kind !== "due" && !c.undone && m.id !== but?.id;
  });
  if (card && card.flags[ID].afflictCard.stageSeq !== aff.seq) await card.update({ [`flags.${ID}.afflictCard.stageSeq`]: aff.seq });
}

/** The GM's Undo on an affliction card (afflicted, exposed again, a save's result, cured by a reroll). */
export async function undoAfflict(message) {
  /* code review CM-2 (0.13.5): the one Undo, in the active GM's queue (it was queued here before; now askUndo queues it) */
  const c = message?.flags?.[ID]?.afflictCard;
  if (!c || !["start", "again", "save"].includes(c.kind)) return false;
  const actor = docSync(c.actor)?.actor ?? docSync(c.actor);
  const done = await undoOnce(message, "afflictCard", async () => ((await restore(actor, message, { bump: true })) ? true : false));
  const e = done ? actor?.items?.get(c.effect ?? c.kept?._id) : null;
  if (e) await checkOne(actor, e);
  return done;
}
undoFor("afflictCard", undoAfflict);

/** A save against a poison or disease from its source (a save card or a Toolbelt row): the affliction, when it failed. */
export async function afflictFromSave(actor, { origin, dc, stat, degree, key, card = null, reroll = false }) {
  if (!afflictOn() || !actor || !origin || degree == null) return null;
  const item = await fromUuid(origin).catch(() => null);
  if (!item) return null;
  return afflict(actor, item, { degree, dc, stat, key, reroll, rank: castRank(item, card), saved: true });
}
/** The rank a spell was cast at (0.14.4), from the save's card or the newest cast card of it, or null. */
function castRank(item, card) {
  if (item.type !== "spell") return null;
  const of = m => (m?.flags?.pf2e?.origin?.uuid === item.uuid ? Number(m.flags.pf2e.origin.castRank) || null : null);
  return of(game.messages.get(card)) ?? of(game.messages.contents.findLast(of));
}

/* ---------- a Strike that hits with a poison ---------- */

/** The afflictions a hit gives: the attack's attack effects that are the attacker's poison or disease abilities. One whose text gives no DC
    the module can read has no save (0.14.4: the GM is told). */
export function hitAfflictions(attacker, weapon) {
  const out = [];
  for (const slug of weapon?.system?.attackEffects?.value ?? []) {
    const ab = attacker?.items?.find(i => i.slug === slug || slugOf(i.name) === slug);
    if (!ab) continue;
    const traits = ab.system?.traits?.value ?? [],
      parsed = parseAffliction(ab.system?.description?.value, { traits });
    if (isAfflictionItem(traits, parsed)) out.push({ item: ab, save: parsed.save?.dc ? parsed.save : null });
  }
  return out;
}

/** A Strike's attack card that hit (active GM, a card nobody else owns): each poison it carries asks for the target's save, a Save
    button for a creature a player owns, rolled at once for any other. */
export async function onStrikeHit(message, { handed = false } = {}) {
  const ctx = message?.flags?.pf2e?.context;
  /* 0.14.7: handed: the Encounter Runner has said the blow hit and dealt damage (riders.mjs strikeHit), whatever the card's own roll says */
  if (ctx?.type !== "attack-roll" || (!handed && (!["success", "criticalSuccess"].includes(ctx.outcome) || ctx.isReroll))) return;
  if (lostToFlat(message)) return; /* 0.14.4: a hit lost to its flat check (concealed, hidden) exposes nobody */
  const weapon = await fromUuid(message.flags?.pf2e?.origin?.uuid ?? "").catch(() => null),
    attacker = weapon?.actor ?? message.actor;
  const list = hitAfflictions(attacker, weapon);
  if (!list.length) return;
  const tdoc = ctx.target?.token ? await fromUuid(ctx.target.token).catch(() => null) : null,
    target = tdoc?.actor ?? (ctx.target?.actor ? await fromUuid(ctx.target.actor).catch(() => null) : null);
  if (!target) return;
  /* 0.13.7 (EB 0.64.0 review 4): a hit that struck a mirror image exposes nobody (the wait is done before this job is queued: see afflictHooks) */
  const mi = handed ? null : await mirrorSettled(message, target, { wait: 0 }).catch(() => null);
  if (mi?.why === "image") return;
  for (const { item, save } of list) {
    /* 0.14.4: no save to roll: an immune creature, a DC the text doesn't give; and a further exposure that needs none */
    const traits = item.system?.traits?.value ?? [],
      immune = immuneTo(traits, target.attributes?.immunities ?? []);
    if (immune || !save) {
      if (handed && !immune) continue; /* the Runner's own line tells the GM */
      const said = game.messages.contents.slice(-100).some(m => {
        const c = m.flags?.[ID]?.afflictCard;
        return GM_ONLY.includes(c?.kind) && c.actor === target.uuid && c.ability === item.uuid;
      }); /* once, not at every hit */
      if (said) continue;
      await postCard(target, null, immune ? "immune" : "unread", { source: item.name, immune }, { ability: item.uuid, hit: message.id });
      continue;
    }
    const on = afflictionsOf(target).some(e => afflictionOf(e).origin === item.uuid || afflictionOf(e).source === item.name);
    /* 0.14.11: "Multiple exposures to the same curse or disease currently affecting you have no effect": only a poison asks again */
    if (on && (!traits.includes("poison") || parseAffliction(item.system?.description?.value, { traits })?.onceOnly)) continue;
    const card = await postCard(
      target,
      null,
      "exposed",
      { source: item.name, stat: cap(save.stat), guessed: save.guessed },
      { ability: item.uuid, dc: inlineDc(item, save.dc) /* 0.14.7 */, stat: save.stat, hit: message.id, used: null }
    );
    if (!target.hasPlayerOwner) await rollExposure(target, card, { auto: true });
  }
}

/** Roll the first save from an exposure card, on this page. */
export async function rollExposure(actor, card, { auto = false } = {}) {
  const c = card?.flags?.[ID]?.afflictCard;
  if (!actor || c?.kind !== "exposed" || c.used) return null;
  const save = actor.saves?.[c.stat];
  if (!save) return null;
  const item = await fromUuid(c.ability).catch(() => null);
  return save.roll({
    dc: { value: c.dc },
    label: `${item?.name ?? "Poison"}: the first save`,
    extraRollOptions: [`acm:expose:${card.id}`, ...traitOptions(item?.system?.traits?.value)],
    ...(auto ? { skipDialog: true, messageMode: actor.hasPlayerOwner ? "public" : "gm" } : {}),
  });
}

/** The active GM's page: the first save from an exposure card (once; a reroll replaces it). */
export async function handleExposeSave(message, facts) {
  const card = game.messages.get(facts?.expose?.card),
    c = card?.flags?.[ID]?.afflictCard,
    actor = message.actor;
  if (!c || c.kind !== "exposed" || !actor || actor.uuid !== c.actor || Number(c.dc) !== facts.dc) return null;
  if (c.used && !facts.reroll) return null;
  await card.update({ [`flags.${ID}.afflictCard.used`]: message.id });
  return afflictFromSave(actor, { origin: c.ability, dc: c.dc, stat: c.stat, degree: facts.degree, key: card.id, reroll: !!facts.reroll });
}

/** A Strike's attack card: the poisons it carries, once Mirror Image has said its piece. Also for a hit a flat check had lost and the GM's Void
    brought back (main.mjs, 0.14.4). */
export function exposeTargets(message) {
  /* 0.14.7: a card handed over for "poison" (an older Encounter Runner) asks for its poisons alone; one nobody else owns, for its riders too;
     one handed over for "strikeHit" waits for that call */
  const own = !message.flags?.[ID]?.handled;
  if (!handedOver(message, "poison") || message.flags?.pf2e?.context?.type !== "attack-roll") return;
  /* 0.13.7 live test: the Mirror Image answer is awaited outside the job queue; awaited inside, this job held up the image's own job behind it
     and the exposure went out after the wait ran out */
  const tok = message.flags?.pf2e?.context?.target?.token;
  let target = null;
  try {
    target = tok ? (fromUuidSync(tok, { strict: false })?.actor ?? null) : null;
  } catch {
    target = null;
  }
  mirrorSettled(message, target)
    .catch(() => null)
    .then(() => {
      if (!isActiveGM()) return;
      if (afflictOn()) later(() => onStrikeHit(message));
      if (own && otherSavesOn()) later(() => onStrikeRiders(message));
    });
}

/** Wire the hooks (main.mjs, at init). */
export function afflictHooks() {
  const go = job => {
    if (isActiveGM() && afflictOn()) later(job);
  };
  Hooks.on("updateWorldTime", () => {
    go(sweep);
  });
  Hooks.on("deleteCombat", () => {
    go(sweep);
  });
  Hooks.on("pf2e.startTurn", combatant => {
    go(() => onTurn(combatant, "start"));
  });
  Hooks.on("pf2e.endTurn", combatant => {
    go(() => onTurn(combatant, "end"));
  });
  /* a hit with a poison: a card someone else owns (the Runner's) is left alone (the card-ownership contract) */
  Hooks.on("createChatMessage", exposeTargets);
  /* 0.11.0: a Runner monster's Strike is handed over for its poison */
  /* the GM ended it by hand (the sheet, the Timers list): its conditions go with it */
  Hooks.on("deleteItem", item => {
    if (!afflictionOf(item) || !isActiveGM()) return;
    const actor = item.actor;
    go(async () => {
      if (!actor?.items || actor.items.has(item.id)) return; /* 0.14.4: put back meanwhile */
      await leaveBehind(actor, item, afflictionOf(item));
      const ids = givenBy(actor, item).map(i => i.id);
      if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
    });
  });
  Hooks.once("ready", () => {
    go(sweep);
  });
  /* every page: an affliction card's Save button follows the affliction (a save made elsewhere takes it away) */
  for (const h of ["updateItem", "deleteItem"])
    Hooks.on(h, item => {
      if (afflictionOf(item)) refreshCards(item.actor);
    });
}

/** Draw again this module's affliction cards about one creature. */
function refreshCards(actor) {
  const uuid = actor?.uuid;
  if (!uuid || !ui.chat?.updateMessage) return;
  for (const m of game.messages.contents.slice(-60))
    if (m.flags?.[ID]?.afflictCard?.actor === uuid)
      try {
        ui.chat.updateMessage(m);
      } catch {
        /* not drawn */
      }
}

const button = (label, title, fn) => cardButton(label, fn, { title, again: true, what: "afflict" });

/** Draw an affliction card's buttons: Save (its owners and the GM, while that save is still the one due, or the first save not yet
    made) and the GM's Undo. */
export function renderAfflict(message, html) {
  const c = message?.flags?.[ID]?.afflictCard;
  if (!c || !html?.querySelector) return;
  const content = html.querySelector(".message-content");
  if (!content) return;
  content.querySelectorAll(".acm-afflict").forEach(n => n.remove());
  const box = document.createElement("div");
  box.className = "acm-afflict";
  const doc = docSync(c.actor),
    actor = doc?.actor ?? doc,
    effect = actor?.items?.get(c.effect),
    aff = afflictionOf(effect);
  const line = text => {
    const p = document.createElement("p");
    p.style.margin = "2px 0 0";
    p.textContent = text;
    box.append(p);
  };
  if (c.hurt) line(`Damage: ${c.hurt}.`);
  if (game.user.isGM) for (const text of c.gm ?? []) line(text); /* 0.14.4 */
  if (c.undone) line(c.rerolled ? "Replaced by a reroll." : "Undone by the GM.");
  const mine = game.user.isGM || actor?.isOwner;
  if (c.kind === "due" && aff && aff.seq === c.seq && mine)
    box.append(button("Save", `${cap(aff.stat)} save against ${aff.source}`, () => rollStageSave(actor, effect)));
  if (c.kind === "exposed" && !c.used && actor && mine)
    box.append(button("Save", `${cap(c.stat)} save`, () => rollExposure(actor, message)));
  if (game.user.isGM && !c.undone && ["start", "onset", "again", "save"].includes(c.kind)) {
    const s = pendingPick(c, aff);
    if (s) {
      line(`Which ${s.oneOf.n > 1 ? `${s.oneOf.n} of these` : "one of these"}?`);
      for (const o of s.oneOf.of.filter(x => !(aff.choice ?? []).includes(x.slug)))
        box.append(button(conditionWords([o]), "Put this one on, in the later stages too", () => askActiveGM(message, "afflictPick", { slug: o.slug })));
    }
  }
  if (game.user.isGM && !c.undone && ["start", "again", "save"].includes(c.kind))
    box.append(button("Undo", null, () => askUndo(message, "afflictCard")));
  if (box.childNodes.length) content.append(box);
}
