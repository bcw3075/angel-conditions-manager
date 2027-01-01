/* Dying, wounded and unconscious (0.8.0, cm-6 part 2): knocked out at 0 HP, damage while dying, recovery checks and their results, back
   up at 1 HP or more, wounded when dying goes, falling unconscious drops what is held, the initiative move, and wounded ending on Treat
   Wounds (after.mjs calls `treatWoundsEnds`). These were PF2e Workbench's (all but the last two); this module does them by the rules for
   every character, the Encounter Runner's fights included: they belong to the creature, not to a card (cm-1's card rule doesn't apply to
   a damage-taken card; it does to a recovery check card). All of it runs on the active GM's page, one job at a time (main.mjs's queue).
   Each change gets a card with the GM's Undo. */
import { ID, nameHidden } from "./effect.mjs";
import { isCastCard } from "./logic.mjs";
import {
  actorsAround,
  askActiveGM,
  button as cardButton,
  askUndo,
  docSync,
  esc,
  gmIds,
  isActiveGM,
  later,
  onAsk,
  tokenOf,
  undoFor,
  undoOnce,
  tellAsker,
  isTurnOf,
} from "./shared.mjs";
import { takingOver, workbenchDoes } from "./takeover.mjs";
import { REROLL_WITHIN } from "./commonlogic.mjs";
import { slugOfItem } from "./turnlogic.mjs";
import { abilitiesAtZero, actorsOfTurn, regenWorks } from "./turns.mjs";
import {
  goesDying,
  hitFacts,
  hpChange,
  damageWords,
  knockOut,
  hurtWhileDying,
  afterRecovery,
  isRecoveryCard,
  dyingAtRoll,
  FEATS,
  USED,
  usedEffect,
  sparedWounded,
  ferocity,
  initiativeBefore,
  heldItems,
  dyingWords,
  enemyAtZero,
  atZeroAbility,
  regenCap,
} from "./dyinglogic.mjs";

const on = () => takingOver("dying");

/* ---------- who gets the dying rules (0.9.0, cm-7) ---------- */
/** The flag the GM's "Knocked out instead" sets on a creature: it gets the dying rules from then on (a significant creature). */
const MARK = "dyingRules";
/** Characters and familiars, and any creature the GM gave the dying rules. */
export const usesDying = actor => !!actor && goesDying(actor.type, { marked: actor.flags?.[ID]?.[MARK] === true });
const isUndead = actor => actor?.modeOfBeing === "undead" || !!actor?.traits?.has?.("undead");
const isConstruct = actor => !!actor?.traits?.has?.("construct");
const EB = "lythara-encounter-builder";
/** The Encounter Runner wakes its own sleeping monsters on harm (its wakeOnHarm: an NPC no player owns, in a started fight, while Encounter
    Builder is on): those are left to it, so the two never both wake one (the Runner keeps its own record of who woke). */
function runnerWakes(actor) {
  if (!game.modules.get(EB)?.active || !actor?.isOfType?.("npc") || actor.hasPlayerOwner) return false;
  /* review 0.9.0: the Runner's page must be online (its wakeOnHarm runs only there) */
  let name = null;
  try {
    name = game.settings.get(EB, "runner");
  } catch {
    return false;
  }
  if (!game.users?.getName?.(name)?.active) return false;
  return (game.combats ?? []).some(c => c.started && c.combatants.some(x => x.token?.actor === actor));
}
/** Asleep or knocked out with HP left (an unconscious that dying didn't give), and nobody else wakes it. */
function canWake(actor) {
  const unc = actor?.getCondition?.("unconscious");
  return !!unc && !unc.isLocked && hpOf(actor) > 0 && !valueOf(actor, "dying") && !runnerWakes(actor);
}

/* ---------- our own changes ---------- */
/* The creatures this page is changing right now: our own hooks (HP, dying removed, unconscious made) leave them alone, so taking dying off
   on a recovery success doesn't also count as "dying lost" a second time. The local hooks of a change run before its promise resolves. */
const quiet = new Map();
async function hushed(actor, fn) {
  const k = actor.uuid;
  quiet.set(k, (quiet.get(k) ?? 0) + 1);
  try {
    return await fn();
  } finally {
    const n = (quiet.get(k) ?? 1) - 1;
    if (n <= 0) quiet.delete(k);
    else quiet.set(k, n);
  }
}
/* review 15: only this page's own changes are ours: a player's change made meanwhile still counts */
/* 0.14.14: hit points are told by the write itself (OURS): a GM who sets them by hand while a job still runs, on this page, still counts */
const OURS = { [ID]: { ours: true } };
const isQuiet = (actor, userId = game.user.id) => !!actor && userId === game.user.id && quiet.has(actor.uuid);

const valueOf = (actor, slug) => Number(actor?.getCondition?.(slug)?.value) || 0;
const hpOf = actor => Number(actor?.system?.attributes?.hp?.value) || 0;
const maxOf = actor => {
  const m = Number(actor?.system?.attributes?.dying?.max);
  return Number.isFinite(m) ? m : 4;
}; /* review 13: 0 at doomed 4 */
const slugs = (actor, type) =>
  (actor?.itemTypes?.[type] ?? [])
    .filter(i => type !== "effect" || !i.isExpired)
    .map(slugOfItem)
    .filter(Boolean);
function combatantOf(actor, token = tokenOf(actor)) {
  for (const c of game.combats ?? []) {
    if (!c.started) continue;
    const x = c.combatants.find(b => (token && isTurnOf(b, token)) || (!token && b.actor === actor));
    if (x) return x;
  }
  return null;
}

/** Its place in a fight that hasn't begun (0.14.11): PF2e marks it defeated there too. */
const waitingOf = actor => {
  for (const c of game.combats ?? []) {
    const x = c.started ? null : c.combatants?.find?.(b => b.actor === actor);
    if (x) return x;
  }
  return null;
};

/** A line to the GMs only, in plain words. */
const tellGM = (actor, text) =>
  ChatMessage.implementation
    .create({
      speaker: ChatMessage.implementation.getSpeaker({ actor, token: tokenOf(actor) }),
      whisper: gmIds(),
      content: `<p>${esc(text)}</p>`,
      flags: { [ID]: { handled: true, dyingLine: { actor: actor.uuid } } },
    })
    .catch(e => console.warn(`${ID} | dying`, e));
const nameOf = actor => tokenOf(actor)?.name ?? actor.name;
/** 0.14.4: one step of a change that may fail without costing the rest: logged, and named in `failed` for the GM's line. */
async function step(failed, what, fn) {
  try {
    return await fn();
  } catch (e) {
    console.error(`${ID} | ${what}`, e);
    failed.push(what);
    return null;
  }
}
const tellFailed = (actor, failed) =>
  failed.length ? tellGM(actor, `Do by hand for ${nameOf(actor)}: ${failed.join("; ")}. It didn't work here.`) : null;
/** A whole job of ours on a creature (0.14.4): hushed, and when it fails the GM is told instead of being left with half of it. */
const change = (actor, fn) =>
  hushed(actor, fn).catch(async e => {
    await tellGM(
      actor,
      `Check ${nameOf(actor)}'s dying, wounded and unconscious by hand: a change to them stopped halfway (${e.message}).`
    );
    throw e;
  });
/** Mark a card as acted on. A card that is gone (deleted since) is no reason to leave the creature as it is (0.14.4). */
const mark = (message, key, value) =>
  message.update({ [`flags.${ID}.${key}`]: value }).catch(e => console.warn(`${ID} | ${key} on ${message.id}`, e));

async function setValue(actor, slug, value) {
  const c = actor.getCondition?.(slug),
    v = Math.max(0, Number(value) || 0);
  if (v <= 0) {
    if (c) await actor.decreaseCondition(slug, { forceRemove: true });
    return;
  }
  if (c) {
    if (c.value !== v) await game.pf2e.ConditionManager.updateConditionValue(c.id, actor, v);
  } else await actor.increaseCondition(slug, { value: v }); /* a new one is made at this value (traps: on one already there it adds) */
}
async function setUnconscious(actor, wanted) {
  const c = actor.getCondition?.("unconscious");
  if (wanted && !c) await actor.increaseCondition("unconscious");
  else if (!wanted && c && !c.isLocked) await actor.decreaseCondition("unconscious", { forceRemove: true });
}
/** Dead: dying at its limit, and the defeated mark (in a fight) or the dead status (outside one). */
async function die(actor, combatant, failed = []) {
  await setValue(actor, "dying", maxOf(actor));
  await step(failed, "marking it dead", () => markDead(actor, combatant));
}
async function markDead(actor, combatant) {
  combatant ??= waitingOf(actor);
  if (combatant) await setDefeated(actor, combatant, true);
  else if (!actor.statuses?.has?.("dead")) await actor.toggleStatusEffect?.("dead", { active: true, overlay: true });
}
/** In a fight PF2e marks a creature that damage brings to 0 HP defeated ("actors dead at zero"), and takes the mark off above 0, by itself. */
function hostMarks(actor, combatant, to = true) {
  if (!combatant) return false;
  if (!to) return true; /* 0.14.11: hit points raised above 0 take the mark off whatever the setting says, in a fight not begun too */
  let v = null;
  try {
    v = game.settings.get("pf2e", "automation.actorsDeadAtZero");
  } catch {
    /* no such setting: nothing to wait for */
  }
  return v === "both" || (v === "npcsOnly" && actor.type === "npc");
}
const pause = ms => new Promise(r => setTimeout(r, ms));
/** The defeated mark with its dead status, on or off. PF2e's own change of the same mark, not awaited by its HP update, is given time to
    finish first: both taking the status off at once throws "ActiveEffect does not exist!" and stops the rest (seen live, 0.14.4), and
    PF2e's toggle of the status with no direction, run twice, puts it back. */
async function setDefeated(actor, combatant, to) {
  const marked = () => !!(combatant.isDefeated || combatant.defeated),
    dead = () => !!actor.statuses?.has?.("dead"),
    done = () => marked() === to && (to || !dead());
  if (hostMarks(actor, combatant, to) && hpOf(actor) <= 0 === to) for (let i = 0; i < 10 && !done(); i++) await pause(50);
  for (let i = 0; i < 3 && !done(); i++) {
    try {
      if (marked() !== to) await (dead() === to ? combatant.update({ defeated: to }) : combatant.toggleDefeated({ to }));
      if (!to && dead()) await actor.toggleStatusEffect?.("dead", { active: false });
    } catch (e) {
      if (i === 2) throw e;
      await pause(100);
    }
  }
}

/** What can be put back by the GM's Undo. */
function snapshot(actor, combatant = combatantOf(actor)) {
  const hp = actor.system?.attributes?.hp ?? {};
  return {
    hp: Number(hp.value) || 0,
    temp: Number(hp.temp) || 0,
    dying: valueOf(actor, "dying"),
    wounded: valueOf(actor, "wounded"),
    unconscious: !!actor.hasCondition?.("unconscious"),
    prone: !!actor.hasCondition?.("prone"),
    dead: !!actor.statuses?.has?.("dead"),
    defeated: !!(combatant?.isDefeated ?? combatant?.defeated),
    combat: combatant?.parent?.id ?? null,
    combatant: combatant?.id ?? null,
    initiative: combatant?.initiative ?? null,
  };
}
async function restore(actor, s, { keepHp = false } = {}) {
  if (!s) return;
  await hushed(actor, async () => {
    if (!keepHp && (hpOf(actor) !== s.hp || Number(actor.system?.attributes?.hp?.temp ?? 0) !== s.temp))
      await actor.update({ "system.attributes.hp.value": s.hp, "system.attributes.hp.temp": s.temp }, { ...OURS });
    await setValue(actor, "dying", s.dying);
    await setValue(actor, "wounded", s.wounded);
    /* 0.14.15: nobody is awake at 0 HP: with the knock-out taken back and the HP still at 0, it stays unconscious */
    if (!s.dying) await setUnconscious(actor, s.unconscious || (hpOf(actor) <= 0 && usesDying(actor)));
    /* falling unconscious left it prone; the Undo takes that prone back too when it wasn't prone before (seen live in 0.8.0) */
    if (s.prone === false && !actor.hasCondition?.("unconscious")) {
      const p = actor.getCondition?.("prone");
      if (p && !p.isLocked) await actor.decreaseCondition("prone", { forceRemove: true });
    }
    const combat = s.combat ? game.combats.get(s.combat) : null,
      cb = combat?.combatants.get(s.combatant) ?? null;
    if (cb) {
      await putClocksBack(s.clocks);
      if (!s.defeated && hpOf(actor) <= 0 && hostMarks(actor, cb)) await pause(150); /* 0 HP put back: PF2e's own mark comes first */
      if (!!(cb.isDefeated ?? cb.defeated) !== s.defeated) await setDefeated(actor, cb, s.defeated);
      if (s.initiative != null && cb.initiative !== s.initiative) await setInitiative(combat, cb, s.initiative);
    } else if (!!actor.statuses?.has?.("dead") !== s.dead && waitingOf(actor)) await setDefeated(actor, waitingOf(actor), s.dead);
    else if (!!actor.statuses?.has?.("dead") !== s.dead) await actor.toggleStatusEffect?.("dead", { active: s.dead, overlay: true });
  });
}

/* ---------- the initiative move ---------- */
/** Give a combatant a new initiative without handing the turn on (traps: an initiative change during a turn can move the turn pointer;
    the turn is saved again by the creature whose turn it is, with diff off). */
async function setInitiative(combat, combatant, initiative) {
  const keep = combat.combatant?.id ?? null,
    from = combatant.initiative,
    place = id => combat.turns.findIndex(t => t.id === id),
    toCome = () => place(combatant.id) > place(keep);
  const before = toCome();
  await combatant.update({ initiative }, { turnEvents: false });
  const at = keep ? place(keep) : -1;
  if (at >= 0) await combat.update({ turn: at }, { diff: false, turnEvents: false });
  return moveClocks(combatant.actor, from, initiative, keep ? Number(before) - Number(toCome()) : 0);
}
/** 0.14.4: PF2e ends a timed effect at the initiative kept in its start, so this module's effects counted on a creature go with it
    when it moves. rounds: 1 when its turn was still to come this round and now isn't (its next turn is a round later), -1 the other
    way round, else 0. Answers what it changed, for the Undo: [{ actor, id, was, now }]. */
async function moveClocks(who, from, to, rounds = 0) {
  const out = [];
  if (!who || from == null || from === to) return out;
  for (const { actor } of actorsAround())
    for (const e of actor.itemTypes?.effect ?? []) {
      const start = e.system?.start;
      if (!e.flags?.[ID]?.timed || !start || start.initiative !== from) continue;
      if (!["turn-start", "turn-end"].includes(e.system.duration?.expiry)) continue;
      const on = e.origin ?? (actor.isOfType?.("familiar") ? (actor.master ?? actor) : actor);
      if (on !== who && on?.uuid !== who.uuid) continue;
      const was = { ...start },
        now = { ...start, initiative: to, value: start.value + rounds * (CONFIG.time?.roundTime || 6) };
      await e
        .update({ "system.start": now })
        .then(() => out.push({ actor: actor.uuid, id: e.id, was, now }))
        .catch(err => console.warn(`${ID} | the time of ${e.name}`, err));
    }
  return out;
}
/** The Undo of that, for each effect still as it was left. */
async function putClocksBack(list = []) {
  for (const c of list ?? []) {
    const doc = docSync(c.actor),
      e = (doc?.actor ?? doc)?.items?.get(c.id),
      s = e?.system?.start;
    if (s && s.initiative === c.now.initiative && s.value === c.now.value)
      await e.update({ "system.start": c.was }).catch(err => console.warn(`${ID} | the time of ${e.name}`, err));
  }
}
/** Player Core: a character knocked out moves its initiative to directly before the creature or effect that reduced it to 0 HP. by: that
    creature's combatant (the damage's origin), else the creature whose turn it is; none when that is the character itself (its own
    persistent damage at the end of its turn). Answers the name it went before, or null. snap: gets the effects whose time moved along. */
async function moveBefore(combatant, by, snap = null) {
  const combat = combatant?.parent;
  if (!combat?.started || !by || by.id === combatant.id || by.initiative == null) return null;
  const others = combat.combatants.filter(c => c.id !== combatant.id && c.id !== by.id && c.initiative != null).map(c => c.initiative);
  const to = initiativeBefore(by.initiative, others);
  if (combatant.initiative === to) return null;
  const clocks = await setInitiative(combat, combatant, to);
  if (snap && clocks.length) snap.clocks = clocks;
  /* review 6: a creature players can't see, or whose name they can't, isn't named on a card they see (PF2e hides token names from players only
     when "tokens set name visibility" is on: seen live in 0.8.0) */
  if (by.hidden || by.token?.hidden || nameHidden(by.token)) return true; /* the card then says "the creature whose turn it was" */
  return by.token?.name ?? by.name ?? null;
}
/** Whose turn it drops before: "directly before the turn in which you were reduced to 0 Hit Points" (0.14.14: the turn, not the attacker,
    which may have used a reaction). None in its own turn, nor by its own doing: its persistent damage comes as its turn ends, when the next
    one's has begun. facts.turn: whose turn it was when the blow came (jobs wait, and "Knocked out instead" may be pressed much later). */
function moverFor(combatant, { origin = null, turn = null } = {}) {
  const combat = combatant?.parent;
  if (!combat) return null;
  if (origin && origin === combatant.actor?.uuid) return null;
  const at = (turn && combat.combatants.find(c => c.id === turn)) || combat.combatant;
  return at && at.id !== combatant.id ? at : null;
}
const turnNow = actor => (actor ? (combatantOf(actor)?.parent?.combatant?.id ?? null) : null);

/* ---------- wounded ---------- */
/** Losing dying: wounded 1 or +1, unless Numb to Death (when it regained HP: healed) or Bounce Back spares it (once a day each). Answers { wounded, woundedFrom, spared, made }. */
async function woundOnLosing(actor, { healed = false } = {}) {
  const from = valueOf(actor, "wounded"),
    failed = [];
  const out = await step(failed, "its wounded value", () => woundOr(actor, from, healed));
  await tellFailed(actor, failed);
  return out ?? { wounded: valueOf(actor, "wounded"), woundedFrom: from, spared: null, made: [] };
}
async function woundOr(actor, from, healed) {
  const spared = sparedWounded(slugs(actor, "feat"), slugs(actor, "effect"), { healed });
  if (spared) {
    const name = spared === "numb" ? "Numb to Death (used)" : "Bounce Back (used)",
      img = spared === "numb" ? "icons/magic/death/hand-dirt-undead-zombie.webp" : "icons/magic/life/ankh-gold-blue.webp";
    const [e] = await actor.createEmbeddedDocuments("Item", [usedEffect(USED[spared], name, img)]);
    return { wounded: from, woundedFrom: from, spared, made: e ? [e.id] : [] };
  }
  await actor.increaseCondition("wounded");
  return { wounded: valueOf(actor, "wounded"), woundedFrom: from, spared: null, made: [] };
}

/** Wounded ends when Treat Wounds restores HP (Player Core): called by the after-effects for a successful Treat Wounds (not Battle
    Medicine) on a patient below full HP. Answers the wounded value it had, or null. */
export async function treatWoundsEnds(actor) {
  if (!actor || !on()) return null; /* review 17: the same rule as the rest of dying */
  const w = valueOf(actor, "wounded"),
    hp = actor.system?.attributes?.hp;
  if (!w || !hp || hp.value >= hp.max) return null;
  await hushed(actor, () => setValue(actor, "wounded", 0));
  return w;
}
/** The after-effects' Undo of that. */
export async function putWoundedBack(actor, value) {
  if (actor && value > 0) await hushed(actor, () => setValue(actor, "wounded", value));
}

/* ---------- held items ---------- */
/** Falling unconscious drops what is held (shields and strapped items go back to worn). Answers [{ id, name, was }] (was: the item's
    `system.equipped` before, for the Undo). */
async function dropHeld(actor, failed = []) {
  if (!actor?.isOfType?.("character")) return [];
  const inv = [...(actor.inventory?.contents ?? actor.inventory ?? [])];
  const items = inv.map(i => ({ id: i.id, held: !!i.isHeld, type: i.type, traits: [...(i.traits ?? [])] }));
  const { drop, stow } = heldItems(items),
    out = [];
  for (const id of [...drop, ...stow]) {
    const it = actor.items.get(id);
    if (!it) continue;
    const was = foundry.utils.deepClone(it.system?.equipped ?? {});
    const done = await step(failed, `dropping ${it.name}`, async () => {
      await actor.changeCarryType(it, { carryType: drop.includes(id) ? "dropped" : "worn", handsHeld: 0, inSlot: false });
      return true;
    });
    if (done) out.push({ id, name: it.name, was, dropped: drop.includes(id) });
  }
  return out;
}
/** The card's words for them: { items: dropped names, kept: strapped-on names }. */
const heldWords = items => ({
  items:
    items
      .filter(i => i.dropped)
      .map(i => i.name)
      .join(", ") || null,
  kept:
    items
      .filter(i => !i.dropped)
      .map(i => i.name)
      .join(", ") || null,
});
async function putHeldBack(actor, items = []) {
  for (const i of items) {
    const it = actor.items.get(i.id);
    if (it) await it.update({ "system.equipped": i.was }).catch(e => console.warn(`${ID} | held items`, e));
  }
}

/* ---------- cards ---------- */
async function card(actor, token, e, data = {}) {
  const combatant = data.combatant ?? combatantOf(actor, token);
  const name = token?.name ?? actor.name;
  /* test build 1 of 0.9.0: PF2e's playersCanSeeName is false for every NPC token unless its name rule is on (traps), so a monster's
     card was whispered to the GMs though players see its name: read the rule first, as moveBefore does */
  const hidden = !!data.gm || !!token?.hidden || !!combatant?.hidden || nameHidden(token);
  const text = dyingWords({ ...e, name });
  const flags = {
    kind: e.kind,
    actor: actor.uuid,
    words: e,
    snap: data.snap ?? null,
    items: data.items ?? [],
    made: data.made ?? [],
    facts: data.facts ?? null,
    /* 0.14.3: the damage-taken card that made it (PF2e's own undo of that card takes back this one and no other), and for "back up" the
       state before it, for when the healing itself is undone */
    from: data.facts?.from ?? data.from ?? null,
    before: data.before ?? null,
    undone: false,
  };
  const m = await ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor, token }),
    content: `<p>${esc(text)}</p>`,
    whisper: hidden ? ChatMessage.implementation.getWhisperRecipients("GM").map(u => u.id) : [],
    flags: { [ID]: { handled: true, dyingCard: flags } },
  });
  return m;
}

/* ---------- the jobs ---------- */
/** Knocked out at 0 HP (or hit again at 0 HP while not dying). facts: { crit, nonlethal, instant, origin }. Answers the card or null. */
export async function knockout(actor, facts = {}) {
  if (!actor || hpOf(actor) > 0) return null; /* kept up meanwhile (Martyr's Intervention, a heal) */
  const token = tokenOf(actor),
    combatant = combatantOf(actor, token),
    snap = snapshot(actor, combatant);
  if (snap.dead || (snap.defeated && snap.dying >= maxOf(actor))) return null;
  return change(actor, async () => {
    const made = [],
      failed = [];
    /* 0.14.4: a monster with the dying rules keeps its own Ferocity too */
    const kept = facts.noFerocity || snap.dying ? null : staysUp(actor, facts, snap);
    if (kept?.kind === "ferocity") return monsterFerocity(actor, token, combatant, snap, facts, kept);
    const ko = facts.instant
      ? { dying: maxOf(actor), dead: true, unconscious: false }
      : capped(actor, knockOut({ crit: !!facts.crit, nonlethal: !!facts.nonlethal, wounded: snap.wounded, max: maxOf(actor) }), facts);
    /* Orc Ferocity (and its family): 1 HP and wounded +1 instead of dropping, once a day (Incredible Ferocity: once an hour); not when the
       drop would kill outright (review 8: "would be reduced to 0 HP but not immediately killed") */
    const fer =
      !ko.dead && !facts.noFerocity && facts.dropped && !snap.dying
        ? ferocity(slugs(actor, "feat"), slugs(actor, "effect"), { level: actor.level, temp: snap.temp })
        : null;
    if (fer && !snap.unconscious && heroCantReact(actor, combatant)) facts.reactionSpent = "Orc Ferocity"; /* said to the GM on the card */
    else if (fer && !snap.unconscious) {
      await actor.update({ "system.attributes.hp.value": 1, ...(fer.temp != null ? { "system.attributes.hp.temp": fer.temp } : {}) }, { ...OURS });
      const from = snap.wounded;
      await actor.increaseCondition("wounded");
      const [e] = await actor.createEmbeddedDocuments("Item", [
        usedEffect(
          USED.ferocity,
          "Orc Ferocity (used)",
          `systems/${game.system.id}/icons/default-icons/alternatives/ancestries/orc.svg`,
          fer.hours
        ),
      ]);
      if (e) made.push(e.id);
      return card(
        actor,
        token,
        { kind: "ferocity", wounded: valueOf(actor, "wounded"), woundedFrom: from, temp: fer.temp, rampaging: fer.rampaging },
        { snap, made, facts, combatant }
      );
    }
    /* review 7: Deliberate Death is the player's reaction: named on the card, never spent for them */
    const deliberate =
      facts.dropped && slugs(actor, "feat").includes(FEATS.deliberate) && !slugs(actor, "effect").includes(USED.deliberate);
    if (ko.dead) await die(actor, combatant, failed);
    else if (ko.unconscious) await setUnconscious(actor, true);
    else await setValue(actor, "dying", ko.dying);
    /* 0.14.4: a later step that fails (an item that can't be dropped) no longer costs the card, its Undo and the steps after it */
    const items = ko.dead ? [] : ((await step(failed, "dropping what it holds", () => dropHeld(actor, failed))) ?? []);
    /* review 9: the initiative moves only when it is reduced to 0, not when hit again at 0 */
    const moved =
      ko.dead || !facts.dropped
        ? null
        : await step(failed, "moving its initiative", () => moveBefore(combatant, moverFor(combatant, facts), snap));
    await tellFailed(actor, failed);
    /* review 11: the dropped items are on this one card (one Undo) */
    const e = {
      kind: "knockout",
      dying: ko.dying,
      dead: ko.dead,
      crit: !!facts.crit,
      nonlethal: !!facts.nonlethal,
      woundedFrom: snap.wounded,
      moved,
      instant: facts.instant ?? null,
      deliberate,
      ...(ko.regen ? { regen: true } : {}),
      ...heldWords(items),
    };
    return card(actor, token, e, { snap, items, made, facts, combatant });
  });
}

/** While a regeneration works, a dying value stops at 3 (0.14.4). */
const capped = (actor, r, facts = {}) =>
  r.dead ? regenCap(r, { max: maxOf(actor), works: regenWorks(actor, facts.from ? game.messages.get(facts.from) : null) }) : r;

/** What keeps a creature that isn't a character from dying as it comes to 0 HP (0.14.4): { kind: "ferocity"|"falls"|"regen"|"ask", name,
    ... } or null. Its own ability's words (atZeroAbility), or a regeneration that works now. Not when it is killed outright (a death effect,
    massive damage); an undead's "destroyed" is only what 0 HP does to it, so that doesn't count. */
function staysUp(actor, facts, snap) {
  if (!actor.isOfType?.("npc") || (facts.instant && !facts.destroyed)) return null;
  const own = atZeroAbility(abilitiesAtZero(actor)),
    awake = !!facts.dropped && !snap.unconscious; /* a reaction, as it drops */
  const spent = own?.hours && slugs(actor, "effect").includes(USED.ferocity);
  if (own?.kind === "ferocity" && awake && !spent && !(own.limit && snap.wounded >= 3)) {
    if (reactionLeft(actor)) return own;
    facts.reactionSpent = own.name; /* said to the GM on the card of its fall */
  }
  if (own?.kind === "falls") return own;
  if (regenWorks(actor, facts.from ? game.messages.get(facts.from) : null)) return { kind: "regen", name: "Regeneration" };
  return own?.kind === "ask" && awake ? own : null;
}
/** Orc Ferocity is a reaction (0.14.14): not for a character who can't act, or whose reaction the Encounter Builder saw used (it keeps the
    party's boxes in a fight it knows; without it nobody counts them, and the card's Undo is the GM's). */
function heroCantReact(actor, combatant) {
  if (["paralyzed", "petrified", "stunned", "confused"].some(k => actor.hasCondition?.(k))) return true;
  try {
    const api = game.modules.get(EB)?.active ? game.modules.get(EB).api?.fight?.partyReactions : null,
      box = combatant?.parent ? api?.list?.(combatant.parent)?.find(x => x.id === (combatant.token?.id ?? combatant.tokenId)) : null;
    return !!box?.used; /* not its `cant`: that says yes to anyone at 0 HP, which a hero with Orc Ferocity just is */
  } catch (e) {
    console.warn(`${ID} | the Encounter Builder's partyReactions`, e);
    return false;
  }
}
/** Has it a reaction left for its Ferocity (0.14.8; it is a reaction, regained as its turn starts)? The Encounter Builder answers for a
    monster it plays: false is no; true or null (it doesn't count that one, or is an older version) leaves it to what this module knows:
    its own last Ferocity of this fight, unless that was undone. What else a monster the GM plays spent its reaction on isn't known. */
function reactionLeft(actor) {
  try {
    if (game.modules.get(EB)?.active && game.modules.get(EB).api?.fight?.reactionReady?.(actor) === false) return false;
  } catch (e) {
    console.warn(`${ID} | the Encounter Builder's reactionReady`, e);
  }
  const mine = combatantOf(actor);
  if (!mine) return true;
  const last = game.messages.contents.findLast(x => {
    const d = x.flags?.[ID]?.dyingCard;
    return d?.kind === "ferocity" && !d.undone && d.words?.at?.combatant === mine.id;
  });
  return !last || last.flags[ID].dyingCard.words.at.turn !== lastTurnOf(mine);
}
/** The round its last turn began in, as PF2e notes it when a turn starts (null before its first). Not worked out from the order: a
    knock-out, a delay or a removed creature moves that between two blows. */
const lastTurnOf = combatant => combatant.flags?.pf2e?.roundOfLastTurn ?? null;

/** A monster's Ferocity (0.14.4), used without asking as a character's is: 1 HP and wounded +1. The card's Undo is the GM's "Let it die". */
async function monsterFerocity(actor, token, combatant, snap, facts, { name, hours }) {
  const made = [],
    at = combatant ? { combatant: combatant.id, turn: lastTurnOf(combatant) } : null; /* read first: the turn may go on meanwhile */
  await actor.update({ "system.attributes.hp.value": 1 }, { ...OURS });
  await notDead(actor, combatant);
  await actor.increaseCondition("wounded");
  if (hours) {
    const img = `systems/${game.system.id}/icons/default-icons/alternatives/ancestries/orc.svg`;
    const [e] = await actor.createEmbeddedDocuments("Item", [usedEffect(USED.ferocity, `${name} (used)`, img, hours)]);
    if (e) made.push(e.id);
  }
  return card(
    actor,
    token,
    { kind: "ferocity", monster: name, wounded: valueOf(actor, "wounded"), woundedFrom: snap.wounded, at },
    { snap, made, facts, combatant }
  );
}
/** PF2e may have marked it defeated at 0 HP already ("actors dead at zero"): that mark goes, since it isn't. */
async function notDead(actor, combatant) {
  combatant ??= waitingOf(actor);
  if (combatant) await setDefeated(actor, combatant, false);
  else if (actor.statuses?.has?.("dead")) await actor.toggleStatusEffect?.("dead", { active: false });
}

/** Any other creature at 0 HP (0.9.0, cm-7): it dies (destroyed, for undead and constructs), or a nonlethal blow knocks it out unconscious
    at 0 HP. The card has the GM's Undo and "Knocked out instead" (the dying rules for a significant creature). */
export async function enemyDown(actor, facts = {}) {
  if (!actor?.isOfType?.("creature") || usesDying(actor) || hpOf(actor) > 0) return null;
  const token = tokenOf(actor),
    combatant = combatantOf(actor, token),
    snap = snapshot(actor, combatant);
  /* 0.14.4 (D15, seen live): in a started fight PF2e's "actors dead at zero" marks it defeated before the damage card comes. A creature
     this blow brought down from above 0 HP wasn't dead before it: that mark is the blow's, neither a reason to do nothing nor the Undo's */
  if (facts.dropped) snap.dead = snap.defeated = false;
  /* 0.14.4: Ferocity, a regeneration, a vampire: not dead by itself. Already down, another blow changes nothing for these */
  const kept = facts.noSave ? null : staysUp(actor, facts, snap),
    up =
      facts.nonlethal && kept?.kind !== "ferocity"
        ? null
        : kept; /* a nonlethal blow kills nobody; Ferocity keeps its creature from being knocked out too */
  if (up && !facts.dropped) return null;
  if (up?.kind === "ferocity") return change(actor, () => monsterFerocity(actor, token, combatant, snap, facts, up));
  if (up)
    return change(actor, async () => {
      if (up.kind !== "ask") await setUnconscious(actor, true);
      await notDead(actor, combatant);
      return card(actor, token, { kind: "enemy", how: up.kind, by: up.name }, { snap, facts, combatant, gm: true });
    });
  const how = enemyAtZero({
    nonlethal: !!facts.nonlethal && !facts.instant,
    undead: isUndead(actor),
    construct: isConstruct(actor),
    dead: snap.dead || snap.defeated,
    unconscious: snap.unconscious,
  });
  if (!how) return null;
  return change(actor, async () => {
    if (how === "ko") {
      await setUnconscious(actor, true);
      await notDead(actor, combatant);
    } else await markDead(actor, combatant);
    return card(actor, token, { kind: "enemy", how, instant: facts.instant ?? null }, { snap, facts, combatant });
  });
}

/** The GM's "Let it die" on the card of an enemy that something kept from dying (0.14.4): put back, then dead as any other. */
export async function letDie(message) {
  const d = message?.flags?.[ID]?.dyingCard;
  if (!d || d.kind !== "enemy" || d.undone || !game.user.isGM) return false;
  if (!(await undoDying(message))) return false;
  const doc = await fromUuid(d.actor).catch(() => null),
    actor = doc?.actor ?? doc;
  if (!actor) return false;
  if (hpOf(actor) > 0) return true; /* healed since: only the card's own change is taken back */
  await hushed(actor, () => notDead(actor, combatantOf(actor)));
  await enemyDown(actor, { ...(d.facts ?? {}), noSave: true, reactionSpent: null });
  return true;
}

/** The GM's "Knocked out instead" on an enemy's card: what the card did is put back, the creature gets the dying rules from now on, and
    it is knocked out by them (dying 1, 2 on a critical, and the initiative move). */
export async function knockedOutInstead(message) {
  const d = message?.flags?.[ID]?.dyingCard;
  if (!d || d.kind !== "enemy" || d.undone || !game.user.isGM) return false;
  if (!(await undoDying(message))) return false;
  const doc = await fromUuid(d.actor).catch(() => null),
    actor = doc?.actor ?? doc;
  if (!actor) return false;
  await hushed(actor, () => actor.setFlag(ID, MARK, true));
  if (hpOf(actor) <= 0) await hushed(actor, () => notDead(actor, combatantOf(actor))); /* 0.14.4: PF2e's own mark, put back by the Undo */
  /* 0.14.3: the GM's word that it lives: a blow that would have killed outright (massive damage, a death effect) only knocks it out */
  await knockout(actor, { ...(d.facts ?? {}), instant: null, noFerocity: true, reactionSpent: null, dropped: d.facts?.dropped !== false });
  return true;
}

/** Waking (Player Core, Unconscious): damage that leaves it above 0 HP, or healing, wakes a creature that is asleep or knocked out with HP
    left. A card with the GM's Undo. */
async function wake(actor, { healed = false, from = null } = {}) {
  if (!canWake(actor)) return null;
  const token = tokenOf(actor),
    combatant = combatantOf(actor, token),
    snap = snapshot(actor, combatant);
  return change(actor, async () => {
    await setUnconscious(actor, false);
    return card(actor, token, { kind: "woke", healed }, { snap, combatant, from });
  });
}

/** Damage while dying: +1, +2 on a critical; the limit is death. */
export async function hurt(actor, facts = {}) {
  const from = valueOf(actor, "dying");
  if (!from) return null;
  const token = tokenOf(actor),
    combatant = combatantOf(actor, token),
    snap = snapshot(actor, combatant);
  if (snap.dead || from >= maxOf(actor)) return null;
  return change(actor, async () => {
    const r = facts.instant
      ? { dying: maxOf(actor), dead: true }
      : capped(actor, hurtWhileDying({ dying: from, crit: !!facts.crit, max: maxOf(actor) }), facts);
    if (r.dead) await die(actor, combatant);
    else await setValue(actor, "dying", r.dying);
    return card(
      actor,
      token,
      { kind: "hurt", from, dying: r.dying, dead: r.dead, crit: !!facts.crit, ...(r.regen ? { regen: true } : {}) },
      { snap, facts, combatant }
    );
  });
}

/** Back up at 1 HP or more: dying and unconscious end, and losing dying gives wounded.
    hp: what the healing left it with (0.14.14): hit to 0 again before this job runs, it lost dying all the same (wounded goes up), and the
    next job knocks it out anew. */
export async function healedUp(actor, { from = null, healed = true, hp = hpOf(actor) } = {}) {
  if (!actor || hp <= 0) return null;
  const dying = valueOf(actor, "dying"),
    unc = actor.getCondition?.("unconscious");
  if (!dying && !(unc && !unc.isLocked)) return null;
  const token = tokenOf(actor),
    combatant = combatantOf(actor, token),
    snap = snapshot(actor, combatant);
  /* dead is dead (Player Core: healing doesn't bring back the dead): HP raised on a dead character is the GM's to settle (seen live in 0.8.0) */
  if (snap.dead || dying >= maxOf(actor)) return null;
  /* review 20: its Undo takes back only the wounded it gave (dying stays off at positive HP) */
  const before = { ...snap };
  snap.dying = 0;
  snap.unconscious = false;
  return change(actor, async () => {
    let w = { wounded: snap.wounded, woundedFrom: snap.wounded, spared: null, made: [] };
    if (dying) {
      await setValue(actor, "dying", 0);
      w = await woundOnLosing(actor, { healed });
    }
    await setUnconscious(actor, false);
    return card(
      actor,
      token,
      { kind: "healed", hp, from: dying, wounded: w.wounded, woundedFrom: w.woundedFrom, spared: w.spared },
      { snap, before, from, made: w.made, combatant }
    );
  });
}

/** Dying taken off by someone else (the GM, a slider, a spell): wounded, and unconscious kept at 0 HP. */
export async function dyingLost(actor) {
  if (!actor || valueOf(actor, "dying")) return null;
  const token = tokenOf(actor),
    combatant = combatantOf(actor, token),
    snap = snapshot(actor, combatant);
  if (hpOf(actor) <= 0)
    snap.unconscious = true; /* 0.14.3: dying took its unconscious with it: the Undo takes back the wounded, never leaves it awake at 0 HP */
  return change(actor, async () => {
    const w = await woundOnLosing(actor);
    if (hpOf(actor) <= 0) await setUnconscious(actor, true);
    return card(
      actor,
      token,
      { kind: "lost", unconscious: hpOf(actor) <= 0, wounded: w.wounded, woundedFrom: w.woundedFrom, spared: w.spared },
      { snap, made: w.made, combatant }
    );
  });
}

/** Stabilized by a spell (0.12.1): dying ends, wounded as for any loss of dying, unconscious kept; one card whose Undo puts all of it back
    (the state is kept before dying goes, which a removal seen afterwards can't do). */
export async function stabilized(actor) {
  const dying = valueOf(actor, "dying");
  if (!actor || !dying) return null;
  const token = tokenOf(actor),
    combatant = combatantOf(actor, token),
    snap = snapshot(actor, combatant);
  return change(actor, async () => {
    await setValue(actor, "dying", 0);
    const w = await woundOnLosing(actor);
    if (hpOf(actor) <= 0) await setUnconscious(actor, true);
    return card(
      actor,
      token,
      { kind: "lost", unconscious: hpOf(actor) <= 0, wounded: w.wounded, woundedFrom: w.woundedFrom, spared: w.spared },
      { snap, made: w.made, combatant }
    );
  });
}

/** A recovery check's result, from its card. A hero point's reroll puts the first result back first (PF2e deletes the first card). */
export async function recovery(message) {
  const actor = message?.actor;
  if (!actor || message.flags?.[ID]?.recoveryDone) return null;
  const ctx = message.flags?.pf2e?.context ?? {},
    outcome = ctx.outcome;
  if (!outcome) return null;
  await mark(message, "recoveryDone", true);
  const last = actor.flags?.[ID]?.lastRecovery,
    again = !!(ctx.isReroll && last && !last.replaced && Date.now() - (last.at ?? 0) < REROLL_WITHIN);
  /* 0.14.4: it came too late: the creature is back up (its fast healing came first), no longer dying, or dead */
  const now = valueOf(actor, "dying"),
    late = hpOf(actor) > 0 ? "is back up" : again ? null : !now ? "is no longer dying" : now >= maxOf(actor) ? "is dead" : null;
  if (late) {
    await tellGM(actor, `${nameOf(actor)} ${late}: the recovery check just rolled changes nothing.`);
    return null;
  }
  if (again) {
    await restore(actor, last.snap, { keepHp: true }); /* 0.14.3: a recovery check changes no HP */
    const old = game.messages.get(last.result);
    if (old) await old.update({ [`flags.${ID}.dyingCard.undone`]: true, [`flags.${ID}.dyingCard.rerolled`]: true }).catch(() => {});
    for (const id of last.made ?? []) if (actor.items.get(id)) await actor.deleteEmbeddedDocuments("Item", [id]).catch(() => {});
  }
  const from = dyingAtRoll(ctx.options) ?? valueOf(actor, "dying");
  if (!from) return null;
  /* review 14: one recovery check a turn: a second one rolled after this turn's was applied is left to the GM */
  const done = game.messages.contents.findLast(x => x.flags?.[ID]?.recoveryTurn?.actor === actor.uuid);
  /* 0.14.4: the fight of the prompt itself: a familiar has no combatant of its own */
  const fight = (done?.flags[ID].recoveryTurn.combat ? game.combats.get(done.flags[ID].recoveryTurn.combat) : null) ?? null;
  if (!ctx.isReroll && done?.flags[ID].recoveryTurn.rolled && fight?.started && done.flags[ID].recoveryTurn.round === fight.round) {
    await ChatMessage.implementation.create({
      content: `<p>${esc(`This recovery check isn't applied: ${actor.name} already rolled one this turn. If it should count, change dying by hand.`)}</p>`,
      whisper: ChatMessage.implementation.getWhisperRecipients("GM").map(u => u.id),
      flags: { [ID]: { handled: true } },
    });
    return null;
  }
  const token = tokenOf(actor),
    combatant = combatantOf(actor, token),
    snap = snapshot(actor, combatant);
  const r = capped(actor, afterRecovery({ dying: from, outcome, max: maxOf(actor) }));
  const out = await change(actor, async () => {
    let w = { wounded: snap.wounded, woundedFrom: snap.wounded, spared: null, made: [] };
    if (r.dead) await die(actor, combatant);
    else if (r.stable) {
      await setValue(actor, "dying", 0);
      w = await woundOnLosing(actor);
      await setUnconscious(actor, true);
    } else await setValue(actor, "dying", r.dying);
    const m = await card(
      actor,
      token,
      {
        kind: "recovery",
        outcome,
        from,
        dying: r.dying,
        dead: r.dead,
        stable: r.stable,
        ...(r.regen ? { regen: true } : {}),
        wounded: w.wounded,
        woundedFrom: w.woundedFrom,
        spared: w.spared,
      },
      { snap, made: w.made, combatant }
    );
    await actor.update({
      [`flags.${ID}.lastRecovery`]: new foundry.data.operators.ForcedReplacement({
        card: message.id,
        result: m?.id ?? null,
        snap,
        made: w.made,
        at: Date.now(),
      }),
    });
    return m;
  });
  /* the turn's prompt card is done */
  const prompt = game.messages.contents.findLast(
    x => x.flags?.[ID]?.recoveryTurn?.actor === actor.uuid && !x.flags[ID].recoveryTurn.rolled
  );
  if (prompt) await prompt.update({ [`flags.${ID}.recoveryTurn.rolled`]: true }).catch(() => {});
  return out;
}

/** The start of a dying character's turn: the recovery check, for it and (0.14.4) the creatures that act on its turn, a familiar above
    all, which has no turn of its own. A character a player owns gets a card with the button (they roll it); anyone else's is rolled
    here. Answers the first one's. */
export async function recoveryTurn(combatant) {
  if (!isActiveGM() || !on() || workbenchDoes("handleDyingRecoveryRollAllow")) return null;
  let first = null;
  for (const actor of actorsOfTurn(combatant)) {
    const got = await recoveryOf(actor, combatant).catch(e => {
      console.error(`${ID} | recovery check`, e);
      return null;
    });
    first ??= got;
  }
  return first;
}
async function recoveryOf(actor, combatant) {
  const dying = valueOf(actor, "dying"),
    own = actor === combatant.actor;
  /* above 0 HP (its fast healing came first): on its way back up, no check */
  if (!dying || hpOf(actor) > 0 || !usesDying(actor) || dying >= maxOf(actor)) return null;
  if (own && (combatant.isDefeated || combatant.defeated)) return null;
  const token = (own ? combatant.token : null) ?? tokenOf(actor),
    dc = (Number(actor.system?.attributes?.dying?.recoveryDC) || 10) + dying;
  if (!actor.hasPlayerOwner) {
    await actor.rollRecovery?.();
    return { rolled: true };
  }
  const text = dyingWords({ kind: "turn", name: token?.name ?? actor.name, dying, dc });
  const m = await ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor, token }),
    content: `<p>${esc(text)}</p>`,
    flags: {
      [ID]: {
        handled: true,
        recoveryTurn: {
          actor: actor.uuid,
          dying,
          dc,
          rolled: false,
          round: combatant.parent?.round ?? null,
          combat: combatant.parent?.id ?? null,
        },
      },
    },
  });
  return { card: m?.id ?? null };
}

/** 0.14.14: is a turn's Recovery Check card out of date? The creature got up or was knocked out anew since, or a later turn asked again
    (an unanswered card stays in the chat, and its button would roll for the new dying). A change the GM undid doesn't count. */
export function overtaken(message) {
  const who = message.flags[ID].recoveryTurn.actor,
    all = game.messages.contents,
    at = all.findIndex(m => m.id === message.id);
  return (
    at >= 0 &&
    all.slice(at + 1).some(m => {
      const f = m.flags?.[ID];
      return (
        f?.recoveryTurn?.actor === who || (f?.dyingCard?.actor === who && !f.dyingCard.undone && ["healed", "lost", "knockout", "ferocity"].includes(f.dyingCard.kind))
      );
    })
  );
}

/** A creature's own critical failure on the save its damage came from, when PF2e Toolbelt's Target Helper applied the damage from its
    save row (0.13.2, u-8: Toolbelt applies a row with the damage card's own roll options, which hold no target's save result, so
    `check:outcome:critical-failure` never reaches the damage-taken card). Read from the newest card for that item whose Toolbelt
    save row for this token says critical failure, within the last 30 cards. */
function ownCritFail(message) {
  const origin = message.flags?.pf2e?.origin?.uuid ?? null,
    tokenId = message.speaker?.token ?? null;
  if (!origin || !tokenId) return false;
  for (const m of game.messages.contents.slice(-30).reverse()) {
    if (m.id === message.id) continue;
    const th = m.flags?.["pf2e-toolbelt"]?.targetHelper;
    if ((th?.item ?? m.flags?.pf2e?.origin?.uuid ?? null) !== origin) continue;
    for (const sv of Object.values(th?.saveVariants ?? {})) {
      const row = sv?.saves?.[tokenId];
      if (row) return row.success === "criticalFailure";
    }
    if (isCastCard(m)) return false; /* 0.14.25: this cast's own card says nothing of it: an earlier cast's save is not this one's */
  }
  return false;
}

/** Persistent damage of several types at one turn's end is one blow (0.14.15; Player Core, Persistent Damage: "the persistent damage
    increases your dying condition only once"): did another one of the same turn's end already knock this creature out or raise its dying? */
const burnedAlready = (actor, burn) =>
  !!burn &&
  game.messages.contents.some(m => {
    const d = m.flags?.[ID]?.dyingCard,
      b = d?.facts?.burn;
    return b && d.actor === actor.uuid && !d.undone && ["knockout", "hurt"].includes(d.kind) && b.end === burn.end && b.by !== burn.by;
  });

/** A damage-taken card (PF2e's applyDamage): knocked out, hurt while dying, or back up. Once a card. */
export async function damageTaken(message, hpAt = null, turn = turnNow(message.actor), total = 0) {
  if (!isActiveGM() || !on() || message.flags?.[ID]?.dyingApplied) return null;
  const actor = message.actor;
  if (!actor) return null;
  const applied = message.flags?.pf2e?.appliedDamage,
    ctx = message.flags?.pf2e?.context ?? {},
    change = hpChange(applied);
  const healing = applied?.isHealing || (ctx.domains ?? []).includes("healing-received");
  /* review 4: the HP the card left (read when the card came), not after later jobs; a job then still checks the HP now */
  const now = Number.isFinite(hpAt) ? hpAt : hpOf(actor);
  if (healing) {
    const was = change != null ? now + change : null;
    /* 0.9.0: healing wakes a creature asleep or knocked out with HP left */
    if (was != null && was > 0 && now > was && canWake(actor)) {
      await mark(message, "dyingApplied", "woke");
      return wake(actor, { healed: true, from: message.id });
    }
    if (was == null || was > 0 || now <= 0 || workbenchDoes("autoRemoveDyingAtGreaterThanZeroHP")) return null;
    await mark(message, "dyingApplied", "healed");
    return healedUp(actor, { from: message.id, hp: now });
  }
  const flat = foundry.utils.flattenObject(game.i18n.translations?.PF2E?.Actor?.ApplyDamage ?? {});
  const kind = damageWords(message.content, {
    none: [flat.TakesNoDamage, flat.ShieldAbsorbsAll, flat.StartsTakingDamage],
    instant: Object.entries(flat)
      .filter(([k]) => k.startsWith("InstantDeath."))
      .map(([, v]) => v),
  });
  if (kind === "none") return null;
  /* 0.9.0: damage that leaves it above 0 HP wakes a creature asleep or knocked out with HP left */
  if (now > 0 || hpOf(actor) > 0) {
    if (now > 0 && canWake(actor)) {
      await mark(message, "dyingApplied", "woke");
      return wake(actor, { from: message.id });
    }
    return null;
  }
  const was = change != null ? now + change : now;
  const facts = {
    ...hitFacts(ctx.options),
    instant: kind === "instant" ? "PF2e's instant death" : null,
    origin: message.flags?.pf2e?.origin?.actor ?? null,
    from: message.id,
    turn,
    over: Math.max(0, total - (applied?.updates ?? []).reduce((n, u) => n + (Number(u?.value) || 0), 0)),
  };
  /* 0.14.4: PF2e's "They are destroyed" is only an undead at 0 HP, not a killing effect */
  if (facts.instant && damageWords(message.content, { instant: [flat["InstantDeath.Destroyed"]] }) === "instant") {
    facts.destroyed = true;
    if (usesDying(actor)) facts.instant = null; /* the GM gave it the dying rules: knocked out like any other */
  }
  if (!facts.crit && ownCritFail(message))
    facts.crit = true; /* 0.13.2 (u-8): a basic save's critical failure applied from Toolbelt's row */
  /* 0.9.0 (cm-7): any other creature dies at 0 HP, or is knocked out by a nonlethal blow */
  if (!usesDying(actor)) {
    if (!actor.isOfType?.("creature")) return null;
    facts.dropped = was > 0; /* review 0.9.0: "Knocked out instead" moves the initiative only for a creature dropped from above 0 */
    await mark(message, "dyingApplied", "enemy");
    return enemyDown(actor, facts);
  }
  if (was > 0 || !valueOf(actor, "dying")) {
    if (workbenchDoes("autoGainDyingAtZeroHP")) return null;
    if (was <= 0 && facts.nonlethal && actor.hasCondition?.("unconscious"))
      return null; /* already out cold at 0 HP: nonlethal damage changes nothing */
    facts.dropped = was > 0;
    await mark(message, "dyingApplied", "knockout");
    return knockout(actor, facts);
  }
  if (workbenchDoes("autoGainDyingIfTakingDamageWhenAlreadyDying")) return null;
  if (!facts.instant && burnedAlready(actor, facts.burn)) {
    await mark(message, "dyingApplied", "together");
    return null;
  }
  await mark(message, "dyingApplied", "hurt");
  return hurt(actor, facts);
}

/** An HP change that wasn't PF2e's applyDamage (the sheet, a module's update): dropping to 0 knocks out, rising above 0 brings back up. */
async function hpChanged(actor, was, now = hpOf(actor), turn = turnNow(actor)) {
  if (was > 0 && now <= 0 && usesDying(actor) && !valueOf(actor, "dying") && !workbenchDoes("autoGainDyingAtZeroHP"))
    return knockout(actor, { dropped: true, turn });
  if (was > 0 && now <= 0 && !usesDying(actor) && actor.isOfType?.("creature"))
    return enemyDown(actor, { dropped: true, turn }); /* 0.9.0: an HP edit to 0 on a monster */
  if (was <= 0 && now > 0 && !workbenchDoes("autoRemoveDyingAtGreaterThanZeroHP")) return healedUp(actor, { hp: now });
  return null;
}

/** Doomed gained or raised (0.14.3): a character whose dying is now at its limit (4 less doomed), or whose limit is 0, dies. */
export async function doomedNow(actor) {
  if (!actor || !usesDying(actor)) return null;
  const token = tokenOf(actor),
    combatant = combatantOf(actor, token),
    snap = snapshot(actor, combatant),
    max = maxOf(actor);
  if (snap.dead || snap.defeated || (max > 0 && snap.dying < max)) return null;
  return change(actor, async () => {
    await die(actor, combatant);
    return card(actor, token, { kind: "doomed", dying: snap.dying, doomed: valueOf(actor, "doomed"), max }, { snap, combatant });
  });
}

/** PF2e's own undo of a damage or healing card (0.14.3): what that card made this module do is taken back, and nothing another blow did.
    message: the damage-taken card; null when only the HP change was seen (another module's undo): then the creature's latest card, when
    the HP agrees with it. The HP stays as PF2e set it. */
export async function damageUndone(actor, message = null) {
  if (!actor || !on()) return null;
  const cards = () => game.messages.contents.filter(x => x.flags?.[ID]?.dyingCard?.actor === actor.uuid && !x.flags[ID].dyingCard.undone);
  const DOWN = ["knockout", "enemy", "ferocity"];
  let mine = message ? cards().findLast(x => x.flags[ID].dyingCard.from === message.id) : null;
  if (!mine) {
    const applied = message?.flags?.[ID]?.dyingApplied;
    /* a card made before 0.14.3 says no source: the kind the damage card was acted on as */
    if (message)
      mine = cards().findLast(x => {
        const c = x.flags[ID].dyingCard;
        return !!c.snap && c.from === undefined && !!applied && (c.kind === applied || (c.kind === "ferocity" && applied === "knockout"));
      });
    else {
      /* an undo that names no card: only a drop the creature is still down from, and nothing since */
      const last = cards().findLast(x => x.flags[ID].dyingCard.snap),
        s = snapshot(actor);
      if (["knockout", "enemy"].includes(last?.flags[ID].dyingCard.kind) && (s.dying || s.unconscious || s.dead || s.defeated)) mine = last;
    }
  }
  /* 0.14.25: an earlier blow undone, which dropped nobody itself: the creature is above 0 HP again, so the later blow that dropped it
     didn't either. Only a drop nothing has brought it back from: one the GM took back, or one healed since, is left alone. Read from the
     cards, not from its conditions: PF2e may already have taken a monster's defeated mark off */
  let earlier = false;
  const undid = message?.flags?.pf2e?.appliedDamage;
  if (!mine && undid && !undid.isHealing) {
    const all = game.messages.contents,
      mineOf = x => x.flags?.[ID]?.dyingCard?.actor === actor.uuid,
      at = all.findLastIndex(x => mineOf(x) && DOWN.includes(x.flags[ID].dyingCard.kind)),
      c = all[at]?.flags[ID].dyingCard,
      since = all.findIndex(x => x.id === message.id);
    const up = all.slice(at + 1).some(x => mineOf(x) && !x.flags[ID].dyingCard.undone && ["healed", "woke"].includes(x.flags[ID].dyingCard.kind));
    if (c?.snap && !c.undone && c.kind !== "ferocity" && since < at && !up && hpOf(actor) <= (hpChange(undid) ?? 0)) {
      mine = all[at];
      /* a healing between the two: what it gave was counted from the lower HP, so the sum below says nothing */
      earlier = !all.slice(since + 1, at).some(x => x.flags?.pf2e?.appliedDamage?.isHealing && x.flags.pf2e.appliedDamage.uuid === actor.uuid);
    }
  }
  const d = mine?.flags[ID].dyingCard;
  /* PF2e doesn't wait for its HP change before it marks the card: give it a moment to arrive */
  const back = () => (d?.kind === "healed" ? hpOf(actor) <= 0 : DOWN.includes(d?.kind) ? hpOf(actor) > 0 : true);
  for (let i = 0; i < 20 && !back(); i++) await new Promise(res => setTimeout(res, 50));
  if (!d) {
    /* 0.14.15: the GM took the knock-out back first and it lay unconscious at 0 HP: with the blow undone too, it wakes */
    const gone = game.messages.contents.findLast(x => x.flags?.[ID]?.dyingCard?.actor === actor.uuid && DOWN.includes(x.flags[ID].dyingCard.kind))?.flags[ID].dyingCard;
    if (gone?.undone && !gone.snap?.unconscious && usesDying(actor) && !message?.flags?.pf2e?.appliedDamage?.isHealing && !valueOf(actor, "dying")) {
      for (let i = 0; i < 20 && hpOf(actor) <= 0; i++) await new Promise(res => setTimeout(res, 50));
      return healedUp(actor, { healed: false });
    }
    /* a heal undone after later damage: without it the creature is at 0 HP, so it drops as if hit */
    if (!message?.flags?.pf2e?.appliedDamage?.isHealing || hpOf(actor) > 0) return null;
    /* the GM already took back what the healing's own card did: down again as it was before the healing, not knocked out anew */
    const was = game.messages.contents.findLast(x => {
      const c = x.flags?.[ID]?.dyingCard;
      return c?.actor === actor.uuid && c.from === message.id && c.undone && c.before;
    });
    if (!was) return hpChanged(actor, 1);
    await restore(actor, was.flags[ID].dyingCard.before, { keepHp: true });
    return true;
  }
  if (!back()) return null; /* still up from other healing, or still down from another blow: nothing to take back */
  /* a drop that never happened takes what followed it along (its recovery checks, damage while dying), the newest first */
  if (DOWN.includes(d.kind))
    for (let i = 0; i < 12; i++) {
      const newer = cards().findLast(x => x.flags[ID].dyingCard.snap && (x.timestamp ?? 0) > (mine.timestamp ?? 0) && x.id !== mine.id);
      /* with it above 0 HP a later drop and the healing between never happened either; Ferocity's own change is the GM's */
      if (!newer || newer.flags[ID].dyingCard.kind === "ferocity") break;
      if (!(await undoDying(newer, { keepHp: true }))) break;
    }
  const newest = cards().findLast(x => x.flags[ID].dyingCard.snap);
  if (DOWN.includes(d.kind) && newest && newest.id !== mine.id && (newest.timestamp ?? 0) > (mine.timestamp ?? 0))
    return healedUp(actor, { healed: false }); /* never left dying above 0 HP */
  const done = await undoDying(mine, { keepHp: true, whole: true });
  /* 0.14.25: what that blow did beyond 0 HP was never counted: the GM is told, the HP stays PF2e's */
  if (done && earlier && d.facts?.over > 0) await mine.update({ [`flags.${ID}.dyingCard.earlier`]: { hp: hpOf(actor), dying: d.words?.dying ?? 0 } }).catch(e => console.warn(`${ID} | earlier blow`, e));
  if (done && d.kind === "ferocity") {
    /* Ferocity's own 1 HP, and its temporary HP, go too: PF2e added back what the blow took on top of them */
    const temp = Number(actor.system?.attributes?.hp?.temp) || 0,
      gave = Math.max(0, (Number(d.words?.temp) || 0) - (d.snap?.temp ?? 0));
    await hushed(actor, () =>
      actor.update({
        "system.attributes.hp.value": Math.max(1, hpOf(actor) - 1),
        ...(gave ? { "system.attributes.hp.temp": Math.max(0, temp - gave) } : {}),
      })
    );
  }
  return done;
}

/** The GM's Undo: everything the card changed put back. Undoing Orc Ferocity knocks the character out as the rules would have.
    whole (0.14.3): the healing itself was undone, so "back up" puts dying and unconscious back too. */
export async function undoDying(message, { keepHp = false, whole = false } = {}) {
  /* code review CM-2 (0.13.5): the one Undo, in the active GM's queue (askUndo; PF2e's own damage undo and helps call it from the queue) */
  return undoOnce(message, "dyingCard", async d => {
    /* review 10: only the creature's latest change can be undone, so an old card never puts back a state that has moved on */
    const newer = game.messages.contents.findLast(
      x => x.flags?.[ID]?.dyingCard?.actor === d.actor && !x.flags[ID].dyingCard.undone && x.flags[ID].dyingCard.snap
    );
    if (newer && newer.id !== message.id && (newer.timestamp ?? 0) > (message.timestamp ?? 0)) {
      tellAsker("Conditions Manager: undo the newer dying card first; this one is older.");
      return false;
    }
    const doc = await fromUuid(d.actor).catch(() => null),
      actor = doc?.actor ?? doc;
    if (!actor) return false;
    if (d.items?.length) await hushed(actor, () => putHeldBack(actor, d.items));
    /* 0.14.3: only Orc Ferocity changes HP itself; every other card keeps the HP there now (healing or damage since then stays) */
    if (d.snap) await restore(actor, (whole && d.before) || d.snap, { keepHp: keepHp || d.kind !== "ferocity" });
    for (const id of d.made ?? [])
      if (actor.items.get(id)) await hushed(actor, () => actor.deleteEmbeddedDocuments("Item", [id])).catch(() => {});
    if (actor.flags?.[ID]?.lastRecovery?.result === message.id)
      await actor.update({ [`flags.${ID}.lastRecovery.replaced`]: true }).catch(() => {});
    /* 0.14.11: this turn's recovery check is there to roll again */
    if (d.kind === "recovery") {
      const prompt = game.messages.contents.findLast(x => x.flags?.[ID]?.recoveryTurn?.actor === actor.uuid);
      if (prompt?.flags[ID].recoveryTurn.rolled) await prompt.update({ [`flags.${ID}.recoveryTurn.rolled`]: false }).catch(() => {});
    }
    if (d.kind === "ferocity")
      await (usesDying(actor) ? knockout : enemyDown)(actor, { ...(d.facts ?? {}), noFerocity: true, noSave: true }).catch(e =>
        console.error(`${ID} | ferocity undo`, e)
      );
  });
}
undoFor("dyingCard", message => undoDying(message));
onAsk("dyingInstead", card => {
  const d = card.flags?.[ID]?.dyingCard;
  return d && !d.undone ? knockedOutInstead(card) : null;
});

onAsk("dyingLet", card => {
  const d = card.flags?.[ID]?.dyingCard;
  return d && !d.undone ? letDie(card) : null;
});

/* ---------- drawing ---------- */
export function renderDying(message, html) {
  if (!html?.querySelector) return;
  const d = message?.flags?.[ID]?.dyingCard,
    t = message?.flags?.[ID]?.recoveryTurn;
  if (!d && !t) return;
  html.querySelector(".acm-dying")?.remove();
  const box = document.createElement("div");
  box.className = "acm-dying";
  box.style.marginTop = "4px";
  const button = (label, title, fn) => cardButton(label, fn, { title, style: "margin:0 0 4px;", what: "dying" });
  if (d) {
    if (!d.undone && game.user.isGM && d.facts?.reactionSpent) {
      const p = document.createElement("p");
      p.style.margin = "2px 0";
      p.textContent = `Only you see this: its ${d.facts.reactionSpent} didn't keep it up, because its reaction was already used or it couldn't react. If it should have stayed up, press Undo, then give it 1 Hit Point and raise its Wounded by 1.`;
      box.append(p);
    }
    if (d.undone) {
      const p = document.createElement("p");
      p.style.margin = "2px 0";
      p.textContent = d.rerolled ? "Replaced by a hero point's reroll." : "Undone by the GM.";
      if (d.earlier && game.user.isGM)
        p.textContent +=
          ` Only you see this: this hit did ${d.facts.over} more damage than the Hit Points that were left, and with the earlier hit undone that counts too. ` +
          (d.facts.over < d.earlier.hp
            ? `Take ${d.facts.over} more off by hand.`
            : `So it would have dropped them anyway: set their Hit Points to 0 by hand${d.earlier.dying ? `, and dying to ${d.earlier.dying}` : ""}.`);
      box.append(p);
    } else if (game.user.isGM && (d.snap || d.items?.length)) {
      const saved = ["regen", "falls", "ask"].includes(d.words?.how);
      box.append(
        d.kind === "ferocity" && d.words?.monster
          ? button("Let it die", "It doesn't use that: 0 HP again, and dead as the rules say", () => askUndo(message, "dyingCard"))
          : button("Undo", "Put back what this changed", () => askUndo(message, "dyingCard"))
      );
      if (saved) box.append(button("Let it die", "Nothing keeps it alive: dead at 0 HP", () => askActiveGM(message, "dyingLet")));
      if (d.kind === "enemy" && d.words?.how !== "ko")
        box.append(
          button("Knocked out instead", "A significant creature: it gets the dying rules (from now on) and is knocked out by them", () =>
            askInstead(message)
          )
        );
    } else return;
  } else {
    if (t.rolled || overtaken(message)) return;
    const doc = docSync(t.actor),
      actor = doc?.actor ?? doc;
    if (!actor?.isOwner) return;
    box.append(
      button("Recovery Check", `Flat check DC ${t.dc}`, () =>
        overtaken(message) ? ui.notifications.warn("That check is from before: it no longer counts.") : actor.rollRecovery()
      )
    );
  }
  const content = html.querySelector(".message-content");
  if (content) content.after(box);
  else html.append(box);
}
/* The Undo and "Knocked out instead" are done on the active GM's page (in its queue, where its own hooks know the change is ours): a
   click on any GM page asks for it by the one request (code review CM-2, 0.13.5). */
const askInstead = message => askActiveGM(message, "dyingInstead");

/* ---------- hooks ---------- */
/* when PF2e last marked a damage card of each creature as undone */
const reverted = new Map();
/* the whole of the last damage PF2e applied to each creature, what went beyond 0 HP included (0.14.25): its card keeps only what came off */
const dealt = new Map();
export function dyingHooks() {
  /* every page: the HP before an update, for the active GM's page to compare (update options reach every page) */
  Hooks.on("preUpdateActor", (actor, changes, options) => {
    if (foundry.utils.hasProperty(changes, "system.attributes.hp.value")) options[ID] = { ...(options[ID] ?? {}), hpWas: hpOf(actor) };
  });
  Hooks.on("updateActor", (actor, changes, options, userId) => {
    if (!isActiveGM() || !on() || options[ID]?.ours || !foundry.utils.hasProperty(changes, "system.attributes.hp.value")) return;
    if (options.fromTroop) return; /* 0.14.4: a troop's other tokens follow the one that was hit */
    if ("finePowder" in options) {
      dealt.set(actor.uuid, Number(options.damageTaken) || 0);
      return; /* PF2e's applyDamage: its damage-taken card says more (critical, nonlethal) */
    }
    if (options.damageUndo) {
      /* review 2: PF2e's own undo of a damage card: what that damage made this module do is taken back too (HP as PF2e set it). 0.14.3:
         which card it was comes with the card's own update (below); this is only for an undo that marks no card */
      const at = Date.now();
      setTimeout(() => {
        if ((reverted.get(actor.uuid) ?? 0) < at - 1000 && isActiveGM()) later(() => damageUndone(actor));
      }, 3000);
      return;
    }
    const was = options[ID]?.hpWas;
    if (!Number.isFinite(was)) return;
    const now = hpOf(actor), /* read now: another blow may come before the job runs, or the turn go on */
      turn = turnNow(actor);
    later(() => hpChanged(actor, was, now, turn));
  });
  Hooks.on("createChatMessage", message => {
    if (!isActiveGM() || !on()) return;
    if (message.flags?.pf2e?.context?.type === "damage-taken") {
      const hpAt = message.actor ? hpOf(message.actor) : null,
        turn = turnNow(message.actor),
        total = dealt.get(message.actor?.uuid) ?? 0;
      dealt.delete(message.actor?.uuid);
      later(() => damageTaken(message, hpAt, turn, total));
      return;
    }
    if (isRecoveryCard(message.flags) && !message.flags?.[ID]?.handled && !workbenchDoes("handleDyingRecoveryRollAllow"))
      later(() => recovery(message));
  });

  /* 0.14.3: PF2e marks the damage card it undid */
  Hooks.on("updateChatMessage", (message, changes) => {
    if (!isActiveGM() || !on() || !foundry.utils.getProperty(changes, "flags.pf2e.appliedDamage.isReverted")) return;
    const actor = docSync(message.flags?.pf2e?.appliedDamage?.uuid ?? "") ?? message.actor;
    if (!actor) return;
    reverted.set(actor.uuid, Date.now());
    later(() => damageUndone(actor, message));
  });
  /* 0.14.3: doomed gained or raised while dying */
  for (const h of ["createItem", "updateItem"])
    Hooks.on(h, (item, ...rest) => {
      if (!isActiveGM() || !on() || item.type !== "condition" || item.slug !== "doomed" || isQuiet(item.parent, rest.at(-1))) return;
      later(() => doomedNow(item.parent));
    });

  Hooks.on("deleteItem", (item, options, userId) => {
    if (!isActiveGM() || !on() || item.type !== "condition" || item.slug !== "dying") return;
    const actor = item.parent;
    if (!actor || isQuiet(actor, userId) || workbenchDoes("giveWoundedWhenDyingRemoved")) return;
    later(() => dyingLost(actor));
  });
  Hooks.on("createItem", (item, options, userId) => {
    if (!isActiveGM() || !on() || item.type !== "condition" || item.slug !== "unconscious") return;
    const actor = item.parent;
    if (!actor?.isOfType?.("character") || isQuiet(actor, userId) || workbenchDoes("dropHeldItemsOnBecomingUnconscious")) return;
    later(async () => {
      const token = tokenOf(actor),
        failed = [],
        items = await hushed(actor, () => dropHeld(actor, failed));
      await tellFailed(actor, failed);
      if (items.length) await card(actor, token, { kind: "dropped", ...heldWords(items) }, { items });
    });
  });
  Hooks.on("pf2e.startTurn", combatant => {
    if (!isActiveGM()) return;
    later(() => recoveryTurn(combatant));
  });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    renderDying(message, html);
  });
}

/** For the api and tests. */
export const dyingOf = actor => ({
  dying: valueOf(actor, "dying"),
  wounded: valueOf(actor, "wounded"),
  unconscious: !!actor?.hasCondition?.("unconscious"),
  max: maxOf(actor),
  hp: hpOf(actor),
});
