/* Dying, wounded and unconscious (0.8.0, cm-6 part 2): knocked out at 0 HP, damage while dying, recovery checks and their results, back
   up at 1 HP or more, wounded when dying goes, falling unconscious drops what is held, the initiative move, and wounded ending on Treat
   Wounds (after.mjs calls `treatWoundsEnds`). These were PF2e Workbench's (all but the last two); this module does them by the rules for
   every character, the Encounter Runner's fights included: they belong to the creature, not to a card (cm-1's card rule doesn't apply to
   a damage-taken card; it does to a recovery check card). All of it runs on the active GM's page, one job at a time (main.mjs's queue).
   Each change gets a card with the GM's Undo. */
import { ID, nameHidden } from "./effect.mjs";
import {
  askActiveGM,
  button as cardButton,
  askUndo,
  docSync,
  esc,
  isActiveGM,
  later,
  onAsk,
  tokenOf,
  undoFor,
  undoOnce,
} from "./shared.mjs";
import { takingOver, workbenchDoes } from "./takeover.mjs";
import { REROLL_WITHIN } from "./commonlogic.mjs";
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
    .map(i => i.slug)
    .filter(Boolean);
function combatantOf(actor, token = tokenOf(actor)) {
  for (const c of game.combats ?? []) {
    if (!c.started) continue;
    const x = c.combatants.find(b => (token && b.tokenId === token.id) || (!token && b.actor === actor));
    if (x) return x;
  }
  return null;
}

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
async function die(actor, combatant) {
  await setValue(actor, "dying", maxOf(actor));
  await markDead(actor, combatant);
}
async function markDead(actor, combatant) {
  if (combatant) {
    if (!combatant.isDefeated && !combatant.defeated) await combatant.toggleDefeated({ to: true });
  } else if (!actor.statuses?.has?.("dead")) await actor.toggleStatusEffect?.("dead", { active: true, overlay: true });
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
      await actor.update({ "system.attributes.hp.value": s.hp, "system.attributes.hp.temp": s.temp });
    await setValue(actor, "dying", s.dying);
    await setValue(actor, "wounded", s.wounded);
    if (!s.dying) await setUnconscious(actor, s.unconscious);
    /* falling unconscious left it prone; the Undo takes that prone back too when it wasn't prone before (seen live in 0.8.0) */
    if (s.prone === false && !actor.hasCondition?.("unconscious")) {
      const p = actor.getCondition?.("prone");
      if (p && !p.isLocked) await actor.decreaseCondition("prone", { forceRemove: true });
    }
    const combat = s.combat ? game.combats.get(s.combat) : null,
      cb = combat?.combatants.get(s.combatant) ?? null;
    if (cb) {
      if (!!(cb.isDefeated ?? cb.defeated) !== s.defeated) await cb.toggleDefeated({ to: s.defeated });
      if (s.initiative != null && cb.initiative !== s.initiative) await setInitiative(combat, cb, s.initiative);
    } else if (!!actor.statuses?.has?.("dead") !== s.dead) await actor.toggleStatusEffect?.("dead", { active: s.dead, overlay: true });
  });
}

/* ---------- the initiative move ---------- */
/** Give a combatant a new initiative without handing the turn on (traps: an initiative change during a turn can move the turn pointer;
    the turn is saved again by the creature whose turn it is, with diff off). */
async function setInitiative(combat, combatant, initiative) {
  const keep = combat.combatant?.id ?? null;
  await combatant.update({ initiative }, { turnEvents: false });
  const at = keep ? combat.turns.findIndex(t => t.id === keep) : -1;
  if (at >= 0) await combat.update({ turn: at }, { diff: false, turnEvents: false });
}
/** Player Core: a character knocked out moves its initiative to directly before the creature or effect that reduced it to 0 HP. by: that
    creature's combatant (the damage's origin), else the creature whose turn it is; none when that is the character itself (its own
    persistent damage at the end of its turn). Answers the name it went before, or null. */
async function moveBefore(combatant, by) {
  const combat = combatant?.parent;
  if (!combat?.started || !by || by.id === combatant.id || by.initiative == null) return null;
  const others = combat.combatants.filter(c => c.id !== combatant.id && c.id !== by.id && c.initiative != null).map(c => c.initiative);
  const to = initiativeBefore(by.initiative, others);
  if (combatant.initiative === to) return null;
  await setInitiative(combat, combatant, to);
  /* review 6: a creature players can't see, or whose name they can't, isn't named on a card they see */
  if (by.hidden || by.token?.hidden || nameHidden(by.token)) return true; /* the card then says "the one that knocked <name> out" */
  return by.token?.name ?? by.name ?? null;
}
/** PF2e hides a token's name from players only when "tokens set name visibility" is on; otherwise every name shows (seen live in 0.8.0). */
function moverFor(combatant, originUuid) {
  const combat = combatant?.parent;
  if (!combat) return null;
  let origin = null;
  try {
    origin = originUuid ? docSync(originUuid) : null;
  } catch {
    origin = null;
  } /* review 16 */
  const oa = origin?.actor ?? origin;
  const by = oa ? combat.combatants.find(c => c.actor === oa || (oa.token && c.tokenId === oa.token.id)) : null;
  if (by && by.id !== combatant.id) return by;
  if (by && by.id === combatant.id) return null; /* its own effect (its persistent damage, its own critical failure) */
  return combat.combatant && combat.combatant.id !== combatant.id ? combat.combatant : null;
}

/* ---------- wounded ---------- */
/** Losing dying: wounded 1 or +1, unless Numb to Death or Bounce Back spares it (once a day each). Answers { wounded, woundedFrom, spared, made }. */
async function woundOnLosing(actor) {
  const from = valueOf(actor, "wounded"),
    spared = sparedWounded(slugs(actor, "feat"), slugs(actor, "effect"));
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
async function dropHeld(actor) {
  if (!actor?.isOfType?.("character")) return [];
  const inv = [...(actor.inventory?.contents ?? actor.inventory ?? [])];
  const items = inv.map(i => ({ id: i.id, held: !!i.isHeld, type: i.type, traits: [...(i.traits ?? [])] }));
  const { drop, stow } = heldItems(items),
    out = [];
  for (const id of [...drop, ...stow]) {
    const it = actor.items.get(id);
    if (!it) continue;
    const was = foundry.utils.deepClone(it.system?.equipped ?? {});
    await actor.changeCarryType(it, { carryType: drop.includes(id) ? "dropped" : "worn", handsHeld: 0, inSlot: false });
    out.push({ id, name: it.name, was, dropped: drop.includes(id) });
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
  const hidden = !!token?.hidden || !!combatant?.hidden || nameHidden(token);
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
  return hushed(actor, async () => {
    const made = [];
    const ko = facts.instant
      ? { dying: maxOf(actor), dead: true, unconscious: false }
      : knockOut({ crit: !!facts.crit, nonlethal: !!facts.nonlethal, wounded: snap.wounded, max: maxOf(actor) });
    /* Orc Ferocity (and its family): 1 HP and wounded +1 instead of dropping, once a day (Incredible Ferocity: once an hour); not when the
       drop would kill outright (review 8: "would be reduced to 0 HP but not immediately killed") */
    const fer =
      !ko.dead && !facts.noFerocity && facts.dropped && !snap.dying
        ? ferocity(slugs(actor, "feat"), slugs(actor, "effect"), { level: actor.level, temp: snap.temp })
        : null;
    if (fer && !snap.unconscious) {
      await actor.update({ "system.attributes.hp.value": 1, ...(fer.temp != null ? { "system.attributes.hp.temp": fer.temp } : {}) });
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
    if (ko.dead) await die(actor, combatant);
    else if (ko.unconscious) await setUnconscious(actor, true);
    else await setValue(actor, "dying", ko.dying);
    const items = ko.dead ? [] : await dropHeld(actor);
    /* review 9: the initiative moves only when it is reduced to 0, not when hit again at 0 */
    const moved = ko.dead || !facts.dropped ? null : await moveBefore(combatant, moverFor(combatant, facts.origin));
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
      ...heldWords(items),
    };
    return card(actor, token, e, { snap, items, made, facts, combatant });
  });
}

/** Any other creature at 0 HP (0.9.0, cm-7): it dies (destroyed, for undead and constructs), or a nonlethal blow knocks it out unconscious
    at 0 HP. The card has the GM's Undo and "Knocked out instead" (the dying rules for a significant creature). */
export async function enemyDown(actor, facts = {}) {
  if (!actor?.isOfType?.("creature") || usesDying(actor) || hpOf(actor) > 0) return null;
  const token = tokenOf(actor),
    combatant = combatantOf(actor, token),
    snap = snapshot(actor, combatant);
  const how = enemyAtZero({
    nonlethal: !!facts.nonlethal && !facts.instant,
    undead: isUndead(actor),
    construct: isConstruct(actor),
    dead: snap.dead || snap.defeated,
    unconscious: snap.unconscious,
  });
  if (!how) return null;
  return hushed(actor, async () => {
    if (how === "ko") await setUnconscious(actor, true);
    else await markDead(actor, combatant);
    return card(actor, token, { kind: "enemy", how, instant: facts.instant ?? null }, { snap, facts, combatant });
  });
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
  /* 0.14.3: the GM's word that it lives: a blow that would have killed outright (massive damage, a death effect) only knocks it out */
  await knockout(actor, { ...(d.facts ?? {}), instant: null, dropped: d.facts?.dropped !== false });
  return true;
}

/** Waking (Player Core, Unconscious): damage that leaves it above 0 HP, or healing, wakes a creature that is asleep or knocked out with HP
    left. A card with the GM's Undo. */
async function wake(actor, { healed = false, from = null } = {}) {
  if (!canWake(actor)) return null;
  const token = tokenOf(actor),
    combatant = combatantOf(actor, token),
    snap = snapshot(actor, combatant);
  return hushed(actor, async () => {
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
  return hushed(actor, async () => {
    const r = facts.instant ? { dying: maxOf(actor), dead: true } : hurtWhileDying({ dying: from, crit: !!facts.crit, max: maxOf(actor) });
    if (r.dead) await die(actor, combatant);
    else await setValue(actor, "dying", r.dying);
    return card(actor, token, { kind: "hurt", from, dying: r.dying, dead: r.dead, crit: !!facts.crit }, { snap, facts, combatant });
  });
}

/** Back up at 1 HP or more: dying and unconscious end, and losing dying gives wounded. */
export async function healedUp(actor, { from = null } = {}) {
  if (!actor || hpOf(actor) <= 0) return null; /* hit again to 0 meanwhile: the next job knocks it out */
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
  return hushed(actor, async () => {
    let w = { wounded: snap.wounded, woundedFrom: snap.wounded, spared: null, made: [] };
    if (dying) {
      await setValue(actor, "dying", 0);
      w = await woundOnLosing(actor);
    }
    await setUnconscious(actor, false);
    return card(
      actor,
      token,
      { kind: "healed", hp: hpOf(actor), from: dying, wounded: w.wounded, woundedFrom: w.woundedFrom, spared: w.spared },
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
  if (hpOf(actor) <= 0) snap.unconscious = true; /* 0.14.3: dying took its unconscious with it: the Undo takes back the wounded, never leaves it awake at 0 HP */
  return hushed(actor, async () => {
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
  return hushed(actor, async () => {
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
  await message.update({ [`flags.${ID}.recoveryDone`]: true });
  const last = actor.flags?.[ID]?.lastRecovery;
  if (ctx.isReroll && last && !last.replaced && Date.now() - (last.at ?? 0) < REROLL_WITHIN) {
    await restore(actor, last.snap, { keepHp: true }); /* 0.14.3: a recovery check changes no HP */
    const old = game.messages.get(last.result);
    if (old) await old.update({ [`flags.${ID}.dyingCard.undone`]: true, [`flags.${ID}.dyingCard.rerolled`]: true }).catch(() => {});
    for (const id of last.made ?? []) if (actor.items.get(id)) await actor.deleteEmbeddedDocuments("Item", [id]).catch(() => {});
  }
  const from = dyingAtRoll(ctx.options) ?? valueOf(actor, "dying");
  if (!from) return null;
  /* review 14: one recovery check a turn: a second one rolled after this turn's was applied is left to the GM */
  const done = game.messages.contents.findLast(x => x.flags?.[ID]?.recoveryTurn?.actor === actor.uuid);
  const fight = combatantOf(actor)?.parent ?? null; /* code review CM-12 (0.13.4): worked out once */
  if (
    !ctx.isReroll &&
    done?.flags[ID].recoveryTurn.rolled &&
    done.flags[ID].recoveryTurn.round === (fight?.round ?? -1) &&
    done.flags[ID].recoveryTurn.combat === (fight?.id ?? null)
  ) {
    await ChatMessage.implementation.create({
      content: `<p>${esc(`${actor.name} already rolled a recovery check this turn: this one isn't applied (the GM can change dying by hand).`)}</p>`,
      whisper: ChatMessage.implementation.getWhisperRecipients("GM").map(u => u.id),
      flags: { [ID]: { handled: true } },
    });
    return null;
  }
  const token = tokenOf(actor),
    combatant = combatantOf(actor, token),
    snap = snapshot(actor, combatant);
  const r = afterRecovery({ dying: from, outcome, max: maxOf(actor) });
  const out = await hushed(actor, async () => {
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

/** The start of a dying character's turn: the recovery check. A character a player owns gets a card with the button (they roll it);
    anyone else's is rolled here. */
export async function recoveryTurn(combatant) {
  if (!isActiveGM() || !on() || workbenchDoes("handleDyingRecoveryRollAllow")) return null;
  const actor = combatant?.actor,
    dying = valueOf(actor, "dying");
  if (!actor || !dying || !usesDying(actor) || dying >= maxOf(actor) || combatant.isDefeated || combatant.defeated) return null;
  const token = combatant.token ?? tokenOf(actor),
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
    if (!th?.saveVariants) continue;
    if ((th.item ?? m.flags?.pf2e?.origin?.uuid ?? null) !== origin) continue;
    for (const sv of Object.values(th.saveVariants)) {
      const row = sv?.saves?.[tokenId];
      if (row) return row.success === "criticalFailure";
    }
  }
  return false;
}

/** A damage-taken card (PF2e's applyDamage): knocked out, hurt while dying, or back up. Once a card. */
export async function damageTaken(message, hpAt = null) {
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
      await message.update({ [`flags.${ID}.dyingApplied`]: "woke" });
      return wake(actor, { healed: true, from: message.id });
    }
    if (was == null || was > 0 || now <= 0 || workbenchDoes("autoRemoveDyingAtGreaterThanZeroHP")) return null;
    await message.update({ [`flags.${ID}.dyingApplied`]: "healed" });
    return healedUp(actor, { from: message.id });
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
      await message.update({ [`flags.${ID}.dyingApplied`]: "woke" });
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
  };
  if (!facts.crit && ownCritFail(message))
    facts.crit = true; /* 0.13.2 (u-8): a basic save's critical failure applied from Toolbelt's row */
  /* 0.9.0 (cm-7): any other creature dies at 0 HP, or is knocked out by a nonlethal blow */
  if (!usesDying(actor)) {
    if (!actor.isOfType?.("creature")) return null;
    facts.dropped = was > 0; /* review 0.9.0: "Knocked out instead" moves the initiative only for a creature dropped from above 0 */
    await message.update({ [`flags.${ID}.dyingApplied`]: "enemy" });
    return enemyDown(actor, facts);
  }
  if (was > 0 || !valueOf(actor, "dying")) {
    if (workbenchDoes("autoGainDyingAtZeroHP")) return null;
    if (was <= 0 && facts.nonlethal && actor.hasCondition?.("unconscious"))
      return null; /* already out cold at 0 HP: nonlethal damage changes nothing */
    facts.dropped = was > 0;
    await message.update({ [`flags.${ID}.dyingApplied`]: "knockout" });
    return knockout(actor, facts);
  }
  if (workbenchDoes("autoGainDyingIfTakingDamageWhenAlreadyDying")) return null;
  await message.update({ [`flags.${ID}.dyingApplied`]: "hurt" });
  return hurt(actor, facts);
}

/** An HP change that wasn't PF2e's applyDamage (the sheet, a module's update): dropping to 0 knocks out, rising above 0 brings back up. */
async function hpChanged(actor, was) {
  const now = hpOf(actor);
  if (was > 0 && now <= 0 && usesDying(actor) && !valueOf(actor, "dying") && !workbenchDoes("autoGainDyingAtZeroHP"))
    return knockout(actor, { dropped: true });
  if (was > 0 && now <= 0 && !usesDying(actor) && actor.isOfType?.("creature"))
    return enemyDown(actor, { dropped: true }); /* 0.9.0: an HP edit to 0 on a monster */
  if (was <= 0 && now > 0 && !workbenchDoes("autoRemoveDyingAtGreaterThanZeroHP")) return healedUp(actor);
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
  return hushed(actor, async () => {
    await die(actor, combatant);
    return card(actor, token, { kind: "doomed", dying: snap.dying, doomed: valueOf(actor, "doomed"), max }, { snap, combatant });
  });
}

/** PF2e's own undo of a damage or healing card (0.14.3): what that card made this module do is taken back, and nothing another blow did.
    message: the damage-taken card; null when only the HP change was seen (another module's undo): then the creature's latest card, when
    the HP agrees with it. The HP stays as PF2e set it. */
export async function damageUndone(actor, message = null) {
  if (!actor || !on()) return null;
  const cards = () =>
    game.messages.contents.filter(x => x.flags?.[ID]?.dyingCard?.actor === actor.uuid && !x.flags[ID].dyingCard.undone);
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
  const d = mine?.flags[ID].dyingCard;
  /* PF2e doesn't wait for its HP change before it marks the card: give it a moment to arrive */
  const back = () => (d?.kind === "healed" ? hpOf(actor) <= 0 : DOWN.includes(d?.kind) ? hpOf(actor) > 0 : true);
  for (let i = 0; i < 20 && !back(); i++) await new Promise(res => setTimeout(res, 50));
  if (!d) {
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
  if (DOWN.includes(d.kind) && newest && newest.id !== mine.id && (newest.timestamp ?? 0) > (mine.timestamp ?? 0)) return healedUp(actor); /* never left dying above 0 HP */
  const done = await undoDying(mine, { keepHp: true, whole: true });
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
      ui.notifications?.warn?.("Conditions Manager: undo the newer dying card first; this one is older.");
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
    if (d.kind === "ferocity")
      await knockout(actor, { ...(d.facts ?? {}), noFerocity: true }).catch(e => console.error(`${ID} | ferocity undo`, e));
  });
}
undoFor("dyingCard", message => undoDying(message));
onAsk("dyingInstead", card => {
  const d = card.flags?.[ID]?.dyingCard;
  return d && !d.undone ? knockedOutInstead(card) : null;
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
  box.style.cssText = "margin-top:4px;font-size:var(--font-size-12, 12px);";
  const button = (label, title, fn) => cardButton(label, fn, { title, style: "margin:0 0 4px;", what: "dying" });
  if (d) {
    if (d.undone) {
      const p = document.createElement("p");
      p.style.margin = "2px 0";
      p.textContent = d.rerolled ? "Replaced by a hero point's reroll." : "Undone by the GM.";
      box.append(p);
    } else if (game.user.isGM && (d.snap || d.items?.length)) {
      box.append(button("Undo", "Put back what this changed", () => askUndo(message, "dyingCard")));
      if (d.kind === "enemy" && d.words?.how !== "ko")
        box.append(
          button("Knocked out instead", "A significant creature: it gets the dying rules (from now on) and is knocked out by them", () =>
            askInstead(message)
          )
        );
    } else return;
  } else {
    if (t.rolled) return;
    const doc = docSync(t.actor),
      actor = doc?.actor ?? doc;
    if (!actor?.isOwner) return;
    box.append(button("Recovery Check", `Flat check DC ${t.dc}`, () => actor.rollRecovery()));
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
export function dyingHooks() {
  /* every page: the HP before an update, for the active GM's page to compare (update options reach every page) */
  Hooks.on("preUpdateActor", (actor, changes, options) => {
    if (foundry.utils.hasProperty(changes, "system.attributes.hp.value")) options[ID] = { ...(options[ID] ?? {}), hpWas: hpOf(actor) };
  });
  Hooks.on("updateActor", (actor, changes, options, userId) => {
    if (!isActiveGM() || !on() || isQuiet(actor, userId) || !foundry.utils.hasProperty(changes, "system.attributes.hp.value")) return;
    if ("finePowder" in options) return; /* PF2e's applyDamage: its damage-taken card says more (critical, nonlethal) */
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
    later(() => hpChanged(actor, was));
  });
  Hooks.on("createChatMessage", message => {
    if (!isActiveGM() || !on()) return;
    if (message.flags?.pf2e?.context?.type === "damage-taken") {
      const hpAt = message.actor ? hpOf(message.actor) : null;
      later(() => damageTaken(message, hpAt));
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
        items = await hushed(actor, () => dropHeld(actor));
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
