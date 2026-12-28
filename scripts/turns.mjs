/* Turn start and end (0.7.0, cm-6): stunned at the start of a creature's turn, frightened at its end, and the persistent damage
   (and fast healing or regeneration) PF2e rolls then, applied with the recovery flat check. These were PF2e Workbench's; this module
   does them for every creature, the Encounter Runner's monsters included, exactly where Workbench did (they belong to the creature's
   turn, not to a card, so cm-1's card rule doesn't apply). All of it runs on the active GM's page only, where PF2e fires its turn
   events. */
import { ID, nameHidden } from "./effect.mjs";
import { askUndo, button, docSync, esc, gmIds, isActiveGM, later, undoFor, undoOnce, sameTroop, troopOf } from "./shared.mjs";
import {
  WORKBENCH,
  DOUBLE_FRIGHT,
  stunPlan,
  stunFlag,
  stunReduced,
  stunWords,
  isPersistentDamage,
  isPersistentHealing,
  slugOfItem,
  regenStop,
} from "./turnlogic.mjs";
import { atZeroAbility, burnOptions, damageWords } from "./dyinglogic.mjs";
import { dealtFromOptions } from "./triggerlogic.mjs";
import { takingOver, workbenchDoes } from "./takeover.mjs";
import { copiesOf, lowerCondition, restoreLowered, turnEndTime } from "./sources.mjs";
import { auraAtTurnEnd } from "./lowering.mjs";

/** The creature and the minions that act on its turn (they have no combatant of their own: PF2e makes none for the minion trait): a
    character's familiar, and minion-trait creatures and eidolons (0.14.4) on its scene owned by the same players. One that has a
    combatant of its own in this fight has its own turn. */
export function actorsOfTurn(combatant) {
  const actor = combatant?.actor;
  if (!actor) return [];
  const out = [actor];
  /* 0.14.4: a troop's other tokens have no turn of their own; a condition a save gave one of them runs with the troop's turn */
  if (troopOf(combatant.token))
    for (const t of combatant.token.parent?.tokens ?? [])
      if (t.actor && !out.includes(t.actor) && sameTroop(t, combatant.token)) out.push(t.actor);
  if (actor.isOfType?.("character")) {
    const own = a => !!(combatant.parent ?? combatant.combat)?.combatants?.some?.(c => c.actor === a);
    if (actor.familiar && !own(actor.familiar)) out.push(actor.familiar); /* 0.14.14: one with a place of its own has its own turn */
    /* review 12: a minion goes with its own master: PF2e's link when it has one (a familiar's master), otherwise the character a
       player who owns it has as their own */
    const scene = combatant.token?.parent ?? game.scenes.current;
    for (const t of scene?.tokens ?? []) {
      const a = t.actor;
      if (!a || out.includes(a) || !(a.traits?.has?.("minion") || a.traits?.has?.("eidolon")) || own(a)) continue;
      const master = a.master ?? null;
      if (master ? master === actor : game.users.players.some(u => u.character === actor && a.testUserPermission?.(u, "OWNER")))
        out.push(a);
    }
  }
  return out;
}

/** The roll options' "has this feat" test, by slug. */
/* code review CM-15 (0.13.6): a feat, or an action or ability (an NPC's own copy of the feat), never any other item with that slug */
const hasFeat = (actor, slug) => [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])].some(f => slugOfItem(f) === slug);

/** The round a turn that just ended belonged to: read at once, before the queue (0.14.11: Next Turn pressed fast moves "previous" on). */
const roundOfEnd = combatant => {
  const combat = combatant?.combat ?? combatant?.parent;
  return combat?.previous?.combatantId === combatant?.id && combat.previous.round != null ? combat.previous.round : combat?.round;
};

/** Which turn's end a creature's persistent damage belongs to (0.14.15), as one word; null out of a fight. Read as the card comes. */
export function turnEndKey(actor) {
  /* two fights going on: the one whose turn just ended is the one it burns in */
  const ends = c => [...(c.combatants ?? [])].find(x => x.id === c.previous?.combatantId)?.actor === actor;
  for (const combat of [...(game.combats ?? [])].filter(c => c.started).sort((a, b) => ends(b) - ends(a))) {
    const all = [...(combat.combatants ?? [])];
    const mine =
      all.find(c => c.actor === actor) ?? all.find(c => c.id === combat.previous?.combatantId && actorsOfTurn(c).includes(actor)); /* a familiar burns on its master's turn */
    if (mine) return `${combat.id}:${mine.id}:${roundOfEnd(mine)}`;
  }
  return null;
}

/** Frightened down at the end of the turn. Answers [{ name, from, to }]. */
export async function reduceFrightened(combatant, end = {}) {
  const done = [];
  if (!isActiveGM() || !takingOver("turns") || workbenchDoes("decreaseFrightenedConditionEachTurn")) return done;
  const combat = combatant?.combat ?? combatant?.parent;
  /* the round the turn belonged to: when the last turn of a round ends, the combat already counts the next one (seen live) */
  const round = end.round ?? roundOfEnd(combatant);
  const key = `${combat?.id}:${round}`;
  for (const actor of actorsOfTurn(combatant)) {
    const c = actor.getCondition?.("frightened");
    if (!c) continue;
    if (actor.getFlag(ID, "frightAt") === key) continue; /* once a creature a round, even with a second turn (Delay) */
    /* 0.13.0 (cm-9): through the source record: every copy (the module's own timed ones too), its floors (Workbench's Minimum
       Frightened, a Dirge of Doom, an enemy's Aura of Despair), a hold that stops its own decline; by 2 with Dwarven Doughtiness,
       Calm and Centered or an ally's "by 2 instead of 1" aura */
    const aura = auraAtTurnEnd(actor);
    const by = Math.max(DOUBLE_FRIGHT.some(s => hasFeat(actor, s)) ? 2 : 1, aura.by ?? 1);
    const res = await lowerCondition(actor, "frightened", by, {
      turnEnd: true,
      floor: aura.floor,
      why: aura.names.join(", ") || null,
      at: end?.at,
      pos: end?.pos,
    });
    if (!res.rows.length) continue;
    await actor.setFlag(ID, "frightAt", key);
    done.push({ name: actor.name, from: res.from, to: res.to, held: res.floor && res.to === res.floor ? res.floor : null });
  }
  return done;
}

/** Stunned at the start of the turn: the actions it takes, the value lowered, the number kept for the turn (for the Encounter Runner:
    `api.stunReductionOf`, and Workbench's own flag while Workbench is on, which Encounter Builder 0.48.0 still reads). A card says
    so, to everyone who can see the creature. Answers [{ name, lose, left, card }]. */
export async function reduceStunned(combatant) {
  const done = [];
  if (!isActiveGM() || !takingOver("turns") || workbenchDoes("autoReduceStunned")) return done;
  const combat = combatant?.combat ?? combatant?.parent;
  if (!combat) return done;
  for (const actor of actorsOfTurn(combatant)) {
    const c = actor.getCondition?.("stunned");
    if (!c) continue;
    if (stunReduced(actor.getFlag(ID, "stunReduction"), combat.id, combat.round)) continue; /* already done this round */
    /* 0.14.3: a stunned said with a duration and no value takes every action and is left to its time; a valued one beside it still goes down */
    const copies = copiesOf(actor, "stunned"),
      valued = copies.filter(x => !x.giver?.flags?.[ID]?.timed?.whole),
      whole = valued.length < copies.length;
    const plan = stunPlan({
      stunned: c.value,
      quickened: !!actor.hasCondition?.("quickened"),
      minion: !!actor.traits?.has?.("minion"),
      whole,
    });
    if (!plan) continue;
    /* review 3: the count first, so whoever reads the lowered stunned value (the Runner) already sees what it took */
    const flag = stunFlag(combat.id, combat.round, plan.lose),
      upd = { [`flags.${ID}.stunReduction`]: flag };
    if (game.modules.get(WORKBENCH)?.active) upd[`flags.${WORKBENCH}.stunReduction`] = flag;
    await actor.update(upd);
    /* 0.14.3: through the one lowering path, so a timed stunned (its effect holds the condition) really goes down and off */
    const low = valued.length ? await lowerCondition(actor, "stunned", plan.lose, whole ? { only: valued.map(x => x.id) } : {}) : null,
      changes = low?.changes ?? [];
    if (!whole && low && low.to > plan.left) Object.assign(plan, { left: low.to, held: low.why || "something keeps it there" });
    const scene = combatant.token?.parent ?? game.scenes.current;
    const token = actor === combatant.actor ? combatant.token : (scene?.tokens?.find(x => x.actor === actor) ?? null);
    /* review 6: to the GM only when players can't see the creature or its name */
    const name = token?.name ?? actor.name,
      hidden =
        !!token?.hidden ||
        (actor === combatant.actor && !!combatant.hidden) ||
        nameHidden(token); /* code review CM-1 (0.13.4): the name rule first */
    const card = await ChatMessage.implementation.create({
      speaker: ChatMessage.implementation.getSpeaker({ actor, token }),
      content: `<p>${esc(stunWords(name, plan))}</p>`,
      whisper: hidden ? ChatMessage.implementation.getWhisperRecipients("GM").map(u => u.id) : [],
      flags: {
        [ID]: {
          handled: true,
          stunCard: { actor: actor.uuid, lose: plan.lose, left: plan.left, combat: combat.id, round: combat.round, changes },
        },
      },
    });
    done.push({ name, ...plan, card: card?.id ?? null });
  }
  return done;
}

/** The GM's Undo of a stunned card: the stunned value back, the turn's reduction cleared. */
export async function undoStun(message) {
  return undoOnce(message, "stunCard", async s => {
    /* code review CM-2 (0.13.5): the one Undo ("undoing" first, so a second GM's click finds it under way) */
    const actor = await fromUuid(s.actor).catch(() => null);
    if (!actor) return false;
    /* 0.14.3: exactly what the turn lowered (its timed effect with it); a card from before has no changes.
       increaseCondition adds its value to a stunned still there (traps, PF2e 8.7.0): left + lose is the value before; with none left
     it makes stunned at lose, which was the value before too */
    let back = null;
    if (s.changes) back = await restoreLowered(actor, s.changes);
    else await actor.increaseCondition("stunned", { value: s.lose });
    await actor.unsetFlag(ID, "stunReduction");
    if (game.modules.get(WORKBENCH)?.active && actor.flags?.[WORKBENCH]?.stunReduction) await actor.unsetFlag(WORKBENCH, "stunReduction");
    /* 0.14.4: what really came back, for the card's words */
    if (back != null && back < Math.max(1, s.changes.length)) return { [`flags.${ID}.stunCard.back`]: s.changes.length ? "moved" : "none" };
  });
}
undoFor("stunCard", undoStun);

/** The card for a stun, its Undo for the GM. */
export function renderStun(message, html) {
  const s = message?.flags?.[ID]?.stunCard;
  if (!s || !html?.querySelector) return;
  html.querySelector(".acm-stun")?.remove();
  const box = document.createElement("div");
  box.className = "acm-stun";
  box.style.marginTop = "4px";
  if (s.undone) {
    const p = document.createElement("p");
    p.style.margin = "2px 0";
    p.textContent =
      s.back === "moved"
        ? "Undone by the GM: the lost actions are back. The stunned value has changed since, so it stays as it is now."
        : s.back === "none"
          ? "Undone by the GM: the lost actions are back."
          : "Undone by the GM: the stunned value is back.";
    box.append(p);
  } else if (game.user.isGM) {
    box.append(
      button("Undo", () => askUndo(message, "stunCard"), {
        title: "Put the stunned value back",
        style: "margin:0 0 4px;",
        what: "undo stun",
      })
    );
  } else return;
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}

/** The localized lines PF2e's fast healing and regeneration cards carry. */
const healingLabels = () =>
  ["PF2E.Encounter.Broadcast.FastHealing.fast-healing.ReceivedMessage", "PF2E.Encounter.Broadcast.FastHealing.regeneration.ReceivedMessage"]
    .map(k => game.i18n.localize(k))
    .filter(l => l && !l.startsWith("PF2E."));

/** Which turn card this is: "damage" (persistent damage at a turn's end), "healing" (fast healing or regeneration), or null. */
export function turnCardKind(message) {
  if (!message?.isDamageRoll || !message.actor) return null;
  if (message.flags?.[ID]?.handled) return null;
  const rolls = Array.isArray(message.rolls) ? message.rolls : [];
  if (isPersistentDamage(rolls, message.flags?.pf2e?.origin?.uuid)) return "damage";
  if (isPersistentHealing(rolls, message.flavor, healingLabels())) return "healing";
  return null;
}

/** Apply a turn card's damage or healing, then (damage) roll the condition's recovery flat check: DC 15, or the lower DC the GM set
    on it for assisted recovery (PF2e's own `rollRecovery`). Once a card. */
export async function handleTurnCard(message, kind = turnCardKind(message), end = turnEndKey(message?.actor)) {
  if (!kind || !isActiveGM() || !takingOver("turns")) return null;
  if (kind === "damage" && workbenchDoes("applyPersistentDamage")) return null;
  if (kind === "healing" && workbenchDoes("applyPersistentHealing")) return null;
  if (message.flags?.[ID]?.turnApplied) return null;
  await message.update({
    [`flags.${ID}.turnApplied`]: kind,
  }); /* the queue runs one job at a time; cleared again if the apply fails (review 11) */
  try {
    return await applyTurnCard(message, kind, end);
  } catch (e) {
    await message.unsetFlag(ID, "turnApplied").catch(() => {});
    throw e;
  }
}

async function applyTurnCard(message, kind, end) {
  const actor = message.actor,
    token = message.token ?? actor.getActiveTokens?.()[0]?.document ?? null;
  const rolls = message.rolls;
  if (kind === "damage") {
    const condition = docSync(message.flags?.pf2e?.origin?.uuid ?? "") ?? null;
    const item = condition?.isOfType?.("condition") ? condition : (message.item ?? null);
    const rollOptions = new Set([...(item?.getRollOptions?.("item") ?? []), ...(actor.getSelfRollOptions?.() ?? [])]);
    /* 0.14.15: PF2e keeps these on its damage-taken card, where dying reads which turn's end the damage was part of */
    if (end && item) for (const o of burnOptions(end, item.id)) rollOptions.add(o);
    await actor.applyDamage({ damage: rolls[0], token, item, rollOptions });
    /* review 7: Workbench rolls recovery only inside its own apply, so its apply setting (checked above) is the one that counts */
    if (item?.isOfType?.("condition") && item.actor) await item.rollRecovery();
    return { kind, recovery: !!item?.isOfType?.("condition") };
  }
  const amount = rolls.reduce((s, r) => s + (Number(r.total) || 0), 0);
  /* 0.14.4: the dead don't heal, and a vampire at 0 HP only does once its coffin has given it back 1 */
  if (isGone(actor)) return { kind, amount: 0, dead: true };
  if (!(Number(actor.system?.attributes?.hp?.value) > 0) && atZeroAbility(abilitiesAtZero(actor))?.noHealing)
    return { kind, amount: 0, rests: true };
  if (isRegenCard(message)) {
    const off = await regenAtTurn(actor, amount);
    if (off) {
      const name = token?.name ?? actor.name;
      await ChatMessage.implementation.create({
        speaker: ChatMessage.implementation.getSpeaker({ actor, token }),
        whisper: gmIds(),
        content: `<p>${esc(`Nothing healed: ${name}'s regeneration doesn't work this turn, after the ${off.replace(/-/g, " ")} damage it took since its last turn.`)}</p>`,
        flags: { [ID]: { handled: true, regenOff: { actor: actor.uuid, by: off } } },
      });
      return { kind, amount: 0, off };
    }
  }
  if (amount > 0)
    await actor.applyDamage({ damage: -amount, token, skipIWR: true, rollOptions: new Set(actor.getSelfRollOptions?.() ?? []) });
  return { kind, amount };
}

/* ---------- regeneration switched off by damage (0.14.4, E1) ---------- */
/* Player Core: damage of a listed type switches a regeneration off until the end of the creature's next turn. Each such blow is kept on
   the creature (`regenHit`: { at (world time), cards: [{ id, by }], off (the turn it stays off) }); its turn's card then heals nothing. */

/** A creature's items as atZeroAbility reads them. */
export const abilitiesAtZero = actor =>
  [...(actor?.itemTypes?.action ?? []), ...(actor?.itemTypes?.feat ?? [])].map(i => ({
    name: i.name,
    slug: slugOfItem(i),
    actionType: i.system?.actionType?.value ?? null,
    text: i.system?.description?.value ?? "",
  }));
/** Dead: PF2e's own word (0 HP, neither dying nor unconscious, or the dead mark), defeated, or dying at its limit. */
function isGone(actor) {
  if (actor.isDead || actor.statuses?.has?.("dead")) return true;
  const max = Number(actor.system?.attributes?.dying?.max),
    dying = Number(actor.getCondition?.("dying")?.value) || 0;
  if (dying && dying >= (Number.isFinite(max) ? max : 4)) return true;
  return (game.combats ?? []).some(c => c.started && c.combatants.some(x => x.actor === actor && (x.isDefeated || x.defeated)));
}
/** The regenerations a creature has now: [{ by: [...], value }]. */
function regensOf(actor) {
  const rules = actor?.rules ?? [...(actor?.items ?? [])].flatMap(i => i.system?.rules ?? []);
  return rules
    .filter(r => r?.key === "FastHealing" && r.type === "regeneration" && !r.ignored && (r.test?.() ?? true))
    .map(r => ({ by: r.deactivatedBy ?? [], value: r.value }));
}
const isRegenCard = message => {
  const key = "PF2E.Encounter.Broadcast.FastHealing.regeneration.ReceivedMessage",
    l = game.i18n.localize(key);
  return !!l && l !== key && String(message.flavor ?? "").includes(l);
};
/** What a damage-taken card's blow dealt, or null when nothing got through. */
function dealtOn(message) {
  const flat = foundry.utils.flattenObject(game.i18n.translations?.PF2E?.Actor?.ApplyDamage ?? {}),
    ctx = message?.flags?.pf2e?.context ?? {};
  if (ctx.type !== "damage-taken" || message.flags.pf2e.appliedDamage?.isHealing || (ctx.domains ?? []).includes("healing-received"))
    return null;
  if (damageWords(message.content, { none: [flat.TakesNoDamage, flat.ShieldAbsorbsAll, flat.StartsTakingDamage] }) === "none") return null;
  return message.flags?.[ID]?.dealt ?? dealtFromOptions(ctx.options);
}
const turnKey = c => (c?.combatant ? `${c.id}:${c.round}:${c.combatant.id}` : null);
/** The blows that have it switched off now: within a round, and not one PF2e's undo took back. */
const hitsNow = actor => {
  const h = actor.flags?.[ID]?.regenHit;
  if (!h || (game.time?.worldTime ?? 0) - h.at > (CONFIG.time?.roundTime || 6)) return [];
  return (h.cards ?? []).filter(c => !game.messages.get(c.id)?.flags?.pf2e?.appliedDamage?.isReverted);
};
/** Keep a blow that switches the creature's regeneration off (active GM, queued). */
export async function noteRegenHit(message) {
  const actor = message?.actor,
    list = regensOf(actor).flatMap(r => r.by);
  if (!list.length) return null;
  const by = regenStop(dealtOn(message), list);
  if (!by) return null;
  const cards = [...hitsNow(actor).filter(c => c.id !== message.id), { id: message.id, by }].slice(-6);
  await actor.update({ [`flags.${ID}.regenHit`]: { at: game.time?.worldTime ?? 0, cards, off: actor.flags?.[ID]?.regenHit?.off ?? null } });
  return by;
}
/** At its turn's start: what switched off the regeneration that heals this much, or null. It stays off to the end of this turn. */
async function regenAtTurn(actor, amount) {
  const hits = hitsNow(actor),
    all = regensOf(actor),
    same = all.filter(r => Number(r.value) === amount),
    these = same.length ? same : all;
  const by = hits.find(h => these.length && these.every(r => r.by.includes(h.by)))?.by ?? null;
  if (actor.flags?.[ID]?.regenHit)
    await actor.update({ [`flags.${ID}.regenHit`]: { at: game.time?.worldTime ?? 0, cards: [], off: by ? turnKey(game.combat) : null } });
  return by;
}
/** Does a regeneration keep this creature from dying now? message: the card of the blow that brings it down, which may switch it off. */
export function regenWorks(actor, message = null) {
  const off = actor?.flags?.[ID]?.regenHit?.off;
  if (off && off === turnKey(game.combat)) return false;
  const hits = hitsNow(actor ?? {}).map(h => h.by),
    dealt = message ? dealtOn(message) : null;
  return regensOf(actor).some(r => !regenStop(dealt, r.by) && !hits.some(b => r.by.includes(b)));
}

/** The actions stun took from a creature this turn (for the Encounter Runner): 0 unless this combat and round. */
export const stunReductionOf = (actor, combat = game.combat) =>
  Math.max(
    stunReduced(actor?.flags?.[ID]?.stunReduction, combat?.id, combat?.round),
    stunReduced(actor?.flags?.[WORKBENCH]?.stunReduction, combat?.id, combat?.round)
  ); /* review 5: whichever names this round */

/** Wire the hooks (main.mjs, at init). */
export function turnHooks() {
  /* review 3: stunned straight away, not queued behind card jobs, so it is done before the Runner settles on the turn */
  Hooks.on("pf2e.startTurn", combatant => {
    if (isActiveGM()) reduceStunned(combatant).catch(e => console.error(`${ID} | stunned`, e));
  });
  Hooks.on("pf2e.endTurn", combatant => {
    if (!isActiveGM()) return;
    const end = { ...turnEndTime(combatant), round: roundOfEnd(combatant) };
    later(() => reduceFrightened(combatant, end));
  }); /* 0.13.3: the time read before the queue */
  Hooks.on("createChatMessage", message => {
    if (!isActiveGM()) return;
    if (message.flags?.pf2e?.context?.type === "damage-taken") {
      if (regensOf(message.actor).some(r => r.by.length)) later(() => noteRegenHit(message));
      return;
    }
    const kind = turnCardKind(message);
    if (!kind) return;
    const end = turnEndKey(message.actor);
    later(() => handleTurnCard(message, kind, end));
  });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    renderStun(message, html);
  });
}
