/* Afflictions (0.6.0): poisons and diseases read from their text, their stages and the saves between them. The pure logic, no
   Foundry globals. PF2e 8.7.0's own affliction item can't be made in a release build (its constructor throws), so the module keeps
   an affliction on a plain effect with its stages in a flag. */
import { plainText, SAVE_CONDITIONS } from "./dclogic.mjs";
import { UNIT_SECONDS } from "./timerlogic.mjs";

/** The conditions a stage can give (the save conditions and doomed). */
export const STAGE_CONDITIONS = [...SAVE_CONDITIONS, "doomed"];
const UNIT = { round: "rounds", minute: "minutes", hour: "hours", day: "days", week: "weeks" };
const SECONDS = { ...UNIT_SECONDS, weeks: 604800 };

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
  const m = /^\s*(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s+(round|minute|hour|day|week)s?\s*$/i.exec(String(words ?? ""));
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

/** An item's text as an affliction, or null: { save: { stat, dc }, onset, max, stages: [{ n, text, damage, conditions, duration, dead }],
    virulent, noReduce: [slugs] }. traits: the item's traits. */
export function parseAffliction(html, { traits = [] } = {}) {
  const raw = String(html ?? "");
  if (!/Stage\s*1\b/i.test(raw.replace(/<[^>]+>/g, " "))) return null;
  const lines = damageWords(raw)
    .split(/<\/p>|<br\s*\/?>|<hr\s*\/?>|\n/i)
    .map(l => plainText(l))
    .filter(Boolean);
  const out = { save: null, onset: null, max: null, stages: [], virulent: traits.includes("virulent"), noReduce: [] };
  for (const l of lines) {
    let m;
    if (
      (m = /^Saving Throw\b.*?DC\s*(\d+)\s+(Fortitude|Reflex|Will)/i.exec(l)) ||
      (m = /^Saving Throw\b.*?(Fortitude|Reflex|Will)[^0-9]*DC\s*(\d+)/i.exec(l))
    )
      out.save = /^\d+$/.test(m[1]) ? { dc: Number(m[1]), stat: m[2].toLowerCase() } : { dc: Number(m[2]), stat: m[1].toLowerCase() };
    else if ((m = /^Onset\s+(.+)$/i.exec(l))) out.onset = parseDuration(m[1].replace(/[.;]$/, ""));
    else if ((m = /^Maximum Duration\s+(.+)$/i.exec(l))) out.max = parseDuration(m[1].replace(/[.;]$/, ""));
    else if ((m = /^Stage\s+(\d+)\s*(.*)$/i.exec(l))) {
      const body = m[2].trim(),
        d = /\(([^()]*)\)\s*\.?\s*$/.exec(body);
      const duration = d ? parseDuration(d[1]) : null,
        text = (duration ? body.slice(0, d.index) : body).trim().replace(/[.;]$/, "");
      out.stages.push({
        n: Number(m[1]),
        text,
        damage: stageDamage(text),
        conditions: stageConditions(text),
        duration,
        dead: /\bdead\b|\bdies\b|\bdeath\b/i.test(text),
      });
    }
  }
  out.stages = out.stages.filter((s, i, a) => a.findIndex(x => x.n === s.n) === i).sort((a, b) => a.n - b.n);
  if (!out.stages.length || out.stages[0].n !== 1) return null;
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
  return `stage ${stage} of ${aff.stages.length}: ${s.text || "no effect"}${len ? ` (${durationWords(len)})` : ""}${s.dead ? " (death is the GM's call: the module doesn't kill)" : ""}`;
}
export const durationWords = d => (d ? `${d.value} ${Number(d.value) === 1 ? d.unit.replace(/s$/, "") : d.unit}` : "");

/** The words of an affliction's card. r: { name (who), source (the affliction), kind, from, to, degree, aff, dead, max } */
export function afflictWords(r) {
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
