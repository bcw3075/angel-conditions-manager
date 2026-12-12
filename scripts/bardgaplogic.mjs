/* Bard Helper's gaps (0.12.1, Rhea 2026-12-05, "Fill Bard Helper's gaps"): the pure parts. PF2e Bard Helper adds the traits of the
   bard's performance type (singing and oratory: auditory, linguistic) to the composition it casts, and leaves out every creature
   that shares no language with the bard. By the rules those traits belong to Performance actions, not composition spells, so an
   ally the song really reaches (an animal companion with no languages) was missed. This module puts Bard Helper's own effect on it. */

export const BH = "pf2e-bard-helper";
export const BH_FLAG = "pf2eBardHelper"; /* Bard Helper's flag scope (its id in camel case): flags.pf2eBardHelper.stamped */

/** The values of options with a prefix ("origin:item:trait:" → the card's traits). */
export const optionValues = (options, prefix) =>
  (options ?? []).filter(o => typeof o === "string" && o.startsWith(prefix)).map(o => o.slice(prefix.length));

/** Bard Helper's own language test (its canUnderstand): both list languages and share one. */
export const bhUnderstands = (a, b) => !!(a?.length && b?.length && a.some(l => b.includes(l)));

/** Was a creature left out only because Bard Helper made the song linguistic? The spell itself isn't, the card is, and the two
    share no language by Bard Helper's test. */
export const wronglyLeftOut = ({ spellTraits = [], cardTraits = [], understood = false }) =>
  !spellTraits.includes("linguistic") && cardTraits.includes("linguistic") && !understood;

/** Bard Helper's reach for a composition: the area's size, else the range, else 60 feet. */
export const bhRange = spell => Number(spell?.system?.area?.value) || parseInt(spell?.system?.range?.value, 10) || 60;

/** Which side the song is for: Bard Helper's alliance, flipped for a bard on the opposition's side. */
export const songSide = (alliance, bardAlliance) =>
  bardAlliance === "opposition" ? (alliance === "party" ? "opposition" : "party") : alliance;

/** The card's words. rows: { name, state: "on" | "immune" | "error" | "unchecked", immune?, hidden? }. Players see who got it; immunities and hidden
    creatures are on the GM's line only. */
export function gapWords(effect, rows, { gm = false, undone = false } = {}) {
  const name = String(effect ?? "the song").replace(/^(Spell )?Effect:\s*/i, "");
  const seen = rows.filter(r => gm || !r.hidden),
    on = seen.filter(r => r.state === "on").map(r => r.name);
  const out = [];
  if (on.length)
    out.push(
      undone
        ? `Undone: ${on.join(", ")} no longer get${on.length === 1 ? "s" : ""} ${name}.`
        : `${on.join(", ")} also get${on.length === 1 ? "s" : ""} ${name}: Bard Helper left ${on.length === 1 ? "this ally" : "these allies"} out for sharing no language with the bard, but the song itself isn't linguistic.`
    );
  if (gm)
    for (const r of seen) {
      if (r.state === "immune") out.push(`${r.name}: immune (${r.immune}).`);
      else if (r.state === "error") out.push(`${r.name}: couldn't be given ${name}; add it by hand.`);
      else if (r.state === "unchecked" && !undone)
        out.push(
          `${r.name}: not checked (open the scene on this page to measure reach and walls); add ${name} by hand if the song reaches.`
        );
    }
  return out;
}
