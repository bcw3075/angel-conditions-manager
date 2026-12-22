/* Turn start and end (0.7.0, cm-6): stunned at the start of a creature's turn, frightened at its end, and the persistent damage
   (and fast healing or regeneration) PF2e rolls then, applied with the recovery flat check. These were PF2e Workbench's; this module
   does them for every creature, the Encounter Runner's monsters included, exactly where Workbench did (they belong to the creature's
   turn, not to a card, so cm-1's card rule doesn't apply). All of it runs on the active GM's page only, where PF2e fires its turn
   events. */
import { ID, nameHidden } from "./effect.mjs";
import { askUndo, button, docSync, esc, isActiveGM, later, undoFor, undoOnce } from "./shared.mjs";
import {
  WORKBENCH,
  DOUBLE_FRIGHT,
  stunPlan,
  stunFlag,
  stunReduced,
  stunWords,
  isPersistentDamage,
  isPersistentHealing,
} from "./turnlogic.mjs";
import { takingOver, workbenchDoes } from "./takeover.mjs";
import { copiesOf, lowerCondition, restoreLowered, turnEndTime } from "./sources.mjs";
import { auraAtTurnEnd } from "./lowering.mjs";

/** The creature and the minions that act on its turn (they have no combatant of their own: PF2e makes none for the minion trait): a
    character's familiar, and minion-trait creatures on its scene owned by the same players. */
function actorsOfTurn(combatant) {
  const actor = combatant?.actor;
  if (!actor) return [];
  const out = [actor];
  if (actor.isOfType?.("character")) {
    if (actor.familiar) out.push(actor.familiar);
    /* review 12: a minion goes with its own master: PF2e's link when it has one (a familiar's master), otherwise the character a
       player who owns it has as their own */
    const scene = combatant.token?.parent ?? game.scenes.current;
    for (const t of scene?.tokens ?? []) {
      const a = t.actor;
      if (!a || out.includes(a) || !a.traits?.has?.("minion")) continue;
      const master = a.master ?? null;
      if (master ? master === actor : game.users.players.some(u => u.character === actor && a.testUserPermission?.(u, "OWNER")))
        out.push(a);
    }
  }
  return out;
}

/** The roll options' "has this feat" test, by slug. */
/* code review CM-15 (0.13.6): a feat, or an action or ability (an NPC's own copy of the feat), never any other item with that slug */
const hasFeat = (actor, slug) => [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])].some(f => f.slug === slug);

/** Frightened down at the end of the turn. Answers [{ name, from, to }]. */
export async function reduceFrightened(combatant, end = {}) {
  const done = [];
  if (!isActiveGM() || !takingOver("turns") || workbenchDoes("decreaseFrightenedConditionEachTurn")) return done;
  const combat = combatant?.combat ?? combatant?.parent;
  /* the round the turn belonged to: when the last turn of a round ends, the combat already counts the next one (seen live) */
  const round = combat?.previous?.combatantId === combatant?.id && combat.previous.round != null ? combat.previous.round : combat?.round;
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
    if (s.changes) await restoreLowered(actor, s.changes);
    else await actor.increaseCondition("stunned", { value: s.lose });
    await actor.unsetFlag(ID, "stunReduction");
    if (game.modules.get(WORKBENCH)?.active && actor.flags?.[WORKBENCH]?.stunReduction) await actor.unsetFlag(WORKBENCH, "stunReduction");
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
  box.style.cssText = "margin-top:4px;font-size:var(--font-size-12, 12px);";
  if (s.undone) {
    const p = document.createElement("p");
    p.style.margin = "2px 0";
    p.textContent = "Undone by the GM: the stunned value is back.";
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
export async function handleTurnCard(message, kind = turnCardKind(message)) {
  if (!kind || !isActiveGM() || !takingOver("turns")) return null;
  if (kind === "damage" && workbenchDoes("applyPersistentDamage")) return null;
  if (kind === "healing" && workbenchDoes("applyPersistentHealing")) return null;
  if (message.flags?.[ID]?.turnApplied) return null;
  await message.update({
    [`flags.${ID}.turnApplied`]: kind,
  }); /* the queue runs one job at a time; cleared again if the apply fails (review 11) */
  try {
    return await applyTurnCard(message, kind);
  } catch (e) {
    await message.unsetFlag(ID, "turnApplied").catch(() => {});
    throw e;
  }
}

async function applyTurnCard(message, kind) {
  const actor = message.actor,
    token = message.token ?? actor.getActiveTokens?.()[0]?.document ?? null;
  const rolls = message.rolls;
  if (kind === "damage") {
    const condition = docSync(message.flags?.pf2e?.origin?.uuid ?? "") ?? null;
    const item = condition?.isOfType?.("condition") ? condition : (message.item ?? null);
    const rollOptions = new Set([...(item?.getRollOptions?.("item") ?? []), ...(actor.getSelfRollOptions?.() ?? [])]);
    await actor.applyDamage({ damage: rolls[0], token, item, rollOptions });
    /* review 7: Workbench rolls recovery only inside its own apply, so its apply setting (checked above) is the one that counts */
    if (item?.isOfType?.("condition") && item.actor) await item.rollRecovery();
    return { kind, recovery: !!item?.isOfType?.("condition") };
  }
  const amount = rolls.reduce((s, r) => s + (Number(r.total) || 0), 0);
  if (amount > 0)
    await actor.applyDamage({ damage: -amount, token, skipIWR: true, rollOptions: new Set(actor.getSelfRollOptions?.() ?? []) });
  return { kind, amount };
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
    const end = turnEndTime(combatant);
    later(() => reduceFrightened(combatant, end));
  }); /* 0.13.3: the time read before the queue */
  Hooks.on("createChatMessage", message => {
    if (!isActiveGM()) return;
    const kind = turnCardKind(message);
    if (!kind) return;
    later(() => handleTurnCard(message, kind));
  });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    renderStun(message, html);
  });
}
