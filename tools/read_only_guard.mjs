// Wraps test fixtures so the code under test cannot change them, whatever the code's strictness
// (sloppy-mode code would silently drop writes to frozen objects).
//
// Covered, at any depth: property sets, deletes and defines (including non-enumerable and symbol
// keys), prototype changes, preventExtensions, values read through property descriptors,
// properties of functions, and the mutating methods of Map, Set, WeakMap, WeakSet and Date
// (set/add/delete/clear, set*). Other read-only methods of built-ins work as usual.
// Frozen inputs are fine: each proxy sits on a blank stand-in target, so proxy invariants are
// checked against the stand-in, never against the frozen original.
//
// Not covered: values returned by calling a fixture function (they are the function's own
// results), and objects the caller reaches by other routes than through the guard.
// Error messages name the first path an object was reached by.
const MUTATING_METHODS = new Map([
  [Map, new Set(["set", "delete", "clear"])],
  [WeakMap, new Set(["set", "delete"])],
  [Set, new Set(["add", "delete", "clear"])],
  [WeakSet, new Set(["add", "delete"])],
]);

function blockedMethod(real, key) {
  if (typeof key !== "string") return false;
  if (real instanceof Date) return key.startsWith("set");
  for (const [type, names] of MUTATING_METHODS) {
    if (real instanceof type) return names.has(key);
  }
  return false;
}

// Objects with internal slots (Map, Set, Date, iterators, class instances) need their methods
// called on the real object, not the proxy.
function needsBinding(real) {
  if (typeof real === "function" || Array.isArray(real)) return false;
  const proto = Object.getPrototypeOf(real);
  return proto !== Object.prototype && proto !== null;
}

export function readOnlyGuard(target, label = "fixture") {
  const proxies = new WeakMap();
  const wrap = (real, where) => {
    if (!real || (typeof real !== "object" && typeof real !== "function")) return real;
    if (proxies.has(real)) return proxies.get(real);
    const fail = (action, key) => {
      throw new TypeError(`${label}: code under test tried to ${action} ${where}${key === undefined ? "" : `.${String(key)}`}`);
    };
    const standIn = typeof real === "function" ? function standIn() {} : Array.isArray(real) ? [] : {};
    const bind = needsBinding(real);
    const proxy = new Proxy(standIn, {
      get(_, key) {
        const value = Reflect.get(real, key, real);
        if (typeof value === "function" && bind) {
          if (blockedMethod(real, key)) return () => fail("call", key);
          return (...args) => wrap(value.apply(real, args), `${where}.${String(key)}()`);
        }
        return wrap(value, `${where}.${String(key)}`);
      },
      has: (_, key) => Reflect.has(real, key),
      ownKeys: () => Reflect.ownKeys(real),
      getOwnPropertyDescriptor(_, key) {
        const descriptor = Reflect.getOwnPropertyDescriptor(real, key);
        if (!descriptor) return undefined;
        // Proxy invariants are checked against the stand-in: a property it lacks must be reported
        // configurable; one it owns non-configurably (array length, function prototype) must not be.
        const own = Reflect.getOwnPropertyDescriptor(standIn, key);
        const reported = own && !own.configurable
          ? { ...descriptor, configurable: false, ...("value" in descriptor ? { writable: own.writable } : {}) }
          : { ...descriptor, configurable: true };
        if ("value" in descriptor) reported.value = wrap(descriptor.value, `${where}.${String(key)}`);
        return reported;
      },
      getPrototypeOf: () => Reflect.getPrototypeOf(real),
      isExtensible: () => true,
      apply: (_, thisArg, args) => Reflect.apply(real, thisArg, args),
      construct: (_, args) => Reflect.construct(real, args),
      set: (_, key) => fail("set", key),
      deleteProperty: (_, key) => fail("delete", key),
      defineProperty: (_, key) => fail("define", key),
      setPrototypeOf: () => fail("change the prototype of"),
      preventExtensions: () => fail("prevent extensions on"),
    });
    proxies.set(real, proxy);
    return proxy;
  };
  return wrap(target, label);
}
