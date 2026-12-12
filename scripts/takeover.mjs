/* Taking over PF2e Workbench's condition automation (0.7.0, cm-6: Rhea, 2026-11-30, "I'd like out mod to handle everything and turn
   anything overlaping off on other mads", and "Make sure those fuctions CAN be turned off without effecting whatever else workbenchg
   is doing"). Each of Workbench's jobs sits behind its own setting and its hooks run only while one of their settings is on, so
   switching off exactly the settings whose job this module does leaves the rest of Workbench as it was. World settings are switched
   by the active GM's page and their old values kept (`workbenchWas`), so turning `replaceWorkbench` (or the part) off puts them back;
   per-browser settings are switched on every page that loads this module and kept in that browser (`workbenchWasClient`). */
import { ID } from "./effect.mjs";
import { isActiveGM } from "./shared.mjs";
import { WORKBENCH, WORKBENCH_PARTS, offValue, isOn } from "./turnlogic.mjs";

const has = key => game.settings.settings.has(`${WORKBENCH}.${key}`);
const get = key => {
  try {
    return game.settings.get(WORKBENCH, key);
  } catch {
    return undefined;
  }
};

/** Whether this module does a part's job now: `replaceWorkbench` and the part's own setting both on. */
export const takingOver = part => !!game.settings.get(ID, "replaceWorkbench") && !!game.settings.get(ID, part);

/** Whether PF2e Workbench still does this job on this page (its setting on): then this module leaves it alone, so the two never both
    act (the guard for a browser whose Workbench setting couldn't be switched). */
export const workbenchDoes = key => !!game.modules.get(WORKBENCH)?.active && has(key) && isOn(get(key));

/** Switch Workbench's settings to match: off for every part this module takes over, back to what they were for any part it no longer
    does. Answers { off: [...], back: [...] } for this page. Runs at `ready` and when one of this module's settings changes. */
let syncing = Promise.resolve();
export function syncWorkbench() {
  /* review 8: one at a time (ready and two settings changing at once), so no run overwrites another's kept values */
  const run = syncing.then(syncNow, syncNow);
  syncing = run.catch(() => {});
  return run;
}

async function syncNow() {
  const out = { off: [], back: [] };
  if (!game.modules.get(WORKBENCH)?.active) return out;
  const gm = isActiveGM();
  const worldWas = foundry.utils.deepClone(game.settings.get(ID, "workbenchWas") ?? {});
  const clientWas = foundry.utils.deepClone(game.settings.get(ID, "workbenchWasClient") ?? {});
  let worldChanged = false,
    clientChanged = false;
  for (const [part, keys] of Object.entries(WORKBENCH_PARTS)) {
    const take = takingOver(part);
    for (const [scope, list] of [
      ["world", keys.world ?? []],
      ["client", keys.client ?? []],
    ]) {
      if (scope === "world" && !gm) continue;
      const was = scope === "world" ? worldWas : clientWas;
      for (const key of list) {
        if (!has(key)) continue;
        const now = get(key);
        if (take && isOn(now)) {
          if (!(key in was)) was[key] = now;
          await game.settings.set(WORKBENCH, key, offValue(now, key));
          out.off.push(key);
          if (scope === "world") worldChanged = true;
          else clientChanged = true;
        } else if (!take && key in was) {
          if (!isOn(now)) {
            await game.settings.set(WORKBENCH, key, was[key]);
            out.back.push(key);
          }
          delete was[key];
          if (scope === "world") worldChanged = true;
          else clientChanged = true;
        }
      }
    }
  }
  if (worldChanged && gm) await game.settings.set(ID, "workbenchWas", worldWas);
  if (clientChanged) await game.settings.set(ID, "workbenchWasClient", clientWas);
  if (out.off.length || out.back.length)
    console.log(`${ID} | PF2e Workbench: switched off ${out.off.join(", ") || "nothing"}; put back ${out.back.join(", ") || "nothing"}`);
  return out;
}
