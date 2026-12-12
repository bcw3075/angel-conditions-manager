/* Abilities that fire when their creature takes damage (0.12.0, cm-8), pure logic: reading a monster's passive ability ("Whenever the
   festrog takes piercing or slashing damage, creatures adjacent to the festrog take 1d4 poison damage (DC 14 basic Reflex save)"),
   deciding whether a blow sets it off, and the card's words. No Foundry globals: run by the unit tests. */
import { cap } from "./commonlogic.mjs";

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
    else if (DAMAGE_TYPES.includes(w)) out.add(w);
    else return null;
  }
  return [...out];
}

/** What follows "damage from ..." / "damage by ...": { crit, enemy, trait } or null when it can't be judged from a blow. */
function qualifier(q) {
  const s = String(q ?? "")
    .trim()
    .toLowerCase()
    .replace(/[.,;]$/, "");
  if (!s) return {};
  if (/^(?:a|an)(?: attacker's)? critical hit$/.test(s)) return { crit: true };
  if (/^an? (?:enemy|foe)$/.test(s)) return { enemy: true };
  let m = /^(?:its|their|his|her) (\w+) weakness$/.exec(s);
  if (m) return { trait: m[1] };
  m = /^an? (\w+) effect$/.exec(s);
  if (m) return { trait: m[1] };
  return null;
}

/** The trigger in an ability's text: { subject, would, types (null: any), crit, min, enemy, trait, attack, extra, sentence, at } or null
    when the text has no damage trigger on the creature itself that a blow can decide. */
export function triggerOf(html, names = [], { aura = false } = {}) {
  const text = wordsOf(html);
  const sentences = text.split(/(?<=[.!?])\s+/);
  let at = 0;
  for (const sentence of sentences) {
    const s = sentence;
    const head =
      /\b(whenever|when|each time|every time|if)\s+(.{1,80}?)\s+(would\s+)?(takes?|is dealt|is damaged by|is struck by|is hit by)\s+(.*)$/i.exec(
        s
      );
    if (head) {
      const subject = head[2],
        would = !!head[3],
        verb = head[4].toLowerCase(),
        rest = head[5];
      const subj = subject.replace(/\bthat\b.*$/i, "");
      /* review 0.12.0, 2: in an aura's text a bare "it" can be the creature in the aura */
      const self = isSelf(subj, names) && !(aura && PRONOUNS.has(subj.trim().toLowerCase()));
      if (self) {
        let t = null;
        let m;
        if (verb === "is damaged by" && (m = /^(?:an? )?(attacker's )?critical hit\b/i.exec(rest))) t = { types: null, crit: true };
        else if ((verb === "is struck by" || verb === "is hit by") && (m = /^a critical hit that deals (.+?) damage\b/i.exec(rest))) {
          const ty = typesNamed(m[1]);
          if (ty) t = { types: ty, crit: true };
        } else if (verb === "is hit by" && (m = /^an attack that would deal (.+?) damage\b/i.exec(rest))) {
          const ty = typesNamed(m[1]);
          if (ty) t = { types: ty, attack: true, would: true };
        } /* "would deal": sets it off even when immune (live test 0.12.0: black pudding) */
        else if (
          /^takes?$|^is dealt$/.test(verb) &&
          (m =
            /^(?:(?:at least|more than) (\d+) |(\d+) or more )?(?:([a-z ,]+?) )?damage(?: (?:from|by) ([^,;]+?))?(?: beyond (?:its|their) resistance)?(?=,|;| or | and |\.|$)/i.exec(
              rest
            ))
        ) {
          const ty = m[3] ? typesNamed(m[3]) : [],
            q = qualifier(m[4]),
            n = m[1] ?? m[2];
          if (ty && q) t = { types: ty.length ? ty : null, ...q, ...(n ? { min: Number(n) + (/^more than/i.test(rest) ? 1 : 0) } : {}) };
        }
        if (t)
          return {
            subject: subject.trim(),
            would: would || !!t.would,
            types: t.types ?? null,
            crit: !!t.crit,
            min: t.min ?? null,
            enemy: !!t.enemy,
            trait: t.trait ?? null,
            attack: !!t.attack,
            sentence: s,
            at,
            /* a condition a blow can't judge: "a creature that...", "a Large ooze" (its split halves share the block), "...and it has 10 or more HP"
             (live sweep 0.12.0: Pyronite Ooze's explosion) */
            extra:
              /\bthat\b/i.test(subject) ||
              /\b(?:tiny|small|medium|large|huge|gargantuan)\b/i.test(subject) ||
              /\band (?:it |they )?(?:has|have|is|are)\b/i.test(rest.split(/[,;]/)[0]),
          };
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
export function effectOf(html, trig, names = []) {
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
  const cut = nx ? past + nx.index : Infinity;
  const links = wl.links.filter(l => l.wat >= from && l.wat < cut);
  /* review 0.12.0, 1: a subject this can't judge ("a blob that has 10 or more HP") leaves it all to the GM */
  if (trig?.extra) return { auto: [], gm: true };
  let gm = !!trig?.would || cut < Infinity;
  const checks = links.filter(l => l.kind === "Check").map(l => checkOf(l.inner));
  const damage = links.filter(l => l.kind === "Damage").flatMap(l => damageParts(l.inner));
  if (checks.some(c => c.stat === "flat")) return { auto: [], gm: true };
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
      if (r) duration = { value: Number(r[1]), unit: `${r[2]}s`, expiry: "turn-start" };
      else if (/^\s*until the end of (?:its|their|his|her) next turn\b/.test(tail))
        duration = { value: 1, unit: "rounds", expiry: "turn-end" };
      else if (/^\s*(?:as long as|until|while|for)\b/.test(tail)) {
        gm = true;
        continue;
      }
      auto.push({ kind: "condition", slug, value: m[2] ? Number(m[2]) : null, duration });
    }
    for (const d of damage.filter(x => x.persistent)) auto.push({ kind: "persistent", formula: d.formula, type: d.type });
    if (damage.some(d => !d.persistent)) gm = true;
    /* the text goes on past what was read (Thin of Blood's -2, Blood Contract's recharge, Water Vulnerability's last line) */
    const rest = after.replace(trig?.sentence ?? "", "").trim();
    if (rest && !(fx.length && /^Effect:/.test(rest))) gm = true;
  }
  return { auto, gm: gm || !auto.length };
}

/** An ability's whole reading: { trigger, auto, gm } or null (not a passive ability with a damage trigger on its creature). */
export function readAbility({ html, actionType, names = [], traits = [] } = {}) {
  if (actionType !== "passive") return null;
  const trigger = triggerOf(html, names, { aura: (traits ?? []).includes("aura") });
  if (!trigger) return null;
  const { auto, gm } = effectOf(html, trigger, names);
  return { trigger, auto, gm };
}

/** Does a blow set the trigger off? dealt: { types: [the types it took now], perType: { type: amount }, total, crit, enemy, traits,
    attack, none (it took no damage) }. */
export function setsOff(trigger, dealt) {
  if (!trigger || !dealt) return false;
  if (dealt.none && !trigger.would) return false;
  /* review 0.12.0, 3: "takes fire damage" counts the types left after immunities and resistances; "would take" counts the blow's own */
  const types = trigger.types,
    got = (trigger.would ? (dealt.rawTypes ?? dealt.types) : dealt.types) ?? [];
  if (types && !types.some(t => got.includes(t))) return false;
  if (trigger.crit && !dealt.crit) return false;
  if (trigger.enemy && dealt.enemy !== true) return false;
  if (trigger.attack && !dealt.attack) return false;
  if (trigger.trait && !(dealt.traits ?? []).includes(trigger.trait) && !got.includes(trigger.trait)) return false;
  if (trigger.min != null) {
    const amt = types ? types.reduce((a, t) => a + (Number(dealt.perType?.[t]) || 0), 0) : Number(dealt.total) || 0;
    if (amt < trigger.min) return false;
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
  return {
    types: [...types],
    perType: {},
    total: null,
    crit: o.has("check:outcome:critical-success"),
    traits: [...traits],
    attack: o.has("action:strike") || o.has("attack") || [...o].some(x => x.startsWith("attack-roll")),
    enemy: null,
    none: false,
  };
}

/** The basic save's share of damage: critical success none, success half, failure all, critical failure double. */
export const basicMultiplier = degree => [2, 1, 0.5, 0][degree] ?? 1;

const degreeWords = ["critical failure", "failure", "success", "critical success"];
export const reachWords = feet => (feet === 5 ? "adjacent" : `within ${feet} feet`);

/** The card's words. c: { name (the creature), ability, took (types words), parts, rows: [{ name, state, degree, amount, hidden, dc? }],
    done: [words of what went on it], gm: left to the GM, undone }. Players (gm false) see neither hidden rows nor DCs unless showDC. */
export function triggerWords(c, { gm = true, showDC = gm } = {}) {
  const out = [`${c.name}'s ${c.ability}${c.took ? `: it took ${c.took} damage` : ""}.`];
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
