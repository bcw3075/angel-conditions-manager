/* Conditions from a creature's ability with no save, that add up and fade by themselves (0.14.2, part 4: Steal Shadow and its kind),
   pure logic: no Foundry globals, so the unit tests run it in plain Node. Also the fade record a save's result keeps ("This condition
   value decreases by 1 every 24 hours"), read by spellsavelogic.mjs and run by abilityconds.mjs. */
import { plainText } from "./dclogic.mjs";
import { RESULT_CONDITIONS, fadeOf, cumulativeOf } from "./spellsavelogic.mjs";
import { VALUED, num } from "./commonlogic.mjs";

const COND = () => RESULT_CONDITIONS.map(s => s.replace(/-/g, "[- ]")).join("|");
const sentencesOf = t =>
  String(t ?? "")
    .split(/(?<=[.!])\s+/)
    .map(x => x.trim())
    .filter(Boolean);

/** What an ability's text gives with no save or check: { slug, value, crit (the value on a critical hit, or null), cum ({ max, kin, by })
    or null, fade ({ every, once }) or null, needsHit, rest: [sentences left to the GM] }. null when the text has a check or save (the
    save features read those), gives no valued condition, or has nothing that adds up or fades (that is all this reads). */
export function readAbilityCond(html) {
  const raw = String(html ?? "");
  if (/@Check\[/i.test(raw)) return null;
  const text = plainText(raw).replace(/&#39;|&rsquo;|’/g, "'");
  let req = "",
    body = text;
  /* review 11: the Requirements or Trigger may come after a Frequency line */
  const em = /\bEffect\b\s+/.exec(text);
  if (em && /\b(?:Requirements?|Trigger)\b/i.test(text.slice(0, em.index))) {
    req = text.slice(0, em.index);
    body = text.slice(em.index + em[0].length);
  }
  const condRe = new RegExp(`\\b(${COND()}) (\\d+)\\b`, "i");
  let cum = null,
    fade = null,
    needsHit = /\bhits?\b[^.]*\bStrike\b|\bStrike on its previous action\b/i.test(req);
  const rest = [],
    found = []; /* review 10: every sentence that gives a valued condition; the one the add-up or fade names wins */
  for (const x of sentencesOf(body)) {
    let used = false;
    const tail = /[,;]\s*(?:which|this)\s+(.*)$/i.exec(x); /* "is Drained 1, which decreases by 1 every hour" */
    const f = fadeOf(x) ?? (tail ? fadeOf(`This ${tail[1]}`) : null);
    if (f && !fade) {
      fade = { every: f.every, once: f.once, slug: f.slug };
      used = true;
    }
    const c = cumulativeOf(x);
    if (c && !cum) {
      cum = { max: c.max, kin: c.kin, by: null, slug: c.slug };
      used = true;
    }
    /* "... a creature that's already drained, but the creature's drained value increases by 1, killing them when they reach Drained 5."
       (a strangleroot): it adds up with any drained; the rest of the sentence is the GM's */
    const al = /\balready ([a-z-]+)\b[^.]*\b(?:value|condition) increases by (\d+|one)\b/i.exec(x);
    if (al && !cum && RESULT_CONDITIONS.includes(al[1].toLowerCase())) {
      cum = { max: null, kin: "any", by: num(al[2].toLowerCase()), slug: al[1].toLowerCase() };
      if (/\b(?:kill|dies|die|death)\w*\b/i.test(x)) rest.push(x);
      continue;
    }
    /* the condition itself, also in the sentence that says it adds up or fades ("is Drained 1, which decreases by 1 every hour") */
    const m = condRe.exec(x);
    const slug = m?.[1].toLowerCase().replace(/ /g, "-");
    if (m && VALUED.has(slug) && /\b(?:creature|target|victim)\b/i.test(x) && !/\bor more\b/i.test(x)) {
      const cr = new RegExp(`\\(\\s*(?:or )?${m[1]} (\\d+) on a critical hit\\s*\\)`, "i").exec(x);
      found.push({ cond: { slug, value: Number(m[2]), crit: cr ? Number(cr[1]) : null }, x, hit: /\bhits?\b[^.]*\bStrike\b[^.]*\bprevious action\b/i.test(x) });
      continue;
    }
    if (!used) rest.push(x);
  }
  const want = cum?.slug ?? fade?.slug ?? null;
  const pick = (want && found.find(f => f.cond.slug === want)) || found[0];
  for (const f of found) if (f !== pick) rest.push(f.x);
  const cond = pick?.cond ?? null;
  if (pick?.hit) needsHit = true;
  /* review 10: damage in the condition's sentence is the GM's */
  if (pick && /\bdamage\b/i.test(pick.x)) rest.push(pick.x);
  if (!cond || !(cum || fade)) return null;
  if (cum?.slug && cum.slug !== cond.slug) return null;
  if (fade?.slug && fade.slug !== cond.slug) return null;
  return {
    ...cond,
    cum: cum ? { max: cum.max, kin: cum.kin, by: cum.by } : null,
    fade: fade ? { every: fade.every, once: fade.once } : null,
    needsHit,
    rest,
  };
}

/** A condition's fade record: { source, S (the value this kind of source gave), O (the value it had from elsewhere), every, once, next
    (world time of the next drop) }. */
export function fadeRecord({ source = "", value = 1, other = 0, every = null, once = false, now = 0, next = null } = {}) {
  return {
    source,
    S: Math.max(0, Number(value) || 0),
    O: Math.max(0, Number(other) || 0),
    every: Number(every) || null,
    once: !!once,
    next: every ? (next ?? Number(now) + Number(every)) : null,
  };
}

/** The value a new use gives (part 4): had (the value it has now), rec (its fade record), value (what the ability gives), cum (how it
    adds up: kin "any" adds to whatever it has, "same" and "self" to what this kind of source gave), source (the ability's name).
    Answers { S, O, to }. With no cum, the higher value counts (the rules' "same condition, higher value"). */
export function cumulate({ had = 0, rec = null, value = 1, cum = null, source = "" } = {}) {
  let S, O;
  if (cum?.kin === "any") {
    S = had;
    O = 0;
  } else if (rec && rec.source === source) {
    S = rec.S ?? 0;
    O = rec.O ?? 0;
  } else {
    S = 0;
    O = had;
  }
  S = cum ? Math.min(S + (cum.by ?? value), cum.max ?? Infinity) : Math.max(S, value);
  return { S, O, to: Math.max(S, O) };
}

/** One fade at world time `now`: null when it isn't due, else { periods, S, to, done, next }: the source's value drops by 1 a period
    passed (once for an "after"), never below what it had from elsewhere; done: the record is used up. */
export function fadeStep(rec, now) {
  if (!rec?.every || !(Number(now) >= Number(rec.next))) return null;
  const k = rec.once ? 1 : Math.floor((Number(now) - Number(rec.next)) / rec.every) + 1;
  const S = Math.max(0, (rec.S ?? 0) - k);
  const O = rec.O ?? 0;
  return { periods: k, S, to: Math.max(S, O), done: !!rec.once || S <= O, next: Number(rec.next) + k * rec.every };
}

const UNIT = [
  [604800, "week"],
  [86400, "day"],
  [3600, "hour"],
  [60, "minute"],
  [6, "round"],
];
/** "every hour", "every 24 hours", "after 10 minutes" */
export function everyWords(every, once = false) {
  const [n, u] = UNIT.find(([s]) => every % s === 0 && every >= s) ?? [1, "second"];
  const k = every / n;
  return `${once ? "after" : "every"} ${k === 1 ? (once ? `1 ${u}` : u) : `${k} ${u}s`}`;
}

const cap = s => `${s.charAt(0).toUpperCase()}${s.slice(1).replace(/-/g, " ")}`;
/** The card's words for a use. rec: { name, source, slug, to, from, cum, fade, crit, missed, none, immune, gm, rest, undone }. */
export function abilityWords(rec, { gm = true } = {}) {
  const out = [];
  if (rec.missed) out.push(`${rec.source}: the Strike before it missed, so nothing goes on.`);
  else if (rec.none) {
    if (gm) out.push(`${rec.source}: ${rec.none}: left to you.`);
  } else if (rec.immune) out.push(`${rec.name} is immune to ${rec.slug.replace(/-/g, " ")}.`);
  else if (rec.to != null) {
    const how = [
      rec.crit ? "critical hit" : null,
      rec.cum ? `adds up${rec.cum.max ? ` to ${rec.cum.max}` : ""}` : null,
      rec.fade ? `drops by 1 ${everyWords(rec.fade.every, rec.fade.once)}` : null,
    ].filter(Boolean);
    out.push(
      rec.to <= rec.from
        ? `${rec.name}: already ${rec.slug.replace(/-/g, " ")} ${rec.from} (${rec.source}).`
        : `${rec.name}: ${cap(rec.slug)} ${rec.to}${rec.from ? ` (was ${rec.from})` : ""}, from ${rec.source}${how.length ? `; ${how.join(", ")}` : ""}.`
    );
  }
  if (gm) for (const g of rec.gm ?? []) out.push(`Left to you: ${g}.`);
  if (gm && (rec.rest ?? []).length && !rec.missed) out.push(`The rest is yours: ${rec.rest.join(" ")}`);
  if (out.length && rec.undone) out.push("(Undone by the GM.)");
  return out;
}

/** "1 hour", "2 hours", "10 minutes", "1 day" */
export function spanWords(sec) {
  const [n, u] = UNIT.find(([s]) => sec % s === 0 && sec >= s) ?? [1, "second"];
  const k = sec / n;
  return `${k} ${u}${k === 1 ? "" : "s"}`;
}

/** The fade card's words. */
export function fadeWords({ name, slug, source, from, to, periods = 1, every, undone = false }) {
  const when = spanWords(periods * every),
    s = slug.replace(/-/g, " ");
  return [
    to <= 0
      ? `${name}: ${s} from ${source} is gone (${when} passed).`
      : `${name}: ${s} from ${source} drops to ${to} (was ${from}; ${when} passed).`,
    ...(undone ? ["(Undone by the GM.)"] : []),
  ];
}
