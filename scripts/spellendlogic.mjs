/* A spell's conditions ending with the spell (0.13.2, the audit's row D8), pure logic: no Foundry globals, so the unit tests run it in
   plain Node. A running spell (sources.mjs recordRunning) ends when it isn't Sustained by the end of its caster's turn (Player Core:
   "it lasts until the end of your next turn unless you use the Sustain action"), when it is Dismissed, or when the caster takes off
   PF2e Sustain Reminder's "Sustaining:" effect; its duration running out is the timed copies' own timer. */

/** PF2e's Sustain and Dismiss actions (pf2e.actionspf2e). */
export const SUSTAIN_ID = "3f5DMFu8fPiqHpRg";
export const DISMISS_ID = "AjLSHZSWQ90exdLo";

/** PF2e Sustain Reminder's effect on the caster: its slug is "sustaining-effect-<spell slug>". */
export const SUSTAINING_PREFIX = "sustaining-effect-";
export const sustainingSlug = spellSlug => (spellSlug ? `${SUSTAINING_PREFIX}${spellSlug}` : null);

/** Is a chat card PF2e's Sustain or Dismiss action? From the sheet it carries the action item (its slug, or its compendium source);
    from `game.pf2e.actions.get(x).use()` its flags are empty and only the flavor's `<h4 class="action"><strong>` names it
    (foundry-traps). Answers "sustain", "dismiss" or null. */
export function actionCardKind({ slug = null, origin = null, source = null, flavor = "", content = "" } = {}) {
  const ids = [origin, source].filter(Boolean).map(String);
  if (slug === "sustain" || ids.some(u => u.endsWith(SUSTAIN_ID))) return "sustain";
  if (slug === "dismiss" || ids.some(u => u.endsWith(DISMISS_ID))) return "dismiss";
  const title =
    /<h4[^>]*class="[^"]*\baction\b[^"]*"[^>]*>\s*<strong>\s*([^<]+?)\s*<\/strong>/i.exec(`${flavor ?? ""} ${content ?? ""}`)?.[1] ?? "";
  if (/^sustain$/i.test(title)) return "sustain";
  if (/^dismiss$/i.test(title)) return "dismiss";
  return null;
}

/** The round of the turn that just ended: PF2e fires pf2e.endTurn for a round's last turn with combat.round already the next
    (foundry-traps), so it is combat.previous.round when the previous turn is this combatant's. */
export function endedRound(combat, combatantId) {
  const p = combat?.previous;
  return p && p.combatantId === combatantId && Number.isFinite(p.round) ? p.round : (combat?.round ?? null);
}

/** Judge a running spell at its caster's turn end. rec: { sustained, cast: { combat, round, who } | null, kept: { combat, round } | null };
    turn: { combat, round, who }. Answers "skip" (not a sustained spell), "cast" (cast this turn: it lasts until the end of the next),
    "kept" (Sustained this turn), or "ends" (not Sustained: it ends now). */
export function judgeSustain(rec, turn) {
  if (!rec?.sustained || !turn) return "skip";
  const c = rec.cast;
  if (c && c.own !== false && c.combat === turn.combat && c.round === turn.round && c.who === turn.who)
    return "cast"; /* review E2: on its own turn only */
  const k = rec.kept;
  if (k && k.combat === turn.combat && k.round === turn.round) return "kept";
  return "ends";
}

/** Should the caster's turn start offer Sustain for this running spell? Only one cast before this turn, and not already kept this round. */
export function offerSustain(rec, turn) {
  if (!rec?.sustained || !turn) return false;
  const c = rec.cast;
  if (c && c.own !== false && c.combat === turn.combat && c.round === turn.round && c.who === turn.who) return false;
  const k = rec.kept;
  return !(k && k.combat === turn.combat && k.round === turn.round);
}

/** A text without its tags, a link read as its label. */
const wordsOf = html =>
  String(html ?? "")
    .replace(/@UUID\[[^\]]*?([^.\]]*)\](?:\{([^}]*)\})?/g, (m, name, label) => ` ${label ?? name} `)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

/** 0.14.4: who a spell's text lets Dismiss it: "you" ("You can Dismiss the spell"), "target" ("Each target can Dismiss the spell's effects on
    itself": Primal Herd, Vapor Form), or null when it says nothing (Heroism). */
export function dismissedBy(html) {
  const t = wordsOf(html);
  if (/\byou can(?: \w+)? dismiss\b/i.test(t)) return "you";
  if (/\b(?:targets?|creature|it) can dismiss\b/i.test(t)) return "target";
  return /\bdismiss(?:ed|ing)?\b/i.test(t.replace(/\bcan(?:'|’)t dismiss\b/gi, " ")) ? "you" : null;
}

/** 0.14.19: does an action's text plainly let whoever used it Dismiss its effect ("or you Dismiss the aura": Channel Elements; "You can
    Dismiss this form")? Not another thing ("You Dismiss a Spell"), nor an attempt that may fail: `dismissedBy` still sees the word there, and
    then a Dismiss asks. */
export const dismissesOwn = html =>
  /\byou (?:can (?:also )?)?dismiss (?:it\b|this \w|these \w|the (?:aura|effect|form|impulse|ability)\b)/i.test(wordsOf(html));

/** 0.14.4: two casts of one spell are told apart by who has them: [{ ..., name }] with "Blood Ward (Goblin)" for a name more than one
    of them has. who(rec): the names that may be shown. */
export const toldApart = (recs = [], who = () => []) =>
  recs.map(r => {
    const names = recs.filter(x => x.name === r.name).length > 1 ? [...new Set(who(r))] : [];
    return names.length ? { ...r, name: `${r.name} (${names.join(", ")})` } : r;
  });

/** Which running spells a Sustain or Dismiss card means: the only one with something tied to it, else the player picks. recs: the
    caster's running spells that have something tied to them (a sustained one only, for a Sustain). sure: false when the only one may still
    not be the one meant, so it is asked (0.14.4). */
export function meant(kind, recs = [], { sure = true } = {}) {
  const list = (recs ?? []).filter(r => kind !== "sustain" || r.sustained);
  if (!list.length) return { pick: null, choices: [] };
  if (list.length === 1 && sure) return { pick: list[0].key, choices: [] };
  return { pick: null, choices: list.map(r => ({ key: r.key, name: r.name })) };
}

const WHY = {
  "not-sustained": "wasn't Sustained this turn",
  dismissed: "was Dismissed",
  stopped: "is no longer being Sustained",
  gm: "was ended by the GM",
  "ran-out": "has run its time",
  overflow: "can't last through an overflow impulse",
  stance: "gave way to another stance",
  unconscious: "can't last while its bearer is unconscious",
};

/** A tied item's words: "Slowed 1 on Goblin" (gm) or "Slowed 1" (a player, who may not see the creature's name). */
const what = (t, gm) => `${t.label}${gm && t.name ? ` on ${t.name}` : ""}`;

/** The card words for a spell that ended. rec: { spell, caster, why, ended: [{ label, name }], holds: n, undone }. */
export function endWords(rec, { gm = false } = {}) {
  const out = [];
  const why = WHY[rec?.why] ?? "ended";
  const ended = (rec?.ended ?? []).map(t => what(t, gm));
  out.push(
    `${rec?.spell ?? "The spell"} ${why}, so it ends${ended.length ? `: ${ended.join(", ")} ${ended.length === 1 ? "ends" : "end"} with it` : ""}.`
  );
  if (gm && rec?.holds)
    out.push(`${rec.holds === 1 ? "A hold" : `${rec.holds} holds`} tied to it no longer ${rec.holds === 1 ? "counts" : "count"}.`);
  /* 0.14.11: what it leaves on those it healed (Garden of Healing) */
  if (rec?.left?.length)
    out.push(gm ? `${rec.leaves} is on ${rec.left.map(t => t.name).join(", ")}.` : `${rec.leaves} is on those it healed.`);
  /* 0.14.4: what Foundry or another module wouldn't let go */
  if (gm && rec?.stuck?.length)
    out.push(`Couldn't be taken off: ${rec.stuck.map(t => what(t, gm)).join(", ")}. Left to the GM: take ${rec.stuck.length === 1 ? "it" : "them"} off by hand.`);
  if (rec?.undone) out.push("(Undone by the GM.)");
  return out;
}

/** The turn-start card's words: rows [{ key, name, tied: [{ label, name }], state: "ask" | "kept" | "ended" }]. */
export function sustainWords(rows = [], { gm = false, caster = "" } = {}) {
  const out = [];
  for (const r of rows) {
    const tied = (r.tied ?? []).map(t => what(t, gm));
    const on = tied.length ? ` (${tied.join(", ")} ${tied.length === 1 ? "hangs" : "hang"} on it)` : "";
    if (r.state === "kept") out.push(`${caster ? `${caster}: ` : ""}${r.name} is Sustained this turn.`);
    else if (r.state === "ended") out.push(`${caster ? `${caster}: ` : ""}${r.name} ended.`);
    else out.push(`${caster ? `${caster}: ` : ""}Sustain ${r.name} this turn, or it ends at the end of the turn${on}.`);
  }
  return out;
}

/** A Sustain or Dismiss card that could mean several spells: its words. */
export function pickWords(kind, choices = [], picked = null) {
  if (picked) return [`${kind === "sustain" ? "Sustained" : "Dismissed"}: ${picked}.`];
  return [`Which spell ${kind === "sustain" ? "is Sustained" : "is Dismissed"}? ${choices.map(c => c.name).join(", ")}.`];
}
