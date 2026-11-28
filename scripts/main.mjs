/* Conditions Manager: settings, hooks and the API. All automatic work runs on the active GM's page only. */
import { ID, applyEffect, effectsFrom } from "./effect.mjs";
import { isCastCard, stampTargets, handleCast, undo, renderLine, ownedElsewhere } from "./buffs.mjs";
import { flatCardKind, handleFlat, voidFlat, renderFlat, flatToTarget, useQueue } from "./flat.mjs";
import { afterCardKind, wantsTargets, handleAfter, undoAfter, renderAfter } from "./after.mjs";

const isActiveGM = () => !!game.user?.isGM && game.users?.activeGM?.id === game.user.id;

/* one cast at a time, in the order the cards arrive */
let queue = Promise.resolve();
const later = job => { queue = queue.then(job).catch(e => console.error(`${ID} |`, e)); return queue; };
useQueue(later);

Hooks.once("init", () => {
  game.settings.register(ID, "flatChecks", { name: "Roll flat checks by themselves", hint: "For the party's and the GM's own actions: targeting a concealed, hidden or undetected creature, attacking while blinded or dazzled, casting while stupefied, a manipulate action while grabbed, an auditory action while deafened, and confused's recovery check on taking damage from an attack or spell. The check goes on its own card, with a Void for the GM.", scope: "world", config: true, type: Boolean, default: true });
  game.settings.register(ID, "afterEffects", { name: "Put after-effects on by themselves", hint: "What an action leaves behind: Treat Wounds and Battle Medicine immunity on the patient (PF2e's own action or PF2e Workbench's macro), Shield Immunity after a Shield Block with the Shield spell (the spell ends), Guidance's hour of immunity, Demoralize's frightened and its 10 minutes of immunity, and Treat Poison's and Treat Disease's bonus to the next save. The card says what went on, with an Undo for the GM.", scope: "world", config: true, type: Boolean, default: true });
  game.settings.register(ID, "buffs", { name: "Put buff spell effects on by themselves", hint: "When a player or the GM casts a spell with no damage, save or attack whose text links one spell effect (Shield, Heroism, Haste, Bless, Courageous Anthem...), put it on its target, the caster, or the allies its emanation catches. The cast card says who got it and has an Undo for the GM.", scope: "world", config: true, type: Boolean, default: true });
});

Hooks.on("preCreateChatMessage", (message, data, options, userId) => {
  stampTargets(message, data, userId);
  /* a Treat Wounds, Treat Poison or Treat Disease check names no patient: keep the roller's targets (0.3.0) */
  if (userId === game.user.id && wantsTargets(data)) message.updateSource({ [`flags.${ID}.targets`]: [...(game.user.targets ?? [])].map(t => t.document?.uuid).filter(Boolean) });
});
Hooks.on("createChatMessage", (message) => {
  if (!isActiveGM()) return;
  const flats = game.settings.get(ID, "flatChecks") ? flatCardKind(message) : null, buffs = game.settings.get(ID, "buffs") && isCastCard(message);
  const after = game.settings.get(ID, "afterEffects") ? afterCardKind(message) : null;
  if (!flats && !buffs && !after) return;
  /* the flat checks first: a lost spell or action, or a target whose check failed, gets no buff and leaves nothing behind */
  later(async () => {
    let f = null;
    if (flats) try { f = await handleFlat(message, flats); } catch (e) { console.error(`${ID} | flat checks`, e); }   /* review 4: the buff still goes on */
    if (buffs) await handleCast(message, { blocked: f?.blocked ?? [], secret: f?.secret ?? [], lost: !!f?.lost });
    if (after) await handleAfter(message, after, { lost: !!f?.lost });
  });
});
Hooks.on("renderChatMessageHTML", (message, html) => { renderLine(message, html); renderFlat(message, html); renderAfter(message, html); });

Hooks.once("ready", () => {
  game.modules.get(ID).api = {
    /** The flag another module puts on its cards so this one leaves them alone: message.updateSource({ [api.HANDLED]: true }). */
    HANDLED: `flags.${ID}.handled`,
    applyEffect, effectsFrom, ownedElsewhere,
    /** Act on a cast card again by id (for tests): only on the active GM's page. */
    handleCast: async id => { const m = game.messages.get(id); if (!m || !isActiveGM()) return null; return later(() => handleCast(m)).then(() => m.flags?.[ID]?.buff ?? null); },
    undo: async id => undo(game.messages.get(id)),
    /** The flat check one creature's token needs to target another's (0.2.0): { dc, why, by }. */
    flatCheck: (attackerToken, targetToken) => flatToTarget(attackerToken?.actor, attackerToken, targetToken),
    /** The GM's Void on a flat card's check, by the card's id and the check's index. */
    voidFlat: async (id, i = 0) => voidFlat(game.messages.get(id), i),
    /** Act on a card's after-effects again by id (for tests), and the GM's Undo of them (0.3.0). */
    handleAfter: async id => { const m = game.messages.get(id); if (!m || !isActiveGM()) return null; return later(() => handleAfter(m)).then(() => m.flags?.[ID]?.after ?? null); },
    undoAfter: async id => undoAfter(game.messages.get(id)),
  };
});
