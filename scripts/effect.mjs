/* Putting a spell effect on a creature, once: the module's shared helper (offered to other modules as api.applyEffect). */
import { inHand, ownedItemChoices, understands, effectDuration } from "./logic.mjs";
import { plainText } from "./dclogic.mjs";
import { letsEscape } from "./maneuverlogic.mjs";
import { ageOf } from "./clock.mjs";
import { dismissedBy } from "./spellendlogic.mjs";
export const ID = "angel-conditions-manager";
/** Is a token's name hidden from players? PF2e's playersCanSeeName is false for every NPC token unless its "tokens determine NPC name
    visibility" rule is on (traps; found live in 0.9.0 and 0.12.0's test builds), so the rule is read first: with it off, players see
    every name (code review CM-1, 0.13.4: the one home of this test). Takes a token document, a token object or a combatant. */
export const nameRule = () => {
  try {
    return !!game.settings.get("pf2e", "metagame_tokenSetsNameVisibility");
  } catch {
    return false;
  }
};
export const nameHidden = t => nameRule() && (t?.document ?? t)?.playersCanSeeName === false;
/** HTML-escape text for a card (code review CMS-4, 0.13.4): one regex version, with no fallback to the raw text. */
export const escHTML = s =>
  String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** A card another module stamped `handled` but hands over for one job (0.11.0, cm-7): `flags.angel-conditions-manager.handOver` is "retch"
    (its Retch roll, made through api.retch), "escape" (its Escape check), "maneuvers" (its Grapple or Feint, 0.14.13) or "poison" (a
    Strike's attack card: a poison it carries asks for the target's save). Nothing else on such a card is touched. */
export const handedOver = (message, job) => !message?.flags?.[ID]?.handled || message.flags[ID].handOver === job;

/** Has an effect run out, where a world keeps such effects on the sheet (0.14.14: one that has blocks nothing)? The live remaining time first:
    a stored false must not hide it. */
export const expired = e => !!(e?.remainingDuration?.expired || e?.system?.expired || e?.isExpired);

/** Where an effect came from: its compendium source. */
const sourceOf = e => e?._stats?.compendiumSource ?? e?.flags?.core?.sourceId ?? e?.sourceId ?? null;

/** The effects on a creature from this compendium source that the given caster put on (by the effect's origin). */
export function effectsFrom(actor, uuid, caster) {
  const by = caster?.uuid ?? null;
  /* review 11: with no caster, only this module's own copies made with no caster, never another caster's */
  return (actor?.itemTypes?.effect ?? []).filter(
    e => sourceOf(e) === uuid && (by ? e.system?.context?.origin?.actor === by : e.flags?.[ID] && !e.flags[ID].by)
  );
}

/** The trait of a spell a creature is immune to (mental, emotion, ...), or null. */
export function immuneTo(actor, spell) {
  const traits = new Set(spell?.system?.traits?.value ?? []);
  if (!traits.size) return null;
  return (actor?.attributes?.immunities ?? []).map(x => x.type).find(t => traits.has(t)) ?? null;
}

/** A linguistic spell's target that shares no language with its caster is unaffected (0.12.1). */
export const notUnderstood = (caster, actor, spell) =>
  (spell?.system?.traits?.value ?? []).includes("linguistic") &&
  !!caster &&
  caster.uuid !== actor?.uuid &&
  !understands(
    caster.system?.details?.languages?.value,
    actor?.system?.details?.languages?.value,
    actor?.system?.details?.languages?.details
  );

/** Does an effect hand itself out as an aura from its bearer to its allies (Bless)? Then only its caster gets it. */
export async function spreadsItself(uuid) {
  const src = await fromUuid(uuid);
  return (src?.system?.rules ?? []).some(r => r.key === "Aura" && (r.effects ?? []).some(e => e.uuid === uuid));
}

/** Put kept copies of effects back (an Undo, a reroll) with their own clocks: PF2e starts a new effect's clock when it is made, so the
    copy's start is written back after (0.6.1: an Undone recast left the older Courageous Anthem running a round longer). */
export async function restoreCopies(actor, docs, options = {}) {
  if (!actor || !docs?.length) return [];
  const made = await actor.createEmbeddedDocuments("Item", docs, { ...options, keepId: true });
  const fix = (made ?? [])
    .map(m => {
      const start = docs.find(d => d._id === m.id)?.system?.start;
      return start && JSON.stringify(m.system?.start ?? null) !== JSON.stringify(start) ? { _id: m.id, "system.start": start } : null;
    })
    .filter(Boolean);
  if (fix.length) await actor.updateEmbeddedDocuments("Item", fix);
  return made ?? [];
}

/** Put a spell effect on a creature. opts: { caster (the casting actor), token (its token document), spell (the spell item),
    rank (the cast rank: the effect's level), self (the creature is the caster), cast (the cast card's id), item (0.14.11: the action whose own effect it is) }.
    Answers { state, effect?, old? }: state "on" (made), "renewed" (the same caster's earlier copy replaced: a recast starts it
    again), "already" (this cast's copy is there: from this module or, within the last 10 s, from another module or PF2e's own
    card), "immune" (with immune: the trait), "missing" (the source can't be found), "choice" (it asks a choice nobody here can
    answer), "error" (the write gave nothing back). Never a second copy of the same effect from the same caster. */
export async function applyEffect(
  actor,
  uuid,
  { caster = null, token = null, spell = null, rank = null, self = false, cast = null, selections = null, item = null } = {}
) {
  if (!actor || !uuid) return { state: "missing" };
  const mine = effectsFrom(actor, uuid, caster);
  if (mine.some(e => (cast && e.flags?.[ID]?.cast === cast) || (!e.flags?.[ID] && ageOf(e) < 10000))) return { state: "already" };
  if (spell) {
    const im = immuneTo(actor, spell);
    if (im) return { state: "immune", immune: im };
  }
  if (spell && !self && notUnderstood(caster, actor, spell)) return { state: "immune", immune: "linguistic, no shared language" };
  const src = await fromUuid(uuid);
  if (!src) return { state: "missing" };
  const data = src.toObject();
  delete data._id;
  data._stats = { ...(data._stats ?? {}), compendiumSource: uuid };
  if (data.system?.level && rank) data.system.level.value = rank;
  /* 0.14.14: a rank that makes the spell last longer makes its effect last longer (PF2e's effects have the lowest rank's time) */
  const lasts = spell
    ? effectDuration({ html: spell.system?.description?.value, rank: rank ?? spell.rank, baseText: spell.system?.duration?.value, own: data.system?.duration })
    : null;
  if (lasts) data.system.duration = { ...data.system.duration, ...lasts };
  if (caster)
    data.system.context = {
      origin: { actor: caster.uuid, token: token?.uuid ?? null, item: (spell ?? item)?.uuid ?? null, spellcasting: null, rollOptions: item?.getOriginData?.().rollOptions ?? [] },
      target: { actor: actor.uuid, token: actor.getActiveTokens?.(false, true)?.[0]?.uuid ?? null },
      roll: null,
    };
  /* 0.14.11: an action's own effect carries the action's traits, as PF2e's button gives it (a stance is told by them) */
  if (["feat", "action"].includes(item?.type) && data.system) data.system.traits = { ...(data.system.traits ?? {}), value: (item.system?.traits?.value ?? []).filter(t => !CONFIG.PF2E?.effectTraits || t in CONFIG.PF2E.effectTraits) };
  /* 0.14.1 (part 2): answers already known (a save's degree), by the rule's place in the effect's rules */
  if (selections)
    (data.system?.rules ?? []).forEach((r, i) => {
      if (r.key === "ChoiceSet" && Object.hasOwn(selections, i)) r.selection = selections[i];
    });
  /* a ChoiceSet with only one answer this creature can take is taken: on the caster from its own roll options, on another
     creature only a choice that rests on the caster's level alone (the Encounter Runner's rule) */
  const opts = new Set([
    ...(self ? (actor.getRollOptions?.() ?? []) : []),
    ...(caster?.level != null ? [`item:origin:level:${caster.level}`] : []),
    /* 0.14.11: a choice that rests on the item it came from (Elixir of Life: which elixir) */
    ...(item
      ? ["parent:origin:item", `parent:origin:item:slug:${item.slug}`, ...(data.system.context?.origin?.rollOptions ?? []).map(o => `parent:${o}`)]
      : []),
  ]);
  for (const r of data.system?.rules ?? []) {
    if (r.key !== "ChoiceSet" || r.selection != null || !Array.isArray(r.choices)) continue;
    const preds = r.choices.map(c => JSON.stringify(c.predicate ?? [])).join(" ");
    const known = item ? preds.replace(/"parent:origin:item\b[^"]*"/g, '"or"') : preds;
    if (
      /\b(origin|parent|item):/.test(known.replace(/"item:origin:level"/g, "")) ||
      (!self && /"[^"]+"/.test(known.replace(/"(or|and|not|gte|lte|gt|lt|item:origin:level)"/g, "")))
    )
      continue;
    let bad = false;
    const fit = r.choices.filter(c => {
      try {
        return !c.predicate || new game.pf2e.Predicate(c.predicate).test(opts);
      } catch {
        bad = true;
        return false;
      }
    });
    if (!bad && fit.length === 1) r.selection = fit[0].value;
  }
  /* a choice of the bearer's own items (Weapon Surge: an equipped weapon; Runic Weapon on an ally) with one answer is taken, as
     PF2e would offer it on that creature: its items, its roll options (0.12.1) */
  for (const r of data.system?.rules ?? []) {
    if (r.key !== "ChoiceSet" || r.selection != null || !r.choices?.ownedItems) continue;
    let fit = null,
      held = [];
    try {
      /* review: an item whose roll options throw leaves it to the GM as a choice, not an error */
      const all = [];
      const walk = list => {
        for (const i of list ?? []) {
          all.push(i);
          if (i.isOfType?.("physical")) walk(i.subitems);
        }
      };
      walk(actor.items); /* PF2e's iterateAllItems */
      const items = all.map(i => ({
        id: i.id,
        type: i.type,
        category: i.category ?? i.system?.category,
        otherTags: i.system?.traits?.otherTags ?? [],
        options: i.getRollOptions?.("item") ?? [],
      }));
      held = items;
      fit = ownedItemChoices(r.choices, items, actor.getRollOptions?.() ?? [], (p, o) => new game.pf2e.Predicate(p).test(o));
    } catch {
      fit = null;
    }
    if (fit?.length > 1 && spell && r.choices.types?.join() === "weapon")
      fit = inHand(fit, held, `${spell.system?.target?.value ?? ""} ${spell.system?.description?.value ?? ""}`);
    if (fit?.length === 1) r.selection = fit[0];
  }
  /* 0.14.11: a mark on a creature (Hunt Prey, Smite) takes the target of the page that makes it, or asks there: the player's to do */
  if ((data.system?.rules ?? []).some(r => (r.key === "ChoiceSet" && r.selection == null) || (r.key === "TokenMark" && !r.uuid))) return { state: "choice" };
  /* 0.14.4: what the spell was, kept on its effect: a spell in a scroll or wand is found nowhere once it is cast (Dispel Magic needs its
     DC and rank; a Dismiss its words) */
  const was = spell
    ? {
        spell: {
          name: spell.name ?? null,
          uuid: spell.uuid ?? null,
          rank: rank ?? spell.rank ?? null,
          dc: spell.spellcasting?.statistic?.dc?.value ?? caster?.attributes?.spellDC?.value ?? null,
          traits: [...(spell.system?.traits?.value ?? [])],
          dismiss: dismissedBy(spell.system?.description?.value),
          escape: letsEscape(plainText(spell.system?.description?.value)) /* 0.14.18 */,
        },
      }
    : {};
  data.flags = { ...(data.flags ?? {}), [ID]: { cast, by: caster?.uuid ?? null, ...was } };
  /* a recast by the same caster starts the effect again: the old copy goes, and is kept for Undo; the new one is made first, so a
     failed write loses nothing (review 4) */
  const old = mine.map(e => e.toObject());
  const [eff] = await actor.createEmbeddedDocuments("Item", [data]);
  if (!eff) return { state: "error" };
  /* 0.14.4: temporary Hit Points the old copy gave are the new one's from here on, so they don't go with it (PF2e takes a source's temporary Hit
     Points away when it ends, and a gain no higher than what is there gives none) */
  const temp = (actor._source ?? actor).system?.attributes?.hp;
  if (temp?.temp > 0 && mine.some(e => e.id === temp.tempSource)) await actor.update({ "system.attributes.hp.tempSource": eff.id });
  if (mine.length)
    await actor.deleteEmbeddedDocuments(
      "Item",
      mine.map(e => e.id).filter(id => actor.items.has(id))
    );
  await switchOn(actor, eff);
  return { state: old.length ? "renewed" : "on", effect: eff, old };
}

/** A toggle an effect itself carries starts off when made by script (tools repo traps): switch on the plain ones. */
export async function switchOn(actor, eff) {
  for (const r of eff?.system?.rules ?? [])
    if (
      r.key === "RollOption" &&
      r.toggleable &&
      r.option &&
      !r.suboptions?.length &&
      !r.predicate?.length &&
      !r.disabledIf &&
      !String(r.option).includes("{")
    )
      await actor.toggleRollOption(r.domain ?? "all", r.option, eff.id, true).catch(e => console.warn(`${ID} | toggle`, e));
}
