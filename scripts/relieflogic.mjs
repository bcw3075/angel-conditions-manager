/* Spells that lower or clear conditions (0.12.1, found in play 2026-12-05 with Restoration; Rhea, 3:45 PM: "That applys to any spell that
   clears or lowers condustions"): the pure parts. Restoration: Its text: choose to reduce a condition or lessen a toxin. Reduce clumsy,
   enfeebled or stupefied by 2, or two of them by 1 each; lessen one toxin by a stage (not below stage 1). Heightened (4th): drained
   joins the list, a toxin goes down two stages, and a third option reduces doomed by 1. A creature benefits from one restoration a
   day, and from only one restoration on a given toxin exposure. */
import { cap } from "./commonlogic.mjs";

export const RESTORE_LIST = ["clumsy", "enfeebled", "stupefied"];
export const DAY = 86400;

/** The choices Restoration offers on this target. conds: { slug: value } (only conditions it can lower: not given by an effect);
    toxins: [{ id, name, stage, restored }]; doomed: its value. Each answer: { key, label, reduce: [{ slug, by }], toxin?: { id, name, by } }. */
export function restorationOptions({ rank = 2, conds = {}, toxins = [], doomed = 0 }) {
  const list = rank >= 4 ? [...RESTORE_LIST, "drained"] : RESTORE_LIST;
  const here = list.filter(s => Number(conds[s]) > 0),
    out = [];
  for (const s of here) out.push({ key: `two:${s}`, label: `${cap(s)} −2`, reduce: [{ slug: s, by: 2 }] });
  for (let i = 0; i < here.length; i++)
    for (let j = i + 1; j < here.length; j++)
      out.push({
        key: `one:${here[i]}+${here[j]}`,
        label: `${cap(here[i])} and ${here[j]} −1`,
        reduce: [
          { slug: here[i], by: 1 },
          { slug: here[j], by: 1 },
        ],
      });
  for (const t of toxins)
    if (Number(t.stage) > 1 && !t.restored)
      out.push({ key: `toxin:${t.id}`, label: `${t.name}: lessen`, reduce: [], toxin: { id: t.id, name: t.name, by: rank >= 4 ? 2 : 1 } });
  if (rank >= 4 && Number(doomed) > 0) out.push({ key: "doomed", label: "Doomed −1", reduce: [{ slug: "doomed", by: 1 }] });
  return out;
}

/** The spells this module runs, by slug: whose space they work on, and the day flag of the ones a creature benefits from once a day. */
export const RELIEF = {
  restoration: { self: false, daily: "restoredAt" },
  "cleanse-affliction": { self: false },
  "restorative-moment": { self: false, daily: "momentAt" },
  stabilize: { self: false },
  "veil-of-confidence": { self: true },
  "halcyon-mists": { self: false, living: true },
  "soothing-mist": { self: false, living: true },
};
export const MIST_TYPES = ["acid", "bleed", "fire", "poison", "void"];

/** The choices a spell offers on this creature. state: { conds: { slug: value }, toxins (poisons), afflictions (every one this module
    runs): [{ id, name, stage, restored, cleansed }], persistent: [{ id, type }] }. Each answer: { key, label, reduce: [{ slug, by }],
    toxin?: { id, name, by, mark }, end?: { id, what } }. */
export function reliefOptions(slug, { rank = 1, conds = {}, toxins = [], afflictions = [], persistent = [] } = {}) {
  const has = s => Number(conds[s]) > 0;
  switch (slug) {
    case "restoration":
      return restorationOptions({ rank, conds, toxins, doomed: conds.doomed ?? 0 });
    case "cleanse-affliction" /* "If it has advanced past stage one, reduce the stage by one", once for a given case */:
      return afflictions
        .filter(a => (Number(a.stage) > 1 || (a.locked && Number(a.stage) === 1)) && !a.cleansed)
        .map(a => ({
          key: `aff:${a.id}`,
          label: `${a.name}: lessen`,
          reduce: [],
          toxin: { id: a.id, name: a.name, by: 1, mark: "cleansed" },
        }));
    case "restorative-moment": {
      /* doomed and drained each down by 1 */
      const reduce = ["doomed", "drained"].filter(has).map(s => ({ slug: s, by: 1 }));
      return reduce.length ? [{ key: "moment", label: "Doomed and drained −1", reduce }] : [];
    }
    case "stabilize":
      return has("dying") ? [{ key: "stabilize", label: "Stabilize", reduce: [], stabilize: true }] : [];
    case "veil-of-confidence":
      return has("frightened") ? [{ key: "veil", label: "Frightened −1", reduce: [{ slug: "frightened", by: 1 }] }] : [];
    case "halcyon-mists":
    case "soothing-mist" /* end one source of persistent acid, bleed, fire, poison or void damage */:
      return persistent
        .filter(p => MIST_TYPES.includes(p.type))
        .map(p => ({
          key: `end:${p.id}`,
          label: `End ${p.formula ? `${p.formula} ` : ""}${p.type}`,
          reduce: [],
          end: { id: p.id, what: `persistent ${p.type} damage` },
        }));
    default:
      return [];
  }
}

/** Has the creature had a restoration within the day? at: the world time of its last one. */
export const restoredToday = (at, now) => Number.isFinite(Number(at)) && at !== null && now - Number(at) < DAY && now >= Number(at);

/** The card's words. rec: { spell, name, state: "done" | "choose" | "today" | "nothing" | "gm", changes?: [{ what, from, to, toxin?, ended? }],
    why?, undone?, note? (GM only) }. */
export function reliefWords(rec, { gm = false } = {}) {
  if (!rec) return [];
  const n = rec.name ?? "The target",
    sp = rec.spell ?? "Restoration";
  const ch = (rec.changes ?? []).map(c =>
    c.held === "lock"
      ? `${c.what} can't be lowered${gm && c.why ? ` (${c.why})` : ""}`
      : c.held
        ? `${c.what} held at ${c.from}${gm && c.why ? ` (${c.why})` : ""}`
        : c.stabilized
          ? "dying ended (see the card below)"
          : c.ended
            ? `${c.what} ended`
            : c.toxin
              ? c.from === c.to
                ? `${c.what} can be recovered from now` /* 0.14.4: it couldn't go below stage 1 until this spell */
                : `${c.what} from stage ${c.from} to ${c.to}`
              : c.to > 0
                ? `${c.what} ${c.from} to ${c.to}`
                : `${c.what} ${c.from} removed`
  );
  const note = gm && rec.note ? [rec.note] : [];
  if (rec.undone) return [`Undone: ${n}'s ${sp.toLowerCase()} was taken back.`];
  switch (rec.state) {
    case "done":
      return [`${sp}: ${n}'s ${ch.join(" and ")}.`, ...note];
    case "choose":
      return [`${sp}: choose what it does for ${n}.`, ...note];
    case "today":
      return [`${n} has already had ${sp.toLowerCase()} in the last day: it does nothing.`];
    case "nothing":
      return [`${n} has nothing ${sp} can lower or end.`, ...note];
    case "gm":
      return gm ? [`${sp} left to the GM: ${rec.why}.`] : [];
    default:
      return [];
  }
}
