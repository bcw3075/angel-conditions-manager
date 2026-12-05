/* Restoration (0.12.1, found in play 2026-12-05): the pure parts. Its text: choose to reduce a condition or lessen a toxin. Reduce clumsy,
   enfeebled or stupefied by 2, or two of them by 1 each; lessen one toxin by a stage (not below stage 1). Heightened (4th): drained
   joins the list, a toxin goes down two stages, and a third option reduces doomed by 1. A creature benefits from one restoration a
   day, and from only one restoration on a given toxin exposure. */

export const RESTORE_LIST = ["clumsy", "enfeebled", "stupefied"];
export const DAY = 86400;

const cap = s => String(s ?? "").charAt(0).toUpperCase() + String(s ?? "").slice(1);

/** The choices Restoration offers on this target. conds: { slug: value } (only conditions it can lower: not given by an effect);
    toxins: [{ id, name, stage, restored }]; doomed: its value. Each answer: { key, label, reduce: [{ slug, by }], toxin?: { id, name, by } }. */
export function restorationOptions({ rank = 2, conds = {}, toxins = [], doomed = 0 }) {
  const list = rank >= 4 ? [...RESTORE_LIST, "drained"] : RESTORE_LIST;
  const here = list.filter(s => Number(conds[s]) > 0), out = [];
  for (const s of here) out.push({ key: `two:${s}`, label: `${cap(s)} −2`, reduce: [{ slug: s, by: 2 }] });
  for (let i = 0; i < here.length; i++) for (let j = i + 1; j < here.length; j++)
    out.push({ key: `one:${here[i]}+${here[j]}`, label: `${cap(here[i])} and ${here[j]} −1`, reduce: [{ slug: here[i], by: 1 }, { slug: here[j], by: 1 }] });
  for (const t of toxins) if (Number(t.stage) > 1 && !t.restored)
    out.push({ key: `toxin:${t.id}`, label: `${t.name}: lessen`, reduce: [], toxin: { id: t.id, name: t.name, by: rank >= 4 ? 2 : 1 } });
  if (rank >= 4 && Number(doomed) > 0) out.push({ key: "doomed", label: "Doomed −1", reduce: [{ slug: "doomed", by: 1 }] });
  return out;
}

/** Has the creature had a restoration within the day? at: the world time of its last one. */
export const restoredToday = (at, now) => Number.isFinite(Number(at)) && at !== null && now - Number(at) < DAY && now >= Number(at);

/** The card's words. rec: { name, state: "done" | "choose" | "today" | "nothing" | "gm", changes?: [{ what, from, to }], why?, undone? }. */
export function reliefWords(rec, { gm = false } = {}) {
  if (!rec) return [];
  const n = rec.name ?? "The target";
  const ch = (rec.changes ?? []).map(c => c.toxin ? `${c.what} from stage ${c.from} to ${c.to}` : c.to > 0 ? `${c.what} ${c.from} to ${c.to}` : `${c.what} ${c.from} removed`);
  if (rec.undone) return [`Undone: ${n}'s restoration was taken back.`];
  switch (rec.state) {
    case "done": return [`Restoration: ${n}'s ${ch.join(" and ")}.`];
    case "choose": return [`Restoration: choose what it does for ${n}.`];
    case "today": return [`${n} has already had a restoration in the last day: it does nothing.`];
    case "nothing": return [`${n} has nothing Restoration can lower.`];
    case "gm": return gm ? [`Restoration left to the GM: ${rec.why}.`] : [];
    default: return [];
  }
}
