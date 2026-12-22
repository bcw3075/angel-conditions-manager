/* Mirror Image (0.13.7), pure logic: no Foundry globals, so the unit tests run it in plain Node. Rules (Player Core, Mirror Image; PF2e's
   own text): any attack that would hit you has a chance of hitting an image instead: 1 on 1d4 with three images, 1-2 on 1d6 with two,
   1-3 on 1d6 with one. An image that is hit is destroyed. An attack roll that fails but doesn't critically fail destroys an image and has
   no other effect. A critical success that would hit an image destroys one and becomes a success against you. With no images left the
   spell ends. Found in play (2026-12-12): nothing tracked the images, and the table argued over the card's die. */

/** The effect's slugs and source (PF2e 8.7.2: "Spell Effect: Mirror Image", its badge a counter 1 to 3). */
export const MIRROR_SOURCE = "Compendium.pf2e.spell-effects.Item.0PO5mFRhh9HxGAtv";
export const MIRROR_SLUGS = new Set(["spell-effect-mirror-image", "effect-mirror-image", "mirror-image"]);

/** The die for the images left: { formula, you } where a result of `you` or less hits the creature itself. null with none. */
export function mirrorDie(images) {
  const n = Math.max(0, Math.min(3, Math.trunc(Number(images) || 0)));
  if (!n) return null;
  return n === 3 ? { formula: "1d4", you: 1 } : { formula: "1d6", you: n === 2 ? 2 : 3 };
}

/** An attack's outcome against a creature with images. degree: the attack's degree of success against it (0 critical failure to 3
    critical success); images: how many are left; roll: the die's result (needed only for a hit). Answers { you: the attack reaches the
    creature, degree: its degree against the creature (a critical turned into a success), destroy: an image goes, why: "none" | "miss" |
    "image" | "you" | "crit" }. A degree it can't read changes nothing. */
export function mirrorOutcome(degree, images, roll = null) {
  const n = Math.max(0, Math.trunc(Number(images) || 0));
  if (!n || ![0, 1, 2, 3].includes(degree)) return { you: degree >= 2, degree, destroy: false, why: "none" };
  if (degree === 0) return { you: false, degree, destroy: false, why: "none" };
  if (degree === 1) return { you: false, degree, destroy: true, why: "miss" };
  const die = mirrorDie(n);
  if (roll != null && roll <= die.you) return { you: true, degree, destroy: false, why: "you" };
  if (degree === 3) return { you: true, degree: 2, destroy: true, why: "crit" };
  return { you: false, degree: 1, destroy: true, why: "image" };
}

/** The card's words. name: the creature's (as players may see it); r: mirrorOutcome's answer; die: { formula, result } when rolled;
    left: images left after it. */
export function mirrorWords(name, r, { die = null, left = 0 } = {}) {
  const rolled = die ? ` (${die.formula}: ${die.result})` : "";
  const after = left > 0 ? `${left} image${left === 1 ? "" : "s"} left` : "no images left: Mirror Image ends";
  switch (r?.why) {
    case "miss":
      return `Mirror Image: the miss destroys one of ${name}'s images; it has no other effect. ${after}.`;
    case "image":
      return `Mirror Image${rolled}: the attack hits an image instead of ${name}, and the image is destroyed. No damage or other effect to ${name}. ${after}.`;
    case "crit":
      return `Mirror Image${rolled}: the critical hit strikes an image, which is destroyed, and becomes a success against ${name} (roll damage as a hit, not a critical). ${after}.`;
    case "you":
      return `Mirror Image${rolled}: the attack gets past the images and hits ${name}.`;
    default:
      return "";
  }
}

/** How many attacks a creature's `lastMirror` remembers (0.14.4: a flurry's Strikes, or two attackers', roll before their damage). */
export const MIRROR_KEEP = 8;

/** The attacks a creature's `lastMirror` remembers, newest first: the newest record, with the ones before it in its `earlier`. */
export const mirrorRecords = mark => (Array.isArray(mark) ? mark : mark ? [mark, ...(mark.earlier ?? [])] : []);

const live = (r, hit, within) => !r.spent && r.item === hit.item && Math.abs(Number(hit.at) - Number(r.at)) <= within;
/* a hit that reached the creature and whose damage hasn't come: past the images, a critical turned into a hit, or an image hit the GM undid */
const owed = r => !r.paid && (r.undone ? ["image", "crit"].includes(r.why) : ["you", "crit"].includes(r.why));

/** The hit this damage belongs to: of the ones still owed their damage with this item, a critical roll's critical first, else the newest;
    null with none. crit: null when the damage doesn't say. */
export function mirrorOwed(marks, hit, { within = 120000, crit = null } = {}) {
  if (!hit?.item) return null;
  const open = mirrorRecords(marks).filter(r => live(r, hit, within) && owed(r));
  return (crit == null ? null : open.find(r => (r.why === "crit" || r.degree === 3) === crit)) ?? open[0] ?? null;
}

/** A new attack with this item comes: an older hit still owed its damage, though damage with the item has come since, had it in that same roll
    (a Flurry of Blows' two hits in one), so it is owed nothing more (0.14.4). */
export function mirrorLapse(marks, item) {
  const list = mirrorRecords(marks),
    came = Math.max(0, ...list.filter(r => r.item === item && r.paidAt).map(r => r.paidAt));
  return list.map(r => (r.item === item && owed(r) && !r.spent && Number(r.at) < came ? { ...r, paid: "together" } : r));
}

/** Does a damage application belong to an attack whose blow an image took? marks: the creature's `lastMirror` (or one record); hit:
    { item, at } of the damage (its item's uuid, the time). within: how long after the attack its damage may come. Answers "block" (an
    image took it: no damage), "halve" (a critical turned into a success: a critical damage roll counts as a hit's), or null. An attack
    is known only by its weapon, so while a hit with that weapon still waits for its damage, nothing is blocked (0.14.4). */
export function mirrorDamage(marks, hit, { within = 120000, crit = false } = {}) {
  if (!hit?.item) return null;
  const due = mirrorOwed(marks, hit, { within, crit });
  if (due) return due.why === "crit" && !due.undone && crit ? "halve" : null;
  const old = mirrorRecords(marks).filter(r => live(r, hit, within) && !r.undone);
  if (old.some(r => r.why === "image" || r.why === "miss")) return "block";
  return crit && old[0]?.why === "crit" ? "halve" : null;
}
