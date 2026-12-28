/* An action's own effect going on by itself, and coming off when it must (0.14.11): a stance, Channel Elements, Rage: PF2e's card has an
   "Apply effect" button; the effect goes on as the card arrives (the buffs setting), with the GM's Undo, and a creature in one stance
   leaves the other. What can't last while its bearer is unconscious (a stance, the kinetic aura, Rage) ends then, and the kinetic
   aura ends with an overflow impulse. Runs on the active GM's page. */
import { ID, applyEffect, nameHidden } from "./effect.mjs";
import { ownedElsewhere } from "./buffs.mjs";
import { esc, gmIds, isActiveGM, later, tokenOf } from "./shared.mjs";
import { KINETIC_AURA, endsUnconscious, goesOnAtOnce, inStance, isStance, overflows } from "./selfeffectlogic.mjs";

const on = () => {
  try {
    return !!game.settings.get(ID, "buffs");
  } catch {
    return false;
  }
};
const sourceOf = e => e?._stats?.compendiumSource ?? e?.flags?.core?.sourceId ?? null;
const factsOf = e => ({ source: sourceOf(e), name: e.name, traits: [...(e.system?.traits?.value ?? [])] });
const RAW = { [ID]: { raw: true } };

/** Is this card an action used by a creature whose own effect goes on at once? Answers the action, or null. */
export function selfEffectItem(message) {
  const ctx = message?.flags?.pf2e?.context;
  if (!on() || ctx?.type !== "self-effect" || message.flags?.[ID]?.buff || ownedElsewhere(message)) return null;
  const item = message.actor?.items?.get(ctx.item) ?? null;
  return item && goesOnAtOnce({ html: item.system?.description?.value, traits: item.system?.traits?.value, actionType: item.system?.actionType?.value, effect: item.system?.selfEffect?.uuid })
    ? item
    : null;
}

/** Put an action's own effect on its user. One that asks a choice stays with PF2e's button, which asks it on the user's own page. */
export async function handleSelfEffect(message, item) {
  const actor = message.actor;
  if (!actor || message.flags?.[ID]?.buff || !/data-action="apply-?effect"/i.test(message.content ?? "")) return null; /* applied already */
  const traits = [...(item.system?.traits?.value ?? [])],
    token = message.token ?? tokenOf(actor),
    uuid = item.system.selfEffect.uuid,
    before = inStance(traits) ? (actor.itemTypes?.effect ?? []).filter(e => isStance(factsOf(e))) : [];
  const res = await applyEffect(actor, uuid, { caster: actor, token, item, self: true, cast: message.id });
  if (!["on", "renewed"].includes(res.state)) return null;
  const left = before.filter(e => actor.items.has(e.id) && e.id !== res.effect.id);
  const old = [...(res.old ?? []), ...left.map(e => e.toObject())];
  if (left.length)
    await actor.deleteEmbeddedDocuments(
      "Item",
      left.map(e => e.id),
      RAW
    );
  const rows = [
    {
      name: token?.name ?? actor.name,
      state: res.state,
      hidden: !!token?.hidden || nameHidden(token),
      token: token?.uuid ?? null,
      actor: actor.uuid,
      effect: res.effect.id,
      old: old.length ? old : null,
    },
  ];
  await message.update({
    [`flags.${ID}.buff`]: { effect: res.effect.name, uuid, mode: "self", own: true, aura: false, rows, undone: false, at: Date.now() },
  });
  return rows;
}

/** End these effects of a creature, with a card and the GM's Undo (spellend.mjs reads it). */
async function endThem(actor, effects, why) {
  const gone = effects.filter(e => actor.items.has(e.id));
  if (!gone.length) return null;
  const token = tokenOf(actor),
    name = token?.name ?? actor.name,
    changes = gone.map(e => ({ actor: actor.uuid, kept: e.toObject(), values: {} })),
    ended = gone.map(e => ({ label: e.name.replace(/^(?:(?:Spell )?Effect|Stance):\s*/i, ""), name }));
  await actor.deleteEmbeddedDocuments("Item", gone.map(e => e.id), RAW);
  const names = ended.map(e => e.label).join(", ").replace(/, ([^,]*)$/, " and $1");
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor, token }),
    content: `<p>${esc(names)}: ${why === "overflow" ? "ended by the overflow impulse" : "ended, its bearer is unconscious"}.</p>`,
    whisper: [...new Set([...gmIds(), ...game.users.filter(u => actor.hasPlayerOwner && actor.testUserPermission(u, "OWNER")).map(u => u.id)])],
    flags: { [ID]: { handled: true, spellEnd: { spell: names, caster: actor.uuid, why, ended, holds: 0, changes, record: null, undone: false } } },
  });
}

export function selfEffectHooks() {
  Hooks.on("createChatMessage", message => {
    if (!isActiveGM()) return;
    const item = selfEffectItem(message);
    if (item) later(() => handleSelfEffect(message, item), "an action's own effect");
    /* PF2e's use card of an overflow impulse (never its damage or save cards, which come after) */
    const origin = message.flags?.pf2e?.origin;
    if (!on() || !origin || message.flags.pf2e.context || message.rolls?.length || ownedElsewhere(message) || !overflows(message.item?.system?.traits?.value)) return;
    const actor = message.actor;
    later(() => endThem(actor, (actor?.itemTypes?.effect ?? []).filter(e => sourceOf(e) === KINETIC_AURA || overflowTakes(e)), "overflow"), "an overflow impulse");
  });
  Hooks.on("createItem", (item, options) => {
    if (!isActiveGM() || !on() || options?.[ID]?.raw || item.type !== "condition" || item.slug !== "unconscious" || !item.actor) return;
    later(() => endThem(item.actor, (item.actor.itemTypes?.effect ?? []).filter(e => endsUnconscious(factsOf(e))), "unconscious"), "what unconscious ends");
  });
}
/** "Stance impulses are linked to your kinetic aura and end when the aura deactivates." */
const overflowTakes = e => inStance(factsOf(e).traits) && factsOf(e).traits.includes("impulse");
