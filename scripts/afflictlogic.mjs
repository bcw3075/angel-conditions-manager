/* Afflictions (0.6.0): poisons and diseases read from their text, their stages and the saves between them. The pure logic, no
   Foundry globals. PF2e 8.7.0's own affliction item can't be made in a release build (its constructor throws), so the module keeps
   an affliction on a plain effect with its stages in a flag. */
import { plainText, SAVE_CONDITIONS } from "./dclogic.mjs";
import { UNIT_SECONDS } from "./timerlogic.mjs";

/** The conditions a stage can give (the save conditions and doomed). */
export const STAGE_CONDITIONS = [...SAVE_CONDITIONS, "doomed"];
const UNIT = { round: "rounds", minute: "minutes", hour: "hours", day: "days", week: "weeks", month: "months", year: "years" };
const SECONDS = { ...UNIT_SECONDS, weeks: 604800, months: 2592000, years: 31536000 }; /* 0.14.3: a month 30 days, a year 365 */

/** "@Damage[1d4[poison]]" (any nesting, several instances split by top-level commas) as words: "1d4 poison". */
export function damageWords(html) {
  const s = String(html ?? "");
  let out = "",
    i = 0;
  while (i < s.length) {
    const at = s.indexOf("@Damage[", i);
    if (at < 0) {
      out += s.slice(i);
      break;
    }
    out += s.slice(i, at);
    let j = at + 8,
      depth = 1;
    while (j < s.length && depth) {
      if (s[j] === "[") depth++;
      else if (s[j] === "]") depth--;
      j++;
    }
    const inner = s.slice(at + 8, j - 1).split("|")[0];
    let end = j;
    if (s[end] === "{") {
      const close = s.indexOf("}", end);
      if (close > 0) end = close + 1;
    } /* a label would hide the types */
    out += splitTop(inner)
      .map(inst => {
        const m = /^\(?(.+?)\)?\[([^\]]*)\]$/.exec(inst.trim());
        if (!m) return inst;
        return `${m[1]} ${m[2]
          .split(",")
          .map(x => x.trim())
          .filter(Boolean)
          .join(" ")}`;
      })
      .join(" and ");
    i = end;
  }
  return out;
}
function splitTop(s) {
  const parts = [];
  let d = 0,
    cur = "";
  for (const ch of s) {
    if (ch === "[" || ch === "(") d++;
    if (ch === "]" || ch === ")") d--;
    if (ch === "," && !d) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) parts.push(cur);
  return parts;
}

/** A duration in words ("1 round", "1d4 hours", "6 rounds") as { value, unit } (value a number, or a dice formula). Null when it isn't one. */
export function parseDuration(words) {
  const m = /^\s*(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s+(round|minute|hour|day|week|month|year)s?\s*$/i.exec(String(words ?? ""));
  if (!m) return null;
  const v = /d/i.test(m[1]) ? m[1].replace(/\s+/g, "") : Number(m[1]);
  return { value: v, unit: UNIT[m[2].toLowerCase()] };
}
/** Seconds of a duration whose value is a number (6 per round). */
export const secondsOf = d => (d && Number.isFinite(Number(d.value)) ? Number(d.value) * (SECONDS[d.unit] ?? 0) : null);

/** The conditions a stage's words give, with their values: "1d4 poison damage, clumsy 1, and fatigued". */
export function stageConditions(text) {
  const t = String(text ?? "").toLowerCase(),
    out = [];
  for (const slug of STAGE_CONDITIONS) {
    const m = new RegExp(`(^|[^a-z-])${slug.replace(/-/g, "[- ]")}(?:\\s+(\\d+))?($|[^a-z-])`).exec(t);
    if (m) out.push({ slug, value: m[2] ? Number(m[2]) : null });
  }
  return out;
}

/** A stage's damage: [{ formula, type, persistent }] from "1d4 poison damage", "1d6 persistent bleed damage", "2d6 fire and 1d6
    poison damage", "1d4 poison" (an @Damage written as words). Only PF2e's damage types count (review 13: "the" and "no" aren't types). */
const DAMAGE_TYPES =
  "acid|bleed|cold|electricity|fire|force|mental|poison|sonic|spirit|vitality|void|bludgeoning|piercing|slashing|untyped";
export function stageDamage(text) {
  const out = [];
  for (const m of String(text ?? "").matchAll(
    new RegExp(`(\\d+d\\d+(?:\\s*[+-]\\s*\\d+)?|\\b\\d+)\\s+(persistent\\s+)?(${DAMAGE_TYPES})\\b`, "gi")
  ))
    out.push({ formula: m[1].replace(/\s+/g, ""), type: m[3].toLowerCase(), persistent: !!m[2] });
  return out;
}

/** What a stage's words say happens to the creature itself, now: a sentence that waits for something ("If ...", "Whenever ..."), is about
    others, or a condition behind another check ("must succeed at another save or be confused") is left to the GM (0.14.3). */
const WAITS =
  /^(?:if|when|whenever|once|while|after|unless|any creature|creatures|each creature|every|at the)\b|\bcreatures? within\b|\b(?:for )?(?:every|each) (?:round|minute|hour|day)\b[^.;]*\bincreases?\b/i;
const effectsNow = text =>
  String(text ?? "")
    .split(/(?<=[.;])\s+/)
    .filter(x => !WAITS.test(x.trim()))
    .join(" ")
    .replace(/(?:every \w+ )?(?:the \w+ )?must (?:succeed at|attempt)\b[^.;]*?\bor (?:be|become|is|fall)\s+(?:[a-z-]+ (?:for \d+ \w+|\d+)|[a-z-]+)/gi, " ")
    .replace(/(?:can['\u2019]?t|cannot) recover from [a-z-]+/gi, " ")
    .replace(/\bprone to\b|\bthe [a-z-]+ condition\b(?! increases)|\b(?:become|remain) broken\b|\bbroken items\b|\b[a-z-]+ condition value (?:has|caused)\b|\bor become [^.;(]*? if\b[^.;(]*/gi, " ")
    .replace(/\b([a-z-]+) value increases to (\d+)/gi, "$1 $2");

/** "one of the following at random: clumsy 1, enfeebled 1, or stupefied 1", or a bare list with "or" (0.14.3): { n, random, of }, null when
    every condition named goes on. */
export function stageChoice(text) {
  const t = String(text ?? ""),
    word = `(?:${[...STAGE_CONDITIONS.map(s => s.replace(/-/g, "[- ]")), "blindness", "deafness"].join("|")})(?:\\s+\\d+)?`;
  const m = new RegExp(`(?:\\b(one|two|three) of the following( at random)?:?\\s*)?(${word}(?:,\\s*${word})*,?\\s+or\\s+${word})`, "i").exec(t);
  if (!m) return null;
  const of = stageConditions(m[3].replace(/blindness/gi, "blinded").replace(/deafness/gi, "deafened"));
  if (of.length < 2) return null;
  return { n: Math.min(of.length - 1, { two: 2, three: 3 }[m[1]?.toLowerCase()] ?? 1), random: !!m[2], of };
}

/** A stage's length: in brackets at its end, or (0.14.3) at its start or amid its words ("(1 round),", "(1 day; broken items remain broken)"). */
function stageLength(body) {
  const whole = /\(([^()]*)\)\s*[.,;]*\s*$/.exec(body),
    d = whole && parseDuration(whole[1]);
  if (d) return { duration: d, text: body.slice(0, whole.index) };
  const first = /^\(([^()]*)\)/.exec(body),
    d1 = first && parseDuration(first[1]);
  if (d1) return { duration: d1, text: body.slice(first[0].length) };
  for (const m of body.matchAll(/\(([^()]*)\)/g))
    for (const part of m[1].split(/[;,]/)) {
      const x = parseDuration(part);
      if (x) return { duration: x, text: body };
    }
  return { duration: null, text: body };
}

const UNLESS = /^as stage \d+,? unless\b/i;
/** One stage read from its words. */
function readStage(n, body) {
  const { duration, text: t } = stageLength(body);
  const text = t.trim().replace(/[.;,]+$/, ""),
    own = UNLESS.test(text) ? "" : effectsNow(text), /* "as stage 2 unless the target has ..., then": the GM's */
    oneOf = stageChoice(own);
  const loose = oneOf ? stageConditions(own).filter(c => !oneOf.of.some(o => o.slug === c.slug)) : stageConditions(own);
  return {
    n,
    text,
    damage: stageDamage(own),
    conditions: loose,
    ...(oneOf ? { oneOf } : {}),
    duration,
    dead: /\bdead\b|\bdies\b|\bdeath\b|\byou die\b/i.test(text),
  };
}

/** "as stage 2, except drained 3" and "increase the drained condition by 1" (0.14.3): the stage it names (or the one before) with this
    stage's own words on top: the same condition or damage type replaced, "plus" damage added, its length when this one gives none. */
function followStage(s, stages) {
  const ref = /^(?:the )?(?:same )?as (?:in |for )?stage (\d+)\b(.*)$/is.exec(s.text),
    up = [...effectsNow(s.text).matchAll(/\bincreases? (?:the |its |your )?([a-z-]+)(?: condition| value| condition value)? by (\d+)|\b([a-z-]+)(?: condition| value| condition value)? increases by (\d+)/gi)]
      .map(m => ({ slug: (m[1] ?? m[3]).toLowerCase(), by: Number(m[2] ?? m[4]) }))
      .filter(x => STAGE_CONDITIONS.includes(x.slug));
  const base = ref ? stages.find(x => x.n === Number(ref[1]) && x.n < s.n) : up.length ? stages.find(x => x.n === s.n - 1) : null;
  if (!base || UNLESS.test(s.text)) return s;
  const conditions = base.conditions.map(c => ({ ...c }));
  for (const u of up) {
    const c = conditions.find(x => x.slug === u.slug);
    if (c) c.value = (c.value ?? 1) + u.by;
    else conditions.push({ slug: u.slug, value: u.by });
  }
  for (const c of s.conditions) {
    if (up.some(u => u.slug === c.slug)) continue;
    const had = conditions.find(x => x.slug === c.slug);
    if (!had) conditions.push({ ...c });
    else if (c.value != null) had.value = c.value;
  }
  conditions.sort((a, b) => STAGE_CONDITIONS.indexOf(a.slug) - STAGE_CONDITIONS.indexOf(b.slug));
  const plus = /^\s*,?\s*(?:plus|and)\b/i.test(ref?.[2] ?? ""),
    kept = plus ? base.damage : base.damage.filter(d => !s.damage.some(x => x.type === d.type && x.persistent === d.persistent));
  const oneOf = s.oneOf ?? base.oneOf ?? null;
  return {
    ...s,
    text: ref && base.text ? `as stage ${base.n} (${base.text.length > 160 ? `${base.text.slice(0, 157)}...` : base.text})${ref[2]}` : s.text,
    damage: ref ? [...kept, ...s.damage].map(d => ({ ...d })) : s.damage,
    conditions,
    ...(oneOf ? { oneOf } : {}),
    duration: s.duration ?? (ref ? base.duration : null),
  };
}

/** Which of a stage's "one of these" go on (0.14.3): at random (rnd: a number from 0 to 1), the GM's earlier answer, or null: the GM's to say. */
export function pickOneOf(oneOf, { rnd = Math.random, choice = [] } = {}) {
  if (!oneOf) return [];
  if (!oneOf.random) {
    const said = oneOf.of.filter(c => choice.includes(c.slug));
    return said.length >= oneOf.n ? said.slice(0, oneOf.n) : null;
  }
  const left = [...oneOf.of],
    out = [];
  while (out.length < oneOf.n && left.length) out.push(...left.splice(Math.min(left.length - 1, Math.floor(rnd() * left.length)), 1));
  return out;
}
/** Conditions in words: "clumsy 1 and slowed 1". */
export const conditionWords = list => list.map(c => `${c.slug}${c.value ? ` ${c.value}` : ""}`).join(" and ");

/** An item's text as an affliction, or null: { save: { stat, dc }, onset, max, stages: [{ n, text, damage, conditions, oneOf, duration, dead }],
    virulent, noReduce: [slugs], unread: [words of an onset or a maximum duration that is no length] }. traits: the item's traits. */
export function parseAffliction(html, { traits = [] } = {}) {
  const raw = String(html ?? "");
  if (!/Stage\s*1\b/i.test(raw.replace(/<[^>]+>/g, " "))) return null;
  const lines = damageWords(raw)
    .split(/<\/p>|<br\s*\/?>|<hr\s*\/?>|\n/i)
    .map(l => plainText(l))
    .filter(Boolean);
  const out = { save: null, onset: null, max: null, stages: [], virulent: traits.includes("virulent"), noReduce: [], unread: [] };
  const length = (what, words) => {
    const d = parseDuration(words.replace(/\([^()]*\)/g, " ").replace(/[.;,]\s*$/, ""));
    if (!d) out.unread.push(`${what} "${words}"`); /* 0.14.3: said on the card, no longer dropped in silence */
    return d;
  };
  for (const l of lines) {
    let m;
    if (
      (m = /^Saving Throw\b.*?DC\s*(\d+)\s+(Fortitude|Reflex|Will)/i.exec(l)) ||
      (m = /^Saving Throw\b.*?(Fortitude|Reflex|Will)[^0-9]*DC\s*(\d+)/i.exec(l))
    )
      out.save = /^\d+$/.test(m[1]) ? { dc: Number(m[1]), stat: m[2].toLowerCase() } : { dc: Number(m[2]), stat: m[1].toLowerCase() };
    else if ((m = /^Onset\s+(.+)$/i.exec(l))) out.onset = length("onset", m[1]);
    else if ((m = /^Maximum Duration\s+(.+)$/i.exec(l))) out.max = length("maximum duration", m[1]);
    else if ((m = /^Stage\s+(\d+)\s*(.*)$/i.exec(l))) out.stages.push(readStage(Number(m[1]), m[2].trim()));
  }
  out.stages = out.stages.filter((s, i, a) => a.findIndex(x => x.n === s.n) === i).sort((a, b) => a.n - b.n);
  if (!out.stages.length || out.stages[0].n !== 1) return null;
  for (let i = 0; i < out.stages.length; i++) out.stages[i] = followStage(out.stages[i], out.stages.slice(0, i));
  /* "You can't reduce your sickened condition while affected", "The sickened and unconscious conditions ... don't improve on their own" */
  const words = lines.filter(l => !/^(Stage|Saving Throw|Onset|Maximum Duration)\b/i.test(l)).join(" ");
  for (const s of words.split(/(?<=[.!?])\s+/))
    if (/can['’]?t reduce|cannot reduce|don['’]?t improve|doesn['’]?t improve|can['’]?t be reduced/i.test(s))
      for (const c of stageConditions(s)) out.noReduce.push(c.slug);
  return out;
}

/** Is an item an affliction this module can track? Its traits (poison, disease, curse) or its text's stages. */
export const isAfflictionItem = (traits = [], parsed = null) =>
  !!parsed && (traits.some(t => ["poison", "disease", "curse"].includes(t)) || !!parsed.save);

/** The stage a failed initial save gives: failure 1, critical failure 2 (no higher than the last stage); a success none. */
export function initialStage(degree, maxStage) {
  if (degree == null || degree >= 2) return 0;
  return Math.min(maxStage, degree === 0 ? 2 : 1);
}

/** A new exposure to a poison already in its stages: failure +1, critical failure +2 (no higher than the last); diseases and
    curses don't stack, and a success changes nothing. */
export function exposeAgain(stage, degree, { maxStage, poison = true } = {}) {
  if (!poison || degree == null || degree >= 2 || !stage) return stage;
  return Math.min(maxStage, stage + (degree === 0 ? 2 : 1));
}

/** The stage after a save at a stage's end: critical success −2, success −1, failure +1, critical failure +2. Virulent: a success
    lowers it only after two in a row, a critical success by 1. Answers { stage, passes, ended, same }. */
export function stageAfterSave(stage, degree, { maxStage, virulent = false, passes = 0 } = {}) {
  let next = stage,
    p = 0;
  if (degree === 3) next = stage - (virulent ? 1 : 2);
  else if (degree === 2) {
    if (virulent && passes < 1) p = 1;
    else next = stage - 1;
  } else if (degree === 1) next = stage + 1;
  else if (degree === 0) next = stage + 2;
  next = Math.min(maxStage, next);
  return { stage: Math.max(0, next), passes: p, ended: next <= 0, same: next === stage };
}

/** A stage in words, for the cards: "stage 2 of 3: 1d4 poison damage and off-guard (1 round)". */
export function stageWords(stage, aff) {
  if (!stage) return "in its onset";
  const s = aff?.stages?.find(x => x.n === stage);
  if (!s) return `stage ${stage}`;
  const len = s.rolled ?? s.duration;
  return `stage ${stage} of ${aff.stages.length}: ${s.text || "no effect"}${s.oneOf && s.picked?.length ? ` (it is ${conditionWords(s.picked)})` : ""}${len ? ` (${durationWords(len)})` : ""}${s.dead ? " (death is the GM's call: the module doesn't kill)" : ""}`;
}
export const durationWords = d => (d ? `${d.value} ${Number(d.value) === 1 ? d.unit.replace(/s$/, "") : d.unit}` : "");

/** What the GM must time by hand (0.14.3): an onset or a maximum duration that is no length, a stage with no length of its own. */
export function byHandWords(kind, to, aff) {
  if (!aff || !["start", "onset", "again", "save"].includes(kind)) return "";
  const out = [];
  if (kind === "start" && aff.unread?.length) out.push(`the module can't time its ${aff.unread.join(" or its ")}`);
  const s = to ? aff.stages?.find(x => x.n === to) : null;
  if (s && !s.dead && !s.duration) out.push("this stage gives no time, so its next save is the GM's to ask");
  return out.length ? ` (By hand: ${out.join("; ")}.)` : "";
}

/** The words of an affliction's card, with what is left to the GM. */
export const afflictWords = r => cardWords(r) + (r.ended ? "" : byHandWords(r.kind, r.to, r.aff));
/** The words of an affliction's card. r: { name (who), source (the affliction), kind, from, to, degree, aff, dead, max } */
function cardWords(r) {
  const what = r.source,
    now = stageWords(r.to, r.aff);
  const deg = ["critically failed", "failed", "succeeded at", "critically succeeded at"][r.degree] ?? null;
  switch (r.kind) {
    case "start":
      return `${r.name} is afflicted by ${what}: ${r.to ? now : `onset ${durationWords(r.aff?.onset)}, then stage ${r.onsetStage ?? 1}`}.`;
    case "onset":
      return `${what}'s onset is over: ${r.name} is at ${now}.`;
    case "again":
      return `${r.name} is exposed to ${what} again: ${r.from === r.to ? `still at ${now}` : `up to ${now}`}.`;
    case "save":
      return `${r.name} ${deg ?? "rolled"} the save against ${what}: ${r.ended ? "it ends" : r.from === r.to ? `stays at ${now}${r.passes ? " (virulent: one more success in a row lowers it)" : ""}` : `${r.to > r.from ? "up" : "down"} to ${now}`}.`;
    case "due":
      return `${what}: ${r.name}'s save (${r.stat ?? "Fortitude"}) for the end of ${stageWords(r.from, r.aff).replace(/:.*$/, "")}.`;
    case "max":
      return `${what} ran its maximum duration (${durationWords(r.aff?.max)}): ${r.name} is no longer afflicted.`;
    case "cured":
      return `${r.name} is no longer afflicted by ${what}.`;
    case "exposed":
      return `${r.name} is hit by ${what}: a ${r.stat ?? "Fortitude"} save against it.`;
    default:
      return "";
  }
}

/** When the next thing is due on the world clock: { at } seconds, or null for none. stage 0 counts the onset. */
export function nextDue(aff, from) {
  if (!aff) return null;
  if (!aff.stage) return aff.onsetSeconds != null ? from + aff.onsetSeconds : null;
  const s = aff.stages.find(x => x.n === aff.stage),
    sec = secondsOf(s?.rolled ?? s?.duration);
  return sec != null ? from + sec : null;
}
