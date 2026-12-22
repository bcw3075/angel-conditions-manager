/* Turn start and end, pure logic (0.7.0, cm-6): frightened at the end of a creature's turn, stunned at its start, which cards are
   persistent damage or healing, and the PF2e Workbench settings this module takes over. No Foundry globals: run by the unit tests. */

export const WORKBENCH = "xdy-pf2e-workbench";

/** Feats that lower frightened by 2 at the end of a turn (as PF2e Workbench reads them): Dwarven Doughtiness, Calm and Centered. */
export const DOUBLE_FRIGHT = ["dwarven-doughtiness", "calm-and-centered"];

/** An item's slug, or its name as one (0.14.4): a creature's own copy of a feat often has none (Dwarf Warrior's Dwarven Doughtiness). */
export const slugOfItem = i =>
  i?.slug ||
  String(i?.name ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") ||
  null;

/** What in a blow switches a regeneration off (0.14.4; its "Deactivated by": types, materials, holy and the like), or null. dealt: what
    the blow dealt (triggers' stamp, else the card's own roll options); by: the regeneration's list. Null too when the types aren't known. */
export function regenStop(dealt, by = []) {
  if (!dealt?.types?.length) return null;
  const got = new Set([...dealt.types, ...(dealt.materials ?? []), ...(dealt.traits ?? [])]);
  return by.find(x => got.has(x)) ?? null;
}

/** PF2e Workbench's settings each part of this module takes over (cm-6). world: world settings, set off by the active GM; client:
    per-browser settings, set off on every page. A part's settings are taken while `replaceWorkbench` and that part are both on. */
export const WORKBENCH_PARTS = {
  turns: {
    world: ["autoReduceStunned", "applyPersistentDamage", "applyPersistentDamageRecoveryRoll", "applyPersistentHealing"],
    client: ["decreaseFrightenedConditionEachTurn"],
  },
  /* 0.8.0: dying, wounded and unconscious. Left on: autoGainDyingIgnoresTargeting (only how Workbench's own dying reads cards) */
  dying: {
    world: [
      "autoGainDyingAtZeroHP",
      "autoGainDyingAtZeroHPIfCriticallyHitOneMore",
      "autoGainDyingIfTakingDamageWhenAlreadyDying",
      "nonLethalIsNotLethal",
      "autoRemoveDyingAtGreaterThanZeroHP",
      "autoRemoveUnconsciousAtGreaterThanZeroHP",
      "giveWoundedWhenDyingRemoved",
      "giveUnconsciousIfDyingRemovedAt0HP",
      "dropHeldItemsOnBecomingUnconscious",
      "enableAutomaticMove",
      "handleDyingRecoveryRollAllow",
    ],
    client: ["handleDyingRecoveryRoll"],
  },
};

/** The "off" choice of Workbench's string settings that don't use "no" (0.8.0). */
const OFF_CHOICE = { enableAutomaticMove: "noAutomation", handleDyingRecoveryRollAllow: "none" };

/** The value a setting is switched to so its job stops: false for a switch, the setting's own "off" choice for a list ("no" for most). */
export const offValue = (current, key) =>
  typeof current === "boolean" ? false : typeof current === "string" ? (OFF_CHOICE[key] ?? "no") : current;
/** Whether a Workbench setting's value means its job runs. */
export const isOn = v => v === true || (typeof v === "string" && v !== "" && v !== "none" && !v.startsWith("no"));

/** Frightened at the end of the creature's turn (Rules: frightened decreases by 1 at the end of each of your turns, unless specified
    otherwise). value: now; min: the floor (PF2e Workbench's "Effect: Minimum Frightened" flag); locked: granted by an effect, so left
    alone; double: a feat that lowers it by 2. Answers the new value, or null when nothing changes. */
export function frightenedDrop({ value, min = 0, locked = false, double = false } = {}) {
  const v = Number(value) || 0;
  if (v <= 0 || locked) return null;
  const floor = Math.max(0, Number(min) || 0),
    next = Math.max(floor, v - (double ? 2 : 1));
  return next < v ? next : null;
}

/** Stunned at the start of the creature's turn (Rules: each time you regain actions, reduce the number you regain by your stunned value,
    then reduce your stunned value by the number of actions you lost). Answers { lose, left } or null: a stunned with no value (one
    that lasts a duration) is left to its duration. The most it can take is what the creature regains (3, 4 quickened, 2 a minion),
    as PF2e Workbench counts it, so the Encounter Runner reads the same number. whole (0.14.3): "stunned for 1 round", with no value,
    takes everything the creature regains and doesn't go down: only its time ends it. */
export function stunPlan({ stunned, quickened = false, minion = false, whole = false } = {}) {
  const s = Number(stunned);
  if (!Number.isFinite(s) || s <= 0) return null;
  const regain = minion ? 2 : 3 + (quickened ? 1 : 0),
    lose = Math.min(s, regain);
  return whole ? { lose: regain, left: s, whole } : { lose, left: s - lose };
}

/** The flag a stun reduction leaves on the actor, the same shape PF2e Workbench wrote (the Encounter Runner reads it). */
export const stunFlag = (combatId, round, lose) => ({ combat: combatId, round, reducedBy: lose });
/** The actions stun took this turn, from that flag: 0 unless it names this combat and round. */
export const stunReduced = (flag, combatId, round) =>
  flag && flag.combat === combatId && flag.round === round ? Number(flag.reducedBy) || 0 : 0;

/** Words for the stunned card. */
export function stunWords(name, { lose, left, whole = false, held = null }) {
  const a = lose === 1 ? "1 action" : `${lose} actions`;
  if (whole) return `${name} is stunned: loses all its actions this turn (stunned until its time is up).`;
  /* 0.14.3: something keeps the value where it is (a curse's floor, an effect that won't let go): the card says so */
  if (held) return `${name} is stunned: loses ${a} this turn (it stays stunned ${left}: ${held}).`;
  return left > 0
    ? `${name} is stunned: loses ${a} this turn (stunned ${left + lose} → ${left}).`
    : `${name} is stunned: loses ${a} this turn, and is no longer stunned.`;
}

/** A persistent damage card as PF2e posts it at a turn's end: a damage roll whose instances are persistent and rolled to be applied
    (`options.evaluatePersistent`), with the condition as its origin. rolls: the message's rolls. */
export function isPersistentDamage(rolls, originUuid) {
  const r = Array.isArray(rolls) ? rolls[0] : null;
  if (!r || !Array.isArray(r.instances)) return false;
  return r.instances.some(i => i?.persistent && i?.options?.evaluatePersistent) && /\.Item\.[^.]+$/.test(String(originUuid ?? ""));
}

/** A persistent healing card (fast healing, regeneration) as PF2e posts it at a turn's start: a healing roll whose flavor says it was
    received. labels: the localized "received" lines. */
export function isPersistentHealing(rolls, flavor, labels = []) {
  if (!Array.isArray(rolls) || !rolls.some(r => r?.kinds?.has?.("healing"))) return false;
  const f = String(flavor ?? "");
  return labels.some(l => l && f.includes(l));
}
