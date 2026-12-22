/* Counteract (0.13.1, cm-9's second half), pure logic: no Foundry globals, so the unit tests run it in plain Node. The rules
   (Counteracting, Player Core p. 431, https://2e.aonprd.com/Rules.aspx?ID=3280): the check is rolled against the DC of the thing
   counteracted; a spell's counteract rank is its rank, anything else half its level rounded up; a critical success beats a rank up
   to 3 higher, a success up to 1 higher, a failure only a lower rank, a critical failure nothing. What a spell, feat, action or item
   counteracts is read from its text. */
import { plainText } from "./dclogic.mjs";
import { HOLD_CONDITIONS } from "./sourcelogic.mjs";

/** The conditions a counteract can name (PF2e's, by slug). */
export const COUNTER_CONDITIONS = [...new Set([...HOLD_CONDITIONS, "petrified"])].filter(
  s => !["encumbered", "off-guard", "prone", "wounded"].includes(s)
);
const condAlt = COUNTER_CONDITIONS.map(s => s.replace(/-/g, "[- ]")).join("|");
/** 0.14.3: the same conditions as nouns ("counteract the paralysis": Salve of Antiparalysis). */
const NOUNS = { paralysis: "paralyzed", petrification: "petrified", blindness: "blinded", deafness: "deafened", confusion: "confused" };
/** 0.14.3: "a single fear effect", "a single emotion or fear effect" (Remove Fear, Drain Emotion): effects by a trait's name. */
const TRAIT_EFFECT = /\b(?:one|(?:a )?single) ((?:emotion|fear|mental)(?:(?:,? or |, )(?:emotion|fear|mental))*) effect\b/i;
const NTH = "(\\d+)(?:st|nd|rd|th)";

/** Half a level, rounded up: the counteract rank of anything that isn't a spell. */
export const halfUp = level => Math.max(0, Math.ceil((Number(level) || 0) / 2));

/** A check's degree against a DC: 0 critical failure .. 3 critical success, a natural 20 one step up and a natural 1 one down. */
export function degreeFrom(total, die, dc) {
  if (!Number.isFinite(Number(total)) || !Number.isFinite(Number(dc))) return null;
  const t = Number(total),
    d = Number(dc);
  let g = t >= d + 10 ? 3 : t >= d ? 2 : t <= d - 10 ? 0 : 1;
  if (Number(die) === 20) g = Math.min(3, g + 1);
  else if (Number(die) === 1) g = Math.max(0, g - 1);
  return g;
}

/** Is it counteracted? degree of the check, mine: the counteracting rank, theirs: the target's counteract rank. */
export function counteracted(degree, mine, theirs) {
  const m = Number(mine),
    t = Number(theirs);
  if (!Number.isFinite(m) || !Number.isFinite(t)) return false;
  if (degree === 3) return t <= m + 3;
  if (degree === 2) return t <= m + 1;
  if (degree === 1) return t < m;
  return false;
}

/** Sound Body, Clear Mind, Sure Footing: "if you failed but would have counteracted it were its rank 2 lower, suppress it instead". */
export const suppressInstead = (degree, mine, theirs) =>
  !counteracted(degree, mine, theirs) && counteracted(degree, mine, Number(theirs) - 2);

/** The condition slugs a stretch of text names, in order: links (@UUID...conditionitems.Item.Name) and plain words. */
export function conditionsIn(text) {
  const t = String(text ?? "").replace(
    /@UUID\[[^\]]*conditionitems\.Item\.([^\]]+)\](?:\{([^}]*)\})?/gi,
    (m, name, label) => ` ${label ?? name} `
  );
  const out = [];
  for (const m of t.matchAll(new RegExp(`\\b(${condAlt}|${Object.keys(NOUNS).join("|")})\\b`, "gi"))) {
    const w = m[1].toLowerCase().replace(/\s+/g, "-"),
      s = NOUNS[w] ?? w;
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

/** Split a description at its Heightened entries: { base, heightened: [{ rank, text }] } (a "(+1)" step is left out: none counteracts more). */
function heightenedParts(html) {
  const s = String(html ?? "");
  const tagged = s.search(/<(?:p|hr)[^>]*>\s*(?:<strong>)?\s*Heightened\s*\(/i),
    at = tagged >= 0 ? tagged : s.search(/Heightened\s*\(\d/i); /* code review CM-12 (0.13.4): searched once */
  if (at < 0) return { base: s, heightened: [] };
  const base = s.slice(0, at),
    rest = s.slice(at),
    heightened = [];
  for (const m of rest.matchAll(/Heightened\s*\((\d+)(?:st|nd|rd|th)\)([\s\S]*?)(?=Heightened\s*\(|$)/gi))
    heightened.push({ rank: Number(m[1]), text: m[2] });
  return { base, heightened };
}

/** Drop the degree paragraphs (Critical Success ... Critical Failure) from a text: what they say hangs on a check. */
const withoutDegrees = s =>
  String(s).replace(/<p>\s*<strong>\s*(?:Critical Success|Success|Failure|Critical Failure)\s*<\/strong>[\s\S]*?<\/p>/gi, " ");
/** Drop what comes before the use itself (0.14.4): its Trigger ("You attempt a check to remove or counteract an effect with the Confused
    ...": Set Free) and its Requirements ("You have a creature Grabbed": Form Lock) name conditions it doesn't counteract. */
const withoutHead = s =>
  String(s).replace(/<strong>\s*(?:Trigger|Requirements?)\s*<\/strong>[\s\S]*?(?=<\/p>|<hr|<strong>|$)/gi, " ");
export const sentencesOf = s =>
  plainText(s)
    .replace(/[’‘]/g, "'")
    .split(/(?<=[.!?])\s+(?=[A-Z@])/)
    .map(x => x.trim())
    .filter(Boolean);
/* what a sentence names only as an aside or a price: "(for instance, the enfeebled condition a holy character gains...)", Cleansing
   Flames' "becoming drained 1", Fu Water's "You're then sickened 1". 0.14.4: nor who it is about ("the creature you have grabbed or
   restrained": Form Lock; "as long as the target is sickened": Amber Strikes) */
const scrub = s =>
  String(s)
    .replace(/\b(?:can't|cannot|doesn't|does not|isn't able to)\s+(?:counteract|treat|remove|suppress)[^.;]*/gi, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\bcreatures? (?:that )?you have [a-z]+(?: or [a-z]+)?/gi, " creature ")
    .replace(/\b(?:as long as|while) (?:the |a |your )?(?:it|you|they|target|creature)(?:'s|'re| is| are| remains?) [a-z]+/gi, " ")
    .replace(/\b(?:becoming|becomes?|you're then|you are then|is then)\s+[a-z]+(?:\s+\d+)?/gi, " ");

/** What a text counteracts, or null when it counteracts no condition. html: the description; opts: { rank: the cast rank of a spell,
    slug: the item's slug, kind: "spell"|"feat"|"action"|"consumable"|"equipment" }. Answers
    { slugs, choose: "one"|"each", mode: "end"|"reduce", reduce: { 3, 2, 0 }, rank: { fixed }|{ half: true }|{ spell: true }|{ item: true },
      mod: { fixed }|{ skills: [] }|{ classDC: true }|{ spell: true }, suppress, notFrom: [traits], onlyFrom: "spell"|null, traits: [],
      poison, onlyCondition, who: "target"|"self", any: "spell"|null }. */
export function readCounteract(html, { rank = null, slug = null, kind = "spell" } = {}) {
  const raw = String(html ?? "");
  /* Dispel Magic: "a spell or effect": any spell's effect on the target */
  if (slug === "dispel-magic")
    return {
      slugs: [],
      any: "spell",
      choose: "one",
      mode: "end",
      reduce: null,
      rank: { spell: true },
      mod: { spell: true },
      suppress: false,
      notFrom: [],
      onlyFrom: "spell",
      traits: [],
      poison: false,
      afflictions: [],
      onlyCondition: false,
      who: "target",
      critRaise: false,
    };
  if (!/counteract/i.test(raw)) return null;
  if (/choose one of the following[^.]*effects?\b/i.test(plainText(raw))) return null; /* 0.14.3: which of them it is, is its caster's to say (Soothing Ballad) */
  const { base, heightened } = heightenedParts(raw);
  const body = withoutHead(withoutDegrees(base)),
    sents = sentencesOf(body).map(scrub);
  /* only the user's own attempt counts: not a passive guard ("effects ... must first succeed at a counteract check": Fireproof), nor
     something the source itself does later ("the curse attempts to counteract any spell": Curse of Lost Time; a poison's, an effect's
     each round) (sweep over PF2e's packs, 0.13.1) */
  const counter = sents.filter(
    s =>
      /counteract/i.test(s) &&
      !/\bmust (?:first )?succeed at a counteract check\b|\b(?:the curse|the poison|this effect|the disease)\b[^.]*\battempts? to counteract\b|\beach round\b[^.]*\bcounteract\b/i.test(
        s
      ) &&
      /* 0.14.3: nor a rule about others' attempts (Paradigm Cube, Petrified Skin), nor one an ally makes later (Font of Serenity) */
      /* 0.14.4: nor a spell or effect still on its way, not a condition someone has ("against the triggering spell": Challenge Insight,
         Ravage Heretic, Consume Magic), what follows when it works ("If you counteract it, the caster becomes stupefied"), or a guard
         against something to come ("any effect that could restore Hit Points": Amber Strikes) */
      !/\bcounteract(?: check)?(?: against)? (?:the triggering|any effect that (?:could|would))\b|^(?:effect )?if [^,]*\bcounteract/i.test(s) &&
      !/\battempts made by\b|\ban effect that [^.]*\bcounteracts\b|\bif they do so\b/i.test(s)
  );
  if (!counter.length) return null;
  /* the conditions: those named in the counteract sentences, else in the sentences around them (Treat Condition names them first) */
  let slugs = conditionsIn(counter.join(" "));
  const trait =
    /\beffects? (?:on (?:the target|you) )?(?:with|that has|that have) the ((?:[a-z]+,? )*?(?:(?:or|and) )?[a-z]+) traits?\b/i.exec(
      counter.join(" ")
    );
  const traits = trait
    ? trait[1]
        .toLowerCase()
        .split(/,\s*|\s+(?:or|and)\s+|\s+/)
        .filter(w => w && !["or", "and"].includes(w))
    : []; /* review A8: "the emotion, fear, or mental trait" */
  const byTrait = TRAIT_EFFECT.exec(counter.join(" "));
  if (byTrait) {
    traits.push(...byTrait[1].toLowerCase().split(/,\s*|\s+or\s+/).filter(w => w && !traits.includes(w)));
    if (traits.includes("fear") && !slugs.includes("frightened")) slugs.push("frightened"); /* a frightened whose source isn't known */
  }
  if (!slugs.length && !traits.length) slugs = conditionsIn(sents.filter(s => /\b(?:reduce|remove|treat|counteract)\b/i.test(s) && !/^(?:effect )?if [^,]*\bcounteract/i.test(s)).join(" "));
  /* review A7: a Heightened entry's added conditions only ("Add drained and slowed to the list"; "As 4th rank, plus add petrified") */
  for (const h of heightened)
    if (rank != null && Number(rank) >= h.rank)
      for (const s of sentencesOf(withoutDegrees(h.text))
        .map(scrub)
        .filter(x => /\badd\b|counteract/i.test(x)))
        for (const c of conditionsIn(s.replace(/^.*?\badd\b/i, ""))) if (!slugs.includes(c)) slugs.push(c);
  /* afflictions it counteracts whole: Cleansing Flames' "a single poison", Panacea's "all curses and diseases" */
  const afflictions = [
    ...counter
      .join(" ")
      .toLowerCase()
      .matchAll(
        /counteract (?:a |one |all |each )?(?:single )?((?:(?:poisons?|curses?|diseases?),? (?:(?:or|and) )?)*(?:poisons?|curses?|diseases?))\b/g
      ),
  ]
    .flatMap(m => m[1].split(/,\s*(?:(?:or|and)\s+)?|\s+(?:or|and)\s+/)) /* 0.14.4: "curses, diseases, and poisons" (Panacea Fruit) */
    .map(w => w.trim().replace(/s$/, ""))
    .filter(w => ["poison", "curse", "disease"].includes(w)); /* review A8: "a curse, disease, or poison" */
  const poison = afflictions.includes("poison");
  if (!slugs.length && !traits.length && !afflictions.length) return null;
  const all = counter.join(" ").toLowerCase(),
    whole = plainText(body).toLowerCase();
  const choose =
    /\b(?:each|all)\b (?:effects?|curses|diseases|conditions|the (?:conditions|effects))\b/.test(all) ||
    /\bcounteract (?:all|each)\b/.test(all)
      ? "each"
      : "one";
  /* reduce rather than end: Treat Condition's degrees, Moon Radish Soup's "reduces the value ... by 1 (or by 2 on a critical success)" */
  let mode = "end",
    reduce = null,
    critRaise = false;
  if (
    /critical success\s*<\/strong>\s*reduce the condition value by 2/i.test(raw) ||
    /reduces? the value of (?:your|its|the) \w+ condition by 1 \(or by 2 on a critical success\)/i.test(plainText(raw))
  ) {
    mode = "reduce";
    reduce = { 3: 2, 2: 1 };
    critRaise = /critical failure\s*<\/strong>\s*increase the condition value by 1/i.test(raw);
  }
  /* the counteract rank */
  let r = null,
    m;
  if (
    (m = new RegExp(
      `${NTH}-rank counteract|counteract at ${NTH}-rank|counteract rank (?:of |is |equal to )?(\\d+)|rank of (\\d+) (?:and|for)`,
      "i"
    ).exec(whole))
  )
    r = { fixed: Number(m[1] ?? m[2] ?? m[3] ?? m[4]) };
  else if (/half your level,? rounded up/.test(whole)) r = { half: true };
  else if (/\bthe item's level\b/.test(whole)) r = { item: true };
  else r = kind === "spell" ? { spell: true } : kind === "consumable" || kind === "equipment" ? { item: true } : { half: true };
  /* the counteract modifier */
  let mod = null;
  /* review A9: "(counteract rank 3, counteract modifier +11)" first; an inline d20 roll only when it is the counteract's (its label or the
     words around it say so, or it is the text's only one) */
  const stated = /counteract modifier (?:of )?\+(\d+)/i.exec(whole);
  const rolls = [...raw.matchAll(/\[\[\/r\s*\{?\s*1d20\s*\+\s*(\d+)[^\]]*\]\](?:\{[^}]*\})?/gi)];
  const fixed = stated
    ? { 1: stated[1] }
    : (rolls.find(x => /counteract/i.test(x[0]) || /counteract/i.test(raw.slice(Math.max(0, x.index - 80), x.index + x[0].length + 40))) ??
      (rolls.length === 1 ? rolls[0] : null));
  if (fixed) mod = { fixed: Number(fixed[1]) };
  else if (/class dc\s*[–—-]\s*10/i.test(whole)) mod = { classDC: true };
  else if (
    (m = /(?:use|using) your (?:choice of your )?([a-z]+(?: lore)?)(?: or ([a-z]+(?: lore)?))? modifier as your counteract modifier/i.exec(
      whole
    ))
  )
    mod = { skills: [m[1], m[2]].filter(Boolean).map(skillSlug) };
  else if ((m = /@check\[([a-z-]+)[^\]]*options:counteract/i.exec(raw)) || (m = /using your @check\[([a-z-]+)/i.exec(raw)))
    mod = { skills: [skillSlug(m[1])] };
  else if ((m = /attempt an? ([a-z]+) check to counteract/i.exec(whole))) mod = { skills: [skillSlug(m[1])] };
  else mod = kind === "spell" ? { spell: true } : null;
  const notFrom = [];
  if (/can't (?:counteract|treat)[^.]*\bcurses?\b/.test(whole) || /non-curse/.test(whole)) notFrom.push("curse");
  if (/can't (?:counteract|treat)[^.]*\bdiseases?\b/.test(whole)) notFrom.push("disease");
  const onlyFrom = /conditions? from spells\b/.test(all) ? "spell" : null;
  const onlyCondition = /remove only the [a-z ,]+conditions?, not any other part of the effect/.test(whole);
  const who =
    kind === "spell"
      ? /\b(?:the |each |a )?targets?\b|\ba (?:willing )?creature\b|\ban ally\b|\bcreature you touch\b/.test(whole)
        ? "target"
        : "self"
      : /\b(?:an? (?:adjacent )?creature|the (?:same )?target|an ally|the chosen ally|the drinker|your (?:construct |animal )?companion|your eidolon|your familiar)\b/.test(whole) &&
          !/\b(?:on you|affecting you|within yourself|the imbiber's choice|on yourself or)\b/.test(whole)
        ? "target"
        : "self";
  return {
    slugs,
    any: null,
    choose,
    mode,
    reduce,
    critRaise,
    rank: r,
    mod,
    suppress: /instead suppress the effect until the beginning of your next turn/.test(whole),
    notFrom,
    onlyFrom,
    traits,
    poison,
    afflictions: [...new Set(afflictions)],
    onlyCondition,
    who,
  };
}
const skillSlug = w =>
  String(w ?? "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-");

/** The counteracting rank from a reading: { fixed } as is; a spell its cast rank; half the user's level; an item half its level. */
export function myRank(read, { castRank = null, level = 0, itemLevel = 0 } = {}) {
  const r = read?.rank ?? {};
  if (Number.isFinite(r.fixed)) return r.fixed;
  if (r.spell) return Number(castRank) || null;
  if (r.item) return halfUp(itemLevel);
  return halfUp(level);
}

/** The counteract rank of a source. src: { spell (bool), rank (a spell's cast rank, or a fixed rank), level }. */
export function theirRank(src) {
  if (!src) return null;
  if (src.spell && Number(src.rank) > 0) return Number(src.rank);
  if (Number.isFinite(Number(src.rank)) && src.rank != null && !src.spell) return Number(src.rank);
  if (Number.isFinite(Number(src.level)) && src.level != null) return halfUp(src.level);
  return null;
}

/** Can a reading reach a source? opt: { slugs, traits, spell, kind: "affliction"|..., afflictionTraits } */
export function reaches(read, opt) {
  if (!read || !opt) return false;
  const tr = new Set([...(opt.traits ?? []), ...(opt.afflictionTraits ?? [])]);
  if ((read.notFrom ?? []).some(t => tr.has(t))) return false;
  if (read.any === "spell") return !!opt.spell;
  if (opt.kind === "affliction" && (read.afflictions ?? []).some(t => tr.has(t)))
    return true; /* a poison or disease is counteracted whole */
  if (read.onlyFrom === "spell" && !opt.spell) return false;
  if ((opt.slugs ?? []).some(s => (read.slugs ?? []).includes(s))) return true;
  if ((read.traits ?? []).some(t => tr.has(t))) return true;
  return false;
}

/** One option's result. opt: { rank, dc, known }; roll: { total, die }; read; mine: the counteracting rank. Answers
    { state: "counteracted"|"failed"|"suppressed"|"reduced"|"raised"|"gm", degree, by }. */
export function outcomeFor(opt, roll, read, mine) {
  if (!opt?.known || !Number.isFinite(Number(opt.dc)) || !Number.isFinite(Number(opt.rank)) || !Number.isFinite(Number(mine)))
    return { state: "gm", degree: null };
  const degree = degreeFrom(roll.total, roll.die, opt.dc),
    ok = counteracted(degree, mine, opt.rank);
  if (read.mode === "reduce") {
    if (ok && read.reduce?.[degree]) return { state: "reduced", degree, by: read.reduce[degree] };
    if (degree === 0 && read.critRaise) return { state: "raised", degree, by: 1 };
    return { state: "failed", degree };
  }
  if (ok) return { state: "counteracted", degree };
  if (read.suppress && suppressInstead(degree, mine, opt.rank)) return { state: "suppressed", degree };
  return { state: "failed", degree };
}

const DEG = ["critical failure", "failure", "success", "critical success"];
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
export const nameOf = s =>
  String(s ?? "")
    .split("-")
    .map(cap)
    .join(" ");

/** The card's words. rec: the card record; gm: this page is a GM's. [lines] */
export function counterWords(rec, { gm = false } = {}) {
  if (!rec) return [];
  const who = (gm ? rec.targetName : (rec.publicName ?? rec.targetName)) ?? "the target",
    by = rec.source ?? "Counteract";
  const out = [];
  if (rec.state === "gm") return gm ? [`${by}: left to the GM (${rec.why ?? "nothing it can read"}).`] : [];
  if (rec.state === "nothing") return [`${by}: ${who} has nothing it can counteract.`];
  if (rec.state === "choose") return [`${by}: choose what to counteract on ${who}.`];
  if (rec.state === "roll")
    return [
      `${by}: roll the counteract check${
        rec.picked?.length
          ? ` against ${rec.options
              .filter(o => rec.picked.includes(o.key))
              .map(o => o.label)
              .join(", ")}`
          : ""
      }.`,
    ];
  if (rec.roll)
    out.push(
      gm || !rec.roll.gmOnly ? `${by}: counteract ${rec.roll.total}${gm && rec.mine != null ? ` at rank ${rec.mine}` : ""}.` : `${by}:`
    );
  for (const r0 of rec.rows ?? []) {
    if (r0.hidden && !gm) continue;
    const r = gm ? r0 : { ...r0, name: r0.pub ?? r0.name };
    const what = r.label ?? nameOf(r.slug);
    const detail = gm && r.dc != null ? ` (DC ${r.dc}, rank ${r.rank ?? "?"}${r.degree != null ? `, ${DEG[r.degree]}` : ""})` : "";
    if (r.state === "counteracted") out.push(`${what} on ${r.name}: counteracted, it ends${detail}.`);
    else if (r.state === "suppressed")
      out.push(`${what} on ${r.name}: suppressed until the start of ${r.until ?? "the caster"}'s next turn${detail}.`);
    else if (r.state === "reduced") out.push(`${what} on ${r.name}: lowered ${r.from} to ${r.to}${detail}.`);
    else if (r.state === "raised") out.push(`${what} on ${r.name}: raised ${r.from} to ${r.to} (critical failure)${detail}.`);
    else if (r.state === "held") out.push(`${what} on ${r.name}: not lowered, it is held${gm && r.why ? ` (${r.why})` : ""}.`);
    else if (r.state === "stuck")
      out.push(
        `${what} on ${r.name}: ${{ suppressed: "suppressed", reduced: "lowered", raised: "raised" }[r.did] ?? "counteracted"}${detail}, but it couldn't be changed${gm ? " (see the console): left to the GM, by hand" : ": the GM's to do"}.`
      );
    else if (r.state === "failed") out.push(`${what} on ${r.name}: not counteracted${detail}.`);
    else if (r.state === "nosuppress")
      out.push(
        `${what} on ${r.name}: not counteracted, but it would be suppressed until the caster's next turn; out of a fight that is the GM's call${detail}.`
      );
    else if (r.state === "gm" && gm)
      out.push(
        `${what} on ${r.name}: its ${r.dc == null ? "DC" : "rank"} isn't known; the GM compares ${rec.roll?.total ?? "the check"} with it${r.done ? ` (${r.done})` : ""}.`
      );
    else if (r.state === "gm") out.push(`${what} on ${r.name}: the GM's call.`);
  }
  if (rec.undone) out.push("Undone by the GM.");
  return out;
}
