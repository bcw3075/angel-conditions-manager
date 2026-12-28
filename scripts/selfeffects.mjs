/* An action's own effect going on by itself, and coming off when it must (0.14.11): a stance, Channel Elements, Rage: PF2e's card has an
   "Apply effect" button; the effect goes on as the card arrives (the buffs setting), with the GM's Undo, and a creature in one stance
   leaves the other. What can't last while its bearer is unconscious (a stance, the kinetic aura, Rage) ends then, and the kinetic
   aura ends with an overflow impulse. Runs on the active GM's page. */
import { ID, applyEffect, nameHidden, switchOn } from "./effect.mjs";
import { ownedElsewhere } from "./buffs.mjs";
import { itemOf } from "./counteract.mjs";
import { docSync, esc, gmIds, isActiveGM, later, tokenOf } from "./shared.mjs";
import { KINETIC_AURA, drinkEffect, endsUnconscious, goesOnAtOnce, inStance, isStance, overflows } from "./selfeffectlogic.mjs";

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
  if (!message.actor || message.flags?.[ID]?.buff || !/data-action="apply-?effect"/i.test(message.content ?? "")) return null; /* applied already */
  return putOn(message, item, item.system.selfEffect.uuid, message.actor, message.token ?? tokenOf(message.actor));
}

/** Is this PF2e's "used" card of an elixir, a mutagen or a potion? */
export const isDrinkCard = message => {
  const o = message?.flags?.pf2e?.origin;
  return on() && o?.type === "consumable" && !o.rollOptions && !!message.actor && !message.flags?.[ID]?.buff && !ownedElsewhere(message);
};
/** The effect a drink's text links goes on whoever drank it: its user, or the one ally in reach they had targeted (fed to a fallen friend). */
export async function handleDrink(message) {
  const item = await itemOf(message),
    uuid = drinkEffect({ html: item?.system?.description?.value, category: item?.system?.category });
  if (!uuid || message.flags?.[ID]?.buff) return null;
  const user = message.actor,
    mine = message.token ?? tokenOf(user),
    aimed = message.flags?.[ID]?.targets ?? [],
    t = aimed.length === 1 ? docSync(aimed[0]) : null;
  const fed = t?.actor && t.actor !== user && t.actor.isAllyOf?.(user) && mine?.object && t.object && mine.object.distanceTo(t.object) <= 5;
  return putOn(message, item, uuid, fed ? t.actor : user, fed ? t : mine);
}

/** Put an item's effect on a creature and write the buff record its card shows, with the GM's Undo. A choice is left to PF2e's own ways. */
async function putOn(message, item, uuid, actor, token) {
  const stance = inStance(item.system?.traits?.value),
    before = stance ? (actor.itemTypes?.effect ?? []).filter(e => isStance(factsOf(e))) : [];
  const res = await applyEffect(actor, uuid, { caster: message.actor, token, item, self: actor === message.actor, cast: message.id });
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
    [`flags.${ID}.buff`]: { effect: res.effect.name, uuid, mode: actor === message.actor ? "self" : "target", own: true, aura: false, rows, undone: false, at: Date.now() },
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
    content: `<p>${esc(names)}: ${{ overflow: "ended by the overflow impulse", stance: "ended by the new stance" }[why] ?? "ended, its bearer is unconscious"}.</p>`,
    whisper: [...new Set([...gmIds(), ...game.users.filter(u => actor.hasPlayerOwner && actor.testUserPermission(u, "OWNER")).map(u => u.id)])],
    flags: { [ID]: { handled: true, spellEnd: { spell: names, caster: actor.uuid, why, ended, holds: 0, changes, record: null, undone: false } } },
  });
}

export function selfEffectHooks() {
  Hooks.on("createChatMessage", message => {
    if (!isActiveGM()) return;
    const item = selfEffectItem(message);
    if (item) later(() => handleSelfEffect(message, item), "an action's own effect");
    if (isDrinkCard(message)) later(() => handleDrink(message), "a drink's effect");
    /* PF2e's use card of an overflow impulse (never its damage or save cards, which come after) */
    const origin = message.flags?.pf2e?.origin;
    const own = message.flags?.pf2e?.context?.type === "self-effect"; /* Lava Leap: overflow with an effect of its own; that card names no origin */
    if (!on() || (!own && (!origin || message.flags.pf2e.context)) || message.rolls?.length || ownedElsewhere(message) || !overflows(message.item?.system?.traits?.value)) return;
    const actor = message.actor;
    later(() => endThem(actor, (actor?.itemTypes?.effect ?? []).filter(e => sourceOf(e) === KINETIC_AURA || overflowTakes(e)), "overflow"), "an overflow impulse");
  });
  Hooks.on("createItem", (item, options) => {
    if (!isActiveGM() || !on() || options?.[ID]?.raw || !item.actor) return;
    /* live test 0.14.11: PF2e Toolbelt's "Actionable" (and PF2e's button) put an action's own effect on from the player's page: its switch
       (Channeler's Stance's bonus) goes on there too, as it does when this module puts it on */
    const by = item.type === "effect" && !item.flags?.[ID] ? docSync(item.system?.context?.origin?.item) : null;
    if (by?.system?.selfEffect && by.actor === item.actor && by.system.selfEffect.uuid === sourceOf(item))
      later(() => (item.actor.items.has(item.id) ? switchOn(item.actor, item) : null), "an action's own effect, switched on");
    /* a stance put on with PF2e's own button (its effect asks a choice), or dragged on: the one before it ends all the same */
    if (item.type === "effect" && !item.flags?.[ID] && isStance(factsOf(item)))
      later(() => endThem(item.actor, item.actor.items.has(item.id) ? item.actor.itemTypes.effect.filter(e => e.id !== item.id && isStance(factsOf(e))) : [], "stance"), "a stance's end");
    if (item.type !== "condition" || item.slug !== "unconscious" || !item.actor) return;
    later(() => endThem(item.actor, (item.actor.itemTypes?.effect ?? []).filter(e => endsUnconscious(factsOf(e))), "unconscious"), "what unconscious ends");
  });
}
/** "Stance impulses are linked to your kinetic aura and end when the aura deactivates." */
const overflowTakes = e => inStance(factsOf(e).traits) && factsOf(e).traits.includes("impulse");
