/* What a Strike's hit gives beyond its damage (0.14.7): a save its text asks for (Deafening Blow, Grotesque Gift) is asked of the creature
   hit, a Save button for one a player owns, rolled at once for any other; the save card's result goes on as any ability's does
   (spellsaves.mjs). A Strike the Encounter Runner made waits for its call (api.strikeHit), which says what the blow became: the poisons and
   diseases (afflict.mjs) go through the same call. Automatic work on the active GM's page. */
import { ID } from "./effect.mjs";
import { button as cardButton, askActiveGM, docSync, esc, inlineDc, lostToFlat, onAsk, tokenOf } from "./shared.mjs";
import { afflictOn, hitAfflictions, onStrikeHit, recipients } from "./afflict.mjs";
import { otherSavesOn } from "./spellsaves.mjs";
import { immuneNow } from "./immunity.mjs";
import { immuneTo } from "./effect.mjs";
import { mirrorSettled } from "./mirror.mjs";
import { traitOptions } from "./dclogic.mjs";
import { inTheDamage, isOwnAction, readRider, riderMisses, riderWords } from "./riderlogic.mjs";

export const slugOf = s =>
  String(s ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const wordsOf = slug => slug.replace(/(^|-)(\w)/g, (_m, d, c) => (d ? " " : "") + c.toUpperCase());
export const livingBeing = actor => !["undead", "construct"].some(t => actor?.traits?.has?.(t)) && !["undead", "construct"].includes(actor?.modeOfBeing);

/** Who struck, with what: the attack card's weapon and its owner. */
async function strikeOf(message) {
  const weapon = await fromUuid(message?.flags?.pf2e?.origin?.uuid ?? "").catch(() => null);
  return { weapon, attacker: weapon?.actor ?? message?.actor ?? null };
}

/** What a hit gives, worked out and nothing written: { ask: [{ item, read }], took: [names], left: [{ name, why }] }; nothing: true on one that needs nobody. The poisons in `took`
    are asked by afflict.mjs. */
export function planHit(attacker, weapon, target, { degree = 2, dealt = null } = {}) {
  const out = { ask: [], took: [], left: [] },
    poisons = hitAfflictions(attacker, weapon);
  for (const { item, save } of poisons) {
    if (!afflictOn()) out.left.push({ name: item.name, why: "afflictions are switched off" });
    else if (!save) out.left.push({ name: item.name, why: "its save can't be read" });
    else if (dealt === false && weapon?.dealsDamage !== false)
      out.left.push({ name: item.name, why: "the blow dealt no damage, so no save was asked", nothing: true });
    else out.took.push(item.name);
  }
  for (const slug of new Set(weapon?.system?.attackEffects?.value ?? [])) {
    if (isOwnAction(slug)) continue;
    const item = attacker?.items?.find(i => i.slug === slug || slugOf(i.name) === slug);
    if (poisons.some(p => p.item === item)) continue;
    if (!item) {
      out.left.push({ name: wordsOf(slug), why: "not found on its sheet" });
      continue;
    }
    if (inTheDamage(item.system?.description?.value, item.system?.rules)) continue; /* PF2e rolled it with the Strike: a line would have it added twice */
    const read = readRider(item.system?.description?.value, { type: item.system?.actionType?.value ?? "passive" });
    if (!read || riderMisses(read, { degree, dealt: weapon?.dealsDamage === false ? null : dealt, living: livingBeing(target) })) continue; /* this hit doesn't give it: nothing to do, nothing to say */
    if (!read.ask || !otherSavesOn()) out.left.push({ name: item.name, why: read.why ?? "saves that aren't spells are switched off" });
    else {
      out.took.push(item.name);
      for (const s of read.also) out.left.push({ name: item.name, why: s });
      if (immuneTo(target, item) || immuneNow(target, item)) continue; /* nothing it could do */
      out.ask.push({ item, read });
    }
  }
  return out;
}

/** A dead creature that no player owns saves against nothing (a character's own death is the GM's to call). */
export const pastSaving = actor => !actor.hasPlayerOwner && (!!actor.isDead || Number(actor.hitPoints?.value ?? actor.attributes?.hp?.value ?? 1) <= 0);

/** Ask the saves a hit gives (active GM, queued). handed: the Runner said the degree and whether the blow dealt damage. */
export async function onStrikeRiders(message, { degree = null, dealt = null, handed = false } = {}) {
  const ctx = message?.flags?.pf2e?.context;
  if (ctx?.type !== "attack-roll" || (!handed && ctx.isReroll) || lostToFlat(message)) return;
  let deg = handed ? degree : ({ success: 2, criticalSuccess: 3 }[ctx.outcome] ?? 0);
  if (!(deg >= 2)) return;
  const { weapon, attacker } = await strikeOf(message),
    target = await targetOf(message);
  if (!target || !weapon) return;
  if (!handed) {
    const why = (await mirrorSettled(message, target, { wait: 0 }).catch(() => null))?.why;
    if (why === "image") return;
    if (why === "crit") deg = 2; /* 0.14.14: an image took the critical: it is a hit */
  }
  const plan = planHit(attacker, weapon, target, { degree: deg, dealt });
  if (pastSaving(target)) return;
  for (const { item, read } of plan.ask) {
    const words = riderWords({ name: tokenOf(target)?.name ?? target.name, source: item.name, stat: read.ask.stat, ifHurt: read.needs.damage && dealt == null });
    await askSave(target, item, { ask: read.ask, words, extra: { hit: message.id } });
  }
}

/** Ask a creature a save an ability of another gives (a Strike's rider; an aura, a death power: aurasaves.mjs): a card with a Save button for
    one a player owns, rolled at once for any other. ask: { stat, dc (the text's), options, twice }; extra: kept on the card. */
export async function askSave(target, item, { token = tokenOf(target), ask, words, extra = {} }) {
  if (!target.saves?.[ask.stat]) return null; /* nothing to roll it with */
  const card = await ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ token: token?.document ?? token, actor: target }),
    content: `<p>${esc(words)}</p>`,
    whisper: recipients(target),
    flags: {
      [ID]: {
        handled: true,
        riderCard: {
          actor: target.uuid,
          ability: item.uuid,
          by: item.actor?.uuid ?? null,
          name: token?.name ?? target.name,
          source: item.name,
          stat: ask.stat,
          dc: inlineDc(item, ask.dc),
          ...(ask.options?.length ? { options: ask.options } : {}),
          ...(ask.twice ? { twice: true } : {}),
          used: null,
          words,
          ...extra,
        },
      },
    },
  });
  if (!target.hasPlayerOwner) await rollRider(target, card, { auto: true });
  return card;
}

export async function targetOf(message) {
  const t = message.flags?.pf2e?.context?.target,
    tdoc = t?.token ? await fromUuid(t.token).catch(() => null) : null;
  return tdoc?.actor ?? (t?.actor ? await fromUuid(t.actor).catch(() => null) : null);
}

/** Roll the save a rider's card asks for. The save's own card carries the ability, so its result is read and put on as any ability's. */
export async function rollRider(actor, card, { auto = false } = {}) {
  const c = card?.flags?.[ID]?.riderCard,
    save = c && !c.used ? actor?.saves?.[c.stat] : null;
  if (!save) return null;
  const item = await fromUuid(c.ability).catch(() => null);
  if (!item) return null;
  return save.roll({
    dc: { value: c.dc },
    item,
    origin: item.actor,
    label: `${item.name}: ${c.stat} save`,
    extraRollOptions: [`acm:rider:${card.id}`, ...traitOptions(item.system?.traits?.value), ...(c.options ?? [])],
    ...(c.twice ? { rollTwice: "keep-lower" } : {}),
    ...(auto ? { skipDialog: true, messageMode: "gm" } : {}),
  });
}

/** A rider's save came in: its card is answered once. Answers false for a save that isn't this card's (then nothing is read from it). */
export async function takeRiderSave(message, facts) {
  const card = game.messages.get(facts.rider.card),
    c = card?.flags?.[ID]?.riderCard;
  if (!c || message.actor?.uuid !== c.actor || Number(c.dc) !== facts.dc) return false;
  if (c.used && !facts.reroll) return false;
  await card.update({ [`flags.${ID}.riderCard.used`]: message.id });
  return true;
}

/** api.strikeHit (0.14.7): the Encounter Runner, once a blow's damage is settled, says what it became; this asks the target's saves against
    the poisons and the other riders it carries. card: the attack's message (or its id), degree: the final one, dealt: did it take any hit
    points (null: not known). Answers at once { took: [names this module asks], left: [{ name, why }] }; the asking is the active GM's page's. */
export async function strikeHit({ card, degree = null, dealt = null } = {}) {
  const message = typeof card === "string" ? game.messages.get(card) : card;
  if (!message) return null; /* the card is gone: the caller names what the hit carries */
  if (!game.user.isGM || !(degree >= 2)) return { took: [], left: [] };
  const { weapon, attacker } = await strikeOf(message),
    target = await targetOf(message);
  if (!weapon || !target) return { took: [], left: [] };
  const { took, left } = planHit(attacker, weapon, target, { degree, dealt });
  if (took.length && (await askActiveGM(message, "strikeHit", { degree, dealt })) === false) return null; /* the asking broke: the caller names them */
  return { took, left };
}
onAsk("strikeHit", async (message, { degree, dealt }) => {
  if (message.flags?.[ID]?.strikeHit) return null; /* asked already (a reload, a second page) */
  await message.update({ [`flags.${ID}.strikeHit`]: { degree, dealt } });
  try {
    /* a Strike that deals no damage by its nature (a guardian naga's Spit) gives its venom by the hit alone */
    if (afflictOn() && (dealt !== false || (await strikeOf(message)).weapon?.dealsDamage === false)) await onStrikeHit(message, { handed: true });
    if (otherSavesOn()) await onStrikeRiders(message, { degree, dealt, handed: true });
  } catch (e) {
    console.error(`${ID} | strike riders`, e);
    return false;
  }
  return true;
});

/** Draw a rider card's Save button: its owners and the GM, until the save is made. */
export function renderRider(message, html) {
  const c = message?.flags?.[ID]?.riderCard,
    content = c && !c.used ? html?.querySelector?.(".message-content") : null;
  if (!content) return;
  content.querySelectorAll(".acm-rider, .acm-aside").forEach(n => n.remove());
  if (c.aside && game.user.isGM) {
    const p = document.createElement("p");
    p.className = "acm-aside";
    p.textContent = `GM: ${c.aside}`;
    content.append(p);
  }
  const doc = docSync(c.actor),
    actor = doc?.actor ?? doc;
  if (!actor || !(game.user.isGM || actor.isOwner)) return;
  const box = document.createElement("div");
  box.className = "acm-rider";
  box.append(cardButton("Save", () => rollRider(actor, message), { title: `${c.stat.replace(/^./, x => x.toUpperCase())} save`, again: true, what: "riders" }));
  content.append(box);
}
