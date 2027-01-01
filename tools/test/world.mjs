/* A small stand-in for Foundry and PF2e (0.14.3), enough to run whole features in plain Node: creatures with items, conditions held by
   the effect that gives them (PF2e's "restrict": the condition can't be deleted while its effect is there), chat cards, the world clock, a
   fight, hooks. It proves this module's own steps, not PF2e's: what needs the real thing stays a live check. */
const ID = "angel-conditions-manager";
const clone = o => (o === undefined ? undefined : structuredClone(o));
const plain = o => o && typeof o === "object" && !Array.isArray(o) && Object.getPrototypeOf(o) === Object.prototype;
const getProperty = (o, p) => p.split(".").reduce((a, k) => a?.[k], o);
class Forced {
  constructor(v) {
    this.v = v;
  }
}
function merge(into, from) {
  for (const [key, v] of Object.entries(from ?? {})) {
    const ks = key.split("."),
      last = ks.pop();
    let a = into;
    for (const k of ks) a = a[k] ??= {};
    if (v instanceof Forced) a[last] = clone(v.v);
    else if (plain(v) && plain(a[last])) merge(a[last], v);
    else if (plain(v)) a[last] = merge({}, v);
    else a[last] = clone(v);
  }
  return into;
}
let ids = 0;
const newId = () => `id${String(++ids).padStart(14, "0")}`;
class Coll extends Map {
  get contents() {
    return [...this.values()];
  }
  filter(f) {
    return this.contents.filter(f);
  }
  find(f) {
    return this.contents.find(f);
  }
  some(f) {
    return this.contents.some(f);
  }
  map(f) {
    return this.contents.map(f);
  }
  [Symbol.iterator]() {
    return this.values();
  }
}

const VALUED = new Set(["frightened", "sickened", "stunned", "clumsy", "enfeebled", "drained", "stupefied", "slowed", "dying", "wounded", "doomed"]);
const NAMES = [
  ...VALUED,
  ...["unconscious", "prone", "off-guard", "paralyzed", "confused", "blinded", "fleeing", "persistent-damage", "immobilized", "restrained"],
  ...["fatigued", "dazzled", "deafened", "grabbed", "petrified", "fascinated", "quickened", "controlled", "concealed", "invisible"],
];
const conditionSource = slug => ({
  type: "condition",
  name: slug[0].toUpperCase() + slug.slice(1),
  img: "",
  flags: {},
  system: { slug, value: { isValued: VALUED.has(slug), value: VALUED.has(slug) ? 1 : null }, description: { value: "" } },
});

export function world({ time = 1000 } = {}) {
  const hooks = new Map(),
    settings = new Map(),
    actors = new Map(),
    errors = [];
  /** Run a hook; false when a handler refused (preCreateItem). */
  const call = (name, ...a) => {
    let ok = true;
    for (const f of hooks.get(name) ?? []) if (f(...a) === false) ok = false;
    return ok;
  };
  const gm = { id: "gm", name: "GM", isGM: true, active: true };
  const users = [gm, { id: "pl", name: "Player", isGM: false, active: true }];
  users.activeGM = gm;
  users.get = i => users.find(u => u.id === i);
  users.getName = n => users.find(u => u.name === n);

  class Item {
    constructor(data, actor) {
      Object.assign(this, clone(data));
      this._id ??= newId();
      this.flags ??= {};
      this.system ??= {};
      Object.defineProperty(this, "actor", { value: actor });
      Object.defineProperty(this, "parent", { value: actor });
    }
    get id() {
      return this._id;
    }
    get uuid() {
      return `${this.actor.uuid}.Item.${this._id}`;
    }
    get slug() {
      return this.system.slug ?? null;
    }
    get value() {
      return this.system.value?.value ?? null;
    }
    get isLocked() {
      const g = this.actor.items.get(this.flags.pf2e?.grantedBy?.id);
      return !!g && (g.system.rules ?? []).some(r => r.key === "GrantItem" && r.onDeleteActions?.grantee === "restrict");
    }
    get origin() {
      /* as PF2e 8.7.2: an item that names no origin, or its own bearer, comes from its bearer */
      const from = this.system.context?.origin?.actor;
      return !from || from === this.actor?.uuid ? this.actor : (actors.get(from) ?? null);
    }
    /** PF2e 8.7.2's calculateRemainingDuration (item/abstract-effect/helpers.ts), copied. */
    get remainingDuration() {
      const { duration: d = {}, start } = this.system;
      if (!start || ["unlimited", "encounter", undefined].includes(d.unit)) return { expired: false, remaining: Infinity };
      const combatant = game.combat?.combatant,
        length = d.value * { rounds: 6, minutes: 60, hours: 3600, days: 86400 }[d.unit],
        addend = !combatant && length === 0 && d.unit === "rounds" && ["turn-end", "round-end"].includes(d.expiry ?? "") ? 1 : 0,
        remaining = start.value + length + addend - game.time.worldTime,
        out = { remaining, expired: remaining <= 0 };
      if (remaining === 0 && combatant?.actor) {
        const from = start.initiative ?? 0,
          now = combatant.initiative ?? 0;
        out.expired =
          d.expiry === "turn-start"
            ? from === now && combatant.actor === (this.origin ?? this.actor)
            : d.expiry === "turn-end"
              ? now < from
              : d.expiry === "round-end"
                ? remaining <= 0 && game.time.worldTime > start.value
                : false;
      }
      return out;
    }
    get isExpired() {
      return this.remainingDuration.expired;
    }
    toObject() {
      return clone({ ...this });
    }
    updateSource(ch) {
      return merge(this, ch);
    }
    async update(ch, options = {}) {
      const changes = merge({}, Object.fromEntries(Object.entries(ch).filter(([, v]) => !(v instanceof Forced)))),
        forced = Object.fromEntries(Object.entries(ch).filter(([, v]) => v instanceof Forced));
      call("preUpdateItem", this, changes, options, "gm");
      await null;
      if (!this.actor.items.has(this._id)) throw new Error(`update of a deleted item ${this.name}`);
      merge(merge(this, changes), forced);
      call("updateItem", this, changes, options, "gm");
      return this;
    }
    async delete() {
      return this.actor.deleteEmbeddedDocuments("Item", [this._id]);
    }
  }

  class Actor {
    constructor({ name = "Test Hero", type = "character", hp = 20, max = 20, temp = 0, feats = [], saves = [], player = type === "character", traits = [] } = {}) {
      this.id = newId();
      this.uuid = `Actor.${this.id}`;
      Object.assign(this, { name, type, flags: {}, hasPlayerOwner: player, isOwner: true, level: 5, traits: new Set(traits), inventory: [] });
      this.system = { attributes: { hp: { value: hp, max, temp }, dying: { recoveryDC: 10 } } };
      this.items = new Coll();
      this.saveQueue = saves; /* degrees to roll, in order */
      this.dead = false;
      for (const f of feats) this.items.set(f, new Item({ _id: f, type: "feat", name: f, system: { slug: f } }, this));
      this.token = { id: `t${this.id}`, uuid: `Token.${this.id}`, name, actor: this, hidden: false };
      Object.defineProperty(this.system.attributes.dying, "max", { get: () => Math.max(0, 4 - (this.getCondition("doomed")?.value ?? 0)) });
      actors.set(this.uuid, this);
      actors.set(this.token.uuid, this.token);
      this.modeOfBeing = "living";
      this.attributes = { hp: { negativeHealing: false }, immunities: [] };
      const w = this;
      this.saves = Object.fromEntries(["fortitude", "reflex", "will"].map(stat => [stat, { roll: opts => w.rollSave(stat, opts) }]));
      this.rolled = [];
    }
    async rollSave(stat, opts) {
      const degree = this.saveQueue.length ? this.saveQueue.shift() : 1;
      if (degree === "fail") throw new Error("the roll failed");
      this.rolled.push({ stat, degree, opts });
      return { degree };
    }
    isOfType(...t) {
      return t.some(x => x === this.type || (x === "creature" && ["character", "npc", "familiar"].includes(this.type)));
    }
    get itemTypes() {
      const by = t => this.items.filter(i => i.type === t);
      return { condition: by("condition"), effect: by("effect"), feat: by("feat"), action: by("action"), spell: by("spell"), spellcastingEntry: by("spellcastingEntry") };
    }
    get statuses() {
      return new Set([...(this.dead ? ["dead"] : []), ...this.itemTypes.condition.map(c => c.slug)]);
    }
    get isDead() {
      return this.dead || (this.system.attributes.hp.value <= 0 && !this.hasCondition("dying", "unconscious"));
    }
    get combatant() {
      return game.combat?.combatants.find(c => c.actor === this) ?? null;
    }
    getSelfRollOptions() {
      return [];
    }
    getActiveTokens() {
      return [this.token];
    }
    testUserPermission(u) {
      return u.isGM || this.hasPlayerOwner;
    }
    getCondition(slug) {
      return this.itemTypes.condition.filter(c => c.slug === slug).sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0] ?? null;
    }
    hasCondition(...s) {
      return s.some(x => !!this.getCondition(x));
    }
    getFlag(scope, k) {
      return getProperty(this.flags[scope] ?? {}, k);
    }
    async setFlag(scope, k, v) {
      return this.update({ [`flags.${scope}.${k}`]: v });
    }
    async unsetFlag(scope, k) {
      delete this.flags[scope]?.[k];
    }
    async update(ch, options = {}) {
      const o = { ...options };
      call("preUpdateActor", this, expand(ch), o, "gm");
      await null;
      merge(this, ch);
      call("updateActor", this, expand(ch), o, "gm");
      return this;
    }
    async createEmbeddedDocuments(_t, list, options = {}) {
      await null;
      const made = [];
      for (const d of list) {
        const it = new Item(options.keepId ? d : { ...clone(d), _id: undefined }, this);
        if (!it._id) it._id = newId();
        if (it.type === "effect")
          it.system.start = { value: game.time.worldTime, initiative: it.origin?.combatant?.initiative ?? game.combat?.combatant?.initiative ?? null };
        if (!call("preCreateItem", it, d, options, "gm")) continue;
        this.items.set(it._id, it);
        made.push(it);
        if (it.type === "effect")
          for (const r of (it.system.rules ?? []).filter(x => x.key === "GrantItem")) {
            /* 0.14.11: a grant that rests on the effect's own choice (Tangle Vine: immobilized on a critical success only) */
            const chosen = (it.system.rules ?? []).filter(x => x.key === "ChoiceSet" && x.rollOption && x.selection != null).map(x => `${x.rollOption}:${x.selection}`);
            if (Array.isArray(r.predicate) && !r.predicate.every(p => typeof p !== "string" || chosen.includes(p))) continue;
            const src = conditionSource(String(r.uuid).split(".").pop().toLowerCase()),
              v = r.alterations?.find(a => a.property === "badge-value")?.value;
            if (v) src.system.value.value = v;
            src.flags = { pf2e: { grantedBy: { id: it._id, onDelete: "cascade" } } };
            const c = new Item(src, this);
            if (!call("preCreateItem", c, src, {}, "gm")) continue;
            this.items.set(c._id, c);
            call("createItem", c, {}, "gm");
          }
        /* dying brings unconscious, as PF2e's condition does */
        if (it.slug === "dying" && !this.hasCondition("unconscious")) {
          const c = new Item({ ...conditionSource("unconscious"), flags: { pf2e: { grantedBy: { id: it._id } } } }, this);
          this.items.set(c._id, c);
        }
        call("createItem", it, options, "gm");
      }
      return made;
    }
    async updateEmbeddedDocuments(_t, list) {
      for (const { _id, ...ch } of list) await this.items.get(_id).update(ch);
    }
    async deleteEmbeddedDocuments(_t, list, options = {}) {
      await null;
      for (const id of list) {
        const it = this.items.get(id);
        if (!it) throw new Error(`Item "${id}" does not exist!`);
        if (it.isLocked && !list.includes(it.flags.pf2e.grantedBy.id)) continue; /* PF2e's restrict: a warning, nothing deleted */
        this.items.delete(id);
        for (const c of this.items.filter(x => x.flags.pf2e?.grantedBy?.id === id && !x.flags[ID]?.afflicted)) {
          this.items.delete(c._id);
          call("deleteItem", c, { ...options }, "gm");
        }
        call("deleteItem", it, { ...options }, "gm");
      }
    }
    async increaseCondition(slug, { value, max = 99 } = {}) {
      const c = this.getCondition(slug);
      if (c) return c.value == null ? c : c.update({ "system.value.value": Math.min(max, c.value + (value ?? 1)) });
      const src = conditionSource(slug);
      if (src.system.value.isValued) src.system.value.value = value ?? 1;
      return (await this.createEmbeddedDocuments("Item", [src]))[0];
    }
    async decreaseCondition(slug, { forceRemove = false } = {}) {
      const c = typeof slug === "string" ? this.getCondition(slug) : slug;
      if (!c) return;
      if (c.value > 1 && !forceRemove) await c.update({ "system.value.value": c.value - 1 });
      else await this.deleteEmbeddedDocuments("Item", [c.id]);
    }
    async toggleStatusEffect(s, { active } = {}) {
      if (s === "dead") this.dead = !!active;
    }
    /** PF2e's applyDamage: the HP, then the damage-taken card. A negative number heals. */
    async applyDamage({ damage, rollOptions = [], options = [...rollOptions], nonlethal = false, from = null } = {}) {
      const n = typeof damage === "number" ? damage : damage.total,
        hp = this.system.attributes.hp,
        fromTemp = n > 0 ? Math.min(hp.temp || 0, n) : 0,
        to = Math.max(0, Math.min(hp.max, hp.value - (n - fromTemp))),
        was = hp.value;
      const updates = [
        ...(fromTemp ? [{ path: "system.attributes.hp.temp", value: fromTemp }] : []),
        ...(to !== was ? [{ path: "system.attributes.hp.value", value: was - to }] : []),
      ];
      await this.update({ "system.attributes.hp.value": to, "system.attributes.hp.temp": (hp.temp || 0) - fromTemp }, { finePowder: true, damageTaken: n });
      return ChatMessage.implementation.create({
        content: `<p>takes ${n} damage</p>`,
        actor: this,
        flags: {
          pf2e: {
            context: { type: "damage-taken", options: [...options, ...(nonlethal ? ["item:trait:nonlethal"] : [])], domains: n < 0 ? ["healing-received"] : [] },
            origin: from ? { actor: from } : null,
            appliedDamage: { uuid: this.uuid, isHealing: n < 0, isReverted: false, updates, persistent: [], shield: null },
          },
        },
      });
    }
    async undoDamage(applied) {
      const up = {};
      for (const u of applied.updates) up[u.path] = Math.max(0, (getProperty(this, u.path) ?? 0) + u.value);
      this.update(up, { damageUndo: true }); /* PF2e doesn't wait for it */
    }
  }

  const messages = new Coll();
  let stamp = 0;
  class Message {
    constructor(d) {
      Object.assign(this, { whisper: [], rolls: [], speaker: {} }, d);
      this.author = gm;
      this.id = newId();
      this.timestamp = stamp = Math.max(Date.now(), stamp + 1);
      this.flags = clone(d.flags ?? {});
    }
    async update(ch) {
      await null;
      merge(this, ch);
      call("updateChatMessage", this, expand(ch), {}, "gm");
      return this;
    }
    async delete() {
      messages.delete(this.id);
      call("deleteChatMessage", this, {}, "gm");
    }
  }
  function expand(ch) {
    return merge({}, ch);
  }

  globalThis.foundry = {
    utils: {
      getProperty,
      setProperty: (o, p, v) => merge(o, { [p]: v }),
      hasProperty: (o, p) => getProperty(o, p) !== undefined,
      deepClone: clone,
      mergeObject: (a, b) => merge(a, b),
      flattenObject: () => ({}),
      randomID: newId,
      debounce: f => f,
      escapeHTML: s => String(s),
    },
    data: { operators: { ForcedReplacement: Forced } },
  };
  globalThis.Hooks = {
    on: (n, f) => hooks.set(n, [...(hooks.get(n) ?? []), f]),
    once: (n, f) => hooks.set(n, [...(hooks.get(n) ?? []), f]),
    call,
    callAll: call,
  };
  globalThis.ui = { notifications: { warn() {}, info() {}, error: m => errors.push(m) }, chat: null };
  globalThis.canvas = { scene: null };
  globalThis.Roll = class {
    constructor(f) {
      this.formula = f;
    }
    async evaluate() {
      this.total = Number(/\d+/.exec(this.formula)?.[0] ?? 0);
      return this;
    }
  };
  class DamageRoll extends globalThis.Roll {
    constructor(f, total = null, type = "fire") {
      super(f);
      Object.assign(this, { kinds: new Set(["damage"]), instances: [{ type }], options: {} }, total == null ? {} : { total });
    }
    alter(by, add = 0) {
      return new DamageRoll(this.formula, Math.floor(this.total * by + add));
    }
  }
  globalThis.CONFIG = { time: { roundTime: 6 }, Dice: { rolls: [DamageRoll] } };
  globalThis.ChatMessage = {
    implementation: {
      getSpeaker: ({ actor }) => ({ actor: actor?.id }),
      getWhisperRecipients: () => [gm],
      create: async d => {
        await null;
        const m = new Message(d);
        messages.set(m.id, m);
        call("createChatMessage", m, {}, "gm");
        return m;
      },
    },
  };
  globalThis.fromUuidSync = u => actors.get(u) ?? null;
  globalThis.fromUuid = async u => actors.get(u) ?? null;
  globalThis.game = {
    user: gm,
    users,
    actors: {
      [Symbol.iterator]: () => [...actors.values()].filter(a => a instanceof Actor)[Symbol.iterator](),
      get: id => actors.get(`Actor.${id}`) ?? null,
    },
    scenes: Object.assign([], { get: () => null }),
    combats: Object.assign([], { get: () => null }),
    combat: null,
    messages,
    time: { worldTime: time },
    modules: new Map(),
    system: { id: "pf2e" },
    settings: { get: (_m, k) => settings.get(k) ?? true },
    i18n: { translations: {}, localize: k => k },
    pf2e: {
      ConditionManager: {
        conditions: new Map(NAMES.map(s => [s, { ...conditionSource(s), slug: s, uuid: `Compendium.pf2e.conditionitems.Item.${s}` }])),
        getCondition: s => {
          const src = conditionSource(s);
          return { system: src.system, updateSource: ch => merge(src, ch), toObject: () => clone(src) };
        },
        updateConditionValue: async (id, actor, v) => (v > 0 ? actor.items.get(id).update({ "system.value.value": v }) : actor.items.get(id).delete()),
      },
    },
  };

  return {
    Actor,
    DamageRoll,
    /** Something else findable by uuid (a spell, an item). */
    know: doc => {
      actors.set(doc.uuid, doc);
      return doc;
    },
    /** An actor is deleted from the world. */
    forget: a => {
      actors.delete(a.uuid);
      actors.delete(a.token.uuid);
    },
    messages,
    settings,
    errors,
    /** The fight is over. */
    peace() {
      game.combat = null;
      game.combats = Object.assign([], { get: () => null });
    },
    call,
    actor: o => new Actor(o),
    /** Start a fight; its combatants' turns are played by turn(). */
    fight(...list) {
      const combat = { id: newId(), started: true, round: 1, turn: 0, turns: [], combatants: new Coll() };
      list.forEach((a, i) => {
        const c = { id: newId(), actor: a, token: a.token, tokenId: a.token.id, initiative: 20 - i, parent: combat, combat, isDefeated: false };
        c.toggleDefeated = async ({ to }) => {
          c.isDefeated = to;
          a.dead = to;
        };
        c.update = async ch => merge(c, ch);
        combat.combatants.set(c.id, c);
        combat.turns.push(c);
      });
      combat.update = async ch => merge(combat, ch);
      Object.defineProperty(combat, "combatant", { get: () => combat.turns[combat.turn] ?? null });
      /* PF2e's CombatantPF2e.onStartTurn */
      const began = () => {
        const c = combat.combatant;
        if (c) c.flags = merge(c.flags ?? {}, { pf2e: { roundOfLastTurn: combat.round } });
      };
      began();
      combat.next = () => {
        if (++combat.turn >= combat.turns.length) {
          combat.turn = 0;
          combat.round++;
          game.time.worldTime += 6;
        }
        began();
        return combat.combatant;
      };
      game.combat = combat;
      game.combats = Object.assign([combat], { get: i => (i === combat.id ? combat : null) });
      return combat;
    },
    /** This module's cards of one kind of flag, oldest first. */
    cards: key => messages.filter(m => m.flags[ID]?.[key]),
    async pass(seconds) {
      game.time.worldTime += seconds;
      call("updateWorldTime", game.time.worldTime, seconds);
    },
  };
}
