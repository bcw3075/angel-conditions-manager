/* What a Strike's hit gives beyond its damage (0.14.7), read from the ability its attack effect names (Leaf Leshy's Deafening Blow, a
   draugr's Grotesque Gift): pure, no Foundry globals. Poisons and diseases are afflictlogic.mjs's. */
import { plainText } from "./dclogic.mjs";
import { isSaveText, readResults } from "./spellsavelogic.mjs";

/** Attack effects that are actions of their own after a Strike (Grab, Knockdown, Push, Pull; an elemental wave's "Push or Pull 10 feet"):
    never given by the hit itself. */
export const isOwnAction = slug => /^(?:(?:improved-)?(?:grab|knockdown|push|pull)|push-or-pull(?:-.*)?)$/.test(slug);

const CONDITION = /\b(?:is|becomes?)\s+@UUID\[[^\]]*conditionitems/i;
/* an ordinary hit gives it too, a critical one only more (a xulgath leader's Weakening Strike) */
const ANY_HIT = /(?<!critically )\b(?:hit by|hits (?:an?|any|the))\b|\b(?:successful|succeeds at an?) (?:[\w'-]+ ){0,3}Strike\b/i;
/* written as an action, given by the hit all the same (an eremite's Exquisite Pain, a green man's Absorb Magic) */
const BY_HIT = /^(?![^]*\b(?:Requirements?\b|makes? an? \w+ Strike))[^]*(?:\bcreatures? (?:critically )?hit by\b|\bon a (?:successful|critical) (?:hit|\w+ Strike)\b)/i;
const HEADING = /<strong>\s*(?:Critical )?(?:Success|Failure)\s*<\/strong>/i;
/* what a hit does beside its save and its results: the attacker's own gain, a result shifted by a degree */
const ASIDE = /(?<!can't )\b(?:regains?|gains?)\b[^.]*\bHit Points\b|\bone degree of success\b/i;
const sentences = s => s.split(/(?<=[.;])\s+(?=[A-Z])/).map(x => x.trim()).filter(Boolean);

/** Read a rider: { ask: { stat, dc } (the target's save) or null, needs: { crit, damage, living }, why (what stops the module asking it) or
    null, also: [sentences the GM does by hand beside the save] }; null for an ability that takes an action of its own (Wicked Bite): a hit
    doesn't give it. type: PF2e's action type (passive, action, reaction, free). */
export function readRider(html, { type = "passive" } = {}) {
  const raw = String(html ?? ""),
    out = { ask: null, needs: { crit: false, damage: false, living: false }, why: null, also: [] },
    no = why => ({ ...out, why });
  if (type === "action" && !BY_HIT.test(plainText(raw))) return null;
  const at = raw.search(/@Check\[/i),
    lead = plainText(at < 0 ? raw : raw.slice(0, at));
  out.needs = {
    crit: /\bcritical(?:ly)? hits?\b/i.test(lead) && !ANY_HIT.test(lead),
    damage: /\bdamaged by\b|\bdamages (?:a|an|any|the)\b|(?<!n't )\b(?:takes?|deals?) (?:(?!no\b|any\b)\w+ )?damage (?:to|from|with)\b/i.test(lead),
    living: /\bliving (?:creature|target)\b/i.test(lead),
  };
  if (!["passive", "action"].includes(type)) return no("a reaction or free action: its choice");
  if (at < 0) {
    const asks = HEADING.test(raw) || /\bmust (?:attempt|succeed)\b/i.test(lead), /* a save named without a link: its results aren't the hit's */
      gives = asks ? null : sentences(lead).find(x => /\b(?:becomes?|is) (?:[A-Z][\w-]+)(?: \d)?\b/.test(x) && !/\bif (?:the|a) \w+ is\b/i.test(x)); /* its own words, for the GM's line (a boggard's Tongue Grab) */
    return no(CONDITION.test(raw) && gives ? gives.replace(/[.;,]\s*$/, "") : "no save in its text");
  }
  if (!isSaveText(raw)) return no("its text isn't a plain save");
  const saves = [...raw.matchAll(/@Check\[([^\]]*)\]/g)].map(m => m[1].toLowerCase().split("|")).filter(p => !/^(?:type:)?flat$/.test(p[0]));
  if (saves.length !== 1) return no("its text has more than one save");
  const [p] = saves,
    stat = p[0].replace(/^type:/, ""),
    dc = Number(p.find(x => /^dc:\d+$/.test(x))?.slice(3));
  if (!dc) return no("its text gives no DC");
  if (p.some(x => /^basic(?::true)?$/.test(x))) return no("its save is against damage of its own");
  if (/\balready\b|\bfirst time\b|\bonce per\b|\b(?:when|if|whenever) [^.]{0,60}?\b(?:Push|Pull|Grab|Knock)(?:e?s|ed)?\b/i.test(lead)) return no("it doesn't come with every hit");
  if (!Object.values(readResults(raw) ?? {}).some(Boolean)) return no("its results can't be read");
  /* what the hit gives whatever the save says: a condition named before the save (Camel Spit), the attacker's own gain (Drain Life) */
  const before = raw.slice(0, at),
    tail = raw.slice(at),
    cut = tail.search(HEADING),
    after = cut < 0 ? tail : tail.slice(0, cut);
  const tidy = x => x.replace(/,? (?:and|then) (?:\w+ ){0,3}must (?:succeed|attempt).*$/i, "").replace(/[.;,]\s*$/, ""),
    said = sentences(lead),
    rest = plainText(after).replace(/^[^.;]*[.;]?\s*/, ""); /* the save's own sentence is the results' */
  if (CONDITION.test(before)) out.also.push(tidy(said.pop()));
  for (const x of [...said, ...sentences(rest)]) if (ASIDE.test(x)) out.also.push(tidy(x));
  return { ...out, ask: { stat, dc } };
}

/* more than damage: a length, a gain, a penalty, a check, a limit PF2e can't see */
const MORE =
  /\b(?:until|unless|for \d+ \w+|regains?|gains?|penalty|DC|flat check|(?:first|second) time|once per|reduce[sd]?|takes? the same|Speeds?|already|only if|last round|pushed|pulled|knocked|must)\b/i;
const atoms = p => (typeof p === "string" ? [p] : Array.isArray(p) ? p.flatMap(atoms) : p && typeof p === "object" ? Object.values(p).flatMap(atoms) : []);

/** Is all this ability gives a hit already in the Strike's damage roll (a scarecrow's Clawing Fear: 1d6 more against a frightened creature)?
    True when PF2e's own rules on it add damage, by what PF2e sees for itself (the weapon, the target, the result), and its text says nothing
    else. One with a switch somebody ticks (a herexen's Heretic's Smite) is not: false. rules: the item's rule elements. */
export function inTheDamage(html, rules = []) {
  const raw = String(html ?? ""),
    adds = (rules ?? []).filter(r => ["DamageDice", "FlatModifier"].includes(r?.key) && [r.selector].flat().some(x => /(?:^|-)damage$/.test(String(x ?? ""))));
  if (!adds.length || /@Check\[/i.test(raw) || MORE.test(plainText(raw))) return false;
  const seen = adds.flatMap(r => atoms(r.predicate));
  if (!seen.every(x => /^(?:item|target|check:outcome):?/.test(x))) return false;
  /* in a world the link holds the condition's id and its name stands behind it: @UUID[...Item.TBSHQspnbcqxsmjL]{Frightened} */
  return [...raw.matchAll(/@UUID\[[^\]]*?\.conditionitems\.Item\.([^\]]+)\](?:\{([^}]*)\})?/gi)].every(m =>
    seen.includes(
      `target:condition:${(m[2] ?? m[1])
        .trim()
        .toLowerCase()
        .replace(/ \d+$/, "")
        .replace(/\s+/g, "-")}`
    )
  );
}

/** Does this hit give it? null when it does, else why not: "crit" (it needs a critical hit), "damage" (the blow dealt none), "living" (the
    target is no living creature). dealt: true, false, or null when nobody has said. */
export function riderMisses(read, { degree = 2, dealt = null, living = true } = {}) {
  if (read.needs.crit && degree < 3) return "crit";
  if (read.needs.damage && dealt === false) return "damage";
  if (read.needs.living && !living) return "living";
  return null;
}

/** The words of the card that asks a rider's save. */
export const riderWords = r =>
  `${r.name} is hit by ${r.source}: a ${r.stat.replace(/^./, c => c.toUpperCase())} save against it${r.ifHurt ? ", if the blow deals damage" : ""}.`;
