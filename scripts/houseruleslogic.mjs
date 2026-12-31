/* Pure logic of the house rules (0.14.22): no Foundry globals, so the unit tests run it in plain Node. */
export const FIND_ALLY = "find-an-ally";

/** What a use of Find an Ally comes to. f: { targets: how many creatures are targeted, self, ally, distance: feet or null (unknown:
    trusted), reach: feet }. */
export function findAnswer(f = {}) {
  if (f.targets !== 1) return f.targets ? "many" : "none";
  if (f.self) return "self";
  if (!f.ally) return "foe";
  if (f.distance != null && f.distance > (f.reach ?? 5)) return "far";
  return "found";
}
export function findWords(answer, name = "the target") {
  switch (answer) {
    case "found":
      return `Found ${name}: no flat check to affect them until the end of this turn.`;
    case "far":
      return `That creature is out of reach: move closer, then use it again.`;
    case "foe":
      return `That creature isn't an ally: Seek instead.`;
    case "self":
      return "Target the ally you feel for, not yourself, then use it again.";
    case "many":
      return "Target one ally only, then use it again.";
    default:
      return "Target the ally you feel for, then use it again.";
  }
}

/** Does this update start the fight? (Going back from round 2 to 1 doesn't.) */
export const fightStarts = (changes, previous) => changes?.round === 1 && !(Number(previous?.round) > 0);

/** Has this hero Investigate switched on as an exploration activity on the sheet? */
export const isInvestigating = actor => {
  const on = new Set(actor?.system?.exploration ?? []);
  return [...(actor?.itemTypes?.action ?? [])].some(i => i.slug === "investigate" && on.has(i.id));
};
