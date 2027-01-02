/* Spell damage and healing for every caster (0.13.11; the 2026-12-12 game review's item 8, Rhea 2026-12-14: "Whatever makes them work
   more reliable"). One damage system: when a spell the party or the GM cast rolls its damage (or healing), this module applies it to each
   of the spell's targets by that target's own result, on the active GM's page:
   - the targets: PF2e Toolbelt's targets on the damage card, else the roller's targets, else the creatures inside the spell's area (its
     PF2e area region, placed from the cast card), else the cast card's targets; an area's creatures are written on the card as Toolbelt's
     targets too, so every player gets a save row without picking anyone by hand;
   - a basic save: each target's own save (Toolbelt's row on this card or the cast card, or PF2e's own save card), waited for when it
     isn't rolled yet; a spell attack: each target's own attack roll, so a critical hit is doubled even when the damage was rolled from the
     cast card; healing and vitality/void by each creature's nature (Heal harms undead with its save, Harm heals them);
   - each application is PF2e's own (resistances, weaknesses, its damage-taken card, its revert), Toolbelt's row for that target is marked
     applied (its buttons stand down: nothing applies twice), and the card's line says who got what, with the GM's Undo.
   The Encounter Runner's cards and monsters stay the Runner's (cm-1). */
import { ID, nameHidden, expired } from "./effect.mjs";
import {
  askUndo,
  button,
  damageCardAfter,
  isActiveGM,
  later,
  undoFor,
  undoOnce,
  sameTroop,
  oncePerTroop,
  troopOf,
  takeDamageBack,
  damageKept,
  tellAsker,
} from "./shared.mjs";
import { lineOfEffect, ownedElsewhere } from "./buffs.mjs";
import { castTurn } from "./sources.mjs";
import { casterToo, feetBetween, spaceOf, targetLimit, wallWords } from "./logic.mjs";
import {
  degreeOf,
  planTarget,
  missDamage,
  damageWords,
  healingOnly,
  meets,
  squareCentres,
  casterCounts,
  healsItsCaster,
  shotsOf,
  powerSave,
  lingeringOnly,
  AFTER_HEALING,
  aimedAnew,
  pulses,
  eachItsOwn,
  harmLimit,
  castPart,
  castStart,
} from "./spelldamagelogic.mjs";
import { CRITICAL } from "./dyinglogic.mjs";
import { otherSave } from "./spellsavelogic.mjs";
import { effectImmunity } from "./immunitylogic.mjs";
import { saveFacts, traitOptions } from "./dclogic.mjs";
import { CARD_LINE } from "./ui.mjs";
import { degreeNow } from "./critdice.mjs";

const TB = "pf2e-toolbelt",
  EB = "lythara-encounter-builder";
const WINDOW = 3 * 60 * 1000; /* with no cast card found: the cards of a cast are this close to its damage */
const LONG = 30 * 60 * 1000; /* review 4: a cast, its saves and its damage belong together this long at most (a slow table) */
const LASTS = 12 * 60 * 60 * 1000; /* 0.14.11: a spell that lasts (sustained, or with a duration) rolls its damage again rounds later: a
   minute in a fight can be an hour at the table, so its cast card is looked for through the whole session */
export const spellDamageOn = () => {
  try {
    return !!game.settings.get(ID, "spellDamage");
  } catch {
    return false;
  }
};
const toolbeltOn = () => !!game.modules.get(TB)?.active;
const runnerPlays = token => {
  if (!game.modules.get(EB)?.active) return false;
  try {
    return (token?.document ?? token)?.flags?.[EB]?.run === true;
  } catch {
    return false;
  }
};
const docOf = uuid => {
  try {
    return uuid ? fromUuidSync(uuid) : null;
  } catch {
    return null;
  }
};
const casterToken = message => {
  const s = message?.speaker ?? {};
  const scene = game.scenes.get(s.scene) ?? canvas?.scene;
  return (s.token && scene?.tokens?.get(s.token)) || message?.actor?.getActiveTokens?.(false, true)?.[0] || null;
};
const isDamageRoll = r => r?.constructor?.name === "DamageRoll";

const POWERS = new Set(["feat", "action"]);
const textOf = item =>
  String(item?.description ?? item?.system?.description?.value ?? "").replace(/@Localize\[([^\]]+)\]/g, (m, k) => game.i18n.localize(k));
/** 0.14.11: a character's own power that works like a spell with a basic save (a kineticist's impulse, a breath weapon): its save, or
    null when its text has none, more than one, or more than one damage roll. */
const powerSaveOf = message =>
  message?.actor?.type === "character" && POWERS.has(message.item?.type) ? powerSave(textOf(message.item)) : null;
/** The save this card's damage waits for: { statistic, basic }, or null. */
const itsSave = message => (message.item?.type === "spell" ? (message.item.system?.defense?.save ?? null) : powerSaveOf(message));
const isAttack = item => (item?.system?.traits?.value ?? []).includes("attack") || item?.system?.defense?.passive?.statistic === "ac";
const lastsLong = item => !!item?.system?.duration?.sustained || !!String(item?.system?.duration?.value ?? "").trim();

/** 0.14.27: a roll this module made because the spell was Sustained (spellend.mjs): the mark counts from a GM's page only. */
const isPulse = message => !!message?.flags?.[ID]?.pulse && !!message.author?.isGM;

/** A spell's damage-roll card this feature answers: a real spell's damage or healing roll from the party or the GM, or (0.14.11) that of
    a character's power with one basic save. */
export function spellDamageKind(message) {
  if (!spellDamageOn() || !message) return false;
  const pf2e = message.flags?.pf2e;
  if (pf2e?.context?.type !== "damage-roll") return false;
  if (pf2e.origin?.type !== "spell" && !(POWERS.has(pf2e.origin?.type) && powerSaveOf(message))) return false;
  if (!isDamageRoll(message.rolls?.[0])) return false;
  if (POWERS.has(pf2e.origin?.type) && message.rolls[0].kinds?.has?.("healing")) return false; /* what the power gives its own user back */
  if (message.flags?.[ID]?.degreeDamage) return false; /* the spell saves feature's own degree damage card, already applied */
  if (pf2e.context.isReroll) return false;
  /* cm-1: the Runner's; not what the Runner asked this module to roll (sustainPulse) */
  if (!isPulse(message) && (ownedElsewhere(message) || runnerPlays(casterToken(message)))) return false;
  return true;
}

/** The Encounter Builder's word on a monster's spell that a GM plays by hand (0.14.10): `flags.lythara-encounter-builder.hand` is
    { hold: true } while the party's reactions to it are asked, then { hold: false, mine: [token ids] }: those it applies itself. */
export function partyAsked(message) {
  const hand = game.modules.get(EB)?.active ? message?.flags?.[EB]?.hand : null;
  return { hold: hand?.hold === true, mine: new Set(Array.isArray(hand?.mine) ? hand.mine : []) };
}

/** The roller's targets, kept on a spell's damage card as it is made (the page that rolls it). */
export function stampDamageTargets(message, data, userId) {
  if (userId !== game.user.id) return;
  const pf2e = data?.flags?.pf2e;
  if (pf2e?.context?.type !== "damage-roll" || !(pf2e.origin?.type === "spell" || POWERS.has(pf2e.origin?.type))) return;
  const targets = [...(game.user.targets ?? [])].map(t => t.document?.uuid).filter(Boolean);
  if (targets.length) message.updateSource({ [`flags.${ID}.targets`]: targets });
}

/** 0.14.18: how much of this card's roll is a bonus to healing alone. Worked out on the GM's page, never kept by the roller's: a player's
    page may not write such a number (the guard takes it off; found live, the undead took a player's bonus after all). */
function healingBonus(message) {
  if (!message.rolls?.[0]?.kinds?.has?.("healing")) return 0;
  const rules = (message.actor?.rules ?? [])
    .filter(r => r.key === "FlatModifier" && !r.ignored)
    .map(r => ({ slug: r.slug, selectors: [r.selector ?? []].flat() }));
  return healingOnly(message.flags?.pf2e?.modifiers, rules);
}

/* ---------- this cast: its card and the cards that belong to it ---------- */

/** The cards of this cast: its cast card (the newest of that spell before the damage card), and the span of the chat that belongs to it,
    from the cast card to the next cast of the same spell (review 1: a second cast of Electric Arc never lends the first its saves). With
    no cast card found (deleted, or older than LONG), the span starts WINDOW before the damage card. */
function spanOf(message) {
  const origin = message.flags?.pf2e?.origin?.uuid;
  const all = game.messages.contents;
  const at = all.indexOf(message);
  const lasts = lastsLong(message.item);
  /* a power has no cast: its card is the one it was used from (no roll on it) */
  const partOf = m => {
    if (POWERS.has(m.flags.pf2e.origin.type) && !m.flags.pf2e.context) return "cast";
    const part = castPart(m),
      rec = m.flags?.[ID]?.spellDamage;
    if (part === "cast" && m.flags?.[ID]?.flat?.lost) return "lost";
    /* a roll of this same moment, one taken back, or one that did nothing is no sign of a new use */
    if (part === "damage" && (!rec || rec.undone || rec.world === game.time.worldTime)) return null;
    return part;
  };
  const real = part => part === "cast" || part === "lost";
  let cast = null,
    from = at;
  const its = []; /* this spell's own cards, newest first */
  for (let i = at - 1; i >= 0 && i > at - (lasts ? 3000 : 400); i--) {
    const m = all[i];
    if (message.timestamp - m.timestamp > (lasts ? LASTS : LONG)) break;
    if (m.flags?.pf2e?.origin?.uuid === origin) {
      its.push({ m, i, part: partOf(m) });
      if (real(its.at(-1).part)) break;
    }
    if (message.timestamp - m.timestamp <= WINDOW) from = i;
  }
  /* 0.14.24: a spell only shown in chat is no new cast (castStart says when it stands for one) */
  const start = its[castStart(its.map(x => x.part), { attack: isAttack(message.item), lasts })];
  if (start) ({ m: cast, i: from } = start);
  const really = real(start?.part);
  let to = all.length;
  for (let i = at + 1; i < all.length; i++)
    if (all[i].flags?.pf2e?.origin?.uuid === origin && (real(partOf(all[i])) || (!really && partOf(all[i]) === "shown"))) {
      to = i;
      break;
    }
  /* the cards an area may have been placed from: the cast's, and one that only showed the spell */
  const placed = new Set(its.filter(x => x.i >= from && (real(x.part) || x.part === "shown")).map(x => x.m.id));
  return { all, at, cast, from, to, origin, placed };
}

/* ---------- where the targets come from ---------- */

const madeAt = r => r?._stats?.createdTime ?? 0;
/** This cast's area: the PF2e effect-area region placed from its cast card (review 5: never another cast's). 0.14.11: the newest one,
    since a sustained spell may be aimed anew each round (Earth's Bile); a card whose area was read keeps that one, while it is there. */
function areaOf(message, span) {
  if (!span.cast) return null;
  const scene = game.scenes.get(message.speaker?.scene) ?? canvas?.scene;
  const its = [...(scene?.regions ?? [])].filter(
    r => span.placed.has(r.flags?.pf2e?.messageId) && r.flags?.pf2e?.origin?.uuid === span.origin
  );
  const kept = message.flags?.[ID]?.spellDamage?.area;
  return its.find(r => r.id === kept) ?? its.reduce((a, r) => (!a || madeAt(r) >= madeAt(a) ? r : a), null);
}

const middleOf = (t, size) => ({ x: t.x + ((t.width ?? 1) * size) / 2, y: t.y + ((t.height ?? 1) * size) / 2 });
/** The middle of the space an emanation was placed around, or null for an area that isn't one around a token. */
const centreOf = (area, size) => {
  const base = area?.shapes?.[0]?.base;
  return base?.type === "token" ? middleOf(base, size) : null;
};
/** 0.14.11: how far an emanation's creator has moved since it was placed: PF2e's region stays where it was put, the emanation goes with
    its creature. Read from where the caster stood at this cast's first damage (`stood` in its record, true of one undone since too, 0.14.26); null when it isn't about the caster. */
function walked(span, caster, size, area) {
  if (!caster) return null;
  const centre = centreOf(area, size);
  for (let i = span.from; i < span.at; i++) {
    const rec = span.all[i]?.flags?.[ID]?.spellDamage;
    if (!rec?.stood || span.all[i].flags?.pf2e?.origin?.uuid !== span.origin) continue;
    if (rec.stood.area !== area.id) continue; /* an area placed anew is where it should be */
    if (rec.stood.token !== caster.id || !centre || Math.hypot(centre.x - rec.stood.cx, centre.y - rec.stood.cy) > 1) return null; /* dragged along by hand */
    const now = middleOf(caster, size);
    return { x: now.x - rec.stood.x, y: now.y - rec.stood.y };
  }
  return null;
}

/** The creatures inside an area: any square of the creature's space inside it, creatures only, the caster by the area's kind (withCaster:
    an emanation that heals its own creator counts them too). moved: how far the area went since it was placed. */
function tokensIn(region, message, { withCaster = false, moved = null } = {}) {
  const scene = region.parent;
  const size = scene?.grid?.size ?? 100;
  const shape = region.flags?.pf2e?.areaShape ?? null;
  const caster = casterToken(message);
  const out = [];
  for (const t of scene?.tokens ?? []) {
    const a = t.actor;
    if (!a || !a.isOfType?.("creature")) continue;
    if (caster && t.id === caster.id && !casterCounts(shape) && !(shape === "emanation" && withCaster)) continue;
    const pts = squareCentres(t.x, t.y, t.width, t.height, size);
    if (pts.some(p => region.testPoint({ x: p.x - (moved?.x ?? 0), y: p.y - (moved?.y ?? 0), elevation: t.elevation ?? 0 }))) out.push(t);
  }
  return out;
}

/** 0.14.11: does this creature stand in an area placed from that spell (its uuid)? For a spell whose text asks who is in it (Grease). */
export const standsIn = (token, uuid) =>
  !!uuid &&
  (token?.parent?.regions ?? []).some(
    r =>
      r.flags?.pf2e?.origin?.uuid === uuid &&
      squareCentres(token.x, token.y, token.width, token.height, token.parent.grid?.size ?? 100).some(p =>
        r.testPoint({ ...p, elevation: token.elevation ?? 0 })
      )
  );

const natureOf = actor => ({ undeadHealing: !!actor?.attributes?.hp?.negativeHealing, mode: actor?.modeOfBeing ?? null });
/** Did an earlier damage card of this cast already read this area? */
const earlierIn = (span, area) =>
  span.all.slice(span.from, span.at).some(m => m.flags?.pf2e?.origin?.uuid === span.origin && m.flags?.[ID]?.spellDamage?.area === area);

/** A dead creature no player owns: an area's healing doesn't raise it. */
const corpse = actor => !!actor?.isDead && !actor.hasPlayerOwner;
/** 0.14.11: the creatures a spell's pulse reaches now, its caster at the middle: "each creature", so whoever is targeted narrows nothing. Settled
    once, like an area's. */
function around(message, spell, rollFacts) {
  const caster = casterToken(message),
    scene = caster?.parent,
    rec = message.flags?.[ID]?.spellDamage;
  if (!scene) return { tokens: [] };
  if (rec?.from === "pulse") return { tokens: Object.keys(rec.rows ?? {}).map(id => scene.tokens.get(id)).filter(t => t?.actor) };
  const size = scene.grid?.size ?? 100,
    here = spaceOf(caster, size),
    reach = Number(spell.area?.value ?? spell.system?.area?.value) || 0,
    own = healsItsCaster(textOf(spell)) && meets(rollFacts, natureOf(caster.actor)) === "heal";
  const near = [...scene.tokens].filter(t =>
    t.id === caster.id
      ? own
      : t.actor?.isOfType?.("creature") && !(rollFacts.healing && corpse(t.actor)) && feetBetween(here, spaceOf(t, size), scene.grid?.distance ?? 5) <= reach && Math.abs((t.elevation ?? 0) - (caster.elevation ?? 0)) <= reach
  );
  /* 0.14.12: who is in reach but wholly behind a wall, for the GM's line */
  const tokens = near.filter(t => t.id === caster.id || lineOfEffect(scene, caster, t));
  return { tokens, walled: oncePerTroop(near.filter(t => !tokens.includes(t) && !tokens.some(x => sameTroop(x, t)))).map(t => t.name) };
}

/** The damage card's targets, as token documents, and where they came from. An area spell whose area was placed takes the creatures in
    it (review 6: a target left over from an earlier turn is not the Fireball's), narrowed to the card's Toolbelt targets inside it when
    someone picked (Toolbelt's template helper). */
function targetsOf(message, span, spell, rollFacts) {
  const fromList = list => [...new Set(list)].map(docOf).filter(t => t?.actor);
  /* 0.14.27: rolled on the GM's page as the spell was Sustained: what the GM has targeted is no aim of the caster's */
  if (isPulse(message)) return { ...around(message, spell, rollFacts), from: "pulse" };
  const tb = fromList(message.flags?.[TB]?.targetHelper?.targets ?? []);
  const area = spell?.system?.area || POWERS.has(spell?.type) ? areaOf(message, span) : null;
  if (area) {
    const rec = message.flags?.[ID]?.spellDamage ?? {};
    /* 0.14.11: who an area caught is settled once, whatever moved since */
    if (rec.area && rec.from === "area") {
      const kept = Object.keys(rec.rows ?? {}).map(id => area.parent?.tokens?.get?.(id)).filter(t => t?.actor);
      if (kept.length) return { tokens: kept, from: "area", area };
    }
    const caster = casterToken(message),
      shape = area.flags?.pf2e?.areaShape ?? null,
      lasts = lastsLong(spell);
    const moved = lasts && shape === "emanation" ? walked(span, caster, area.parent?.grid?.size ?? 100, area) : null;
    /* 0.14.11: an emanation that heals each creature heals its creator too (Heal, Garden of Healing) */
    const withCaster =
      !!caster?.actor && healsItsCaster(textOf(spell)) && meets(rollFacts, natureOf(caster.actor)) === "heal";
    const inside = tokensIn(area, message, { withCaster, moved }).filter(t => !(rollFacts.healing && corpse(t.actor)));
    const ids = new Set(inside.map(t => t.id));
    /* a caster picked by name in their own emanation chose to be in it */
    const own = shape === "emanation" && caster ? tb.find(t => t.id === caster.id) : null;
    if (own && !ids.has(own.id)) {
      inside.push(own);
      ids.add(own.id);
    }
    const picked = tb.filter(t => ids.has(t.id));
    /* a later round of a spell aimed anew, with creatures picked and no new area placed: the picks are the aim, not the old area */
    if (lasts && tb.length && !picked.length && !rec.area && (!inside.length || aimedAnew(textOf(spell))) && shape !== "emanation" && earlierIn(span, area.id)) return { tokens: tb, from: "toolbelt" };
    if (!picked.length) return { tokens: inside, from: "area", area };
    /* found live (0.13.11): a creature hidden from the players is never one a player could pick, so it stays in the area's list;
       a GM's picks are the GM's (second review), except a hidden creature already answered on this card */
    const pickedIds = new Set(picked.map(t => t.id)),
      rows = message.flags?.[ID]?.spellDamage?.rows ?? {},
      byPlayer = !message.author?.isGM;
    const settled = !!message.flags?.[ID]?.spellDamage?.area; /* the area was read before */
    const hiddenIn = inside.filter(t => t.hidden && !pickedIds.has(t.id) && (rows[t.id] || (byPlayer && !settled)));
    return { tokens: [...picked, ...hiddenIn], from: "toolbelt", area };
  }
  const from = message.flags?.[ID]?.spellDamage?.from;
  /* review: a card settled by the release before this one keeps the creatures it had */
  if (spell?.type === "spell" && (!from || from === "pulse") && pulses(textOf(spell), spell.system?.traits?.value)) {
    const { tokens, walled } = around(message, spell, rollFacts);
    /* with everyone in reach behind a wall it reaches nobody, whoever is targeted (review) */
    if (tokens.length || walled?.length || from) return { tokens, from: "pulse", walled };
  }
  if (tb.length) return { tokens: tb, from: "toolbelt" };
  const kept = fromList(message.flags?.[ID]?.targets ?? []);
  if (kept.length) return { tokens: kept, from: "roller" };
  const one = message.flags?.pf2e?.context?.target?.token;
  if (one) return { tokens: fromList([one]), from: "roller" };
  const cast = span.cast;
  const castTargets = [...(cast?.flags?.[ID]?.targets ?? []), ...(cast?.flags?.[TB]?.targetHelper?.targets ?? [])];
  if (castTargets.length) return { tokens: fromList(castTargets), from: "cast" };
  return { tokens: [], from: null };
}

/* ---------- each target's result ---------- */

/** 0.14.4: is a save of this kind another one in the spell's text (Phantasmal Calamity's Reflex save after its Will save)? Then it says
    nothing about the spell's damage. */
const notItsSave = (stat, spell) =>
  spell?.type === "spell" && !!otherSave(stat, textOf(spell), spell.system?.defense?.save?.statistic ?? null);

const rowOn = (m, token, spell) => {
  for (const v of Object.values(m?.flags?.[TB]?.targetHelper?.saveVariants ?? {})) {
    if (notItsSave(v?.saves?.[token.id]?.statistic ?? v?.statistic, spell)) continue;
    const d = degreeOf(v?.saves?.[token.id]?.success);
    if (d != null) return { degree: d, card: m.id };
  }
  return null;
};

/** What this cast's other damage cards already did to this creature (0.14.3: a sustained spell rolls its damage again each round):
    { last: the index of the newest one before this card, or -1, count: how many damage cards of the cast before this one did something to
    anyone (0.14.11: a volley's shots), world: its world time, used: the save cards they answered, orphan: a later one's save card is gone (its reroll took its place) }. */
function othersOf(token, span) {
  const out = { last: -1, count: 0, orphan: false, world: null, used: new Set() };
  const now = span.all[span.at].flags?.[ID]?.spellDamage?.world ?? game.time.worldTime;
  for (let i = span.from; i < span.to; i++) {
    const m = span.all[i],
      rec = m.flags?.[ID]?.spellDamage;
    if (i === span.at || !rec || m.flags?.pf2e?.origin?.uuid !== span.origin) continue;
    /* 0.14.26: a damage the GM took back gives its save or attack free for another roll in the same round, never for a later round's: a
       spell Sustained after an Undo waits for its new save. Only a sustained one: another's duration is often just its effect's */
    if (rec.undone) {
      if (rec.world == null || rec.world === now || !m.item?.system?.duration?.sustained) continue;
      out.used.add(m.id); /* the save rows on that card, rolled or rerolled after the Undo too */
    }
    if (i < span.at && !rec.undone && Object.values(rec.rows ?? {}).some(r => ["applied", "hand", "skip"].includes(r.state))) out.count++;
    const row = rec.rows?.[token.id];
    if (row?.state !== "applied" && row?.state !== "skip" && !(row?.state === "none" && row.degree != null)) continue;
    if (row.saveCard) out.used.add(row.saveCard);
    if (i < span.at) Object.assign(out, { last: i }, rec.undone ? {} : { world: rec.world ?? null });
    else if (!rec.undone && row.saveCard && !game.messages.has(row.saveCard)) out.orphan = true;
  }
  return out;
}

/** 0.14.21: did a later damage card of this cast, aimed right as it was rolled, do something to anyone? One that was refused too and counted
    only once a mark was taken off (`late`) is no second roll of this one. */
const struckLater = span =>
  span.all.slice(span.at + 1, span.to).some(m => {
    const rec = m.flags?.[ID]?.spellDamage;
    return rec && !rec.undone && m.flags?.pf2e?.origin?.uuid === span.origin && Object.values(rec.rows ?? {}).some(r => ["applied", "hand", "skip"].includes(r.state) && !r.late);
  });

/** The target's save against this cast: Toolbelt's row on this damage card, else the newest in this cast's span (a Toolbelt row on the
    cast card or another card of it, or PF2e's own save card for that creature) that no other damage card of the cast answered and that
    came after the last one (0.14.3). For a creature already answered here (old), only that same save, or the hero point reroll that
    replaced it. { degree, card, reroll } or null. */
function saveOf(message, token, span, others, old = null) {
  const spell = message.item;
  const here = rowOn(message, token, spell);
  if (here) return here;
  const answered = old?.saveCard && ["applied", "none"].includes(old.state);
  if (answered && game.messages.has(old.saveCard)) return rowOn(game.messages.get(old.saveCard), token, spell);
  for (let i = span.to - 1; i >= span.from; i--) {
    const m = span.all[i];
    if (m === message || m.flags?.pf2e?.origin?.uuid !== span.origin) continue;
    if (others.used.has(m.id) || i < others.last) continue;
    if (answered && (!m.flags?.pf2e?.context?.isReroll || others.orphan))
      continue; /* the newest damage whose save was taken away is the one rerolled */
    const r = rowOn(m, token, spell);
    if (r) return r;
    const ctx = m.flags?.pf2e?.context;
    if (ctx?.type !== "saving-throw" || notItsSave(saveFacts(ctx)?.stat, spell)) continue;
    const same = m.speaker?.token === token.id || (!!m.actor && m.actor.uuid === token.actor?.uuid);
    const d = degreeOf(ctx.outcome);
    if (same && d != null) return { degree: d, card: m.id, reroll: !!ctx.isReroll };
  }
  return null;
}

/** The caster's attack roll at this target in this cast, the newest before the damage (and after the last damage it took from this cast):
    its degree, -1 when a targeting flat check this module rolled for it failed (-2: a secret one, 0.14.24), or null. */
function attackOf(message, token, span, others) {
  const ctx = message.flags?.pf2e?.context;
  for (let i = span.at - 1; i >= Math.max(span.from, others.last); i--) {
    const m = span.all[i];
    const c = m.flags?.pf2e?.context;
    if (!/attack-roll$/.test(c?.type ?? "")) continue;
    if (m.flags?.pf2e?.origin?.uuid !== span.origin || c.target?.token !== token.uuid) continue;
    const flat = m.flags?.[ID]?.flat;
    if (flat?.lost) return -1;
    if ((flat?.blocked ?? []).includes(token.uuid)) return (flat.secret ?? []).includes(token.uuid) ? -2 : -1;
    return degreeNow(m); /* 0.14.23: a reaction asked by the Encounter Runner may have changed it */
  }
  /* the damage rolled from the attack card itself names its target and outcome */
  if (ctx?.target?.token === token.uuid && others.last < 0) return degreeOf(ctx.outcome);
  return null;
}

/** A hidden creature caught by an area gets no Toolbelt row (review 7: the row would show it to the players), so its basic save is
    rolled here, for the GMs only, as PF2e's own save card (which the spell saves feature reads as well). */
async function rollHiddenSave(token, spell, message) {
  const save = itsSave(message);
  const stat = token.actor?.saves?.[save?.statistic];
  const dc =
    Number(Object.values(message.flags?.[TB]?.targetHelper?.saveVariants ?? {})[0]?.dc) ||
    Number(spell.spellcasting?.statistic?.dc?.value) ||
    Number((save?.against ? message.actor?.getStatistic?.(save.against) : null)?.dc?.value ?? message.actor?.classDC?.dc?.value) ||
    null;
  if (!stat || !dc) return false;
  await stat.roll({
    dc: { value: dc },
    item: spell,
    origin: message.actor ?? undefined,
    extraRollOptions: traitOptions(spell.system?.traits?.value),
    skipDialog: true,
    messageMode: "gm",
  }); /* PF2e checks take messageMode, not rollMode (traps; found live in 0.13.11) */
  return true;
}

/* ---------- applying ---------- */

/** PF2e's own application of a damage card's roll to one creature (as its applyDamageFromMessage does for a selected token), with a
    multiplier: 2 double, 1 full, 0.5 half, -1 healing. less: taken off the roll before that (a bonus to healing alone, 0.14.18).
    Returns the damage-taken card. */
async function applyTo(message, token, multiplier, outcome = null, critical = false, less = 0) {
  const roll = less && multiplier > 0 ? message.rolls[0].alter(1, -less) : message.rolls[0];
  const ctx = message.flags?.pf2e?.context ?? {};
  const damage = multiplier < 0 ? multiplier * roll.total : roll.alter(multiplier, 0);
  const options = [...(ctx.options ?? [])];
  const originOpts = options.filter(o => o.startsWith("self:")).map(o => o.replace(/^self\b/, "origin"));
  const actor = token.actor;
  if (actor.alliance && message.actor) options.push(`origin:${actor.alliance === message.actor.alliance ? "ally" : "enemy"}`);
  if (!options.some(o => o.startsWith("target"))) options.push(...actor.getSelfRollOptions("target"));
  const clone = actor.getContextualClone?.(originOpts, []) ?? actor;
  const rollOptions = new Set([
    ...options.filter(o => !/^(?:self|target)(?::|$)/.test(o)),
    ...originOpts,
    ...(clone.getSelfRollOptions?.() ?? []),
    ...(critical ? [CRITICAL] : []) /* 0.14.15: knocked out by it, dying 2 */,
  ]);
  const before = new Set(game.messages.keys());
  await clone.applyDamage({
    damage,
    token,
    item: message.item ?? null,
    skipIWR: multiplier <= 0,
    rollOptions,
    shieldBlockRequest: false,
    outcome /* review 9: this target's own attack result, not the card's */,
  });
  return damageCardAfter(before, actor);
}

const OUTCOME = ["criticalFailure", "failure", "success", "criticalSuccess"];

/** A card that only knows which area it is for: this moment's, with everyone in it still waiting. */
const onlyAimed = m => {
  const rec = m.flags?.[ID]?.spellDamage;
  return (
    !!rec?.area && rec.from === "area" && !rec.undone && rec.world === game.time.worldTime && Object.values(rec.rows ?? {}).every(r => r.state === "wait" && !r.rolled)
  );
};

/** One damage card: apply to every target whose result is known, wait for the rest. Run in the queue, on the active GM's page. */
export async function handleSpellDamage(message, { aimed = false } = {}) {
  if (!isActiveGM() || !spellDamageKind(message)) return null;
  message = game.messages.get(message.id) ?? message;
  /* 0.14.11: a lasting spell's damage rolled before its new area was placed read the last round's: with nobody's result in, it is read anew */
  if (aimed && onlyAimed(message))
    await message.update({
      [`flags.${ID}.spellDamage`]: new foundry.data.operators.ForcedDeletion(),
      ...(message.flags?.[TB]?.targetHelper?.targets ? { [`flags.${TB}.targetHelper.targets`]: [] } : {}),
    });
  const rec = message.flags?.[ID]?.spellDamage ?? {};
  if (rec.undone || rec.undoing) return rec;
  const spell = message.item;
  if (spell?.type !== "spell" && !POWERS.has(spell?.type)) return null;
  const roll = message.rolls[0];
  const rollFacts = {
    healing: !!roll.kinds?.has?.("healing"),
    types: [...new Set((roll.instances ?? []).map(i => i.type).filter(Boolean))],
  };
  const span = spanOf(message);
  const { tokens: found, from, area, walled } = targetsOf(message, span, spell, rollFacts);
  /* 0.14.3: who an area caught is settled once: a creature that walks in later isn't hit by an old roll read again */
  const asked = partyAsked(message);
  const tokens = from === "area" && rec.area ? found.filter(t => rec.rows[t.id]) : found;
  if (!tokens.length) {
    if (walled?.length && !rec.from) await message.update({ [`flags.${ID}.spellDamage`]: { rows: {}, from, walled, at: Date.now(), world: game.time.worldTime } });
    return null;
  }
  /* 0.14.10: the party's reactions come before the damage: until they are answered only the save rows of an area are given out */
  if (asked.hold) {
    if (from === "area" && !rec.area && toolbeltOn() && message.flags?.[TB]?.targetHelper) {
      /* each is kept as waiting: once some are Toolbelt's targets, an area forgets the hidden ones it has no row for */
      const waiting = t => ({
        name: t.name,
        token: t.id,
        actor: t.actor.uuid,
        hidden: !!t.hidden || nameHidden(t),
        state: "wait",
        why: "waiting on its save",
      });
      await message.update({
        [`flags.${TB}.targetHelper.targets`]: tokens.filter(t => !t.hidden).map(t => t.uuid),
        [`flags.${ID}.spellDamage`]: {
          rows: Object.fromEntries(tokens.map(t => [t.id, waiting(t)])),
          area: area.id,
        },
      });
    }
    return null;
  }
  const save = itsSave(message);
  /* 0.14.11: only the lasting part of a spell that has more damage than that, rolled from its text (Earth's Bile's persistent fire): it goes
     on with the save's or the attack's result, never by this roll, which leaves the save to the spell's own damage */
  const lingering = lingeringOnly(roll.instances, POWERS.has(spell.type) ? [{}] : Object.values(spell.system?.damage ?? {})); /* a power read here has other damage: powerSave */
  const attack = isAttack(spell);
  const lasting = lastsLong(spell);
  /* 0.14.11: several shots of one cast may strike the same creature, each with its own roll (Force Barrage) */
  const shots = !save && !attack ? shotsOf(textOf(spell), Number(message.flags?.pf2e?.origin?.castRank ?? spell.rank) || 1) : 1;
  const ctx = message.flags?.pf2e?.context ?? {};
  const rolledCrit = ctx.outcome === "criticalSuccess" || roll.options?.degreeOfSuccess === 3;
  /* the flat checks (flat.mjs): a spell lost to its caster's flat check does nothing; a target its targeting check failed against is
     untouched by it */
  const castFlat = span.cast?.flags?.[ID]?.flat ?? null;
  if (castFlat?.lost) return null;
  const blocked = new Set(castFlat?.blocked ?? []);
  const applied = message.flags?.[TB]?.targetHelper?.applied ?? {};
  const tbCard = toolbeltOn() && !!message.flags?.[TB]?.targetHelper;
  const rows = { ...(rec.rows ?? {}) };
  const tail = {}; /* Toolbelt changes written with the record at the end */
  const write = async (id, row, more = {}) => {
    rows[id] = row;
    await message.update({ ...more, [`flags.${ID}.spellDamage.rows.${id}`]: row }); /* review 11: each target kept as it is done */
  };
  /* 0.14.4: a troop is up to four tokens that share their hit points: the first whose result is known takes it for all of them */
  const twinDone = t =>
    Object.values(rows).some(
      r =>
        r.token !== t.id &&
        !r.twin &&
        ANSWERED.has(r.state) &&
        (r.actor === t.actor.uuid /* 0.14.14: two tokens of one linked actor */ || (troopOf(t) != null && sameTroop(t, t.parent?.tokens?.get?.(r.token))))
    );
  const settleTwin = t =>
    rows[t.id]?.twin
      ? null
      : write(
          t.id,
          {
            name: t.name,
            token: t.id,
            actor: t.actor.uuid,
            hidden: !!t.hidden || nameHidden(t),
            state: "none",
            why: troopOf(t) != null ? "part of the same troop" : "the same creature as another token",
            twin: true,
          },
          tbCard ? { [`flags.${TB}.targetHelper.applied.${t.id}.0`]: true } : {}
        );
  const untouched = actor =>
    effectImmunity(
      (actor.attributes?.immunities ?? []).map(x => x.type),
      spell.system?.traits?.value,
      Object.keys(CONFIG.PF2E?.damageTypes ?? {})
    );
  /* 0.14.14: more creatures targeted than this healing takes (one left over from the last action): nobody can tell which was meant */
  const line = spell.system?.target?.value,
    limit =
      spell.type !== "spell" || !rollFacts.healing || spell.system?.area || !["toolbelt", "roller", "cast"].includes(from)
        ? null
        : targetLimit(line, textOf(spell), Number(message.flags?.pf2e?.origin?.castRank ?? spell.rank) || 1);
  const healed = t => meets(rollFacts, natureOf(t.actor)) === "heal" && !(casterToo(line) && t.actor === message.actor),
    mine = t => t.actor === message.actor || !message.actor || !!t.actor.isAllyOf?.(message.actor),
    count = list => new Set(list.map(t => t.actor.uuid)).size;
  /* an enemy or a dead creature left targeted beside the ones it is for isn't counted, nor healed by itself; one healed already and then
     taken off the card's targets still counts */
  const friends = tokens.filter(t => healed(t) && mine(t) && !corpse(t.actor) && !untouched(t.actor)),
    /* one that got nothing (a construct) used nothing up, though Toolbelt's row is marked done for it too */
    spent = Object.values(rows).filter(r => !r.twin && (["applied", "hand"].includes(r.state) || (r.state !== "none" && applied[r.token]?.[0]))),
    gone = spent.filter(r => !tokens.some(t => t.id === r.token)).length,
    /* a lone enemy it was cast on, healed before an ally was added to the card */
    others = spent.filter(r => tokens.some(t => t.id === r.token && healed(t)) && !friends.some(t => t.id === r.token)).length,
    fits = limit == null || count(friends) + gone + others <= limit,
    crowd = limit != null && count(tokens.filter(healed)) + gone > limit,
    tooMany = t => crowd && healed(t) && (!fits || !friends.includes(t));
  /* 0.14.18: the same for damage: a volley's roll is one shard, for one creature (Force Barrage with both foes targeted took each shard off
     both), and a spell for "1 or 2 creatures" doesn't take a third. An ally or a dead creature left targeted isn't counted; a spell attack
     reads its own roll at each target, so nobody it wasn't rolled at is hurt. */
  const volley = !save && !attack && spell.type === "spell" && eachItsOwn(textOf(spell)),
    most =
      spell.type !== "spell" || rollFacts.healing || attack || lingering || spell.system?.area || !["toolbelt", "roller", "cast"].includes(from)
        ? null
        : volley
          ? 1
          : harmLimit(targetLimit(line, textOf(spell), Number(message.flags?.pf2e?.origin?.castRank ?? spell.rank) || 1), line, textOf(spell)),
    heads = list => count(oncePerTroop(list)),
    /* a creature immune to it was aimed at as well */
    harmed = tokens.filter(t => meets(rollFacts, natureOf(t.actor)) === "harm"),
    /* a roll said to hurt nobody stays so while those creatures are targeted, also when one of them dies later */
    refused = Object.values(rows).filter(r => r.aim),
    /* 0.14.21: and for good once the damage was rolled again, as its line asks: a mark taken off the old card made it one shard too many */
    void_ = refused.length > 0 && (struckLater(span) || refused.every(r => tokens.some(t => t.id === r.token))),
    foes = harmed.filter(t => t.actor !== message.actor && !(message.actor && t.actor.isAllyOf?.(message.actor)) && !corpse(t.actor)),
    over = most != null && (void_ || heads(harmed) + gone > most),
    clear = !void_ && heads(foes) > 0 && heads(foes) + gone <= most,
    unclear = t => over && harmed.includes(t) && !(clear && foes.includes(t));
  /* one taken off the card's targets since is asked about no more */
  for (const [id, r] of Object.entries(rows)) if (r.aim && !tokens.some(t => t.id === id)) delete rows[id];
  for (const t of tokens) {
    if (twinDone(t)) {
      await settleTwin(t);
      continue;
    }
    const actor = t.actor;
    const old = rows[t.id];
    const hidden = !!t.hidden || nameHidden(t);
    const base = { name: t.name, token: t.id, actor: actor.uuid, hidden, ...(refused.length ? { late: true } : {}) };
    const nature = meets(rollFacts, natureOf(actor));
    const needsSave = nature === "harm" && !!save?.basic;
    const others = othersOf(t, span);
    let saveRes = needsSave ? saveOf(message, t, span, others, old) : null;
    /* 0.14.10: a reaction was used for this one, so the Encounter Builder applies it; the save it answered is kept, so a later round's
       damage doesn't read it again */
    if (asked.mine.has(t.id)) {
      if (old?.state !== "skip")
        await write(t.id, { ...base, state: "skip", why: "", degree: saveRes?.degree ?? null, saveCard: saveRes?.card ?? null });
      continue;
    }
    /* a hero point's reroll of the save after this module applied: the first application is taken back, then the new result applied
       (review 15: the same Toolbelt row rewritten, or PF2e's reroll card) */
    let redo = false;
    if (
      old &&
      (old.state === "applied" || old.state === "none") &&
      old.degree != null &&
      saveRes &&
      saveRes.degree !== old.degree &&
      (saveRes.card === old.saveCard || saveRes.reroll)
    ) {
      await undoRow(message, old);
      if (applied?.[t.id]) tail[`flags.${TB}.targetHelper.applied.${t.id}`] = new foundry.data.operators.ForcedDeletion();
      delete rows[t.id];
      redo = true;
    }
    /* the reroll came out the same: its card is the one a later reroll replaces (0.14.3) */
    if (old && !redo && saveRes?.reroll && saveRes.degree === old.degree && saveRes.card !== old.saveCard)
      await write(t.id, { ...old, saveCard: saveRes.card });
    const now = rows[t.id];
    if (lingering) {
      if (!now) await write(t.id, { ...base, state: "gm", why: "only its persistent damage was rolled: left to you" });
      continue;
    }
    /* a second roll by mistake stays the GM's once its round is over: the next round's save belongs to the next round's damage (0.14.3) */
    if (now?.again && rec.world != null && rec.world !== game.time.worldTime) continue;
    if (now && (now.state === "applied" || now.state === "none" || now.state === "hand")) continue;
    if (blocked.has(t.uuid)) {
      const secret = (castFlat.secret ?? []).includes(t.uuid); /* 0.14.24: the GM's line only */
      await write(t.id, { ...base, hidden: hidden || secret, state: "none", why: "its flat check failed, no effect" });
      continue;
    }
    /* 0.14.11: a creature immune to one of the spell's traits is untouched by it, healing too (a mindless undead and Garden of Healing); an
       immunity to a kind of damage is PF2e's own to count */
    const immune = untouched(actor);
    if (immune) {
      await write(t.id, { ...base, state: "none", why: `immune to ${immune.replace(/-/g, " ")}, no effect` });
      continue;
    }
    const barred = AFTER_HEALING[spell.slug ?? spell.system?.slug];
    if (barred && nature === "heal" && (actor.itemTypes?.effect ?? []).some(e => (e._stats?.compendiumSource ?? e.flags?.core?.sourceId) === barred && !expired(e))) {
      await write(t.id, { ...base, state: "none", why: "healed by an earlier casting less than 10 minutes ago, no healing" });
      continue;
    }
    if (tooMany(t) && !applied?.[t.id]?.[0]) {
      const why = fits ? `${corpse(actor) ? "dead" : "not an ally"}, and more are targeted than it heals: left to you` : `it heals ${limit === 1 ? "one creature" : `${limit} creatures`} and more are targeted: left to you`;
      if (now?.why !== why) await write(t.id, { ...base, state: "gm", why });
      continue;
    }
    if (unclear(t) && !applied?.[t.id]?.[0]) {
      const took = spent.length ? "and this roll has struck another already" : "so this roll hurt nobody";
      const why = clear
        ? `${corpse(actor) ? "dead" : "not an enemy"}, and more are targeted than it strikes: left to you`
        : volley
          ? `each shot has a target of its own, ${took}: target only the creature it is for and roll the damage again`
          : `it takes ${most === 1 ? "one creature" : `${most} creatures`} and more are targeted, ${took}: target only those it is for and roll the damage again`;
      if (now?.why !== why) await write(t.id, { ...base, state: "gm", why, ...(clear ? {} : { aim: true }) });
      continue;
    }
    const attackDegree = attack && nature === "harm" ? attackOf(message, t, span, others) : null;
    if (attackDegree < 0) {
      await write(t.id, { ...base, hidden: hidden || attackDegree === -2, state: "none", why: "its flat check failed, no effect" });
      continue;
    }
    /* review 2: Toolbelt's own button pressed for it (also while it waited here) */
    if (applied?.[t.id]?.[0] && !redo) {
      await write(t.id, { ...base, state: "hand", why: "applied by hand" });
      continue;
    }
    /* review 8: a second roll by mistake; 0.14.3: or the next round of a spell that lasts, or its next attack. It counts with a save or an
       attack made since the last one; with neither, a spell that lasts counts again once time has passed */
    if (others.last >= 0 && others.count >= shots && !(needsSave ? saveRes : attack && nature === "harm" ? attackDegree != null : false)) {
      /* 0.14.27: one made for a Sustain is this round's own, whatever the clock says (rolled just before the fight) */
      const later = isPulse(message) || (lasting && (others.world !== game.time.worldTime || !game.combats?.some?.(c => c.started)));
      if (!later || (attack && nature === "harm") || (!needsSave && !isPulse(message) && others.world === game.time.worldTime)) {
        if (now?.state !== "gm")
          await write(t.id, { ...base, state: "gm", why: "already had this cast's damage from an earlier roll: left to you", again: true });
        continue;
      }
    }
    /* review 7: a hidden creature in an area has no Toolbelt row: its save is rolled here, for the GMs only, once */
    if (needsSave && !saveRes && hidden && (area || from === "pulse") && !now?.rolled) {
      const rolled = await rollHiddenSave(t, spell, message).catch(e => (console.warn(`${ID} | hidden save`, e), false));
      if (rolled) {
        saveRes = saveOf(message, t, spanOf(message), others, old);
        if (!saveRes) {
          await write(t.id, { ...base, state: "wait", why: "waiting on its save", rolled: true });
          continue;
        }
      }
    }
    const plan = planTarget({
      meets: nature,
      basic: !!save?.basic,
      save: saveRes?.degree ?? null,
      otherSave: !!save && !save.basic,
      attack,
      attackDegree,
      healingHarms: rollFacts.healing && nature === "harm",
      rolledCrit,
      missDamage: attack && missDamage(spell.description ?? spell.system?.description?.value, attackDegree),
    });
    const less = rollFacts.healing && nature === "harm" ? Number(message.flags?.[ID]?.healingOnly ?? healingBonus(message)) || 0 : 0;
    if (less && plan.state === "gm") plan.why += ` (${less} of it is a bonus to healing: take that off)`;
    const row = { ...base, why: plan.why, degree: saveRes?.degree ?? null, saveCard: saveRes?.card ?? null, rolled: now?.rolled ?? false };
    if (plan.state === "apply") {
      try {
        const outcome = attack && attackDegree != null ? OUTCOME[attackDegree] : null;
        const taken = await applyTo(message, t, plan.multiplier, outcome, needsSave ? saveRes?.degree === 0 : outcome === "criticalSuccess", less);
        Object.assign(row, {
          ...(less ? { less } : {}),
          state: "applied",
          multiplier: plan.multiplier,
          healed: plan.multiplier < 0,
          taken: taken?.id ?? null,
          kept: damageKept(taken),
        });
        const more = {};
        if (tbCard) {
          delete tail[`flags.${TB}.targetHelper.applied.${t.id}`]; /* a reroll's new result: the row is applied again */
          more[`flags.${TB}.targetHelper.applied.${t.id}.0`] = true;
        }
        await write(t.id, row, more);
      } catch (e) {
        console.error(`${ID} | spell damage`, e);
        await write(t.id, { ...row, state: "gm", why: "an error, see the console: left to you" });
      }
      continue;
    }
    row.state = plan.state;
    if (old && old.state === row.state && old.why === row.why) continue;
    /* no damage by its result: Toolbelt's row is marked done too, so its buttons stand down */
    await write(t.id, row, plan.state === "none" && tbCard ? { [`flags.${TB}.targetHelper.applied.${t.id}.0`]: true } : {});
  }
  for (const t of tokens) if (twinDone(t)) await settleTwin(t); /* those that were still waiting */
  /* an area's creatures become Toolbelt's targets, so each gets its save row (no picking by hand); hidden ones stay off (review 7) */
  if (["area", "pulse"].includes(from) && tbCard) {
    const want = tokens.filter(t => !t.hidden).map(t => t.uuid);
    const have = message.flags[TB].targetHelper.targets ?? [];
    if (want.join() !== have.join()) tail[`flags.${TB}.targetHelper.targets`] = want;
  }
  const next = {
    ...(message.flags?.[ID]?.spellDamage ?? {}),
    rows,
    from,
    area: area?.id ?? rec.area ?? null,
    ...stoodAt(message, area, rec),
    ...(walled?.length ? { walled } : {}),
    at: rec.at ?? Date.now(),
    world: rec.world ?? game.time.worldTime,
    ...(lasting ? { turn: rec.turn !== undefined ? rec.turn : message.actor ? castTurn(message.actor) : null } : {}),
  };
  if (JSON.stringify(next) === JSON.stringify(rec) && !Object.keys(tail).length) return rec;
  await message.update({ ...tail, [`flags.${ID}.spellDamage`]: new foundry.data.operators.ForcedReplacement(next) });
  return next;
}

/** 0.14.11: where the caster stood when a lasting emanation was first read, so a later round finds it around them again. Only when it was
    placed about the caster: the area's middle in their space. */
function stoodAt(message, area, rec) {
  if (rec.stood) return { stood: rec.stood };
  const caster = casterToken(message);
  if (!area || !caster || area.flags?.pf2e?.areaShape !== "emanation" || !lastsLong(message.item)) return {};
  const size = area.parent?.grid?.size ?? 100,
    here = middleOf(caster, size),
    centre = centreOf(area, size);
  if (!centre || Math.abs(centre.x - here.x) > ((caster.width ?? 1) * size) / 2 || Math.abs(centre.y - here.y) > ((caster.height ?? 1) * size) / 2) return {};
  return { stood: { token: caster.id, ...here, area: area.id, cx: centre.x, cy: centre.y } };
}

/** Take back one applied row (PF2e's own revert of its damage-taken card, once). */
async function undoRow(message, row) {
  if (row?.state !== "applied" || !row.taken) return true;
  return takeDamageBack(await fromUuid(row.actor).catch(() => null), row.taken, row.kept);
}

export async function undoSpellDamage(message) {
  return undoOnce(message, "spellDamage", async rec => {
    const rows = Object.values(rec.rows ?? {});
    if (!rows.some(r => r.state === "applied" || r.state === "none")) return false;
    const more = {},
      lost = [];
    for (const r of rows) {
      if (r.state !== "applied" && r.state !== "none") continue;
      if (!(await undoRow(message, r))) lost.push(r.name);
      if (message.flags?.[TB]?.targetHelper?.applied?.[r.token])
        more[`flags.${TB}.targetHelper.applied.${r.token}`] = new foundry.data.operators.ForcedDeletion();
    }
    if (lost.length) tellAsker(`PF2e's damage card is gone, so set these hit points back by hand: ${lost.join(", ")}.`);
    return more;
  });
}
undoFor("spellDamage", message => undoSpellDamage(message));

/** 0.14.27: did its caster roll this spell (its uuid) by hand in this turn (castTurn's) already, so that Sustaining it must not roll it again? A
    roll made out of the caster's turn is a late one of the turn before. */
export const rolledIn = (uuid, turn) =>
  game.messages.contents.slice(-300).some(m => {
    const rec = m.flags?.[ID]?.spellDamage;
    return !!rec?.turn?.own && !rec.undone && rec.turn.combat === turn.combat && rec.turn.round === turn.round && m.flags?.pf2e?.origin?.uuid === uuid;
  });

/* ---------- what wakes a damage card again ---------- */

/** Damage cards of this spell a save or an area can still change: waiting ones, and (0.14.3) those already applied by a save, which a hero
    point's reroll of it changes. The newest few within the window. */
function waitingFor(origin, { area = false } = {}) {
  const now = Date.now();
  return game.messages.contents
    .slice(-150)
    .filter(m => now - m.timestamp < LONG && m.flags?.pf2e?.origin?.uuid === origin && spellDamageKind(m))
    .filter(m => {
      const rec = m.flags?.[ID]?.spellDamage;
      if (rec?.undone) return false;
      if (area) return !rec || !rec.area || (lastsLong(m.item) && onlyAimed(m));
      return Object.values(rec?.rows ?? {}).some(r => r.state === "wait" || r.again || r.degree != null);
    });
}

export function spellDamageHooks() {
  Hooks.on("createChatMessage", message => {
    if (!isActiveGM() || !spellDamageOn()) return;
    if (spellDamageKind(message)) {
      const less = healingBonus(message); /* read now: the stance may be over by the time a save comes in */
      later(async () => {
        if (less) await message.update({ [`flags.${ID}.healingOnly`]: less });
        return handleSpellDamage(message);
      }, "spell damage");
      return;
    }
    /* PF2e's own save card (no Toolbelt row): wake that spell's waiting damage */
    const pf2e = message.flags?.pf2e;
    if (pf2e?.context?.type === "saving-throw" && pf2e.origin?.uuid)
      for (const m of waitingFor(pf2e.origin.uuid)) later(() => handleSpellDamage(m), "spell damage (a save)");
  });
  Hooks.on("updateChatMessage", (message, change) => {
    if (!isActiveGM() || !spellDamageOn()) return;
    /* 0.14.10: the party's reactions are answered */
    if (foundry.utils.getProperty(change, `flags.${EB}.hand`)?.hold === false && spellDamageKind(message)) {
      later(() => handleSpellDamage(message), "spell damage (the party's reactions are in)");
      return;
    }
    const tb = foundry.utils.getProperty(change, `flags.${TB}.targetHelper`);
    if (!tb || !(tb.saveVariants || tb.targets)) return;
    if (spellDamageKind(message)) later(() => handleSpellDamage(message), "spell damage (a save row)");
    else if (message.flags?.pf2e?.origin?.uuid && tb.saveVariants)
      for (const m of waitingFor(message.flags.pf2e.origin.uuid)) later(() => handleSpellDamage(m), "spell damage (a cast card's row)");
  });
  Hooks.on("createRegion", region => {
    if (!isActiveGM() || !spellDamageOn()) return;
    const o = region.flags?.pf2e?.origin;
    if (!(o?.type === "spell" || POWERS.has(o?.type)) || !o.uuid) return;
    /* the damage was rolled before the area was placed */
    for (const m of waitingFor(o.uuid, { area: true })) later(() => handleSpellDamage(m, { aimed: true }), "spell damage (its area)");
  });
}

/* ---------- the card's line ---------- */

/** Toolbelt's own damage buttons on the rows this module answered stand down (live test, 0.13.11: Toolbelt's applied mark only
    colours the row, and a second click applied the damage again). Run after Toolbelt draws its rows, which may be after this hook. */
const ANSWERED = new Set(["applied", "none", "hand"]);
function standDown(message, html) {
  const rows = message?.flags?.[ID]?.spellDamage?.rows ?? {};
  if (message.flags[ID].spellDamage.undone) return;
  for (const sec of html.querySelectorAll?.("section[data-target-uuid]") ?? []) {
    const id = String(sec.dataset.targetUuid ?? "")
      .split(".")
      .pop();
    if (!ANSWERED.has(rows[id]?.state)) continue;
    for (const b of sec.querySelectorAll("[data-action^='target-'][data-action$='Damage'], [data-action='target-shieldBlock']"))
      b.style.display = "none";
    /* 0.14.5: a row this module answered needs no words; one the GM applied by hand says so to her */
    if (game.user.isGM && rows[id].state === "hand" && !sec.querySelector(".acm-sd-done")) {
      const tag = document.createElement("span");
      tag.className = "acm-sd-done hint";
      tag.textContent = "applied by hand";
      sec.append(tag);
    }
  }
}

export function renderSpellDamage(message, html) {
  const rec = message?.flags?.[ID]?.spellDamage;
  if (!rec || !html?.querySelector) return;
  standDown(message, html);
  // Toolbelt fills its rows in after its own async work (on a page load they come later than this hook),
  // so watch the card for a few seconds and stand down again whenever rows are added.
  if (typeof MutationObserver === "function") {
    const watch = new MutationObserver(() => standDown(message, html));
    watch.observe(html, { childList: true, subtree: true });
    setTimeout(() => watch.disconnect(), 10000);
  }
  html.querySelector(".acm-spelldamage")?.remove();
  const gm = !!game.user.isGM;
  if (!gm && message.isContentVisible === false) return;
  const inRow = new Set((message.flags[TB]?.targetHelper?.targets ?? []).map(u => String(u).split(".").pop()));
  const rows = Object.entries(rec.rows ?? {})
    .filter(([, r]) => !r.twin) /* a troop is named once */
    .map(([id, r]) => ({ ...r, inRow: inRow.has(id) }));
  const words = damageWords(rows, { gm, undone: !!rec.undone });
  if (gm && !rec.undone && rec.walled?.length) words.push(wallWords(rec.walled));
  /* second review: a card where every row came to nothing keeps an Undo too, so the GM can get Toolbelt's buttons back */
  const undo = gm && !rec.undone && rows.some(r => r.state === "applied" || r.state === "none");
  if (!words.length && !undo) return;
  const box = document.createElement("div");
  box.className = "acm-spelldamage";
  box.style.cssText = CARD_LINE;
  for (const text of words) {
    const p = document.createElement("p");
    p.style.margin = "0";
    p.textContent = text;
    box.append(p);
  }
  /* 0.14.5: named, for it stands under the line of someone else ("Goblin Warrior: no damage.") */
  const hurt = rows.filter(r => r.state === "applied"),
    label = hurt.length > 1 ? "Undo for everyone" : hurt[0]?.name ? `Undo for ${hurt[0].name}` : "Undo";
  if (undo)
    box.append(
      button(label, () => askUndo(message, "spellDamage"), {
        title: "Take back what this spell's roll did to everyone",
        style: "margin:2px 0 4px;",
        what: "undo",
        data: { acmUndoSpelldamage: 1 },
      })
    );
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}
