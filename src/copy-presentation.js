(() => {
  "use strict";

  // Dependencies stay live; construction must not read not-yet-initialized game state.
  // isCatalogLine(id) says whether a unit line comes from the shop catalog. Only catalog lines
  // get the generic horror "Mk N" names; bosses and minions keep their authored names.
  function create({ COPY_THEMES, HORROR_ARENA_COLORS, realityBroken, isUnit, isDrink, isItem, isCatalogLine }) {
    function currentCopyThemeId() {
      return realityBroken() ? "horror" : "cozy";
    }

    function copyLookup(path, themeId = currentCopyThemeId()) {
      const theme = Object.prototype.hasOwnProperty.call(COPY_THEMES, themeId) ? COPY_THEMES[themeId] : undefined;
      if (!theme) return undefined;
      const parts = Array.isArray(path) ? path : String(path || "").split(".");
      let value = theme;
      for (const part of parts) {
        if (value === null || value === undefined || part === "" || typeof value !== "object") return undefined;
        if (!Object.prototype.hasOwnProperty.call(value, part)) return undefined;
        value = value[part];
      }
      return value;
    }

    function copy(path, fallback, context = {}) {
      const value = copyLookup(path);
      if (typeof value === "function") return value(context, fallback);
      return value === undefined || value === null ? fallback : value;
    }

    function copyObject(path, fallback = null) {
      const value = copyLookup(path);
      return value && typeof value === "object" && !Array.isArray(value) ? value : fallback;
    }

    function displayItemName(item) {
      return copy(["items", item?.id, "name"], item?.name || "");
    }

    function displayItemShort(item) {
      return copy(["items", item?.id, "short"], item?.short || displayItemName(item));
    }

    function displayUnitLineName(unit) {
      return copy(["units", unit?.typeId || unit?.id, "lineName"], unit?.lineName || unit?.name || "");
    }

    function usesGenericHorrorName(unit) {
      return Boolean(unit) && currentCopyThemeId() === "horror" && isCatalogLine(unit.typeId || unit.id);
    }

    function displayUnitFormName(unit) {
      const value = copyLookup(["units", unit?.typeId || unit?.id, "forms", String(unit?.tier || 1), "name"]);
      if (value) return value;
      if (usesGenericHorrorName(unit)) return `${displayUnitLineName(unit)} Mk ${unit.tier || 1}`;
      return unit?.name || "";
    }

    function displayUnitShort(unit) {
      const value = copyLookup(["units", unit?.typeId || unit?.id, "forms", String(unit?.tier || 1), "short"]);
      if (value) return value;
      if (usesGenericHorrorName(unit)) {
        const lineShort = copyLookup(["units", unit?.typeId || unit?.id, "short"]);
        return lineShort ? `${lineShort} ${unit.tier || 1}` : displayUnitFormName(unit);
      }
      return unit?.short || displayUnitFormName(unit);
    }

    function displayCatalogName(animal) {
      return copy(["units", animal?.id, "lineName"], animal?.name || "");
    }

    function displayCatalogShort(animal) {
      return copy(["units", animal?.id, "short"], animal?.short || displayCatalogName(animal));
    }

    function displayCatalogForm(animal, tier, field = "name") {
      const form = animal?.forms?.[Math.max(0, tier - 1)] || {};
      const value = copyLookup(["units", animal?.id, "forms", String(tier), field]);
      if (value) return value;
      if (currentCopyThemeId() === "horror" && animal) {
        return field === "short" ? `Mk ${tier}` : `${displayCatalogName(animal)} Mk ${tier}`;
      }
      return form[field] || form.name || animal?.name || "";
    }

    function displayEntryTypeLabel(entry) {
      if (isUnit(entry)) return copy("ui.types.food", "Food animal");
      if (isDrink(entry)) return copy("ui.types.drink", "Drink");
      if (isItem(entry)) return copy("ui.types.topping", "Topping");
      return "Entry";
    }

    function copyTerm(path, fallback, { lower = false } = {}) {
      const term = copy(path, fallback);
      return lower ? String(term).toLowerCase() : term;
    }

    function foodTerm(options = {}) {
      return copyTerm("ui.types.food", "food animal", options);
    }

    function foodPluralTerm(options = {}) {
      return copyTerm("ui.panels.food", "food animals", options);
    }

    function toppingTerm(options = {}) {
      return copyTerm("ui.types.topping", "Topping", options);
    }

    function toppingPluralTerm(options = {}) {
      return copyTerm("ui.panels.toppings", "Toppings", options);
    }

    function drinkTerm(options = {}) {
      return copyTerm("ui.types.drink", "Drink", options);
    }

    function drinkPluralTerm(options = {}) {
      return copyTerm("ui.panels.drinks", "drinks", options);
    }

    function currencyTerm(options = {}) {
      return copyTerm("ui.status.Coins", "coins", options);
    }

    function rollTerm(options = {}) {
      return copyTerm("ui.actions.Roll", "Roll", options);
    }

    function upgradeTerm(options = {}) {
      return copyTerm("ui.actions.Upgrade", "Upgrade", options);
    }

    function arenaTerm(options = {}) {
      return copyTerm("ui.panels.arena", "Arena", options);
    }

    function drinkLineTerm({ lower = false } = {}) {
      const term = `${drinkTerm()} line`;
      return lower ? term.toLowerCase() : term;
    }

    function displayRoleLabel(role) {
      return copy(["roles", role], role || "");
    }

    function itemRailLabel(item) {
      return isDrink(item) ? copy("ui.types.drink", "Drink") : copy("ui.types.topping", "Topping");
    }

    function itemStorageLabel(item) {
      return `${itemRailLabel(item)} storage`;
    }

    function themeColor(name, fallback) {
      if (!realityBroken()) return fallback;
      return {
        panel: "rgba(3, 10, 12, 0.92)",
        panelSoft: "rgba(8, 20, 22, 0.84)",
        panelHover: "rgba(22, 52, 49, 0.92)",
        panelActive: "rgba(101, 255, 109, 0.24)",
        primary: "#f2fff7",
        muted: "#a8d6c0",
        dim: "#75a08e",
        accent: "#65ff6d",
        danger: "#ff6673",
        warning: "#ffd15b",
        chipText: "#06100c",
        border: "rgba(101, 255, 109, 0.56)",
        borderDim: "rgba(101, 255, 109, 0.24)",
      }[name] || fallback;
    }

    function arenaDisplayColor(arena) {
      if (!realityBroken()) return arena?.color;
      return HORROR_ARENA_COLORS[arena?.id] || arena?.color;
    }

    function arenaEffectBadgeColors(helpful) {
      if (!realityBroken()) {
        return {
          fill: helpful ? "#e7ffd9" : "#ffe2d8",
          stroke: helpful ? "rgba(74, 158, 104, 0.28)" : "rgba(217, 87, 60, 0.28)",
          label: helpful ? "#24683e" : "#8c3627",
          text: "#6a4b35",
        };
      }
      return helpful
        ? {
          fill: "rgba(101, 255, 109, 0.16)",
          stroke: "rgba(101, 255, 109, 0.46)",
          label: "#86ff91",
          text: "#a8d6c0",
        }
        : {
          fill: "rgba(255, 102, 115, 0.16)",
          stroke: "rgba(255, 102, 115, 0.50)",
          label: "#ff9aa4",
          text: "#ffb0b8",
        };
    }

    function themedArena(arena) {
      if (!arena || typeof arena !== "object") return null;
      const override = copyObject(["arenas", arena.id], {});
      const effects = override.effects || arena.effects || [];
      return {
        ...arena,
        name: override.name || arena.name,
        short: override.short || arena.short,
        mood: override.mood || arena.mood,
        backgroundSrc: override.backgroundSrc || arena.backgroundSrc,
        color: override.color || arenaDisplayColor(arena),
        effects: effects.map((effect) => ({ ...effect })),
      };
    }

    return Object.freeze({
      currentCopyThemeId,
      copyLookup,
      copy,
      copyObject,
      displayItemName,
      displayItemShort,
      displayUnitLineName,
      displayUnitFormName,
      displayUnitShort,
      displayCatalogName,
      displayCatalogShort,
      displayCatalogForm,
      displayEntryTypeLabel,
      copyTerm,
      foodTerm,
      foodPluralTerm,
      toppingTerm,
      toppingPluralTerm,
      drinkTerm,
      drinkPluralTerm,
      currencyTerm,
      rollTerm,
      upgradeTerm,
      arenaTerm,
      drinkLineTerm,
      displayRoleLabel,
      itemRailLabel,
      itemStorageLabel,
      themeColor,
      arenaDisplayColor,
      arenaEffectBadgeColors,
      themedArena,
    });
  }

  window.FoodAnimalsCopyPresentation = Object.freeze({ create });
})();
