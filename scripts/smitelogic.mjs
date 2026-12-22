/* Smite (0.12.1, Rhea 2026-12-05: "I want to make sure the mod will handle how it works and how it extects any all that"): the pure
   parts. Player Core 2: Smite lasts until the start of the champion's next turn; "If the target takes a hostile action against you or
   one of your allies before the start of your next turn, the duration extends to the end of that enemy's next turn. If the enemy
   continues to take these hostile actions each turn, the duration continues to extend." Using Smite again ends the current one. */

export const SMITE_EFFECT = "Compendium.pf2e.feat-effects.Item.AlnxieIRjqNqsdVu";

/** The round of the enemy's next turn. when: { round, enemyTurn (it is the enemy's turn now), enemyActed (its turn this round is over) }. */
export const nextTurnRound = ({ round, enemyTurn = false, enemyActed = false }) => (enemyTurn || enemyActed ? round + 1 : round);

/** The marked enemy took a hostile action against the champion or an ally. state: the effect's record or null ({ through: the round
    whose enemy turn ends it, hostile: one seen since the enemy's last turn end }). Answers { state, extended (the first time: the
    effect's own clock is taken over) }. */
export function onHostile(state, when) {
  if (!state || state.through == null) return { state: { through: nextTurnRound(when), hostile: false }, extended: true };
  return { state: { ...state, hostile: true }, extended: false };
}

/** The end of the marked enemy's turn in a round. Answers { action: "keep" | "extend" | "end", state }. */
export function onEnemyTurnEnd(state, round) {
  if (!state || state.through == null) return { action: "keep", state };
  if (round < state.through) return { action: "keep", state: { ...state, hostile: false } };
  return state.hostile ? { action: "extend", state: { through: round + 1, hostile: false } } : { action: "end", state };
}

/** Does a hostile act count for a Smite? act: { by, against: [{ id, alliance }] }; smite: { enemy (actor id), champion: { id, alliance } }. */
export const hostileToSmiter = (act, smite) =>
  !!act?.by &&
  act.by === smite?.enemy &&
  (act.against ?? []).some(c => c?.id && (c.id === smite.champion?.id || (!!c.alliance && c.alliance === smite.champion?.alliance)));

/** Effects that end on a hostile action (Rhea, 2026-12-05 4:05 PM: "all spells or effects that work like smite"), by compendium source:
    "own" ends when its bearer uses a hostile action (Juvenile Companion: "If your companion uses a hostile action, juvenile companion
    ends"); "against" ends when the one who put it on, or an ally of theirs, uses one against its bearer (Bind Undead: "If you or an ally
    uses any hostile actions against the target, the spell ends"). */
export const ENDS_ON_HOSTILE = {
  "Compendium.pf2e.spell-effects.Item.0bfqYkNaWsdTmtrc": "own",
  "Compendium.pf2e.spell-effects.Item.rVkUzqS4rpZp9LS3": "against",
  /* 0.14.4: Fey Disappearance ("Any hostile action you use ends this invisibility": see ENDS_PART), Viper Rapier ("Concealed for 1 minute
     or until you take a hostile action", its Reflex bonus only while concealed) and Unassuming Face Paint ("the effects ... end") */
  "Compendium.pf2e.spell-effects.Item.8RNzAHZ8tBPbL9hF": "own",
  "Compendium.pf2e.equipment-effects.Item.yykiQBIGqwxIDRZq": "own",
  "Compendium.pf2e.equipment-effects.Item.aA2JwRWclQJbfVMT": "own",
};

/** Of those, the ones where only a condition the effect gives ends and the rest stays: condition: its slug; below: from this rank on
    nothing ends (Fey Disappearance keeps ignoring difficult terrain; heightened to 5th the invisibility doesn't end). */
export const ENDS_PART = {
  "Compendium.pf2e.spell-effects.Item.8RNzAHZ8tBPbL9hF": { condition: "invisible", below: 5 },
};

/** Does a hostile act end such an effect? act: { by, byAlliance, against: [{ id }] }; fx: { mode, bearer (actor id), origin (actor id),
    originAlliance }. */
export function hostileEnds(act, fx) {
  if (!act?.by || !fx?.mode) return false;
  if (fx.mode === "own") return act.by === fx.bearer;
  if (fx.mode === "against")
    return (
      (act.against ?? []).some(c => c?.id === fx.bearer) &&
      act.by !== fx.bearer &&
      (act.by === fx.origin || (!!fx.originAlliance && act.byAlliance === fx.originAlliance))
    );
  return false;
}

/** The card's words. e: { kind: "extended" | "ended" | "replaced" | "gone", champion, enemy, undone }. */
export function smiteWords(e) {
  const c = e.champion ?? "The champion",
    n = e.enemy ?? "its target";
  if (e.undone)
    return String(e.kind ?? "").startsWith("hostile-") ? `Undone: ${c}'s ${e.effect} is ${e.part ? "whole again" : "back"}.` : `Undone: ${c}'s Smite is as it was.`;
  switch (e.kind) {
    case "extended":
      return `${n} took a hostile action against ${c} or an ally: ${c}'s Smite now lasts to the end of ${n}'s next turn, and on while ${n} stays hostile each turn.`;
    case "ended":
      return `${n} took no hostile action against ${c} or an ally this turn: ${c}'s Smite ends.`;
    case "gone":
      return `${c}'s Smite ends: ${n} is out of the fight.`;
    case "hostile-own":
      return e.part
        ? `${c} used a hostile action: ${c} is no longer ${e.part} from ${e.effect}; the rest of it stays.`
        : `${c} used a hostile action: ${e.effect} ends.`;
    case "hostile-against":
      return `A hostile action against ${c} by its caster or an ally: ${e.effect} ends.`;
    case "replaced":
      return `${c} used Smite again: the earlier Smite ends.`;
    default:
      return "";
  }
}
