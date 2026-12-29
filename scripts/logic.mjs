/* Pure logic: no Foundry globals, so the unit tests run it in plain Node. */

/** Is this card a spell really cast? PF2e's card for a spell only shown in chat (the sheet's chat button) has the same casting and
    origin flags; only an actual cast adds the roll option "origin:action:slug:cast-a-spell" (PF2e 8.7.0, SpellPF2e#toMessage with
    actualCast, seen live 2026-11-28). Takes a message or its source data. */
export function isCastCard(m) {
  const pf2e = m?.flags?.pf2e;
  return pf2e?.origin?.type === "spell" && !!pf2e?.casting && (pf2e.origin.rollOptions ?? []).includes("origin:action:slug:cast-a-spell");
}

/** The spell effects a spell's text links, once each: [{ uuid, name }]. Only links labelled "Spell Effect: ..." count, so Shield's
    "Effect: Shield Immunity", a condition or a feat linked in the text are not the spell's effect. */
export function spellEffectLinks(html) {
  const found = new Map();
  for (const m of String(html ?? "").matchAll(/@UUID\[(Compendium\.pf2e\.spell-effects\.Item\.\w+)\]\{(Spell Effect:[^}]*)\}/g))
    if (!found.has(m[1])) found.set(m[1], m[2].trim());
  return [...found].map(([uuid, name]) => ({ uuid, name }));
}

/** A spell effect's name in plain words: "Spell Effect: Shield" -> "Shield". */
export const effectWords = name =>
  String(name ?? "")
    .replace(/^Spell Effect:\s*/i, "")
    .trim() || "the effect";

/** 0.14.4: a spell's area is an emanation? PF2e names the shape in `areaType` when a heightened entry changes it (`type` is only the
    template's then: Frenzied Revelry at 4th rank is { areaType: "emanation", type: "burst" }). */
export const isEmanation = area => (area?.areaType ?? area?.type) === "emanation";

/** 0.14.4: spells whose effect isn't there at the cast, only after something that comes later; nothing in PF2e's data tells them apart
    (Euphoric Renewal: each time the caster comes back from dying; Garden of Healing: once the spell ends, on whoever it healed). */
const COMES_LATER = new Set(["euphoric-renewal", "garden-of-healing"]);

/** 0.14.11: a spell attack whose effect is the caster's own, for the roll it is about to make (Hand of the Apprentice: Intelligence to the
    thrown weapon's damage). */
const CASTERS_OWN = new Set(["hand-of-the-apprentice"]);

/** 0.14.11: does a spell with no save of its own ask one in its text, against its own DC (Grease)? Then what it does is its save's. */
export const asksSave = html => /@Check\[(?:type:)?(?:fortitude|reflex|will)\b[^\]]*\bagainst:spell\b/i.test(String(html ?? ""));

/** 0.14.11: a spell with no target line that a willing creature can carry about ("attach the light to the creature": Light): the ally
    targeted gets it, else the caster. */
export const carriedAbout = html => /\bin the same space as a willing creature, you can attach\b/i.test(String(html ?? ""));

/** 0.14.4: the version an effect's name says it is for, when the spell's own name doesn't: "Variable Gravity (High Gravity)" ->
    "High Gravity" (the caster may have picked low gravity); null for an effect that is the whole spell. */
export function versionOf(effectName, spellName) {
  const m = spellName ? /\(([^()]+)\)\s*$/.exec(String(effectName ?? "")) : null;
  return m && !String(spellName).includes(m[0].trim()) ? m[1].trim() : null;
}

/** Is this spell a buff the module puts on by itself, and how does it pick who gets it? Its facts, read from the spell:
    { damage: number of damage parts, save: statistic or null, attack: true when it rolls against AC or has the attack trait,
      targetText, area: { type, value } or null, links: spellEffectLinks(...), slug, name, rank: the cast rank }.
    Answers null (leave it to the GM) or { effect: { uuid, name }, mode: "area" | "target" | "self" | "gm", radius, why }. "gm" (0.14.4):
    the card says the GM drags it, why "version" (one of several the caster picks from), "later" (not at the cast) or "all" (everyone for miles). */
export function buffShape(s) {
  if (!s || !Array.isArray(s.links) || s.links.length !== 1) return null;
  const effect = s.links[0];
  if (CASTERS_OWN.has(s.slug)) return { effect, mode: "self" };
  if (s.damage > 0 || s.save || s.attack || (s.asksSave && String(s.targetText ?? "").trim())) return null;
  if (COMES_LATER.has(s.slug)) return { effect, mode: "gm", why: "later" };
  const version = versionOf(effect.name, s.name),
    from = Number(/^(\d+)(?:st|nd|rd|th)[ -]rank$/i.exec(version ?? "")?.[1]);
  if (from) {
    if (!(Number(s.rank) >= from)) return null; /* Inside Ropes: its effect is only for a cast at 3rd rank or higher */
  } else if (version) return { effect, mode: "gm", why: "version" };
  if (/^all\b/i.test(String(s.targetText ?? "").trim()) && isEmanation(s.area) && !/\b(?:you|ally|allies)\b/i.test(s.targetText))
    return { effect, mode: "gm", why: "all" }; /* "all living creatures" for miles around (Halt Death) */
  if (isEmanation(s.area) && Number(s.area.value) > 0) return { effect, mode: "area", radius: Number(s.area.value) };
  if (s.area) return { effect, mode: "target" }; /* a burst or other area aimed by the caster: its targets (Toolbelt's or the caster's) */
  const t = String(s.targetText ?? "").trim();
  if (!t && s.carried) return { effect, mode: "target", loose: true };
  if (heldItemTarget(t)) return { effect, mode: "self" }; /* 0.12.1: "1 weapon you're wielding" is the caster's own weapon */
  if (t && !/^(?:you|self|yourself)$/i.test(t)) return { effect, mode: "target" }; /* review 1: "you" alone is the caster, whatever is targeted; 0.14.4: "self" too (Consecrate Flesh) */
  return { effect, mode: "self" };
}

/** Can a creature understand a linguistic effect from this caster? (PF2e's linguistic trait: a creature that doesn't understand the
    language is unaffected; 0.12.1, found in play: an animal companion with no languages.) casterLangs, targetLangs: language slugs.
    A caster with none listed, or a target whose languages are only written as text, is given the benefit of the doubt; a target with neither understands nothing. */
export function understands(casterLangs, targetLangs, targetText = "") {
  const c = casterLangs ?? [],
    t = targetLangs ?? [];
  if (!c.length) return true;
  if (!t.length && String(targetText ?? "").trim()) return true; /* review: languages written only as text ("understands Common") */
  return t.some(l => c.includes(l));
}

/** Does the spell's target line name something the caster holds ("1 weapon you're wielding" for Weapon Surge, "1 club or staff
    you hold" for Shillelagh, "1 metal weapon you are wielding", "you or one weapon you're wielding")? Then the effect is the
    caster's (it goes on the wielder), whatever creature is targeted (0.12.1: a foe left targeted from a Trip left it to the GM).
    "wielded by you or a willing ally" (Runic Weapon, Ghostly Weapon) is not: that one goes on the targeted creature. */
export const heldItemTarget = targetText => /\byou(?:'re|’re|\s+are)?\s+(?:wielding|wield|holding|hold)\b/i.test(String(targetText ?? ""));

/** The answers a ChoiceSet of the caster's own items ({ ownedItems, types, predicate, includeHandwraps }) has, as PF2e builds
    them (ChoiceSetRuleElement, 8.7.2): each item of those types, not an unarmed weapon, whose item roll options with the
    actor's fit the predicate; handwraps of mighty blows add "unarmed". items: [{ id, type, category, otherTags, options }];
    test(predicate, options) answers true or false (throws on a bad predicate). Answers null when it can't be worked out here
    (a predicate with an injected property like "{item|...}"), so the GM is asked. */
export function ownedItemChoices(choices, items, actorOptions, test) {
  if (!choices?.ownedItems || !Array.isArray(choices.types) || !choices.types.length) return null;
  const pred = choices.predicate ?? [];
  if (JSON.stringify(pred).includes("{")) return null;
  const fits = it => test(pred, [...actorOptions, ...(it.options ?? [])]);
  const out = (items ?? [])
    .filter(it => choices.types.includes(it.type) && !(it.type === "weapon" && it.category === "unarmed") && fits(it))
    .map(it => it.id);
  if (
    choices.includeHandwraps &&
    (items ?? []).some(it => it.type === "weapon" && (it.otherTags ?? []).includes("handwraps-of-mighty-blows") && fits(it))
  )
    out.push("unarmed");
  return out;
}

/** 0.14.18: more than one weapon fits a spell's effect: those the spell can mean. A spell on a weapon someone holds or wields ("1 weapon that is
    unattended or wielded by a willing creature": Runic Weapon; "You hurl a held melee weapon": Hand of the Apprentice) means one in their
    hands, and a melee one when it says so; never the dagger in its sheath. Nothing in hand: all of them, for the table to choose. ids: the
    fitting ones ("unarmed" stays); items: [{ id, options }], PF2e's roll options of each. */
export function inHand(ids, items, text) {
  const t = String(text ?? "").replace(/<[^>]+>/g, " ");
  if (!/\b(?:held|holding|wield(?:ed|ing)?|you hold)\b/i.test(t)) return ids;
  const melee = /\bheld melee weapon\b/i.test(t);
  const out = ids.filter(id => {
    const has = items.find(i => i.id === id)?.options ?? [];
    return id === "unarmed" || (has.includes("item:equipped") && (!melee || has.includes("item:melee")));
  });
  return out.length ? out : ids;
}

/** Does the spell's text give its effect only to others ("If the target is someone other than yourself, it also gains...",
    Lay on Hands)? Then the caster never gets it, targeted or not. 0.14.4: not when what follows is the caster's own doing ("If you
    choose a creature other than yourself as the target, you create a psychic link": Foresight). */
export const onlyForOthers = html => /\bother\s+than\s+(yourself|you)\b(?!(?:\s+as\s+the\s+target)?,?\s+you\b)/i.test(String(html ?? "").replace(/<[^>]+>/g, " "));

/** Does the spell treat an undead target differently (Lay on Hands, "1 willing living creature or 1 undead creature": damage and a save
    instead of the buff)? Then an undead target is left to the GM. 0.14.4: not when undead are all it is for (Malignant Sustenance) or
    both are served alike ("1 living or undead creature": Organsight). */
export function undeadDiffers(targetText) {
  const t = String(targetText ?? "").toLowerCase();
  return /\bundead\b/.test(t) && /\bliving\b/.test(t) && !/\bliving or undead\b|\bundead or living\b/.test(t);
}

/** Is a target of the wrong kind for the buff? Answers "undead", "living" (not undead) or null (0.14.4). A line for undead alone is not
    for the living, and of two kinds the one that needn't be willing is the one harmed (Touch of the Void's living creature). */
export function wrongKind(targetText, undead) {
  const t = String(targetText ?? "").toLowerCase();
  if (undeadDiffers(t)) return undead ? "undead" : /\bwilling living\b/.test(t) ? null : "living";
  return !undead && /\bundead\b/.test(t) && !/\bliving\b/.test(t) ? "living" : null;
}

/** A targeted buff cast with no target picked: "caster" when its target line allows the caster ("you", "yourself", any willing or living
    creature), "gm" when it names someone or something else (1 ally, your eidolon, a stone, a door: 0.14.4), or when the spell fills an
    area that isn't the caster's emanation (Web, Tangling Creepers: 0.14.4). */
export function noTargetFallback(targetText, area = null) {
  const t = String(targetText ?? "")
    .trim()
    .toLowerCase();
  if (area) return "gm";
  if (/other than you|\banother\b|\bother\b/.test(t)) return "gm"; /* review 2: "1 creature other than you" */
  if (/(?:^|\b(?:or|and|by|including) )(?:you|yourself|self)\b/.test(t)) return "caster";
  if (/\byou summoned\b|\bminion\b|\byour control\b/.test(t)) return "gm"; /* "a creature with the minion trait under your control" */
  return /(?:^|\b(?:or|and|by) )(?:(?:up to )?(?:\d+|an?|one)(?: (?:to|or) (?:\d+|more))? )?(?:(?:willing|living(?: or undead)?),? )*(?:creatures?|targets?)\b/.test(t)
    ? "caster"
    : "gm";
}

/** Does a target line name the caster beside others ("you and up to 5 willing creatures": Sacred Covenant)? Then the caster gets it too,
    whoever is targeted (0.14.4). */
export const casterToo = targetText => /^\s*(?:you|yourself) and\b/i.test(String(targetText ?? ""));

/** Does an emanation's text give its effect to others in it, or is the effect the caster's own (Spirit Sense, Incendiary Aura)? 0.14.4:
    it says "ally", "allies" or "allied", or that creatures in the area gain something (Circle of Protection). */
export function emanationReachesAllies(html, targetText = "") {
  const t = `${targetText} ${String(html ?? "").replace(/@UUID\[[^\]]*\]/g, " ").replace(/<[^>]+>/g, " ")}`;
  return /\ball(?:y|ies|ied)\b/i.test(t) || /\bcreatures? (?:with)?in the (?:area|emanation)\b[^.]*\bgains?\b/i.test(t);
}

/** Does an emanation's buff include its caster? Yes with no target line or one that names "you" (Bless: "you and allies in the area");
    no when it names only allies (review 8). */
export function areaIncludesCaster(targetText) {
  const t = String(targetText ?? "")
    .trim()
    .toLowerCase();
  return !t || (/\byou\b/.test(t) && !/other than you/.test(t));
}

/** Feet between two creatures by PF2e's grid rule: count squares between their spaces (adjacent is 1), every second diagonal costs
    double (5, 10, 5, ...). a, b: { col, row, w, h } in squares (col, row of the top-left square; w, h its size in squares). */
export function feetBetween(a, b, squareFeet = 5) {
  const gap = (a0, aw, b0, bw) => Math.max(0, b0 - (a0 + aw - 1), a0 - (b0 + bw - 1));
  const dx = gap(a.col, a.w, b.col, b.w),
    dy = gap(a.row, a.h, b.row, b.h);
  return (Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2)) * squareFeet;
}

/** A token's space in squares from its stored place (pixels) and size (squares). */
export const spaceOf = (t, gridSize) => ({
  col: Math.round(t.x / gridSize),
  row: Math.round(t.y / gridSize),
  w: Math.max(1, Math.round(t.width ?? 1)),
  h: Math.max(1, Math.round(t.height ?? 1)),
});

/** 0.14.12: the points of a creature's space its line of effect is tried from, in pixels: the middle first, then its corners and sides half a foot
    in, and the middle of every square of a bigger one. t: { x, y, width, height } with x, y in pixels and the size in squares. */
export function spacePoints(t, gridSize) {
  const along = n => [...new Set([n / 2, 0.1, n - 0.1, ...Array.from({ length: Math.floor(n) }, (_, i) => i + 0.5)])];
  const w = Math.max(0.5, t.width ?? 1),
    h = Math.max(0.5, t.height ?? 1);
  return along(w).flatMap(i => along(h).map(j => ({ x: t.x + i * gridSize, y: t.y + j * gridSize })));
}

/** 0.14.12: is there a free line between two spaces? The rule: only a creature entirely behind a solid barrier is cut off, and a small gap
    is enough (tried from points half a foot in, so nearly every gap is found). Any line from a point of one to a point of the other will do; a point its own middle can't reach is past a wall that cuts through the
    space, so it doesn't count. a, b: point lists, the middle first; blocked(from, to): does a wall stop that line? */
export function anyLine(a, b, blocked) {
  if (!blocked(a[0], b[0])) return true;
  const own = list => list.filter((p, i) => !i || !blocked(list[0], p)),
    to = own(b);
  return own(a).some(p => to.some(q => !blocked(p, q)));
}

/** 0.14.14: how many got it by the GM's picks: one it couldn't go on (immune, no fitting weapon) leaves the pick to another. */
export const pickedCount = rows => rows.filter(r => r.picked && ["on", "renewed", "already"].includes(r.state)).length;

/** The card's words. rows: [{ name, state, immune?, hidden? }]; states: on, renewed, already, immune, choice, missing, error,
    foe (not an ally: left to the GM), gm (no target picked), notself (the spell is only for others),
    undead (an undead target of a spell that treats undead differently: left to the GM), living (a target that isn't undead of a spell that
    is for undead, 0.14.4), version and later (which of its versions, or when it comes, isn't the module's to say, 0.14.4), dead (a dead target: left to the GM, 0.6.1), flat (its flat check failed, 0.2.0),
    pick (more were targeted than the spell takes: the GM's to pick, 0.14.14) and spare (one not picked: nothing is said),
    cooldown (the spell's own immunity is on it: Shield after a Shield Block, Guidance, 0.3.0). gm: false gives the public line, which names only who got it and
    keeps immunities, foes and anything hidden from the players to the GM's line (review 7). r.mine: 0.14.18, the reader owns this one, so a
    choice is theirs to make too: nobody else is asked. */
export function cardWords(effectName, rows, { undone = false, aura = false, gm = true } = {}) {
  if (!gm) rows = rows.filter(r => (["on", "renewed", "flat", "cooldown"].includes(r.state) && !r.hidden) || (r.mine && r.state === "choice"));
  const e = effectWords(effectName),
    list = names => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
  const by = st => rows.filter(r => st.includes(r.state)).map(r => r.name);
  const out = [];
  if (undone) return [`${e}: undone by the GM.`];
  const on = by(["on", "renewed"]);
  if (on.length) out.push(`${e} is on ${list(on)}${aura ? ` (its aura gives it to allies inside it)` : ""}.`);
  const already = by(["already"]);
  if (already.length) out.push(`${list(already)} already had it from this cast.`);
  for (const r of rows.filter(r => r.state === "immune")) out.push(`${r.name} is immune${r.immune ? ` (${r.immune})` : ""}.`);
  const choice = by(["choice"]);
  if (choice.length) out.push(`It asks a choice: drag it onto ${list(choice)} from the card.`);
  const missing = by(["missing"]);
  if (missing.length) out.push(`The effect couldn't be found: drag it onto ${list(missing)} from the card.`);
  const error = by(["error"]);
  if (error.length) out.push(`Something went wrong putting it on ${list(error)} (see the console): drag it from the card.`);
  const flat = by(["flat"]);
  if (flat.length) out.push(`Not on ${list(flat)}: the flat check failed.`);
  const cooldown = by(["cooldown"]);
  if (cooldown.length) out.push(`Not on ${list(cooldown)}: still immune to ${e} from an earlier one.`);
  const notself = by(["notself"]);
  if (notself.length) out.push(`Not on ${list(notself)}: the spell gives it only to others.`);
  const undead = by(["undead"]);
  if (undead.length)
    out.push(`${list(undead)} ${undead.length === 1 ? "is" : "are"} undead: the spell works differently on undead, left to the GM.`);
  const living = by(["living"]);
  if (living.length) out.push(`${list(living)} ${living.length === 1 ? "isn't" : "aren't"} undead: the spell doesn't do this for the living, left to the GM.`);
  const dead = by(["dead"]);
  if (dead.length) out.push(`${list(dead)} ${dead.length === 1 ? "is" : "are"} dead: left to the GM.`);
  const foe = by(["foe"]);
  if (foe.length) out.push(`${list(foe)} ${foe.length === 1 ? "isn't an ally" : "aren't allies"}: left to the GM.`);
  const wall = by(["wall"]);
  if (wall.length) out.push(wallWords(wall));
  const pick = by(["pick"]);
  if (pick.length) {
    const n = rows.find(r => r.state === "pick").limit,
      got = pickedCount(rows);
    out.push(
      got
        ? `${n - got} more can get it: pick from ${list(pick)}.`
        : `More are targeted than the ${n === 1 ? "one" : n} it takes: pick who gets it (${list(pick)}).`
    );
  }
  if (rows.some(r => r.state === "gm")) out.push(`No target was picked: drag it from the card onto who gets it.`);
  if (rows.some(r => r.state === "version")) out.push(`The spell has more than one version: if this one was chosen, drag it from the card onto who gets it.`);
  if (rows.some(r => r.state === "later")) out.push(`It comes later, not as the spell is cast: drag it from the card when it does.`);
  if (rows.some(r => r.state === "all")) out.push(`It goes on every creature in a wide area: drag it from the card onto those it is for.`);
  return out.length ? out : gm ? [`${e}: nobody in reach to put it on.`] : [];
}

/** 0.14.12: the GM's line for creatures in reach that a wall cuts off. */
export const wallWords = names => `${names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`} ${names.length === 1 ? "is" : "are"} close enough but wholly behind a wall, so not affected.`;

/** How many of a spell's damage parts do harm: a part of a healing spell that lists no damage kind only heals (Soothe's 1d10+4, 0.6.1). */
export function harmingParts(sys) {
  const healing = (sys?.traits?.value ?? []).includes("healing");
  return Object.values(sys?.damage ?? {}).filter(p => {
    const k = [...(p?.kinds ?? [])];
    return k.includes("damage") || !(healing && (!k.length || k.every(x => x === "healing")));
  }).length;
}

/* ---------- what a higher rank changes (0.14.14) ---------- */

/** A spell's "Heightened (4th)" entries that hold at this rank, the highest first, as plain text. "(+1)" entries say how much, not how many. */
function heightenedAt(html, rank) {
  const out = [],
    s = String(html ?? "");
  for (const m of s.matchAll(/<strong>\s*Heightened\s*\((\d+)(?:st|nd|rd|th)\)\s*<\/strong>([\s\S]*?)(?=<strong>\s*Heightened|<\/p>|<hr|$)/gi))
    if (Number(m[1]) <= Number(rank)) out.push({ from: Number(m[1]), text: m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() });
  return out.sort((a, b) => b.from - a.from);
}

/** "Heightened (+2) ... the duration of the deafened condition increases by 2 rounds": the text with that condition's time as it is at this
    rank (Percussive Impact). base: the spell's own rank. */
export function longerConditions(html, base, rank) {
  let s = String(html ?? "");
  for (const m of [...s.matchAll(/<strong>\s*Heightened\s*\(\+(\d+)\)\s*<\/strong>([\s\S]*?)(?=<strong>\s*Heightened|<\/p>|<hr|$)/gi)]) {
    const steps = Math.floor((Number(rank) - Number(base)) / Number(m[1])),
      more = /\bduration of the ([a-z-]+) condition increases by (\d+) rounds?\b/i.exec(m[2].replace(/<[^>]+>/g, " "));
    if (!(steps > 0) || !more) continue;
    s = s.replace(new RegExp(`(\\{${more[1]}(?: \\d+)?\\} for )(\\d+) rounds?\\b`, "gi"), (_, lead, n) => `${lead}${Number(n) + steps * Number(more[2])} rounds`);
  }
  return s;
}

const COUNT = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const NUM = `(\\d+|${Object.keys(COUNT).join("|")})`;
const countOf = x => COUNT[String(x).toLowerCase()] ?? Number(x);

/** How many creatures a spell takes besides a caster it always reaches ("you and up to 5 willing creatures": 5), by its target line and what
    its rank changes; null when the line sets no number ("1 or more creatures", "any number of willing allies"). */
export function targetLimit(targetText, html = "", rank = null) {
  for (const { text } of heightenedAt(html, rank)) {
    if (/\btargets? (?:any number of|all)\b/i.test(text)) return null;
    if (/\btarget both\b/i.test(text)) return 2;
    const m = new RegExp(`\\btargets? (?:up to )?${NUM}\\b(?: (?:willing|living))* (?:creature|animal|object|all(?:y|ies)|target)`, "i").exec(text);
    if (m) return countOf(m[1]);
    /* "The spell can affect up to 6 willing creatures", "apply its effects to up to 10 willing creatures" */
    const upTo = new RegExp(`\\b(?:affects?|effects? to) up to ${NUM}\\b(?: (?:willing|living))* (?:creature|all(?:y|ies)|target)`, "i").exec(text);
    if (upTo) return countOf(upTo[1]);
  }
  const t = String(targetText ?? "")
    .trim()
    .replace(/^(?:you|yourself) and /i, "");
  if (!t || /\bor more\b|\bany number\b|^all\b|^each\b|\bmiles?\b/i.test(t)) return null;
  const upTo = /^(?:up to|\d+ (?:to|or)) (\d+)\b(?: [a-z-]+){0,3}? (?:creatures|targets|allies|animals|weapons|stones)\b/i.exec(t);
  if (upTo) return Number(upTo[1]);
  const n = /^(\d+) /.exec(t);
  if (n) return Number(n[1]);
  /* "you or 1 ally", "your familiar", "the triggering creature" */
  return /^(?:you|yourself) or\b|^(?:the|your) /i.test(t) ? 1 : null;
}

const SPAN = { round: ["rounds", 1], minute: ["minutes", 1], hour: ["hours", 1], day: ["days", 1], week: ["days", 7], month: ["days", 30], year: ["days", 365] };
const spanIn = text => {
  const m = /^(?:up to )?(\d+) (round|minute|hour|day|week|month|year)s?\b/i.exec(String(text ?? "").trim());
  if (!m) return null;
  const [unit, times] = SPAN[m[2].toLowerCase()];
  return { value: Number(m[1]) * times, unit };
};

/** How long a spell lasts at this rank when a "Heightened" entry says so (Tangle Vine: 2 rounds from 2nd, 1 minute from 4th), as an effect's
    { value, unit }, or null. "Until your next daily preparations" is 24 hours, as PF2e's own effects have it. */
export function heightenedDuration(html, rank) {
  for (const { text } of heightenedAt(html, rank)) {
    const m = /\b(?:duration (?:increases to|is)|increase the duration to|has a duration of|effects last for)\s+([^.]*)/i.exec(text),
      got = m ? spanIn(m[1]) : null;
    if (got) return got;
    if (/\b(?:duration|lasts?)\b[^.]*\b(?:daily preparations|next preparation)\b/i.test(text)) return { value: 24, unit: "hours" };
  }
  return null;
}

/** The duration to put on a spell's effect at this rank, or null to leave the effect's own: only an effect that lasts as long as the spell does
    unheightened (an effect for one result, with a time of its own, keeps it). baseText: the spell's own duration line. */
export function effectDuration({ html, rank, baseText = "", own = null } = {}) {
  const want = heightenedDuration(html, rank);
  if (!want || !own) return null;
  const base = spanIn(baseText);
  if (base && !(base.value === own.value && base.unit === own.unit)) return null;
  if (!base && String(baseText ?? "").trim()) return null;
  return want.value === own.value && want.unit === own.unit ? null : want;
}
