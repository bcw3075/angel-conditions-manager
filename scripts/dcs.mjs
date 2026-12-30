/* Remembered DCs and the save buttons (0.4.0): a condition put on after a save keeps that save's DC; sickened gets a Retch button
   (a Fortitude save against it, success −1, critical success −2) and a condition whose source lets the creature try a new save at the
   end of its turns gets a Save button there; the GM can set a DC when none is known. All automatic work on the active GM's page. */
import { handedOver, ID } from "./effect.mjs";
import { actorsOfTurn } from "./turns.mjs";
import {
  button as cardButton,
  askUndo,
  docSync,
  esc,
  isActiveGM,
  later,
  stillHere,
  tokenOf,
  undoFor,
  undoOnce,
  tellAsker,
} from "./shared.mjs";
import { castTurn, lowerCondition, restoreLowered } from "./sources.mjs";
import { asRaw } from "./lowering.mjs";
import { onSpellSave, spellSavesOn, otherSavesOn } from "./spellsaves.mjs";
import { askedFor, newSaveRuleFor } from "./spellsavelogic.mjs";
import { afflictOn, afflictFromSave, handleStageSave, handleExposeSave, afflictedBy, afflictionOf } from "./afflict.mjs";
import { takeRiderSave } from "./riders.mjs";
import {
  SAVE_CONDITIONS,
  RETCH,
  NEVER_REDUCE,
  plainText,
  conditionsNamed,
  inflicted,
  saveFacts,
  degreeOf,
  retchDrop,
  newSaveResult,
  pickSave,
  keepSaves,
  dcCardWords,
  resultWords,
  conditionName,
  dcWords,
  traitOptions,
  sinceItsTurn,
} from "./dclogic.mjs";
import { CARD_LINE, settle } from "./ui.mjs";

const EB = "lythara-encounter-builder",
  TOOLBELT = "pf2e-toolbelt";
const WITHIN = 600000; /* a save is remembered for 10 minutes (real time) for the condition it gives */

export const dcsOn = () => {
  try {
    return game.settings.get(ID, "dcs");
  } catch {
    return false;
  }
};
const on = dcsOn;
const showDC = () => {
  if (game.user.isGM) return true;
  try {
    return !!game.settings.get("pf2e", "metagame_showDC");
  } catch {
    return false;
  }
};
/** A description with PF2e's @Localize[...] turned into its words. */
const localized = html => String(html ?? "").replace(/@Localize\[([^\]]+)\]/g, (m, k) => game.i18n.localize(k));
const tracked = slug => SAVE_CONDITIONS.includes(slug) && !NEVER_REDUCE.has(slug);

/** Is the Encounter Runner playing this creature (its Angel tick on the token)? Then its turn cards stay the Runner's. */
function runnerPlays(token) {
  if (!game.modules.get(EB)?.active) return false;
  const doc = token?.document ?? token;
  try {
    return doc?.getFlag?.(EB, "run") === true;
  } catch {
    return false;
  }
}

/** The remembered DC record on a condition item, or null. */
export const recordOf = item => item?.flags?.[ID]?.dc ?? null;

/** The conditions on a creature with a DC remembered: [{ slug, value, dc, stat, source, how, item }] (for the Runner's packet). */
export function dcsOf(actor) {
  return (actor?.itemTypes?.condition ?? [])
    .filter(c => recordOf(c))
    .map(c => {
      const r = recordOf(c);
      return {
        slug: c.slug,
        value: c.value ?? null,
        dc: r.dc,
        stat: r.stat,
        source: r.source ?? null,
        how: r.how ?? null,
        set: r.set ?? null,
        item: c.id,
      };
    });
}

/** Keep a save on its bearer for a while, so the condition it gives can find its DC. Only a save with a source (the spell or ability
    that asked for it) is kept; the module's own Retch and new-save rolls are not. Answers the kept record or null. */
export async function recordSave(actor, { dc, stat, degree = null, origin, card = null, key = null }) {
  if (!actor || !dc || !origin) return null;
  const item = await fromUuid(origin).catch(() => null);
  if (!item) return null;
  const text = plainText(localized(item.system?.description?.value));
  const now = Date.now(),
    k = key ?? card;
  /* review 3: a save already kept (the GM's page reloaded and read a card's rows again) keeps its first time */
  const had = (actor.flags?.[ID]?.saves ?? []).find(p => p.key === k);
  if (had && had.dc === dc && had.degree === degree) return had;
  stat = stat || item.system?.defense?.save?.statistic || null; /* review 9 */
  /* 0.13.1 (counteract): a spell's cast rank, from the card the save came from */
  const m = card ? game.messages.get(card) : null,
    rank = Number(m?.flags?.pf2e?.origin?.castRank) || Number(m?.flags?.pf2e?.context?.origin?.castRank) || null;
  const rec = {
    key: k,
    dc,
    stat,
    degree,
    origin,
    rank,
    source: item.name,
    by: item.actor?.uuid ?? null,
    names: [...new Set([...conditionsNamed(text), ...inflicted(item.system?.description?.value)])],
    /* 0.14.1 (part 5, the old u-5): from the paragraph of the degree rolled (Paralyze: only its critical failure allows a new save) */
    how: newSaveRuleFor(localized(item.system?.description?.value), degree),
    at: had?.at ?? now,
    card,
  };
  await actor.update({ [`flags.${ID}.saves`]: keepSaves(actor.flags?.[ID]?.saves, rec, { now, within: WITHIN }) });
  /* a condition already put on just before the save was rolled (the GM was quick) takes it too */
  for (const c of actor.itemTypes?.condition ?? []) {
    if (recordOf(c) || afflictedBy(c) || !rec.names.includes(c.slug) || !tracked(c.slug))
      continue; /* 0.6.0: an affliction's own conditions keep its DC (or none) */
    const made = c._stats?.createdTime;
    if (!Number.isFinite(made) || now - made > 120000) continue;
    await remember(c, rec);
  }
  return rec;
}

/** Write a save's DC on a condition and post the small card saying so. */
async function remember(item, p, { quiet = false } = {}) {
  const how = item.slug === RETCH.slug ? "retch" : (p.how ?? null);
  const rec = {
    dc: p.dc,
    stat: item.slug === RETCH.slug ? RETCH.stat : p.stat,
    rank: p.rank ?? null,
    source: p.source ?? null,
    by: p.by ?? null,
    origin: p.origin ?? null,
    card: p.card ?? null,
    how,
    set: p.set ?? "save",
    value: item.value ?? null,
    at: Date.now(),
    ...(p.hidden ? { hidden: true } : {}),
    /* 0.14.1: an Escape that ends it, a DC that drops after each new save, a walking value's rule */
    ...(p.escape?.dc ? { escape: { dc: Number(p.escape.dc) } } : {}),
    ...(p.dcDrop ? { dcDrop: Number(p.dcDrop) } : {}),
    ...(p.walk ? { walk: p.walk } : {}),
  };
  await item.update({ [`flags.${ID}.dc`]: rec });
  if (!quiet && (how || rec.escape)) await postCard("remembered", item); /* only when there is something to press: Retch, a new save, Escape */
  return rec;
}

/** A condition was put on (or raised): find the save that gave it and keep its DC; a sickened with none gets the GM's "no DC" card. */
export async function onCondition(item, { raised = false, from = null } = {}) {
  if (item?.type !== "condition" || !tracked(item.slug)) return null;
  const actor = item.actor;
  /* 0.14.2 test build: a creature's own rule (lowering.mjs insteadArrive, queued first) may have swapped it away already */
  if (!actor || !actor.items.has(item.id)) return null;
  const old = recordOf(item);
  if (old && !raised) return old;
  if (raised && !(Number(item.value) > Number(from ?? old?.value ?? 0))) return old; /* lowered (a Retch, an Undo, the GM): keep the DC */
  const giver = item.flags?.pf2e?.grantedBy?.id ? actor.items.get(item.flags.pf2e.grantedBy.id) : null;
  /* the timed-condition tool (0.5.0) gives the DC itself: its effect's flag names it */
  const timed = giver?.flags?.[ID]?.timed;
  /* 0.6.0: a stage of an affliction gives it: sickened keeps the affliction's DC for Retch (quietly: each stage makes it again),
     unless the affliction's text says it can't be reduced; nothing else is remembered */
  const aff = afflictionOf(afflictedBy(item));
  if (aff)
    return !old && item.slug === RETCH.slug && !(aff.noReduce ?? []).includes(item.slug)
      ? remember(
          item,
          { dc: aff.dc, stat: RETCH.stat, source: aff.source, set: "affliction", how: null, hidden: !!aff.hidden },
          { quiet: true }
        )
      : old;
  const origin = giver?.system?.context?.origin?.item ?? null;
  const p = pickSave(actor.flags?.[ID]?.saves, item.slug, { now: Date.now(), within: WITHIN, origin });
  if (!old && timed?.dc)
    return remember(item, {
      dc: timed.dc,
      stat: timed.stat,
      source: timed.source ?? giver.name,
      set: "tool",
      /* 0.13.9: a spell's result timed by this module (Paralyze's 4 rounds) keeps its text's new-save rule from the save that gave it */
      how: timed.how ?? (p && p.dc === timed.dc ? (p.how ?? null) : null),
      hidden: !!timed.hidden,
      escape: timed.escape ?? null /* 0.14.1 (part 1) */,
      /* 0.14.1 test build 1: the source, so an Escape ends this source's other escapable copies (W6), and the rank for incapacitation */
      origin: timed.item ?? null,
      by: timed.by ?? null,
      rank: timed.rank ?? null,
      dcDrop: timed.dcDrop ?? 0 /* 0.14.1 (part 5) */,
    });
  if (!p) {
    if (!raised && item.slug === RETCH.slug) await postCard("nodc", item);
    return null;
  }
  if (old && old.card === p.card && old.dc === p.dc) return old; /* the same save raising it again: nothing new */
  return remember(item, p, { quiet: raised && !!old });
}

/** Whom a card about a creature goes to: the GMs, and its owners unless its token is hidden. */
function recipients(actor, token) {
  const gms = game.users.filter(u => u.isGM).map(u => u.id);
  if (token?.hidden || token?.document?.hidden) return gms;
  const owners = game.users.filter(u => !u.isGM && actor.testUserPermission?.(u, "OWNER")).map(u => u.id);
  return [...new Set([...gms, ...owners])];
}

/** The module's small card about a condition. kind: remembered, nodc, remind, retry. */
export async function postCard(kind, item, { auto = false } = {}) {
  const actor = item.actor,
    token = tokenOf(actor);
  /* the Runner plays it: its packet reads the DC instead (api.dcsOf); a save the rules roll by themselves (auto) is still ours (0.9.0) */
  if (!actor || (!auto && runnerPlays(token))) return null;
  const rec = recordOf(item) ?? {};
  const r = {
    name: token?.name ?? actor.name,
    slug: item.slug,
    value: item.value,
    dc: rec.dc,
    stat: rec.stat,
    source: rec.source,
    how: rec.how,
    left: rec.how === "duration" ? roundsLeft(item) : null,
    escape: rec.escape ?? null,
    walk: rec.walk ?? null,
    dcDrop: rec.dcDrop ?? 0,
  };
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ token: token?.document ?? token, actor }),
    content: `<p>${esc(dcCardWords(kind, r, { showDC: false }))}</p>`,
    whisper:
      rec.hidden || auto
        ? game.users.filter(u => u.isGM).map(u => u.id)
        : recipients(actor, token) /* the GM hid it from players (0.5.0 tool); a save rolled for the GM is hers (0.9.0) */,
    flags: {
      [ID]: {
        handled: true,
        dcCard: {
          kind,
          actor: actor.uuid,
          item: item.id,
          slug: item.slug,
          at: Date.now(),
          ...(auto ? { auto: true } : {}),
          ...(r.left != null ? { left: r.left } : {}) /* 0.13.9: the rounds left when the card was posted, for its redraw */,
        },
      },
    },
  });
}

/** 0.14.21: did this creature critically fail an Escape on this turn or since its last one, in a fight under way? Then it can't try again
    until its next turn. Read from the result cards, the module's and those of PF2e's own Escape; an undone one counts for nothing. */
export function escapeBarred(actor) {
  const all = game.messages.contents.slice(-200),
    replaced = new Set(all.map(m => m.flags?.[ID]?.maneuver?.replaces).filter(Boolean)); /* a hero point's reroll took its place */
  return all.some(m => {
    const red = m.flags?.[ID]?.reduce,
      man = m.flags?.[ID]?.maneuver;
    if (red?.noEscape && !red.undone && red.actor === actor.uuid) return sinceItsTurn(red.turn, game.combats?.get(red.turn?.combat));
    return !man?.undone && !replaced.has(m.id) && (man?.rows ?? []).some(r => r.state === "no-escape" && r.actor === actor.uuid && sinceItsTurn(r.turn, game.combats?.get(r.turn?.combat)));
  });
}

/** Roll a Retch (how "retch") or a new save ("end" / "reduce") against a condition's remembered DC, on the clicking page. The
    active GM's page reads the result card and changes the condition. */
export async function rollReduce(actor, item, how = null, card = null, { auto = false, skipDialog = false } = {}) {
  const rec = recordOf(item);
  if (!actor || !item || !(rec?.dc || (how === "escape" && rec?.escape?.dc))) return null;
  how = how ?? rec.how ?? (item.slug === RETCH.slug ? "retch" : null);
  if (!how) return null;
  /* 0.14.1 (part 1): Escape, from the remembered card at any time, against the Escape DC: the creature's better of Athletics and
     Acrobatics (the rules also allow its unarmed attack modifier; the dialog shows the roll before it goes) */
  if (how === "escape") {
    if (!rec.escape?.dc) return null;
    const skill = ["athletics", "acrobatics"]
      .map(k => actor.skills?.[k])
      .filter(Boolean)
      .sort((a, b) => (b.mod ?? 0) - (a.mod ?? 0))[0];
    if (!skill) {
      ui.notifications?.warn(`${actor.name} has no Athletics or Acrobatics.`);
      return null;
    }
    return skill.roll({
      dc: { value: rec.escape.dc },
      label: `Escape (${item.name})`,
      extraRollOptions: [`acm:reduce:${item.slug}:${item.id}:escape`],
      ...(skipDialog ? { skipDialog: true } : {}),
    });
  }
  if (how !== "retch" && !card) return null; /* review 1: a new save only from its turn-end card */
  const stat = how === "retch" ? RETCH.stat : how === "walk" ? rec.walk?.stat || rec.stat || "fortitude" : rec.stat || "fortitude";
  const save = actor.saves?.[stat];
  if (!save) {
    ui.notifications?.warn(`${actor.name} has no ${stat} save.`);
    return null;
  }
  /* 0.14.10 (TF-24): a new save is against the same spell or ability, so its traits count; a Retch is an action of the creature's own */
  const against = how !== "retch" && rec.origin ? await fromUuid(rec.origin).catch(() => null) : null;
  return save.roll({
    dc: { value: rec.dc },
    extraRollOptions: [
      `acm:reduce:${item.slug}:${item.id}:${how}${card ? `:${card}` : ""}`,
      ...(how === "retch" ? ["action:retch"] : traitOptions(against?.system?.traits?.value)),
    ],
    ...(auto ? { skipDialog: true, messageMode: "gm" } : skipDialog ? { skipDialog: true } : {}),
  }); /* 0.11.0: the Runner's Retch skips the dialog, its card public like its other rolls */ /* 0.9.0: rolled for the GM, privately (traps: messageMode, not rollMode) */
}

/** Is this the latest turn-end card for that condition, and still unused (or used by the roll a reroll replaces)? */
function retryOpen(cardId, item, { reroll = false } = {}) {
  const card = game.messages.get(cardId),
    c = card?.flags?.[ID]?.dcCard;
  if (!c || c.kind !== "retry" || c.item !== item.id || (c.used && !reroll)) return false;
  const later = game.messages.contents.some(m => {
    const o = m.flags?.[ID]?.dcCard;
    return o && o.kind === "retry" && o.item === item.id && o.at > c.at;
  });
  return !later;
}

/** Put a creature's condition back as a reduce card found it: the value it had, or the condition itself (with its DC). Only when
    nothing changed it since (review 6, 7). Answers true when put back. */
async function putBack(actor, res) {
  /* 0.14.1: a DC that dropped after the try goes back up, whatever else the try did */
  if (actor && res?.dcDropped) {
    const it = actor.items.get(res.dcDropped.item);
    if (it && Number(recordOf(it)?.dc) === Number(res.dcDropped.to)) await it.update({ [`flags.${ID}.dc.dc`]: res.dcDropped.from });
    if (!(res.shortened || res.changes?.length || res.kept || res.raised)) return true;
  }
  if (actor && res?.raised) {
    /* 0.14.1 (part 6): a walking value raised by a failed save goes back down, and the petrified it gave comes off */
    const it = actor.items.get(res.raised.item);
    if (!it || Number(it.value) !== Number(res.raised.to)) return false;
    await game.pf2e.ConditionManager.updateConditionValue(it.id, actor, res.raised.from);
    if (res.petrified && actor.items.has(res.petrified)) await actor.deleteEmbeddedDocuments("Item", [res.petrified]);
    return true;
  }
  if (actor && res?.shortened) {
    /* 0.13.9: a round taken off the module's timer goes back on */
    const e = actor.items.get(res.shortened.effect);
    if (!e || Number(e.system?.duration?.value) !== Number(res.shortened.to)) return false;
    await e.update({ "system.duration.value": res.shortened.from });
    return true;
  }
  if (actor && res?.changes) {
    /* 0.13.0: a lowering through the source record */
    const n = await asRaw(actor, () => restoreLowered(actor, res.changes));
    /* a timed copy comes back with a new id, granted by its effect in a raw write: its record is taken again from the effect (0.14.1
       test build 1: an Undone Escape left the condition with no DC and no Escape button), and its card posted again */
    if (n)
      for (const slug of new Set(res.changes.map(x => x.slug ?? res.slug))) {
        const c = actor.getCondition?.(slug);
        if (!c || actor.items.has(res.item) && c.id === res.item) continue;
        if (!recordOf(c)) await onCondition(c);
        else if (recordOf(c)?.how || recordOf(c)?.escape) await postCard("remembered", c);
      }
    return n > 0;
  }
  if (!actor || !res?.kept) return false;
  const now = actor.items.get(res.kept._id);
  if (now) {
    if (res.removed || Number(now.value) !== Number(res.to)) return false;
    await game.pf2e.ConditionManager.updateConditionValue(now.id, actor, res.from);
    return true;
  }
  if (!res.removed || (actor.itemTypes?.condition ?? []).some(c => c.slug === res.slug)) return false;
  if (res.keptEffect) {
    /* 0.5.0: the tool's effect comes back, its grant makes the condition again: give that one its value and DC back */
    const [eff] = await actor.createEmbeddedDocuments("Item", [res.keptEffect], { keepId: true });
    if (!eff) return false;
    if (res.keptEffect.system?.start)
      await eff.update({
        "system.start": res.keptEffect.system.start,
      }); /* PF2e restarts a new effect's clock (test build 3: 10 minutes again) */
    const c = actor.items.find(i => i.type === "condition" && i.flags?.pf2e?.grantedBy?.id === eff.id);
    if (c) {
      await c.update({ [`flags.${ID}.dc`]: res.kept.flags?.[ID]?.dc ?? null });
      if (Number(c.value) !== Number(res.from)) await game.pf2e.ConditionManager.updateConditionValue(c.id, actor, res.from);
      /* the grant made a new condition (a new id): the old cards' buttons name the old one, so a fresh card carries Retch (test build 4) */
      if (recordOf(actor.items.get(c.id))?.how) await postCard("remembered", actor.items.get(c.id));
    }
    return true;
  }
  await actor.createEmbeddedDocuments("Item", [res.kept], { keepId: true });
  return true;
}

/** The timed-condition tool's effect that gives this condition (0.5.0), or null. */
function timedGiver(item) {
  const id = item?.flags?.pf2e?.grantedBy?.id;
  if (!id) return null;
  const g = item.actor?.items?.get(id);
  return g?.flags?.[ID]?.timed ? g : null;
}

/** 0.13.9 (game review item 10): the whole rounds left on a condition's timed giver counted in rounds, or null. */
function roundsLeft(item) {
  const g = timedGiver(item);
  if (g?.system?.duration?.unit !== "rounds") return null;
  try {
    const rem = g.remainingDuration?.remaining;
    return Number.isFinite(rem) ? Math.max(0, Math.ceil(rem / 6)) : null;
  } catch {
    return null;
  }
}

/** The creature's latest Retch or new save, written whole: a flag update merges objects, so keys of an older roll (failed,
    removed, kept) would stay on a newer one (test build 2). */
async function setLast(actor, value) {
  await actor.update({
    [`flags.${ID}.lastReduce`]: new foundry.data.operators.ForcedReplacement(value),
  }); /* Foundry 14: the old -= syntax warns */
}

/** The active GM's page: a Retch or new-save card from this module's button lowers or ends the condition, with the GM's Undo. */
export async function handleReduce(message, facts = saveFacts(message?.flags?.pf2e?.context)) {
  if (!facts?.reduce || message.flags?.[ID]?.reduce || !handedOver(message, "retch"))
    return null; /* review 5; 0.11.0: the Runner's Retch is handed over */
  const actor = message.actor;
  if (!actor) return null;
  const { slug, item: itemId, how, card } = facts.reduce,
    name = message.token?.name ?? actor.name;
  let item = actor.items.get(itemId);
  /* review 4: only a roll that matches the condition it names: its slug, its remembered DC, and a way out its record allows */
  const rec = recordOf(item);
  /* review W2 (0.14.1): a reroll keeps the DC of the roll it replaces, which may since have dropped by one try */
  const was = facts.reroll ? actor.flags?.[ID]?.lastReduce : null;
  const dropped = was?.dcDropped && was.dcDropped.item === itemId && Number(rec?.dc) === Number(was.dcDropped.to) ? Number(was.dcDropped.from) : null;
  const wantDC = Number(how === "escape" ? rec?.escape?.dc : rec?.dc);
  if (
    item &&
    (item.type !== "condition" ||
      item.slug !== slug ||
      !rec ||
      (wantDC !== facts.dc && dropped !== facts.dc) ||
      (how === "retch" ? slug !== RETCH.slug : how === "escape" ? !rec.escape : rec.how !== how))
  )
    return null;
  if (item && how !== "retch" && how !== "escape" && !retryOpen(card, item, { reroll: facts.reroll })) return null; /* review 1 */
  /* review 2: a hero point's reroll replaces the first roll: put back what that one did, then use this result */
  if (facts.reroll) {
    /* The roll a reroll replaces is this creature's latest one on that condition (`lastReduce`): PF2e deletes the first card when
       its reroll keeps the new result (seen live), and a search of the chat found an older roll instead (test build 2: an earlier
       failed Retch was "replaced" and the success counted twice). The chat is searched only when there is no lastReduce. */
    const last = actor.flags?.[ID]?.lastReduce;
    const lastOk = last && last.item === itemId && last.card !== message.id && Date.now() - last.at < 300000;
    const first = lastOk
      ? (game.messages.get(last.card) ?? null)
      : (game.messages.contents
          .filter(
            m =>
              m.id !== message.id &&
              m.speaker?.actor === message.speaker?.actor &&
              (m.speaker?.token ?? null) === (message.speaker?.token ?? null) &&
              m.flags?.[ID]?.reduce?.item === itemId
          )
          .at(-1) ?? null);
    const r0 = lastOk ? last : (first?.flags[ID].reduce ?? null);
    if (r0 && !r0.undone && (!(r0.kept || r0.changes?.length || r0.shortened || r0.raised || r0.dcDropped) || (await putBack(actor, r0)))) {
      if (first) await first.update({ [`flags.${ID}.reduce.undone`]: true, [`flags.${ID}.reduce.rerolled`]: true }).catch(() => null);
      if (lastOk) await setLast(actor, { ...last, undone: true });
    }
    item =
      actor.items.get(itemId) ??
      (r0?.changes?.length ? (actor.getCondition?.(slug) ?? null) : null); /* review B1: a timed copy comes back with a new id */
  }
  const res = { name, slug, how, item: itemId, from: item?.value ?? null, to: item?.value ?? null, degree: facts.degree, at: Date.now() };
  if (card && game.messages.get(card)) await game.messages.get(card).update({ [`flags.${ID}.dcCard.used`]: message.id });
  if (!item) res.gone = true;
  else {
    const change =
      how === "retch"
        ? retchDrop(facts.degree)
          ? { drop: retchDrop(facts.degree) }
          : null
        : newSaveResult(incapDegree(facts.degree, how, rec, actor, res), how, rec?.walk ?? null);
    const giver = how === "duration" ? timedGiver(item) : null;
    const left = how === "duration" ? roundsLeft(item) : null;
    if (change?.noEscape) {
      res.noEscape = true; /* 0.14.1: a critical failure can't try again until its next turn */
      res.failed = true;
      res.actor = actor?.uuid ?? null;
      res.turn = castTurn(actor); /* 0.14.21: which turn that was, for the Escape button */
    } else if (change?.raise) {
      /* 0.14.1 (part 6): a failed walking save raises it, never past its maximum; with no actions left (slowed 3), the text's end */
      const from = Number(item.value ?? 1) || 1,
        to = Math.min(from + change.raise, rec.walk?.max ?? Infinity);
      if (to > from) {
        await game.pf2e.ConditionManager.updateConditionValue(item.id, actor, to);
        res.raised = { item: item.id, from, to };
        res.to = to;
      } else res.failed = true;
      if (res.raised && slug === "slowed" && to >= 3) {
        if (rec.walk?.end === "petrified" && !actor.getCondition?.("petrified")) {
          const made = await actor.increaseCondition("petrified").catch(e => console.warn(`${ID} | petrified`, e));
          res.petrified = made?.id ?? actor.getCondition?.("petrified")?.id ?? null;
        } else if (rec.walk?.end === "gm") res.endGM = true;
      }
    } else if (!change) {
      res.failed = true;
      if (left != null) res.left = left;
    } else if (change.shorter && giver && left != null && left > 1) {
      /* 0.13.9 (game review item 10): the module's own timer takes the round off (it used to be left to the GM) */
      const from = Number(giver.system.duration.value) || 0;
      await giver.update({ "system.duration.value": Math.max(0, from - 1) });
      res.shorter = true;
      res.left = left - 1;
      res.shortened = { effect: giver.id, from, to: Math.max(0, from - 1) };
    } else if (change.shorter && !(giver && left != null)) res.shorter = true;
    else {
      /* a critical success, or a success with 1 round left: it ends (through the source record, as before) */
      if (change.shorter) change.remove = true;
      /* 0.13.0 (cm-9): through the source record: every copy of the condition (Rules 2456), the module's own timed ones included,
         and its floors and locks (a Goblin Pox's sickened can't go below 1; Arsenic's can't be reduced at all) */
      /* a new save that ends it ends this source's copy (its DC); a value lowered (Retch, "reduce by 1") lowers every copy */
      const low = await lowerCondition(
        actor,
        slug,
        change.remove ? Infinity : change.drop,
        change.remove && how !== "retch" ? { only: [item.id] } : {}
      );
      res.from = low.from || res.from;
      res.to = low.to;
      res.changes = low.changes;
      if (low.blocked === "lock" || low.blocked === "floor" || low.blocked === "held") {
        res.held = low.blocked;
        res.why = low.why ?? null;
        if (low.blocked === "held") res.granted = true;
      }
      if (low.to <= 0 && low.changes.length) res.removed = true;
      /* review W6 (0.14.1): an Escape ends every escapable condition this source gave (a net's grabbed and immobilized) */
      if (how === "escape" && !res.held)
        for (const other of (actor.itemTypes?.condition ?? []).filter(
          o => o.id !== item.id && recordOf(o)?.escape && sameSource(recordOf(o), rec)
        )) {
          const more = await lowerCondition(actor, other.slug, Infinity, { only: [other.id] });
          if (more.changes?.length) {
            res.changes = [...(res.changes ?? []), ...more.changes];
            (res.also ??= []).push(other.slug);
          }
        }
    }
    /* 0.14.1 (part 5): "the DC cumulatively decreases by 1 on each attempt": after a try that leaves it on */
    const still = actor.items.get(item.id);
    if (rec?.dcDrop && res.failed && ["end", "reduce", "duration"].includes(how) && still && recordOf(still)?.dc) {
      const from = Number(recordOf(still).dc),
        to = Math.max(1, from - rec.dcDrop);
      await still.update({ [`flags.${ID}.dc.dc`]: to });
      res.dcDropped = { item: still.id, from, to };
    }
  }
  await message.update({ [`flags.${ID}.reduce`]: { ...res, undone: false } });
  await setLast(actor, { ...res, card: message.id, undone: false });
  return message.flags?.[ID]?.reduce ?? null;
}

/** Two remembered records from one source: the same card when both know it, else the same origin and giver. */
const sameSource = (a, b) => (a.card && b.card ? a.card === b.card : !!a.origin && a.origin === b.origin && (a.by ?? null) === (b.by ?? null));

/** review W5 (0.14.1): a walking save with the incapacitation trait (Petrify) against a creature of more than twice the spell's rank is
    one degree better (the rules' incapacitation trait; a spell's rank is kept on the record). Marks res.incap when it applied. */
function incapDegree(degree, how, rec, actor, res) {
  if (how !== "walk" || degree == null || !rec?.walk?.incapacitation) return degree;
  const rank = Number(rec.rank),
    level = Number(actor?.level);
  if (!(rank > 0) || !(level > 2 * rank) || degree >= 3) return degree;
  res.incap = true;
  return degree + 1;
}

/** The GM's Undo of a Retch or new save: the condition back at the value it had, with its remembered DC. */
export async function undoReduce(message) {
  /* code review CM-2 (0.13.5): the one Undo, in the active GM's queue (review 6's one-at-a-time now comes from askUndo) */
  const res = message?.flags?.[ID]?.reduce;
  if (!res || !(res.kept || res.changes?.length || res.shortened || res.raised || res.dcDropped)) return false;
  const done = await undoOnce(message, "reduce", async r => {
    if (
      await putBack(message.actor, r).catch(e => {
        console.warn(`${ID} | undo`, e);
        return false;
      })
    )
      return true;
    tellAsker("The condition has changed since this roll, so it wasn't put back: set it by hand.");
    return false;
  });
  const last = done ? message.actor?.flags?.[ID]?.lastReduce : null;
  if (last?.card === message.id) await setLast(message.actor, { ...last, undone: true });
  return done;
}
undoFor("reduce", undoReduce);

/** The GM sets (or changes) a condition's DC. */
export async function setDC(item, dc, stat, escapeDC = null) {
  if (!game.user.isGM || !item || !(Number(dc) > 0)) return null;
  const old = recordOf(item) ?? {};
  const how = item.slug === RETCH.slug ? "retch" : (old.how ?? null);
  const rec = {
    ...old,
    dc: Number(dc),
    stat: item.slug === RETCH.slug ? RETCH.stat : stat || old.stat || "fortitude",
    how,
    set: "gm",
    source: old.source ?? null,
    at: Date.now(),
    ...(old.escape && Number(escapeDC) > 0 ? { escape: { ...old.escape, dc: Number(escapeDC) } } : {}) /* review W9 (0.14.1) */,
  };
  await item.update({ [`flags.${ID}.dc`]: rec });
  return rec;
}

/** Draw again this module's cards about one creature's conditions (every page), so their words and buttons follow the condition. */
export function refreshCards(item) {
  if (item?.type !== "condition" || !ui.chat?.updateMessage) return;
  const uuid = item.actor?.uuid;
  if (!uuid) return;
  for (const m of game.messages.contents.slice(-100)) {
    const c = m.flags?.[ID]?.dcCard;
    if (c && c.actor === uuid && c.item === item.id)
      try {
        ui.chat.updateMessage(m);
      } catch {
        /* not drawn */
      }
  }
}

/** The GM's Set DC window, beside the card its button is on (0.14.5). beside: the card's and the button's rectangles. */
async function askDC(item, beside = null) {
  const rec = recordOf(item) ?? {},
    retch = item.slug === RETCH.slug;
  const stats = ["fortitude", "reflex", "will"]
    .map(
      s => `<option value="${s}" ${(rec.stat ?? "fortitude") === s ? "selected" : ""}>${s.charAt(0).toUpperCase() + s.slice(1)}</option>`
    )
    .join("");
  const data = await foundry.applications.api.DialogV2.input({
    classes: ["acm-form"],
    window: { title: `DC for ${conditionName(item.slug)}: ${tokenOf(item.actor)?.name ?? item.actor?.name ?? ""}`, icon: "fa-solid fa-dice-d20" },
    position: { width: 400 },
    content:
      `<div class="form-group"><label>DC</label><div class="form-fields"><input type="number" name="dc" min="1" max="60" value="${rec.dc ?? ""}" autofocus></div>${retch ? `<p class="hint">Retch is a Fortitude save.</p>` : ""}</div>` +
      (retch
        ? ""
        : `<div class="form-group"><label>Save</label><div class="form-fields"><select name="stat">${stats}</select></div></div>`) +
      (rec.escape
        ? `<div class="form-group"><label>Escape DC</label><div class="form-fields"><input type="number" name="escape" min="1" max="60" value="${rec.escape.dc ?? ""}"></div></div>`
        : ""),
    ok: { label: "Set DC", class: "acm-main" },
    render: (_event, dialog) => settle(dialog, { beside }),
  }).catch(() => null);
  if (!data) return;
  if (!data.dc) return ui.notifications?.warn("No DC was given, so nothing changed.");
  /* 0.14.6: the condition may have gone while the window was open */
  if (!stillHere(item.actor) || !item.actor.items.get(item.id)) return ui.notifications?.warn(`${item.name} is gone, so its DC wasn't set.`);
  await setDC(item, data.dc, data.stat, data.escape);
}

/** Turn start (active GM): a creature with a sickened whose DC is known gets its Retch reminder. Turn end: a new save card for
    each condition whose source lets it try again then. */
export async function onTurn(combatant, when) {
  for (const actor of actorsOfTurn(combatant)) await onTurnOf(actor, when, combatant); /* 0.14.11: its familiar and minions too */
}
async function onTurnOf(actor, when, combatant) {
  for (const c of actor.itemTypes?.condition ?? []) {
    const rec = recordOf(c);
    if (!rec?.dc) continue;
    if (when === "start" && rec.how === "retch") await postCard("remind", c);
    if (when === "end" && ["end", "reduce", "duration", "walk"].includes(rec.how)) {
      /* 0.9.0 (cm-7): the rules roll this save with no choice in it, so a creature no player owns (the GM's or the Runner's) gets it rolled
         here; a player's creature keeps its Save button */
      if (actor.hasPlayerOwner) await postCard("retry", c);
      else if (actor.isDead || (actor === combatant.actor && (combatant.isDefeated || combatant.defeated)))
        continue; /* review 0.9.0: a dead monster rolls nothing */
      else {
        const m = await postCard("retry", c, { auto: true });
        if (m) await rollReduce(actor, c, rec.how, m.id, { auto: true });
      }
    }
  }
}

/* Toolbelt's Target Helper rolls a save with no card of its own: the result is written on the spell's or ability's card */
const seen = new Set();
/* 0.14.11 live test: rolling the damage from a cast card, Toolbelt takes the save rows off that card and writes them on the damage card.
   Such a row is the save already made, not a second one (Earth's Bile's persistent damage went on twice): it keeps the card and key it
   was made on, so a later reroll of it on the damage card takes the first result back. Print of a row -> { card, variant: where it stands
   now; home, key: where it was made } */
const homes = new Map();
const rowOf = (card, variant, tokenId) => game.messages.get(card)?.flags?.[TOOLBELT]?.targetHelper?.saveVariants?.[variant]?.saves?.[tokenId];
function homeOf(message, variant, tokenId, s, origin) {
  const own = `${message.id}:${variant}:${tokenId}`,
    print = `${origin}|${tokenId}|${s.statistic ?? ""}|${s.roll ?? `${s.die}:${s.value}:${s.success}`}`,
    was = homes.get(print);
  /* review: a card that was deleted moved nothing, and what was moved before a reload is kept on the card itself */
  const moved = was && was.card !== message.id && game.messages.get(was.card) && !rowOf(was.card, was.variant, tokenId),
    kept = message.flags?.[ID]?.saveHomes?.[variant]?.[tokenId];
  const at = homes.get(own) ?? { card: message.id, variant, home: kept?.home ?? (moved ? was.home : message.id), key: kept?.key ?? (moved ? was.key : own) };
  homes.set(print, at);
  homes.set(own, at);
  while (homes.size > 2000) homes.delete(homes.keys().next().value);
  return at;
}
function learnRows(message) {
  const th = message.flags?.[TOOLBELT]?.targetHelper,
    origin = th?.item ?? message.flags?.pf2e?.origin?.uuid;
  if (origin)
    for (const [v, sv] of Object.entries(th?.saveVariants ?? {}))
      for (const [t, s] of Object.entries(sv?.saves ?? {})) homeOf(message, v, t, s, origin);
}
/** After a reload: the rows the recent cards carry, so one moved from now on is still known. */
const learnHomes = () => game.messages.contents.slice(-100).forEach(learnRows);
/** A card's Toolbelt save rows: keep each new save on its bearer. */
export async function onToolbeltSaves(message) {
  const th = message?.flags?.[TOOLBELT]?.targetHelper;
  if (!th?.saveVariants) return;
  const origin = th.item ?? message.flags?.pf2e?.origin?.uuid ?? null;
  if (!origin) return;
  for (const [variant, sv] of Object.entries(th.saveVariants)) {
    for (const [tokenId, s] of Object.entries(sv?.saves ?? {})) {
      const { key, home } = homeOf(message, variant, tokenId, s, origin),
        card = game.messages.get(home) ?? message,
        mark = `${key}:${s.value}:${s.success}`;
      if (home !== message.id && !message.flags?.[ID]?.saveHomes?.[variant]?.[tokenId])
        await message.update({ [`flags.${ID}.saveHomes.${variant}.${tokenId}`]: { home, key } });
      if (seen.has(mark)) continue;
      seen.add(mark);
      if (seen.size > 2000) seen.delete(seen.values().next().value); /* code review CM-15 (0.13.6): bounded */
      const uuid = (th.targets ?? []).find(u => u.endsWith(`.Token.${tokenId}`));
      const tok = uuid ? await fromUuid(uuid).catch(() => null) : canvas?.scene?.tokens.get(tokenId);
      if (!tok?.actor) continue;
      const save = { dc: Number(sv.dc), stat: s.statistic ?? sv.statistic, degree: degreeOf(s.success), origin, card: card.id, key };
      const spellSave = {
        ...save,
        value: s.value ?? null,
        private: !!s.private,
        basic:
          sv.basic == null ? undefined : !!sv.basic /* 0.13.7: a handed-over save spell's degree damage is only for one that isn't basic */,
      }; /* 0.12.1: the row's total and privacy, for spell results */
      if (on()) await recordSave(tok.actor, save);
      await afflictFromSave(tok.actor, save); /* 0.6.0: a failed save against a poison or disease */
      await onSpellSave(tok, spellSave, card, tokenId).catch(e =>
        console.error(`${ID} | spell save`, e)
      ); /* 0.12.1: the spell's result */
    }
  }
}

/** 0.14.11: a skill check a spell's text takes in place of its save ("a Reflex save or an Acrobatics check against your spell DC": Grease)
    does what that save would. */
async function onCheckInstead(message) {
  const ctx = message?.flags?.pf2e?.context,
    dc = Number(ctx?.dc?.value);
  if (ctx?.type !== "skill-check" || !(dc > 0) || !spellSavesOn() || !message.actor) return;
  if (!message.author?.isGM && !message.actor.testUserPermission?.(message.author, "OWNER")) return;
  const origin = message.flags.pf2e.origin?.uuid ?? null,
    spell = origin ? (message.item?.type === "spell" ? message.item : await fromUuid(origin).catch(() => null)) : null;
  if (spell?.type !== "spell") return;
  const skill = String(ctx.statistic ?? (ctx.domains ?? []).find(d => String(spell.system?.description?.value).includes(`@Check[${d}|`)) ?? ""),
    asked = askedFor(spell.system?.description?.value, skill, ctx.options);
  if (!asked?.html) return;
  const save = { dc, stat: skill, degree: degreeOf(ctx.outcome), origin, card: message.id, key: message.id, reroll: !!ctx.isReroll };
  await onSpellSave(message.token ?? message.actor, save, message, "save").catch(e => console.error(`${ID} | check for a save`, e));
}

/** A PF2e save card (active GM): this module's own Retch or new save changes the condition; any other save with a source is kept. */
export async function onSaveCard(message) {
  const facts = saveFacts(message?.flags?.pf2e?.context);
  if (!facts) return onCheckInstead(message);
  /* code review CMS-3 (0.13.4): only a save rolled by a GM or by an owner of the creature that saved (a card's speaker is only data) */
  if (!message.author?.isGM && !message.actor?.testUserPermission?.(message.author, "OWNER")) return;
  if (facts.afflict) return afflictOn() ? handleStageSave(message, facts) : null; /* 0.6.0: an affliction's stage save */
  if (facts.expose) return afflictOn() ? handleExposeSave(message, facts) : null; /* 0.6.0: the first save from a poisonous Strike */
  if (facts.reduce) return on() ? handleReduce(message, facts) : null;
  if (facts.rider && !(await takeRiderSave(message, facts))) return; /* 0.14.7: a Strike's rider, answered once; its result is read below */
  const origin = message.flags?.pf2e?.origin?.uuid ?? null,
    actor = message.actor;
  if (!origin || !actor) return;
  const save = { dc: facts.dc, stat: facts.stat, degree: facts.degree, origin, card: message.id, key: message.id };
  if (on()) await recordSave(actor, save);
  await afflictFromSave(actor, { ...save, reroll: facts.reroll }); /* a reroll's new card replaces the exposure it rerolls */
  await onSpellSave(message.token ?? actor, { ...save, reroll: facts.reroll }, message, "save").catch(e =>
    console.error(`${ID} | spell save`, e)
  ); /* 0.12.1 */
}

/** Wire the hooks (called from main.mjs at init). */
export function dcHooks() {
  Hooks.once("ready", learnHomes);
  Hooks.on("createChatMessage", message => {
    if (!isActiveGM() || !(on() || afflictOn() || spellSavesOn() || otherSavesOn()) || message.flags?.[ID]?.dcCard || message.flags?.[ID]?.afflictCard || message.flags?.[ID]?.riderCard)
      return;
    const context = message.flags?.pf2e?.context;
    if (context?.type === "saving-throw" || saveFacts(context)?.reduce || (context?.type === "skill-check" && (context.options ?? []).some(o => /^inflicts:/.test(o))))
      later(() => onSaveCard(message)); /* 0.14.1: the module's own Escape roll is a skill check */
  });
  Hooks.on("updateChatMessage", (message, change) => {
    /* every GM's page follows the rows: another may be the active one when they move */
    if (game.user.isGM && foundry.utils.hasProperty(change, `flags.${TOOLBELT}.targetHelper`)) learnRows(message);
    if (!isActiveGM() || !(on() || afflictOn() || spellSavesOn() || otherSavesOn()) || !foundry.utils.hasProperty(change, `flags.${TOOLBELT}.targetHelper`))
      return;
    later(() => onToolbeltSaves(message));
  });
  Hooks.on("createItem", (item, options) => {
    if (!isActiveGM() || !on() || item.type !== "condition" || options?.[ID]?.raw)
      return; /* 0.13.0: an Undo's restore is no new condition (putBack posts its own card) */
    later(() => onCondition(item));
  });
  /* the value before the change, from the page that makes it (operation options reach every page) */
  Hooks.on("preUpdateItem", (item, change, options) => {
    if (item.type === "condition" && foundry.utils.hasProperty(change, "system.value.value"))
      options[`${ID}From`] = Number(item.value ?? 0);
  });
  Hooks.on("updateItem", (item, change, options) => {
    /* 0.14.4: an Undo's own write (a Retch put back) is no new raise: the condition keeps the DC it has */
    if (!isActiveGM() || !on() || item.type !== "condition" || options?.[ID]?.raw || !foundry.utils.hasProperty(change, "system.value.value")) return;
    later(() => onCondition(item, { raised: true, from: options?.[`${ID}From`] ?? null }));
  });
  for (const hook of ["createItem", "updateItem", "deleteItem"])
    Hooks.on(hook, item => {
      refreshCards(item);
    });
  Hooks.on("pf2e.startTurn", combatant => {
    if (!isActiveGM() || !on()) return;
    later(() => onTurn(combatant, "start"));
  });
  Hooks.on("pf2e.endTurn", combatant => {
    if (!isActiveGM() || !on()) return;
    later(() => onTurn(combatant, "end"));
  });
}

const button = (label, title, fn) => cardButton(label, fn, { title, again: true, what: "dcs" });

/** Draw the module's DC cards (every page, with the DC only where PF2e shows DCs) and the line on a Retch or new save. */
export function renderDcs(message, html) {
  if (!html?.querySelector || !on()) return; /* review 8 */
  const card = message?.flags?.[ID]?.dcCard;
  if (card) {
    const content = html.querySelector(".message-content");
    if (!content) return;
    const doc = docSync(card.actor),
      actor = doc?.actor ?? doc,
      item = actor?.items?.get(card.item) ?? null;
    const rec = recordOf(item) ?? {},
      token = tokenOf(actor);
    const r = {
      name: token?.name ?? actor?.name ?? "?",
      slug: card.slug,
      value: item?.value,
      dc: rec.dc,
      stat: rec.stat,
      source: rec.source,
      how: rec.how,
      left: card.left ?? null /* 0.13.9 (live test): the redraw had dropped the rounds left the posted words carried */,
      escape: rec.escape ?? null,
      walk: rec.walk ?? null,
      dcDrop: rec.dcDrop ?? 0,
    };
    content.replaceChildren();
    const p = document.createElement("p");
    p.style.margin = "0";
    p.textContent = !item
      ? `${r.name} is no longer ${conditionName(card.slug).toLowerCase()}.`
      : card.kind === "nodc" && rec.dc
        ? dcCardWords("remembered", r, { showDC: showDC() })
        : dcCardWords(card.kind, r, { showDC: showDC() });
    if (item && card.auto) p.textContent += " Rolled by itself for the GM."; /* 0.9.0 */
    content.append(p);
    if (!item || !actor) return;
    const mine = game.user.isGM || actor.isOwner;
    if (mine && rec.dc && rec.how === "retch")
      content.append(button("Retch", `${dcWords(rec, showDC())} (1 action)`, () => rollReduce(actor, item, "retch")));
    if (
      mine &&
      rec.dc &&
      card.kind === "retry" &&
      !card.auto &&
      ["end", "reduce", "duration", "walk"].includes(rec.how) &&
      retryOpen(message.id, item)
    )
      content.append(button("Save", `A new ${dcWords(rec, showDC())}`, () => rollReduce(actor, item, rec.how, message.id)));
    /* 0.14.1 (part 1): Escape, from any of the condition's cards, while it lasts */
    if (mine && rec.escape?.dc && on())
      content.append(
        button("Escape", `Athletics or Acrobatics${showDC() ? ` against DC ${rec.escape.dc}` : ""} (1 action)`, () => {
          if (escapeBarred(actor)) return ui.notifications?.warn(`${actor.name} critically failed to Escape and can't try again until its next turn.`);
          return rollReduce(actor, item, "escape");
        })
      );
    if (game.user.isGM) {
      const b = button(rec.dc ? "Change DC" : "Set DC", "The GM sets the DC", () =>
        askDC(item, b.ownerDocument !== document ? null : { card: (b.closest(".chat-message") ?? b).getBoundingClientRect(), button: b.getBoundingClientRect() })
      );
      content.append(b);
    }
    return;
  }
  const res = message?.flags?.[ID]?.reduce;
  if (!res) return;
  html.querySelector(".acm-reduce")?.remove();
  if (!game.user.isGM && message.isContentVisible === false) return;
  const box = document.createElement("div");
  box.className = "acm-reduce";
  box.style.cssText = CARD_LINE;
  const p = document.createElement("p");
  p.style.margin = "0";
  p.textContent = `${res.how === "retch" ? "Retch" : res.how === "escape" ? "Escape" : "New save"}: ${resultWords(res, { gm: game.user.isGM })}`;
  box.append(p);
  if (res.rerolled) p.textContent += " (replaced by a reroll)";
  if (game.user.isGM && !res.undone && (res.kept || res.changes?.length || res.shortened || res.raised || res.dcDropped))
    box.append(button("Undo", null, () => askUndo(message, "reduce")));
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}
