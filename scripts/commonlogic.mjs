/* Small constants and words every feature shares (code review CM-8, 0.13.5): one copy each. Pure: no Foundry globals. */

/** A hero point's reroll is a new card: the card it replaces is the latest of its kind within this long (5 minutes). */
export const REROLL_WITHIN = 300000;

/** The traits that make an effect magical (what "only magic" locks and counteract read). */
export const MAGIC = new Set(["magical", "arcane", "divine", "occult", "primal"]);

/** PF2e's conditions that carry a value (clumsy 1, frightened 2...). One list: the spell-save reader's copy lacked doomed and wounded. */
export const VALUED = new Set([
  "clumsy",
  "doomed",
  "drained",
  "enfeebled",
  "frightened",
  "sickened",
  "slowed",
  "stunned",
  "stupefied",
  "wounded",
]);

const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, twelve: 12, a: 1, an: 1 };
/** A number written as digits or as a word ("two", "an"), else null. */
export const num = w => (/^\d+$/.test(String(w ?? "")) ? Number(w) : (NUM[String(w ?? "").toLowerCase()] ?? null));

/** The first letter in capitals ("frightened" -> "Frightened"). */
export const cap = s =>
  String(s ?? "")
    .charAt(0)
    .toUpperCase() + String(s ?? "").slice(1);
/** The same, with a slug's hyphens as spaces ("off-guard" -> "Off guard"). */
export const capSlug = s => cap(s).replace(/-/g, " ");
