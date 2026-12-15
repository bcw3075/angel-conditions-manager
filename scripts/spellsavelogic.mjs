/* Spell save results (0.12.1), pure logic: no Foundry globals, so the unit tests run it in plain Node. Reads what a spell's text
   says each degree of its save does to the creature that saved, as conditions with a value and a duration. */
import { plainText } from "./dclogic.mjs";
import { readHolds } from "./sourcelogic.mjs";
import { readInteract } from "./helplogic.mjs";
import { VALUED, num } from "./commonlogic.mjs";

/** The conditions this reads from a spell's results (PF2e's conditions a spell's save gives; detection states, attitudes, dying,
    wounded, doomed and persistent damage left out). */
export const RESULT_CONDITIONS = [
  "blinded",
  "clumsy",
  "confused",
  "controlled",
  "dazzled",
  "deafened",
  "drained",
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
  "quickened",
  "restrained",
  "sickened",
  "slowed",
  "stunned",
  "stupefied",
  "unconscious",
];
/** Conditions with a value (PF2e's isValued). */
export { VALUED }; /* code review CM-8 (0.13.5): the one list, commonlogic.mjs */
/** Conditions whose own rules end them (frightened drops each turn, stunned by actions): put on with no timer of ours. */
export const OWN_END = new Set(["frightened", "stunned", "unconscious"]);
/** Conditions that don't take the spell's own duration when the result names none: prone ends by Standing, drained by rest. */
export const NO_SPELL_DURATION = new Set(["prone", "drained"]);

const DEGREES = { "critical success": 3, success: 2, failure: 1, "critical failure": 0 };

/** The text of each degree's result in a spell's description, as plain words: { 3: "...", 2: ..., 1: ..., 0: ... } (a degree the
    text doesn't give is missing). PF2e writes them as paragraphs led by <strong>Critical Success</strong> and the like. Sentences
    in the body that start "On a failure," (Tempest Surge) are added to that degree. */
export function degreeTexts(html) {
  const s = String(html ?? "").replace(/&#39;|&rsquo;|\u2019/g, "'"),
    out = {};
  for (const m of s.matchAll(/<p>\s*<strong>\s*(Critical Success|Success|Failure|Critical Failure)\s*<\/strong>([\s\S]*?)<\/p>/gi)) {
    const d = DEGREES[m[1].toLowerCase()];
    if (d == null) continue;
    out[d] = plainText(m[2]);
  }
  if (Object.keys(out).length) return out; /* review 3: the body's sentences only when there are no result paragraphs */
  const body = plainText(s.replace(/<p>\s*<strong>\s*Heightened[^<]*<\/strong>[\s\S]*?<\/p>/gi, " "));
  for (const m of body.matchAll(
    /(?:^|[.!]\s+)(?:On a (critical failure|failure)|If the (?:target|creature) (critically )?fails(?: (?:the|its) save)?),\s*([^.]*\.)/gi
  )) {
    const d = m[1] ? DEGREES[m[1].toLowerCase()] : m[2] ? 0 : 1;
    out[d] = `${out[d] ? `${out[d]} ` : ""}${m[3].trim()}`;
    if (d === 1) out.fail = true; /* "On a failure" alone: a critical failure is no better */
  }
  /* 0.14.0 (A1, A2): "The creature you hit must succeed at a DC 20 Reflex save or fall Prone." is the failure's result (a critical
     failure no better); the sentence's head (who must save, and when) is the save's, not the result's */
  /* review F4: only the first such sentence, and one whose head names another moment ("If it moves", "At the start of its turn",
     "Each time") is the GM's: it is a later save, not this one's result */
  const must =
    out[1] == null
      ? /(?:^|[.!]\s+)([^.!]*?)\bmust (?:succeed (?:at|on)|pass) an? (?:DC \d+ )?(?:basic )?(?:Fortitude|Reflex|Will) (?:save|saving throw)(?: save)?(?: against [^,.]*?)?,? or (?:it |they )?([^.]*\.)/i.exec(
          body
        )
      : null;
  if (must) {
    const head = must[1] ?? "";
    out[1] = /\b(if|each|every|whenever|when|at the (?:start|end)|after|until|while|later)\b/i.test(head)
      ? `If ${must[0].trim()}` /* an "if" sends the whole degree to the GM */
      : `It ${must[2].trim().replace(/^be\b/i, "is")}`;
    out.fail = true;
  }
  return out;
}

/** Each degree's own HTML (0.13.7): the paragraph after <strong>Critical Success</strong> and the like, unconverted, so the Foundry side can
    enrich it with the spell's roll data and read its inline damage rolls. Only result paragraphs (a body sentence's damage stays the GM's). */
export function degreeHtml(html) {
  const out = {};
  for (const m of String(html ?? "").matchAll(
    /<p>\s*<strong>\s*(Critical Success|Success|Failure|Critical Failure)\s*<\/strong>([\s\S]*?)<\/p>/gi
  )) {
    const d = DEGREES[m[1].toLowerCase()];
    if (d != null) out[d] = m[2];
  }
  return out;
}

/** The damage a degree deals by itself, from its inline rolls (0.13.7): what the Runner hands over for a save spell that isn't a basic
    save (Phantasmal Killer). null when the degree has none or its damage hangs on something this doesn't read ("if", "unless",
    another check, half or double of something): then the GM rolls it. formulas: the inline rolls' formulas, as the enriched text gives. */
export function degreeDamageOf(words, formulas = []) {
  const t = String(words ?? "");
  if (!formulas.length) return null;
  if (/\b(if|unless|when|whenever|instead|half|double|additional|extra|increases?)\b|\bsave\b|\bcheck\b/i.test(t)) return null;
  return { formulas: [...formulas] };
}

/** A duration phrase: { value, unit, expiry, whose: "caster" | "self" } for a timed one, { unit: "unlimited" } for "unlimited",
    { spell: true } for the spell's own duration, or null (no phrase). */
export function durationOf(words) {
  const t = String(words ?? "").toLowerCase();
  if (/until the start of your next turn/.test(t)) return { value: 1, unit: "rounds", expiry: "turn-start", whose: "caster" };
  if (/until the end of your next turn/.test(t)) return { value: 1, unit: "rounds", expiry: "turn-end", whose: "caster" };
  if (/until the start of (its|their|the target's|the creature's) next turn/.test(t))
    return { value: 1, unit: "rounds", expiry: "turn-start", whose: "self" };
  if (/until the end of (its|their|the target's|the creature's) next turn/.test(t))
    return { value: 1, unit: "rounds", expiry: "turn-end", whose: "self" };
  if (/for an unlimited duration|permanently/.test(t)) return { unit: "unlimited" };
  if (/for the (spell's )?duration|for the duration of the spell|for as long as the spell lasts/.test(t)) return { spell: true };
  const m = /for (\d+|one|two|three|four|five|six|ten|a|an) (round|minute|hour|day)s?\b/.exec(t);
  if (m) return { value: num(m[1]), unit: `${m[2]}s`, expiry: "turn-start", whose: "caster" };
  return null;
}

/** A spell's own duration text ("1 minute", "10 minutes", "1 round") as a duration, or null (sustained, varies, none). */
export function spellDuration(text, sustained = false) {
  if (sustained) return null;
  const m = /^\s*(\d+|one|a|an)\s+(round|minute|hour|day)s?\s*$/i.exec(String(text ?? ""));
  return m ? { value: num(m[1].toLowerCase()), unit: `${m[2].toLowerCase()}s`, expiry: "turn-start", whose: "caster" } : null;
}

const condRe = new RegExp(`\\b(${RESULT_CONDITIONS.map(s => s.replace(/-/g, "[- ]")).join("|")})(?:\\s+(\\d+))?\\b`, "gi");
/** A damage phrase in a result ("4d6 mental damage", "2d6 persistent fire damage", "8d6+4 force damage"): its dice and types are
    damage words too (0.13.7, Phantasmal Killer's "takes 4d6 mental damage and is Frightened 1" went to the GM). */
export const DAMAGE_PHRASE =
  /\b\d+d\d+(?:\s*[+-]\s*\d+)?(?:\s+(?:persistent|acid|bludgeoning|cold|electricity|fire|force|mental|piercing|poison|slashing|sonic|spirit|vitality|void|bleed|precision|untyped|splash))*(?=\s+damage\b)/gi;
/** The words a simple result sentence may hold besides its conditions and duration. */
const FILLER =
  /\b(the|target|targets|creature|creatures|each|it|they|also|is|are|becomes?|become|gains?|and|or|instead|falls?|lands?|knocked|takes?|half|full|double|damage|as|but|with|while|of|on|a|critical|failure|success|in|addition)\b/gi;

/** One degree's words read (a condition's duration: the phrase after it, the failure's for an "As failure, but", else the spell's
    own duration, none for one that ends by its own rules): { conds: [{ slug, value, duration }], rest: true when other words in it are left to the GM,
    gm: true when it names a condition this can't read, unaffected: true }. base: the degree it says "As failure, but" of. */
export function readResult(words, { base = null, spellDur = null } = {}) {
  const t = String(words ?? "").trim(),
    out = { conds: [], rest: false, gm: false, unaffected: /\bunaffected\b/i.test(t), damage: /\bdamage\b/i.test(t) };
  if (!t) return out;
  let sentences = t
    .split(/(?<=[.!])\s+/)
    .map(x => x.trim())
    .filter(Boolean);
  const as = /^As (?:a )?(critical failure|failure|critical success|success),?\s*(?:but|except)\s*/i.exec(sentences[0] ?? "");
  if (as) {
    if (!base) {
      out.gm = true;
      return out;
    }
    out.conds = base.conds.map(c => ({ ...c }));
    out.rest = base.rest;
    out.gm = base.gm;
    sentences[0] = sentences[0].slice(as[0].length);
  } else {
    const same = /^(?:The effect is )?(?:the same )?as (?:a )?(critical failure|failure|critical success|success)[,.]?\s*/i.exec(
      sentences[0] ?? ""
    );
    if (same) {
      if (!base) {
        out.gm = true;
        return out;
      }
      out.conds = base.conds.map(c => ({ ...c }));
      out.rest = base.rest;
      out.gm = base.gm;
      sentences[0] = sentences[0].slice(same[0].length); /* review 4: only the prefix; what follows is read like any sentence */
    }
  }
  if ((as || out.conds.length) && /\bduration\b/i.test(sentences[0] ?? "")) {
    out.gm = true;
    return out;
  }
  const ends = []; /* "As failure, but the duration is 1 hour" */
  for (const s of sentences) {
    /* 0.14.0 (B2): "The target increases its slowed condition by 1, to a maximum of Slowed 4." raises what is there (or starts it) */
    /* 0.14.0 review F10: a "temporarily immune" sentence is the temp-immunity feature's, not words left to the GM */
    if (/\btemporarily immune\b/i.test(s) && !condRe.test(s)) {
      condRe.lastIndex = 0;
      continue;
    }
    condRe.lastIndex = 0;
    const inc = increaseOf(s);
    if (inc) {
      const k = out.conds.findIndex(x => x.slug === inc.slug);
      if (k >= 0) out.conds[k] = inc;
      else out.conds.push(inc);
      continue;
    }
    if (inc === false) {
      out.gm = true;
      continue;
    }
    const found = [...s.matchAll(condRe)];
    /* 0.13.0 (live test): a hold on a condition the result gives ("The sickened value can't be reduced below 1 while the spell is
       active": Buzzing Bites) is the source record's (spellsaves reads it), not words for the GM; a sentence that also gives a
       condition with its value is still read whole */
    if (readHolds(s).length && !found.some(f => f[2]) && !/\b(?:if|unless|whenever|in which)\b/i.test(s)) {
      out.holds = true;
      continue;
    } /* a hold with a condition of its own ("if it understood") stays the GM's */
    /* 0.13.1 test build 1: "The creature can spend an Interact action rubbing its eyes to end the Blinded condition" is the Interact
       button's (spellsaves reads it), not words that send the whole result to the GM */
    const ix = readInteract(s);
    if (ix.length) {
      out.interact = true;
      ends.push(...ix.map(x => x.slug));
      continue;
    }
    if (!found.length) {
      /* a sentence with no condition: damage or "unaffected" is fine, anything else the GM reads */
      const left = s
        .replace(DAMAGE_PHRASE, " ")
        .replace(/\([^)]*\)/g, " ")
        .replace(FILLER, " ")
        .replace(/\bunaffected\b|\bno effect\b|\d+d\d+|[.,;!]/gi, " ")
        .trim();
      if (left) out.rest = true;
      continue;
    }
    let left = s
      .replace(DAMAGE_PHRASE, " ")
      .replace(condRe, " ")
      .replace(
        /\b(until the (start|end) of (your|its|their|the target's|the creature's) next turn|for an unlimited duration|permanently|for the (spell's )?duration|for the duration of the spell|for as long as the spell lasts|for (\d+|one|two|three|four|five|six|ten|a|an) (round|minute|hour|day)s?)\b/gi,
        " "
      );
    left = left
      .replace(/\([^)]*\)/g, " ")
      .replace(FILLER, " ")
      .replace(/[.,;!]/g, " ")
      .trim();
    if (left || /\bif\b|\bunless\b|\bwhen\b|\buntil it\b|\bincreases?\b|\bdecreases?\b|\breduc|[()]|\bor\b|\bunconscious\b/i.test(s)) {
      out.gm = true;
      continue;
    }
    found.forEach((f, i) => {
      const slug = f[1].toLowerCase().replace(/ /g, "-"),
        value = f[2] ? Number(f[2]) : null;
      if (VALUED.has(slug) && !value) {
        out.gm = true;
        return;
      }
      /* its own duration: the phrase after it, before the next condition, else the next phrase after it ("blinded and deafened for
         1 round"); none: no timer (prone, drained and the like end by their own rules) */
      const after = s.slice(f.index + f[0].length),
        next = found[i + 1] ? found[i + 1].index - (f.index + f[0].length) : after.length;
      const dur = durationOf(after.slice(0, next)) ?? durationOf(after);
      const was = out.conds.find(x => x.slug === slug); /* "As failure, but Enfeebled 2": the failure's duration */
      if (dur?.spell && !spellDur) {
        out.gm = true;
        return;
      }
      /* no phrase: the failure's (an "As failure, but"), else the spell's own duration (Befuddle: 1 round) */
      const d = OWN_END.has(slug)
        ? null
        : dur
          ? dur.spell
            ? spellDur
            : dur
          : was
            ? was.duration
            : NO_SPELL_DURATION.has(slug)
              ? null
              : spellDur;
      /* review 2: no phrase and no duration of the spell's own to take: the GM decides how long */
      if (!d && !OWN_END.has(slug) && !NO_SPELL_DURATION.has(slug) && !dur && !was) {
        out.gm = true;
        return;
      }
      const c = { slug, value: VALUED.has(slug) ? value : null, duration: d ? { ...d } : null };
      const k = out.conds.findIndex(x => x.slug === slug);
      if (k >= 0) out.conds[k] = c;
      else out.conds.push(c);
    });
  }
  /* an Interact that ends a condition this result doesn't give is the GM's to read */
  if (ends.some(slug => !out.conds.some(c => c.slug === slug))) out.gm = true;
  return out;
}

const INC =
  /\b(?:increases?|raises?) (?:its |the value of its |the target's |the creature's )?([a-z-]+)(?: condition| value)? by (\d+|one|two|three)(?:,? (?:to|up to) a maximum of (?:([a-z-]+) )?(\d+))?/i;
/** 0.14.0 (B2): a sentence that raises a condition by a number ("increases its slowed condition by 1, to a maximum of Slowed 4"): the
    condition with `add` and `max`; false for one this can't read safely (an "if", a condition with no value, words left over); null for
    a sentence that raises nothing. */
export function increaseOf(sentence) {
  const s = String(sentence ?? "").trim(),
    m = INC.exec(s);
  if (!m) return null;
  const slug = m[1].toLowerCase();
  if (!RESULT_CONDITIONS.includes(slug)) return null;
  if (!VALUED.has(slug) || (m[3] && m[3].toLowerCase() !== slug)) return false;
  if (/\b(if|unless|when|whenever|each|every|instead)\b/i.test(s)) return false;
  const left = s
    .replace(m[0], " ")
    .replace(FILLER, " ")
    .replace(/\b(its|their|condition|value)\b/gi, " ")
    .replace(/[.,;!]/g, " ")
    .trim();
  if (left) return false;
  return { slug, value: num(m[2].toLowerCase()), add: true, max: m[4] ? Number(m[4]) : null, duration: null };
}

/** 0.14.0 (A2): can a save against this item's text be read by degree? Its inline checks must all be saves (a skill check against a
    defense, Scare to Death's Intimidation, means its degrees are that check's, not the save's), it must have one, and it must not be an
    affliction (stages: the afflictions feature's) or tell of a check its user attempts. */
export function isSaveText(html) {
  const s = String(html ?? "");
  const checks = [...s.matchAll(/@Check\[([^\]]*)\]/g)].map(m => m[1].split("|"));
  if (!checks.length) return false;
  for (const p of checks) {
    const type = String(p[0] ?? "")
      .replace(/^type:/, "")
      .toLowerCase();
    if (type === "flat") continue; /* review F2: a flat check beside the save is fine */
    if (!["fortitude", "reflex", "will"].includes(type) || p.some(x => /^defense:/.test(x))) return false;
  }
  if (!checks.some(p => ["fortitude", "reflex", "will"].includes(String(p[0] ?? "").replace(/^type:/, "").toLowerCase()))) return false;
  if (/<strong>\s*Stage 1\s*<\/strong>/i.test(s)) return false;
  if (/\b(?:attempts?|rolls?|makes?) an? (?:(?!flat)[A-Za-z]+ )?check\b/i.test(plainText(s))) return false;
  return true;
}

/** Every degree of a spell read: { 3: readResult, 2: ..., 1: ..., 0: ... }. "As failure, but" reads the failure first. */
export function readResults(html, { durationText = "", sustained = false, sustainEnds = true } = {}) {
  /* 0.13.2 (D8): a sustained spell's own duration is its longest ("1 minute"), marked sustained: the copy carries the cast's running
     key and ends with the spell when it isn't Sustained or is Dismissed (spellend.mjs) */
  const max = sustained && sustainEnds ? spellDuration(String(durationText ?? "").replace(/^\s*up to\s+/i, ""), false) : null;
  const texts = degreeTexts(html),
    spellDur = sustained ? (max ? { ...max, sustained: true } : null) : spellDuration(durationText, false),
    out = {};
  const order = [1, 2, 3, 0];
  for (const d of order)
    if (texts[d] != null) {
      const ref = /^As (?:a )?(critical failure|failure|critical success|success)\b/i.exec(texts[d]);
      const base = ref ? (out[DEGREES[ref[1].toLowerCase()]] ?? null) : null;
      out[d] = readResult(texts[d], { base, spellDur });
    }
  if (texts.fail && out[0] == null && out[1]) out[0] = { ...out[1], conds: out[1].conds.map(c => ({ ...c })) };
  return out;
}

/** Words for the card. rows: [{ state, name, cond, value, duration, text }]; gm: the GM's page. state "on" (put on), "immune",
    "gm" (a result left to the GM, with its text), "rest" (put on, and more words left to the GM). */
/** The save's own words for a handed-over row (0.13.7: the table couldn't tell what a monster's spell save came to): "Test Hero: 19 vs DC 27, failure." */
export function saveHead(name, save) {
  const deg = ["critical failure", "failure", "success", "critical success"][save?.degree] ?? "rolled";
  /* live test 2026-12-13: with no DC shown it read "13 vs failure" */
  const roll = save?.value != null ? (save?.dc ? `${save.value} vs DC ${save.dc}` : `${save.value}`) : save?.dc ? `DC ${save.dc}` : "";
  return `${name}: ${roll ? `${roll}, ` : ""}${deg}.`;
}

export function spellSaveWords(rows, { undone = false, gm = true, head = null } = {}) {
  const out = head ? [head] : []; /* 0.13.7: "Test Hero: 19 vs DC 27, failure." before what it did */
  const label = r => `${r.cond.charAt(0).toUpperCase()}${r.cond.slice(1).replace(/-/g, " ")}${r.value ? ` ${r.value}` : ""}`;
  const when = d =>
    !d
      ? ""
      : d.unit === "unlimited"
        ? " until removed"
        : d.sustained
          ? ` while the spell is Sustained (up to ${d.value} ${d.value === 1 ? d.unit.replace(/s$/, "") : d.unit})`
          : d.value === 0
            ? " until the end of the turn"
            : ` for ${d.value} ${d.value === 1 ? d.unit.replace(/s$/, "") : d.unit}${d.expiry === "turn-end" ? " (to a turn's end)" : ""}`;
  for (const r of rows ?? []) {
    if (r.state === "damage")
      out.push(`${r.name} takes ${r.total} ${r.types?.length ? `${r.types.join(" and ")} ` : ""}damage (${r.formula}).`);
    else if (r.state === "on" && r.add) out.push(`${r.name}: ${label(r)} (raised by ${r.add}).`); /* 0.14.0 (B2) */
    else if (r.state === "on") out.push(`${r.name}: ${label(r)}${when(r.duration)}.`);
    else if (gm && r.state === "already") out.push(`${r.name} already has ${label(r)}.`);
    else if (r.state === "immune" && r.why === "temporary")
      out.push(`${r.name} is still temporarily immune to ${r.source ?? "it"}: nothing goes on.`); /* 0.14.0 (C4, cm-15: everyone sees) */
    else if (r.state === "immunity")
      out.push(
        `${r.name} is temporarily immune to ${r.source} for ${r.duration.value} ${r.duration.value === 1 ? r.duration.unit.replace(/s$/, "") : r.duration.unit}.`
      );
    else if (gm && r.state === "immune" && r.why === "linguistic")
      out.push(`${r.name} doesn't understand the spell (no shared language): no ${r.cond.replace(/-/g, " ")}.`);
    else if (gm && r.state === "immune") out.push(`${r.name} is immune to ${r.why ? `${r.why} effects` : r.cond.replace(/-/g, " ")}.`);
    else if (gm && r.state === "gm") out.push(`${r.name}: left to you (${r.text}).`);
    else if (r.state === "hold")
      out.push(`${r.name}: ${(r.words ?? []).join(" ")}`); /* 0.13.0: the source record's hold, in the spell's words */
    else if (gm && r.state === "rest") out.push(`${r.name}: the rest of the result is left to you (${r.text}).`);
  }
  const said = [...new Set(out)]; /* 0.12.1 live test: two conditions the creature is immune to for one reason said it twice */
  if (head && said.length === 1) return []; /* only the save's words: nothing to say */
  if (said.length && undone) said.push("(Undone by the GM.)");
  return said;
}

/** 0.13.8 (cm-16): whether a spell carries damage of its own (its card's Damage roll), apart from inline rolls in its degree text. */
export const hasOwnDamage = spell => Object.keys(spell?.system?.damage ?? {}).length > 0;

const DEGREE_WORDS = ["critical failure", "failure", "success", "critical success"];
const BASIC_WORDS = ["double damage", "full damage", "half damage", "no damage"];
const TB_DEGREE = { criticalFailure: 0, failure: 1, success: 2, criticalSuccess: 3 };
/** 0.13.9 (game review item 3): a Toolbelt save row as { statistic, value, dc, degree, basic, private }, or null. */
export function toolbeltSave(variant, row) {
  const degree = TB_DEGREE[row?.success];
  if (degree == null) return null;
  return {
    statistic: row.statistic ?? variant?.statistic ?? null,
    value: Number.isFinite(Number(row.value)) ? Number(row.value) : null,
    dc: Number.isFinite(Number(variant?.dc)) ? Number(variant.dc) : null,
    degree,
    basic: !!variant?.basic,
    private: !!row.private,
  };
}
/** 0.13.9: the line a damage card gets for the save behind it: "Reflex 33 vs DC 26: success, half damage." (value and DC left out when null). */
export function areaSaveLine(save) {
  if (!save || save.degree == null) return "";
  const stat = save.statistic ? save.statistic[0].toUpperCase() + save.statistic.slice(1) : "Save";
  const roll =
    save.value != null
      ? save.dc != null
        ? ` ${save.value} vs DC ${save.dc}`
        : ` ${save.value}`
      : save.dc != null
        ? ` against DC ${save.dc}`
        : "";
  return `${stat}${roll}: ${DEGREE_WORDS[save.degree]}${save.basic ? `, ${BASIC_WORDS[save.degree]}` : ""}.`;
}
