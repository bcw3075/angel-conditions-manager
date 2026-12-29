/* Pure logic of the basic actions' results (0.10.0): Grapple, Trip, Shove, Disarm, Feint and Escape by the Remaster rules, and when
   fascinated ends. No Foundry globals, so the unit tests run it in plain Node. */

/** PF2e's Effect: Disarm (Success) (PF2e 8.7.2), with the ChoiceSet rule that names the weapon (code review CM-4: checked at startup). */
export const DISARM = "Compendium.pf2e.other-effects.Item.PuDS0DEq0CnaSIFV";

export const MANEUVERS = ["grapple", "trip", "shove", "disarm", "feint", "escape"];

/** Which basic action a check card is, or null. m: a message or its data. PF2e's action cards carry `action:<slug>` in their options
    (read live 2026-11-30: Grapple, Trip, Shove, Disarm, Feint and Escape are skill checks; Escape adds `action:escape:<stat>`). A
    hero point's reroll is the same kind. */
export function maneuverKind(m) {
  const ctx = m?.flags?.pf2e?.context;
  if (!ctx?.type) return null;
  if (!/check$|^attack-roll$/.test(ctx.type)) return null;
  const o = new Set(ctx.options ?? []);
  return MANEUVERS.find(k => o.has(`action:${k}`)) ?? null;
}

/** What a result does, by the rules (Player Core, Remaster). degree 0..3; held: the actor already had the target grabbed or
    restrained. Answers { grip?: "grabbed"|"restrained", release?, targetProne?, selfProne?, damage?: formula, weakened?, drop?,
    selfOffGuard?, feint?: "crit"|"next"|"self", free?, noEscape?, gmChoice?: true } (empty when nothing happens). */
export function maneuverResult(kind, degree, { held = false } = {}) {
  if (degree == null || degree === "") return {};
  const d = Number(degree);
  switch (kind) {
    case "grapple":
      if (d === 3) return { grip: "restrained" };
      if (d === 2) return { grip: "grabbed" };
      if (d === 1) return held ? { release: true } : {};
      if (d === 0) return { release: held, gmChoice: true }; /* the target breaks free, and may grab the grappler or knock it prone */
      return {};
    case "trip":
      if (d === 3) return { targetProne: true, damage: "1d6[bludgeoning]" };
      if (d === 2) return { targetProne: true };
      if (d === 0) return { selfProne: true };
      return {};
    case "shove":
      return d === 0 ? { selfProne: true } : {}; /* a success moves the target: the player's move, not a condition */
    case "disarm":
      if (d === 3) return { drop: true };
      if (d === 2) return { weakened: true };
      if (d === 0) return { selfOffGuard: true };
      return {};
    case "feint":
      if (d === 3) return { feint: "crit" };
      if (d === 2) return { feint: "next" };
      if (d === 0) return { feint: "self" };
      return {};
    case "escape":
      if (d >= 2) return { free: true };
      if (d === 0) return { noEscape: true };
      return {};
    default:
      return {};
  }
}

/** 0.14.18: may the creature a spell's effect is on Escape it ("It can attempt to Escape against your spell DC to remove the penalty": Tangle
    Vine; "or until the creature Escapes": Tangling Creepers)? Not a spell that helps its bearer Escape something else ("When they attempt to
    Escape an effect": Unfettered Movement). text: plain. */
const LETS_ESCAPE = [
  /\bcan (?:attempt|try) (?:to|an) Escape\b(?! (?:an? |any )?effects? that)/i,
  /\b(?:until|if|unless|or) (?:it|they|(?:the|that) (?:target|creature)) (?:successfully )?Escapes?\b/i,
  /\b(?:it|they) can Escape\b/i,
  /\bEscape against your spell DC\b|\bEscape DC (?:is|equal to) (?:equal to )?your spell DC\b/i,
];
export const letsEscape = text => LETS_ESCAPE.some(re => re.test(String(text ?? "")));

/** How a feinter's own abilities change its Feint (0.14.4), read from their texts: { turn: a success lasts until the end of its next turn;
    reach: which of its attacks the off-guard is to ("melee", "weapon", "ranged": melee and ranged, "all"); critAll: a critical success makes
    the target off-guard to everyone's attacks of that kind, or null }. The Scoundrel racket, Mirror Feint, Ranged Feint and the like; an
    ability that is a Feint of its own with more to it (Pistol Twirl, Prayer Attack) is left to the GM. */
export function feintReach(texts = []) {
  const out = { turn: false, reach: "melee", critAll: null };
  const wider = (a, b) => (["melee", "weapon", "ranged", "all"].indexOf(b) > ["melee", "weapon", "ranged", "all"].indexOf(a) ? b : a),
    kind = words => (/\bmelee\b/.test(words) ? "melee" : /\bweapon\b/.test(words) ? "weapon" : "all");
  for (const text of texts) {
    const t = String(text ?? "").toLowerCase();
    if (!/\bfeint/.test(t)) continue;
    const m =
      /(?:successfully feints?|succeeds? (?:or critically succeeds? )?(?:at|on) a deception check to feint|the feint succeeds)\b[^.]*?\boff-guard (?:against|to) ([^.(]*)/.exec(t);
    if (m) {
      if (/until the end of [^.]*?\bnext turn\b/.test(m[1])) out.turn = true;
      out.reach = wider(out.reach, /\branged attacks as well as\b/.test(m[1]) ? "ranged" : kind(m[1].replace(/\buntil\b.*/, "")));
    }
    if (!m && !/\bmakes a deception check to feint\b/.test(t)) continue;
    const all =
      /on a critical success, the (?:target|creature) is off-guard (?:against|to) all ((?:melee |weapon )?attacks)/.exec(t) ??
      /\(or to all ((?:melee |weapon )?attacks) on a critical success\)/.exec(t);
    if (all) out.critAll = kind(all[1]);
  }
  return out;
}

/** The roll options an attack must have for each reach of a Feint's off-guard. */
export const REACH = {
  melee: ["item:melee"],
  ranged: [{ or: ["item:melee", "item:ranged"] }],
  weapon: [{ or: ["item:type:weapon", "item:type:melee"] }, { not: "item:category:unarmed" }, { not: "item:trait:unarmed" }],
  all: [{ or: ["item:melee", "item:ranged", "item:trait:attack"] }],
};
const REACH_WORDS = { melee: "melee attacks", ranged: "melee and ranged attacks", weapon: "weapon attacks", all: "attacks" };
export const reachWords = reach => REACH_WORDS[reach] ?? REACH_WORDS.melee;

/** What a change to a Disarmed creature's weapon does to its weakened grasp (0.14.4: "lasts as long as the creature holds the item", or until
    it "Interacts to change its grip"). was: { carryType, handsHeld } when kept; now: the same, or null when the weapon is gone. Answers
    "gone" (no longer held), "grip" (one more hand on it), or null. A creature the GM never marked as holding it isn't letting go. */
export function graspEnds(was, now) {
  if (!now) return "gone";
  if (now.carryType !== "held") return now.carryType === was?.carryType ? null : "gone";
  return was?.carryType === "held" && Number(now.handsHeld) > Number(was.handsHeld) ? "grip" : null;
}

/** When a held-over effect ends, on whose turn. by: the token id whose turn counts; when: "start" | "end"; now: the token id whose turn
    it is (null out of a fight). "Until the end of your next turn", made during your own turn, skips this turn's end; "until the end of
    your current turn" and "until the start of ..." take the next one that comes. Answers { by, when, skip }. */
export function endsOn(by, when, { now = null, current = false } = {}) {
  return { by, when, skip: when === "end" && !current && now === by ? 1 : 0 };
}

/** Does a turn edge end it? ends: { by, when, skip, combat }; edge: { tokenId, when, combat }. Answers "end" | "count" (a skipped edge
    that is used up) | null. */
export function turnEdgeEnds(ends, edge) {
  if (!ends || !edge || ends.by !== edge.tokenId || ends.when !== edge.when) return null;
  if (ends.combat && edge.combat && ends.combat !== edge.combat) return null;
  return (ends.skip ?? 0) > 0 ? "count" : "end";
}

/** Who loses fascinated after a hostile action (Player Core: it ends "if a creature uses a hostile action against you or any of your
    allies"). act: { by: the actor's id, against: [{ id, alliance }] } (each creature acted against, never the actor itself);
    creatures: [{ id, alliance (PF2e's "party" | "opposition" | null), fascinated, from }]. Answers the ids that lose it.
    0.14.10 (TF-28): act.of, the spell or ability a save was against, doesn't end the fascination it gave itself (from): neither the
    creature's own failed save nor the next one's, asked by the same casting. */
export function fascinationEnds(act, creatures) {
  const against = (act?.against ?? []).filter(c => c?.id && c.id !== act?.by);
  if (!against.length) return [];
  const ids = new Set(against.map(c => c.id)),
    sides = new Set(against.map(c => c.alliance).filter(Boolean));
  return (creatures ?? []).filter(c => c.fascinated && !(act.of && c.from === act.of) && (ids.has(c.id) || (c.alliance && sides.has(c.alliance)))).map(c => c.id);
}

/** Is a check card a hostile action against its target? A basic action that works on a foe (Grapple, Trip, Shove, Disarm, Feint),
    Demoralize, or anything with the attack trait. options: the card's roll options. */
export const hostileCheck = options => {
  const o = new Set(options ?? []);
  return (
    ["grapple", "trip", "shove", "disarm", "feint", "demoralize", "reposition"].some(k => o.has(`action:${k}`)) ||
    o.has("attack") ||
    o.has("item:trait:attack") ||
    o.has("trait:attack")
  );
};

/** The card's line. rows: [{ state, kind, name (the creature changed), by (the actor), what?, hidden? }]. gm: false keeps hidden rows
    and GM-only details off a player's page. */
export function maneuverWords(rows, { undone = false, gm = true } = {}) {
  if (undone) return ["Basic action results: undone by the GM."];
  const out = [];
  for (const r of rows ?? []) {
    if (!gm && (r.hidden || r.gmOnly)) continue;
    switch (r.state) {
      case "grip":
        out.push(`${r.name} is ${r.what} by ${r.by} until the end of ${r.by}'s next turn, unless ${r.by} moves or ${r.name} Escapes.`);
        break;
      case "regrip":
        out.push(`${r.name} was already held by ${r.by}: now ${r.what}, until the end of ${r.by}'s next turn.`);
        break;
      case "release":
        out.push(`${r.name} breaks free of ${r.by}'s grip.`);
        break;
      case "choice":
        out.push(`${r.name} may grab ${r.by} or knock ${r.by} prone (the GM's choice).`);
        break;
      case "prone":
        out.push(`${r.name} falls prone.`);
        break;
      case "already-prone":
        out.push(`${r.name} was already prone.`);
        break;
      case "damage":
        out.push(`${r.name} takes ${r.what} bludgeoning damage from the fall.`);
        break;
      case "weakened":
        out.push(
          `${r.name}'s grip on ${r.what} is weakened: −2 circumstance to attacks with it and +2 to Disarm it again, as long as ${r.name} holds it or until ${r.name} Interacts to change its grip.`
        );
        break;
      case "dropped":
        out.push(`${r.name} drops ${r.what}: it falls to the ground in ${r.name}'s space.`);
        break;
      case "nodrop":
        out.push(`${r.name}'s held item falls to the ground: the GM drops it (no single held weapon to drop).`);
        break;
      case "choose-weapon":
        out.push(`${r.name} holds more than one weapon: put Effect: Disarm (Success) on by hand for the one ${r.by} aimed at.`);
        break;
      case "no-weapon" /* 0.14.4: a natural attack is no held item */:
        if (gm)
          out.push(
            `${r.name} has no attack with a weapon the module can see: nothing to Disarm${r.drop ? "" : ", or put Effect: Disarm (Success) on by hand"}.`
          );
        break;
      case "off-guard":
        out.push(`${r.name} is off-guard until the start of ${r.name}'s next turn.`);
        break;
      case "feint-crit":
        out.push(
          r.everyone
            ? `${r.name} is off-guard to everyone's ${r.everyone} until the end of ${r.by}'s next turn.`
            : `${r.name} is off-guard to ${r.by}'s ${r.reach ?? "melee attacks"} until the end of ${r.by}'s next turn.`
        );
        break;
      case "feint-next":
        out.push(`${r.name} is off-guard to ${r.by}'s next melee attack this turn.`);
        break;
      case "feint-self":
        out.push(`${r.by} is off-guard to ${r.name}'s melee attacks until the end of ${r.by}'s next turn.`);
        break;
      case "free":
        out.push(`${r.name} escapes ${r.by}: ${r.what} ends${gm && r.vs ? ` (${r.vs})` : ""}.`);
        break;
      case "stuck" /* 0.14.18: the spell DC counts, whatever DC the card was rolled against */:
        out.push(`${r.name} doesn't escape ${r.by}: ${r.what} stays (${gm && r.vs ? r.vs : "against the spell DC"}).`);
        break;
      case "not-held":
        out.push(`${r.name} wasn't held by ${r.by}: nothing to escape.`);
        break;
      case "no-escape":
        out.push(`${r.name} can't try to Escape again until ${r.name}'s next turn.`);
        break;
      case "immune":
        out.push(`${r.name} can't be ${r.what} (immune).`);
        break;
      case "ended":
        out.push(`${r.name}'s ${r.what} ends${r.why ? `: ${r.why}` : ""}.`);
        break;
      case "error":
        out.push(`Something went wrong with ${r.name} (see the console).`);
        break;
    }
  }
  return out;
}
