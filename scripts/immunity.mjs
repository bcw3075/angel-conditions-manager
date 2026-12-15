/* Temporary immunity (0.14.0, the audit's C4): after a save against a source whose text says so, the creature gets a visible effect
   "Immune: <source> (<creature>)" for the stated time (Rhea, cm-15: everyone sees it, as PF2e's own Demoralize immunity), and a later
   save against the same source while it lasts puts nothing on. Called from the save results (spellsaves.mjs) on the active GM's page. */
import { ID, nameHidden, escHTML } from "./effect.mjs";
import { tokenOf } from "./shared.mjs";
import { readImmunity, immunityFor, covers, immunityName } from "./immunitylogic.mjs";

export const tempImmunityOn = () => {
  try {
    return game.settings.get(ID, "tempImmunity");
  } catch {
    return false;
  }
};

/* review F1: the live remaining duration first (a stored false must not hide it) */
const expired = e => !!(e.remainingDuration?.expired || e.system?.expired || e.isExpired);

/** The source as kept on an immunity: { name, uuid, by }. */
export const sourceKey = item => ({ name: item?.name ?? "", uuid: item?.uuid ?? null, by: item?.actor?.uuid ?? null });

/** The creature's running immunity effect that covers this source, or null. */
export function immuneNow(actor, item, { card = null } = {}) {
  if (!tempImmunityOn()) return null;
  const src = sourceKey(item);
  /* review F9: an immunity this same card gave (a second variant on it) doesn't block it */
  return (
    (actor?.itemTypes?.effect ?? []).find(
      e => covers(e.flags?.[ID]?.tempImmune, src) && !expired(e) && !(card && e.flags[ID].tempImmune.card === card)
    ) ?? null
  );
}

/** What the source's text says this degree gives in immunity: { duration, all, words, gm } or null. */
export function immunityOf(item, html, degree) {
  if (!tempImmunityOn()) return null;
  return immunityFor(readImmunity(html), degree);
}

/** Put the immunity effect on. Answers a card row: { state: "immunity", effect, ... } or a GM row. */
export async function putImmunity(actor, item, imm, { name, hidden, card = null }) {
  if (!imm) return null;
  if (imm.gm) return { state: "gm", name, text: imm.words, hidden: true };
  const by = item?.actor ?? null,
    byToken = by ? tokenOf(by) : null;
  const byName = by && !(byToken && (byToken.hidden || nameHidden(byToken))) ? (byToken?.name ?? by.name) : null;
  const data = {
    type: "effect",
    name: immunityName(item.name, imm.all ? null : byName),
    img: item.img ?? "icons/svg/aura.svg",
    system: {
      duration: { value: imm.duration.value, unit: imm.duration.unit, expiry: "turn-start", sustained: false },
      tokenIcon: { show: true },
      unidentified: false,
      rules: [],
      description: { value: `<p>${escHTML(imm.words)}</p>` },
    },
    flags: { [ID]: { tempImmune: { ...sourceKey(item), all: !!imm.all, card, at: Date.now() } } },
  };
  /* review F6: an effect that can't be made is the GM's line, not only a console error */
  const [eff] = await actor.createEmbeddedDocuments("Item", [data]).catch(e => {
    console.error(`${ID} | temporary immunity`, e);
    return [];
  });
  if (!eff) return { state: "gm", name, text: imm.words, hidden: true };
  return {
    state: "immunity",
    name,
    actor: actor.uuid,
    effect: eff.id,
    source: imm.all ? item.name : `${item.name}${byName ? ` (${byName})` : ""}`,
    duration: { ...imm.duration },
    hidden,
  };
}
