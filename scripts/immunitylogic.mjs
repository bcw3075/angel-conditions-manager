/* Temporary immunity (0.14.0, the audit's C4), pure logic: no Foundry globals, so the unit tests run it in plain Node. Reads what an
   ability's, item's or spell's text says about a creature becoming temporarily immune to it after a save ("Regardless of the result of
   the saving throw, the creature is temporarily immune to this monster's Frightful Presence for 1 minute."). */
import { plainText } from "./dclogic.mjs";
import { num } from "./commonlogic.mjs";

const DEGREES = { "critical success": 3, success: 2, failure: 1, "critical failure": 0 };
const ALL = [0, 1, 2, 3];
const norm = html => String(html ?? "").replace(/&#39;|&rsquo;|’/g, "'");

/** The duration in an immunity sentence: { value, unit } or null. */
export function immunityDuration(words) {
  /* 0.14.4: the time said after "temporarily immune", never a condition's before it ("is Slowed 1 for 1 round and is temporarily immune to
     Captivating Dance for 24 hours") */
  const t = String(words ?? ""),
    at = t.search(/\btemporarily immune\b/i);
  const m = /\bfor (\d+|one|two|three|four|five|six|ten|twelve|twenty-four|a|an) (round|minute|hour|day|week)s?\b/i.exec(at < 0 ? t : t.slice(at));
  if (!m) return null;
  const value = m[1].toLowerCase() === "twelve" ? 12 : m[1].toLowerCase() === "twenty-four" ? 24 : num(m[1].toLowerCase());
  if (!value) return null;
  /* review F6: PF2e's effects count no weeks */
  return m[2].toLowerCase() === "week" ? { value: value * 7, unit: "days" } : { value, unit: `${m[2].toLowerCase()}s` };
}

const ONLY_CRIT =
  /^(?:(?:an?|any|each|those|creatures|targets|the)\b[^,;]{0,30}?\b(?:that|who) critically succeeds?(?: (?:at|on) (?:its|their|the|this) (?:save|saving throw)s?)?|on a critical success,? (?:the|an?) \w+) (?:is|are|becomes?) (?:then )?temporarily immune\b[^,;]*$/i;

/** Which degrees a body sentence's immunity follows: "regardless", "once it attempts", or none named: every degree; "that succeeds"
    (or "successfully saves"): success and critical success; "that fails": failure and critical failure. null: one this can't tell
    ("that critically fails ... immune to being blinded by": a part of the result, the GM's). */
function degreesOf(s) {
  if (/\bregardless\b|\bonce (?:a creature|it|the \w+) attempts\b|\bwhatever the\b/i.test(s)) return { degrees: ALL };
  /* review F8: a part of one degree's result ("that critically fails is also blinded ... and then immune"): that degree, the GM's */
  if (/\bcritical(?:ly)? fail/i.test(s)) return { degrees: [0], gm: true };
  /* 0.14.7: unless that is all it says ("those who critically succeed are temporarily immune for 1 minute": Terrifying Croak) */
  if (/\bcritical(?:ly)? succe/i.test(s)) return { degrees: [3], gm: !ONLY_CRIT.test(s) };
  /* review F3: plurals and other forms ("Creatures that succeed at their saves", "on a failed save") */
  const won = /\bsucce(?:ed|eds|eded|ss|ssful|ssfully)\b|\bsaves? successfully\b/i.test(s),
    lost = /\bfail(?:s|ed|ure)?\b/i.test(s);
  if (won && lost) return { degrees: ALL, gm: true };
  if (won) return { degrees: [2, 3] };
  if (lost) return { degrees: [0, 1] };
  return { degrees: ALL };
}

/** Every temporary immunity a text gives: [{ degrees: [0..3], duration: { value, unit } | null, all, words, gm }]. all: "to all
    stench auras" (any creature's source of that name), else only this source from this creature. gm: true when the sentence says more
    than this reads (an "if", "unless", no duration): the GM's line, with its words. */
export function readImmunity(html) {
  const s = norm(html),
    out = [];
  const add = (words, { degrees, gm: unsure = false }) => {
    const t = words.trim();
    const duration = immunityDuration(t);
    /* 0.14.8: "If the creature succeeds, it's temporarily immune" (Patience of Stone) is this save; in a result's own words, a later one */
    const said = degrees.join() === "2,3" ? t.replace(/^if (?:the (?:creature|target)|it) succeeds(?: at (?:the|its) sav(?:e|ing throw))?,/i, "") : t;
    const gm = unsure || !duration || /\b(if|unless|until|while|as long as)\b/i.test(said.replace(/\bonce\b[^,]*,/i, ""));
    out.push({ degrees, duration, all: /\bimmune to (?:(?:all|any|every)\b|[^.,;]*\bauras\b)/i.test(t) /* 0.14.8: 'to pugwampi unluck auras' */, words: t, gm });
  };
  /* in a degree's paragraph: that degree only */
  const paras = [...s.matchAll(/<p>\s*<strong>\s*(Critical Success|Success|Failure|Critical Failure)\s*<\/strong>([\s\S]*?)<\/p>/gi)];
  for (const m of paras) {
    const d = DEGREES[m[1].toLowerCase()];
    for (const x of plainText(m[2]).split(/(?<=[.!])\s+/)) if (/temporarily immune/i.test(x)) add(x, { degrees: [d] });
  }
  const body = plainText(
    s
      .replace(/<p>\s*<strong>\s*(Critical Success|Success|Failure|Critical Failure|Heightened[^<]*)\s*<\/strong>[\s\S]*?<\/p>/gi, " ")
      .replace(/<p>\s*<strong>\s*(?:Activate|Trigger|Requirements?|Frequency)\b[\s\S]*?<\/p>/gi, " ")
  );
  for (const x of body.split(/(?<=[.!])\s+/)) {
    if (!/temporarily immune/i.test(x)) continue;
    /* 0.14.7: said after a semicolon with a "who" of its own, that part is read alone */
    const part = x.split(/;\s+/).find(y => /temporarily immune/i.test(y));
    const own = part !== x && /^(?:those|creatures|targets|an?|any|each|on)\b.*\b(?:succe|fail)/i.test(part) ? part : x;
    add(own, degreesOf(own.trim()));
  }
  return out;
}

/** The immunity a degree gives (the first one readable for it), or a GM one for that degree, or null. */
export function immunityFor(list, degree) {
  const mine = (list ?? []).filter(x => x.degrees.includes(degree));
  return mine.find(x => !x.gm) ?? mine[0] ?? null;
}

/** Does a kept immunity cover this source? kept: the effect's flag { name, uuid, by, all }; src: { name, uuid, by }. */
export function covers(kept, src) {
  if (!kept || !src) return false;
  const same = String(kept.name ?? "").toLowerCase() === String(src.name ?? "").toLowerCase();
  if (kept.all) return same;
  if (kept.uuid && src.uuid && kept.uuid === src.uuid) return true;
  return same && !!kept.by && kept.by === src.by;
}

/** The effect's name: "Immune: Frightful Presence (Goblin Boss)", or with no creature named when players can't see its name. */
export const immunityName = (source, by) => `Immune: ${source}${by ? ` (${by})` : ""}`;

/** 0.14.11: the trait of a power that a creature is immune to as a whole, or null. immunities: its immunity types; damageTypes: PF2e's
    kinds of damage. An immunity to a kind of damage (fire, void) stops that damage only, which PF2e counts itself; one to mental or poison
    stops every effect with the trait, and "fear effects" the fear ones. */
export function effectImmunity(immunities, traits, damageTypes = []) {
  const imm = new Set(immunities ?? []),
    kinds = new Set(damageTypes);
  return (traits ?? []).find(t => imm.has(`${t}-effects`) || (imm.has(t) && (!kinds.has(t) || t === "mental" || t === "poison"))) ?? null;
}
