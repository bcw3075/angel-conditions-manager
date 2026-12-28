/* What a spell attack does beyond its damage (0.14.11), pure logic: no Foundry globals, so the unit tests run it in plain Node. A spell
   rolled against AC says what a hit gives in result paragraphs ("Critical Success The target takes double damage and 1d4 persistent fire
   damage": Ignition; "The target gains the immobilized condition": Tangle Vine) or in plain sentences ("On a critical success, the target
   is also deafened for 1 round": Percussive Impact). The spell's own damage is spelldamage.mjs's; this reads the rest. */
import { plainText } from "./dclogic.mjs";
import { conditionsIn, degreeHtml } from "./spellsavelogic.mjs";

const HIT = /^(?:On a (?:hit|success)|(?:If|When) (?:you|your (?:spell )?attack|the (?:spell )?attack|it) (?:hits?|succeeds?))\b,?\s*/i;
const CRIT = /^On a critical (?:hit|success)\b,?\s*/i;
const CRIT_CLAUSE = /[,;]? (?:(?:and|or|but),? )?on a critical (?:hit|success),? /i;
/** "or double damage on a critical hit", "The splinters deal double damage on a critical hit and 2 bleed damage": the doubling is the damage's. */
const DOUBLED = /(?:,? or |\bdeals? )double damage on a critical (?:hit|success)\b(?: and )?/i;
const CRIT_BRACKET = /\s*\(([^()]*(?:\([^()]*\)[^()]*)*) on a critical (?:hit|success)\)/i;

/** The inline damage rolls of a piece of text: [{ all: as written with its label, formula }]. */
function rollsIn(html) {
  const s = String(html ?? ""),
    out = [];
  for (let at = s.indexOf("@Damage["); at >= 0; at = s.indexOf("@Damage[", at + 8)) {
    let depth = 0,
      j = at + 7;
    for (; j < s.length; j++) {
      if (s[j] === "[") depth++;
      else if (s[j] === "]" && --depth === 0) break;
    }
    const label = /^\{[^}]*\}/.exec(s.slice(j + 1))?.[0] ?? "";
    out.push({ all: s.slice(at, j + 1) + label, formula: s.slice(at + 8, j).split("|")[0] });
  }
  return out;
}
const lasting = f => /\[[^\]]*\b(?:persistent|bleed)\b[^\]]*\]/i.test(f);

/** Does this text ask for a save? Result paragraphs after one, or a hit that asks for one (Disintegrate), are the save's, not the attack's:
    nothing is read from them here. */
const savesToo = html =>
  /@Check\[(?:type:)?(?:fortitude|reflex|will)\b/i.test(html) || /\b(?:basic )?(?:Fortitude|Reflex|Will) sav(?:e|ing throw)\b/i.test(plainText(html));

/** The words of one degree of a spell attack (2 a hit, 3 a critical hit), as html, or null when its text says nothing of it. Its text with
    several results to pick from (Flense's living creature or undead, Comet Charge's element) answers { several: true }. */
export function attackWords(html, degree) {
  if (degree !== 2 && degree !== 3) return null;
  const s = String(html ?? "").replace(/&#39;|&rsquo;|\u2019/g, "'");
  const paras = degreeHtml(s);
  if (Object.keys(paras).length) return savesToo(s) ? null : paras[degree] ?? (degree === 3 ? (paras[2] ?? null) : null);
  const flat = s.replace(/<p>\s*<strong>\s*Heightened[^<]*<\/strong>[\s\S]*?<\/p>/gi, " ").replace(/<\/?(?:p|li|ul|ol|hr|br)\b[^>]*>/gi, "\n");
  const hit = [],
    crit = [];
  let leads = 0,
    after = null; /* "Additionally, the target is ...", "The target is ...": a sentence that goes on from the result before it */
  for (const raw of flat.split(/\n+|(?<=[.!])\s+(?=[A-Z<@])/)) {
    let x = raw.trim();
    if (!x) {
      after = null;
      continue;
    }
    const plain = plainText(x);
    if (CRIT.test(plain)) {
      crit.push(x.replace(CRIT, ""));
      after = crit;
      continue;
    }
    if (/\bdeals? double damage on a critical (?:hit|success) and /i.test(plain)) {
      crit.push(`the target takes ${x.slice(x.search(DOUBLED)).replace(DOUBLED, "")}`);
      continue;
    }
    if (/ on a hit\.?$/i.test(plain) && !/\bspell attack\b/i.test(plain)) {
      hit.push(x); /* "If the target is wearing metal armor ..., the target also takes 1d4 persistent electricity damage on a hit" */
      continue;
    }
    const lead = HIT.test(plain),
      /* "Make a spell attack roll ..., dealing 1d6 acid damage and causing the target to be dazzled for 1 round" */
      causing =
        (/\bspell attack\b/i.test(plain) ? /\bcausing (?:the|your) target to (?:be|become) (.*)$/i.exec(x) : null) ??
        /\bcreature it hits, making the target (.*)$/i.exec(x); /* Barbed Spear */
    if (!lead && !causing && !(after === hit && /^(?:Additionally, |In addition, )?the (?:target|creature) (?:is|becomes|takes)\b/i.test(plain))) {
      if (!/\bspell attack\b[^.]*\bdealing\b/i.test(plain)) after = null;
      else after = hit;
      continue;
    }
    after = hit;
    if (lead) leads++;
    x = causing ? `the target is ${causing[1].replace(/ if you hit\b/i, "")}` : x.replace(HIT, "");
    const inner = CRIT_BRACKET.exec(x);
    if (inner) {
      if (!/^(?:or )?double damage$/i.test(plainText(inner[1]))) crit.push(`the target takes ${inner[1].replace(/^double damage and /i, "double damage and is ")}.`);
      x = x.replace(CRIT_BRACKET, "");
    }
    const [plainHit, onCrit] = x.replace(DOUBLED, "").split(CRIT_CLAUSE);
    if (onCrit) crit.push(onCrit);
    hit.push(plainHit);
  }
  if (leads > 1) return { several: true };
  if (savesToo([...hit, ...crit].join(" "))) return null;
  if (degree === 2) return hit.length ? hit.join(" ") : null;
  /* a critical hit gives what a hit does, unless its own words say that anew ("dazzled for 1 round" ... "dazzled for 1 minute") */
  const said = crit.join(" "),
    names = new Set(conditionsIn(plainText(said)));
  const kept = hit.filter(x => {
    const c = conditionsIn(plainText(x));
    return !(c.length && c.every(y => names.has(y))) && !(/\b(?:pushed|pulled|knocked back)\b/i.test(plainText(x)) && /\b(?:pushed|pulled|knocked back)\b/i.test(plainText(said)));
  });
  /* "Blinded for 1 round on a critical hit" in place of the hit's dazzled */
  return [...(CRIT_BRACKET.test(plainText(flat)) && names.size ? kept.filter(x => !conditionsIn(plainText(x)).length) : kept), ...crit].join(" ") || null;
}

/** The persistent damage one degree adds that isn't the spell's own damage: { html: [the inline rolls], gm: true when it can't be rolled }, or null.
    whole: the spell's text (for a scaling roll its paragraph names only in words: Ignition), own: the spell's damage parts
    [{ type, category, formula }] (persistent damage among them comes with the damage roll). */
export function attackPersistent(words, whole, own = []) {
  const t = plainText(words ?? "");
  const mine = new Set(own.filter(p => p.category === "persistent" || p.type === "bleed").map(p => p.type));
  const typeOf = f => (/\bbleed\b/i.test(f) ? "bleed" : (/\[([^\]]*)\]/.exec(f)?.[1] ?? "").split(",").map(x => x.trim()).find(x => x !== "persistent"));
  const inline = rollsIn(words).filter(r => lasting(r.formula) && !mine.has(typeOf(r.formula)));
  if (inline.length)
    return /\b(?:if|unless|each time|whenever|every)\b/i.test(t.split(/(?<=[.!])\s+/).find(x => /\b(?:persistent|bleed)\b/i.test(x)) ?? "")
      ? { html: [], gm: true }
      : { html: inline.map(r => r.all) };
  /* in words only: "1d4 persistent fire damage" */
  const m = /\b(\d+(?:d(\d+))?) persistent ([a-z]+) damage\b/i.exec(t);
  if (!m || mine.has(m[3].toLowerCase())) return null;
  const type = m[3].toLowerCase(),
    die = /d(\d+)/.exec(own.find(p => p.category !== "persistent")?.formula ?? "")?.[1] ?? m[2];
  const scaled = rollsIn(whole).filter(r => lasting(r.formula) && typeOf(r.formula) === type);
  const pick = scaled.length > 1 ? scaled.find(r => new RegExp(`d${die}\\b`).test(r.formula)) : scaled[0];
  if (pick) return { html: [pick.all] };
  /* no roll that grows with the rank: the book's number stands only for a spell with none said to grow */
  return /<strong>\s*Heightened[^<]*<\/strong>[^<]*\bpersistent\b/i.test(whole) ? { html: [], gm: true } : { html: [`@Damage[${m[1]}[${type === "bleed" ? "persistent,bleed" : `persistent,${type}`}]]`] };
}

/** A degree's words with their damage taken out, for the reader of conditions: "The beam deals double damage, and the target is Dazzled for 1
    minute" is about the target alone. */
export function withoutDamage(words) {
  return plainText(words ?? "")
    .split(/(?<=[.!])\s+/)
    .map(x =>
      x
        .replace(/^.*?\bdamage\b(?: \([^()]*\))?,? (?:and|plus|then) (?=(?:the|an?) (?:target|creature)\b|it\b|you\b)/i, "")
        .replace(/^((?:the|an?) (?:target|creature)|it) (?:takes|suffers) (?:[^.,;]*?) damage,? and (?=[a-z])/i, "$1 ")
        .replace(/^((?:the|an?) (?:target|creature)|it) (?=an? [^a-z]?\d)/i, "$1 takes ") /* "takes full damage and a -5-foot penalty" */
        .replace(/^double the [^,]*damage,? and /i, "")
        .replace(/^you blast the target's eyes, making them /i, "the target is ")
        .replace(/^the [a-z]+ knocks the target prone\b/i, "the target falls prone")
        .replace(/,? but not the [a-z]+ condition\b/i, "")
        .replace(/\bis is\b/, "is")
    )
    .filter(x => !/^(?:the |you |it )?[^.]*\bdamage\.?$/i.test(x) || /\b(?:if|each time|additional)\b/i.test(x) || conditionsIn(x).length > 0)
    .join(" ")
    .trim();
}
const MORE =
  /\b(?:push|pull|knock|launch|penalt|weakness|tether|impal|additional|immobiliz|specialization)\w*|\bmark(?:ed)?\b|\btemporary Hit Points\b|\beach time\b|\bcan't\b|\balso takes\b.*\bon a hit\b/i;
/** 0.14.11: everything a spell attack's degree gives beyond the spell's own damage, for the save reader (spellsaves.mjs): { html: the degree's
    words as one result paragraph, with the effect it links when that goes on the target, persist: its persistent damage as extraPlan gives
    it, left: words for the GM }, or null when there is nothing. links: the spell effects its text links [{ uuid, name }], own: its damage parts. */
export function attackResult(html, degree, { links = [], own = [] } = {}) {
  const words = attackWords(html, degree);
  if (!words) return null;
  const head = `<strong>${degree === 3 ? "Critical Success" : "Success"}</strong>`;
  if (words.several) return { html: "", persist: null, left: "its text gives several results to pick from: left to you" };
  const rest = withoutDamage(words),
    pers = attackPersistent(words, html, own),
    more = saysMore(words),
    tag = links.length === 1 && linkGoesOn(words) === "target" ? ` @UUID[${links[0].uuid}]{${links[0].name}}` : "";
  if (!more && !tag && !pers && !conditionsIn(rest).length) return null;
  return { html: `<p>${head} ${rest}${tag}</p>`, persist: pers, left: more ? rest : "", escape: /[^.]*\bEscape\b[^.]*\./i.exec(rest)?.[0]?.trim() ?? null };
}
/** Does a degree say something this module can't do by itself, besides damage and conditions (a push, a penalty with no effect to put on)? */
export const saysMore = words => MORE.test(withoutDamage(words));

/** Whom an effect a spell attack links goes on, by this degree's words: "target" (a penalty, a weakness, a mark), or null (the caster's own
    gain, or nothing that sounds like it: Glutton's Jaws, Hand of the Apprentice, a mark the caster keeps: Vindicator's Mark). */
export function linkGoesOn(words) {
  const t = plainText(words ?? "");
  return /\b(?:penalty|weakness|giving it)\b/i.test(t) && !/\byou gain\b/i.test(t) ? "target" : null;
}
