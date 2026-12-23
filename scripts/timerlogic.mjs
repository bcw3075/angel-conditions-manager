/* Timers and the timed-condition tool (0.5.0): the pure logic, no Foundry globals. */

/** Seconds in one of PF2e's time units (rounds are 6 seconds). */
export const UNIT_SECONDS = { rounds: 6, minutes: 60, hours: 3600, days: 86400 };
/** The units the tool offers, in its order; "unlimited" and "encounter" take no number. */
export const UNITS = ["rounds", "minutes", "hours", "days", "unlimited", "encounter"];
export const EXPIRIES = ["turn-start", "turn-end", "round-end"];
/** Conditions the tool does not offer (as PF2e Toolbelt's tool): dying and unconscious have their own rules, persistent damage needs
    its damage. */
export const NOT_TIMED = new Set(["dying", "unconscious", "persistent-damage"]);

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Does a unit take a number? */
export const counted = unit => !["unlimited", "encounter"].includes(unit);

/** A duration as the tool keeps it: { value, unit, expiry, sustained }; a bad number becomes 1, an uncounted unit -1 with no expiry. */
export function cleanDuration({ value, unit, expiry } = {}) {
  unit = UNITS.includes(unit) ? unit : "rounds";
  if (!counted(unit)) return { value: -1, unit, expiry: null, sustained: false };
  /* 0.14.3: 0 rounds is "until the end of this turn" (or, for a creature yet to act, "until its turn this round") */
  const v = Number(value) === 0 && value !== "" && value != null && unit === "rounds" ? 0 : Math.max(1, Math.floor(Number(value) || 1));
  return { value: v, unit, expiry: EXPIRIES.includes(expiry) ? expiry : "turn-start", sustained: false };
}

/** Time left in words. remaining: seconds (Infinity for none); inCombat counts short times in rounds. */
export function timeLeft(remaining, { inCombat = false, unit = null } = {}) {
  if (unit === "encounter") return "until the encounter ends";
  if (remaining === Infinity || remaining == null || Number.isNaN(remaining)) return "until removed";
  if (remaining <= 0) return "ends now";
  if ((inCombat || unit === "rounds") && remaining < 60)
    return plural(Math.ceil(remaining / 6), "round"); /* rounds read as rounds out of combat too (test build 2 read "18 seconds") */
  if (remaining < 60) return plural(Math.ceil(remaining), "second");
  if (remaining <= 3540) return plural(Math.ceil(remaining / 60), "minute"); /* review 10: never "60 minutes" */
  if (remaining < 86400) {
    const h = Math.floor(remaining / 3600),
      m = Math.ceil((remaining % 3600) / 60);
    return m && m < 60 ? `${plural(Math.max(h, 1), "hour")}${h ? ` ${plural(m, "minute")}` : ""}` : plural(m >= 60 ? h + 1 : h, "hour");
  }
  const d = Math.floor(remaining / 86400),
    h = Math.ceil((remaining % 86400) / 3600);
  return h && h < 24 ? `${plural(d, "day")} ${plural(h, "hour")}` : plural(h >= 24 ? d + 1 : d, "day");
}

/** When a duration ends, in words: "at the start of Goblin's turn". */
export function endsWords(expiry, originName) {
  const whose = originName ? `${originName}'s` : "its own";
  if (expiry === "turn-start") return `at the start of ${whose} turn`;
  if (expiry === "turn-end") return `at the end of ${whose} turn`;
  if (expiry === "round-end") return "at the end of the round";
  return "";
}

/** A duration in words: "3 rounds", "1 hour", "until removed", "until the encounter ends". */
export function durationText({ value, unit } = {}) {
  if (unit === "unlimited") return "until removed";
  if (unit === "encounter") return "until the encounter ends";
  const one = { rounds: "round", minutes: "minute", hours: "hour", days: "day" }[unit] ?? unit;
  return plural(Number(value) || 1, one);
}

/** The rounds PF2e's clock must count (0.14.3). A length in rounds goes down at the start of its owner's turns (Player Core, Durations),
    and PF2e counts from the round it is made in: an owner who hasn't acted yet this round has its next turn in 0 rounds, not 1.
    owner: its place in the turn order, now: whose turn it is. */
export function roundsFromHere(value, { owner = -1, now = -1 } = {}) {
  return owner >= 0 && now >= 0 && owner > now ? Math.max(0, value - 1) : value;
}

/** The effect's name: "Effect: Frightened", with the origin when it is someone else ("(Goblin)"), or the label typed. */
export function timedName({ label = "", condition = "", value = null, valued = false, origin = null } = {}) {
  const typed = String(label ?? "").trim();
  if (typed) return typed;
  const n = `Effect: ${condition}`; /* no value: a Retch can lower it (test build 3 left "Effect: Sickened 2" on sickened 1) */
  return origin ? `${n} (${origin})` : n;
}

/** The effect source the tool makes: PF2e's timed effect granting the condition (as PF2e Toolbelt's does), its value by the grant's
    badge alteration, the origin for whose turn it ends on, hidden from players as "unidentified", and what the tool knew of its
    source and DC under the module's flag. id: the module id. */
export function timedEffectData(
  id,
  {
    condition,
    value = 1,
    duration,
    origin = null,
    hidden = false,
    label = "",
    dc = null,
    stat = null,
    source = "",
    by = null,
    counter = null,
    rules = null,
  } = {}
) {
  if (!condition?.uuid || NOT_TIMED.has(condition.slug)) return null;
  const d = cleanDuration(duration);
  const v = condition.valued ? Math.max(1, Math.floor(Number(value) || 1)) : null;
  const grant = { key: "GrantItem", uuid: condition.uuid, onDeleteActions: { grantee: "restrict" }, alterations: [] };
  if (v && v > 1) grant.alterations.push({ mode: "override", property: "badge-value", value: v });
  const system = { duration: d, tokenIcon: { show: false }, unidentified: !!hidden, rules: [grant] };
  if (origin?.actor)
    system.context = {
      origin: { actor: origin.actor, token: origin.token ?? null, item: null, spellcasting: null, rollOptions: [] },
      target: null,
      roll: null,
    };
  const goodDC = Number(dc) > 0 ? Math.floor(Number(dc)) : null;
  return {
    type: "effect",
    img: condition.img ?? null,
    system,
    name: timedName({ label, condition: condition.name, value: v, valued: condition.valued, origin: origin?.name ?? null }),
    flags: {
      [id]: {
        timed: {
          slug: condition.slug,
          value: v,
          dc: goodDC,
          stat: goodDC ? (["fortitude", "reflex", "will"].includes(stat) ? stat : "fortitude") : null,
          source: String(source ?? "").trim() || null,
          by,
          hidden: !!hidden,
          /* 0.14.1: how a save's result ends besides its time: a new save at the end of its turns (and its DC dropping), an Escape */
          ...(rules?.how ? { how: rules.how } : {}),
          /* 0.14.3: said with no value ("stunned for 1 round"): it takes every action until it ends (turns.mjs) */
          ...(rules?.whole && condition.slug === "stunned" ? { whole: true } : {}),
          ...(rules?.dcDrop ? { dcDrop: Number(rules.dcDrop) || 0 } : {}),
          ...(rules?.escape?.dc ? { escape: { dc: Number(rules.escape.dc) } } : {}),
          /* 0.13.1: what a counteract needs of its source: { rank, spell, item, running, traits } */
          ...(counter
            ? {
                rank: Number(counter.rank) || null,
                spell: !!counter.spell,
                item: counter.item ?? null,
                running: counter.running ?? null,
                traits: counter.traits ?? [],
              }
            : {}),
        },
      },
    },
  };
}

/** Is an effect a timer for the list? A counted duration, the encounter, sustained, or one the tool made (even unlimited). */
export function isTimer({ unit, sustained = false, mine = false } = {}) {
  return mine || sustained || (!!unit && unit !== "unlimited");
}

/** Sort a creature's timers: the soonest first, untimed last, then by name. */
export function sortTimers(rows) {
  return [...rows].sort((a, b) => (a.remaining ?? Infinity) - (b.remaining ?? Infinity) || String(a.name).localeCompare(String(b.name)));
}

/** The words of a timer's row: "Frightened 2: 3 rounds, ends at the start of Goblin's turn. DC 18 Will (Fear)". */
export function rowWords(r) {
  if (r.kind === "affliction") {
    /* 0.6.0: "Arsenic: stage 2 of 3, next save in 1 minute. DC 18 Fortitude" */
    const when =
      r.remaining === Infinity || r.remaining == null
        ? ""
        : r.waiting
          ? ", the save is waiting"
          : `, ${r.stage ? "next save" : "ends"} ${r.remaining <= 0 ? "now" : `in ${timeLeft(r.remaining, { inCombat: r.inCombat, unit: r.unit })}`}`;
    let a = `${r.name}: ${r.stage ? `stage ${r.stage} of ${r.maxStage}` : "onset"}${when}`;
    if (r.dc) a += `. DC ${r.dc}${r.stat ? ` ${r.stat.charAt(0).toUpperCase()}${r.stat.slice(1)}` : ""}`;
    return r.hidden ? `${a}. Hidden from players` : a;
  }
  const bits = [r.soon ? "under a round" : timeLeft(r.remaining, { inCombat: r.inCombat, unit: r.unit })];
  if (r.sustained) bits.push("sustained");
  if (r.counted && r.expiry) bits.push(`ends ${endsWords(r.expiry, r.originName)}`);
  let s = `${r.name}: ${bits.join(", ")}`;
  if (r.stage) s += `. Stage ${r.stage}${r.maxStage ? ` of ${r.maxStage}` : ""}`;
  if (r.dc) s += `. DC ${r.dc}${r.stat ? ` ${r.stat.charAt(0).toUpperCase()}${r.stat.slice(1)}` : ""}`;
  if (r.source) s += ` (${r.source})`;
  if (r.hidden) s += ". Hidden from players";
  return s;
}

/** Which creatures the Timers window shows, in order: those with a timer or a hold; with "Show everyone" the others after them (0.14.6). */
export function listed(all, everyone) {
  const busy = all.filter(c => c.timers.length || c.holds?.length);
  return everyone ? [...busy, ...all.filter(c => !busy.includes(c))] : busy;
}
