/* The startup check of every outside id and name (code review CM-4 and CM-6, 0.13.5): on the active GM's page when the world loads,
   each entry of outsidelogic.mjs's OUTSIDE is looked up; any PF2e no longer has is warned once, in the console and to the GM. The API's
   `outsideCheck()` runs it again by hand (the release's live round does). */
import { ID } from "./effect.mjs";
import { isActiveGM } from "./shared.mjs";
import { OUTSIDE, outsideWords } from "./outsidelogic.mjs";

const at = path => path.split(".").reduce((o, k) => o?.[k], globalThis);

async function checkOne(e) {
  try {
    if (e.kind === "uuid") {
      const doc = await fromUuid(e.id).catch(() => null);
      if (!doc) return false;
      if (e.choiceSet && !(doc.system?.rules ?? []).some(r => r.key === "ChoiceSet")) return false;
      return true;
    }
    if (e.kind === "slug") {
      const pack = game.packs.get(e.pack);
      if (!pack) return false;
      const index = await pack.getIndex({ fields: ["system.slug"] });
      return index.some(x => (x.system?.slug ?? null) === e.id);
    }
    if (e.kind === "roll") return !!CONFIG.Dice?.rolls?.find(r => r.name === e.id);
    if (e.kind === "api") return typeof at(e.id) === "function";
    if (e.kind === "source") {
      const fn = at(e.path);
      const text = SOURCES.get(e.path) ?? (typeof fn === "function" ? String(fn) : null);
      return !!text && text.includes(e.id);
    }
  } catch (err) {
    console.warn(`${ID} | outside check ${e.id}`, err);
    return false;
  }
  return false;
}

/* 0.13.7 live test: the source of a function read before this module wraps it (Mirror Image wraps applyDamage, and libWrapper's
   wrapper doesn't hold PF2e's text), so the check reads PF2e's own code */
const SOURCES = new Map();
export function snapshotSources() {
  for (const e of OUTSIDE)
    if (e.kind === "source" && !SOURCES.has(e.path)) {
      const fn = at(e.path);
      if (typeof fn === "function") SOURCES.set(e.path, String(fn));
    }
}

/** Look up every outside name; answers { checked, missing: [entries] } and warns for the missing ones. */
export async function outsideCheck({ quiet = false } = {}) {
  const missing = [];
  for (const e of OUTSIDE) if (!(await checkOne(e))) missing.push(e);
  if (missing.length && !quiet) {
    const lines = outsideWords(missing);
    console.warn(`${ID} | PF2e no longer has what these parts of the module use (a PF2e update?):\n- ${lines.join("\n- ")}`);
    ui.notifications?.warn(
      `Conditions Manager: ${missing.length} thing(s) it uses from PF2e were not found (a PF2e update?), so part of it may not work. The console names them.`,
      { permanent: true }
    );
  }
  return { checked: OUTSIDE.length, missing: missing.map(m => ({ id: m.id, feature: m.feature, what: m.what })) };
}

export function outsideHooks() {
  Hooks.once("ready", () => {
    if (isActiveGM()) outsideCheck().catch(e => console.error(`${ID} | outside check`, e));
  });
}
