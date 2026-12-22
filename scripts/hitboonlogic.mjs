/* Hit boons (0.13.10), pure logic: no Foundry globals, so the unit tests run it in plain Node. A feat or action whose own Strike, when
   it hits, gives an effect to its user or the user's allies (found in play 2026-12-12: Rallying Charge's temporary HP were added by
   hand). PF2e has the effects but nothing puts them on. */

/** The family, by the feat's slug (a sweep of every PF2e feat, action, class feature and item on 2026-12-15 for "if your Strike hits"
    with a linked effect that goes on the user or allies; riders on the target are the audit's 0.16.0). effect: the compendium effect;
    needs: "hit" (the attack roll decides) or "damage" (the hit must deal damage: a damage-taken card on the Strike's target);
    hit / fail: who gets it on a hit, and on a failure (not a critical failure); self: the user; allies: the range in feet of the
    user's allies who get it (0: none); see: an ally that can't see (blinded, unconscious) gets nothing ("who saw you hit"). */
export const HIT_BOONS = Object.freeze({
  "rallying-charge-marshal": Object.freeze({
    effect: "Compendium.pf2e.feat-effects.Item.wjNNHgX6ceKLbn8Q",
    needs: "damage",
    hit: Object.freeze({ self: false, allies: 60, see: true }),
    fail: null,
  }),
  "revitalizing-finisher": Object.freeze({
    effect: "Compendium.pf2e.feat-effects.Item.EgOcWruvNdVIpNAC",
    needs: "hit",
    hit: Object.freeze({ self: true, allies: 30, see: false }),
    fail: Object.freeze({ self: true, allies: 0, see: false }),
  }),
});

/** Hits that always give their own user something, with no card first to say so (0.14.4), by the feat's or the spell's slug. kind: "strike"
    (the user has the feat) or "spell" (the spell attack's own card); needs: as above; all: roll options the hit must have; not: ones it
    must not have; foe: how many of FOE_CONDITIONS the target must have; answers: the effect's ChoiceSet answer by the hit's degree (its
    one ChoiceSet is its first rule); ranked: the effect takes the spell's rank. */
export const HIT_GAINS = Object.freeze({
  /* "When you damage a creature with a Strike using your deity's favored weapon": half your level, your level on a critical */
  "replenishment-of-war": Object.freeze({
    kind: "strike",
    effect: "Compendium.pf2e.feat-effects.Item.BJc494USeyM011p3",
    needs: "damage",
    all: ["item:deity-favored"],
    answers: { hit: 2, critical: 1 },
  }),
  /* "Whenever you successfully Strike a creature with an Aldori Dueling Sword": 5, or 10 on a critical */
  "aldori-swordlord": Object.freeze({
    kind: "strike",
    effect: "Compendium.pf2e.feat-effects.Item.eJyyBqrXLOE4R9JI",
    needs: "hit",
    all: ["item:base:aldori-dueling-sword"],
    answers: { hit: 5, critical: 10 },
  }),
  /* "a melee weapon Strike against a foe that has at least two of the following conditions ... If you hit such a foe" */
  "flamboyant-cruelty": Object.freeze({
    kind: "strike",
    effect: "Compendium.pf2e.feat-effects.Item.v2HDcrxQF2Dncjbs",
    needs: "hit",
    all: ["item:melee"],
    not: ["item:category:unarmed"],
    foe: 2,
  }),
  /* "Make a spell attack roll. On a hit, ... you gain 1d4 temporary Hit Points" (1d4 a rank: PF2e's effect rolls them itself) */
  "gluttons-jaws": Object.freeze({
    kind: "spell",
    effect: "Compendium.pf2e.spell-effects.Item.mrSulUdNbwzGSwfu",
    needs: "hit",
    ranked: true,
  }),
});
export const FOE_CONDITIONS = Object.freeze(["clumsy", "drained", "enfeebled", "frightened", "sickened", "stupefied"]);

/** What a hit gives its user: [{ slug, effect, selections, rank }]. ev: { step: "hit" (an attack card) or "damage" (a damage-taken card),
    options (the card's roll options), critical, feats (the user's item slugs), foe (the target's condition slugs) }. */
export function gainsOf({ step, options = [], critical = false, feats = [], foe = [] }) {
  const o = new Set(options),
    out = [];
  for (const [slug, d] of Object.entries(HIT_GAINS)) {
    if (d.needs !== step) continue;
    if (d.kind === "strike" ? !(o.has("action:strike") && feats.includes(slug)) : !o.has(`item:slug:${slug}`)) continue;
    if (!(d.all ?? []).every(x => o.has(x)) || (d.not ?? []).some(x => o.has(x))) continue;
    if (d.foe && FOE_CONDITIONS.filter(c => foe.includes(c)).length < d.foe) continue;
    const rank = d.ranked ? Number([...o].find(x => /^item:rank:\d+$/.test(x))?.slice(10)) || null : null;
    out.push({ slug, effect: d.effect, rank, selections: d.answers ? { 0: d.answers[critical ? "critical" : "hit"] } : null });
  }
  return out;
}

/** How long a used feat waits for its Strike, and a hit for its damage (ms): the same 5 minutes as a reroll. */
export const BOON_WINDOW = 300000;

/** Which hit boon a card's PF2e origin is (a feat's or an NPC action's card), or null. */
export function boonOfOrigin(origin) {
  if (!origin || !["feat", "action"].includes(origin.type)) return null;
  for (const o of origin.rollOptions ?? []) {
    const m = /^origin:item:slug:(.+)$/.exec(o);
    if (m && HIT_BOONS[m[1]]) return m[1];
  }
  return null;
}

const HIT = new Set(["success", "criticalSuccess"]);

/** What a Strike step does to a waiting boon. pending: { slug, stage: "wait" | "hit" | "missed" | "done", strike, target, gave }
    (null: nothing waits); ev: { kind: "attack", outcome, reroll, card, target, userTok } or { kind: "damage", dealt, target, by (true: the card's
    origin is the user, false: someone else, null: not known) }.
    Answers { give: null | "hit" | "fail", redo (take off what the card a reroll replaces gave), next (the new pending, or null to
    clear it), keep (leave pending as it is) }. */
export function boonStep(pending, ev) {
  const none = { give: null, redo: false, next: null, keep: true };
  const def = pending ? HIT_BOONS[pending.slug] : null;
  if (!def || !ev) return none;
  if (ev.kind === "attack") {
    const fresh = pending.stage === "wait";
    /* a hero point's reroll of the Strike this boon already followed: decide again from its new result */
    /* only when no later Strike came after it (review 3: a reroll of a later Strike must not decide this one again) */
    const again = !fresh && !!ev.reroll && !!pending.strike && !pending.later;
    if (!fresh && !again) {
      /* a later Strike while the hit's damage is still to come: keep waiting, and remember a later Strike came */
      if (pending.stage === "hit") return { give: null, redo: false, next: { ...pending, later: true }, keep: false };
      return { ...none, keep: false };
    }
    const base = {
      slug: pending.slug,
      card: pending.card,
      at: pending.at,
      strike: ev.card ?? null,
      target: ev.target ?? null,
      userTok: ev.userTok ?? pending.userTok ?? null,
    };
    const redo = again && !!pending.gave;
    const hit = HIT.has(ev.outcome);
    if (def.needs === "damage") {
      if (hit) return { give: null, redo, next: { ...base, stage: "hit", gave: false }, keep: false };
      return { give: null, redo, next: { ...base, stage: "missed", gave: false }, keep: false };
    }
    const give = hit ? "hit" : ev.outcome === "failure" && def.fail ? "fail" : null;
    return { give, redo, next: { ...base, stage: "done", gave: !!give }, keep: false };
  }
  if (ev.kind === "damage") {
    if (pending.stage !== "hit") return none;
    if (pending.target && ev.target && pending.target !== ev.target) return none; /* damage to someone else */
    /* review 2: only the user's own blow (the card's origin) counts; with no target kept, the origin must say so */
    if (ev.by === false || (!pending.target && ev.by !== true)) return none;
    /* the user's own blow brought to nothing: the hit dealt no damage, so the boon is spent */
    if (!(ev.dealt > 0)) return ev.by === true ? { give: null, redo: false, next: { ...pending, stage: "done", gave: false }, keep: false } : none;
    return { give: "hit", redo: false, next: { ...pending, stage: "done", gave: true }, keep: false };
  }
  return none;
}

/** Is a pending boon still in time? now and the times in ms (the server's clock). */
export const boonInTime = (pending, now) =>
  !!pending && now - (pending.stage === "wait" ? (pending.at ?? 0) : (pending.hitAt ?? pending.at ?? 0)) <= BOON_WINDOW;

/** The words under the card. rows: [{ name, state, hidden }]; states: on, renewed, already, immune, missing, choice, error,
    unseen (an ally that couldn't see the hit). effect: the effect's name; why: "hit" | "fail" | "damage"; gm: false gives the
    public line (only who got it, nothing hidden). */
export function boonWords(effect, rows, { why = "hit", undone = false, gm = true } = {}) {
  const name =
    String(effect ?? "")
      .replace(/^Effect:\s*/i, "")
      .trim() || "The effect";
  const list = gm ? (rows ?? []) : (rows ?? []).filter(r => ["on", "renewed"].includes(r.state) && !r.hidden);
  const got = list.filter(r => ["on", "renewed"].includes(r.state)).map(r => r.name);
  const out = [];
  const reason = why === "damage" ? "the Strike hit and dealt damage" : why === "fail" ? "the Strike failed" : "the Strike hit";
  if (got.length) out.push(`${name}: ${reason}, so ${listWords(got)} ${got.length === 1 ? "gets" : "get"} its effect.`);
  else if (gm && list.length) out.push(`${name}: ${reason}, but nobody new gets its effect.`);
  if (gm)
    for (const r of list)
      if (r.state === "already") out.push(`${r.name} already has it from this Strike.`);
      else if (r.state === "unseen") out.push(`${r.name} gets nothing: they couldn't see the hit (${r.why ?? "can't see"}).`);
      else if (r.state === "immune") out.push(`${r.name} is immune (${r.immune}).`);
      else if (r.state === "choice") out.push(`${r.name}: the effect asks a choice; put it on by hand.`);
      else if (r.state === "missing" || r.state === "error") out.push(`Something went wrong putting it on ${r.name} (see the console).`);
  if (out.length && undone) out.push("(Undone by the GM.)");
  return out;
}

const listWords = names =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
