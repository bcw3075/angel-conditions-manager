/* Pure logic of the remembered DCs and the save buttons (0.4.0). No Foundry globals, so the unit tests run it in plain Node. */
import { degreeOf } from "./afterlogic.mjs";
import { cap } from "./commonlogic.mjs";
export { degreeOf };

/** PF2e 8.7.0's conditions a save can put on (the attitudes, detection states, dying, wounded, doomed and persistent damage left out:
    no save puts those on with a DC to remember, or PF2e Workbench owns them). */
export const SAVE_CONDITIONS = [
  "blinded",
  "broken",
  "clumsy",
  "confused",
  "controlled",
  "dazzled",
  "deafened",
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
  "petrified",
  "prone",
  "restrained",
  "sickened",
  "slowed",
  "stunned",
  "stupefied",
  "unconscious",
];

/** Conditions whose own rule lets the creature shake them off with a save against the DC that gave them: sickened's retching
    ("a single action retching ... a Fortitude save against the DC of the effect that made you sickened"). */
export const RETCH = { slug: "sickened", stat: "fortitude" };

/** Conditions this module never lowers or ends on a save (PF2e Workbench and PF2e own their ends: frightened at each turn's end,
    stunned and slowed by their own rules, dying). */
export const NEVER_REDUCE = new Set(["frightened", "stunned", "dying", "persistent-damage", "wounded", "doomed"]);

/** A description as plain words: inline rolls and links become their labels, `@Check[fortitude|dc:20]` becomes "DC 20 Fortitude
    save", tags go (tools repo traps: PF2e writes an ability's numbers as inline rolls and links). */
/** An inline damage roll as words (0.13.7, Phantasmal Killer): PF2e's `@Damage[...]` can hold brackets and parentheses of its own
    (`@Damage[(max(8,@item.rank*2))d6[mental]]`), which the generic inline rule cut short. Its label wins; otherwise the formula with a
    worked-out count where it is a plain max or a number ("8d6 mental"), else "X" for the count. */
export function inlineDamageWords(s) {
  let out = "",
    i = 0;
  for (;;) {
    const at = s.indexOf("@Damage[", i);
    if (at < 0) return out + s.slice(i);
    let depth = 0,
      j = at + 7;
    for (; j < s.length; j++) {
      if (s[j] === "[") depth++;
      else if (s[j] === "]" && --depth === 0) break;
    }
    if (j >= s.length) return out + s.slice(i);
    const inner = s.slice(at + 8, j);
    let end = j + 1,
      words = null;
    const label = /^\{([^}]*)\}/.exec(s.slice(end));
    if (label) {
      words = label[1];
      end += label[0].length;
    } else words = formulaWords(inner.split("|")[0]);
    out += s.slice(i, at) + words;
    i = end;
  }
}
/** "(max(8,@item.rank*2))d6[mental]" -> "8d6 mental" (the least it can be); "2d6[fire],1d6[persistent,fire]" -> "2d6 fire, 1d6 persistent fire". */
export function formulaWords(f) {
  const parts = [];
  let depth = 0,
    from = 0;
  const t = String(f ?? "");
  for (let k = 0; k < t.length; k++) {
    if ("([{".includes(t[k])) depth++;
    else if (")]}".includes(t[k])) depth--;
    else if (t[k] === "," && depth === 0) {
      parts.push(t.slice(from, k));
      from = k + 1;
    }
  }
  parts.push(t.slice(from));
  return parts
    .map(part =>
      part
        .replace(/\(?max\((\d+),[^()]*\)\)?(?=d\d)/g, "$1")
        .replace(/\((\d+)\)(?=d\d)/g, "$1")
        .replace(/\([^()]*(?:\([^()]*\)[^()]*)*\)(?=d\d)/g, "X")
        .replace(/\[([^\]]*)\]/g, (m, t) => ` ${t.replace(/,/g, " ")}`)
        .replace(/[{}]/g, "")
        .trim()
    )
    .join(", ");
}

export function plainText(html) {
  let s = String(html ?? "");
  /* 0.14.3: "until they [[/act escape dc=42]]", "until it [[/act escape dc=20]]{Escapes}": its DC is said too */
  s = s.replace(/\[\[\/act escape\b[^\]]*?\bdc=(\d+)[^\]]*\]\](?:\{(Escap(?:e[sd]?|ing))\}|(?!\{))(?!\s*(?:\(|<[^>]*>)*\s*(?:Escape )?DC\b)/gi, (m, dc, w) =>
    Number(dc) > 0 ? `${w ?? "Escape"} (DC ${dc})` : (w ?? "Escape")
  );
  s = s.replace(/\[\[\/act ([a-z-]+)[^\]]*\]\](?!\{)/gi, (m, a) => a.split("-").map(cap).join(" ")); /* 0.14.3: "attempt to [[/act escape]]" */
  s = s.replace(/\[\[[^\]]*\]\]\{([^}]*)\}/g, "$1").replace(/\[\[\/(?:gm|b|blind|public|self)?r(?:oll)?\s+([^\]#]*\dd\d[^\]#]*?)\s*(?:#[^\]]*)?\]\]/g, "$1").replace(/\[\[[^\]]*\]\]/g, ""); /* 0.14.3: a bare "[[/r 1d6]] minutes" keeps its dice: "1d6 minutes" */
  s = s.replace(/@Check\[([^\]]*)\](?:\{([^}]*)\})?/g, (m, inner, label) => {
    if (label) return label;
    const parts = inner.split("|"),
      type = parts[0].replace(/^type:/, ""),
      dc = parts.map(p => /^dc:(\d+)/.exec(p)?.[1]).find(Boolean);
    return `${dc ? `DC ${dc} ` : ""}${type.charAt(0).toUpperCase()}${type.slice(1)} save`;
  }).replace(/( save)\s+save\b/g, "$1");
  s = inlineDamageWords(s); /* 0.13.7: @Damage[(max(8,@item.rank*2))d6[mental]] has brackets inside: "8d6 mental" */
  /* 0.14.8: an area with no words of its own: "a 10-foot emanation" */
  s = s.replace(/(\ban?\s+)?@Template\[(?:type:)?(\w+)\|distance:(\d+)[^\]]*\](?!\{)/gi, (m, a, kind, n) => `${a ? (/^(?:8|11|18|8\d)$/.test(n) ? "an " : "a ") : ""}${n}-foot ${kind.toLowerCase()}`);
  s = s.replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, "$1").replace(/@\w+\[([^\]]*)\]/g, (m, inner) => inner.split(".").pop());
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The conditions an ability's inline checks say they inflict: `@Check[fortitude|dc:15|options:area-effect,inflicts:sickened]`
    (PF2e's monster abilities carry them, seen live on Stench). */
export function inflicted(html, slugs = SAVE_CONDITIONS) {
  const out = new Set();
  for (const m of String(html ?? "").matchAll(/inflicts:([a-z-]+)/g)) if (slugs.includes(m[1])) out.add(m[1]);
  return [...out];
}

/** Which of these conditions a text names ("sickened 1", "Off-Guard", "become slowed"). */
export function conditionsNamed(text, slugs = SAVE_CONDITIONS) {
  const t = String(text ?? "").toLowerCase();
  return slugs.filter(s => new RegExp(`(^|[^a-z-])${s.replace(/-/g, "[- ]")}($|[^a-z-])`).test(t));
}

/** Does a text let the creature try a new save at the end of its turns, and does a success end or reduce the condition?
    Answers "end", "reduce", "duration" (a success takes a round off its duration, a critical success ends it: Paralyze) or null. ("At the end of each of its turns, the target can attempt a new Fortitude save to reduce the
    stunned value by 1", "... a new save; on a success, the effect ends".) */
export function newSaveRule(text) {
  const t = String(text ?? "").toLowerCase();
  const m =
    /(?:attempt|make|roll|try|repeat)s?\s+(?:a\s+)?(?:new|another)\s+(?:\w+\s+){0,2}sav(?:e|ing throw)\b([^.]*\.?[^.]*)/.exec(t) ??
    /\b(?:repeat(?:s)? the save|new saving throw)\b([^.]*\.?[^.]*)/.exec(t);
  if (!m) return null;
  const rest = m[1] ?? "";
  if (/\bduration\b|\brounds?\b/.test(rest) && /\breduc|\bdecreas|\blower|\bshorten/.test(rest)) return "duration";
  return /\breduc|\bdecreas|\blower/.test(rest) ? "reduce" : "end";
}

/** A save card's facts, or null: { dc, stat, degree, reduce } from a PF2e card's context. reduce is this module's own roll (a
    Retch or a new save): { slug, item, how, card } from its roll option `acm:reduce:<slug>:<item id>:<retch|end|reduce|duration>[:<turn-end card id>]`;
    reroll: a hero point's reroll (PF2e makes a new card). */
export function saveFacts(ctx) {
  /* 0.14.1 (part 1): the module's own Escape roll is a skill check (Athletics or Acrobatics), marked like its new saves */
  const escapeRoll = ctx?.type === "skill-check" && (ctx.options ?? []).some(o => /^acm:reduce:[^:]+:[^:]+:escape(?::|$)/.test(o));
  if (!ctx || (ctx.type !== "saving-throw" && !escapeRoll)) return null;
  const dc = Number(ctx.dc?.value);
  if (!Number.isFinite(dc) || dc <= 0) return null;
  const stat = String(ctx.statistic ?? (ctx.domains ?? []).find(d => ["fortitude", "reflex", "will"].includes(d)) ?? "");
  const opt = (ctx.options ?? []).find(o => /^acm:reduce:/.test(o));
  let reduce = null;
  if (opt) {
    const [, , slug, item, how, card] = opt.split(":");
    reduce = { slug, item, how: how ?? "retch", card: card || null };
  }
  /* 0.6.0: an affliction's stage save, `acm:afflict:<effect id>:<its save number>` */
  const aopt = (ctx.options ?? []).find(o => /^acm:afflict:/.test(o));
  const afflict = aopt ? { item: aopt.split(":")[2], seq: Number(aopt.split(":")[3]) } : null;
  /* 0.6.0: the first save from a poisonous Strike's exposure card, `acm:expose:<card id>` */
  const eopt = (ctx.options ?? []).find(o => /^acm:expose:/.test(o));
  const expose = eopt ? { card: eopt.split(":")[2] } : null;
  /* 0.14.7: the save a Strike's rider asks for (riders.mjs), `acm:rider:<card id>` */
  const ropt = (ctx.options ?? []).find(o => /^acm:rider:/.test(o));
  const rider = ropt ? { card: ropt.split(":")[2] } : null;
  return {
    dc,
    stat,
    degree: degreeOf(ctx.outcome),
    reduce,
    reroll: !!ctx.isReroll,
    ...(afflict ? { afflict } : {}),
    ...(expose ? { expose } : {}),
    ...(rider ? { rider } : {}),
  };
}

/** How much a Retch takes off sickened: critical success 2, success 1, otherwise 0. */
export const retchDrop = degree => (degree === 3 ? 2 : degree === 2 ? 1 : 0);

/** What a new save does to a condition: { remove: true } or { drop: n } or null (failed). how: "end" or "reduce"; "walk" (0.14.1, part
    6: a failure raises it, a success lowers it, by the text's numbers: { raise: n } or { drop: n }); "escape" (0.14.1, part 1: a success
    ends this source's copy, a critical failure can't try again until its next turn: { noEscape: true }). */
export function newSaveResult(degree, how, walk = null) {
  if (degree == null) return null;
  if (how === "walk") {
    const w = walk ?? {};
    if (degree >= 2) return { drop: degree === 3 && w.downCrit ? w.downCrit : (w.down ?? 1) };
    return { raise: degree === 0 && w.upCrit ? w.upCrit : (w.up ?? 1) };
  }
  if (how === "escape") return degree >= 2 ? { remove: true } : degree === 0 ? { noEscape: true } : null;
  if (degree < 2) return null;
  if (how === "duration") return degree === 3 ? { remove: true } : { shorter: true };
  return how === "reduce" ? { drop: degree === 3 ? 2 : 1 } : { remove: true };
}

/** 0.14.21: is it still the turn (castTurn's { combat, round, who, own }) something was done on, or before that creature's next one? Only
    for what it did on its own turn, in a fight still under way. */
export function sinceItsTurn(turn, combat) {
  if (!turn?.own || !combat?.started || combat.id !== turn.combat) return false;
  if (combat.round === turn.round) return true;
  const its = [...(combat.turns ?? [])].findIndex(c => c.id === turn.who);
  return combat.round === turn.round + 1 && its >= 0 && combat.turn < its;
}

/** The save a new condition remembers: the newest saved save on its bearer (within `within` ms) whose source names that condition,
    or whose source is the condition's giver (an effect granting it). pending: [{ at, names: [slugs], origin }]. */
export function pickSave(pending, slug, { now, within = 600000, origin = null } = {}) {
  const fresh = (pending ?? []).filter(p => Number.isFinite(p.at) && now - p.at >= -1000 && now - p.at <= within);
  const byOrigin = origin ? fresh.filter(p => p.origin && p.origin === origin) : [];
  const pool = byOrigin.length ? byOrigin : fresh.filter(p => (p.names ?? []).includes(slug));
  return pool.sort((a, b) => b.at - a.at)[0] ?? null;
}

/** Keep the newest few saves, dropping old ones. */
export function keepSaves(list, add, { now, within = 600000, max = 6 } = {}) {
  const all = [...(list ?? []).filter(p => now - p.at <= within && !(add && p.key && p.key === add.key)), ...(add ? [add] : [])];
  return all.sort((a, b) => a.at - b.at).slice(-max);
}

/** "1 round", "3 rounds". */
export const rounds = n => `${n} round${n === 1 ? "" : "s"}`;
const saveName = stat => (stat ? `${cap(stat)} save` : "save");
/** "Sickened 2", "Off-guard". */
export const conditionName = (slug, value) => `${cap(slug)}${value ? ` ${value}` : ""}`;

/** The words of a DC: "DC 20 Fortitude" for the GM or when PF2e shows DCs to players; "Fortitude" otherwise. */
export const dcWords = (rec, showDC = true) => (rec?.dc ? `${showDC ? `DC ${rec.dc} ` : ""}${saveName(rec.stat)}` : "no DC known");

/** The module's small cards. kind: remembered (a DC was kept), nodc (a sickened with no DC), remind (turn start: Retch), retry
    (turn end: a new save). r: { name, slug, value, dc, stat, source, how }. */
export function dcCardWords(kind, r, { showDC = true } = {}) {
  const what = conditionName(r.slug, r.value),
    dc = dcWords(r, showDC),
    from = r.source ? ` (from ${r.source})` : "";
  switch (kind) {
    case "remembered":
      return `${r.name} is ${what.toLowerCase()}: the ${dc} is remembered${from}.${r.slug === RETCH.slug ? " Retch (1 action) rolls it." : r.how === "walk" ? ` ${walkWords(r)}` : r.how ? ` A new save at the end of each of ${r.name}'s turns ${r.how === "reduce" ? "reduces it" : r.how === "duration" ? "shortens it (a critical success ends it)" : "ends it"}${r.dcDrop ? `, and its DC drops by ${r.dcDrop} after each failed try` : ""}.` : ""}${r.escape ? ` ${escapeWords(r, showDC)}` : ""}`;
    case "nodc":
      return `Retch needs a DC from the GM: ${r.name} is ${what.toLowerCase()}, and none is known.`;
    case "remind":
      return `${r.name} is ${what.toLowerCase()}: Retch (1 action) is a ${dc}${from}.`;
    case "retry":
      /* 0.13.9 (game review item 10, Paralyze): a timed condition says how long is left and that it counts down by itself */
      if (r.how === "duration" && r.left != null)
        return `End of ${r.name}'s turn: ${what.toLowerCase()}${from} has ${rounds(r.left)} left and counts down by itself. A new ${dc} takes 1 more round off on a success and ends it on a critical success.`;
      if (r.how === "walk")
        return `End of ${r.name}'s turn: a new ${dc}${r.walk?.incapacitation ? " (incapacitation)" : ""} against ${what.toLowerCase()}${from}: ${walkSteps(r.walk)}.`;
      return `End of ${r.name}'s turn: a new ${dc} against ${what.toLowerCase()}${from}, to ${r.how === "reduce" ? "reduce it" : r.how === "duration" ? "shorten it by a round (a critical success ends it)" : "end it"}.`;
    default:
      return "";
  }
}

/** 0.14.1 (part 6): what a walking save does, in words: "a failure raises it by 1 (2 on a critical failure), a success lowers it by 1". */
export function walkSteps(w = {}) {
  const up = `a failure raises it by ${w.up ?? 1}${w.upCrit ? ` (${w.upCrit} on a critical failure)` : ""}${w.max ? `, to at most ${w.max}` : ""}`;
  const down = `a success lowers it by ${w.down ?? 1}${w.downCrit ? ` (${w.downCrit} on a critical success)` : ""}`;
  return `${up}; ${down}`;
}
const walkWords = r =>
  `A ${r.walk?.stat ? cap(r.walk.stat) : "new"} save at the end of each of ${r.name}'s turns raises or lowers it: ${walkSteps(r.walk)}${r.walk?.end === "petrified" ? "; with no actions left, it is petrified" : ""}.`;
/** 0.14.1 (part 1): "Escape (Athletics or Acrobatics, DC 26) ends it." */
export const escapeWords = (r, showDC = true) =>
  `Escape (Athletics or Acrobatics${showDC && r.escape?.dc ? `, DC ${r.escape.dc}` : ""}) ends it.`;

/** The line on a save this module rolled: what came off. res: { name, slug, from, to, removed, failed, undone }. */
export function resultWords(res, { gm = true } = {}) {
  /* 0.13.0 review B5: a hold's source is the GM's */
  if (res.undone) return "Undone by the GM.";
  const what = conditionName(res.slug).toLowerCase();
  /* 0.14.1: an Escape's critical failure, a walking value raised (and petrified at no actions left), a DC that drops after a try */
  const tail = `${res.incap ? " (Incapacitation: one degree better.)" : ""}${res.also?.length ? ` ${res.name} is no longer ${res.also.join(" or ")} either.` : ""}${res.petrified ? ` ${res.name} can no longer act: petrified.` : ""}${res.endGM ? ` ${res.name} can no longer act: the rest is left to the GM.` : ""}${res.dcDropped ? ` The DC is now ${res.dcDropped.to}.` : ""}`;
  if (res.noEscape) return `${res.name} stays ${what} and can't try to Escape again until its next turn.`;
  if (res.raised) return `${res.name} is now ${what} ${res.raised.to} (was ${res.raised.from}).${tail}`;
  if (res.failed)
    return `${res.left != null ? `${res.name} stays ${what} (${rounds(res.left)} left).` : `${res.name} stays ${what}${res.from ? ` ${res.from}` : ""}.`}${tail}`;
  if (res.gone) return `${res.name}'s ${what} had already ended.`;
  if (res.shorter)
    return res.left != null
      ? `Passed: ${res.name}'s ${what} lasts 1 round less (${rounds(res.left)} left).`
      : `Passed: ${res.name}'s ${what} lasts 1 round less (the GM shortens it).`;
  if (res.granted) return `Passed, but ${what} comes from an effect: the GM ends it by hand.`;
  if (res.held === "lock")
    return `Passed, but ${res.name}'s ${what} can't be lowered${gm && res.why ? ` (${res.why})` : ""}.`; /* 0.13.0: the source record's holds */
  if (res.held === "floor") return `Passed, but ${res.name}'s ${what} is held at ${res.from}${gm && res.why ? ` (${res.why})` : ""}.`;
  if (res.removed || !res.to) return `${res.name} is no longer ${what}.${tail}`;
  return `${res.name} is now ${what} ${res.to} (was ${res.from}).${tail}`;
}

/** 0.14.10 (TF-24): a source's traits as the roll options of a save against it. PF2e's rules look for both spellings: "item:trait:fear" and
    plain "fear" (a hero's "+1 to saves against fear", "a success against emotion is a critical success"). They must be among the save's
    extraRollOptions: PF2e picks the changes to a degree before it adds what `traits` names (statistic.ts). */
export const traitOptions = traits => (traits ?? []).flatMap(t => [`item:trait:${t}`, t]);

/** "Scarecrow's Leer", not "Scarecrow's Scarecrow's Leer": a creature's power, said as its own once when the power's name begins with the
    creature's or a word of it (a Sandpoint Devil's Devil's Howl). */
export const powerOf = (by, power) => {
  if (!by) return String(power ?? "");
  const m = /^(.+?)['’]s\s+(.+)$/.exec(String(power ?? "")),
    said = ` ${String(by).toLowerCase()} `;
  return `${by}'s ${m && said.includes(` ${m[1].toLowerCase()} `) ? m[2] : power}`;
};
