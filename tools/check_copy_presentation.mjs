import assert from "node:assert/strict";
import { loadBrowserScripts } from "./browser_script_loader.mjs";
import { repoRoot } from "./visual-check-helpers.mjs";
import { readOnlyGuard } from "./read_only_guard.mjs";

const context = loadBrowserScripts(repoRoot, [
  "src/copy-data.js",
  "src/unit-data.js",
  "src/item-data.js",
  "src/trait-arena-data.js",
  "src/copy-presentation.js",
]);
const { COPY_THEMES } = context.FoodAnimalsCopyData;
const { CATALOG } = context.FoodAnimalsUnitData;
const { ITEMS } = context.FoodAnimalsItemData;
const { ARENAS, HORROR_ARENA_COLORS } = context.FoodAnimalsTraitArenaData;
const isItem = (entry) => entry?.kind === "item";
const isDrink = (entry) => isItem(entry) && entry.type === "drink";
const isUnit = (entry) => Boolean(entry) && entry.kind !== "item";
const CATALOG_LINE_IDS = new Set(CATALOG.map((animal) => animal.id));
// Every game-data fixture handed to the module is built from guarded data (spreads copy only
// the top level, so nested arrays such as forms and traits stay guarded). Any write to game
// data, during create() or any later call, throws instead of passing silently.
const guarded = readOnlyGuard({ COPY_THEMES, CATALOG, ITEMS, ARENAS, HORROR_ARENA_COLORS }, "game data");
let horror = false;
let themeReads = 0;
const create = (themes = guarded.COPY_THEMES, isCatalogLine = (id) => CATALOG_LINE_IDS.has(id)) => context.FoodAnimalsCopyPresentation.create({
  COPY_THEMES: themes, HORROR_ARENA_COLORS: guarded.HORROR_ARENA_COLORS, isItem, isDrink, isUnit, isCatalogLine,
  realityBroken: () => { themeReads++; return horror; },
});
const api = create();
assert.equal(themeReads, 0, "Construction must not read game state before it exists");
assert.ok(Object.isFrozen(api));

// Each terminology helper, with its copy path and cozy fallback. Expected values are read
// from the data independently, so a wrong lookup key in the module falls back and fails.
const TERMS = [
  ["foodTerm", ["ui", "types", "food"], "food animal"],
  ["foodPluralTerm", ["ui", "panels", "food"], "food animals"],
  ["toppingTerm", ["ui", "types", "topping"], "Topping"],
  ["toppingPluralTerm", ["ui", "panels", "toppings"], "Toppings"],
  ["drinkTerm", ["ui", "types", "drink"], "Drink"],
  ["drinkPluralTerm", ["ui", "panels", "drinks"], "drinks"],
  ["currencyTerm", ["ui", "status", "Coins"], "coins"],
  ["rollTerm", ["ui", "actions", "Roll"], "Roll"],
  ["upgradeTerm", ["ui", "actions", "Upgrade"], "Upgrade"],
  ["arenaTerm", ["ui", "panels", "arena"], "Arena"],
];
const dataAt = (theme, path) => path.reduce((value, key) => value?.[key], theme);
for (const [name, path] of TERMS) {
  assert.equal(typeof dataAt(COPY_THEMES.horror, path), "string", `Horror copy must define ${path.join(".")} so ${name} is tested against a real override`);
}
const ROLES = [...new Set(CATALOG.flatMap((animal) => [animal.role, ...(animal.forms || []).map((form) => form.role)]).filter(Boolean))];
assert.ok(ROLES.some((role) => typeof COPY_THEMES.horror.roles?.[role] === "string"), "Horror copy must override at least one catalog role");

for (const mode of [false, true, false, true]) {
  horror = mode;
  const theme = COPY_THEMES[mode ? "horror" : "cozy"];
  assert.equal(api.currentCopyThemeId(), mode ? "horror" : "cozy");
  CATALOG.forEach((animal, animalIndex) => {
    const guardedAnimal = guarded.CATALOG[animalIndex];
    const overrides = theme?.units?.[animal.id];
    assert.equal(api.displayCatalogName(guardedAnimal), overrides?.lineName ?? animal.name ?? "");
    assert.equal(api.displayCatalogShort(guardedAnimal), overrides?.short ?? (animal.short || api.displayCatalogName(guardedAnimal)));
    // Catalog shorts are optional; the fallback is the themed line name, not the cozy name.
    const { short: _unusedShort, ...noShort } = guardedAnimal;
    assert.equal(api.displayCatalogShort(noShort), overrides?.short ?? api.displayCatalogName(noShort));
    for (let tier = 1; tier <= 4; tier++) {
      const form = guardedAnimal.forms[tier - 1] || {};
      const unit = { ...guardedAnimal, ...form, typeId: animal.id, lineName: animal.name, tier };
      const override = overrides?.forms?.[String(tier)];
      const name = override?.name || (mode ? `${overrides?.lineName ?? animal.name} Mk ${tier}` : unit.name || "");
      const short = override?.short || (mode ? (overrides?.short ? `${overrides.short} ${tier}` : name) : unit.short || name);
      assert.equal(api.displayUnitFormName(unit), name);
      assert.equal(api.displayUnitShort(unit), short);
      for (const field of ["name", "short"]) {
        const expected = override?.[field] || (mode
          ? (field === "short" ? `Mk ${tier}` : `${overrides?.lineName ?? animal.name} Mk ${tier}`)
          : form[field] || form.name || animal.name || "");
        assert.equal(api.displayCatalogForm(guardedAnimal, tier, field), expected);
      }
    }
    // A missing or zero tier is treated as tier 1.
    for (const tier of [undefined, 0]) {
      const unit = { ...guardedAnimal, ...guardedAnimal.forms[0], typeId: animal.id, lineName: animal.name, tier };
      assert.equal(api.displayUnitFormName(unit), api.displayUnitFormName({ ...unit, tier: 1 }));
      assert.equal(api.displayUnitShort(unit), api.displayUnitShort({ ...unit, tier: 1 }));
    }
  });
  // Units outside the catalog (bosses, minions; tiers up to 5) keep their authored names.
  for (const [typeId, tiers, name, short] of [
    ["cyber_brain_final_boss", [4], "Overmind Control Cortex", "Overmind"],
    ["brainstem_wire_minion", [1, 2, 3, 4, 5], "Brainstem Wire Drone", "Wire Drone"],
    ["banana_split_giraffe_boss", [4], "Banana Split Giraffe", "Split Giraffe"],
  ]) {
    assert.ok(!CATALOG_LINE_IDS.has(typeId), `${typeId} is expected to be outside the catalog`);
    for (const tier of tiers) {
      const unit = { kind: "unit", typeId, tier, lineName: "Line", name, short };
      const forms = theme?.units?.[typeId]?.forms?.[String(tier)];
      assert.equal(api.displayUnitFormName(unit), forms?.name || name, `${typeId} tier ${tier} name`);
      assert.equal(api.displayUnitShort(unit), forms?.short || short, `${typeId} tier ${tier} short`);
      assert.equal(api.displayUnitShort({ ...unit, short: undefined }), forms?.short || forms?.name || name);
    }
  }
  ITEMS.forEach((item, itemIndex) => {
    const entry = { ...guarded.ITEMS[itemIndex], kind: "item" };
    const override = theme?.items?.[item.id];
    assert.equal(api.displayItemName(entry), override?.name ?? item.name ?? "");
    assert.equal(api.displayItemShort(entry), override?.short ?? (item.short || api.displayItemName(entry)));
    assert.equal(api.displayItemShort({ ...entry, short: undefined }), override?.short ?? api.displayItemName(entry), "Items without a short use their themed name");
    const type = theme?.ui?.types?.[isDrink(entry) ? "drink" : "topping"] ?? (isDrink(entry) ? "Drink" : "Topping");
    assert.equal(api.displayEntryTypeLabel(entry), type);
    assert.equal(api.itemRailLabel(entry), type);
    assert.equal(api.itemStorageLabel(entry), `${type} storage`);
  });
  ARENAS.forEach((arena, arenaIndex) => {
    const override = theme?.arenas?.[arena.id] || {};
    const guardedArena = guarded.ARENAS[arenaIndex];
    const themed = api.themedArena(guardedArena);
    const themedKeys = ["name", "short", "mood", "backgroundSrc", "color", "effects"];
    assert.deepEqual(Object.keys(themed).sort(), [...new Set([...Object.keys(arena), ...themedKeys])].sort(), "themedArena keeps every arena field");
    for (const key of Object.keys(arena).filter((key) => !themedKeys.includes(key))) {
      assert.deepEqual(themed[key], arena[key], `themedArena keeps ${key}`);
    }
    // Identity checks compare against the guarded objects the module actually received.
    assert.notEqual(themed, guardedArena, "themedArena returns a new object");
    assert.equal(themed.name, override.name || arena.name);
    assert.equal(themed.short, override.short || arena.short);
    assert.equal(themed.mood, override.mood || arena.mood);
    assert.equal(themed.backgroundSrc, override.backgroundSrc || arena.backgroundSrc);
    assert.equal(themed.color, override.color || (mode ? HORROR_ARENA_COLORS[arena.id] || arena.color : arena.color));
    const effects = override.effects || arena.effects || [];
    const sourceEffects = guarded.COPY_THEMES[mode ? "horror" : "cozy"]?.arenas?.[arena.id]?.effects || guardedArena.effects || [];
    assert.equal(JSON.stringify(themed.effects), JSON.stringify(effects));
    assert.notEqual(themed.effects, sourceEffects, "Effects array must be a copy");
    themed.effects.forEach((effect, index) => assert.notEqual(effect, sourceEffects[index], "Effect objects must remain independent copies"));
  });
  assert.equal(api.displayEntryTypeLabel({ ...guarded.CATALOG[0], kind: "unit" }), theme?.ui?.types?.food ?? "Food animal");
  for (const [name, path, fallback] of TERMS) {
    const term = dataAt(theme, path) ?? fallback;
    assert.equal(api[name](), term, `${name} in ${mode ? "horror" : "cozy"}`);
    assert.equal(api[name]({ lower: true }), String(term).toLowerCase(), `${name} lower-case in ${mode ? "horror" : "cozy"}`);
  }
  const drinkLine = `${dataAt(theme, ["ui", "types", "drink"]) ?? "Drink"} line`;
  assert.equal(api.drinkLineTerm(), drinkLine);
  assert.equal(api.drinkLineTerm({ lower: true }), drinkLine.toLowerCase());
  for (const role of ROLES) assert.equal(api.displayRoleLabel(role), theme?.roles?.[role] ?? role);
  assert.equal(api.displayRoleLabel(undefined), "");
  assert.equal(api.displayEntryTypeLabel(null), "Entry");
  assert.equal(api.displayItemName(null), "");
  assert.equal(api.displayUnitFormName(null), "");
  assert.equal(api.displayUnitShort(null), "");
  assert.equal(api.themeColor("unknown", "fallback"), "fallback");
  assert.equal(api.themeColor("primary", "fallback"), mode ? "#f2fff7" : "fallback");
  assert.equal(api.arenaEffectBadgeColors(true).label, mode ? "#86ff91" : "#24683e");
  assert.equal(api.arenaEffectBadgeColors(false).label, mode ? "#ff9aa4" : "#8c3627");
}

// "" keys hold decoys, so the empty-path-segment guard in copyLookup is really exercised.
const object = { nested: true, "": { nested: "decoy" } };
const special = create({ cozy: { "": "decoy", zero: 0, no: false, empty: "", nil: null, object, array: [], fn: (ctx, fallback) => `${ctx.name}:${fallback}` } }, () => true);
horror = false;
assert.equal(special.copy("zero", 9), 0);
assert.equal(special.copy("no", true), false);
assert.equal(special.copy("empty", "fallback"), "");
assert.equal(special.copy("nil", "fallback"), "fallback");
assert.equal(special.copy("missing", "fallback"), "fallback");
assert.equal(special.copy("fn", "fallback", { name: "context" }), "context:fallback");
assert.equal(special.copyObject("object"), object);
assert.equal(special.copyObject("array", object), object);
assert.equal(special.copyLookup(["object", "nested"]), true);
assert.equal(special.copyLookup("object..nested"), undefined);
assert.equal(special.copyLookup("nil.child"), undefined);
assert.equal(special.copyLookup("object", "missing"), undefined);
assert.equal(special.copyLookup(""), undefined);
horror = true;
assert.equal(special.copy("zero", "fallback"), "fallback", "Theme changes must be read at call time");
assert.equal(special.copyLookup("zero", "cozy"), 0, "Explicit theme lookup must not depend on active theme");
assert.equal(special.displayUnitFormName({ id: "unknown", tier: 3, name: "Fallback" }), "Fallback Mk 3");
assert.equal(special.displayUnitShort({ id: "unknown", tier: 3, name: "Fallback" }), "Fallback Mk 3");
const renamed = create({ horror: { items: { x: { name: "Horror X" } } } });
assert.equal(renamed.displayItemShort({ id: "x", kind: "item", name: "X" }), "Horror X", "An item without a short falls back to its themed name");
const nonCatalog = create({ cozy: {} }, () => false);
assert.equal(nonCatalog.displayUnitFormName({ id: "unknown", tier: 3, name: "Fallback" }), "Fallback", "Non-catalog units skip the generic horror name");
assert.equal(nonCatalog.displayUnitShort({ id: "unknown", tier: 3, name: "Fallback", short: "Fb" }), "Fb");

console.log(`Copy presentation passed: ${CATALOG.length} unit lines x 4 tiers, ${ITEMS.length} items, ${ARENAS.length} arenas, non-catalog bosses and minions, live theme switches, fallbacks, and read-only inputs.`);
