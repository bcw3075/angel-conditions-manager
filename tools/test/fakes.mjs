/* Code review CM-16 (0.13.6): a thin fake of the few Foundry calls the one Undo (shared.mjs undoOnce) and the clock (clock.mjs) use,
   so their order can be tested in plain Node: mark "undoing", restore, mark "undone"; a second click while one runs; a failed
   restore; a stale mark; a card the guard doesn't trust. Answers the number of groups run. */
import assert from "node:assert/strict";

const ID = "angel-conditions-manager";
const getProperty = (o, p) => p.split(".").reduce((a, k) => a?.[k], o);
const setProperty = (o, p, v) => { const ks = p.split("."), last = ks.pop(); let a = o; for (const k of ks) a = a[k] ??= {}; a[last] = v; };
globalThis.foundry = { utils: { getProperty, setProperty } };
globalThis.game = { user: { isGM: true, id: "gm" }, users: { activeGM: { id: "gm" } } };
globalThis.Hooks = { on() {}, once() {} };

/** A chat card whose update writes flat keys into its data, after a turn of the event loop (as a server round trip does). */
const card = rec => {
  const m = { id: "c1", flags: { [ID]: { buff: rec } }, writes: [] };
  m.update = async changes => { await null; m.writes.push(changes); for (const [k, v] of Object.entries(changes)) setProperty(m, k, v); return m; };
  return m;
};

export async function fakeTests() {
  const { undoOnce, useTrust } = await import("../../scripts/shared.mjs");
  const { noteMade, serverNow, ageOf, madeAt } = await import("../../scripts/clock.mjs");
  let n = 0;

  /* the order: undoing first, then the restore, then undone with undoing cleared */
  { const m = card({ made: ["e1"] }), seen = [];
    const ok = await undoOnce(m, "buff", async rec => { seen.push(["restore", m.flags[ID].buff.undoing > 0, rec.made[0]]); return { [`flags.${ID}.buff.note`]: "x" }; });
    assert.equal(ok, true); assert.deepEqual(seen, [["restore", true, "e1"]]);
    assert.equal(m.flags[ID].buff.undone, true); assert.equal(m.flags[ID].buff.undoing, null); assert.equal(m.flags[ID].buff.note, "x");
    assert.equal(m.writes.length, 2); n++; }

  /* two clicks: the second finds it under way and does nothing; a third after it is done does nothing */
  { const m = card({ made: ["e1"] }); let runs = 0;
    const slow = async () => { runs++; await new Promise(r => setTimeout(r, 20)); };
    const [a, b] = await Promise.all([undoOnce(m, "buff", slow), (async () => { await new Promise(r => setTimeout(r, 5)); return undoOnce(m, "buff", slow); })()]);
    assert.deepEqual([a, b, runs], [true, false, 1]);
    assert.equal(await undoOnce(m, "buff", slow), false); assert.equal(runs, 1); n++; }

  /* a restore that throws clears "undoing" and passes the error on; the Undo can be tried again */
  { const m = card({ made: ["e1"] });
    await assert.rejects(undoOnce(m, "buff", async () => { throw new Error("boom"); }), /boom/);
    assert.equal(m.flags[ID].buff.undoing, null); assert.notEqual(m.flags[ID].buff.undone, true);
    assert.equal(await undoOnce(m, "buff", async () => undefined), true); n++; }

  /* a restore that put nothing back marks nothing */
  { const m = card({ made: [] });
    assert.equal(await undoOnce(m, "buff", async () => false), false);
    assert.equal(m.flags[ID].buff.undone, undefined); assert.equal(m.flags[ID].buff.undoing, null); n++; }

  /* a stale "undoing" (a page that went away mid-Undo, over a minute ago) lets it be tried again; a fresh one doesn't */
  { const m = card({ made: ["e1"], undoing: Date.now() - 61000 });
    assert.equal(await undoOnce(m, "buff", async () => undefined), true);
    const f = card({ made: ["e1"], undoing: Date.now() - 1000 });
    assert.equal(await undoOnce(f, "buff", async () => undefined), false); n++; }

  /* a player, or a card the guard doesn't trust: nothing runs */
  { const m = card({ made: ["e1"] }); let runs = 0;
    game.user.isGM = false; assert.equal(await undoOnce(m, "buff", async () => { runs++; }), false); game.user.isGM = true;
    useTrust(() => false); const w = console.warn; console.warn = () => {};
    assert.equal(await undoOnce(m, "buff", async () => { runs++; }), false);
    console.warn = w; useTrust(() => true); assert.equal(runs, 0); n++; }

  /* the clock: the server's time learned from documents this page made, the middle of the newest seven */
  { assert.equal(ageOf({}), Infinity); assert.equal(madeAt({ timestamp: 5 }), 5); assert.equal(madeAt({ _stats: { createdTime: 7 }, timestamp: 5 }), 7);
    for (const off of [60000, 60010, 59990, 900000]) noteMade({ _stats: { createdTime: Date.now() + off } });   /* one wild sample is outvoted */
    assert.ok(Math.abs(serverNow() - Date.now() - 60000) < 1000);
    assert.ok(Math.abs(ageOf({ _stats: { createdTime: Date.now() + 60000 - 10000 } }) - 10000) < 1000); n++; }
  return n;
}
