/* Conditions Manager: settings, hooks and the API. All automatic work runs on the active GM's page only. */
import { ID, applyEffect, effectsFrom } from "./effect.mjs";
import { isCastCard, stampTargets, handleCast, undo, renderLine, ownedElsewhere } from "./buffs.mjs";

const isActiveGM = () => !!game.user?.isGM && game.users?.activeGM?.id === game.user.id;

/* one cast at a time, in the order the cards arrive */
let queue = Promise.resolve();
const later = job => { queue = queue.then(job).catch(e => console.error(`${ID} |`, e)); return queue; };

Hooks.once("init", () => {
  game.settings.register(ID, "buffs", { name: "Put buff spell effects on by themselves", hint: "When a player or the GM casts a spell with no damage, save or attack whose text links one spell effect (Shield, Heroism, Haste, Bless, Courageous Anthem...), put it on its target, the caster, or the allies its emanation catches. The cast card says who got it and has an Undo for the GM.", scope: "world", config: true, type: Boolean, default: true });
});

Hooks.on("preCreateChatMessage", (message, data, options, userId) => { stampTargets(message, data, userId); });
Hooks.on("createChatMessage", (message) => {
  if (!isActiveGM() || !game.settings.get(ID, "buffs") || !isCastCard(message)) return;
  later(() => handleCast(message));
});
Hooks.on("renderChatMessageHTML", (message, html) => { renderLine(message, html); });

Hooks.once("ready", () => {
  game.modules.get(ID).api = {
    /** The flag another module puts on its cards so this one leaves them alone: message.updateSource({ [api.HANDLED]: true }). */
    HANDLED: `flags.${ID}.handled`,
    applyEffect, effectsFrom, ownedElsewhere,
    /** Act on a cast card again by id (for tests): only on the active GM's page. */
    handleCast: async id => { const m = game.messages.get(id); if (!m || !isActiveGM()) return null; return later(() => handleCast(m)).then(() => m.flags?.[ID]?.buff ?? null); },
    undo: async id => undo(game.messages.get(id)),
  };
});
