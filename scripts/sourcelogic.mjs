/* The source record (0.13.0, cm-9), pure logic: no Foundry globals, so the unit tests run it in plain Node. What holds a condition
   (a floor it can't go below, a lock that stops it being lowered or removed, a hold that stops its own decline), read from a source's
   text; whether each hold still stands; and how a lowering or an ending falls on every copy of a condition. */
import { plainText } from "./dclogic.mjs";
import { VALUED, capSlug, num } from "./commonlogic.mjs";

/** The conditions a hold can name (PF2e's, by slug). */
export const HOLD_CONDITIONS = [
  "blinded",
  "clumsy",
  "confused",
  "controlled",
  "dazzled",
  "deafened",
  "doomed",
  "drained",
  "encumbered",
  "enfeebled",
  "fascinated",
  "fatigued",
  "fleeing",
  "frightened",
  "grabbed",
  "immobilized",
  "off-guard",
  "paralyzed",
  "prone",
  "restrained",
  "sickened",
  "slowed",
  "stunned",
  "stupefied",
  "wounded",
];
export const isValued = slug => VALUED.has(slug);

const SECONDS = { round: 6, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2592000 };
const condAlt = HOLD_CONDITIONS.map(s => s.replace(/-/g, "[- ]")).join("|");
const slugOf = w =>
  String(w ?? "")
    .toLowerCase()
    .replace(/\s+/g, "-");

/** Sentences of a text, as plain words with straight quotes. */
export function sentences(text) {
  const t = plainText(text).replace(/[’‘]/g, "'");
  return t
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .map(s => s.trim())
    .filter(Boolean);
}

/** What ends a hold, from the words after it: [{ k, ... }], every one of which must still stand for the hold to stand.
    k: "time" { seconds }, "turn" { edge: "start"|"end", whose: "source"|"self" }, "running" (the source's own spell or effect while
    it lasts), "area" { feet: null|n } (inside the source's area, aura or a distance of the source), "persistent" { type },
    "affliction" (while the source's poison or disease lasts), "item" (while the bearer keeps the source item worn or invested),
    "condition" { slug } (while the bearer has that condition), "gm" (nothing the module can tell: until the condition goes). */
export function tiesOf(words) {
  const t = String(words ?? "").toLowerCase(),
    out = [];
  const time =
    /\bfor (\d+|one|two|three|four|five|six|ten|twelve|a|an|the next) ?(round|minute|hour|day|week|month)s?\b/.exec(t) ??
    /\buntil the (week|month|day) has passed\b/.exec(t);
  if (time) {
    const n = time.length === 3 ? (time[1] === "the next" ? 1 : num(time[1])) : 1,
      unit = time.length === 3 ? time[2] : time[1];
    if (n) out.push({ k: "time", seconds: n * SECONDS[unit] });
  }
  const turn = /\b(?:until|at) the (start|end|beginning) of (your|its|their|the creature's|the target's) next turn\b/.exec(t);
  if (turn) out.push({ k: "turn", edge: turn[1] === "end" ? "end" : "start", whose: turn[2] === "your" ? "source" : "self" });
  if (
    /\bfor the (?:spell's|effect's|impulse's) duration\b|\bfor the duration of the (?:spell|effect|penalty)\b|\bwhile the (?:spell|effect|curse|impulse) (?:is active|remains|lasts)\b|\bas long as the spell (?:is sustained|lasts)\b|\buntil the (?:spell|effect) ends\b|\bas long as you continue\b|\bwhile the \w+ is ringing\b|\bas long as your \w+(?: \w+){0,3} remains\b|\bwhile you're tracking\b|\buntil you stop tracking\b/.test(
      t
    )
  )
    out.push({ k: "running" });
  const area =
    /\b(?:while|as long as) (?:it|they|you|the creature|the target)(?: (?:remains?|stays?|are|is|'re|'s))? (?:with)?in (?:the|your|its) (?:area|aura|emanation|light|bright light|smoke cloud|cloud|nimbus|zone)\b|\bwhile (?:it's|they're) in your aura\b|\bwhile (?:with)?in the (?:area|aura|emanation)\b|\bin the area of the smoke cloud\b/.exec(
      t
    );
  const near = /\bwithin (\d+) feet of you\b|\b(adjacent) to you\b/.exec(t);
  if (area) out.push({ k: "area", feet: null });
  else if (near && /\b(?:while|as long as|if)\b/.test(t)) out.push({ k: "area", feet: near[2] ? 5 : Number(near[1]) });
  const pers =
    /\b(?:while (?:it's |they're |the target is )?taking persistent (\w+)? ?damage|until (?:the|its) persistent (\w+)? ?damage ends|while the persistent (\w+)? ?damage lasts|until (?:it|they) stops? bleeding|as long as the target is taking persistent (\w+) damage)\b/.exec(
      t
    );
  if (pers) out.push({ k: "persistent", type: pers[1] ?? pers[2] ?? pers[3] ?? pers[4] ?? (/bleeding/.test(pers[0]) ? "bleed" : null) });
  if (
    /\bwhile (?:affected|afflicted)\b|\bwhile the (?:poison|disease|drug|curse) lasts\b|\buntil the (?:disease|poison|curse) is cured\b|\bwhile (?:afflicted|affected) by\b/.test(
      t
    )
  )
    out.push({ k: "affliction" });
  if (/\b(?:while|as long as) you (?:have|are wearing|wear|wield|are wielding|hold)\b|\bwhile wielding\b|\binvested\b/.test(t))
    out.push({ k: "item" });
  const cond = new RegExp(`\\b(?:while|as long as) (?:it|they|you|the target)(?:'re|'s| are| is| remains?)? (${condAlt})\\b`).exec(t);
  if (cond) out.push({ k: "condition", slug: slugOf(cond[1]) });
  return out.length ? out : [{ k: "gm" }];
}

/** The holds a text puts on its target's conditions: [{ slug, kind: "floor"|"lock"|"steady", min, except, ties, words }].
    floor: can't go below min ("can't reduce its frightened value below 1"); lock: can't be lowered or removed at all ("can't
    reduce the condition", "can't recover from the sickened condition", "can't be removed or reduced by any means"); except "magic"
    when only magic may ("except by magic"); steady: its own decline at the end of each turn stops ("doesn't decrease automatically").
    given: the conditions the same text gives, for "the condition", "this condition" and "these conditions". */
export function readHolds(text, { given = [] } = {}) {
  const out = [];
  for (const s of sentences(text)) {
    const t = s.toLowerCase();
    const named = [...t.matchAll(new RegExp(`\\b(${condAlt})\\b`, "g"))].map(m => slugOf(m[1]));
    const pick = list => [...new Set(list.length ? list : given)].filter(x => HOLD_CONDITIONS.includes(x));
    let m;
    /* a floor: can't reduce/lower/decrease ... below (frightened) N */
    if (
      (m = new RegExp(
        `can(?:'t|not| ?not) (?:reduce|lower|decrease)(?: the value of)?(?: (?:its|their|your|the|this|that)(?: value of)?)?(?: (${condAlt}))?(?: condition| value)*(?: from [^,.]{1,40}?)? (?:below|lower than|to less than|less than) (?:(?:${condAlt}) )?(\\d+)`
      ).exec(t)) ||
      (m = new RegExp(
        `(?:the )?(${condAlt})(?: value| condition)? can(?:'t|not) (?:be reduced|decrease) below (?:(?:${condAlt}) )?(\\d+)`
      ).exec(t))
    ) {
      const slugs = pick(m[1] ? [slugOf(m[1])] : named);
      for (const slug of slugs) out.push({ slug, kind: "floor", min: Number(m[2]), except: null, ties: tiesOf(t), words: s });
      continue;
    }
    /* a lock: can't be removed or reduced (by any means), can't reduce the condition, can't recover from it */
    if (
      /can(?:'t|not) (?:be )?(?:removed|remove)(?: or (?:be )?reduced)?|can(?:'t|not) (?:be )?reduced?(?: or remov(?:e|ed))?|can(?:'t|not) recover from|can(?:'t|not) reduce or remove|can(?:'t|not) decrease (?:its|their|your)|which can(?:'t|not) be reduced|can(?:'t|not) reduce the value of (?:this|that|the|its|their|your)/.test(
        t
      ) &&
      !/can(?:'t|not) reduce (?:the )?(?:damage|penalty|hit points|duration)/.test(t)
    ) {
      const slugs = pick(named);
      const except = /except by magic|except (?:by|with) (?:a )?magic/.test(t)
        ? "magic"
        : /by any means|anything less than a wish/.test(t)
          ? "none"
          : null;
      for (const slug of slugs) out.push({ slug, kind: "lock", min: null, except, ties: tiesOf(t), words: s });
      continue;
    }
    /* 0.14.4: "They can't naturally recover from this fear while in the area" (Despair): the fear this source gives stays; another
       frightened beside it still goes down (own) */
    if (/can(?:'t|not) naturally recover from (?:this|the|their|its) (?:fear|frightened)\b/.test(t)) {
      out.push({ slug: "frightened", kind: "steady", min: null, except: null, own: true, ties: tiesOf(t), words: s });
      continue;
    }
    /* steady: the condition's own decline is switched off */
    if (
      /(?:does not|doesn't|don't|do not) (?:automatically )?(?:decrease|reduce)|(?:does not|doesn't) (?:automatically )?decrease by 1/.test(
        t
      )
    ) {
      for (const slug of pick(named).filter(x => x === "frightened"))
        out.push({ slug, kind: "steady", min: null, except: null, ties: tiesOf(t), words: s });
    }
  }
  return out;
}

/** Does a tie still stand? state: what the Foundry side found: { now (world seconds), at (when the hold began), effectAlive,
    runningAlive, inArea, persistentTypes: [...], afflictionAlive, itemKept, conditions: [...], turnPassed }. A tie the side couldn't
    test (undefined) stands. */
export function tieStands(tie, state = {}) {
  switch (tie?.k) {
    case "time":
      return !(Number.isFinite(state.now) && Number.isFinite(state.at) && state.now - state.at >= tie.seconds);
    case "turn":
      return state.turnPassed !== true;
    case "running":
      return state.runningAlive !== false && state.effectAlive !== false;
    case "area":
      return state.inArea !== false;
    case "persistent":
      return (
        !Array.isArray(state.persistentTypes) || (tie.type ? state.persistentTypes.includes(tie.type) : state.persistentTypes.length > 0)
      );
    case "affliction":
      return state.afflictionAlive !== false;
    case "item":
      return state.itemKept !== false;
    case "condition":
      return !Array.isArray(state.conditions) || state.conditions.includes(tie.slug);
    case "effect":
      return state.effectAlive !== false;
    default:
      return true;
  }
}

/** The holds on a condition that stand now: { floor, lock, steady, by: [...] }. holds: [{ kind, min, except, standing }]; magic: the
    lowering is magical (it opens an "except by magic" lock). */
export function holdOn(holds = [], { magic = false } = {}) {
  const live = holds.filter(h => h.standing !== false);
  const locks = live.filter(h => h.kind === "lock" && !(magic && h.except === "magic"));
  const floor = Math.max(0, ...live.filter(h => h.kind === "floor").map(h => Number(h.min) || 0));
  return { floor, lock: locks.length > 0, steady: live.some(h => h.kind === "steady"), by: live };
}

/** How a lowering falls on each copy of one condition (Rules 2456: lowering a value lowers every copy; a copy reaching 0 ends).
    copies: [{ id, value }]; by: how much (Infinity to end it); hold: holdOn's answer. Answers { rows: [{ id, from, to }], blocked }
    where blocked is "lock" (nothing may lower it) or "floor" (every copy is at or under the floor already), or null. */
export function lowerPlan(copies = [], by = 1, hold = { floor: 0, lock: false }) {
  if (!copies.length) return { rows: [], blocked: null };
  if (hold.lock) return { rows: [], blocked: "lock" };
  const rows = [];
  for (const c of copies) {
    const v = c.value == null ? 1 : Number(c.value) || 0; /* a condition with no value counts as 1: lowering it ends it */
    const to = by === Infinity ? Math.max(0, hold.floor ? Math.min(v, hold.floor) : 0) : Math.max(hold.floor ?? 0, v - by);
    if (to < v) rows.push({ id: c.id, from: v, to: Math.max(0, to) });
  }
  return { rows, blocked: rows.length ? null : hold.floor ? "floor" : null };
}

/** Words for a hold, for cards and the Timers list: "can't go below 1 (Dirge of Doom, while in the area)". */
export function holdWords(h) {
  const what =
    h.kind === "floor"
      ? `can't go below ${h.min}`
      : h.kind === "lock"
        ? h.except === "magic"
          ? "can't be lowered except by magic"
          : "can't be lowered or removed"
        : "doesn't drop by itself";
  const tie = (h.ties ?? [])
    .map(
      x =>
        ({
          time:
            x.seconds >= 604800
              ? `for ${Math.round(x.seconds / 604800)} week${x.seconds >= 1209600 ? "s" : ""}`
              : x.seconds >= 86400
                ? `for ${Math.round(x.seconds / 86400)} day${x.seconds >= 172800 ? "s" : ""}`
                : x.seconds >= 3600
                  ? `for ${Math.round(x.seconds / 3600)} hour${x.seconds >= 7200 ? "s" : ""}`
                  : x.seconds >= 60
                    ? `for ${Math.round(x.seconds / 60)} minute${x.seconds >= 120 ? "s" : ""}`
                    : `for ${Math.round(x.seconds / 6)} round${x.seconds >= 12 ? "s" : ""}`,
          turn: `until the ${x.edge} of ${x.whose === "source" ? "the source's" : "its"} next turn`,
          running: "while its source lasts",
          area: x.feet ? `while within ${x.feet} feet` : "while in the area",
          persistent: `while taking persistent ${x.type ? `${x.type} ` : ""}damage`,
          affliction: "while the affliction lasts",
          item: "while the item is kept",
          condition: `while ${x.slug}`,
          effect: "while its effect lasts",
          gm: "",
        })[x.k] ?? ""
    )
    .filter(Boolean);
  return `${cap(h.slug)} ${what}${h.source ? ` (${h.source}${tie.length ? `, ${tie.join(", ")}` : ""})` : tie.length ? ` (${tie.join(", ")})` : ""}`;
}
const cap = capSlug;

/** The world time a turn end is judged at (0.13.3). now: the clock as the hook runs; closed: the turn was the last of its round (the
    clock has already moved on by the fight's own advance); delta: core's getTimeDelta for that step, else rounds × roundTime. */
export function turnEndAt(now, { closed = false, rounds = 1, delta = null, roundTime = 6 } = {}) {
  if (!closed) return now;
  const d = Number.isFinite(delta) ? delta : (Number(rounds) || 0) * (Number(roundTime) || 0);
  return now - Math.max(0, d);
}

/** A spell of whole rounds in its own fight (0.13.3): still going at a place in the turn order? cast: { round, rounds, casterIdx };
    here: { round, idx }. It ends at the start of its caster's turn `rounds` rounds after the cast. */
export function roundsAlive({ round, rounds, casterIdx }, here = {}) {
  const end = Number(round) + Number(rounds);
  if (!Number.isFinite(end) || !Number.isFinite(here.round)) return false;
  return here.round < end || (here.round === end && Number.isFinite(here.idx) && here.idx < casterIdx);
}
