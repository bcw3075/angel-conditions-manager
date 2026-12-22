/* Dying, wounded and unconscious, pure logic (0.8.0, cm-6 part 2). The rules (Player Core, "Knocked Out and Dying" and the Conditions
   appendix): reduced to 0 HP, a character is knocked out: dying 1 (2 from an attacker's critical hit or its own critical failure) plus its
   wounded value, or unconscious with no dying when the damage was nonlethal; damage while dying raises it by 1 (2 on a critical); a recovery
   check at the start of each turn moves it (critical success -2, success -1, failure +1, critical failure +2); dying reaching 4 less doomed
   (PF2e's `attributes.dying.max`) is death; losing dying gives wounded 1 or +1; 1 HP or more ends dying and unconscious; wounded ends when
   Treat Wounds restores HP. No Foundry globals: run by the unit tests. */

/** The creatures that go dying at 0 HP: player characters and their companions (as PF2e Workbench's "for characters" choice, which
    Rhea's worlds use). Any other creature (an NPC) dies at 0 unless the GM says otherwise: left to the GM, PF2e's "dead at zero" and the
    Encounter Runner. */
export const goesDying = (type, { marked = false } = {}) => type === "character" || type === "familiar" || !!marked;

/** Any other creature at 0 HP (0.9.0, cm-7; Player Core, Getting Knocked Out): it dies, or is destroyed when it is undead or a construct,
    unless the damage was nonlethal: then it is knocked out, unconscious at 0 HP for 10 minutes or more (no dying). The GM can give a
    significant creature the dying rules instead ("Knocked out instead" on the card). Answers "ko", "destroyed", "dies", or null when
    nothing changes (already dead, or already knocked out and the damage was nonlethal). */
export function enemyAtZero({ nonlethal = false, undead = false, construct = false, dead = false, unconscious = false } = {}) {
  if (dead) return null;
  if (nonlethal) return unconscious ? null : "ko";
  return undead || construct ? "destroyed" : "dies";
}

/** What a damage-taken card's roll options say about the hit: crit (an attacker's critical hit, or the creature's own critical failure),
    nonlethal (the attack or effect was nonlethal). */
export function hitFacts(options = []) {
  const o = new Set(options ?? []);
  return {
    crit: o.has("check:outcome:critical-success") || o.has("check:outcome:critical-failure"),
    nonlethal: o.has("nonlethal") || o.has("item:trait:nonlethal"),
  };
}

/** The HP the creature lost (positive) or gained (negative) by a damage-taken card, from PF2e's own record of it
    (`appliedDamage.updates`: each path with the old value minus the new). Null when PF2e kept no record (no HP changed). */
export function hpChange(applied) {
  const u = (applied?.updates ?? []).find(x => x?.path === "system.attributes.hp.value");
  return u && Number.isFinite(Number(u.value)) ? Number(u.value) : null;
}

/** What a damage-taken card's words say (PF2e writes one line from a fixed list): "none" (it took no damage: immune, resisted, a shield
    took it all, or only persistent damage started), "instant" (PF2e's instant death: a death effect, massive damage, disintegrate), or
    "hit". text: the card's text; lines: { none: [...], instant: [...] }, the language file's lines with {placeholders} and <tags>. */
export function damageWords(text, lines = {}) {
  const t = plain(text);
  /* code review CM-5 (0.13.4): a line whose fixed parts are all short gives no parts, and [].every() is true: such a line matches nothing */
  const has = l => {
    const parts = fragments(l);
    return parts.length > 0 && parts.every(f => t.includes(f));
  };
  if ((lines.instant ?? []).some(l => l && has(l))) return "instant";
  if ((lines.none ?? []).some(l => l && has(l))) return "none";
  return "hit";
}
const plain = s =>
  String(s ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
/** The fixed parts of a language line, without its {placeholders} and tags. */
const fragments = line =>
  plain(String(line).replace(/\{[^}]*\}/g, "\u0000"))
    .split("\u0000")
    .map(s => s.trim())
    .filter(s => s.length >= 4);

/** The dying limit: PF2e's `attributes.dying.max` (4 less doomed; 0 at doomed 4, review 13), 4 when unknown. */
const lim = max => {
  const m = Number(max);
  return Number.isFinite(m) && max !== null && max !== "" ? m : 4;
};

/** Knocked out at 0 HP. Answers { dying, dead, unconscious }: the dying value it gains (0 when nonlethal), whether that is death, and
    whether it is unconscious with no dying. */
export function knockOut({ crit = false, nonlethal = false, wounded = 0, max = 4 } = {}) {
  if (nonlethal) return { dying: 0, dead: false, unconscious: true };
  const m = lim(max),
    d = (crit ? 2 : 1) + Math.max(0, Number(wounded) || 0);
  return { dying: Math.min(d, Math.max(m, 1)), dead: d >= m, unconscious: false };
}

/** Damage taken while already dying: +1, +2 on a critical. Answers { dying, dead }. */
export function hurtWhileDying({ dying = 1, crit = false, max = 4 } = {}) {
  const m = lim(max),
    d = (Number(dying) || 0) + (crit ? 2 : 1);
  return { dying: Math.min(d, Math.max(m, 1)), dead: d >= m };
}

/** A recovery check's change to dying, by its outcome. */
export const recoveryStep = outcome => ({ criticalSuccess: -2, success: -1, failure: 1, criticalFailure: 2 })[outcome] ?? 0;

/** After a recovery check: { dying, dead, stable } (stable: dying is lost, the creature stays unconscious at 0 HP). */
export function afterRecovery({ dying = 1, outcome, max = 4 } = {}) {
  const m = lim(max),
    d = (Number(dying) || 0) + recoveryStep(outcome);
  if (d <= 0) return { dying: 0, dead: false, stable: true };
  return { dying: Math.min(d, Math.max(m, 1)), dead: d >= m, stable: false };
}

/** Is this card a dying recovery check (PF2e's `rollRecovery`)? flags: the message's flags. */
export const isRecoveryCard = flags => {
  const p = flags?.pf2e ?? {},
    c = p.context ?? {};
  return c.type === "flat-check" && (p.modifierName === "dying-recovery" || (c.domains ?? []).includes("dying-recovery-check"));
};
/** The dying value a recovery check was rolled at, from its roll options ("self:condition:dying:2"). */
export function dyingAtRoll(options = []) {
  for (const o of options ?? []) {
    const m = /^self:condition:dying:(\d+)$/.exec(o);
    if (m) return Number(m[1]);
  }
  return null;
}

/** Feats that keep a character from losing what the rules take (as PF2e Workbench reads them). Ferocity: at 0 HP, stay at 1 HP and gain
    wounded +1 instead of dropping, once a day (Incredible Ferocity: once an hour; Undying Ferocity: temporary HP equal to the level);
    Numb to Death and Bounce Back: once a day, losing dying gives no wounded. */
export const FEATS = {
  ferocity: "orc-ferocity",
  incredible: "incredible-ferocity",
  undying: "undying-ferocity",
  rampaging: "rampaging-ferocity",
  deliberate: "deliberate-death",
  numb: "numb-to-death",
  bounce: "bounce-back",
};
/** The "used" effects that mark them spent, with the same slugs as PF2e Workbench's, so either module sees the other's. */
export const USED = {
  ferocity: "orc-ferocity-used",
  deliberate: "deliberate-death-used",
  numb: "numb-to-death-used",
  bounce: "bounce-back-used",
};

/** A "used" effect's data (24 hours, or 1 hour for Incredible Ferocity). */
export function usedEffect(slug, name, img, hours = 24) {
  return {
    type: "effect",
    name,
    img,
    system: { slug, tokenIcon: { show: false }, duration: { value: hours, unit: "hours", sustained: false, expiry: "turn-start" } },
  };
}

/** Which feat, if any, spares the wounded a character gains on losing dying: "numb" (Numb to Death) first, then "bounce" (Bounce Back),
    each once a day. has: the character's feat slugs; used: its "used" effect slugs still running. */
export function sparedWounded(has = [], used = []) {
  const h = new Set(has),
    u = new Set(used);
  if (h.has(FEATS.numb) && !u.has(USED.numb)) return "numb";
  if (h.has(FEATS.bounce) && !u.has(USED.bounce)) return "bounce";
  return null;
}

/** Ferocity at 0 HP, or null. Answers { hours, temp } (temp: Undying Ferocity's temporary HP, the larger of the level and what it has). */
export function ferocity(has = [], used = [], { level = 0, temp = 0 } = {}) {
  const h = new Set(has);
  if (!h.has(FEATS.ferocity) || new Set(used).has(USED.ferocity)) return null;
  return {
    hours: h.has(FEATS.incredible) ? 1 : 24,
    temp: h.has(FEATS.undying) ? Math.max(Number(level) || 0, Number(temp) || 0) : null,
    rampaging: h.has(FEATS.rampaging),
  };
}

/** The initiative that puts a creature directly before another in the order (Player Core: a character knocked out moves its initiative
    to directly before the creature or effect that reduced it to 0 HP). others: the initiatives of every other combatant, current: the one
    it goes before. Halfway between it and the next higher one, or 1 above when none is higher. */
export function initiativeBefore(current, others = []) {
  const c = Number(current) || 0,
    higher = others.map(Number).filter(n => Number.isFinite(n) && n > c);
  return higher.length ? (Math.min(...higher) + c) / 2 : c + 1;
}

/** The held items unconsciousness drops (Player Core: you fall prone and drop items you're wielding or holding): { drop, stow }. A shield,
    a free-hand item or one attached to a shield is strapped on, so it goes back to worn instead (as PF2e Workbench does). items:
    [{ id, held, type, traits: [...] }]. */
export function heldItems(items = []) {
  const drop = [],
    stow = [];
  for (const i of items) {
    if (!i?.held) continue;
    const t = new Set(i.traits ?? []);
    (i.type === "shield" || t.has("free-hand") || t.has("attached-to-shield") ? stow : drop).push(i.id);
  }
  return { drop, stow };
}

/** Words for a dying card: one sentence for what happened. e: { kind, name, dying, from, dead, crit, nonlethal, wounded, woundedFrom,
    spared, hp, outcome, ferocity, temp, moved, instant }. */
export function dyingWords(e) {
  const n = e.name ?? "?";
  const w = e.wounded != null && e.wounded !== e.woundedFrom ? ` Wounded ${e.wounded}.` : "";
  const spare =
    e.spared === "numb"
      ? " Numb to Death: no wounded (once a day)."
      : e.spared === "bounce"
        ? " Bounce Back: no wounded (once a day)."
        : "";
  const moved = e.moved ? ` ${n}'s initiative moves to just before ${e.moved === true ? `the one that knocked ${n} out` : e.moved}.` : "";
  const drops = e.items
    ? ` Drops ${e.items}.${e.kept ? ` ${e.kept} stays strapped on.` : ""}`
    : e.kept
      ? ` ${e.kept} stays strapped on.`
      : "";
  switch (e.kind) {
    case "knockout":
      if (e.instant) return `${n} is killed outright (${e.instant}).`;
      if (e.nonlethal) return `${n} is knocked out by nonlethal damage: unconscious at 0 HP, not dying.${drops}${moved}`;
      if (e.dead) return `${n} is knocked out and dies: dying ${e.dying} is the limit.`;
      return `${n} is knocked out: dying ${e.dying}${e.crit ? " (a critical)" : ""}${e.woundedFrom ? `, with wounded ${e.woundedFrom}` : ""}.${drops}${moved}${e.deliberate ? ` Deliberate Death: ${n} can use it now (once a day).` : ""}`;
    case "hurt":
      return e.dead
        ? `${n} takes damage while dying and dies (dying ${e.from} → ${e.dying}).`
        : `${n} takes damage while dying: dying ${e.from} → ${e.dying}${e.crit ? " (a critical)" : ""}.`;
    case "doomed":
      return e.dying
        ? `${n} dies: doomed ${e.doomed} brings the dying limit down to ${e.max}, and ${n} is dying ${e.dying}.`
        : `${n} dies: doomed ${e.doomed} leaves no dying value to survive.`;
    case "recovery":
      if (e.dead) return `${n}'s recovery check: ${words(e.outcome)}. Dying ${e.from} → ${e.dying}: ${n} dies.`;
      if (e.stable) return `${n}'s recovery check: ${words(e.outcome)}. No longer dying, still unconscious at 0 HP.${w}${spare}`;
      return `${n}'s recovery check: ${words(e.outcome)}. Dying ${e.from} → ${e.dying}.`;
    case "healed":
      return `${n} is back up at ${e.hp} HP: no longer ${e.from ? "dying" : "unconscious"}.${w}${spare}`;
    case "lost":
      return `${n} is no longer dying.${e.unconscious ? " Still unconscious at 0 HP." : ""}${w}${spare}`;
    case "ferocity":
      return `${n} uses Orc Ferocity: stays at 1 HP instead of dropping${e.temp ? `, with ${e.temp} temporary HP` : ""}.${w}${e.rampaging ? ` Rampaging Ferocity: ${n} can Strike as part of it.` : ""}`;
    case "dropped":
      return e.items
        ? `${n} falls unconscious and drops ${e.items}.${e.kept ? ` ${e.kept} stays strapped on.` : ""}`
        : `${n} falls unconscious.${e.kept ? ` ${e.kept} stays strapped on.` : ""}`;
    case "enemy":
      if (e.how === "ko")
        return `${n} is knocked out by nonlethal damage: unconscious at 0 HP, not dying. ${n} comes to at 1 HP after 10 minutes or more (the GM says when), or when healed.`;
      return `${n} is reduced to 0 HP and ${e.how === "destroyed" ? "is destroyed" : "dies"}.`; /* PF2e's own card already says how (test build 1) */
    case "woke":
      return e.healed ? `${n} is healed and wakes up: no longer unconscious.` : `${n} takes damage and wakes up: no longer unconscious.`;
    case "treat":
      return `${n}'s wounded ${e.woundedFrom} ends: Treat Wounds restored HP.`;
    case "turn":
      return `${n} is dying ${e.dying}: a recovery check (DC ${e.dc}) at the start of the turn.`;
    default:
      return n;
  }
}
const words = o =>
  ({ criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" })[o] ??
  String(o ?? "?");
