/* Pure logic of the flat checks (0.2.0): no Foundry globals, so the unit tests run it in plain Node. */
import { isCastCard } from "./logic.mjs";

/** Senses that are vision: a creature whose only precise senses are these is the one blinded or dazzled hampers. */
export const VISION_SENSES = new Set([
  "vision",
  "darkvision",
  "greater-darkvision",
  "low-light-vision",
  "see-invisibility",
  "infrared-vision",
]);

/** Has a creature a precise sense other than vision (echolocation, precise tremorsense...)? senses: [{ type, acuity }]. */
export const otherPreciseSense = senses => (senses ?? []).some(s => s?.acuity === "precise" && !VISION_SENSES.has(s.type));

/** The flat check to target a creature with an attack, spell or other effect (Rules: Concealed, Hidden, Undetected, Invisible,
    Blinded, Dazzled). s: { visioner: what PF2e Visioner says the attacker sees of the target ("observed", "concealed", "hidden",
    "undetected") or null, target: the target's condition slugs, attacker: the attacker's condition slugs, otherPrecise: the attacker
    has a precise sense other than vision, seesInvisible: it has see invisibility }. Only the highest DC is rolled.
    Answers { dc: 0 | 5 | 11, why }: why is the target's state ("concealed", "hidden", "undetected", "invisible") or the attacker's
    ("blinded", "dazzled"). */
export function targetFlat(s = {}) {
  const t = new Set(s.target ?? []),
    a = new Set(s.attacker ?? []),
    found = [];
  const VIS = { concealed: 5, hidden: 11, undetected: 11 };
  if (VIS[s.visioner]) found.push({ dc: VIS[s.visioner], why: s.visioner, by: "target" });
  for (const c of ["undetected", "hidden", "concealed"]) if (t.has(c)) found.push({ dc: VIS[c], why: c, by: "target" });
  if (t.has("invisible"))
    found.push(s.seesInvisible ? { dc: 5, why: "concealed", by: "target" } : { dc: 11, why: "invisible", by: "target" });
  if (!s.otherPrecise) {
    if (a.has("blinded")) found.push({ dc: 11, why: "blinded", by: "attacker" });
    else if (a.has("dazzled")) found.push({ dc: 5, why: "dazzled", by: "attacker" });
  }
  if (!found.length) return { dc: 0, why: null, by: null };
  return found.reduce((best, f) => (f.dc > best.dc ? f : best));
}

/** The flat checks an action asks of its own doer before it takes effect (Rules: Stupefied, Grabbed, Deafened), and a failure
    loses the action. Several would lose the same action, so one is rolled, at the highest DC (Rules: Flat Checks; 0.14.14). a: { cast: it is Cast a Spell, traits: the action's traits, stupefied: the value or 0,
    grabbed, deafened }. Answers [] or [{ dc, why }] ("stupefied", "grabbed", "deafened"). */
export function actionFlats(a = {}) {
  const traits = new Set(a.traits ?? []),
    out = [];
  if (a.cast && Number(a.stupefied) > 0) out.push({ dc: 5 + Number(a.stupefied), why: "stupefied", value: Number(a.stupefied) });
  if (a.grabbed && traits.has("manipulate")) out.push({ dc: 5, why: "grabbed" });
  if (a.deafened && traits.has("auditory")) out.push({ dc: 5, why: "deafened" });
  return out.length ? [out.reduce((best, x) => (x.dc > best.dc ? x : best))] : [];
}

/** What kind of card asks for flat checks: "cast" (a spell really cast), "attack" (an attack roll, not a reroll), "check" (another
    check with the attack, manipulate or auditory trait, not a reroll: Grapple, Trip, Disable a Device...), "damage" (a creature took
    damage), or null. m: a message or its data; cast: isCastCard(m). */
export function flatKind(m, cast = isCastCard(m)) {
  if (cast) return "cast";
  const ctx = m?.flags?.pf2e?.context;
  if (!ctx?.type) return null;
  if (ctx.type === "damage-taken") return "damage";
  if (ctx.isReroll) return null;
  if (["attack-roll", "spell-attack-roll"].includes(ctx.type)) return "attack";
  const traits = new Set(ctx.traits ?? []);
  if (/-check$/.test(ctx.type) && ["attack", "manipulate", "auditory"].some(x => traits.has(x))) return "check";
  return null;
}

/** Was this damage from an attack or a spell (confused's recovery check)? d: { originType: the card's flags.pf2e.origin.type,
    options: its context options, healing: appliedDamage.isHealing, applied: appliedDamage is there (null when nothing got through) }. */
export function damageFromAttackOrSpell(d = {}) {
  if (!d.applied || d.healing) return false;
  if (d.originType === "condition") return false; /* persistent damage at the end of a turn */
  const o = new Set(d.options ?? []);
  if (o.has("persistent") || o.has("item:type:condition")) return false;
  return (
    ["spell", "weapon", "melee", "shield"].includes(d.originType) || o.has("item:type:spell") || o.has("action:strike") || o.has("attack")
  );
}

/** One flat check's words. r: { why, dc, total, ok, value?, target?: a name, who: the doer's name, kind: "target" | "action" | "confused",
    what: "attack" | "spell" | "check" | "action", void? }. */
export function flatWords(r) {
  const res = `${r.total}, ${r.ok ? "success" : "failure"}`;
  if (r.void) return `Flat check DC ${r.dc} (${flatReason(r)}): voided by the GM.`;
  if (r.kind === "confused")
    return `Flat check DC ${r.dc} (confused, took damage from an attack or spell): ${res}. ${r.ok ? `${r.who} is no longer confused.` : `${r.who} stays confused.`}`;
  if (r.kind === "action")
    return `Flat check DC ${r.dc} (${flatReason(r)}): ${res}. ${r.ok ? "It goes ahead." : `The ${r.what === "spell" ? "spell is" : "action is"} lost.`}`;
  return `Flat check DC ${r.dc} (${flatReason(r)}): ${res}. ${r.ok ? "It goes ahead." : `It doesn't affect ${r.target}.`}`;
}
export function flatReason(r) {
  switch (r.why) {
    case "stupefied":
      return `stupefied ${r.value ?? r.dc - 5}, casting a spell`;
    case "grabbed":
      return "grabbed, a manipulate action";
    case "deafened":
      return "deafened, an auditory action";
    case "confused":
      return "confused";
    case "blinded":
    case "dazzled":
      return `${r.who} is ${r.why}`;
    case "invisible":
      return `${r.target} is invisible`;
    default:
      return `${r.target} is ${r.why}`;
  }
}
