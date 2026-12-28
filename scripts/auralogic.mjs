/* A creature's aura with a save, and what it does as it dies (0.14.8), read from the ability's own text: pure, no Foundry globals.
   aurasaves.mjs asks the saves; the results are spellsavelogic.mjs's. */
import { plainText, powerOf } from "./dclogic.mjs";

const PLACE = "(?:aura|area|emanation|miasma|there|light)";
const sentences = s => s.split(/(?<=[.;])\s+(?=[A-Z@])/).map(x => x.trim()).filter(Boolean);
const TURN = "(?:its|their|the) turn";

/** When an aura asks its save: { enter, start, end } or null when its text doesn't say (a pace of its own: "each round", a teleport, a
    spell cast inside). An aura that is nothing but damage and a basic save names no moment: the rules give both entering and the start of a
    turn, once a round (Monster Abilities, Aura): { enter, start, once: true }. */
export function auraMoments(html) {
  const text = plainText(html),
    out = { enter: false, start: false, end: false };
  for (const said of sentences(text)) {
    const s = said.replace(/,? \buntil the (?:start|end) of [a-z' ]*?turns?\b/gi, ""); /* "Dazzled until the start of its next turn" is no moment */
    if (/\bteleport/i.test(s)) continue;
    if (new RegExp(`\\b(?:enters?|entering|moves? into)\\b(?=[^.]*\\b${PLACE})`, "i").test(s) && !/\benters? or leaves?\b/i.test(s)) out.enter = true;
    if (new RegExp(`\\b(?:starts?|starting|begins?|beginning)\\b[^.]{0,12}\\b${TURN}(?! of)`, "i").test(s) && !/\btrigger\b/i.test(s)) out.start = true;
    if (new RegExp(`\\b(?:ends|ending)\\b ${TURN} (?:with)?in\\b`, "i").test(s)) out.end = true;
  }
  if (out.enter || out.start || out.end) return out;
  /* "5 feet. 3d6 fire damage (DC 30 Reflex save)": nothing said but its size, its damage and its save */
  const bare = text.replace(/^\d+ feet\.\s*/i, "").replace(/\s+/g, " ");
  if (/@Check\[[^\]]*\bbasic\b/i.test(String(html ?? "")) && new RegExp("^[\\d d+]+ [a-z]+(?: damage)?,? \\(?(?:basic )?DC \\d+ (?:basic )?(?:Fortitude|Reflex|Will)(?: save)?\\)?(?: save)?\\)?\\.?(?: While this aura|$)", "i").test(bare)) return { enter: true, start: true, end: false, once: true };
  return null;
}

/** Whom an aura's text is for: { enemies, living, not: [traits it leaves out], choice }. not: a kind the text names as left out ("each
    non-goblin creature", "isn't an animal, gremlin, or kholo"): everybody else is in it then, the creature's own side too. */
export function auraWho(html) {
  const text = sentences(plainText(html)).filter(s => !/\bimmune\b|\bpenalty\b/i.test(s) || /\bmust (?:succeed|attempt)\b/i.test(s)).join(" "),
    not = new Set();
  for (const m of text.matchAll(/\bnon-?([a-z]{3,})(?: creatures?\b| or\b|, | ends\b| that\b)/gi)) if (!["magical", "lethal", "hostile"].includes(m[1].toLowerCase())) not.add(m[1].toLowerCase());
  const isnt = /\bcreature that isn't an? ([a-z, ]+?) (?:enters?|starts?|ends?|begins?)\b/i.exec(text);
  if (isnt) for (const w of isnt[1].split(/,\s*(?:or )?|\s+or\s+/)) if (w.trim()) not.add(w.trim().replace(/^an? /, "").toLowerCase());
  return {
    enemies: /\b(?:enem(?:y|ies)|opponents?|foes?|unallied creatures?)\b[^.]*\b(?:enters?|starts?|ends?|begins?|must)\b/i.test(text),
    living: /\bliving creatures?\b/i.test(text),
    not: [...not],
    choice: /\bof (?:the )?[^.]{0,30}(?:'s |their )choice\b|\bcan (?:exclude|exempt)\b/i.test(plainText(html)),
  };
}

/** Is a creature of a kind a text names? By its traits or a word of its names ("nongrothlut": a grothlut has no such trait). */
const ofKind = (kinds, { traits, names = "" }) => {
  const has = new Set([...(traits ?? []), ...String(names).toLowerCase().split(/[^a-z]+/)]);
  return kinds.some(k => has.has(k));
};

/** Is a creature one the aura is for? who: auraWho's; c: { traits (a Set or list), names, living, ally (on the aura's own side) }; bearer:
    the aura's creature's { traits, names }. "Its choice" of whom, or a kind its own creature isn't of, stays with its enemies. An aura asks
    only its creature's enemies unless its text names who is left out (the coordinator's pick, 2026-12-24). */
export function auraFor(who, c, bearer = null) {
  if (who.living && !c.living) return false;
  if (ofKind(who.not, c)) return false;
  if (who.enemies || who.choice || !who.not.length || (bearer && !ofKind(who.not, bearer))) return !c.ally;
  return true;
}

/** The one save an aura's or a death's text asks: { stat, dc, basic, options, twice } or null (none, or more than one kind). */
export function askedSave(html) {
  const saves = [...String(html ?? "").matchAll(/@Check\[([^\]]*)\]/gi)].map(m => m[1].toLowerCase().split("|")).filter(p => /^(?:type:)?(?:fortitude|reflex|will)$/.test(p[0]));
  const kinds = new Set(saves.map(p => `${p[0].replace(/^type:/, "")} ${p.find(x => /^dc:/.test(x))}`));
  if (kinds.size !== 1) return null;
  const [p] = saves,
    dc = Number(p.find(x => /^dc:\d+$/.test(x))?.slice(3));
  if (!dc) return null;
  return {
    stat: p[0].replace(/^type:/, ""),
    dc,
    basic: p.some(x => /^basic(?::true)?$/.test(x)),
    options: (p.find(x => /^options:/.test(x))?.slice(8) ?? "").split(",").map(x => x.trim()).filter(Boolean),
    twice: /\bmust roll twice and take the worse result\b/i.test(plainText(html).split(/\bOn a /)[0]),
  };
}

/** The sentences beside the save that change it for some creatures: said to the GM ("Birds ... take a -2 circumstance penalty to this save"). */
export const auraAside = html =>
  sentences(plainText(html)).filter(s => /\bpenalty to (?:its|their|this|the) saves?\b|\bone degree of success (?:worse|better)\b|\bare immune\b/i.test(s));

const STAYS = /,?\s*(?:for )?(?:as long as|while) (?:it's|they're|(?:it|they|the creature) (?:remains?|stays?|is|are)) (?:with)?in the (?:aura(?:'s emanation)?|area|emanation)/gi;
/** The text as the result reader takes it: { html, inside }. inside: a condition of it lasts only while the creature is in the aura ("for as
    long as they remain within the aura"): the words are taken out, and aurasaves.mjs ends it on the way out. "... and is then temporarily
    immune for 1 minute" becomes a sentence of its own. */
export function auraText(html) {
  const s = String(html ?? ""),
    out = s
      .replace(/(<\/?[a-z][^>]*>|\)|\}|\])\s*,? and (?:is|are) then (temporarily immune[^.<]*)\./gi, "$1. Regardless of the result, the creature is $2.")
      .replace(/\b(save or) the [^.@()]{0,90}? and (?:they|it) (become)s? /i, "$1 $2 ") /* "or the unnerving, bitter sobs render them distraught and they become" */
      .replace(STAYS, " for an unlimited duration"); /* ended by aurasaves.mjs on the way out */
  STAYS.lastIndex = 0;
  const inside = STAYS.test(s);
  STAYS.lastIndex = 0;
  return { html: out, inside };
}

/** The damage of a basic save in an aura's or a death's text: the html of its inline rolls ("@Damage[3d6[fire]]", more than one kind in one
    roll), or null when it has none or two that don't belong together. */
export function basicDamage(html) {
  const s = String(html ?? ""),
    at = s.search(/@Check\[/i),
    all = [...s.matchAll(/@Damage\[(?:[^[\]]|\[(?:[^[\]]|\[[^\]]*\])*\])*\](?:\{[^}]*\})?/g)].filter(m => !/\bpersistent\b/i.test(m[0]));
  if (!all.length || at < 0) return null;
  const near = all.sort((a, b) => Math.abs(a.index - at) - Math.abs(b.index - at))[0];
  return near[0].replace(/\{[^}]*\}$/, "");
}

/** What a creature does as it dies: { ask (askedSave's, or null), feet, hand } or null when the text is about something else dying. names:
    the creature's name and kind, to tell "when the leshy dies" from "when a creature dies". ask is null when the GM does it by hand; hand:
    why. */
export function deathPower(html, { name = "", type = "passive" } = {}) {
  const text = plainText(html);
  if (type !== "passive" && !/\bmust use this reaction\b/i.test(text)) return null;
  const
 words = String(name).toLowerCase().split(/[^a-z]+/).filter(w => w.length > 2);
  const mine = sentences(text).find(s => {
    const m =
      /(?:^|\bTrigger )(?:(?:When|If|Once) )?(?:the|a|an)?\s*([\w' -]{2,40}?) (?:dies|is destroyed|is killed|is slain|is reduced to 0 Hit Points)\b/i.exec(s) ??
      /^(?:When|If|Once|After being) (?:killed|slain|destroyed|reduced to 0 Hit Points), (?:the|a|an) ([\w' -]{2,40}?) (?:bursts?|explodes?|erupts?|releases?|collapses?|shatters?|ruptures?|detonates?|deals?|falls?)\b/i.exec(s); /* 0.14.11 */
    const last = m?.[1].toLowerCase().split(/[^a-z']+/).at(-1); /* "the revenant's murderer" is somebody else */
    return !!last && (words.includes(last) || last === "elemental");
  });
  if (!mine || /\b\d+(?:d\d+)? days\b|\bdays\b/i.test(mine)) return null;
  const area = /@Template\[(?:type:)?(?:emanation|burst)\|distance:(\d+)/i.exec(String(html ?? "")),
    ask = askedSave(html);
  const feet = area ? Number(area[1]) : /\b(?:each|every|all) adjacent creatures?\b/i.test(text) ? 5 : null; /* 0.14.11: adjacent is within 5 feet */
  const no = hand => ({ ask: null, feet, hand });
  if (!ask) return no("no save in its text");
  if (!feet) return no("its area can't be read");
  if (/\bcreatures? (?:in|within) [^.,]{0,40}\bthat (?:have|has|had|are|is)\b|\bif (?:the|it|they)\b[^.]*\bstill\b|\bwhile they have\b/i.test(text)) return no("not everyone in its area");
  if (/\bwhat would have been (?:its|their) next turn\b/i.test(text)) return no("it comes later than its death");
  if (/\beffects? of an?\b/i.test(mine)) return no("it works as a spell");
  return { ask, feet, hand: null };
}

/** Did a creature enter on its way? inside: whether it was within, at the start and at each step after. */
export const entered = inside => inside.some((x, i) => i > 0 && x && !inside[i - 1]);

/** The squares a move goes through, a grid step at a time: from each stop straight to the next; a jump that crosses nothing (a teleport)
    only lands. points: [{ x, y, elevation, jump }]. */
export function stepsOf(points, grid) {
  const out = [];
  for (const [i, p] of points.entries()) {
    const a = points[i - 1];
    if (a && !p.jump) {
      const n = Math.max(1, Math.round(Math.max(Math.abs(p.x - a.x), Math.abs(p.y - a.y)) / grid));
      for (let k = 1; k < n; k++)
        out.push({ x: a.x + ((p.x - a.x) * k) / n, y: a.y + ((p.y - a.y) * k) / n, elevation: (a.elevation ?? 0) + (((p.elevation ?? 0) - (a.elevation ?? 0)) * k) / n });
    }
    out.push({ x: p.x, y: p.y, elevation: p.elevation ?? 0 });
  }
  return out;
}

/** Feet between two spaces, height counted: PF2e's own rule for a line in three directions (its measureDistanceCuboid). a, b: { col, row, w, h, z (feet), tall (feet) }. */
export function feetApart(a, b, square = 5) {
  const gap = (p, n, q, m) => Math.max(0, q - (p + n - 1), p - (q + m - 1));
  const up = Math.max(0, (b.z ?? 0) - ((a.z ?? 0) + (a.tall ?? square)), (a.z ?? 0) - ((b.z ?? 0) + (b.tall ?? square))),
    v = up || (b.z ?? 0) === (a.z ?? 0) + (a.tall ?? square) || (a.z ?? 0) === (b.z ?? 0) + (b.tall ?? square) ? Math.floor(up / square) + 1 : 0;
  const [lo, mid, hi] = [gap(a.col, a.w, b.col, b.w), gap(a.row, a.h, b.row, b.h), v].sort((x, y) => x - y);
  return Math.floor(lo * 1.75 + (mid - lo) * 1.5 + (hi - mid)) * square;
}

const AT = { enter: "enters", start: "starts {turn} turn in", end: "ends {turn} turn in", death: "is caught in" };
/** The words of the card that asks an aura's save. */
export const auraWords = r =>
  `${r.name} ${(AT[r.moment] ?? "is in").replace("{turn}", "their")} ${powerOf(r.by, r.source)}: a ${r.basic ? "basic " : ""}${r.stat.replace(/^./, c => c.toUpperCase())} save.`;
