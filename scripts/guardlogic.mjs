/* Which of this module's chat card flags a player's own page may write (code review CMS-1, 0.13.4). Pure: no Foundry globals.
   Foundry lets any player create (or update) their own chat message with any flags, so a message with this module's Undo data on it
   could be forged from the console, and a GM's Undo click would then do what the forged data says. Everything this module acts on is
   written by a GM's page, except the keys below, which a player's page writes on its own cards: the targets kept as a card is made, a
   damage card's dealt figure, a player's counteract roll card, and the whispered requests a player's button sends to the active GM
   (each of those is already checked for its author where it is read). Anything else under this module's scope that a player's page
   writes is taken off again by the GMs' pages (main.mjs). */
export const PLAYER_KEYS = Object.freeze(["targets", "dealt", "handled", "handOver", "counterRoll", "counterAsk", "reliefPick", "helpAsk", "spellEndAsk", "lowerPick"]);

/** The keys of this module's flag scope (an object, or a change to it) that a player's page may not write. */
export function forgedKeys(scope) {
  if (!scope || typeof scope !== "object") return [];
  return Object.keys(scope).map(k => k.replace(/^-=/, "")).filter(k => !PLAYER_KEYS.includes(k));
}
