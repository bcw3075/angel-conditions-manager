/* Spell save results (0.12.1), pure logic: no Foundry globals, so the unit tests run it in plain Node. Reads what a spell's text
   says each degree of its save does to the creature that saved, as conditions with a value and a duration. */
import { plainText, newSaveRule } from "./dclogic.mjs";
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
/** "As failure, but ...", "The same as success": the degree a result starts from, or null (0.14.4: one rule for conditions and damage). */
const REF =
  /^(?:The effect is )?(?:the same )?as (?:a )?(critical failure|failure|critical success|success)\b(?!')[,.]?\s*(but|except|and|plus)?\b\s*/i;
export const refOf = text => {
  const m = REF.exec(String(text ?? ""));
  return m ? DEGREES[m[1].toLowerCase()] : null;
};

/** The result paragraphs of a text, in order: [[degree, its html]]. 0.14.8: PF2e's own data heads one's critical failure "Critical Success"
    again (Watery Void): after the other three, a second one is the critical failure. */
function resultParagraphs(s) {
  const all = [...s.matchAll(/<p>\s*<strong>\s*(Critical Success|Success|Failure|Critical Failure)\s*<\/strong>([\s\S]*?)<\/p>/gi)].map(m => [
    DEGREES[m[1].toLowerCase().replace(/\s+/g, " ")],
    m[2],
  ]);
  if (all.map(x => x[0]).join() === "3,2,1,3") all[3][0] = 0;
  return all;
}
/** What a text says of a degree: its own words, or, for a critical failure it says nothing of, the failure's (`fail`, by the rule). */
export const toldAt = (texts, degree) => texts[degree] ?? (degree === 0 && texts.fail ? texts[1] : null) ?? "";

/** The text of each degree's result in a spell's description, as plain words: { 3: "...", 2: ..., 1: ..., 0: ... } (a degree the
    text doesn't give is missing). PF2e writes them as paragraphs led by <strong>Critical Success</strong> and the like. Sentences
    in the body that start "On a failure," (Tempest Surge) are added to that degree. */
export function degreeTexts(html) {
  const s = String(html ?? "").replace(/&#39;|&rsquo;|\u2019/g, "'"),
    out = {};
  for (const [d, words] of resultParagraphs(s)) out[d] = plainText(words);
  /* review 3: the body's sentences only when there are no result paragraphs */
  if (Object.keys(out).length) {
    const all = bracketed(out);
    /* 0.14.8, by the rule: a critical result the text doesn't list is the plain one's (Death Umbra, Flashing Runes); never half damage */
    if (all[1] != null && all[0] == null) all.fail = true;
    if (all[2] != null && all[3] == null && !/\bhalf\b/i.test(all[2])) all[3] = all[2];
    return all;
  }
  /* 0.14.4: two such sentences one after the other are both read (the first one's full stop is the second one's start). 0.14.9: how a
     fatigue ends belongs to it (a meladaemon's "This fatigue ends when the creature drinks.") */
  const body = plainText(s.replace(/<p>\s*<strong>\s*Heightened[^<]*<\/strong>[\s\S]*?<\/p>/gi, " "));
  for (const m of body.matchAll(
    /(?<=^|[.!]\s+)(?:On a (critical failure|failure)|If the (?:target|creature) (critically )?fails(?: (?:the|its) save)?),\s*([^.]*\.(?:\s*This fatigue ends[^.]*\.)?)/gi
  )) {
    const d = m[1] ? DEGREES[m[1].toLowerCase()] : m[2] ? 0 : 1;
    out[d] = `${out[d] ? `${out[d]} ` : ""}${m[3].trim()}`;
    if (d === 1) out.fail = true; /* "On a failure" alone: a critical failure is no better */
  }
  /* 0.14.0 (A1, A2): "The creature you hit must succeed at a DC 20 Reflex save or fall Prone." is the failure's result (a critical
     failure no better); the sentence's head (who must save, and when) is the save's, not the result's */
  /* review F4: only the first such sentence, and one whose head names another moment ("If it moves", "At the start of its turn",
     "Each time") is the GM's: it is a later save, not this one's result */
  let must =
    out[1] == null
      ? /(?:^|[.!]\s+)([^.!]*?)\bmust (?:each |immediately )?(?:succeed(?: at| on)?|pass|attempt|make) an? (?:DC \d+ )?(?:basic )?(?:Fortitude|Reflex|Will) (?:save|saving throw)(?: save| saving throw)?(?: against [^,.]*?)?(?: \([^().]*\))?,? or (?:it |they )?([^.]*\.)/i.exec(
          body
        )
      : null;
  /* 0.14.2: "... must attempt a DC 37 Fortitude save to avoid becoming Sickened 1 (or Sickened 2 on a critical failure)." */
  const must2 =
    !must && out[1] == null
      ? /(?:^|[.!]\s+)([^.!]*?)\bmust (?:each |immediately )?(?:succeed (?:at|on)|attempt|make) an? (?:DC \d+ )?(?:Fortitude|Reflex|Will) (?:save|saving throw)(?: save| saving throw)?(?: against [^,.]*?)? to avoid (becoming [^.]*\.)/i.exec(
          body
        )
      : null;
  /* 0.14.7: "Any non-boggard within 30 feet becomes Frightened 1 unless they succeed at a DC 17 Will save; ..." (a boggard's Terrifying
     Croak): the same thing said the other way round */
  const unless = !must && !must2 && out[1] == null && !failingSentences(s).length ? unlessSaved(body) : null;
  if (must || must2 || unless) {
    if (!must) must = must2 ?? unless;
    const head = must[1] ?? "";
    /* 0.14.1 (part 3): with one save in the whole text, whenever that save is rolled it is this one ("When the wight damages a creature
       with its claw, the creature must succeed ..."), so the head no longer matters; with more than one, a head naming another moment
       is still the GM's (0.14.0 review F4) */
    const saves = [...s.matchAll(/@Check\[(?:type:)?(?:fortitude|reflex|will)\b/gi)].length;
    let result = `It ${must[2]
      .trim()
      .replace(/^be\b/i, "is")
      .replace(/^becoming\b/i, "becomes")
      .replace(/^(become|fall|take|gain|lose|get|suffer|drop)\b/i, v => `${v.toLowerCase()}s`)}`;
    /* 0.14.1 (part 4): "Further damage dealt by the wight increases the condition value by 1 on a failed save, to a maximum of
       drained 4." right after it belongs to this result */
    const after = body.slice(must.index + must[0].length).trim();
    const further = /^(Further [^.]*\bincreas[^.]*\.)/i.exec(after);
    if (further) result += ` ${further[1]}`;
    /* 0.14.1 (part 5): "The creature can attempt a new save at the end of each of its turns, and the DC cumulatively decreases by 1 on
       each such save." right after it (a ghoul's Paralysis) is this result's new save */
    const next = /^([^.]*\.)/.exec(further ? after.slice(further[0].length).trim() : after);
    if (next && newSaveClause(next[1])?.text === "") result += ` ${next[1]}`;
    /* review L6: a walking value's follow-up sentences ("On a failed save, the slowed condition increases by 1 ...") */
    if (WALK_START.test(result)) {
      let rest = after;
      for (let k = 0; k < 4; k++) {
        const sm = /^([^.]*\.)\s*/.exec(rest);
        if (!sm || !walkPart(sm[1], "slowed")) break;
        if (!result.includes(sm[1])) result += ` ${sm[1]}`;
        rest = rest.slice(sm[0].length);
      }
    }
    /* 0.14.2: what an already-affected creature gets instead, how the condition adds up or fades, said right after it */
    {
      let rest = after;
      for (let k = 0; k < 6; k++) {
        const sm = /^([^.]*\.)\s*/.exec(rest);
        if (!sm) break;
        const x = sm[1];
        if (result.includes(x) || alreadyOf(x) || fadeOf(x) || cumulativeOf(x) || stackOf(x)?.text === "") {
          if (!result.includes(x)) result += ` ${x}`;
          rest = rest.slice(sm[0].length);
        } else break;
      }
    }
    /* review L1 (weighed, kept): with one save in the text, a head's condition ("If the Strike hits", "If the target is already
       frightened") decides whether the save is rolled at all, so a rolled save met it; the sweep showed 70 such heads, nearly all a hit */
    /* 0.14.7: one told by "unless" is this save's only when the text has no other */
    const many = !!unless && [...body.matchAll(/\b(?:Fortitude|Reflex|Will)\b(?: \w+)? (?:saves?|saving throws?)\b/gi)].length > 1;
    out[1] =
      many || (saves !== 1 && /\b(if|each|every|whenever|when|at the (?:start|end)|after|until|while|later)\b/i.test(head))
        ? onlyIf(must[0].replace(/^[.!]\s+/, "").trim()) /* an "if" sends the whole degree to the GM */
        : result;
    out.fail = true;
  }
  /* 0.14.4 (live): the result told of whoever fails, or before "on a failed save" */
  const from = { 0: out[0] != null, 1: out[1] != null };
  for (const { degree: d, words } of failingSentences(s)) {
    if (from[d]) continue; /* that degree is told already ("On a failure, ...") */
    out[d] = `${out[d] ? `${out[d]} ` : ""}${words}`;
    if (d === 1) out.fail = true;
  }
  /* 0.14.11: "... damage (DC 38 basic Will save); on a failure, the creature also becomes Doomed 1 (Doomed 2 on a critical failure)": told
     after a semicolon, in a text with one save that says no result any other way */
  if (out[0] == null && out[1] == null && [...s.matchAll(/@Check\[(?:type:)?(?:fortitude|reflex|will)\b/gi)].length <= 1)
    for (const m of body.matchAll(/;\s+on a (critical failure|failure|failed save), ((?:it|they|the (?:target|creature))\b[^.;@]*)[.;]/gi)) {
      const d = /^critical/i.test(m[1]) ? 0 : 1;
      out[d] ??= `${m[2].replace(/^([^(]*)\)$/, "$1").trim()}.`;
      if (d === 1) out.fail = true;
    }
  /* 0.14.4: "On a critical failure, the creature is also Stunned 3.": on top of what a failure does */
  if (out[1] != null && out[0] != null && ON_TOP.test(out[0])) out[0] = `${out[1]} ${out[0]}`;
  return bracketed(out);
}
const ON_TOP = /\b(?:also|additional(?:ly)?|in addition|as well)\b/i;

/** 0.14.7: the first body sentence that puts a condition on "unless" its creature succeeds at a save, as the "must succeed" match is kept:
    [the whole, the head (who, when), the result with its verb and full stop], or null. A bracket after the save is the critical failure's. */
function unlessSaved(body) {
  const m = new RegExp(
    `(?:^|[.!]\\s+)([^.!]*?)\\b((?:is|are|becomes?|falls?|gets?|is knocked) (?:also )?(?:${COND_NAMES()})\\b[^.;!]*?),? unless (?:it|they|the (?:target|creature)s?) succeeds? (?:at|on) an? (?:DC \\d+ )?(?:Fortitude|Reflex|Will) (?:save|saving throw)(?: save)?( \\([^().]*\\))?(?=[.;])`,
    "i"
  ).exec(body);
  if (!m) return null;
  const out = [m[0], m[1], `${m[2].replace(/^are\b/i, "is")}${m[3] ?? ""}.`];
  out.index = m.index;
  return out;
}

/** A result for some creatures only: starting with "If", it goes to the GM and is never put on. */
const onlyIf = x => (/^if\b/i.test(x) ? x : `If it applies: ${x}`);
const THE_SAVE =
  "(?:(?:the|its|their|his|her|a|an|this|that|these|those) )?(?:DC \\d+ )?(?:basic )?(?:(?:Fortitude|Reflex|Will) )?(?:saves?|saving throws?)";
const PLAIN_WHO =
  /^(?:(?:an?|any|each|every|the|all|those|other|affected) )*(?:creatures?|targets?|enem(?:y|ies)|foes?|opponents?|those|they)(?: (?:in|within|caught in) the (?:area|line|cone|burst|emanation))?$/i;
/** 0.14.4 (live test: Vomit Swarm put nothing on): results a text gives in plain sentences, no result paragraphs and no "On a failure,":
    "A creature that fails its saving throw also becomes Sickened 1.", "On a failed save, they also fall Prone.", "... and is Drained 1 if
    it fails its save.", "If it fails, it is also Stupefied 1 for 1 round.": [{ degree: 1 | 0, words }]. One for some creatures only
    ("Undead targets that fail", a paragraph for undead), or in a text with several saves, starts with "If" and so goes to the GM. */
export function failingSentences(html) {
  const s = String(html ?? "");
  /* a spell's own save is only words in its text, so a check beside it is a second one */
  const asked = [...s.matchAll(/@Check\[(?:type:)?(?:fortitude|reflex|will)\b/gi)].length;
  const own = /\bbasic (?:Fortitude|Reflex|Will) sav/i.test(s.replace(/@Check\[[^\]]*\](?:\{[^}]*\})?/g, " "));
  const saves = asked && own ? asked + 1 : asked;
  const out = [];
  const body = s
    .replace(/<p>\s*<strong>\s*Heightened[^<]*<\/strong>[\s\S]*?<\/p>/gi, " ")
    /* a paragraph for one kind of creature or for an amped cantrip, or one of a list's choices: marked, so its results are the GM's */
    .replace(/<p>([\s\S]*?)<\/p>|<li>([\s\S]*?)<\/li>/gi, (all, p, li) => {
      const name = li != null ? "li" : (/^\s*<strong>\s*([^<]*?)\s*<\/strong>/i.exec(p)?.[1] ?? "");
      if (li == null && !/\b(?:creatures?|undead|living|constructs?|targets?|allies|enemies|amp(?:ed)?)\b/i.test(name)) return all;
      const t = (li ?? p).replace(/^\s*<strong>[^<]*<\/strong>/i, "").trim();
      return ` <p>ONLY ${t.replace(/([.!]\s+)(?=[A-Z@<])/g, "$1ONLY ")}</p> `;
    });
  const cond = `(?:${COND_NAMES()}|knocked)`;
  const tail = new RegExp(
    `\\b((?:is|are|becomes?|falls?|gets?) (?:also |additionally )?${cond}\\b[^,;()]*?),? (?:if (?:it|they|the (?:target|creature)s?) (critically )?fails? ${THE_SAVE}|on a (?:(critical) failure|(critically )?failed ${THE_SAVE}|failure))( \\([^)]*\\))?\\.$`,
    "i"
  );
  const who = new RegExp(
    `^(.{0,80}?) (?:that|who) (critically )?fails?(?: ${THE_SAVE})?(?: against this [a-z]+)? ((?:also |additionally )?[a-z']+ .*)$`,
    "i"
  );
  const lead = new RegExp(
    `^(?:On a (?:(critical) failure|(critically )?failed ${THE_SAVE}|failure)|If (?:it|they|the (?:target|creature)|an? (?:target|creature)) (critically )?fails?(?: ${THE_SAVE})?), (.*)$`,
    "i"
  );
  /* "(DC 20 Reflex save; on a critical failure, the creature is also Drained 1)": a sentence of its own */
  const text = plainText(body).replace(
    /\(([^();]*\bsav[^();]*); (on a (?:critical )?failure,? )([^()]*(?:\([^()]*\))?[^()]*)\)\.?/gi,
    (_, save, on, rest) => `(${save}). ${on.charAt(0).toUpperCase()}${on.slice(1).replace(/,? $/, ", ")}${rest}.`
  );
  for (const raw of text.split(/(?<=[.!])\s+/)) {
    const only = /^ONLY /.test(raw);
    const x = raw
      .replace(/^(?:ONLY )+/, "")
      .replace(/^(?:Additionally|In addition|Furthermore|However),? /i, "")
      .trim();
    if (!/\bfail(?:s|ed|ure)?\b/i.test(x) || !new RegExp(`\\b${cond}\\b`, "i").test(x)) continue;
    let degree,
      words,
      whom = null;
    let m = who.exec(x);
    if (m) {
      degree = m[2] ? 0 : 1;
      whom = m[1];
      words = `It ${m[3]}`;
    } else if ((m = lead.exec(x))) {
      degree = m[1] || m[2] || m[3] ? 0 : 1;
      words = m[4].replace(
        /^(?:they|the (?:creature|target)s?|an? (?:creature|target)|(?:creatures|targets|enemies)) (?!that\b|who\b|in\b|with\b)/i,
        "It "
      );
      words = words.charAt(0).toUpperCase() + words.slice(1);
    } else if ((m = tail.exec(x))) {
      degree = m[2] || m[3] || m[4] ? 0 : 1;
      const before = x.slice(0, m.index).trim();
      words =
        /\b(?:if|unless)\b/i.test(m[1]) || /\b(?:you|ally|allies)$/i.test(before) || /\bthat (?:are|is)\b/i.test(x)
          ? onlyIf(x)
          : `It ${m[1]}${m[5] ?? ""}.`;
    } else continue;
    /* "that critically fails and is within 120 feet", "that fails while clumsy 4", "or fails while already clumsy 2": some of them */
    if (/^(?:It )?(?:and|or|but|while|when|if|in|within|with|on|at|by|whose)\b/i.test(words)) words = onlyIf(x);
    words = words
      .replace(/^It's /i, "It is ")
      .replace(/^(It \w+) additionally /i, "$1 also ")
      .replace(
        /[,;] and (?:those|creatures|targets|enemies|any) (?:that|who) critically fail(?: the save)?,? /i,
        ", and on a critical failure they "
      )
      .replace(/\bon a critically failed (?:save|saving throw)\b/gi, "on a critical failure")
      .replace(/^It (also )?(are|become|fall|take|gain|get|have|suffer|drop)\b/i, (_, also, v) => {
        const one = { are: "is", have: "has" }[v.toLowerCase()] ?? `${v.toLowerCase()}s`;
        return `It ${also ?? ""}${one}`;
      })
      .replace(
        /^It (.*?) (and|or) (are|become|fall|take|gain)\b/i,
        (_, a, and, v) => `It ${a} ${and} ${v.toLowerCase() === "are" ? "is" : `${v.toLowerCase()}s`}`
      );
    if (only || saves > 1 || (whom != null && !PLAIN_WHO.test(whom.trim()))) words = onlyIf(x);
    if (!out.some(o => o.degree === degree && o.words === words)) out.push({ degree, words });
  }
  /* the same condition told twice for one degree: versions of it (by the actions spent), so which one is the GM's to say */
  const named = o =>
    (o.words.match(new RegExp(`\\b(?:${COND_NAMES()})\\b(?!\\s*(?:\\d+ )?on a critical)`, "gi")) ?? []).map(x => x.toLowerCase());
  for (const o of out)
    if (!/^If /.test(o.words) && out.some(x => x !== o && x.degree === o.degree && named(x).some(c => named(o).includes(c))))
      o.twice = true;
  return out.map(({ degree, words, twice }) => ({ degree, words: twice ? `If this version of it was used: ${words}` : words }));
}

/** 0.14.10 (TF-25): whom or what a creature is fascinated by, right before how long. */
const BY_WHOM = /\b(fascinated) (?:by|with) (?:(?:the|an?|its|their|your) )?[a-z][a-z' -]{0,40}?(?= (?:for (?:\d|one|two|three|four|five|six|ten|an? )|until (?:the )?(?:start|end) of ))/gi;

/** 0.14.4: a failure's words with the critical failure's in the same sentence, no bracket: "is Sickened 3, and on a critical failure the
    creature is also Blinded for 1 minute", "Drained 1, and Paralyzed for 1 round on a critical failure": { fail, crit } or null (then
    the words stay, and the reader leaves them to the GM). */
function critClause(sentence) {
  const s = String(sentence ?? ""),
    names = COND_NAMES();
  const lead = /^(.*?)[,;]\s*(?:(?:and|but) )?on a critical failure,?\s+(.*)$/i.exec(s);
  if (lead) {
    const slugs = [...lead[1].matchAll(new RegExp(`\\b(?:${names})\\b`, "gi"))].map(x => x[0].toLowerCase());
    const again = slugs.some(x =>
      lead[2].toLowerCase().includes(x)
    ); /* "... for 1 round, and on a critical failure they are dazzled for 2 rounds" */
    const add = lead[2].charAt(0).toUpperCase() + lead[2].slice(1);
    return ON_TOP.test(lead[2]) || again ? { fail: `${lead[1]}.`, crit: `${lead[1]}. ${add}` } : { fail: `${lead[1]}.`, crit: s };
  }
  const tail = new RegExp(
    `^(.*?),?\\s+and\\s+((?:(?:is|becomes?) )?(?:${names})(?: \\d+)?(?: for (?:${NUMS}) ${UNIT})?) on a critical failure\\.$`,
    "i"
  ).exec(s);
  return tail ? { fail: `${tail[1]}.`, crit: `${tail[1]}. It is ${tail[2].replace(/^(?:is|becomes?) /i, "")}.` } : null;
}

/** 0.14.1 (part 3): a failure with a bracket for the critical failure, and no critical failure of its own (a result paragraph or a
    body sentence alike) */
function bracketed(out) {
  if (out[1] != null && out[0] == null) {
    /* review L4: only the first sentence's bracket (a walking save's "(or 2 on a critical failure)" later on is its own) */
    const t = out[1],
      cut = /^[^.]*\.(?=\s|$)/.exec(t)?.[0] ?? t;
    const b = critBracket(cut) ?? critClause(cut);
    if (b) {
      const tail = t.slice(cut.length);
      out[1] = b.fail + tail;
      out[0] = b.crit + tail;
      out.split = true;
    }
  }
  return out;
}

const NUMS = "\\d+|one|two|three|four|five|six|ten|a|an";
const UNIT = "(?:round|minute|hour|day)s?";
const COND_NAMES = () => RESULT_CONDITIONS.map(x => x.replace(/-/g, "[- ]")).join("|");
/** 0.14.1 (part 3): a failure's words with a bracket for the critical failure ("or become Frightened 1 (Frightened 2 on a critical
    failure)", "(or Stunned 4 on a critical failure)", "(2 rounds on a critical failure)", "(on a critical failure, 2 rounds)", ", or
    Sickened 2 on a critical failure,", "(or permanently on a critical failure)", "(and Stunned 1 on a critical failure)"): { fail, crit }.
    A bracket this can't place keeps the critical failure as written, so the reader leaves that degree to the GM. null with no bracket. */
export function critBracket(text) {
  const t = String(text ?? "");
  const m =
    /\s*\(\s*(?:or\s+)?([^()]*?)\s+on a critical failure\s*\)|\s*\(\s*on a critical failure,\s*([^()]*?)\s*\)|,\s*or\s+([A-Za-z-]+\s+\d+)\s+on a critical failure(?=\s*[,.;])/i.exec(
      t
    );
  if (!m) return null;
  const inner = (m[1] ?? m[2] ?? m[3] ?? "").trim();
  const fail = (t.slice(0, m.index) + t.slice(m.index + m[0].length))
    .replace(/\s+([,.;])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
  const before = t.slice(0, m.index),
    rest = t.slice(m.index + m[0].length);
  let crit = null;
  const cond = new RegExp(`^(${COND_NAMES()})(?:\\s+(\\d+))?(?:\\s+((?:for (?:${NUMS}) ${UNIT})|until [^,.;]*))?$`, "i").exec(inner);
  const dur = new RegExp(`^(?:for )?((?:${NUMS}) ${UNIT})$`, "i").exec(inner);
  const lastOf = (re, str) => {
    let last = null;
    for (const x of str.matchAll(re)) last = x;
    return last;
  };
  if (cond) {
    const slug = cond[1].toLowerCase().replace(/ /g, "[- ]");
    const at = lastOf(
      new RegExp(`\\b${slug}(?:\\s+\\d+)?${cond[3] ? `(?:\\s+(?:for (?:${NUMS}) ${UNIT}|until [^,.;(]*))?` : ""}`, "gi"),
      before
    );
    if (at) crit = before.slice(0, at.index) + inner + before.slice(at.index + at[0].length) + rest;
  } else if (dur) {
    const at = lastOf(new RegExp(`\\bfor (?:${NUMS}) ${UNIT}`, "gi"), before);
    if (at) crit = before.slice(0, at.index) + `for ${dur[1]}` + before.slice(at.index + at[0].length) + rest;
  } else if (/^permanently$/i.test(inner)) {
    const at = lastOf(new RegExp(`\\bfor (?:${NUMS}) ${UNIT}`, "gi"), before);
    crit = at ? before.slice(0, at.index) + "permanently" + before.slice(at.index + at[0].length) + rest : null;
  } else if (/^and\s/i.test(inner) && new RegExp(`^and (${COND_NAMES()})(?:\\s+\\d+)?$`, "i").test(inner)) {
    /* "It is Sickened 1 (and Stunned 1 on a critical failure)." */
    crit = `${before} ${inner}${rest}`;
  } else if (new RegExp(`^(?:plus|and) (${COND_NAMES()})(?:\\s+\\d+)? (?:for )?as long as (?:it|they)(?:'s|'re| is| are) (?:${COND_NAMES()})$`, "i").test(inner)) {
    /* 0.14.7: a stench's "(plus Slowed 1 as long as it's sickened on a critical failure)": on top, for as long as the other one lasts */
    crit = `${before.trim()} ${inner.replace(/^plus/i, "and")}${rest}`;
  }
  if (crit == null) crit = t; /* the bracket stays: the reader leaves the critical failure to the GM */
  return {
    fail,
    crit: crit
      .replace(/\s+([,.;])/g, "$1")
      .replace(/\s{2,}/g, " ")
      .trim(),
  };
}

/** Each degree's own HTML (0.13.7): the paragraph after <strong>Critical Success</strong> and the like, unconverted, so the Foundry side can
    enrich it with the spell's roll data and read its inline damage rolls. Only result paragraphs (a body sentence's damage stays the GM's). */
export function degreeHtml(html) {
  return Object.fromEntries(resultParagraphs(String(html ?? "")));
}

/** The damage a degree deals by itself, from its inline rolls (0.13.7): what the Runner hands over for a save spell that isn't a basic
    save (Phantasmal Killer). null when the degree has none or its damage hangs on something this doesn't read ("if", "unless",
    another check, half or double of something): then the GM rolls it. formulas: the inline rolls' formulas, as the enriched text gives. */
export function degreeDamageOf(words, formulas = []) {
  const t = String(words ?? "");
  if (!formulas.length) return null;
  if (/\b(if|unless|when|whenever|instead|half|double|additional|extra|increases?)\b|\bsave\b|\bcheck\b/i.test(t)) return null;
  /* 0.14.4: healing, a choice of two ("4d10 vitality or 4d10 void damage"), an item's, or one that comes again and again is the GM's */
  if (formulas.some(f => /\bhealing\b/i.test(f))) return null;
  if (/d\d+[^.,;]{0,45}\bor\b[^.,;]{0,12}d\d/i.test(t)) return null;
  if (/\b(?:items?|objects?|armor|weapons?|shields?) (?:takes?|loses?)\b|\bloses?\b[^.]*\bHit Points\b/i.test(t)) return null;
  if (/\b(?:any|each|every) time\b(?! of)|\bfor (?:each|every)\b|\bper\b/i.test(t)) return null;
  return { formulas: [...formulas] };
}

/** The inline damage rolls of a paragraph, as written ("2d6[fire]"), brackets of their own and all. */
function inlineDamage(html) {
  const s = String(html ?? ""),
    out = [];
  for (let at = s.indexOf("@Damage["); at >= 0; at = s.indexOf("@Damage[", at + 8)) {
    let depth = 0,
      j = at + 7;
    for (; j < s.length; j++) {
      if (s[j] === "[") depth++;
      else if (s[j] === "]" && --depth === 0) break;
    }
    out.push(s.slice(at + 8, j).split("|")[0]);
  }
  return out;
}
const damageTypes = html =>
  new Set(
    inlineDamage(html).flatMap(f =>
      [...f.matchAll(/\[([^\]]*)\]/g)].map(m =>
        m[1]
          .split(",")
          .map(x => x.trim())
          .sort()
          .join(",")
      )
    )
  );

/** 0.14.4: the damage a degree deals, the degree it starts from counted in ("As failure, but the creature is Drained 2" deals the failure's
    damage): { html: [the paragraphs whose inline rolls it is] }, { gm: true } when that can't be told ("but double damage"), or null when
    there is none. Its own damage comes on top with "also", "and" or "plus"; with "but" it takes the place of the same kind of damage
    ("As failure, but 4d8 poison damage"). */
export function damagePlan(html, degree, from = []) {
  const para = degreeHtml(html)[degree],
    words = degreeTexts(html)[degree] ?? "";
  if (para == null) return !degree && degreeHtml(html)[1] != null && degreeTexts(html).fail ? damagePlan(html, 1, [...from, 0]) : null;
  const formulas = inlineDamage(para),
    ref = refOf(words);
  if (ref == null) return !formulas.length ? null : degreeDamageOf(words, formulas) ? { html: [para] } : { gm: true };
  if (ref === degree || from.includes(ref)) return formulas.length ? { gm: true } : null;
  const base = damagePlan(html, ref, [...from, degree]),
    m = REF.exec(words),
    own = words.slice(m[0].length);
  if (formulas.length && !degreeDamageOf(own, formulas)) return { gm: true };
  if (!base) return formulas.length ? { html: [para] } : null;
  if (!formulas.length) return base.gm || /\b(?:damage|double|half)\b/i.test(own) ? { gm: true } : base;
  const said = own.split(/(?<=[.!])\s+/).find(x => /\bdamage\b|d\d/i.test(x)) ?? own,
    lead = said.slice(0, Math.max(0, said.search(/[\dX(]/)));
  if (/^(?:and|plus)$/i.test(m[2] ?? "") || /\b(?:also|plus|in addition)\b/i.test(lead))
    return base.gm ? base : { html: [...base.html, para] };
  const mine = damageTypes(para);
  return [...damageTypes(degreeHtml(html)[ref])].every(t => mine.has(t)) ? { html: [para] } : { gm: true };
}

/** 0.14.7: what a failed save adds that no result paragraph tells, from a text's plain sentences: "Creatures that fail the save also take
    1d4 persistent fire damage" (a fire scamp's breath), "A creature that fails its save is also pushed back 10 feet", "On a critical
    failure, the creature also takes ...". For the degree rolled: { html: [the paragraphs whose inline rolls it is], left: words nothing
    here does }, with gm: true when its damage hangs on more than the save; null when there is nothing. A sentence that names a condition
    is the reader's (degreeTexts), so only its damage is taken from here. The dice said before the save (a breath's own) are never in it. */
export function extraPlan(html, degree) {
  if (degree !== 0 && degree !== 1 && degree !== 2) return null;
  const s = String(html ?? "").replace(/&#39;|&rsquo;|\u2019/g, "'");
  if (Object.keys(degreeHtml(s)).length) return null;
  const out = { html: [], left: "" },
    left = withDamage(s);
  if (degree === 2) return left.length ? { html: [], left: left.join("; ") } : null;
  /* 0.14.11: "takes 1d4 fire damage and 1 persistent fire damage (the persistent fire damage is negated on a successful save)" (Earth's
     Bile): part of the basic save's damage, so a critical failure doubles it */
  const kept = [...s.matchAll(/(@Damage\[[^[\]]*\[persistent\b[^\]]*\]\](?:\{[^}]*\})?)[^@.]*\((?:the )?persistent (?:[a-z]+ )?damage is negated on a successful save\)/gi)];
  if (kept.length) {
    out.html.push(...kept.map(m => `<p>${m[1]}</p>`));
    if (degree === 0) out.times = 2;
  }
  const texts = degreeTexts(s),
    told = toldAt(texts, degree) || null;
  /* sentences of the markup itself: a full stop inside a link's brackets ends none */
  const flat = s.replace(/<p>\s*<strong>\s*Heightened[^<]*<\/strong>[\s\S]*?<\/p>/gi, " ").replace(/<\/?(?:p|li|ul|ol|hr|br)\b[^>]*>/gi, "\n");
  /* 0.14.11: "with a basic Reflex save; on a critical failure, the creature also takes ..." (Caustic Blast) starts its own sentence */
  for (const raw of flat.split(/\n+|(?<=[.!])\s+(?=[A-Z<@])|;\s+(?=on a (?:critical )?fail)/i)) {
    const x = plainText(raw).trim();
    const m = FAIL_WHO.exec(x) ?? FAIL_LEAD.exec(x);
    if (!m) continue;
    const crit = !!(m.groups.crit ?? m.groups.crit2);
    if (crit && degree !== 0) continue;
    const whole = m.groups.what;
    let words = whole,
      rolls = raw.slice(raw.search(/\bfail/i));
    if (m.groups.who != null && !PLAIN_WHO.test(m.groups.who.trim())) {
      if (inlineDamage(rolls).length) left.push(x);
      continue;
    }
    /* "(double on a critical failure)", "(2d4 bleed on a critical failure)" */
    const b = /\s*\(([^()]*(?:\([^()]*\)[^()]*)*) on a critical failure\)/i.exec(words);
    let gm = false;
    if (b) {
      const at = rolls.search(/\((?=[^()]*(?:\([^()]*\)[^()]*)*on a critical failure\))/i),
        inner = at < 0 ? "" : rolls.slice(at, rolls.indexOf("on a critical failure", at));
      words = words.slice(0, b.index) + words.slice(b.index + b[0].length);
      if (degree === 1) rolls = at < 0 ? rolls : rolls.slice(0, at);
      else if (inlineDamage(inner).length) rolls = inner;
      else gm = true;
    }
    const names = conditionsIn(words).length > 0,
      formulas = inlineDamage(rolls);
    if (formulas.length) {
      if (gm || /\b(?:start|end|begins?|starts?|ends?|until|while|turns?|each|every)\b/i.test(words) || !EXTRA_DAMAGE.test(words) || !degreeDamageOf(words, formulas))
        out.gm = true;
      else out.html.push(`<p>${rolls.replace(/^fail\w*/i, "")}</p>`);
    }
    if (names && told != null) continue; /* its other words are the degree's own */
    if (gm && !formulas.length) words = whole; /* "pushed 5 feet (or 10 feet on a critical failure)": all of it, no number picked */
    const rest = formulas.length && !out.gm ? words.replace(EXTRA_DAMAGE, "").replace(/^\s*(?:,|and\b)+\s*/i, "") : words;
    if (/[a-z]{3}/i.test(rest.replace(/^(?:it|they|the (?:creature|target)s?)\b/i, ""))) left.push(rest.trim().replace(/\.$/, ""));
  }
  if (!out.html.length && !out.gm && !left.length) return null;
  if (out.gm) out.html = [];
  const plain = x => x.replace(/\s*\([^()]*\)/g, "");
  out.left = left.filter((x, i) => left.findIndex(y => plain(y) === plain(x)) === i).join("; ");
  return out;
}
/** What comes with the damage of a basic save, whatever the save's result short of a critical success (0.14.11): "(DC 20 basic Reflex) plus
    centipede swarm venom", "and is exposed to pyrexic malaria", "A creature that takes any damage ... is drained 1 until ...", "any
    creature with the frightened condition takes additional sonic damage ...". Words for the GM. */
const withDamage = html => {
  const t = plainText(String(html).replace(/<\/?(?:p|li|ul|ol|hr|br)\b[^>]*>/gi, "\n")).replace(/\s+/g, " "),
    out = [];
  const plus = /\bsave\)? (?:(plus [a-z][^.;]{2,80})|and ((?:is|are) (?:also )?exposed to [^.;]{3,80}))[.;]/i.exec(t);
  if (plus && !/\d/.test(plus[1] ?? "")) out.push((plus[1] ?? plus[2]).trim());
  for (const s of t.split(/(?<=[.;])\s+/)) {
    const m =
      /^(?:a|any|each|the) (?:creature|target)s? (?:that|who) takes? (?:any )?damage\b(?! equal)[^.;]*? (?:(?:is|are|becomes?|must|can't|falls?) .+)$/i.exec(s) ??
      /\bany creature with the [a-z-]+ condition takes additional .+$/i.exec(s);
    if (m && !/\bfail/i.test(m[0])) out.push(m[0].replace(/[.;]$/, "")); /* "and fails the saving throw": a result's own words */
  }
  return out;
};
/** What else a text gives a creature while it has one of these conditions from it (0.14.11): "While a creature is frightened by this ability, it is
    off-guard to the gorilla." Words for the GM; a hold on the condition itself is lowering's (readLocks). */
export function whileIt(html, slugs) {
  if (!slugs?.length) return [];
  const t = plainText(String(html ?? "").replace(/<\/?(?:p|li|ul|ol|hr|br)\b[^>]*>/gi, " \n ")),
    has = `\\b(?:${slugs.join("|")})\\b`,
    whiles = new RegExp(`^(?:While|As long as) (?:a|an|the|it|they|creatures?|targets?)\\b[^,.]{0,60}?${has}[^,.]{0,60}, .+`, "i"),
    whos = new RegExp(`^A creature ${has} (?:by|in|from) (?:this|the|your)\\b[^.]*? (?!(?:doesn't need|doesn't attempt)\\b).+`, "i");
  return t
    .split(/\n|(?<=[.;])\s+/)
    .map(s => s.replace(/\s+/g, " ").trim())
    .filter(s => (whiles.test(s) || whos.test(s)) && !/\bcan't (?:be )?(?:reduce|decrease|recover)|\bbelow\b|\b(?:new|additional) sav/i.test(s))
    .map(s => s.replace(/[.;]$/, ""));
}
const FAIL_WHO = new RegExp(
  `^(?<who>.{0,80}?) (?:that|who) (?<crit>critically )?fails?(?: ${THE_SAVE})?(?: against this [a-z]+)?,? (?<what>(?:also |additionally )?[a-z']+ .*)$`,
  "i"
);
const FAIL_LEAD = new RegExp(
  `^(?:On a (?:(?<crit>critical) failure|(?<crit2>critically )?failed ${THE_SAVE}|failure)), (?<what>.*)$`,
  "i"
);
const EXTRA_DAMAGE = new RegExp(
  "^(?:(?:the|an?) (?:creature|target)s? |it |they |creatures |targets )?(?:also |additionally )?(?:catch(?:es)? fire,? |(?:is|are) covered in burning oil and )?(?:takes?|taking) " +
    "(?:\\((?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))*\\)(?:d\\d+)?(?= )|(?:\\(.*?\\)d|\\S*?)?\\d+(?:d\\d+)?)(?:\\s*[+-]\\s*\\d+)?(?:\\s+(?:persistent|acid|bludgeoning|cold|electricity|fire|force|mental|piercing|poison|slashing|sonic|spirit|vitality|void|bleed|precision|splash))*(?:\\s+damage)?",
  "i"
);

/** 0.14.7: the share of the damage in a text's body that a degree deals ("takes half damage", "takes full damage and ..."): 0.5, 1 or 2,
    0 when it says none, or null when it doesn't say. That damage is the caller's to roll (the Runner's, or the card's). */
const UNAFFECTED = /^\W*(?:(?:the|an?|each) \w+|it|they) (?:is|are) unaffected\b/i;
export function baseShare(html, degree, from = []) {
  const words = degreeTexts(html)[degree];
  if (words == null) return null;
  const ref = refOf(words);
  const own = ref == null ? words : words.slice(REF.exec(words)[0].length);
  const m = /\btakes? (half|full|double|no)(?: (?:the|its|normal|initial))?(?: [a-z]+)? damage\b/i.exec(own) ?? /\b(half|double) damage\b/i.exec(own);
  if (m) return { half: 0.5, full: 1, double: 2, no: 0 }[m[1].toLowerCase()];
  if (UNAFFECTED.test(own)) return 0;
  return ref == null || ref === degree || from.includes(ref) ? null : baseShare(html, ref, [...from, degree]);
}

const SAVE_NAME = "(Fortitude|Reflex|Will)";
/** 0.14.4: the save a text's results belong to: the spell's own (main), else the one its result paragraphs or its "must succeed ... or"
    sentence follow, else the first in it. */
function resultSave(html, main) {
  if (main) return String(main).toLowerCase();
  const s = String(html ?? ""),
    at = s.search(/<p>\s*<strong>\s*(?:Critical Success|Success|Failure|Critical Failure)\s*<\/strong>/i);
  const t = plainText(at >= 0 ? s.slice(0, at) : s);
  const saves = [...t.matchAll(new RegExp(`\\b${SAVE_NAME}\\b(?= sav)`, "g"))].filter(
    /* "may Grab an Edge with a DC 28 Reflex save" is a way out, not the save the results are for */
    /* and "a +1 status bonus to Fortitude saves" is no save at all (0.14.4) */
    m => !/\b(?:may|can|bonus|penalty)\b/i.test(t.slice(t.lastIndexOf(". ", m.index) + 1, m.index))
  );
  let pick = null;
  if (at >= 0) pick = saves.at(-1);
  else {
    const must = new RegExp(
      `\\bmust (?:succeed (?:at|on)|pass|attempt) an? (?:DC \\d+ )?(?:basic )?${SAVE_NAME} sav[^.]*?(?: or | to avoid becoming )`,
      "i"
    ).exec(t);
    const on = t.search(/(?:^|[.!;]\s+)(?:On a (?:critical )?failure|If the (?:target|creature) (?:critically )?fails)\b/i);
    if (on >= 0) pick = saves.filter(m => m.index < on).at(-1);
    else if (must) return must[1].toLowerCase();
  }
  return (pick ?? saves[0])?.[1].toLowerCase() ?? null;
}

/** 0.14.4: a text's sets of results, each with the save asked for last before it: [{ kind, at: [[start, end] of its paragraphs] }]. A save with
    its own "or" ("must succeed at a Fortitude save or be paralyzed"), a basic one, a way out or a bonus is none of theirs. */
function resultBlocks(html) {
  const s = String(html ?? ""),
    out = [];
  let end = 0,
    last = 9;
  for (const m of s.matchAll(/<p>\s*<strong>\s*(Critical Success|Success|Failure|Critical Failure)\s*<\/strong>[\s\S]*?<\/p>/gi)) {
    const d = DEGREES[m[1].toLowerCase()];
    if (!out.length || d >= last) {
      const asked = plainText(s.slice(end, m.index))
        .split(/(?<=[.!])\s+/)
        .filter(x => !/\b(?:may|can|bonus|penalty)\b|\bmust succeed\b[^.]*\bor\b/i.test(x))
        .flatMap(x => [...x.matchAll(new RegExp(`(?<!\\bbasic )\\b${SAVE_NAME}\\b(?= sav)`, "gi"))].map(y => y[1].toLowerCase()));
      if (!out.length || asked.length) out.push({ kind: asked.at(-1) ?? null, at: [] });
    }
    out.at(-1).at.push([m.index, m.index + m[0].length]);
    last = d;
    end = m.index + m[0].length;
  }
  return out;
}

/** 0.14.4: the results a save of this kind has in a text whose results aren't (all) its main save's: { html (the text without the other
    save's results) }, { none: true } for a main save whose results are another save's (Grisly Growths: the Fortitude save is its damage's,
    the results its Will save's), { two: true } when the same kind has two sets (Pyrotechnics), or null: nothing special about it. */
export function resultsFor(stat, html, main = null) {
  const kind = String(stat ?? "").toLowerCase(),
    own = main ? String(main).toLowerCase() : null,
    blocks = resultBlocks(html);
  if (blocks.length < 2) {
    const its = blocks[0]?.kind;
    if (!its || !own || its === own) return null;
    return kind === its ? { html } : kind === own ? { none: true } : null;
  }
  const mine = blocks.filter(b => b.kind === kind);
  if (mine.length > 1) return { two: true };
  if (!mine.length) return null;
  let out = String(html);
  for (const [a, b] of blocks
    .filter(x => x !== mine[0])
    .flatMap(x => x.at)
    .sort((x, y) => y[0] - x[0]))
    out = out.slice(0, a) + out.slice(b);
  return { html: out };
}

/** 0.14.4: is a save of this kind another one than the save the results are for (Phantasmal Killer's Fortitude save after its Will save)?
    { main, text (the sentence that asks for it) }, or null: the same save, one the text lets the creature choose ("a Fortitude or Will
    save"), or a kind the text never asks for (something else let the creature use it). */
export function otherSave(stat, html, main = null) {
  const kind = String(stat ?? "").toLowerCase();
  if (!["fortitude", "reflex", "will"].includes(kind)) return null;
  const own = resultSave(html, main);
  if (!own || own === kind) return null;
  const t = plainText(html);
  const both = (a, b) => `\\b${a}\\b[^.]{0,25}\\bor\\b[^.]{0,14}\\b${b}\\b`;
  if (
    new RegExp(
      `${both(own, kind)}|${both(kind, own)}|\\b${kind}\\b[^.]*\\binstead of [^.]{0,14}\\b${own}\\b|\\bchang\\w+ (?:the|its) sav\\w+ [^.]{0,14}\\b${kind}\\b`,
      "i"
    ).test(t)
  )
    return null;
  const asks = new RegExp(
    `\\bDC \\d+ ${kind} sav|\\b(?:attempts?|succeeds? (?:at|on)|makes?|rolls?|fails?|passe?s?|with|successful) (?:an? |the |their |its )?(?:new |additional |second |basic |successful )*${kind} sav`,
    "i"
  );
  /* Searing Rain: its data says Fortitude, its text "a basic Reflex save" and nothing of Fortitude: the text's save is its own */
  if (main && new RegExp(`\\bbasic ${kind} sav`, "i").test(t) && !new RegExp(`\\b${own}\\b`, "i").test(t)) return null;
  const checked = new RegExp(`@Check\\[(?:type:)?${kind}\\b`, "i").test(String(html ?? ""));
  const text =
    t.split(/(?<=[.!])\s+/).find(x => asks.test(x)) ??
    (checked ? t.split(/(?<=[.!])\s+/).find(x => new RegExp(`\\b${kind}\\b`, "i").test(x)) : null);
  return text || checked ? { main: own, text: (text ?? "").replace(/\bsave save\b/g, "save") } : null;
}

/** 0.14.1 (part 1): "or until it Escapes (DC 26)", "until it Escapes", "unless it Escapes (the vine's Escape DC is equal to your spell DC)",
    "(Escape DC 28)", "with an Escape DC of 24" after a condition: { text (the sentence without it), at (where it was), dc (a number, or
    "save": the DC of the save just rolled), other (another way out in the same clause: "or destroys the vine", "or until the cage is
    destroyed"; the spell ending is not one) } or null. */
export function escapeOf(sentence) {
  const t = String(sentence ?? "");
  const DCP =
    "(?:\\s*\\((?:the (?:[\\w']+(?: [\\w']+)*? )?)?(?:Escape )?DC (?:is )?(?:(\\d+)|(?:equal to )?your (?:spell|class) DC(?:[^)]*)?)\\)|\\s+with an? Escape DC (?:of (\\d+)|equal to your (?:spell|class) DC)|\\s+against your (?:spell|class) DC)?";
  const re = new RegExp(
    `,?\\s*(?:or |and )?(?:until|unless) (?:it|they|the (?:target|creature)) Escapes?(?: (?:from |the )[^(,.;]*?(?=\\s*(?:\\(|,|\\.|;| or |$)))?${DCP}(?:,? whichever comes first)?|\\s*\\(Escape DC (\\d+)\\)|\\s+with an? Escape DC of (\\d+)`,
    "i"
  );
  const m = re.exec(t);
  if (!m) return null;
  const n = m[1] ?? m[2] ?? m[3] ?? m[4];
  let end = m.index + m[0].length,
    other = null;
  const tail = t.slice(end);
  const spellEnds = /^,?\s*or (?:until )?the spell ends/i.exec(tail);
  if (spellEnds) end += spellEnds[0].length;
  else {
    const o = /^,?\s*or (?!until the (?:start|end))([^.;]*?)(?=,? at which point|[.;]|$)/i.exec(tail);
    if (o) {
      other = o[1].trim();
      end += o[0].length;
    }
  }
  return {
    text: `${t.slice(0, m.index)} ${t.slice(end)}`
      .replace(/\s{2,}/g, " ")
      .replace(/\s+([,.;])/g, "$1")
      .trim(),
    at: m.index,
    dc: n ? Number(n) : "save",
    other,
  }; /* review L5: joined with a space ("immobilized" and what follows) */
}

/** 0.14.1 (part 1): a sentence that lets the creature Escape what the result gave ("It can attempt to Escape (the DC is your spell DC).",
    "The creature can attempt to Escape against your spell DC to remove the restrained condition."): { dc, slug } or null. */
export function escapeSentence(sentence) {
  const m =
    /^(?:it|they|the (?:target|creature)) can (?:attempt|try) to Escape(?: from [^(.]*?)?(?:\s*\((?:the )?(?:Escape )?DC (?:is )?(?:(\d+)|(?:equal to )?your (?:spell|class) DC)\)|\s+against your (?:spell|class) DC)?(?: to (?:remove|end) (?:its|the) ([a-z-]+) condition)?\.?$/i.exec(
      String(sentence ?? "").trim()
    );
  return m ? { dc: m[1] ? Number(m[1]) : "save", slug: m[2] ? m[2].toLowerCase() : null } : null;
}

/** 0.14.1 (part 5): a new save at the end of the creature's turns in a result's sentence ("It can attempt a new save at the end of each of
    its turns, and the DC cumulatively decreases by 1 on each attempt.", "... but can attempt a DC 25 Will save at the end of each of its
    turns to end the effect", "At the end of each of its turns, it can attempt a new Will save to reduce the remaining duration by 1 round,
    or end it entirely on a critical success."): { text (the sentence without it), how ("end" | "duration"), dcDrop } or null. */
export function newSaveClause(sentence) {
  const t = String(sentence ?? "");
  const SAVE = "(?:a new |a |another )(?:DC \\d+ )?(?:(?:Fortitude|Reflex|Will) )?(?:save|saving throw)(?: save)?";
  const a = new RegExp(
    `,?\\s*(?:(?:but|and) )?(?:(?:it|they|the (?:target|creature)) )?(?:can )?(?:attempt|attempts|try|tries|roll|rolls) ${SAVE} at the end of (?:each of )?(?:its|their) turns?(?:,? (?:to end (?:the|this|that) (?:effect|condition|[a-z-]+ condition)(?: early)?|,? ?ending (?:the|this) effect (?:on a success|if it succeeds))|;? on a success, (?:the (?:effect|condition)|it) ends)?(?:,? and the DC (?:cumulatively )?(?:decreases|is reduced|drops) by (\\d+) (?:on|after|with) each (?:such )?(?:attempt|save|saving throw))?`,
    "i"
  );
  const b = new RegExp(
    `^At the end of each of its turns, (?:it|the target|the creature) can attempt ${SAVE} to reduce the remaining duration by 1 round,? or end it entirely on a critical success\\.?$`,
    "i"
  );
  if (b.test(t.trim())) return { text: "", how: "duration", dcDrop: 0 };
  /* 0.14.4: "At the end of each of its turns, it can attempt a new DC 41 Will save to end this effect early." */
  const c = new RegExp(
    `^At the end of (?:each of )?(?:its|their) turns?, (?:it|they|the (?:target|creature)) can attempt ${SAVE} to end (?:the|this|that) (?:effect|condition|[a-z-]+ condition)(?: early)?\\.?$`,
    "i"
  );
  if (c.test(t.trim())) return { text: "", how: "end", dcDrop: 0 };
  const m = a.exec(t);
  if (!m) return null;
  /* review L3: "must attempt a Will save at the end of each of its turns, taking 2d6 ..." is another save, not a way out: only "can" /
     "may" or a stated purpose ("to end the effect", "ending the effect if it succeeds") is a new save */
  if (/\bmust\s*$/i.test(t.slice(0, m.index)) || /\bmust\b/i.test(m[0])) return null;
  if (!/\b(?:can|may)\b/i.test(m[0]) && !/\b(?:to end|ending|ends)\b/i.test(m[0])) return null;
  const rest = (t.slice(0, m.index) + t.slice(m.index + m[0].length)).trim();
  /* the whole sentence was the clause ("It can attempt a new save ..."): nothing left but its subject */
  return { text: /^[.!]?$/.test(rest) ? "" : rest, how: "end", dcDrop: m[1] ? Number(m[1]) : 0 };
}

/** 0.14.1 (part 6): a result whose value walks with a save at the end of each turn (Petrify, Flesh to Stone, Lignify, Glacial Heart):
    the start clause "and must attempt a Fortitude save at the end of each of its turns[; this ongoing save has the incapacitation trait]". */
const WALK_START =
  /,?\s*and must attempt (?:a|another) (Fortitude|Reflex|Will) save at the end of each of (?:its|their) turns(;? this ongoing save has the incapacitation trait)?/i;
/** Its follow-up sentences: { up, upCrit } (a failure raises), { down, downCrit } (a success lowers), { max }, { end: "petrified" | "gm" },
    { zero: true } (it ends at 0), or null for a sentence that isn't one. */
export function walkPart(sentence, slug) {
  const t = String(sentence ?? "").trim();
  const N = x => num(String(x).toLowerCase());
  let m =
    /^(?:On a failed save|If it fails),? (?:the |its |the creature's )?([a-z-]+) (?:condition|value) increases by (\d+)(?: \(or (?:by )?(\d+) on a critical failure\))?(?:,? (?:to a maximum of|up to) ([a-z-]+) (\d+))?(?: as [^.]*)?\.?$/i.exec(
      t
    );
  if (m && m[1].toLowerCase() === slug) return { up: N(m[2]), upCrit: m[3] ? N(m[3]) : null, max: m[5] ? Number(m[5]) : null };
  m =
    /^(?:A successful save|On a success,?)(?: reduces| the)? (?:the |its |the creature's )?([a-z-]+) (?:condition|value)(?: decreases)? by (\d+)(?: \(or by (\d+) on a critical success\))?\.?$/i.exec(
      t
    );
  if (m && m[1].toLowerCase() === slug) return { down: N(m[2]), downCrit: m[3] ? N(m[3]) : null };
  if (/^If (?:at any point )?the [a-z-]+ condition is (?:removed or )?reduced to 0,? (?:the spell|the effect|it) ends\.?$/i.test(t))
    return { zero: true };
  if (/^The spell also ends if the [a-z-]+ condition is removed\b/i.test(t)) return { zero: true };
  if (/\b(?:fully unable to act|unable to act|actions are reduced to 0)\b/i.test(t))
    return /\bpetrified\b/i.test(t) && !/\b(?:if|unless|instead)\b/i.test(t) ? { end: "petrified" } : { end: "gm", text: t };
  return null;
}

/** 0.14.1 (part 4): a result that builds up: "(or its drained value increases by 1, to a maximum of drained 3)", "(or increases an
    existing drained condition by 1, to a maximum of drained 4)", "(or the value of the creature's drained condition increases by 1 if it
    already has a drained value, to a maximum of drained 4)" ({ any: true }: whatever gave the one it has), and "Further damage dealt by
    the wight increases the condition value by 1 on a failed save, to a maximum of drained 4." / "Further failed saves against X increase
    the slowed condition." (only what this source gave). Answers { text, slug, by, max, any } or null. */
export function stackOf(sentence) {
  const t = String(sentence ?? "");
  const inl =
    /\s*\((?:or\s+)?(?:its |the |their )?(?:value of (?:its|the creature's|their) )?([a-z-]+)? ?(?:condition |value )?(?:increases|increase) (?:its |an existing |the )?(?:([a-z-]+) (?:condition |value ))?by (\d+|one|two)(?: if (?:it|they) (?:already )?(?:has|have) (?:a |an )?[a-z-]+(?: value| condition)?)?,? (?:to|up to) a maximum of ([a-z-]+) (\d+)\)|\s*\(or increases (?:the|its) value by (\d+) if already ([a-z-]+)\)/i.exec(
      t
    );
  if (inl) {
    const slug = (inl[4] ?? inl[7] ?? inl[2] ?? inl[1] ?? "").toLowerCase();
    return {
      text: (t.slice(0, inl.index) + t.slice(inl.index + inl[0].length)).replace(/\s{2,}/g, " "),
      slug,
      by: num(String(inl[3] ?? inl[6]).toLowerCase()),
      max: inl[5] ? Number(inl[5]) : null,
      any: true,
    };
  }
  const f =
    /^Further (?:damage dealt (?:to the creature )?by [^.]*?|failed saves against [^.]*?) increases? the (?:([a-z-]+) )?(?:condition )?(?:value|condition|amount of drain) by (\d+|one)(?: on a failed save)?(?:,? to a maximum of ([a-z-]+) (\d+))?\.?$/i.exec(
      t.trim()
    );
  if (f && /^(?:condition|value)$/i.test(f[1] ?? "")) f[1] = undefined; /* review L7: "the condition value" names no condition */
  if (f)
    return {
      text: "",
      slug: (f[3] ?? f[1] ?? "").toLowerCase() || null,
      by: num(f[2].toLowerCase()),
      max: f[4] ? Number(f[4]) : null,
      any: false,
    };
  /* 0.14.2: "Each time a target fails an additional save against this ability, the condition value increases by 1 (to a maximum of
     Clumsy 4)." (a monster's Debilitating Bite) */
  const e =
    /^Each time (?:a|the) (?:target|creature) fails an additional save against this (?:ability|effect), the (?:([a-z-]+) )?(?:condition )?(?:value|condition) increases by (\d+|one)(?:,?\s*\(?(?:to|up to) a maximum of ([a-z-]+) (\d+)\)?)?\.?$/i.exec(
      t.trim()
    );
  if (e) {
    const sl = /^(?:condition|value)$/i.test(e[1] ?? "") ? null : (e[1] ?? null);
    return {
      text: "",
      slug: (e[3] ?? sl ?? "").toLowerCase() || null,
      by: num(e[2].toLowerCase()),
      max: e[4] ? Number(e[4]) : null,
      any: false,
    };
  }
  const g = /^Further failed saves against [^.]*? increase the ([a-z-]+) condition\.?$/i.exec(t.trim());
  if (g) return { text: "", slug: g[1].toLowerCase(), by: 1, max: null, any: false };
  return null;
}

/** A duration phrase: { value, unit, expiry, whose: "caster" | "self" } for a timed one, { unit: "unlimited" } for "unlimited",
    { spell: true } for the spell's own duration, or null (no phrase). */
export function durationOf(words) {
  const t = String(words ?? "").toLowerCase();
  const m =
    /until the (start|end) of (your|its|their|the target's|the creature's) next turn|(for an unlimited duration|permanently)|(for the (?:spell's )?duration|for as long as the spell lasts)|for (\d+d\d+(?: ?\+ ?\d+)?|\d+|one|two|three|four|five|six|ten|a|an) (round|minute|hour|day)s?\b/.exec(
      t
    ); /* 0.14.3: the first phrase in the words, whichever kind it is ("enfeebled 3 for 1 minute and enfeebled 2 permanently") */
  if (!m) return null;
  if (m[1]) return { value: 1, unit: "rounds", expiry: `turn-${m[1]}`, whose: m[2] === "your" ? "caster" : "self" };
  if (m[3]) return { unit: "unlimited" };
  if (m[4]) return { spell: true };
  /* 0.14.7: "Stupefied 1 for 1d4 rounds": rolled when it goes on (rolledTime) */
  return { value: num(m[5]), ...(/d/.test(m[5]) ? { dice: m[5].replace(/ /g, "") } : {}), unit: `${m[6]}s`, expiry: "turn-start", whose: "caster" };
}

/** 0.14.7: the times of one result that are rolled ("1d4 rounds"), each kind of dice once: roll(dice) answers its total. The conditions
    come back with that number, the dice kept for the words. */
export async function rolledTimes(conds, roll) {
  const got = {},
    out = [];
  for (const c of conds) {
    const dice = c.duration?.dice;
    if (!dice) {
      out.push(c);
      continue;
    }
    got[dice] ??= Math.max(1, Number(await roll(dice)) || 1);
    out.push({ ...c, duration: { ...c.duration, value: got[dice] } });
  }
  return out;
}

/** A spell's own duration text ("1 minute", "10 minutes", "1 round") as a duration, or null (sustained, varies, none). */
export function spellDuration(text, sustained = false) {
  if (sustained) return null;
  const m = /^\s*(\d+|one|a|an)\s+(round|minute|hour|day)s?\s*$/i.exec(String(text ?? ""));
  return m ? { value: num(m[1].toLowerCase()), unit: `${m[2].toLowerCase()}s`, expiry: "turn-start", whose: "caster" } : null;
}

/** Every condition a text names, as slugs, once each (0.14.4). */
export const conditionsIn = text => [
  ...new Set([...String(text ?? "").matchAll(new RegExp(`\\b(${COND_NAMES()})\\b`, "gi"))].map(x => x[1].toLowerCase().replace(/ /g, "-"))),
];
const condRe = new RegExp(`\\b(${RESULT_CONDITIONS.map(s => s.replace(/-/g, "[- ]")).join("|")})(?:\\s+(\\d+))?\\b`, "gi");
/** A damage phrase in a result ("4d6 mental damage", "2d6 persistent fire damage", "8d6+4 force damage"): its dice and types are
    damage words too (0.13.7, Phantasmal Killer's "takes 4d6 mental damage and is Frightened 1" went to the GM). */
export const DAMAGE_PHRASE =
  /\b\d+d\d+(?:\s*[+-]\s*\d+)?(?:\s+(?:persistent|acid|bludgeoning|cold|electricity|fire|force|mental|piercing|poison|slashing|sonic|spirit|vitality|void|bleed|precision|untyped|splash))*(?=\s+damage\b)/gi;
/** The words a simple result sentence may hold besides its conditions and duration. */
const FILLER =
  /\b(the|target|targets|creature|creatures|each|it|they|also|is|are|becomes?|become|gains?|and|or|instead|falls?|lands?|knocked|takes?|half|full|double|damage|as|but|with|while|of|on|a|critical|failure|success|in|addition|initially|whichever|comes|first)\b/gi;

/** 0.14.7: a condition that lasts as long as another one: { slug: the other, text: the sentence without that phrase } or null. */
function whileOf(sentence) {
  const m = new RegExp(
    `,?\\s*\\b(?:for )?as long as (?:it|they|the (?:creature|target))(?:'s|'re| is| are| remains?) (${COND_NAMES()})(?=[.,;]|$)`,
    "i"
  ).exec(sentence);
  if (!m || !new RegExp(`\\b(?:${COND_NAMES()})(?:\\s+\\d+)?$`, "i").test(sentence.slice(0, m.index))) return null;
  return { slug: m[1].toLowerCase().replace(/ /g, "-"), text: sentence.slice(0, m.index) + sentence.slice(m.index + m[0].length) };
}

/** One degree's words read (a condition's duration: the phrase after it, the failure's for an "As failure, but", else the spell's
    own duration, none for one that ends by its own rules): { conds: [{ slug, value, duration }], rest: true when other words in it are left to the GM,
    gm: true when it names a condition this can't read, unaffected: true }. base: the degree it says "As failure, but" of. */
export function readResult(words, { base = null, spellDur = null, crit = false } = {}) {
  const t = String(words ?? "").trim(),
    out = { conds: [], rest: false, gm: false, unaffected: /\bunaffected\b/i.test(t), damage: /\bdamage\b/i.test(t) };
  if (!t) return out;
  let sentences = t
    .split(/(?<=[.!])\s+/)
    .map(x => x.trim())
    .filter(Boolean);
  const as = REF.exec(sentences[0] ?? "");
  let instead = false;
  if (as) {
    if (!base) {
      out.gm = true;
      return out;
    }
    out.conds = base.conds.map(c => ({ ...c }));
    out.rest = base.rest;
    out.gm = base.gm;
    if (base.newSave) out.newSave = base.newSave; /* 0.14.1: what the base degree allows comes with it */
    if (base.dcDrop) out.dcDrop = base.dcDrop;
    if (base.already) out.already = base.already; /* 0.14.2: "As failure, plus ..." keeps what an already-affected creature gets */
    let own = sentences[0].slice(as[0].length); /* review 4: only the prefix; what follows is read like any sentence */
    /* 0.14.4: "As failure, but for 1 minute", "but permanently", "but the conditions are permanent": the same conditions with that time */
    const time =
      /^(?:the (?:conditions?|effects?) (?:lasts?|is|are) )?(for (?:\d+d\d+(?: ?\+ ?\d+)?|\d+|one|two|three|four|five|six|ten|a|an) (?:round|minute|hour|day)s?|permanent(?:ly)?)\.?$/i.exec(
        own
      );
    if (time) {
      const d = /^permanent/i.test(time[1]) ? { unit: "unlimited" } : durationOf(time[1]);
      if (out.conds.length && out.conds.every(c => c.duration)) out.conds.forEach(c => (c.duration = { ...d }));
      else out.gm = true;
      own = "";
    }
    /* 0.14.4: "As success, except the creature is Blinded for 1 round instead of dazzled": the dazzled goes */
    const of = new RegExp(`\\s*\\binstead of (?:being |becoming )?(${COND_NAMES()})(?: \\d+)?(?=\\s*[,.;]|$)`, "i").exec(own);
    if (of) {
      const slug = of[1].toLowerCase().replace(/ /g, "-");
      out.conds = out.conds.filter(c => c.slug !== slug);
      own = own.slice(0, of.index) + own.slice(of.index + of[0].length);
    } else instead = /\binstead\b/i.test(own) && out.conds.length > 0;
    sentences[0] = own;
    if (!own) sentences = sentences.slice(1);
  }
  /* 0.14.4: so is one that says how long they last or which saves they allow ("but the fatigue lasts until ...") */
  if (
    ((as || out.conds.length) && /\bduration\b/i.test(sentences[0] ?? "")) ||
    (as && out.conds.length && /\b(?:lasts?|persists?|saves?)\b/i.test(sentences[0] ?? ""))
  ) {
    out.gm = true;
    return out;
  }
  const ends = []; /* "As failure, but the duration is 1 hour" */
  let walking = out.conds.find(c => c.walk)?.slug ?? null; /* 0.14.1 (part 6): the condition whose value walks, for its follow-ups */
  for (let s of sentences) {
    /* 0.14.10 (TF-25): "Fascinated by the scarecrow until the end of its next turn": by whom is part of the condition's own words. Only with its
       time straight after it: a fascination with no time ("by the cloud") may end some other way, so it stays the GM's */
    s = s.replace(BY_WHOM, "$1");
    /* 0.14.1 (part 6): a walking save's follow-up sentences ("On a failed save, the slowed condition increases by 1 ...") */
    if (walking) {
      const w = walkPart(s, walking);
      if (w) {
        const c = out.conds.find(x => x.slug === walking);
        if (c) {
          if (w.end === "gm") {
            c.walk = { ...c.walk, end: "gm" };
            out.walkEnd = w.text; /* told to the GM with the card, not put on */
          } else if (!w.zero) c.walk = { ...c.walk, ...w };
        }
        continue;
      }
    }
    /* 0.14.2 (parts 1, 2): "If it is already X, it becomes Y instead" / "its X value increases by 1 instead": decided against the
       creature when the save comes in (spellsaves.mjs) */
    const al = alreadyOf(s, { crit });
    if (al) {
      if (out.already) out.gm = true; /* two of them: the GM's */
      else if (al.gm) out.already = { gm: true, text: al.text, slug: al.slug ?? null };
      else if (al.raise) out.already = al;
      else {
        const rr = readResult(al.then, { spellDur, crit });
        out.already = rr.gm || rr.rest || !rr.conds.length ? { ...al, gm: true, text: s } : { ...al, conds: rr.conds };
      }
      continue;
    }
    /* 0.14.2 (part 4): "This condition value decreases by 1 every 24 hours." / "This is cumulative ..., to a maximum of X 4." on the
       condition this result gives */
    const fd = fadeOf(s);
    if (fd) {
      const c = out.conds.find(x => x.slug === (fd.slug || out.conds.at(-1)?.slug));
      if (c && !c.duration && VALUED.has(c.slug)) c.fade = { every: fd.every, once: fd.once };
      else out.gm = true;
      continue;
    }
    const cu = cumulativeOf(s);
    if (cu) {
      const c = out.conds.find(x => x.slug === (cu.slug || out.conds.at(-1)?.slug));
      if (c && VALUED.has(c.slug)) c.stack = { by: c.value ?? 1, max: cu.max, any: cu.kin === "any" };
      else out.gm = true;
      continue;
    }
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
    /* 0.14.1 (part 4): "Further damage dealt by the wight increases the condition value by 1 on a failed save, to a maximum of drained 4."
       marks the condition this result gives; one that names nothing it gives is the GM's */
    const st = stackOf(s);
    if (st && !st.text) {
      const c = out.conds.find(x => x.slug === (st.slug || out.conds.at(-1)?.slug));
      if (c) c.stack = { by: st.by, max: st.max, any: false };
      else out.gm = true;
      continue;
    }
    /* 0.14.1 (part 1): "It can attempt to Escape (the DC is your spell DC)." after a result that grabs, immobilizes or restrains */
    const es1 = escapeSentence(s);
    if (es1) {
      const held = out.conds.filter(c => (es1.slug ? c.slug === es1.slug : ESCAPABLE.has(c.slug)));
      if (held.length) held.forEach(c => (c.escape = { dc: es1.dc }));
      else out.gm = true;
      continue;
    }
    /* 0.14.1 (part 6): "The target is slowed 1 and must attempt a Fortitude save at the end of each of its turns; ..." */
    const ws = WALK_START.exec(s);
    let walkStart = null;
    if (ws && /\bslowed\b/i.test(s.slice(0, ws.index))) {
      /* review L2: only a slowed value walks; any other condition's ongoing save stays in the words (the GM's) */
      walkStart = { stat: ws[1].toLowerCase(), incapacitation: !!ws[2] };
      s = s.slice(0, ws.index) + s.slice(ws.index + ws[0].length);
    }
    /* 0.14.1 (part 5): a new save at the end of its turns, read from this degree only (D10, the old u-5) */
    const ns = walkStart ? null : newSaveClause(s);
    if (ns) {
      out.newSave = ns.how;
      if (ns.dcDrop) out.dcDrop = ns.dcDrop;
      if (!ns.text) continue;
      s = ns.text;
    }
    /* 0.14.1 (part 4): the bracket "(or its drained value increases by 1, to a maximum of drained 3)" on the condition before it */
    let stackIn = null;
    if (st?.text) {
      stackIn = st;
      s = st.text;
    }
    /* 0.14.1 (part 1): "or until it Escapes (DC 26)" on the conditions of its clause */
    const es = escapeOf(s);
    if (es) s = es.text;
    /* 0.14.7: "Slowed 1 for as long as it's sickened": the condition before it ends when the other one does */
    const tie = whileOf(s);
    if (tie) s = tie.text;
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
    if (es?.other) out.rest = true; /* another way out ("or destroys the vine"): the condition goes on, that way out is the GM's */
    let left = s
      .replace(DAMAGE_PHRASE, " ")
      .replace(condRe, " ")
      .replace(
        /\b(until the (start|end) of (your|its|their|the target's|the creature's) next turn|for an unlimited duration|permanently|for the (spell's )?duration|for the duration of the spell|for as long as the spell lasts|for (\d+d\d+(?: ?\+ ?\d+)?|\d+|one|two|three|four|five|six|ten|a|an) (round|minute|hour|day)s?)\b/gi,
        " "
      );
    left = left
      .replace(/\([^)]*\)/g, " ")
      .replace(FILLER, " ")
      .replace(/[.,;!]/g, " ")
      .trim();
    /* 0.14.4: words of another degree still in it ("Frightened 1, and on a critical failure becomes Fleeing"), or an "instead" that names
       another condition than the ones it starts from, are the GM's */
    if (
      /\bon a critical (?:failure|success)\b/i.test(s) ||
      (instead && s === sentences[0] && found.some(f => !out.conds.some(c => c.slug === f[1].toLowerCase().replace(/ /g, "-"))))
    ) {
      out.gm = true;
      continue;
    }
    if (left || /\bif\b|\bunless\b|\bwhen\b|\buntil it\b|\bincreases?\b|\bdecreases?\b|\breduc|[()]|\bor\b|\bunconscious\b/i.test(s)) {
      out.gm = true;
      continue;
    }
    /* the conditions an Escape ends: those of its clause, after the last duration phrase before it (Shadow's Web's stunned and
       enfeebled keep their own time), never one that ends by its own rules */
    let durAt = -1;
    if (es)
      for (const d of s
        .slice(0, es.at)
        .matchAll(
          /\b(?:for (?:\d+d\d+(?: ?\+ ?\d+)?|\d+|one|two|three|four|five|six|ten|a|an) (?:round|minute|hour|day)s?|until the (?:start|end) of [^,.;]*? next turn)/gi
        ))
        if (found.some(f => f.index > d.index + d[0].length && f.index < es.at)) durAt = d.index;
    /* 0.14.3: a time said first ("Until the end of its next turn, the target is stupefied 2 and fascinated") is every condition's that
       has none of its own after it */
    const lead = /^(?:until|for) [^,]*,/i.exec(s)?.[0] ?? null;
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
      /* 0.14.3: prone never takes the time of the condition named after it ("knocked prone and clumsy 2 for 1 round") */
      const own = durationOf(after.slice(0, next));
      /* 0.14.4: nor does any condition when the later one has a verb of its own ("is Sickened 1, and is Deafened for 1 round") */
      const apart = found[i + 1] && /\b(?:is|are|be|becomes?|it|they)\b/i.test(after.slice(0, next));
      const dur = own ?? (slug === "prone" ? null : ((apart ? null : durationOf(after)) ?? (lead ? durationOf(lead) : null)));
      const was = out.conds.find(x => x.slug === slug); /* "As failure, but Enfeebled 2": the failure's duration */
      if (dur?.spell && !spellDur) {
        out.gm = true;
        return;
      }
      if (OWN_END.has(slug) && own?.dice) out.rest = true; /* 0.14.7: its own rules end it: the rolled time is said, not dropped */
      const escape = es && f.index < es.at && f.index > durAt && slug !== "prone" && !OWN_END.has(slug) ? { dc: es.dc } : null;
      const walk = walkStart && slug === "slowed" ? { ...walkStart } : was?.walk ? { ...was.walk } : null;
      const stack =
        stackIn && (stackIn.slug ? stackIn.slug === slug : i === found.length - 1) ? { by: stackIn.by, max: stackIn.max, any: true } : null;
      /* no phrase: the failure's (an "As failure, but"), else the spell's own duration (Befuddle: 1 round); a walking value has no
         timer (its saves end it) */
      const d =
        OWN_END.has(slug) || walk
          ? null
          : dur
            ? dur.spell
              ? spellDur
              : dur
            : was
              ? was.duration
              : NO_SPELL_DURATION.has(slug) || escape
                ? escape && spellDur && !NO_SPELL_DURATION.has(slug)
                  ? spellDur
                  : null
                : spellDur;
      /* review 2: no phrase and no duration of the spell's own to take: the GM decides how long, unless what ends it is read (an
         Escape, a walking value; a new save is known only after the whole degree is read, below) */
      /* 0.14.2 (Angel's call): sickened from anything but a spell ends by Retch (the DC feature's button), so it isn't open. 0.14.7: nor
         is fatigued, which a night's rest ends (an attic whisperer's "Enfeebled 1 for 24 hours and Fatigued") */
      const open =
        !d && !OWN_END.has(slug) && !NO_SPELL_DURATION.has(slug) && !dur && !was && !escape && !walk && !(["sickened", "fatigued"].includes(slug) && !spellDur);
      const c = {
        ...(was ?? {}),
        slug,
        value: VALUED.has(slug) ? value : null,
        duration: d ? { ...d } : null,
        ...(escape ? { escape } : {}),
        ...(walk ? { walk } : {}),
        ...(stack ? { stack } : {}),
        ...(open ? { open: true } : {}),
      };
      if (tie && i === found.length - 1) {
        c.duration = { unit: "unlimited" };
        c.while = tie.slug;
      }
      if (!open || c.while) delete c.open;
      const k = out.conds.findIndex(x => x.slug === slug);
      /* 0.14.3: twice in one sentence, each with its own time: both are given ("enfeebled 3 for 1 minute and enfeebled 2 permanently") */
      if (k >= 0 && dur && was?.duration && found.slice(0, i).some(x => x[1].toLowerCase().replace(/ /g, "-") === slug)) out.conds.push(c);
      else if (k >= 0) out.conds[k] = c;
      else out.conds.push(c);
    });
    if (walkStart) walking = "slowed";
  }
  /* 0.14.7: one that lasts as long as a condition this result doesn't give is the GM's */
  if (out.conds.some(c => c.while && !out.conds.some(x => x.slug === c.while))) out.gm = true;
  /* an Interact that ends a condition this result doesn't give is the GM's to read */
  if (ends.some(slug => !out.conds.some(c => c.slug === slug))) out.gm = true;
  /* review 2 (0.14.1): a condition with no time is read only when a new save at the end of its turns ends it */
  for (const c of out.conds) {
    if (!c.open) continue;
    if (out.newSave || c.fade) delete c.open; /* 0.14.2: a condition that fades by itself has its end */
    else out.gm = true;
  }
  out.conds = out.conds.filter(c => !c.open);
  /* 0.14.1 (part 5): the degree's new save goes with each of its conditions (not those that end by their own rules) */
  if (out.newSave)
    for (const c of out.conds)
      if (!OWN_END.has(c.slug) && !c.walk) {
        c.how = out.newSave;
        if (out.dcDrop) c.dcDrop = out.dcDrop;
      }
  /* 0.14.1 (part 6): a walking value with no rule to raise it or lower it is not one this can run */
  for (const c of out.conds) if (c.walk && !(c.walk.up && c.walk.down)) out.gm = true;
  return out;
}

/** The conditions an "It can attempt to Escape" sentence ends (0.14.1, part 1). */
export const ESCAPABLE = new Set(["grabbed", "immobilized", "restrained"]);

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

const UNIT_SECONDS = { round: 6, minute: 60, hour: 3600, day: 86400, week: 604800 };
const SUBJECT_WORDS = new Set(["condition", "value", "penalty", "drain"]);

/** 0.14.2 (part 4): a condition that fades by itself: "Enfeebled from Steal Shadow decreases by 1 every hour.", "This condition value
    decreases by 1 every 24 hours.", "A victim's drained condition decreases by 1 per week.", "This drained condition is reduced by 1
    after 10 minutes." (once). Answers { slug (null: the result's own condition), every (seconds), once } or null. */
export function fadeOf(sentence) {
  const t = String(sentence ?? "").trim();
  const m =
    /^(?:the |this |any |an? )?(?:(?:victim|creature|target)'s )?(?:([a-z-]+) )?(?:from [^.,;]*? )?(?:condition(?:'s)? )?(?:value )?(?:from [^.,;]*? )?(?:decreases|reduces|is reduced|is lowered) by (?:1|one) (every|each|per|after) (?:(\d+|one|ten|a|an) )?(round|minute|hour|day|week)s?\.?$/i.exec(
      t
    );
  if (!m) return null;
  let slug = (m[1] ?? "").toLowerCase() || null;
  if (slug && SUBJECT_WORDS.has(slug)) slug = null;
  if (slug && !RESULT_CONDITIONS.includes(slug)) return null;
  const n = m[3] ? num(m[3].toLowerCase()) : 1;
  return { slug, every: (Number(n) || 1) * UNIT_SECONDS[m[4].toLowerCase()], once: m[2].toLowerCase() === "after" };
}

/** 0.14.2 (part 4): a condition that adds up: "This is cumulative with other enfeebled conditions from shadows, to a maximum of enfeebled
    4." (kin "same": what abilities of this name gave), "This enfeebled condition is cumulative, up to enfeebled 4." (kin "self"), "...
    cumulative with any other drained conditions you gain" (kin "any"), "The penalty increases each time a shadow uses this ability to a
    maximum of -4." Answers { slug (null: the result's own), max, kin } or null. */
export function cumulativeOf(sentence) {
  const t = String(sentence ?? "").trim();
  const each = /\bincreases each time (?:a|an|the) [a-z -]+? uses this ability,? to a maximum of [–-]?(\d+)/i.exec(t);
  if (each) return { slug: null, max: Number(each[1]), kin: "same" };
  if (!/\bcumulative\b/i.test(t) || /\b(?:if|unless|but not|hit points|bonus|damage|penalty to)\b/i.test(t)) return null;
  const names = [...t.matchAll(new RegExp(`\\b(${COND_NAMES()})\\b`, "gi"))].map(x => x[1].toLowerCase().replace(/ /g, "-"));
  const slug = names[0] ?? null;
  if (names.some(x => x !== slug)) return null;
  const mx = /\b(?:to a maximum of|maximum (?:value )?of|up to) (?:([a-z-]+) )?(\d+)/i.exec(t);
  if (mx?.[1] && slug && mx[1].toLowerCase() !== slug) return null;
  const kin = /\bwith (?:any )?other [a-z-]+ conditions?\b(?! from)/i.test(t)
    ? "any"
    : /\bwith other [a-z-]+ conditions? from\b/i.test(t)
      ? "same"
      : "self";
  return { slug, max: mx ? Number(mx[2]) : null, kin };
}

/** 0.14.2 (part 1, 2): what a creature already affected gets instead. "If the creature is already Enfeebled 3, it becomes Drained 1
    instead.", "If it's already stupefied, its stupefied value increases by 1 instead (to a maximum of Stupefied 4).", "A creature that's
    already sickened instead becomes Enfeebled 1 on a failure (or Enfeebled 2 on a critical failure) for 24 hours.", "If the creature is
    already clumsy due to constraining crystal, additional failures increase that clumsy value instead, to a maximum of clumsy 4."
    Answers { slug, min, own, raise: { by, max } } or { slug, min, own, then: words to read as the result } or { gm: true, text } (two
    conditions at once, a swap this can't read), or null for a sentence that isn't one. crit: the critical failure's reading. */
export function alreadyOf(sentence, { crit = false } = {}) {
  const t = String(sentence ?? "")
    .replace(/\u2019/g, "'")
    .trim(); /* review 13 */
  if (!/\balready\b/i.test(t) || !/\binstead\b/i.test(t)) return null;
  /* review 12: "by Name" is this source's; "by another effect" is not (own below) */
  const OWN = "(?: by this effect| by this ability| in this way| by [A-Z][\\w' -]*?| due to [\\w' -]+?| from [\\w' -]+?)?";
  const heads = [
    new RegExp(
      `^If (?:the (?:creature|target|victim)|it|they)(?:'s| is| was| are| were) already ([a-z-]+)(?: (\\d+))?(${OWN}),\\s*(.*)$`,
      "i"
    ),
    new RegExp(`^If the (?:creature|target) already has an? ([a-z-]+) value of greater than 0()(),\\s*(.*)$`, "i"),
    new RegExp(`^An? (?:creature|target) that(?:'s| is) already ([a-z-]+)()(${OWN}) (instead .*)$`, "i"),
    new RegExp(`^An? (?:creature|target) that fails its save and was already ([a-z-]+)()(${OWN}) is (instead .*)$`, "i"),
  ];
  let h = null;
  for (const re of heads) if ((h = re.exec(t))) break;
  if (!h) return /\balready [a-z-]+ or [a-z-]+\b/i.test(t) ? { gm: true, text: t } : null;
  const slug = h[1].toLowerCase();
  if (!RESULT_CONDITIONS.includes(slug)) return { gm: true, text: t };
  const min = h[2] ? Number(h[2]) : 1,
    own = !!(h[3] ?? "").trim() && !/^\s*by (?:another|an?|other|any|some|the)\b/i.test(h[3]);
  let tail = h[4].trim();
  /* raised instead */
  const mx = /,?\s*\(?(?:to|up to) a maximum of (?:([a-z-]+) )?(\d+)\)?/i.exec(tail);
  const bc = /\s*\(by (\d+|one|two) on a critical failure\)/i.exec(tail);
  let core = tail;
  if (mx) core = core.replace(mx[0], " ");
  if (bc) core = core.replace(bc[0], " ");
  core = core
    .replace(/\binstead\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.])/g, "$1")
    .trim();
  const R =
    /^(?:it |they )?(?:increases? the (?:condition's|this condition's) value()|increases? (?:the value of )?(?:its|their) ([a-z-]+)(?: condition| value)?|(?:its|their) ([a-z-]+) value increases|this increases its ([a-z-]+) value|additional failures increase that ([a-z-]+) value)(?: by (\d+|one|two))?\s*[.,]?$/i.exec(
      core
    );
  if (R) {
    const rs = R[1] != null ? slug : (R[2] ?? R[3] ?? R[4] ?? R[5]).toLowerCase(); /* "the condition's value": the one it has */
    if (rs !== slug || !VALUED.has(slug) || (mx?.[1] && mx[1].toLowerCase() !== slug)) return { gm: true, text: t };
    const by = num(String(R[6] ?? "1").toLowerCase());
    return { slug, min, own, raise: { by: crit && bc ? num(bc[1].toLowerCase()) : by, max: mx ? Number(mx[2]) : null } };
  }
  /* another condition instead */
  let w = tail
    .replace(/\binstead(?: of [a-z-]+)?\b/gi, " ")
    .replace(/\bon (?:a )?failed save\b|\bon a failure\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.)])/g, "$1")
    .trim();
  const b = new RegExp(
    `\\s*\\(\\s*or ((?:${COND_NAMES()})(?: \\d+)?(?: for (?:${NUMS}) ${UNIT})?) on (?:a )?critical failure\\s*\\)`,
    "i"
  ).exec(w);
  if (b) {
    if (crit) {
      const before = w.slice(0, b.index),
        last = [...before.matchAll(new RegExp(`\\b(?:${COND_NAMES()})(?: \\d+)?(?: for (?:${NUMS}) ${UNIT})?`, "gi"))].at(-1);
      w = last ? before.slice(0, last.index) + b[1] + before.slice(last.index + last[0].length) + w.slice(b.index + b[0].length) : w;
    } else w = w.slice(0, b.index) + w.slice(b.index + b[0].length);
  }
  /* review 13: "it's instead Stunned 1" */
  const then = /^(?:(?:it's|they're)\s+|(?:it |they |the target |the creature )?(?:becomes?|is|are|falls?)\s+)(.*)$/i.exec(
    w.replace(/\s+/g, " ").trim()
  );
  if (!then) return { gm: true, text: t };
  return { slug, min, own, then: `It is ${then[1].replace(/\s+([,.])/g, "$1").trim()}`.replace(/([^.])$/, "$1.") };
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
  if (
    !checks.some(p =>
      ["fortitude", "reflex", "will"].includes(
        String(p[0] ?? "")
          .replace(/^type:/, "")
          .toLowerCase()
      )
    )
  )
    return false;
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
  /* 0.14.4: the degree a result starts from is read first, whichever it is ("As success, and ..." on a failure) */
  const read = (d, from = []) => {
    if (texts[d] == null || out[d]) return out[d] ?? null;
    const ref = refOf(texts[d]);
    const base = ref == null || ref === d || from.includes(ref) ? null : read(ref, [...from, d]);
    return (out[d] = readResult(texts[d], { base, spellDur, crit: d === 0 }));
  };
  for (const d of [1, 2, 3, 0]) read(d);
  /* review 4 (0.14.2): an "already ... (by 2 on a critical failure)" is read again for the critical failure */
  if (texts.fail && out[0] == null && out[1])
    out[0] = out[1].already
      ? readResult(texts[1], { base: null, spellDur, crit: true })
      : { ...out[1], conds: out[1].conds.map(c => ({ ...c })) };
  return out;
}

const SHARE_WORDS = "(?:no|half|full|double)(?: (?:the|its|normal|initial))?(?: [a-z]+)? damage";
const AS_REF_BASE = new RegExp(`^As (?:a )?(?:critical )?(?:success|failure),? (?:but|except|and)(?: that)? (?:(?:the|an?) [a-z]+ takes |it takes |they take )?${SHARE_WORDS}\\.?$`, "i");
/** 0.14.7: a result's words less the share of the body's damage they give, which is the caller's to roll and to say: "The creature takes no
    damage." is nothing left, "The creature takes full damage and is pushed 5 feet" leaves "The creature is pushed 5 feet". */
export function beyondBase(text) {
  const lead = new RegExp(`^(?<who>(?:The|An?) [a-z]+|It|They) takes? ${SHARE_WORDS}(?<end>\\.?$|, as well as |, and |, | and |; )`, "i");
  return String(text ?? "")
    .split(/(?<=[.!])\s+(?=[A-Z])/)
    .map(x => {
      const m = lead.exec(x.trim());
      if (!m) return x.trim();
      const rest = x.trim().slice(m[0].length);
      if (!rest) return "";
      /* a sentence of its own ("; you regain ...", "and the ghost regains ..."), or the verb it shared ("and a –10-foot circumstance penalty") */
      if (m.groups.end === "; " || /^(?:it|they|you|if|while|until)\b|^[a-z]+ effects\b|^the (?:[a-z']+ ){1,3}?(?:is|are|can|can't|regains?|gains?|becomes?|takes?)\b/i.test(rest)) return rest[0].toUpperCase() + rest.slice(1);
      return `${m.groups.who} ${/^(?:an?|no|half|full|double|the|persistent)\b|^[\d\u2013+-]/i.test(rest) ? "takes " : ""}${rest}`;
    })
    .filter(Boolean)
    .join(" ");
}

/** 0.14.7: what this module would do with each result of a save against an item, said beforehand (the Encounter Runner asks before it hands a
    power over): { v: 1, degrees: { 0..3: null | { conds: ["frightened 1", ...], damage: "none" | "own" | "gm", base: null | 0 | 0.5 | 1 | 2,
    left } }, immunity }. own: it rolls and applies dice of the degree's own; base: the share of the body's damage the degree deals, which
    is the caller's to roll; left: the words it leaves to the GM. From the same readers the save itself goes through (onSpellSave), so the
    two can't differ. basic: the save is a basic one. */
export function readSaves(html, { basic = false, immunity = false, ...how } = {}) {
  const results = readResults(html, how),
    texts = degreeTexts(html),
    degrees = {};
  for (const d of [0, 1, 2, 3]) {
    const r = results[d] ?? null,
      text = toldAt(texts, d),
      extra = basic ? extraPlan(html, d) : null;
    if (!r && !extra) {
      degrees[d] = baseShare(html, d) === 0 ? { conds: [], damage: "none", base: 0, left: "" } : null;
      continue;
    }
    const plan = basic ? extra : damagePlan(html, d);
    const damage = plan?.gm || (!plan && !basic && NAKED_DAMAGE.test(text)) ? "gm" : plan?.html?.length ? "own" : "none";
    const left = [];
    if (r && (r.gm || r.rest || (damage === "gm" && !basic))) left.push(text);
    if (extra?.left) left.push(extra.left);
    if (r && !r.gm) for (const x of whileIt(html, r.conds.map(c => c.slug))) if (!left.some(y => y.includes(x))) left.push(x); /* 0.14.11 */
    if (extra?.gm && !extra.left) left.push("its extra damage");
    const base = baseShare(html, d) ?? (d === 0 && texts.fail && texts[0] == null ? baseShare(html, 1) : null);
    degrees[d] = {
      conds: r && !r.gm ? r.conds.map(c => `${c.slug}${c.value ? ` ${c.value}` : ""}`) : [],
      damage: r?.gm && damage === "own" ? "gm" : damage,
      base,
      left: (base == null ? left : left.map(x => beyondBase(x)).filter(Boolean)).join("; "),
    };
  }
  /* "As failure, but double damage": what is left is what the failure left */
  for (const d of [0, 3]) {
    const ref = d === 0 ? 1 : 2,
      x = degrees[d];
    if (x?.base != null && AS_REF_BASE.test((texts[d] ?? "").trim())) x.left = refOf(texts[d]) === ref ? (degrees[ref]?.left ?? "") : x.left;
  }
  return { v: 1, degrees, immunity: !!immunity };
}
/** Damage with dice in a result's plain words, no roll to press. */
export const NAKED_DAMAGE = /\b\d*d\d+\b[^.]*\bdamage\b/i;

/** 0.14.1 (part 2): the spell effects a save's text links, and the degrees each is for: { uuid, name, degrees: [0..3] | null, inDegree }.
    A name that ends "(Failure)", "(Critical Failure)", "(Failure or Critical Failure)" names its degrees; a link inside one degree's
    paragraph is that degree's; otherwise degrees is null (the effect's own choice may tell, `degreeChoiceOf`). */
export function effectLinks(html) {
  const s = String(html ?? ""),
    out = [];
  const paras = [...s.matchAll(/<p>\s*<strong>\s*(Critical Success|Success|Failure|Critical Failure)\s*<\/strong>([\s\S]*?)<\/p>/gi)].map(
    m => ({
      d: DEGREES[m[1].toLowerCase()],
      from: m.index,
      to: m.index + m[0].length,
    })
  );
  const also = paras.length ? null : alsoGains(s);
  for (const m of s.matchAll(/@UUID\[(Compendium\.pf2e\.spell-effects\.Item\.[^\]]+)\](?:\{([^}]*)\})?/g)) {
    const name = (m[2] ?? m[1].split(".").pop()).trim();
    const tag = /\(((?:Critical )?(?:Success|Failure))(?: or ((?:Critical )?(?:Success|Failure)))?\)\s*$/i.exec(name);
    const inPara = paras.find(p => m.index > p.from && m.index < p.to);
    let degrees = tag ? [tag[1], tag[2]].filter(Boolean).map(x => DEGREES[x.toLowerCase()]) : inPara ? [inPara.d] : null;
    if (tag && inPara && !degrees.includes(inPara.d)) degrees = []; /* review L8: its name and its paragraph disagree: the GM's */
    if (!out.some(o => o.uuid === m[1])) out.push({ uuid: m[1], name, degrees, inDegree: inPara?.d ?? null });
  }
  if (also && out.length === 1 && !out[0].degrees) out[0].degrees = also;
  return out;
}
/** 0.14.11: a text with no result paragraphs whose one effect is what a failed save adds: "On a critical failure, the target also gains
    weakness 1 to bludgeoning" (Frostbite), "on a failure, the target also takes a -2 status penalty to AC" (Lay on Hands on undead): the
    degrees it is for, or null. */
function alsoGains(html) {
  const m = /(?:^|[.;]\s+)on a (critical failure|failure|failed save), the (?:target|creature) also (?:gains|takes) (?!\S*\d*(?:d\d+)?\s*(?:persistent|damage))/i.exec(plainText(html));
  return !m ? null : /^critical/i.test(m[1]) ? [0] : [1, 0];
}

const DEGREE_KEYS = { criticalFailure: 0, failure: 1, success: 2, criticalSuccess: 3 };
/** 0.14.1 (part 2): an effect whose ChoiceSet is the save's degree (PF2e's labels "PF2E.Check.Result.Degree.Check.failure"): the answer
    for this degree as { [rule index]: value }; null when the effect has a degree choice and none for this degree (not this degree's);
    false when it has another choice (a damage type, a body part) or no degree choice at all (who gets it is only in the prose). */
export function degreeChoiceOf(rules, degree) {
  const sets = (rules ?? []).map((r, i) => ({ r, i })).filter(x => x.r?.key === "ChoiceSet");
  if (!sets.length) return false;
  const out = {};
  let other = false,
    any = false;
  for (const { r, i } of sets) {
    const choices = Array.isArray(r.choices) ? r.choices : null;
    const deg = choices?.every(c => /PF2E\.Check\.Result\.Degree\.Check\.\w+$/.test(String(c.label ?? "")));
    if (!deg) {
      other = true;
      continue;
    }
    any = true;
    const hit = choices.find(c => DEGREE_KEYS[String(c.label).split(".").pop()] === degree);
    if (hit) out[i] = hit.value;
    else return null;
  }
  return other || !any ? false : out;
}

/** 0.14.1 (part 5, the old u-5): the new-save rule a save's result allows, read from the paragraph of the degree it rolled (Paralyze:
    only its critical failure allows one), or from the whole text when it has no degree paragraphs. "walk" for a walking value (part 6). */
export function newSaveRuleFor(html, degree = null) {
  const paras = degreeHtml(html);
  if (!Object.keys(paras).length || degree == null) return newSaveRule(plainText(html));
  const r = readResults(html, {})[degree];
  if (r?.conds?.some(c => c.walk)) return "walk";
  if (r?.newSave) return r.newSave;
  const text = degreeTexts(html)[degree];
  return text == null ? null : newSaveRule(text);
}

/** Words for the card. rows: [{ state, name, cond, value, duration, text }]; gm: the GM's page. state "on" (put on), "immune",
    "gm" (a result left to the GM, with its text), "rest" (put on, and more words left to the GM). */
/** 0.14.11: a text that asks the same save for different things, told apart by the roll options its links carry (Grease: "inflicts:prone"
    for whoever stands on it, "action:balance" for whoever walks onto it). stat: the save rolled, or a skill the text allows in its place
    ("a Reflex save or an Acrobatics check against your spell DC"); options: the roll's. Answers { html: the one sentence rolled for, stat: the
    save it is }, { none: true } when it is an action's own check, or null when the text doesn't tell. */
export function askedFor(html, stat, options) {
  const s = String(html ?? "");
  if (/<strong>\s*(?:Critical )?(?:Success|Failure)\s*<\/strong>/i.test(s)) return null;
  const all = [...s.matchAll(/@Check\[(?:type:)?([a-z-]+)([^\]]*)\]/gi)].map(m => ({
      at: m.index,
      stat: m[1].toLowerCase(),
      opts: (/\boptions:([^|]*)/.exec(m[2])?.[1] ?? "").split(",").filter(Boolean),
    })),
    mine = all.filter(c => c.stat === stat),
    had = new Set(options ?? []);
  if (!SAVES.has(stat) ? !mine.length : new Set(mine.map(c => c.opts.join())).size < 2) return null;
  const fit = mine.filter(c => c.opts.length && c.opts.every(o => had.has(o))).sort((a, b) => b.opts.length - a.opts.length);
  if (!fit.length || (fit[1] && fit[1].opts.length === fit[0].opts.length)) return null;
  if (fit[0].opts.some(o => /^action:/.test(o))) return { none: true };
  let from = 0;
  for (const m of s.matchAll(/<\/?(?:p|li|ul|hr)\b[^>]*>|(?<=[a-z\]})][.!])\s+(?=[A-Z<@])/g)) if (m.index < fit[0].at) from = m.index + m[0].length;
  const rest = s.slice(from),
    said = rest.slice(0, /<\/(?:p|li)>|(?<=[a-z\]})][.!])(?=\s+[A-Z<@])/.exec(rest)?.index ?? rest.length),
    save = SAVES.has(stat) ? stat : /@Check\[(?:type:)?(fortitude|reflex|will)\b/i.exec(said)?.[1].toLowerCase();
  if (!save || !new RegExp(`@Check\\[(?:type:)?${stat}\\b`, "i").test(said)) return null;
  const words = said.replace(/ or an? @Check\[(?!(?:type:)?(?:fortitude|reflex|will)\b)[^\]]*\](?:\{[^}]*\})? check\b/gi, "");
  return Object.keys(degreeTexts(`<p>${words}</p>`)).length ? { html: `<p>${words}</p>`, stat: save } : null;
}
const SAVES = new Set(["fortitude", "reflex", "will"]);

/** 0.14.11: a spell cast in one of two ways, an area or an object, whose text names the same save for both with nothing in the roll to tell
    them apart (Grease as PF2e 8.7.2 prints it; its later text has links, read by askedFor). Answers { area, object }: the area's save as one
    sentence, the object's whole text; or null for any other text. */
export function twoWays(html, stat) {
  const s = String(html ?? "");
  if (!SAVES.has(stat) || /@Check\[/.test(s)) return null;
  const way = name => new RegExp(`<li>\\s*(?:<p>)?\\s*<strong>\\s*${name}\\s*</strong>([\\s\\S]*?)</li>`, "i").exec(s)?.[1];
  const area = way("Area"),
    object = way("Target");
  if (!area || !object || !new RegExp(`\\b${stat} save\\b`, "i").test(object)) return null;
  const said = new RegExp(`\\bmust succeed at an? ${stat} save\\b[^.]*\\bor (?:[^.@]|@UUID\\[[^\\]]*\\])*`, "i").exec(area)?.[0];
  if (!said) return null;
  const one = `<p>${said.replace(/ or an? [A-Z][a-z]+ check\b/, "")}.</p>`;
  return Object.keys(degreeTexts(one)).length ? { area: one, object: `<p>${object}</p>` } : null;
}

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
            : ` for ${d.value} ${d.value === 1 ? d.unit.replace(/s$/, "") : d.unit}${d.dice ? ` (${d.dice})` : ""}${d.expiry === "turn-end" ? " (to a turn's end)" : ""}`;
  for (const r of rows ?? []) {
    /* live 2026-12-24: a fire scamp's persistent fire read "takes 0 fire damage" */
    if (r.state === "damage" && !r.total && /persistent/.test(r.formula ?? "")) out.push(`${r.name} starts taking ${r.formula.replace(/[{}]/g, "").replace(/, /g, " and ")} damage.`);
    else if (r.state === "damage")
      out.push(`${r.name} takes ${r.total} ${r.types?.length ? `${r.types.join(" and ")} ` : ""}damage (${r.formula}).`);
    else if (r.state === "on" && r.add)
      out.push(`${r.name}: ${label(r)} (${r.instead ? `already ${r.instead.replace(/-/g, " ")}: ` : ""}raised by ${r.add}).`);
    /* 0.14.0 (B2); 0.14.2 */ else if (r.state === "on" && r.instead)
      out.push(`${r.name}: ${label(r)}${when(r.duration)} instead (already ${r.instead.replace(/-/g, " ")}).`); /* 0.14.2 (part 1) */
    /* 0.14.1: how it ends besides its time, in a few words */ else if (r.state === "on")
      out.push(
        `${r.name}: ${label(r)}${r.while ? ` for as long as it is ${r.while.replace(/-/g, " ")}` : r.inside ? " for as long as they stay in the aura" : when(r.duration)}${r.escape ? `${r.duration ? " or" : ""} until it Escapes` : ""}${r.walk ? ", a save at the end of each of its turns raises or lowers it" : r.how ? ", a new save at the end of each of its turns" : ""}.`
      );
    else if (r.state === "effect") out.push(`${r.name}: ${r.label}.`); /* 0.14.1 (part 2) */
    else if (r.state === "kept")
      out.push(`${r.name} doesn't become ${r.cond.replace(/-/g, " ")}: its own ability keeps it off.`); /* 0.14.3 */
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
/** 0.13.9: the line a damage card gets for the save behind it: "Reflex 33 vs DC 26: success, half damage." (value and DC left out when null).
    0.14.5: full damage isn't said, the card's first line is that. */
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
  return `${stat}${roll}: ${DEGREE_WORDS[save.degree]}${save.basic && save.degree !== 1 ? `, ${BASIC_WORDS[save.degree]}` : ""}.`;
}
