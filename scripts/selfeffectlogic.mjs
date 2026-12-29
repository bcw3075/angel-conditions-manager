/* What an action's own effect does by itself (0.14.11), pure logic: no Foundry globals, so the unit tests run it in plain Node. */

export const KINETIC_AURA = "Compendium.pf2e.feat-effects.Item.pLurcSPQb2gjAzoP";
const RAGE = "Compendium.pf2e.feat-effects.Item.z3uyCMBddrPK5umr";

export const inStance = traits => (traits ?? []).includes("stance");
/** Is this effect a stance's? By its traits, or by its name for one put on by hand from the compendium ("Stance: Dragon Stance"). */
export const isStance = ({ traits, name }) => inStance(traits) || /^Stance:|\bStance$/i.test(String(name ?? ""));
export const overflows = traits => (traits ?? []).includes("overflow");

/** Does an action's own effect go on the moment it is used? A stance's always; another action's when its text asks no roll and no hit first
    ("If you hit", "Attempt a check", "Success"). A passive ability is never used. */
export function goesOnAtOnce({ html, traits, actionType, effect }) {
  if (!effect || !["action", "reaction", "free"].includes(actionType)) return false;
  if (inStance(traits)) return true;
  const t = String(html ?? "").replace(/@UUID\[[^\]]*\](?:\{([^}]*)\})?/g, "$1");
  return !/\[\[\/act|@Check\[|\bsuccess\b|\bsucceed|\bfail(?:s|ed|ure)?\b|\bhits?\b(?!\s+points?)/i.test(t.replace(/<[^>]+>/g, " "));
}

/** The effect a drink gives: the one effect the text of an elixir, a mutagen or a potion links, or null (none, or several to choose from). */
export function drinkEffect({ html, category }) {
  if (!["elixir", "mutagen", "potion"].includes(category)) return null;
  const all = [...new Set([...String(html ?? "").matchAll(/@UUID\[(Compendium\.[\w-]+\.[\w-]*effects[\w-]*\.Item\.[^\]]+)\]/g)].map(m => m[1]))];
  return all.length === 1 ? all[0] : null;
}

/** Does an effect end when its bearer is knocked out? A stance ("until you get knocked out"), the kinetic aura ("deactivates if you're
    knocked out") and Rage ("until you fall unconscious"). */
export const endsUnconscious = e => isStance(e) || e.source === KINETIC_AURA || e.source === RAGE;

/* ---------- an animist's apparition spells (0.14.17) ---------- */

export const APPARITION_TAG = "apparition-spell";
/** Does an effect's bonus look for spells tagged as an apparition's (Channeler's Stance)? PF2e 8.7.2 asks for the tag and gives it to no spell. */
export const asksApparitionTag = rules => (rules ?? []).some(r => JSON.stringify(r?.predicate ?? null).includes(`item:tag:${APPARITION_TAG}`));

/** Is this list of spells the one an animist's apparitions give? By the mark PF2e Dailies leaves (another mark is another class's), else a spontaneous list that says so in its
    name, else an animist's only spontaneous list (`alone`; not with an archetype, whose own list it could be). */
export const isApparitionList = ({ kind, name, daily, alone = false, animist = false, archetype = false }) =>
  kind === "spontaneous" && (daily ? daily === "animist-spontaneous" : /apparition/i.test(String(name ?? "")) || (alone && animist && !archetype));
