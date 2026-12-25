/* Abilities that fire when their creature takes damage (0.12.0, cm-8), pure logic: reading a monster's passive ability ("Whenever the
   festrog takes piercing or slashing damage, creatures adjacent to the festrog take 1d4 poison damage (DC 14 basic Reflex save)"),
   deciding whether a blow sets it off, and the card's words. No Foundry globals: run by the unit tests. */
import { cap } from "./commonlogic.mjs";
import { powerOf } from "./dclogic.mjs";

export const PHYSICAL = ["bludgeoning", "piercing", "slashing"];
export const ENERGY = ["acid", "cold", "electricity", "fire", "force", "sonic", "vitality", "void"];
export const DAMAGE_TYPES = [...PHYSICAL, ...ENERGY, "bleed", "mental", "poison", "spirit", "untyped"];
const CONDITIONS = [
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
  "prone",
  "quickened",
  "restrained",
  "sickened",
  "slowed",
  "stunned",
  "stupefied",
  "unconscious",
];
/** Words that make a sentence's subject someone other than the creature itself ("Whenever a creature within 5 feet ... takes"). */
const OTHERS = new Set([
  "creature",
  "creatures",
  "victim",
  "target",
  "targets",
  "opponent",
  "enemy",
  "enemies",
  "ally",
  "allies",
  "humanoid",
  "attacker",
  "tongue",
  "shell",
  "item",
  "armor",
  "master",
  "puppet",
  "servitor",
  "spirit",
  "skin",
  "wand",
  "chariot",
  "host",
  "rider",
  "mount",
]);
const PRONOUNS = new Set(["it", "they", "he", "she"]);

/** The inline links of an ability's HTML, read with their brackets balanced: [{ kind: "Damage"|"Check"|"Template"|"UUID"|..., inner,
    label, at, end }]. PF2e writes "@Damage[1d4[poison]]" with brackets inside (tools repo traps: numbers are inline rolls and links). */
export function inlineLinks(html) {
  const s = String(html ?? ""),
    out = [];
  const re = /@(\w+)\[/g;
  let m;
  while ((m = re.exec(s))) {
    let depth = 1,
      i = m.index + m[0].length;
    for (; i < s.length && depth; i++) {
      if (s[i] === "[") depth++;
      else if (s[i] === "]") depth--;
    }
    if (depth) break;
    const inner = s.slice(m.index + m[0].length, i - 1);
    let label = null,
      end = i;
    if (s[i] === "{") {
      const j = s.indexOf("}", i);
      if (j > 0) {
        label = s.slice(i + 1, j);
        end = j + 1;
      }
    }
    out.push({ kind: m[1], inner, label, at: m.index, end });
    re.lastIndex = end;
  }
  return out;
}

/** "@Damage[...]" parts: [{ formula, type, persistent }] ("2d10[poison]|options:area-damage", "1d4[persistent,bleed]", "17[piercing],5[poison]"). */
export function damageParts(inner) {
  const body = String(inner ?? "").split("|")[0],
    out = [];
  const re = /(\([^()]*\)|[^,[\]]+)\[([^\]]*)\]/g;
  let m;
  while ((m = re.exec(body))) {
    const tags = m[2].split(",").map(x => x.trim().toLowerCase());
    const type = tags.find(t => DAMAGE_TYPES.includes(t)) ?? "untyped";
    out.push({ formula: m[1].replace(/^\((.*)\)$/, "$1").trim(), type, persistent: tags.includes("persistent") });
  }
  return out;
}

/** "@Check[...]": { stat, dc, basic, options } or null. */
export function checkOf(inner) {
  const parts = String(inner ?? "").split("|"),
    stat = parts[0]
      .replace(/^type:/, "")
      .trim()
      .toLowerCase();
  const dc = Number(parts.map(p => /^dc:(\d+)/.exec(p.trim())?.[1]).find(Boolean));
  const options = parts
    .map(p => /^options:(.*)$/.exec(p.trim())?.[1])
    .filter(Boolean)
    .flatMap(x => x.split(","))
    .map(x => x.trim());
  return { stat, dc: Number.isFinite(dc) ? dc : null, basic: parts.some(p => p.trim() === "basic"), options };
}

/** The words of the text with every link turned into plain words ("@Damage[1d4[poison]]" into "1d4 poison", a link into its label). */
export const wordsOf = html => wordsAndLinks(html).text;

/** The words, and each link with `wat`: where its words start in them (review 0.12.0, 2: only the links from the trigger on count). */
export function wordsAndLinks(html) {
  const s = String(html ?? ""),
    links = [];
  const plainPart = x =>
    x
      .replace(/\[\[[^\]]*\]\]\{([^}]*)\}/g, "$1")
      .replace(/\[\[[^\]]*\]\]/g, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&#39;|&rsquo;/g, "'")
      .replace(/\s+/g, " ");
  let out = "",
    at = 0;
  const add = piece => {
    if (out.endsWith(" ") && piece.startsWith(" ")) piece = piece.slice(1);
    if (!out && piece.startsWith(" ")) piece = piece.slice(1);
    out += piece;
  };
  for (const l of inlineLinks(s)) {
    add(plainPart(s.slice(at, l.at)));
    let w;
    if (l.label) w = l.label;
    else if (l.kind === "Damage")
      w = damageParts(l.inner)
        .map(d => `${d.formula} ${d.persistent ? "persistent " : ""}${d.type}`)
        .join(" plus ");
    else if (l.kind === "Check") {
      const c = checkOf(l.inner);
      w = `${c.dc ? `DC ${c.dc} ` : ""}${c.basic ? "basic " : ""}${c.stat.charAt(0).toUpperCase()}${c.stat.slice(1)}`;
    } else if (l.kind === "Template") w = l.inner.replace(/type:/, "").split("|").join(" ");
    else w = l.inner.split(".").pop();
    w = plainPart(w);
    links.push({ ...l, wat: out.length });
    add(w);
    at = l.end;
  }
  add(plainPart(s.slice(at)));
  return { text: out.replace(/\s+$/, ""), links };
}

const singular = w => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
/** Is a sentence's subject the creature itself? A pronoun, or a name word of its (not "a creature within 5 feet of the graffiti"). */
export function isSelf(subject, names = []) {
  const words = String(subject ?? "")
    .toLowerCase()
    .replace(/[^a-z\s'-]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .filter(w => !["the", "a", "an"].includes(w));
  if (!words.length) return false;
  if (PRONOUNS.has(words[0]) && words.length === 1) return true;
  if (words.slice(0, 3).some(w => OTHERS.has(singular(w)) || w === "another" || w === "each")) return false;
  /* review 0.12.0, 10: a token renamed "Strange Creature" doesn't make "creature" its own word */
  const own = new Set(
    names
      .flatMap(n =>
        String(n ?? "")
          .toLowerCase()
          .replace(/\([^)]*\)/g, " ")
          .replace(/[^a-z\s'-]/g, " ")
          .split(/\s+/)
      )
      .filter(w => w.length >= 3)
      .map(singular)
      .filter(w => !OTHERS.has(w) && !["strange", "unknown", "mysterious", "the"].includes(w))
  );
  return words.slice(0, 3).some(w => own.has(singular(w)));
}

/** The damage types a trigger's words name ("piercing or slashing", "physical", "electricity or fire"), or null when a word is unknown. */
export function typesNamed(words) {
  const ws = String(words ?? "")
    .toLowerCase()
    .replace(/,|\bor\b|\band\b/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const out = new Set();
  for (const w of ws) {
    if (w === "physical") PHYSICAL.forEach(t => out.add(t));
    else if (w === "energy") ENERGY.forEach(t => out.add(t));
    else if (w === "persistent") continue;
    else if (w === "lightning") out.add("electricity");
    else if (DAMAGE_TYPES.includes(w)) out.add(w);
    else return null;
  }
  return [...out];
}

/** The creature a sentence's subject names, by one of its own names, or by a bare creature trait of its ("the protean" in the ability of a
    protean with a name of its own; 0.14.4). */
const names1 = (subject, names, kinds) => {
  if (isSelf(subject, names)) return true;
  const w = String(subject ?? "")
    .toLowerCase()
    .trim()
    .replace(/^(?:the|a|an)\s+/, "");
  return !OTHERS.has(w) && kinds.includes(w);
};

const LIST = "[\\w-]+(?:(?:, or |, | or )[\\w-]+)*";
const list = s => s.split(/, or |, | or /).filter(Boolean);
/** What one "from ..." / "by ..." says of the blow, as conditions `setsOff` can judge, or null when it can't be judged from a blow. */
function qualifierOf(q) {
  const s = String(q ?? "")
    .trim()
    .toLowerCase()
    .replace(/[.,;]$/, "");
  if (!s) return {};
  const typed = (words, more = {}) => {
    const ty = typesNamed(words);
    return ty?.length ? { types: ty, ...more } : null;
  };
  let m;
  if (/^(?:a|an)(?: attacker's)? critical hit$/.test(s)) return { crit: true };
  if (/^an? (?:enemy|foe)$/.test(s)) return { enemy: true };
  if ((m = /^(?:its|their|his|her) (\w+) weakness$/.exec(s))) return { trait: m[1] };
  /* 0.14.4: "an area effect" is no trait: PF2e marks such a blow with roll options of its own */
  if (/^an area(?: or splash)? effect$/.test(s)) return { area: true };
  if (/^a single (?:source|effect|attack or effect)$/.test(s)) return {};
  if (/^(?:an?|any)(?: single)?(?: weapon)? (?:attack|strike)$/.test(s)) return { attack: true };
  if (/^(?:an?|any) melee (?:attack|strike)$/.test(s)) return { attack: true, melee: true };
  if ((m = /^(?:an?|any) attack that deals (.+?) damage$/.exec(s))) return typed(m[1], { attack: true });
  if ((m = /^an? (\w+) (?:attack|weapon)$/.exec(s))) return typed(m[1], { attack: true });
  if ((m = /^(\w+) energy$/.exec(s))) return typed(m[1]);
  if ((m = /^a source other than (.+)$/.exec(s))) return { except: m[1] };
  if ((m = new RegExp(`^an? (spell|(?:spell or )?(?:effect|ability)) with the (${LIST}) trait$`).exec(s)))
    return { trait: list(m[2]), ...(m[1] === "spell" ? { spell: true } : {}) };
  /* what a weapon is made of isn't on its card: a weapon's Strike asks the GM (the elemental dragons' Countered by and Fed by) */
  if ((m = new RegExp(`^an? (metal) (?:item|weapon) or (?:an )?effect with the (${LIST}) trait$`).exec(s)))
    return { trait: list(m[2]), made: m[1] };
  if ((m = new RegExp(`^a weapon made primarily of (\\w+) or affected by a spell with the (${LIST}) trait$`).exec(s)))
    return { trait: list(m[2]), spell: true, made: m[1] };
  if (/^a spell or unarmed strike of a creature with the metal trait, or a metallic weapon$/.test(s))
    return { trait: ["metal"], of: true, made: "metal" };
  if ((m = /^an? (\w+) effect$/.exec(s))) return { trait: m[1] };
  return null;
}
/** The longest part of the words that can be judged: "a critical hit or is affected by a Shatter spell" holds "a critical hit". */
function qualifier(q) {
  let s = String(q ?? "").trim();
  for (;;) {
    const got = qualifierOf(s);
    if (got) return got;
    const cut = Math.max(...[" or ", " and ", ","].map(x => s.lastIndexOf(x)));
    if (cut <= 0) return null;
    s = s.slice(0, cut).trim();
  }
}

const VERBS = "takes?|suffers?|is dealt|is damaged by|is struck by|is hit by|(?:is|are) critically hit";
/* 0.14.4: "Immediately after it takes ...", "Any time it takes ..." */
const WHEN = "whenever|when|each time|every time|any ?time|the first time each round(?: that)?|immediately after|after|if";
const HEAD = new RegExp(`\\b(${WHEN})\\s+(.{1,80}?)\\s+(would\\s+)?(?:ever\\s+)?(${VERBS})(?=[\\s,.;])\\s*(.*)$`, "i");
/** The words of a trigger, without what follows from it: up to the first comma that ends it ("takes acid, electricity, or sonic damage"
    and "takes fire damage, takes a critical hit, or ..." go on past one). */
function clauseOf(verb, rest) {
  const parts = rest.split(/(?<=,|;)/);
  let out = parts.shift() ?? "";
  const open = () =>
    (/^(?:takes?|suffers?|is dealt)$/i.test(verb) && !/\bdamage\b|\bcritical hit\b/i.test(out)) || /\bdeals?\b(?!.*\bdamage\b)/i.test(out);
  while (parts.length && !out.trim().endsWith(";") && (open() || new RegExp(`^\\s*(?:or\\b|(?:${VERBS})\\b)`, "i").test(parts[0])))
    out += parts.shift();
  return out.trim().replace(/[.,;]$/, "");
}

/** One "takes ..." of a trigger, as the conditions a blow is judged by (see `setsOff`), or null. `unsure`: the rest of it can't be judged. */
function conditionOf(verb, words) {
  const v = verb.toLowerCase(),
    rest = words.trim();
  let m;
  /* "is critically hit", "takes a critical hit": 0.14.4. What it can't judge after that leaves it to the GM */
  const crit = tail => {
    const q = tail.trim().replace(/^(?:by|from|with)\s+(?!or\b)/i, "");
    const got = !q || /^or\b/i.test(q) ? {} : qualifier(q);
    return got ? { types: null, crit: true, ...got } : { types: null, crit: true, unsure: true };
  };
  if (/critically hit$/.test(v)) return crit(rest);
  if (v === "is damaged by") {
    if ((m = /^(?:an? )?(?:attacker's )?critical hit\b/i.exec(rest))) return { types: null, crit: true };
    const q = qualifier(rest);
    return q ? { types: null, ...q } : null;
  }
  if (v === "is struck by" || v === "is hit by") {
    if ((m = /^a critical hit that deals (.+?) damage\b/i.exec(rest))) {
      const ty = typesNamed(m[1]);
      return ty ? { types: ty, crit: true } : null;
    }
    if ((m = /^an attack( or effect)? that would deal (.+?) damage\b/i.exec(rest))) {
      const ty = typesNamed(m[2]);
      return ty ? { types: ty, ...(m[1] ? {} : { attack: true }), would: true } : null;
    } /* "would deal": sets it off even when immune (live test 0.12.0: black pudding) */
    const q = /^a weapon made\b/i.test(rest) ? qualifier(rest) : null;
    return q ? { types: null, ...q } : null;
  }
  if ((m = /^(?:an?|any) critical hit\b(.*)$/i.exec(rest))) return crit(m[1]);
  m = /^(?:any (?:amount of )?)?(?:(?:at least|more than) (\d+) |(\d+) (?:or more )?)?(?:([a-z ,]+?) )?damage\b(.*)$/i.exec(rest);
  if (!m) return null;
  const named = (m[3] ?? "").replace(/^hit point$/i, ""),
    ty = named ? typesNamed(named) : [],
    n = m[1] ?? m[2],
    out = {
      types: ty?.length ? ty : null,
      ...(n ? { min: Number(n) + (/^more than/i.test(rest) ? 1 : 0) } : {}),
      ...(/^persistent \w+$/i.test(named) ? { persistent: true } : {}),
    };
  if (!ty) return null;
  let tail = m[4].trim();
  /* 0.14.4 (Tallow Ooze): prevented or not, the damage counts */
  if (/^\(even if that damage is prevented\b/i.test(tail)) return { ...out, even: true };
  tail = tail.replace(/^beyond (?:its|their) resistance\b/i, "").trim();
  if (!tail || /^[,;]|^(?:or|and)\b|^if not for\b|^\(if it weren't\b/i.test(tail)) return out;
  if ((m = /^(?:from|by) (.+?)(?: beyond (?:its|their) resistance)?$/i.exec(tail))) {
    const q = qualifier(m[1]);
    /* "damage from a piercing attack" names the type itself */
    if (q) return { ...out, ...q, types: q.types ?? out.types };
  }
  /* the type is right and the rest can't be judged ("while it has a swollen tumor"): the GM says. Any damage at all from something
     unknown ("from Striding into hazardous terrain") is left out, as before */
  return out.types && /^(?:from|by|while|to which)\b/i.test(tail) ? { ...out, unsure: true } : null;
}

/** The first trigger in an ability's text, from character `from` on: { subject, would, types (null: any), crit, min, enemy, trait (one or
    a list), attack, extra, sentence, at, or: [more of the same, any of which does] } or null when the text has no damage trigger on the
    creature itself that a blow can decide. `kinds`: the creature's own traits. */
export function triggerOf(html, names = [], { aura = false, kinds = [], from = 0 } = {}) {
  const text = wordsOf(html);
  const sentences = text.split(/(?<=[.!?])\s+/);
  let at = 0;
  for (const sentence of sentences) {
    const s = sentence;
    const head = at >= from ? HEAD.exec(s) : null;
    if (head) {
      const subject = head[2],
        would = !!head[3],
        verb = head[4].toLowerCase();
      /* "a lagofir or a creature coated in its oil": the first is enough. A comma: the "takes" is what follows, not the trigger */
      const subj = /,/.test(subject) ? "" : subject.replace(/\b(?:that|or)\b.*$/i, ""),
        pronoun = PRONOUNS.has(subj.trim().toLowerCase()),
        lead = s.slice(0, head.index).trim();
      /* review 0.12.0, 2: in an aura's text a bare "it" can be the creature in the aura (a "she" is the one the text names) */
      const self = names1(subj, names, kinds) && !(aura && /^(?:it|they)$/i.test(subj.trim()));
      /* 0.14.4: "a zombie's cybernetics are disabled if it takes ...": the "it" is whoever the sentence speaks of; "only if" sets nothing off */
      const mine =
        !pronoun ||
        names1(lead.replace(/'s\b/g, ""), names, kinds) ||
        !lead.toLowerCase().split(/[^a-z]+/).some(x => OTHERS.has(singular(x)));
      if (self && mine && !/\bonly$/i.test(lead)) {
        const clause = clauseOf(verb, head[5]);
        const more = clause.split(new RegExp(`(?:,\\s*|\\s+)(?:or\\s+)?(?=(?:${VERBS})\\b)|\\s+or\\s+(?=(?:an? critical hit|\\d+ (?:\\w+ )?damage)\\b)`, "i"));
        const conds = [];
        more.forEach((p, i) => {
          const vb = i ? new RegExp(`^(${VERBS})\\b`, "i").exec(p) : null;
          const c = conditionOf(i ? (vb?.[1] ?? "takes") : verb, vb ? p.slice(vb[0].length) : p);
          if (c) conds.push(c);
        });
        const t = conds[0];
        if (t) {
          const full = c => ({
            would: would || !!c.would,
            types: c.types ?? null,
            crit: !!c.crit,
            min: c.min ?? null,
            enemy: !!c.enemy,
            trait: c.trait ?? null,
            attack: !!c.attack,
            ...Object.fromEntries(
              ["area", "melee", "spell", "persistent", "even", "made", "of", "except"].filter(k => c[k]).map(k => [k, c[k]])
            ),
          });
          return {
            subject: subject.trim(),
            ...full(t),
            ...(conds.length > 1 ? { or: conds.slice(1).map(full) } : {}),
            sentence: s,
            at,
            /* a condition a blow can't judge: "a creature that...", "a Large ooze" (its split halves share the block), "...and it has 10 or more HP"
             (live sweep 0.12.0: Pyronite Ooze's explosion) */
            extra:
              conds.some(c => c.unsure) ||
              /\bthat\b/i.test(subject) ||
              /\b(?:tiny|small|medium|large|huge|gargantuan)\b/i.test(subject) ||
              /\bfirst time each round\b/i.test(head[1]) ||
              /\band (?:it |they )?(?:has|have|is|are)\b/i.test(clause),
          };
        }
      }
    }
    at += s.length + 1;
  }
  return null;
}

/** How far a splash reaches: "adjacent" 5, "within 30 feet" 30, an emanation's distance; "aimed" for a cone, line or burst (the GM aims
    it); null when nothing says. */
export function reachOf(html, words) {
  const links = inlineLinks(html).filter(l => l.kind === "Template");
  for (const l of links) {
    const parts = l.inner.split("|").map(p => p.trim()),
      type = parts[0].replace(/^type:/, ""),
      d = Number(parts.map(p => /^distance:(\d+)/.exec(p)?.[1]).find(Boolean));
    if (type === "emanation" && Number.isFinite(d)) return d;
    if (["cone", "line", "burst"].includes(type)) return "aimed";
  }
  if (/\badjacent\b/i.test(words)) return 5;
  const m = /\bwithin (\d+) (?:feet|foot)\b/i.exec(words);
  return m ? Number(m[1]) : null;
}

/** What the ability does once set off, from the text after its trigger: { auto: [parts], gm: true when anything is left to the GM }.
    Parts: { kind: "splash", reach, damage: [{ formula, type }], save: { stat, dc }, options } (a basic save, everyone in reach),
    { kind: "effect", uuid, name } (a creature effect on itself), { kind: "condition", slug, value, duration } (on itself),
    { kind: "persistent", formula, type } (on itself). Anything else (an aimed area, a save that isn't basic, a flat check first, a split,
    words this can't act on) leaves the ability to the GM, who gets the card's reminder. */
export function effectOf(html, trig, names = [], next = null) {
  const s = String(html ?? ""),
    wl = wordsAndLinks(s),
    words = wl.text,
    auto = [];
  /* review 0.12.0, 2: only what comes from the trigger sentence on (an aura's own damage and DC before it are not the ability's) */
  /* live test 0.12.0 (Tallow Ooze): a second trigger later in the text ("whenever it is dealt cold damage...") has its own parts; only this
     trigger's part is read, and the GM gets the rest */
  const from = trig?.at ?? 0,
    past = from + (trig?.sentence?.length ?? 0);
  const nx = /\b(?:whenever|when|each time|every time)\b[^.]*?\b(?:takes?|is dealt|is damaged|is struck|is hit)\b/i.exec(words.slice(past));
  /* 0.14.4: a second trigger that has a reading of its own (`next`: where its sentence starts) isn't the GM's */
  const own = next != null && (!nx || past + nx.index >= next),
    cut = own ? next : nx ? past + nx.index : Infinity;
  const links = wl.links.filter(l => l.wat >= from && l.wat < cut);
  /* review 0.12.0, 1: a subject this can't judge ("a blob that has 10 or more HP") leaves it all to the GM */
  if (trig?.extra) return { auto: [], gm: true };
  let gm = !!trig?.would || (cut < Infinity && !own);
  const checks = links.filter(l => l.kind === "Check").map(l => checkOf(l.inner));
  const damage = links.filter(l => l.kind === "Damage").flatMap(l => damageParts(l.inner));
  if (checks.some(c => c.stat === "flat")) return { auto: [], gm: true };
  /* 0.14.4 (Exploding Guts): "Roll 1d4 to determine what effect this has": a table is the GM's */
  if (/\broll\b[^.]*\bto determine\b/i.test(words.slice(from, cut))) return { auto: [], gm: true };
  const saves = checks.filter(c => ["fortitude", "reflex", "will"].includes(c.stat));
  const after = words.slice(from, cut === Infinity ? undefined : cut);
  if (saves.length) {
    const reach = reachOf(
        links
          .filter(l => l.kind === "Template")
          .map(l => `@Template[${l.inner}]`)
          .join(" "),
        after
      ),
      save = saves[0],
      hits = damage.filter(d => !d.persistent);
    if (damage.some(d => d.persistent)) gm = true; /* review 0.12.0, 4: persistent damage in a splash is the GM's */
    const toOthers = /\b(?:creatures?|each creature|all creatures)\b/i.test(after) && !/\battack(?:ing|er)\b/i.test(after);
    if (saves.length === 1 && save.basic && save.dc && typeof reach === "number" && hits.length && toOthers && !/\bnon-\w+/i.test(after)) {
      auto.push({
        kind: "splash",
        reach,
        ...(/\bincluding itself\b/i.test(after) ? { self: true } : {}),
        damage: hits.map(d => ({ formula: d.formula, type: d.type })),
        save: { stat: save.stat, dc: save.dc },
        options: save.options,
      });
      /* more text after the save than the splash itself (Spewing Bile's lost abilities, Sanguine Spray's snakes): the GM reads the rest */
      const tail = after.replace(/^[^]*?\bsave\)?\.?/i, "").trim();
      if (tail.length > 0) gm = true;
    } else gm = true;
    return { auto, gm: gm || !auto.length };
  }
  /* on itself: a creature effect it links, conditions it becomes, persistent damage it gains */
  const fx = links.filter(l => l.kind === "UUID" && /\.bestiary-effects\.Item\./.test(l.inner));
  for (const l of fx)
    auto.push({ kind: "effect", uuid: l.inner.trim(), name: (l.label ?? "").replace(/^Effect:\s*/i, "") || "its effect" });
  if (!fx.length) {
    for (const l of links.filter(x => x.kind === "UUID" && /conditionitems\.Item\./.test(x.inner))) {
      /* only a condition the creature itself becomes ("it becomes Frightened 1", "becoming Stunned 1"); not "any creature Grabbed", "they fall Unconscious", "all creatures are Concealed" */
      const before = words
        .slice(Math.max(trig?.at ?? 0, l.wat - 80), l.wat)
        .toLowerCase()
        .split(/[.;,]/)
        .pop()
        .trim();
      const vm = /^(.*?)\b(?:becomes?|becoming|is|are)$/.exec(before);
      /* review 0.12.0, 9: never a negation ("can't become"), and the one becoming it must be the creature itself */
      const who = vm ? vm[1].replace(/\b(?:and|then|also)\b/g, " ").trim() : null;
      if (
        !vm ||
        /\b(?:can't|cannot|can not|doesn't|does not|don't|isn't|aren't|not|no longer|never)\b/.test(vm[1]) ||
        (who && !isSelf(who, names))
      ) {
        gm = true;
        continue;
      }
      const m = /^([A-Za-z-]+)(?:\s+(\d+))?$/.exec((l.label ?? "").trim());
      if (!m) {
        gm = true;
        continue;
      }
      const slug = m[1].toLowerCase();
      if (!CONDITIONS.includes(slug)) {
        gm = true;
        continue;
      }
      const tail = wordsOf(s.slice(l.end, l.end + 80)).toLowerCase();
      let duration = null;
      /* live test 0.12.0 (Mutant Desert Drake): "becomes Dazzled and Quickened for 1 round" shares one duration between two; left to the GM */
      if (/^\s*(?:and|or|,)/.test(tail)) {
        gm = true;
        continue;
      }
      const r = /^\s*for (\d+) (round|minute)s?\b/.exec(tail);
      /* 0.14.4: "slowed 1 for 1 round and can't use its Engulf ability": the rest is the GM's */
      if (/^\s*(?:for \d+ (?:round|minute)s?|until the end of (?:its|their|his|her) next turn) and\b/.test(tail)) gm = true;
      if (r) duration = { value: Number(r[1]), unit: `${r[2]}s`, expiry: "turn-start" };
      else if (/^\s*until the end of (?:its|their|his|her) next turn\b/.test(tail))
        duration = { value: 1, unit: "rounds", expiry: "turn-end" };
      else if (/^\s*(?:as long as|until|while|for)\b/.test(tail)) {
        gm = true;
        continue;
      }
      auto.push({ kind: "condition", slug, value: m[2] ? Number(m[2]) : null, duration });
    }
    for (const l of links.filter(x => x.kind === "Damage")) {
      /* 0.14.4 (Exploding Guts): only what the creature itself takes, not "each creature in the area takes ..." */
      const before = words.slice(from, l.wat).split(/[.;]\s/).pop();
      const other = /\b(?:each|all|any|every|the triggering) (?:\w+ )?creatures?\b|\bcreatures\b|\bthe attacker\b/i.test(before);
      for (const d of damageParts(l.inner).filter(x => x.persistent)) {
        if (other) gm = true;
        else auto.push({ kind: "persistent", formula: d.formula, type: d.type });
      }
    }
    if (damage.some(d => !d.persistent)) gm = true;
  }
  /* the text goes on past what was read (Thin of Blood's -2, Blood Contract's recharge, Water Vulnerability's last line). 0.14.4: after a
     linked effect only what no effect does (Fed by Wood's recharge, whoever has hold of it) */
  const rest = after.replace(trig?.sentence ?? "", "").trim();
  if (fx.length ? /\brecharges?\b|\bends if\b|\bany creature currently\b/i.test(after) : rest) gm = true;
  return { auto, gm: gm || !auto.length };
}

/** An ability's whole reading: { trigger, auto, gm } or null (not a passive ability with a damage trigger on its creature). */
export function readAbility({ html, actionType, names = [], traits = [], kinds = [] } = {}) {
  if (actionType !== "passive") return null;
  const trigger = triggerOf(html, names, { aura: (traits ?? []).includes("aura"), kinds });
  if (!trigger) return null;
  const { auto, gm } = effectOf(html, trigger, names);
  return { trigger, auto, gm };
}

/** Every trigger an ability holds, each with what it does (0.14.4: Congealed's cold damage after its fire damage was never read). */
export function readAbilities({ html, actionType, names = [], traits = [], kinds = [] } = {}) {
  if (actionType !== "passive") return [];
  const found = [];
  for (let from = 0; ; ) {
    const t = triggerOf(html, names, { aura: (traits ?? []).includes("aura"), kinds, from });
    if (!t) break;
    found.push(t);
    from = t.at + t.sentence.length;
  }
  return found.map((trigger, i) => ({ trigger, ...effectOf(html, trigger, names, found[i + 1]?.at ?? null) }));
}

/** Does a blow set the trigger off? dealt: { types: [the types it took now], perType: { type: amount }, total, crit, enemy, traits,
    attack, none (it took no damage) }, and as `dealtFromOptions` says them: { area, melee, spell, weapon, persistent, by (the attacker's
    traits), source (the damaging item's name) }. Answers true, false, or "ask": it may, and only the GM can tell (0.14.4). */
export function setsOff(trigger, dealt) {
  if (!trigger || !dealt) return false;
  const got = [trigger, ...(trigger.or ?? [])].map(t => meets(t, dealt));
  return got.includes(true) || (got.includes("ask") && "ask");
}
function meets(trigger, dealt) {
  const anyway = trigger.would || trigger.even;
  if (dealt.none && !anyway) return false;
  /* review 0.12.0, 3: "takes fire damage" counts the types left after immunities and resistances; "would take" counts the blow's own */
  const types = trigger.types,
    got = (anyway ? (dealt.rawTypes ?? dealt.types) : dealt.types) ?? [];
  if (types && !types.some(t => got.includes(t))) return false;
  if (trigger.crit && !dealt.crit) return false;
  if (trigger.enemy && dealt.enemy !== true) return false;
  if (trigger.attack && !dealt.attack) return false;
  if (trigger.area && !dealt.area) return false;
  if (trigger.melee && !dealt.melee) return false;
  if (trigger.persistent && !dealt.persistent) return false;
  if (trigger.except && dealt.source && trigger.except.includes(dealt.source.toLowerCase())) return false;
  if (trigger.min != null) {
    const amt = types ? types.reduce((a, t) => a + (Number(dealt.perType?.[t]) || 0), 0) : Number(dealt.total) || 0;
    if (amt < trigger.min) return false;
  }
  if (trigger.trait) {
    const has = [trigger.trait]
      .flat()
      .some(t => (dealt.traits ?? []).includes(t) || got.includes(t) || (trigger.of && (dealt.by ?? []).includes(t)));
    if (has && trigger.of) return "ask"; /* "a spell or unarmed Strike of a creature with the metal trait": which of them it was */
    if (!has || (trigger.spell && !dealt.spell)) return trigger.made && dealt.weapon ? "ask" : false;
  }
  return true;
}

/** The types a creature really takes from a blow: a type it is immune to, or resists by at least the amount (its own resistance or
    one to all damage), is gone. iwr: { immunities: [types], resistances: [{ type, value }] }. Exceptions and doubled resistances are
    not read: a best guess, which "would take" abilities don't need. */
export function takenTypes(dealt, iwr = {}) {
  const imm = new Set(iwr.immunities ?? []),
    res = iwr.resistances ?? [];
  const resOf = t =>
    Math.max(
      0,
      ...res
        .filter(
          r =>
            r.type === t ||
            r.type === "all-damage" ||
            (r.type === "physical" && PHYSICAL.includes(t)) ||
            (r.type === "energy" && ENERGY.includes(t))
        )
        .map(r => Number(r.value) || 0)
    );
  const kept = (dealt?.types ?? []).filter(
    t =>
      !imm.has(t) &&
      !(imm.has("physical") && PHYSICAL.includes(t)) &&
      !(imm.has("energy") && ENERGY.includes(t)) &&
      (Number(dealt.perType?.[t]) || 0) > resOf(t)
  );
  return { ...dealt, rawTypes: dealt?.types ?? [], types: kept };
}

/** The blow as the damage-taken card's roll options say it, when no page wrote what it dealt (the fallback): the item's damage type,
    a critical, the item's traits. */
export function dealtFromOptions(options = []) {
  const o = new Set(options ?? []),
    types = new Set(),
    traits = new Set();
  for (const x of o) {
    let m = /^item:damage:type:(.+)$/.exec(x);
    if (m) types.add(m[1]);
    m = /^item:trait:(.+)$/.exec(x);
    if (m) traits.add(m[1]);
  }
  const strike = o.has("action:strike") || o.has("item:type:weapon") || o.has("item:type:melee");
  return {
    types: [...types],
    perType: {},
    total: null,
    crit: o.has("check:outcome:critical-success"),
    traits: [...traits],
    attack: o.has("action:strike") || o.has("attack") || [...o].some(x => x.startsWith("attack-roll")),
    enemy: null,
    none: false,
    /* 0.14.4: PF2e marks an area's damage with options of its own, not a trait */
    area: o.has("area-damage") || o.has("area-effect"),
    melee: strike && o.has("item:melee"),
    spell: o.has("item:type:spell"),
    weapon: strike && !o.has("item:category:unarmed") && !o.has("item:trait:unarmed"),
    by: [...o].filter(x => x.startsWith("origin:trait:")).map(x => x.slice(13)),
  };
}

/** The basic save's share of damage: critical success none, success half, failure all, critical failure double. */
export const basicMultiplier = degree => [2, 1, 0.5, 0][degree] ?? 1;

const degreeWords = ["critical failure", "failure", "success", "critical success"];
export const reachWords = feet => (feet === 5 ? "adjacent" : `within ${feet} feet`);

/** The card's words. c: { name (the creature), ability, took (types words), parts, rows: [{ name, state, degree, amount, hidden, dc? }],
    done: [words of what went on it], gm: left to the GM, undone }. Players (gm false) see neither hidden rows nor DCs unless showDC. */
export function triggerWords(c, { gm = true, showDC = gm } = {}) {
  const out = [`${powerOf(c.name, c.ability)}${c.took ? `: it took ${c.took} damage` : ""}.`];
  for (const p of c.parts ?? []) {
    if (p.kind === "splash") {
      const dmg =
        p.total != null
          ? `${p.total} ${p.damage.map(d => d.type).join(" and ")} damage (${p.damage.map(d => d.formula).join(" + ")})`
          : `${p.damage.map(d => `${d.formula} ${d.type}`).join(" plus ")} damage`;
      out.push(`${dmg} to each creature ${reachWords(p.reach)}, basic ${showDC ? `DC ${p.save.dc} ` : ""}${cap(p.save.stat)} save.`);
    }
  }
  const rows = (c.rows ?? []).filter(r => gm || !r.hidden);
  if (c.parts?.some(p => p.kind === "splash") && !rows.length) out.push("Nobody else is in reach.");
  for (const r of rows) {
    if (r.state === "waiting") out.push(`${r.name}: to roll the save.`);
    else if (r.state === "saved")
      out.push(`${r.name}: ${degreeWords[r.degree] ?? "rolled"}, ${r.amount ? `${r.amount} damage` : "no damage"}.`);
    else if (r.state === "error") out.push(`${r.name}: couldn't be applied; the GM applies it.`);
  }
  for (const d of c.done ?? []) {
    if (/^\(GM\) /.test(d)) {
      if (gm) out.push(d.slice(5));
    } else out.push(d);
  }
  if (gm && c.gm)
    out.push(c.parts?.length ? "The rest of the ability is for the GM (its text below)." : "For the GM to apply (its text below).");
  if (c.undone) out.push("Undone by the GM.");
  return out;
}
