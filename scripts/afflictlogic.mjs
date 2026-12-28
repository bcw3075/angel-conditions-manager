/* Afflictions (0.6.0): poisons and diseases read from their text, their stages and the saves between them. The pure logic, no
   Foundry globals. PF2e 8.7.0's own affliction item can't be made in a release build (its constructor throws), so the module keeps
   an affliction on a plain effect with its stages in a flag. */
import { plainText, SAVE_CONDITIONS } from "./dclogic.mjs";
import { UNIT_SECONDS } from "./timerlogic.mjs";

/** The conditions a stage can give (the save conditions, doomed and, 0.14.4, quickened). */
export const STAGE_CONDITIONS = [...SAVE_CONDITIONS, "doomed", "quickened"];
/* 0.14.4: a stage may name a condition by its noun: "blindness", "falls asleep" */
const OTHER_WORDS = [
  [/\bblindness\b/gi, "blinded"],
  [/\bdeafness\b/gi, "deafened"],
  [/\b(?:falls? )?asleep\b/gi, "unconscious"],
  [/\bconfusion\b/gi, "confused"],
];
const conditionNames = text => OTHER_WORDS.reduce((t, [from, to]) => t.replace(from, to), String(text ?? ""));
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
  const t = conditionNames(text).toLowerCase(),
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
const damageRe = () => new RegExp(`(\\d+d\\d+(?:\\s*[+-]\\s*\\d+)?|\\b\\d+)\\s+(persistent\\s+)?(${DAMAGE_TYPES})\\b`, "gi");
const damageOf = m => ({ formula: m[1].replace(/\s+/g, ""), type: m[3].toLowerCase(), persistent: !!m[2] });
export const stageDamage = text => [...String(text ?? "").matchAll(damageRe())].map(damageOf);

/** A stage's damage (0.14.4) as { now, waits, repeats }: `now` is what the module applies; damage that waits for something the creature
    does ("for each action", "for lying", "each time you would") or is one of two ("poison or vitality damage") is `waits`, the GM's;
    `repeats` comes again by the clock ("every hour"): applied once, the rest the GM's. ref: the stage "as stage 2, but" stands on. */
const EACH = /^\s*(?:damage )?((?:for (?:each|every)|each time|every time|whenever)\b[^(;]*)/i,
  LYING = /^\s*(?:damage )?(for (?:lying|telling)\b[^(;,]*)/i,
  AGAIN = /^\s*(?:damage )?((?:every|each) (?:\d*d?\d+ )?(?:round|minute|hour|day)s?)\b/i;
const EITHER = "(one or the other, by the creature)";
function splitDamage(text, ref = null) {
  const t = String(text ?? ""),
    all = [...t.matchAll(damageRe())].map(m => ({ d: damageOf(m), at: m.index, end: m.index + m[0].length })),
    out = { now: [], waits: [], repeats: [] };
  all.forEach((x, i) => {
    const next = all[i + 1],
      rest = t.slice(x.end),
      gap = next ? t.slice(x.end, next.at) : "";
    x.each ??= EACH.exec(rest)?.[1] ?? LYING.exec(rest)?.[1] ?? null;
    if (/^\s*(?:damage\s+)?or\s+$/i.test(gap)) x.each = next.each = EITHER;
    x.again = AGAIN.exec(rest)?.[1] ?? null;
  });
  /* "1d6 poison damage and 1d6 slashing damage for each action": both wait */
  for (let i = all.length - 2; i >= 0; i--)
    if (!all[i].each && /^for each/i.test(all[i + 1].each ?? "") && /^\s*(?:damage\s+)?and\s+$/i.test(t.slice(all[i].end, all[i + 1].at)))
      all[i].each = all[i + 1].each;
  for (const x of all) {
    const same = ref?.waits?.find(w => w.type === x.d.type && w.persistent === x.d.persistent);
    if (x.each) out.waits.push({ ...x.d, when: x.each.trim().replace(/[.,]+$/, "") });
    else if (same) out.waits.push({ ...x.d, when: same.when });
    else {
      out.now.push(x.d);
      if (x.again) out.repeats.push({ ...x.d, when: x.again });
    }
  }
  return out;
}

/** A condition a stage gives for a time of its own (0.14.4: "paralyzed for 2d4 hours" in a stage of a round): it runs that time whatever
    the affliction does. Once in a while ("confused for 1 minute once every 1d4 hours") is not one. */
function timedIn(text, length) {
  const out = [],
    names = STAGE_CONDITIONS.map(s => s.replace(/-/g, "[- ]")).join("|");
  for (const m of conditionNames(text).matchAll(
    new RegExp(`\\b(${names})(?:\\s+(\\d+))? for (\\d+d\\d+|\\d+) (round|minute|hour|day|week)s?\\b(?!,? (?:once|every))`, "gi")
  )) {
    const duration = parseDuration(`${m[3]} ${m[4]}`);
    if (length && length.unit === duration.unit && String(length.value) === String(duration.value)) continue; /* the stage's own length */
    out.push({ slug: m[1].toLowerCase().replace(/ /g, "-"), value: m[2] ? Number(m[2]) : null, duration });
  }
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
  const of = stageConditions(m[3]);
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
  const timed = oneOf ? [] : timedIn(own, duration),
    loose = stageConditions(own).filter(c => !oneOf?.of.some(o => o.slug === c.slug) && !timed.some(x => x.slug === c.slug)),
    dmg = splitDamage(own),
    holds = readLocks(t, { given: [...loose, ...timed, ...(oneOf?.of ?? [])].map(c => c.slug) });
  return {
    n,
    text,
    damage: dmg.now,
    conditions: loose,
    ...(dmg.waits.length ? { waits: dmg.waits } : {}),
    ...(dmg.repeats.length ? { repeats: dmg.repeats } : {}),
    ...(timed.length ? { timed } : {}),
    ...(holds.length ? { holds } : {}),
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
    kept = plus ? base.damage : base.damage.filter(d => ![...s.damage, ...(s.waits ?? [])].some(x => x.type === d.type && x.persistent === d.persistent));
  const oneOf = s.oneOf ?? base.oneOf ?? null;
  /* 0.14.4: what waits in the stage it stands on waits here too ("as stage 2, but the spirit damage increases to 2d6") */
  const own = ref ? splitDamage(effectsNow(s.text), base) : { now: s.damage, waits: s.waits ?? [], repeats: s.repeats ?? [] },
    old = list => (ref ? (list ?? []).filter(d => plus || !own.waits.some(x => x.type === d.type)) : []),
    waits = [...old(base.waits), ...own.waits],
    repeats = [...old(base.repeats), ...own.repeats],
    timed = [...(ref ? (base.timed ?? []) : []).filter(c => !conditions.some(x => x.slug === c.slug) && !s.timed?.some(x => x.slug === c.slug)), ...(s.timed ?? [])],
    holds = [...(ref ? (base.holds ?? []) : []).filter(h => !s.holds?.some(x => x.slug === h.slug)), ...(s.holds ?? [])];
  return {
    ...s,
    text: ref && base.text ? `as stage ${base.n} (${base.text.length > 160 ? `${base.text.slice(0, 157)}...` : base.text})${ref[2]}` : s.text,
    damage: ref ? [...kept, ...own.now].map(d => ({ ...d })) : s.damage,
    conditions,
    ...(waits.length ? { waits } : {}),
    ...(repeats.length ? { repeats } : {}),
    ...(timed.length ? { timed } : {}),
    ...(holds.length ? { holds } : {}),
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

/** The locks a sentence or stage puts on its conditions (0.6.0; 0.14.4: read the same way in a stage's words, "can't end", "can't recover
    from" and "can't be removed" too): [{ slug, kind: "lock"|"floor"|"steady", min, except, while }]. "can't go below 1" is a floor, not a
    lock; "except by magic" lets magic through; "while taking persistent bleed damage" holds only then. What can't be lowered must be a
    condition: "can't remove the armor" and "damage that can't be healed" are neither. given: the conditions "the condition" can mean. */
export function readLocks(text, { given = [] } = {}) {
  const out = [],
    NOT = "(?:can't|cannot|can not|don't|doesn't)";
  for (const raw of String(text ?? "").split(/(?<=[.;!?])\s+/)) {
    const t = conditionNames(raw).toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\bdrain from\b/g, "drained condition from");
    const named = words => {
      const own = stageConditions(words).map(c => c.slug);
      return own.length ? own : /\b(?:the condition|conditions given)\b/.test(words) ? given : [];
    };
    const add = (slugs, row) => {
      for (const slug of slugs) if (!out.some(h => h.slug === slug)) out.push({ slug, ...row });
    };
    const steady = /\bfrightened\b[^.;]*\bdoesn't automatically decrease\b/.test(t);
    if (steady) add(["frightened"], { kind: "steady" });
    const active = new RegExp(`${NOT} (?:reduce or remove|remove or reduce|reduce|remove|lower|end|cure|recover from)\\b([^,.;]*)`).exec(t),
      passive = new RegExp(`(.*?)\\b${NOT} (?:be (?:reduced|removed|lowered|ended|healed|recovered from)|end\\b|improve\\b|go below)`).exec(t);
    const slugs = active && !/^ (?:the )?(?:damage|penalt)/.test(active[1]) ? named(active[1]) : [];
    if (!slugs.length && passive && /\b(?:conditions?|value)\b(?![^,;]*\bdamage\b)/.test(passive[1]))
      slugs.push(...named(passive[1].replace(/^.*\b(?:and|plus),? (?=the \w+ (?:condition|value))/, "")));
    if (!slugs.length) continue;
    const below = /\bbelow (\d+)/.exec(t),
      persistent = /\bwhile (?:it's |they're )?taking persistent (\w+) damage/.exec(t);
    add(slugs, {
      kind: below ? "floor" : "lock",
      ...(below ? { min: Number(below[1]) } : {}),
      ...(/\bexcept (?:by|with) magic/.test(t) ? { except: "magic" } : {}),
      ...(persistent ? { while: persistent[1] } : {}),
    });
  }
  return out;
}

/** The conditions that outlast the affliction (0.14.4): "The drained condition persists after the poison's duration ends", "The enfeebled
    condition from it lasts for 24 hours": [{ slug, duration (null: until something else ends it) }]. */
function readLasting(sentences) {
  const out = [];
  for (const raw of sentences) {
    const t = conditionNames(raw);
    const m = /\b(?:persists?|remains?|lasts?)\b(?=[^.;]*(?:\bafter\b[^.;]*\bends\b|\bfor (?:an additional )?\d+ \w+\b))([^.;]*)/i.exec(t);
    if (!m) continue;
    const time = /\bfor (?:an additional )?(\d+ (?:round|minute|hour|day|week)s?)\b/i.exec(m[1]);
    for (const c of stageConditions(t.slice(0, m.index))) if (!out.some(x => x.slug === c.slug)) out.push({ slug: c.slug, duration: time ? parseDuration(time[1]) : null });
  }
  return out;
}

/** A stage the affliction can't go below (0.14.4): { n (null: the stage it is at), by: "cleanse"|"hp"|"gm", until (the words) }.
    "can't be reduced below stage 1 until it's successfully treated with Cleanse Affliction", "can't recover beyond stage 1 until ...". */
function readFloor(text) {
  for (const s of String(text ?? "").replace(/\u2019/g, "'").split(/(?<=[.;!?])\s+/)) {
    const m = /\b(?:can't|cannot) (?:be reduced|reduce|recover) (?:below|beyond|from) stage (\d+)/i.exec(s),
      any = !m && /\bstage can't be reduced\b/i.test(s),
      curse = !m && !any && /\bcannot recover from the disease\b/i.test(s) && /\bas long as the curse persists\b/i.test(s);
    if (!m && !any && !curse) continue;
    const until = curse ? "the curse is removed" : (/\buntil,? ([^.;]+)/i.exec(s)?.[1].replace(/,.*$/, "").trim() ?? null),
      by = /\bcleanse affliction\b|\bremove curse\b/i.test(s) || !until ? "cleanse" : /\bfull (?:hp|hit points)\b/i.test(s) ? "hp" : "gm";
    return { n: m ? Number(m[1]) : any ? null : 1, by, until: until ?? "Cleanse Affliction or the like" };
  }
  return null;
}

/** The stage each degree of the first save starts at, when the text gives it (0.14.4: Ghoulish Cravings afflicts on a success too, and
    starts at stage 3 on a critical failure), the stage a success can't go beyond, and how soon a success is over. */
function readStart(lines) {
  const start = {};
  for (const l of lines) {
    const m = /^(Critical Success|Success|Failure|Critical Failure)\b(.*)$/i.exec(l);
    if (!m) continue;
    const degree = { "critical success": 3, success: 2, failure: 1, "critical failure": 0 }[m[1].toLowerCase()],
      at = /\bafflicted (?:with|by|at)\b[^.]*?\bstage (\d+)\b/i.exec(m[2]);
    if (!at) continue;
    const cap = /\bcan['\u2019]?t increase beyond stage (\d+)/i.exec(m[2]),
      over = /\bautomatically recovers\b[^.]*?\bafter (\d+ \w+)/i.exec(m[2]),
      stays = /\bexcept that any ([^.]*?) (?:it has )?remains?\b/i.exec(m[2]);
    start[degree] = {
      stage: Number(at[1]),
      ...(cap ? { cap: Number(cap[1]) } : {}),
      ...(over ? { max: parseDuration(over[1]) } : {}),
      ...(stays ? { lasting: stageConditions(stays[1]).map(c => ({ slug: c.slug, duration: null })) } : {}),
    };
  }
  return Object.keys(start).length ? start : null;
}

/** A small sum of a cast's rank (0.14.4, Curse of Death: "max(8,@item.rank+3)"): numbers, + - * /, brackets, max, min, floor and ceil.
    Null when it holds anything else (or the rank isn't known). */
export function rankSum(words, rank = null) {
  const t = String(words ?? "").replace(/@(?:item|spell)\.(?:rank|level)\b/g, rank > 0 ? String(rank) : "?");
  const parts = t.match(/\d+(?:\.\d+)?|max|min|floor|ceil|[-+*/(),]|\S/g) ?? [];
  let i = 0;
  const FN = { max: Math.max, min: Math.min, floor: Math.floor, ceil: Math.ceil };
  const fail = () => {
    throw new Error("not a sum");
  };
  const take = x => (parts[i] === x ? !!++i : false);
  const one = () => {
    if (take("-")) return -one();
    if (take("(")) {
      const v = sum();
      return take(")") ? v : fail();
    }
    const p = parts[i++];
    if (FN[p]) {
      if (!take("(")) fail();
      const args = [sum()];
      while (take(",")) args.push(sum());
      return take(")") ? FN[p](...args) : fail();
    }
    return /^\d/.test(p ?? "") ? Number(p) : fail();
  };
  const product = () => {
    let v = one();
    for (;;)
      if (take("*")) v *= one();
      else if (take("/")) v /= one();
      else return v;
  };
  const sum = () => {
    let v = product();
    for (;;)
      if (take("+")) v += product();
      else if (take("-")) v -= product();
      else return v;
  };
  try {
    const v = sum();
    return i === parts.length && Number.isFinite(v) ? Math.floor(v) : null;
  } catch {
    return null;
  }
}
/** A text's dice that come from the cast's rank, worked out; unknown, they are said in words and left to the GM (never the raw formula). */
const rankDice = (html, rank) => {
  let s = String(html ?? "");
  for (let at = 0; (at = s.indexOf(")d", at)) >= 0; ) {
    let open = at,
      depth = 0;
    for (; open >= 0; open--)
      if (s[open] === ")") depth++;
      else if (s[open] === "(" && --depth === 0) break;
    const words = s.slice(open + 1, at);
    if (open < 0 || !/@(?:item|spell)\.(?:rank|level)\b/.test(words)) {
      at += 2;
      continue;
    }
    const n = rankSum(words, rank),
      dice = n == null ? "rank-based " : String(n);
    s = s.slice(0, open) + dice + s.slice(at + 1);
    at = open + dice.length;
  }
  return s;
};

/** The save an affliction names. 0.14.4: also a DC with no save named ("Saving Throw DC 36": Fortitude for a poison or a disease), and with no
    "Saving Throw" line at all the one save its text asks for before stage 1 ("must succeed at a DC 14 Fortitude save or contract ..."). */
function readSave(lines, traits) {
  const both = l => {
    const m = /DC\s*(\d+)\s+(Fortitude|Reflex|Will)/i.exec(l) ?? /(Fortitude|Reflex|Will)[^0-9]*DC\s*(\d+)/i.exec(l);
    return m ? (/^\d+$/.test(m[1]) ? { dc: Number(m[1]), stat: m[2].toLowerCase() } : { dc: Number(m[2]), stat: m[1].toLowerCase() }) : null;
  };
  const guess = l => {
    const m = /^(?:Saving Throw\s*:?\s*)?DC\s*(\d+)\s*[.;]?$/i.exec(l);
    return m && traits.some(t => t === "poison" || t === "disease") ? { dc: Number(m[1]), stat: "fortitude", guessed: true } : null;
  };
  const line = lines.find(l => /^Saving Throw\b/i.test(l) && (both(l) || guess(l)));
  if (line) return both(line) ?? guess(line);
  if (lines.some(l => /^Saving Throw\b/i.test(l))) return null;
  const first = lines.findIndex(l => /^Stage\s*1\b/i.test(l)),
    before = lines.slice(0, first),
    seen = new Map();
  for (const l of before)
    for (const m of l.matchAll(/DC\s*(\d+)\s+(Fortitude|Reflex|Will)/gi)) seen.set(`${m[1]} ${m[2].toLowerCase()}`, { dc: Number(m[1]), stat: m[2].toLowerCase() });
  if (seen.size === 1) return [...seen.values()][0];
  return seen.size ? null : (before.map(guess).find(Boolean) ?? null);
}

/** An item's text as an affliction, or null: { save: { stat, dc }, onset, max, stages: [{ n, text, damage, conditions, oneOf, duration, dead }],
    virulent, noReduce: [slugs], unread: [words of an onset or a maximum duration that is no length] }. 0.14.4: holds (floors, and locks
    magic opens), lasting, floor, start, onceOnly, and on a stage waits, repeats, timed and holds: see their readers. traits: the item's
    traits; rank: the rank it was cast at. */
export function parseAffliction(html, { traits = [], rank = null } = {}) {
  const raw = rankDice(html, rank);
  if (!/Stage\s*1\b/i.test(raw.replace(/<[^>]+>/g, " "))) return null;
  const lines = damageWords(raw)
    .split(/<\/p>|<br\s*\/?>|<hr\s*\/?>|\n/i)
    .map(l => plainText(l))
    .filter(Boolean);
  const out = { save: readSave(lines, traits), onset: null, max: null, stages: [], virulent: traits.includes("virulent"), noReduce: [], unread: [] };
  const length = (what, words) => {
    const d = parseDuration(words.replace(/\([^()]*\)/g, " ").replace(/[.;,]\s*$/, ""));
    if (!d) out.unread.push(`${what} "${words}"`); /* 0.14.3: said on the card, no longer dropped in silence */
    return d;
  };
  for (const l of lines) {
    let m;
    if ((m = /^Onset\s+(.+)$/i.exec(l))) out.onset = length("onset", m[1]);
    else if ((m = /^Maximum Duration\s+(.+)$/i.exec(l))) out.max = length("maximum duration", m[1]);
    else if ((m = /^Stage\s*(\d+)\s*(.*)$/i.exec(l))) out.stages.push(readStage(Number(m[1]), m[2].trim()));
  }
  out.stages = out.stages.filter((s, i, a) => a.findIndex(x => x.n === s.n) === i).sort((a, b) => a.n - b.n);
  if (!out.stages.length || out.stages[0].n !== 1) return null;
  for (let i = 0; i < out.stages.length; i++) out.stages[i] = followStage(out.stages[i], out.stages.slice(0, i));
  /* "You can't reduce your sickened condition while affected", "The sickened and unconscious conditions ... don't improve on their own" */
  const words = lines.filter(l => !/^(Stage|Saving Throw|Onset|Maximum Duration)\b/i.test(l)).join(" "),
    given = [...new Set(out.stages.flatMap(s => s.conditions.map(c => c.slug)))],
    holds = readLocks(words, { given });
  out.noReduce = holds.filter(h => h.kind === "lock" && !h.except && !h.while).map(h => h.slug);
  const other = holds.filter(h => !out.noReduce.includes(h.slug)),
    lasting = readLasting(lines.filter(l => !/^Stage\b/i.test(l)).flatMap(l => l.split(/(?<=[.;!?])\s+/))),
    floor = readFloor(lines.join(" ")),
    start = readStart(lines);
  if (other.length) out.holds = other;
  if (lasting.length) out.lasting = lasting;
  if (floor) out.floor = floor;
  /* 0.14.11: "An infected creature can't heal damage it takes from zombie rot until it has been cured": the GM's to keep */
  const unhealed = words.split(/(?<=[.;!?])\s+/).find(s => UNHEALED.test(s));
  if (unhealed) out.unhealed = unhealed.trim();
  if (start) out.start = start;
  /* 0.14.4: "Further exposure to lethargy poison doesn't require the target to attempt additional saving throws" */
  if (/\bfurther exposure to [^.;]* (?:doesn['\u2019]?t|does not) require\b|\balready affected by [^.;]* is immune to additional exposure\b/i.test(words)) out.onceOnly = true;
  return out;
}

const UNHEALED =
  /\bcan(?:'|\u2019)?t (?:heal|regain|recover)\b[^.]*\b(?:damage|Hit Points)\b|\bdamage\b[^.]*\b(?:can(?:'|\u2019)?t|cannot)? ?be healed\b|\bdamage from it healed\b/i;

/** Is a save on an item another save than its affliction's (0.14.4: a Horn of Rust, a Serpent Dagger, a drug's save against addiction)?
    "other": the save the text gives for something else; "unsure": the same save and DC as one the text gives for something else;
    null: the affliction's own. Only for an item that names both. */
export function otherSave(html, { stat = null, dc = null } = {}, parsed = null) {
  if (!parsed?.save?.dc || parsed.save.guessed || !stat || !(Number(dc) > 0)) return null;
  const lines = damageWords(html)
    .split(/<\/p>|<br\s*\/?>|<hr\s*\/?>|\n/i)
    .map(l => plainText(l))
    .filter(Boolean);
  if (!lines.some(l => /^Saving Throw\b/i.test(l))) return null;
  if (stat !== parsed.save.stat) return "other";
  const checks = [],
    own = [];
  for (const l of lines) {
    if (/^Stage\s*\d/i.test(l)) continue;
    for (const s of l.split(/(?<=[.;!?])\s+/))
      for (const m of s.matchAll(/DC\s*(\d+)\s+(Fortitude|Reflex|Will)/gi)) {
        /* "a DC 25 Fortitude save or become infected with demon fever" is the affliction's own */
        if (m[2].toLowerCase() !== stat || /\bor (?:become infected|contract|be (?:afflicted|exposed|infected))\b/i.test(s)) continue;
        (/^Saving Throw\b/i.test(l) ? own : checks).push({ dc: Number(m[1]), addiction: /\baddiction\b/i.test(s) });
      }
  }
  if (own.some(c => c.dc === Number(dc))) return checks.some(c => c.addiction && c.dc === Number(dc)) ? "unsure" : null;
  return checks.some(c => c.dc === Number(dc)) ? "other" : null;
}

/** Which of an affliction's kinds (poison, disease, curse) a creature is immune to (0.14.4), or null. immunities: [{ type, exceptions }];
    one with exceptions is the GM's to judge. */
export const immuneTo = (traits = [], immunities = []) =>
  ["poison", "disease", "curse"].find(t => traits.includes(t) && immunities.some(i => i?.type === t && !i.exceptions?.length)) ?? null;

/** Is an item an affliction this module can track? Its traits (poison, disease, curse) or its text's stages. */
export const isAfflictionItem = (traits = [], parsed = null) =>
  !!parsed && (traits.some(t => ["poison", "disease", "curse"].includes(t)) || !!parsed.save);

/** The stage a failed initial save gives: failure 1, critical failure 2 (no higher than the last stage); a success none. start: the
    affliction's own stages by degree (readStart). */
export function initialStage(degree, maxStage, start = null) {
  if (degree != null && start?.[degree]) return Math.min(maxStage, start[degree].stage); /* 0.14.4: the stage its own text gives */
  if (degree == null || degree >= 2) return 0;
  return Math.min(maxStage, degree === 0 ? 2 : 1);
}

/** A new exposure to a poison already in its stages: failure +1, critical failure +2 (no higher than the last); diseases and
    curses don't stack, and a success changes nothing. onceOnly: its text says a further exposure does nothing (0.14.4). */
export function exposeAgain(stage, degree, { maxStage, poison = true, onceOnly = false } = {}) {
  if (!poison || onceOnly || degree == null || degree >= 2 || !stage) return stage;
  return Math.min(maxStage, stage + (degree === 0 ? 2 : 1));
}

/** The stage after a save at a stage's end: critical success −2, success −1, failure +1, critical failure +2. Virulent: a success
    lowers it only after two in a row, a critical success by 1. floor: the stage it can't go below for now (0.14.4). Answers { stage, passes, ended, same, held (the floor stopped it) }. */
export function stageAfterSave(stage, degree, { maxStage, virulent = false, passes = 0, floor = 0 } = {}) {
  let next = stage,
    p = 0;
  if (degree === 3) next = stage - (virulent ? 1 : 2);
  else if (degree === 2) {
    if (virulent && passes < 1) p = 1;
    else next = stage - 1;
  } else if (degree === 1) next = stage + 1;
  else if (degree === 0) next = stage + 2;
  next = Math.min(maxStage, next);
  const held = next < floor && stage >= floor;
  if (held) next = floor;
  return { stage: Math.max(0, next), passes: p, ended: next <= 0, same: next === stage, ...(held ? { held } : {}) };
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

/** The lines of an affliction's card that only the GM sees (0.14.4): the parts of the stage it reached that the module leaves alone. */
export function gmWords(r) {
  const out = [];
  if (r.kind === "exposed" && r.guessed) out.push(`Its text gives a DC but not which save: the module uses ${r.stat}.`);
  if (r.ended || !["start", "onset", "again", "save"].includes(r.kind)) return out;
  if (r.kind === "start" && r.aff?.unhealed) out.push(`By hand: ${r.aff.unhealed.replace(/[.;]*$/, ".")}`);
  const s = r.to ? r.aff?.stages?.find(x => x.n === r.to) : null,
    dice = d => `${d.formula} ${d.persistent ? "persistent " : ""}${d.type} damage ${d.when}`;
  if (s?.waits?.length) out.push(`By hand: ${s.waits.map(dice).join(" and ")}.`);
  if (s?.repeats?.length) out.push(`Applied once; the rest by hand: ${s.repeats.map(dice).join(" and ")}.`);
  if (/\brank-based d\d/.test(s?.text ?? "")) out.push("By hand: this stage's damage goes by the rank it was cast at, which the module couldn't find.");
  if (r.kind === "start" && r.aff?.guessed) out.push(`Its text gives a DC but not which save: the module uses ${r.aff.stat}.`);
  if (r.held) out.push(`Its text: not below stage ${r.to} until ${r.aff.floor?.until}.`);
  return out;
}

/** The words of an affliction's card, with what is left to the GM. */
export const afflictWords = r =>
  cardWords(r) +
  (r.timed?.length ? ` It is ${r.timed.join(" and ")}, whatever the affliction does.` : "") +
  (r.left?.length ? ` Its ${r.left.join(" and ")}.` : "") +
  (r.ended ? "" : byHandWords(r.kind, r.to, r.aff));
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
      return `${r.name} ${deg ?? "rolled"} the save against ${what}: ${r.ended ? "it ends" : r.from === r.to ? `stays at ${now}${r.passes ? " (virulent: one more success in a row lowers it)" : r.held ? " (it can't go lower yet)" : ""}` : `${r.to > r.from ? "up" : "down"} to ${now}`}.`;
    case "due":
      return `${what}: ${r.name}'s save (${r.stat ?? "Fortitude"}) for the end of ${stageWords(r.from, r.aff).replace(/:.*$/, "")}.`;
    case "max":
      return `${what} ran its maximum duration (${durationWords(r.aff?.max)}): ${r.name} is no longer afflicted.`;
    case "cured":
      return `${r.name} is no longer afflicted by ${what}.`;
    case "exposed":
      return `${r.name} is hit by ${what}: a ${r.stat ?? "Fortitude"} save against it.`;
    /* 0.14.4: to the GM alone */
    case "immune":
      return `${r.name} is immune to ${r.immune}: ${what} does nothing to it.`;
    case "other":
      return `${r.name} failed a save on ${what} (${saveWords(r.rolled)}) that isn't the one against its affliction (${saveWords(r.save)}): no affliction put on.`;
    case "unsure":
      return `${r.name} failed a ${saveWords(r.rolled)} save on ${what}: its affliction and its addiction have the same save, so nothing was put on. If it was the affliction's, drop the item on the creature in the Timers list.`;
    case "unread":
      return `${r.name} is hit by ${what}, but the module can't read its save from its text: the save is the GM's to ask.`;
    default:
      return "";
  }
}
const saveWords = s => `DC ${s?.dc} ${String(s?.stat ?? "").replace(/^./, c => c.toUpperCase())}`;

/** When the next thing is due on the world clock: { at } seconds, or null for none. stage 0 counts the onset. */
export function nextDue(aff, from) {
  if (!aff) return null;
  if (!aff.stage) return aff.onsetSeconds != null ? from + aff.onsetSeconds : null;
  const s = aff.stages.find(x => x.n === aff.stage),
    sec = secondsOf(s?.rolled ?? s?.duration);
  return sec != null ? from + sec : null;
}
