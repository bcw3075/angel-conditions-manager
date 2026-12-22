/* Lowering by feats, actions and items (0.13.0, cm-9), pure logic: no Foundry globals, so the unit tests run it in plain Node.
   What a creature's own feats, items and effects say about its conditions as they arrive (B5: reduced as it arrives; B6: a flat
   check when it would gain one), at the end of a turn (an aura that lowers allies' frightened, or holds enemies' at 1), and what
   a feat, action or item does when it is used (D5: plain lowering). */
import { sentences, HOLD_CONDITIONS } from "./sourcelogic.mjs";
import { capSlug, num } from "./commonlogic.mjs";

const condAlt = HOLD_CONDITIONS.map(s => s.replace(/-/g, "[- ]")).join("|");
const slugOf = w =>
  String(w ?? "")
    .toLowerCase()
    .replace(/\s+/g, "-");
const named = t => [...new Set([...t.matchAll(new RegExp(`\\b(${condAlt})\\b`, "g"))].map(m => slugOf(m[1])))];
/** 0.14.4: dying isn't this feature's to lower (coming back from it is a feature of its own), so a use that names it is the GM's. */
const DYING = /\bdying\b/;

/** "Anytime you gain the frightened condition, reduce its value by 1" (Bravery, Friend of Fear, Cold Iron Stomach, Aura of Courage's
    first half, The Keep, The Fool, Guided Introspection's "to a minimum of 1"): [{ slug, by, min, avoid }]. avoid: a value cut to 0
    means it isn't gained at all. Status penalties ("reduce the status penalty you take") and durations are not values. */
export function readOnGain(text) {
  const out = [];
  for (const s of sentences(text)) {
    const t = s.toLowerCase();
    if (!/\b(?:whenever|anytime|any time|when|if)\b[^.]*\b(?:gain|become|becomes|would become|would gain)\b/.test(t)) continue;
    if (/\breduce the (?:status )?penalty\b|\breduce the duration\b|\bflat check\b/.test(t)) continue;
    const w = /\b(?:whenever|anytime|any time|when|if)\b[^.]*?\b(?:gain|become|becomes|would become|would gain)\b/.exec(t);
    const rest = t.slice(w.index),
      /* 0.14.4: its value is what is reduced, as it comes ("reduce its value by 1", "reduce the amount by 1"): not a value that goes down
         later ("reducing by 1 only when they see the sunset": Sunset Dependent; "this condition's value reduces by 1 at the start of each
         day"), nor something else ("the objects' Hardness is reduced by 5") */
      m = /\breduc\w*\b(?:(?!\bby\b)[^.])*?\b(?:value|amount|condition)\b[^.]*?\bby (\d+|one|two)\b(?:[^.]*?\bminimum of (\d+))?/.exec(rest);
    if (!m) continue;
    const head = rest.slice(0, m.index),
      slugs = named(head);
    for (const slug of slugs)
      out.push({ slug, by: num(m[1]) ?? 1, min: m[2] != null ? Number(m[2]) : 0, avoid: m[2] == null || Number(m[2]) === 0 });
  }
  return out;
}

/** "When you would gain the doomed condition, you can attempt a DC 17 flat check. On a success, you don't gain the doomed condition"
    (Evade Doom, Vigorous Health, Fortified Mind, Stubborn Persistence, The Theater): [{ slugs, dc, success: "avoid"|"reduce",
    notIfHas }]. A reaction ("Trigger You would gain ...") is not this: it is the player's choice. */
export function readWouldGain(text) {
  const out = [],
    all = sentences(text);
  for (let i = 0; i < all.length; i++) {
    const t = all[i].toLowerCase();
    if (/^trigger\b/.test(t)) continue;
    const m =
      /\b(?:when|whenever) you would (?:gain|become)\b(.*?)(?:,|\.)\s*(?:you can )?attempt a (?:dc (\d+) flat (?:check|save)|flat check)?/.exec(
        t
      );
    if (!m) continue;
    const dc = Number(m[2] ?? /\bdc (\d+)\b/.exec(t)?.[1] ?? NaN);
    if (!Number.isFinite(dc)) continue;
    const slugs = named(m[1]);
    if (!slugs.length) continue;
    const after = [t, all[i + 1]?.toLowerCase() ?? "", all[i + 2]?.toLowerCase() ?? ""].join(" ");
    const success = /on a success,? (?:reduce|you reduce)/.test(after)
      ? "reduce"
      : /on a success,? (?:you )?(?:don't|do not|aren't|are not) (?:gain|become)?|on a success,? you aren't/.test(after)
        ? "avoid"
        : null;
    if (!success) continue;
    out.push({ slugs, dc, success, notIfHas: /as long as you are not already/.test(t) });
  }
  return out;
}

/* 0.14.4: everyone the sentence names is held, with nothing more asked of them: "a creature frightened by your ...", "creatures in the aura
   who owe ...", "the affected creature" are not everyone in the aura, so they aren't read */
const AURA_FLOOR =
  /(?:^|[,;] |\band )(?:an? |your )?(living creatures?|creatures?|enem(?:y|ies))( (?:with)?in (?:your|the) [^.,]*?aura| (?:that|who) ends? (?:its|their) turn (?:with)?in (?:your|the) [^.,]*?aura| that enter the aura or start their turn within it become [a-z]+ \d+ and|) can(?:'t|not) (?:reduce|decrease|lower) (?:the value of )?(?:its|their) (\w+)(?: value| condition)? (?:below|lower than) (\d+)([^.]*)/;
const IN_AURA = /\b(?:with)?in (?:your|the) (?:[^.,]*? )?(?:aura|emanation)\b/;

/** An aura at the end of a turn, from a passive feature's text: { lower: [{ slug, by, who: "allies", when: "own-turn-end"|"their-turn-end", feet }],
    floor: [{ slug, min, who: "enemies", feet }] }. "At the end of your turn, each ally in your champion's aura reduces its frightened
    value by 1" (Aura of Courage); "an enemy that ends its turn in your champion's aura can't reduce the value of its frightened condition
    below 1" (Aura of Despair); "Any frightened ally that ends its turn in the aura reduces its frightened condition by 2 instead of 1"
    (Sublime Equestrian). The champion's aura is a 15-foot emanation. 0.14.4: who is also "creatures" ("A creature in the aura can't reduce
    its frightened condition below 1": Scarecrow's Leer) and "living"; a creature's aura opens its text with its size ("30 feet."). */
export function readTurnAura(text) {
  const lower = [],
    floor = [],
    all = sentences(text);
  const feetIn = t =>
    /champion's aura/.test(t)
      ? 15
      : Number(/(\d+)-foot (?:aura|emanation)|emanation\|distance:(\d+)|distance:(\d+)/.exec(t)?.slice(1).find(Boolean) ?? NaN);
  const whole = all.map(x => feetIn(x.toLowerCase())).find(Number.isFinite) ?? Number(/^(\d+) feet\.$/.exec(all[0] ?? "")?.[1] ?? NaN);
  for (const s of all) {
    const t = s.toLowerCase(),
      own = feetIn(t),
      feet = Number.isFinite(own) ? own : (whole ?? NaN);
    if (!Number.isFinite(feet)) continue;
    let m;
    if (
      (m =
        /at the end of (?:your|(?!each |an? )[^.,]*?'s) turn,? each ally in (?:your|the) [^.]*?aura reduces (?:its|their) (\w+) (?:value|condition)[^.]*? by (\d+)/.exec(
          t
        ))
    )
      lower.push({ slug: m[1], by: Number(m[2]), who: "allies", when: "own-turn-end", feet });
    else if (
      (m =
        /at the end of your turn,? at the same time you would reduce your (\w+) value by 1, you reduce the \w+ value of all allies within your [^.]*?aura by (\d+)/.exec(
          t
        ))
    )
      lower.push({ slug: m[1], by: Number(m[2]), who: "allies", when: "own-turn-end", feet });
    else if ((m = /(\w+) ally that ends its turn in the aura reduces its (\w+) condition by (\d+) instead of 1/.exec(t)))
      lower.push({ slug: m[2], by: Number(m[3]), who: "allies", when: "their-turn-end", feet, instead: true });
    else if ((m = AURA_FLOOR.exec(t)) && IN_AURA.test(`${m[2]} ${m[5]}`))
      floor.push({
        slug: m[3],
        min: Number(m[4]),
        who: m[1].startsWith("enem") ? "enemies" : m[1].startsWith("living") ? "living" : "creatures",
        feet,
      });
  }
  return { lower, floor };
}

/** 0.14.3: a removal the use itself doesn't do: one that can't happen, a save or a bonus "to remove" it, a later act that would, or a
    limit on how it goes down (Everflowing Revelry, Zombie Dedication, Curse of Defiled Idols, Nightmare Fuel). */
const LATER =
  /\b(?:can't|cannot|attempts?|saves?|saving throws?|need to|avoid)\b[^.;]*\bremov|\bcan (?!remove\b)[^.;]*\bto remove\b|\bcan only (?:reduc|decreas|lower|remov)/;

/** What a feat, action or item does to conditions when it is used (D5): { rows: [{ who: "self"|"target"|"allies"|"self+allies",
    feet, slugs, by, end, pick }], gm: [words left to the GM] }. by: Infinity to remove. pick: one of the slugs is chosen. A sentence
    that hangs on something else (a success, a hit, "when you", "if") is left out: it isn't what the use does by itself. */
export function readUse(text) {
  const rows = [],
    gm = [];
  /* a degree's paragraph (Critical Success, Success, ...) hangs on a check: left to the GM, never read as the use itself */
  const paras = String(text ?? "")
    .split(/<\/p>|<br\s*\/?>|\n+/)
    .filter(p => p.trim());
  const list = paras.flatMap(p => {
    /* 0.14.4: "Reduce your frightened condition value by 1, and attempt a Fortitude save to ..." (Shake it Off): the save's part hangs on
       its degree, the first part doesn't */
    const ss = sentences(p).flatMap(x => x.split(/(?<=\bby (?:\d+|one|two)), and (?=attempt\b)/i));
    return /^\s*(?:<[^>]+>\s*)*(?:critical success|success|failure|critical failure)\b/i.test(p.replace(/<[^>]+>/g, " ").trim())
      ? ss.map(x => ({ s: x, degree: true }))
      : ss.map(x => ({ s: x }));
  });
  for (const { s, degree } of list) {
    const t = s
      .toLowerCase()
      .replace(/^effect\s+/, "")
      .replace(/^when you (?:activate|apply|use|eat|drink|consume|slather)[^,]*,\s*/, "")
      .replace(/^when you have the (?:\w+ )?condition,\s*/, "");
    if (degree) {
      if (/\b(?:reduc|decreas|lower|remov)\w*\b/.test(t) && named(t).length) gm.push(s);
      continue;
    }
    if (!/\b(?:reduc|decreas|lower|remov)\w*\b/.test(t) || !named(t).length) continue;
    if (/^(?:critical success|success|failure|critical failure|trigger|requirements?|frequency)\b/.test(t)) continue;
    if (/\b(?:when you|whenever|if you|if the|on a (?:hit|success|critical)|the first time|at the (?:end|start|beginning) of)\b/.test(t)) {
      gm.push(s);
      continue;
    }
    /* 0.14.3: something to do later ("The creature can use an Interact action to ... remove the dazzled condition": Fey Flicker) */
    if (/(?<!\byou )\bcan (?:use|spend|take) (?:an?|one|two|\d) (?:[a-z-]+ )?(?:inter)?actions?\b/.test(t) || LATER.test(t)) {
      gm.push(s);
      continue;
    }
    if (/\bchoose one\b|\bone of the following\b/.test(t)) {
      const opts = [...t.matchAll(/\b(reduce|remove)\b([^;.]*?)(?:\bby (\d+)\b|;|,? or (?=reduce|remove)|\.|$)/g)].flatMap(m =>
        named(m[2]).map(slug => ({ slug, by: m[1] === "remove" ? Infinity : Number(m[3] ?? 1) }))
      );
      if (opts.length) {
        rows.push({ who: "self", feet: null, slugs: opts.map(o => o.slug), by: null, options: opts, pick: true });
        continue;
      }
    }
    const m2 = new RegExp(
      `\\b(?:your|their|its|the) ((?:${condAlt})(?: (?:value|condition))?) (?:decreases|is reduced|is lowered) by (\\d+|one|two)\\b`
    ).exec(t);
    const m1 = !m2 && new RegExp(`\\b(?:reduc\\w*|decreas\\w*|lower\\w*)\\b(.*?)\\bby (\\d+|one|two)\\b`).exec(t);
    const m = m2 || (m1 && !/\bincreas/.test(m1[1]) ? m1 : null); /* 0.14.3: "reduced to 1 Hit Point, ... and increase your wounded value by 1" raises it */
    const rm = !m && new RegExp(`\\bremov\\w*\\b (?:the |your )?(?:«)?(${condAlt})`).exec(t);
    if (!m && !rm) {
      gm.push(s);
      continue;
    }
    const span = m ? m[1] : rm[1],
      slugs = named(span);
    if (!slugs.length) {
      gm.push(s);
      continue;
    }
    const dying = DYING.test(span);
    if (dying) gm.push(s); /* 0.14.4: "reduces their doomed or dying condition by 1" (Steal Death): doomed is offered, dying is the GM's */
    const pick =
      (slugs.length > 1 || dying) &&
      /\bor\b/.test(span) &&
      !/\band\b/.test(span.replace(/\b(\w+) and (\w+) conditions? values?\b/, "")) &&
      /\bone\b|\bor\b/.test(span);
    /* 0.14.3: whose condition it is, said right at it: "your drained condition" is the user's whatever else the sentence names (Harvest
       Blood's "that creature's spells"); "... condition values of adjacent allies" is theirs (Comforting Presence) */
    const mine = new RegExp(`\\byour (?:(?!all(?:y|ies)|target|companion|familiar)[a-z'-]+,? ){0,3}?(?:${condAlt})\\b`).test(m ? m[0] : rm[0]),
      beside = /\badjacent allies\b/.test(span);
    if (beside) {
      rows.push({ who: "allies", feet: 5, slugs, by: m ? num(m[2]) : Infinity, pick });
      gm.push(s); /* the rest of the sentence ("and increase your ...") is said to the GM */
      continue;
    }
    const either = /\bon yourself or (?:a|an|another) (?:[a-z]+ )?(?:creature|ally)\b/.test(t);
    const feet = Number(/emanation\|distance:(\d+)|(\d+)-foot emanation|within (\d+) feet/.exec(t)?.slice(1).find(Boolean) ?? NaN);
    const who = /\byou and (?:all |each )?(?:allies|ally|your allies)\b|\byour allies within\b.*\band you\b/.test(t)
      ? "self+allies"
      : mine
        ? "self"
        : either
          ? "target" /* no one targeted: the user (`orSelf`) */
      : /\beach (?:affected )?ally\b|\ball allies\b|\beach ally\b|\beach of them\b/.test(t)
        ? "allies"
        : /\b(?:the target|target's|the creature|that creature|the ally|that ally|the triggering (?:ally|creature)|an adjacent creature|the drinker|the knight|the targets)\b/.test(
              t
            )
          ? "target"
          : /\byou\b|\byour\b/.test(t)
            ? "self"
            : null;
    if (!who) {
      gm.push(s);
      continue;
    }
    rows.push({ who, feet: Number.isFinite(feet) ? feet : null, slugs, by: m ? num(m[2]) : Infinity, pick, ...(either && !mine ? { orSelf: true } : {}) });
  }
  return { rows, gm };
}

/** 0.14.2 (part 3, B7): a creature's own rule that swaps a condition as it arrives. "Any time they would be affected by the Fleeing
    condition, the special forces unit is instead Slowed 2 for the same duration." (No Retreat: by itself); a reaction "Trigger You would
    gain the Fleeing condition. ... Instead of becoming fleeing, you become Stupefied 1 for as long you would be fleeing. If you have the
    frightened condition, decrease its value by 1." (Commitment to Valor: offered as a button, the player's choice). Answers
    [{ from, to, value, choice, lower: [{ slug, by }] }]. A rule for another creature ("you can choose to have it instead become ...",
    a companion), a choice with no value, or a condition this module doesn't put on is left out. */
export function readInstead(text, { reaction = false } = {}) {
  const t = String(text ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/@UUID\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/\s+/g, " ")
    .toLowerCase();
  const out = [];
  const a =
    /\b(?:any time|anytime|whenever|when|if) (?:they|it|you|the [a-z ,'-]+?) would (?:be affected by|gain|become) the ([a-z-]+) condition,? (?:the [a-z ,'-]+? |they |it |you )?(?:is|are|become|becomes) instead ([a-z-]+)(?: (\d+))?( for the same duration)?/.exec(
      t
    );
  if (a && !reaction && condAlt && new RegExp(`^(?:${condAlt})$`).test(a[1]) && new RegExp(`^(?:${condAlt})$`).test(a[2]))
    out.push({ from: a[1], to: a[2], value: a[3] ? Number(a[3]) : null, choice: false, lower: [] });
  if (reaction && /\btrigger you would (?:gain|become) the ([a-z-]+) condition\b/.test(t)) {
    const b = /\binstead of becoming ([a-z-]+), you become ([a-z-]+)(?: (\d+))? for as long (?:as )?you would be \1\b/.exec(t);
    if (b && new RegExp(`^(?:${condAlt})$`).test(b[1]) && new RegExp(`^(?:${condAlt})$`).test(b[2])) {
      const lower = [...t.matchAll(/\bif you have the ([a-z-]+) condition, (?:decrease|reduce) its value by (\d+)/g)].map(m => ({
        slug: m[1],
        by: Number(m[2]),
      }));
      out.push({ from: b[1], to: b[2], value: b[3] ? Number(b[3]) : null, choice: true, lower });
    }
  }
  return out;
}

/** Words for the lowering card. rows: [{ name, slug, from, to, blocked, why, hidden }]. */
export function lowerWords(source, rows, { gm = true, undone = false } = {}) {
  const shown = rows.filter(r => gm || !r.hidden);
  if (!shown.length) return [];
  const one = r =>
    r.blocked === "lock"
      ? `${r.name}: ${cap(r.slug)} can't be lowered${gm && r.why ? ` (${r.why})` : ""}`
      : r.blocked === "floor"
        ? `${r.name}: ${cap(r.slug)} is held at ${r.from}${gm && r.why ? ` (${r.why})` : ""}`
        : r.blocked === "none"
          ? `${r.name}: no ${r.slug.replace(/-/g, " ")}`
          : r.avoided
            ? `${r.name}: avoided ${r.slug.replace(/-/g, " ")}${r.why ? ` (${r.why})` : ""}`
            : `${r.name}: ${cap(r.slug)} ${r.from} → ${r.to}${r.to === 0 ? " (gone)" : ""}${r.floor && r.to === r.floor ? `, held at ${r.floor}` : ""}`;
  return [`${source}${undone ? " (undone by the GM)" : ""}:`, ...shown.map(one)];
}
const cap = capSlug;
