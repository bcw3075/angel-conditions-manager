/* Smite (0.12.1): PF2e puts Effect: Smite on the champion, marks the enemy and ends it at the start of the champion's next turn. This
   keeps it going while the marked enemy stays hostile (see smitelogic.mjs), ends an earlier Smite when it is used again, and ends an
   extended one when the enemy leaves the fight or the encounter ends. Active GM's page, in an encounter. */
import { ID, restoreCopies, nameHidden as nameRuleHides } from "./effect.mjs";
import { askUndo, button, docSync, esc, isActiveGM, isTurnOf, later, undoFor, undoOnce } from "./shared.mjs";
import { hostileAct } from "./maneuvers.mjs";
import { endedRound } from "./spellendlogic.mjs";
import {
  SMITE_EFFECT,
  ENDS_ON_HOSTILE,
  ENDS_PART,
  hostileEnds,
  onHostile,
  onEnemyTurnEnd,
  hostileToSmiter,
  smiteWords,
} from "./smitelogic.mjs";

const on = () => {
  try {
    return game.settings.get(ID, "afterEffects");
  } catch {
    return false;
  }
};
const Forced = v => new foundry.data.operators.ForcedReplacement(v);
const sourceOf = e => e?._stats?.compendiumSource ?? e?.flags?.core?.sourceId ?? null;
const isSmite = e => e?.type === "effect" && sourceOf(e) === SMITE_EFFECT;
const markOf = e => (e?.system?.rules ?? []).find(r => r.key === "TokenMark")?.uuid ?? null;
const stateOf = e => e?.flags?.[ID]?.smite ?? null;
const restoring = new Set(); /* effects an Undo is putting back: not a new use of Smite (review 1) */

/** Every Smite effect on the encounter's creatures, with its champion and marked enemy. */
function smites(combat) {
  const out = [];
  for (const c of combat?.combatants ?? [])
    for (const e of c.actor?.itemTypes?.effect ?? []) {
      if (!isSmite(e)) continue;
      const mark = markOf(e),
        tok = mark ? docSync(mark) : null;
      out.push({
        effect: e,
        champion: c.actor,
        championTok: c.token,
        enemyTok: tok,
        enemy: tok?.actor ?? null,
        enemyCombatant: tok ? (combat.combatants.find(x => isTurnOf(x, tok)) ?? null) : null,
      });
    }
  return out;
}

const nameHidden = tok => !!tok?.hidden || nameRuleHides(tok);

async function card(kind, s, data = {}) {
  const e = { kind, champion: s.championTok?.name ?? s.champion?.name, enemy: s.enemyTok?.name ?? "its target" };
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor: s.champion, token: s.championTok }),
    content: `<p>${esc(smiteWords(e))}</p>`,
    whisper: s.enemyTok && nameHidden(s.enemyTok) ? ChatMessage.implementation.getWhisperRecipients("GM").map(u => u.id) : [],
    flags: { [ID]: { handled: true, smiteCard: { ...e, actor: s.champion.uuid, effect: s.effect.id, undone: false, ...data } } },
  });
}

/** What a hostile action takes away of this effect: the effect itself, or (ENDS_PART, 0.14.4) only the condition it gave; null when
    nothing of it ends (the condition is gone already, or the rank is too high). */
function endingOf(actor, e) {
  const part = ENDS_PART[sourceOf(e)];
  if (!part) return e;
  if ((Number(e.system?.level?.value) || 0) >= part.below) return null;
  return (
    (actor.itemTypes?.condition ?? []).find(
      c => c.slug === part.condition && (c.flags?.system ?? c.flags?.pf2e)?.grantedBy?.id === e.id && actor.items.has(c.id)
    ) ?? null
  );
}

/** A card posted: does its hostile action end an effect that lasts only while someone stays peaceful (in or out of an encounter)? */
export async function hostileEndsEffects(message) {
  if (!isActiveGM() || !on() || message.flags?.[ID]?.smiteCard) return;
  const scene = message.token?.parent ?? canvas?.scene;
  if (!scene) return;
  const found = [];
  for (const t of scene.tokens)
    for (const e of t.actor?.itemTypes?.effect ?? []) {
      const mode = ENDS_ON_HOSTILE[sourceOf(e)];
      if (mode && endingOf(t.actor, e) && !found.some(f => f.effect === e)) found.push({ tok: t, effect: e, mode });
    }
  if (!found.length) return;
  const act = await hostileAct(message);
  if (!act?.by) return;
  const by = await fromUuid(act.by).catch(() => null);
  for (const f of found) {
    const origin = f.effect.system?.context?.origin?.actor ?? null,
      o = origin ? await fromUuid(origin).catch(() => null) : null;
    if (
      !hostileEnds(
        { ...act, byAlliance: by?.alliance ?? null },
        { mode: f.mode, bearer: f.tok.actor.uuid, origin, originAlliance: o?.alliance ?? null }
      )
    )
      continue;
    const gone = f.tok.actor.items.get(f.effect.id) ? endingOf(f.tok.actor, f.effect) : null;
    if (!gone) continue;
    const kept = gone.toObject(),
      part = gone === f.effect ? null : gone.name.toLowerCase(),
      name = f.effect.name.replace(/^(Spell )?Effect:\s*/i, "");
    await f.tok.actor.deleteEmbeddedDocuments("Item", [gone.id]);
    const e = { kind: `hostile-${f.mode}`, champion: f.tok.name, effect: name, part };
    await ChatMessage.implementation.create({
      speaker: ChatMessage.implementation.getSpeaker({ actor: f.tok.actor, token: f.tok }),
      content: `<p>${esc(smiteWords(e))}</p>`,
      whisper: nameHidden(f.tok) ? ChatMessage.implementation.getWhisperRecipients("GM").map(u => u.id) : [],
      flags: { [ID]: { handled: true, smiteCard: { ...e, actor: f.tok.actor.uuid, effect: name, kept, undone: false } } },
    });
  }
}

/** A card posted: did a marked enemy take a hostile action against its champion or an ally? */
export async function smiteHostile(message) {
  if (!isActiveGM() || !on() || message.flags?.[ID]?.smiteCard) return;
  const combat =
    game.combats?.find(c => c.started && c.combatants.some(x => x.actor && x.actor.uuid === message.actor?.uuid)) ?? game.combat;
  if (!combat?.started) return;
  const list = smites(combat).filter(s => s.enemy && s.enemyCombatant && !s.enemyCombatant.isDefeated);
  if (!list.length) return;
  const act = await hostileAct(message);
  if (!act?.by) return;
  for (const s of list) {
    if (!hostileToSmiter(act, { enemy: s.enemy.uuid, champion: { id: s.champion.uuid, alliance: s.champion.alliance ?? null } })) continue;
    if (!s.champion.items.get(s.effect.id) || s.effect.isExpired) continue; /* review 3: gone or run out while this waited */
    const enemyTurn = combat.combatant?.id === s.enemyCombatant.id,
      enemyActed = !enemyTurn && combat.turns.indexOf(s.enemyCombatant) < (combat.turn ?? 0);
    const r = onHostile(stateOf(s.effect), { round: combat.round, enemyTurn, enemyActed });
    if (r.extended) {
      /* the module takes the clock over: PF2e would end it at the start of the champion's turn */
      const was = { duration: foundry.utils.deepClone(s.effect.system.duration), start: foundry.utils.deepClone(s.effect.system.start) };
      await s.effect.update({
        "system.duration": { value: -1, unit: "unlimited", expiry: null, sustained: false },
        [`flags.${ID}.smite`]: Forced({ ...r.state, combat: combat.id }),
      });
      await card("extended", s, { was });
    } else await s.effect.update({ [`flags.${ID}.smite`]: Forced({ ...r.state, combat: combat.id }) });
  }
}

async function end(kind, s) {
  const kept = s.effect.toObject();
  await s.champion.deleteEmbeddedDocuments("Item", [s.effect.id]);
  return card(kind, s, { kept });
}

/** The end of a creature's turn: the Smites that mark it are kept, extended or ended. */
export async function smiteTurnEnd(combatant, round = combatant?.parent?.round) {
  if (!isActiveGM() || !on()) return;
  const combat = combatant?.parent;
  if (!combat) return;
  for (const s of smites(combat)) {
    if (s.enemyCombatant?.id !== combatant.id) continue;
    const r = onEnemyTurnEnd(stateOf(s.effect), round);
    if (r.action === "end") await end("ended", s);
    else if (r.state && stateOf(s.effect)) await s.effect.update({ [`flags.${ID}.smite`]: Forced({ ...r.state, combat: combat.id }) });
  }
}

/** Any turn's start: an extended Smite whose enemy is defeated or gone from the encounter ends. */
export async function smiteSweep(combat) {
  if (!isActiveGM() || !on() || !combat) return;
  for (const s of smites(combat))
    if (stateOf(s.effect)?.through != null && (!s.enemyCombatant || s.enemyCombatant.isDefeated)) await end("gone", s);
}

/** The GM's Undo of an extension or an ending. */
export async function undoSmite(message) {
  return undoOnce(message, "smiteCard", async d => {
    /* code review CM-2 (0.13.5): the one Undo */
    const doc = await fromUuid(d.actor).catch(() => null),
      actor = doc?.actor ?? doc;
    if (!actor) return false;
    if (d.kept) {
      /* 0.14.4: a condition its effect gave goes back only while that effect is still on */
      const from = d.part ? (d.kept.flags?.pf2e ?? d.kept.flags?.system)?.grantedBy?.id : null;
      if (from && !actor.items.get(from)) {
        ui.notifications?.warn(`${d.effect} has ended since, so nothing was put back.`);
        return false;
      }
      if (!actor.items.get(d.kept._id)) {
        restoring.add(d.kept._id);
        try {
          await restoreCopies(actor, [d.kept]);
        } finally {
          restoring.delete(d.kept._id);
        }
      }
    } else if (d.was) {
      const e = actor.items.get(d.effect);
      if (!e) return false;
      await e.update({ "system.duration": d.was.duration, "system.start": d.was.start, [`flags.${ID}.smite`]: Forced(null) });
    }
  }); /* review 7: marked once done */
}
undoFor("smiteCard", undoSmite);

export function smiteHooks() {
  Hooks.on("createChatMessage", message => {
    /* 0.13.10 (found in play 2026-12-12): a card the Encounter Runner stamps `handled` still shows a hostile act. Reading it applies
       nothing of the Runner's (cm-1 is about applying), and skipping it ended a champion's Smite after the Runner's monster had
       attacked twice. Only this module's own cards are left out (smiteHostile and hostileEndsEffects skip their smiteCard). */
    if (isActiveGM() && on() && message.flags?.pf2e?.context?.type) {
      later(() => smiteHostile(message));
      later(() => hostileEndsEffects(message));
    }
  });
  Hooks.on("pf2e.endTurn", combatant => {
    /* 0.13.10 (found live): when the marked enemy is last in the order, PF2e calls this after the round has moved on, so the ended
       turn's round is read here, at once, by endedRound (combat.previous moves on); counting the new round ended an
       extended Smite one round early. */
    const round = endedRound(combatant?.parent, combatant?.id);
    if (isActiveGM() && on()) later(() => smiteTurnEnd(combatant, round));
  });
  Hooks.on("pf2e.startTurn", combatant => {
    if (isActiveGM() && on()) later(() => smiteSweep(combatant?.parent));
  });
  /* Smite used again: the earlier one ends ("Your current Smite ends if you use the Smite action again") */
  Hooks.on("createItem", item => {
    if (!isActiveGM() || !on() || !isSmite(item) || !item.actor || restoring.has(item.id)) return;
    later(async () => {
      const actor = item.actor,
        tok = actor.token ?? actor.getActiveTokens?.(false, true)?.[0] ?? null;
      for (const e of actor.itemTypes.effect.filter(
        x => isSmite(x) && x.id !== item.id && (x._stats?.createdTime ?? 0) <= (item._stats?.createdTime ?? Infinity)
      )) {
        const mark = markOf(e),
          enemyTok = mark ? docSync(mark) : null;
        await end("replaced", { effect: e, champion: actor, championTok: tok, enemyTok }); /* review 2: a card, with the Undo */
      }
    });
  });
  /* a champion taken out of the encounter: its extended Smite has no clock left */
  Hooks.on("deleteCombatant", combatant => {
    if (!isActiveGM() || !on()) return;
    later(async () => {
      const ids = (combatant.actor?.itemTypes?.effect ?? []).filter(e => isSmite(e) && stateOf(e)?.through != null).map(e => e.id);
      if (ids.length) await combatant.actor.deleteEmbeddedDocuments("Item", ids).catch(() => null);
    });
  });
  /* the encounter ends: an extended Smite (no clock of its own any more) ends with it */
  Hooks.on("deleteCombat", combat => {
    if (!isActiveGM() || !on()) return;
    later(async () => {
      for (const c of combat.combatants) {
        const ids = (c.actor?.itemTypes?.effect ?? []).filter(e => isSmite(e) && stateOf(e)?.through != null).map(e => e.id);
        if (ids.length) await c.actor.deleteEmbeddedDocuments("Item", ids).catch(() => null);
      }
    });
  });
}

/** The card's Undo, for a GM. */
export function renderSmite(message, html) {
  const d = message?.flags?.[ID]?.smiteCard;
  if (!d || !html?.querySelector) return;
  html.querySelector(".acm-smite")?.remove();
  const box = document.createElement("div");
  box.className = "acm-smite";
  if (d.undone) {
    const p = document.createElement("p");
    p.style.margin = "4px 0 0";
    p.textContent = smiteWords({ ...d, undone: true });
    box.append(p);
  } else if (game.user.isGM && (d.kept || d.was)) {
    box.append(button("Undo", () => askUndo(message, "smiteCard"), { style: "margin-top:4px;", what: "smite" }));
  }
  if (!box.childNodes.length) return;
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}
