/* House rules a table may switch on (0.14.22): feeling for a hidden ally, and Investigate's free Recall Knowledge when a fight starts.
   Off unless the GM switches them on. All of it runs on the active GM's page. */
import { ID, expired } from "./effect.mjs";
import { esc, isActiveGM, later } from "./shared.mjs";
import { feetBetween, spaceOf } from "./logic.mjs";
import { CARD_LINE } from "./ui.mjs";
import { FIND_ALLY, findAnswer, fightStarts, isInvestigating, findWords } from "./houseruleslogic.mjs";

export const houseRulesOn = () => {
  try {
    return game.settings.get(ID, "houseRules") === true;
  } catch {
    return false;
  }
};
const noted = (actor, kind) => [...(actor?.itemTypes?.effect ?? [])].filter(e => e.flags?.[ID]?.houseRule?.kind === kind);

/** Has this creature felt for that ally this turn? Then nothing keeps it from affecting them, and no targeting check is rolled. */
export const foundAlly = (actor, token) =>
  houseRulesOn() && !!token?.uuid && noted(actor, "found").some(e => e.flags[ID].houseRule.token === token.uuid && !expired(e));

const effect = (name, img, words, duration, houseRule) => ({
  type: "effect",
  name,
  img,
  system: { description: { value: `<p>${words}</p>` }, duration, tokenIcon: { show: true }, rules: [] },
  flags: { [ID]: { houseRule } },
});

/* From the documents, so it holds on a GM page that shows another scene. Different scenes: out of reach. No token: not known. */
function feetTo(me, t) {
  if (!me?.parent || !t.parent) return null;
  if (me.parent !== t.parent) return Infinity;
  const size = me.parent.grid?.size ?? 100;
  return feetBetween(spaceOf(me, size), spaceOf(t, size), me.parent.grid?.distance ?? 5);
}

/** Is this the card of the "Find an Ally" action, used by a creature? */
export const findCard = message => houseRulesOn() && !message.flags?.[ID]?.handled && message.actor && message.item?.type === "action" && message.item.slug === FIND_ALLY;

/** The Find an Ally card: the one targeted ally within reach needs no targeting check from this creature until its turn ends. */
export async function handleFind(message) {
  const actor = message.actor,
    me = message.token ?? actor.getActiveTokens?.(false, true)?.[0] ?? null;
  const uuids = message.flags?.[ID]?.targets ?? [];
  const targets = (await Promise.all(uuids.map(u => fromUuid(u).catch(() => null)))).filter(t => t?.actor);
  const t = targets.length === 1 ? targets[0] : null,
    d = t ? feetTo(me, t) : null;
  const answer = findAnswer({
    targets: targets.length,
    self: !!t && t.actor === actor,
    ally: !!t && !!actor.isAllyOf?.(t.actor),
    distance: d,
    reach: actor.getReach?.({ action: "interact" }) ?? 5,
  });
  if (answer === "found") {
    const old = noted(actor, "found").filter(e => e.flags[ID].houseRule.token === t.uuid).map(e => e.id);
    await actor.createEmbeddedDocuments("Item", [
      effect(`Found: ${t.name}`, "icons/svg/eye.svg", `No flat check is needed to affect ${esc(t.name)} until the end of this turn.`, { value: 1, unit: "rounds", expiry: "turn-end", sustained: false }, { kind: "found", token: t.uuid }),
    ]);
    if (old.length) await actor.deleteEmbeddedDocuments("Item", old);
  }
  await message.update({ [`flags.${ID}.houseLine`]: findWords(answer, t?.name) });
  return answer;
}

/** A fight starts: each hero who was Investigating has a free Recall Knowledge on their first turn, said in chat and on the token. */
export async function investigators(combat) {
  const heroes = [...(combat?.combatants ?? [])].map(c => c.actor).filter((a, i, all) => a?.type === "character" && all.indexOf(a) === i && isInvestigating(a));
  for (const a of heroes) {
    await clear(a, ["investigate"]); /* left over from a fight they were taken out of */
    await a.createEmbeddedDocuments("Item", [
      effect("Investigating: free Recall Knowledge", "icons/svg/book.svg", "One Recall Knowledge on the first turn of this fight costs no action.", { value: -1, unit: "unlimited", expiry: null, sustained: false }, { kind: "investigate" }),
    ]);
  }
  const told = heroes.filter(a => !combat.combatants.some(c => c.actor === a && c.hidden));
  if (told.length)
    await ChatMessage.implementation.create({
      content: `<p>${told.map(a => esc(a.name)).join(" and ")} ${told.length > 1 ? "were" : "was"} Investigating: one free Recall Knowledge ${told.length > 1 ? "each " : ""}on ${told.length > 1 ? "their first turns" : "the first turn"}.</p>`,
      flags: { [ID]: { handled: true } },
    });
  return heroes;
}

const clear = async (actor, kinds) => {
  const ids = kinds.flatMap(k => noted(actor, k)).map(e => e.id);
  if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
};

export function houseRuleHooks() {
  Hooks.on("createChatMessage", message => {
    if (isActiveGM() && findCard(message)) later(() => handleFind(message), "find an ally");
  });
  Hooks.on("updateCombat", (combat, changes) => {
    if (isActiveGM() && houseRulesOn() && fightStarts(changes, combat.previous)) later(() => investigators(combat), "investigators");
  });
  /* taken off even when the setting went off meanwhile */
  Hooks.on("pf2e.endTurn", combatant => {
    if (isActiveGM() && combatant?.actor) later(() => clear(combatant.actor, ["found", "investigate"]), "house rules turn end");
  });
  Hooks.on("deleteCombatant", combatant => {
    if (isActiveGM() && combatant.actor) later(() => clear(combatant.actor, ["found", "investigate"]), "house rules left the fight");
  });
  Hooks.on("deleteCombat", combat => {
    if (isActiveGM()) for (const c of combat.combatants ?? []) if (c.actor) later(() => clear(c.actor, ["found", "investigate"]), "house rules fight end");
  });
}

export function renderHouseLine(message, html) {
  const line = message?.flags?.[ID]?.houseLine;
  if (!line || !html?.querySelector) return;
  html.querySelector(".acm-houseline")?.remove();
  const p = document.createElement("p");
  p.className = "acm-houseline";
  p.style.cssText = `${CARD_LINE}margin-bottom:0;`;
  p.textContent = line;
  const content = html.querySelector(".message-content");
  if (content) content.after(p);
  else html.append(p);
}
