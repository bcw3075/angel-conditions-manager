/* Which of this module's chat card flags a player's own page may write (code review CMS-1, 0.13.4). Pure: no Foundry globals.
   Foundry lets any player create (or update) their own chat message with any flags, so a message with this module's Undo data on it
   could be forged from the console, and a GM's Undo click would then do what the forged data says. Everything this module acts on is
   written by a GM's page, except the keys below, which a player's page writes on its own cards: the targets kept as a card is made, a
   damage card's dealt figure, a player's counteract roll card, and the whispered requests a player's button sends to the active GM
   (`ask`, 0.13.5: each is checked for its author where it is answered). Anything else under this module's scope that a player's page
   writes is taken off again by the GMs' pages (main.mjs). */
export const PLAYER_KEYS = Object.freeze(["targets", "dealt", "handled", "handOver", "counterRoll", "ask"]);

/** The flags this module keeps on a creature that drive a GM's later action (a reroll's take-back, a suppression's return, an Undo):
    a player's page may not write them on a creature it owns (0.13.5, the actor side of CMS-1). */
export const ACTOR_KEYS = Object.freeze(["lastAfter", "lastReduce", "lastFirstAid", "lastRecovery", "lastManeuver", "lastSpellSave", "lastStrike", "suppressed"]);

/** The keys of this module's flag scope (an object, or a change to it) that a player's page may not write. */
export function forgedKeys(scope) {
  if (!scope || typeof scope !== "object") return [];
  return Object.keys(scope).map(k => k.replace(/^-=/, "")).filter(k => !PLAYER_KEYS.includes(k));
}

/** The same for a creature's flags: the ACTOR_KEYS a change (or the whole scope) holds. */
export function forgedActorKeys(scope) {
  if (!scope || typeof scope !== "object") return [];
  return Object.keys(scope).map(k => k.replace(/^-=/, "")).filter(k => ACTOR_KEYS.includes(k));
}

/** The guarded part of a scope: only the given keys, in a fixed order (what the GM-written record covers). */
export function guardedPart(scope, keys) {
  const out = {};
  for (const k of [...keys].sort()) if (scope?.[k] !== undefined) out[k] = scope[k];
  return out;
}

/** JSON with every object's keys sorted, so the same data always gives the same text (a database round trip may reorder keys). */
export function canonical(value) {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).filter(k => value[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
}

/** What the ready check does with one document's guarded part: "ok" (matches what a GM wrote, or holds nothing), "strip" (it holds data
    no GM page wrote: written while no GM page was open), with the keys to take off. `known` is the record's fingerprint, or undefined. */
export function judge(part, fingerprint, known) {
  const keys = Object.keys(part ?? {});
  if (!keys.length) return { verdict: "ok", keys };
  return known != null && known === fingerprint ? { verdict: "ok", keys } : { verdict: "strip", keys };
}
