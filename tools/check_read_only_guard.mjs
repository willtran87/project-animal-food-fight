// Self-test for tools/read_only_guard.mjs, which the copy and ledger checks rely on to catch
// writes to their fixtures. If the guard silently lets a write through, those checks go blind.
import assert from "node:assert/strict";
import vm from "node:vm";
import { readOnlyGuard } from "./read_only_guard.mjs";

const deepFreeze = (value) => {
  if (value && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};
const blocked = (fn, message) => assert.throws(fn, TypeError, message);
const sloppyWrite = vm.runInNewContext("(target) => { target.x = 2; }");

const raw = {
  nested: { x: 1 },
  list: [1, { y: 2 }],
  fn: Object.assign(function add(a) { return a + 1; }, { cache: {} }),
  map: new Map([[1, { z: 3 }]]),
  set: new Set([1]),
  date: new Date(0),
};
const before = JSON.stringify(raw);
const g = readOnlyGuard(raw, "g");

// Writes are refused at any depth, from strict and sloppy code, and through every route.
blocked(() => { g.nested.x = 2; }, "strict nested set");
blocked(() => sloppyWrite(g.nested), "sloppy-mode set from another realm");
blocked(() => { Object.getOwnPropertyDescriptor(g, "nested").value.x = 2; }, "write through a property descriptor");
blocked(() => { g.fn.cache.k = 1; }, "write to a function's properties");
blocked(() => g.list.push(3), "array mutator");
blocked(() => Object.defineProperty(g, "hidden", { value: 1, enumerable: false }), "non-enumerable define");
blocked(() => { g[Symbol("s")] = 1; }, "symbol key");
blocked(() => { delete g.nested; }, "delete");
blocked(() => Object.setPrototypeOf(g.nested, null), "prototype change");
blocked(() => Object.preventExtensions(g.nested), "preventExtensions");
blocked(() => g.map.set(2, 2), "Map.set");
blocked(() => g.map.clear(), "Map.clear");
blocked(() => { g.map.get(1).z = 9; }, "write to a Map value");
blocked(() => g.set.add(2), "Set.add");
blocked(() => g.date.setTime(5), "Date setter");
assert.equal(JSON.stringify(raw), before, "No refused write reached the fixture");

// Reads behave like the original.
assert.equal(g.fn(1), 2);
assert.equal(g.map.size, 1);
assert.deepEqual([...g.map.keys()], [1]);
assert.equal(g.map.get(1).z, 3);
assert.equal(g.set.has(1), true);
assert.equal(g.date.getTime(), 0);
assert.equal(Array.isArray(g.list), true);
assert.equal(g.list.length, 2);
assert.deepEqual(g.list.map((value) => typeof value), ["number", "object"]);
assert.deepEqual({ ...g.nested }, { x: 1 });
assert.equal(JSON.stringify(g), before);
assert.equal(g.nested, g.nested, "Wrappers are stable, so identity comparisons are meaningful");
assert.equal(typeof readOnlyGuard(function f() {}), "function");

// Frozen inputs (the data modules freeze their exports) can be read without proxy errors.
const frozen = readOnlyGuard(deepFreeze({ CATALOG: [{ id: "a", forms: [{ name: "A" }] }] }), "frozen");
assert.equal(frozen.CATALOG[0].forms[0].name, "A");
assert.equal(Object.getOwnPropertyDescriptor(frozen.CATALOG, "length").value, 1);
assert.equal(Object.getOwnPropertyDescriptor(frozen, "CATALOG").writable, false);
blocked(() => sloppyWrite(frozen.CATALOG[0]), "frozen data still reports writes");

console.log("Read-only guard passed: strict, sloppy, descriptor, function, collection and frozen-data cases.");
