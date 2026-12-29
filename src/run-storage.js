(function () {
  const STORAGE_KEY = "harvest-friends:active-run:v1";
  const SAVE_VERSION = 1;
  const storageAvailability = new Map();

  function canUseLocalStorage(storageKey = STORAGE_KEY) {
    if (storageAvailability.has(storageKey)) return storageAvailability.get(storageKey);
    try {
      const key = `${storageKey}:probe`;
      window.localStorage.setItem(key, "1");
      window.localStorage.removeItem(key);
      storageAvailability.set(storageKey, true);
      return true;
    } catch {
      return false;
    }
  }

  function read(storageKey = STORAGE_KEY) {
    try {
      const record = JSON.parse(window.localStorage.getItem(storageKey) || "null");
      return record && typeof record === "object" ? record : null;
    } catch {
      return null;
    }
  }

  function activeRecord(storageKey = STORAGE_KEY, limits = DEFAULT_SLOT_LIMITS) {
    const run = read(storageKey);
    if (!run || run.active !== true || typeof run.route !== "string") return null;
    if (!run.snapshot || typeof run.snapshot !== "object" || Array.isArray(run.snapshot)) return null;
    if (run.snapshot.version != null && run.snapshot.version !== SAVE_VERSION) return null;
    if (!isValidSnapshotState(run.snapshot.state, limits)) return null;
    return run;
  }

  function write(record, storageKey = STORAGE_KEY) {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(record));
      return true;
    } catch {
      return false;
    }
  }

  function clear(storageKey = STORAGE_KEY) {
    try {
      window.localStorage.removeItem(storageKey);
      return true;
    } catch {
      return false;
    }
  }

  function cloneValue(value) {
    if (value === undefined) return undefined;
    const ancestors = [];
    const serialized = JSON.stringify(value, function (_key, entry) {
      if (!entry || typeof entry !== "object") return entry;
      while (ancestors.length && ancestors[ancestors.length - 1] !== this) ancestors.pop();
      if (ancestors.includes(entry)) return undefined;
      ancestors.push(entry);
      return entry;
    });
    return serialized === undefined ? undefined : JSON.parse(serialized);
  }

  function buildRecord(options) {
    const now = options.now || new Date().toISOString();
    const previous = options.previous || null;
    const snapshot = options.snapshot || previous?.snapshot || null;
    const summaryState = snapshot?.state || options.summaryState || {};
    return {
      active: true,
      route: options.route,
      theme: options.theme,
      startedAt: previous?.active === true && typeof previous.startedAt === "string" ? previous.startedAt : now,
      updatedAt: now,
      markerOnly: !snapshot,
      snapshot,
      summary: {
        round: summaryState.round,
        phase: summaryState.phase,
        hearts: summaryState.hearts,
        gold: summaryState.gold,
        shopLevel: summaryState.shopLevel,
        savedAt: snapshot?.savedAt || now,
      },
    };
  }

  const ALLOWED_ROUTE_PARAMS = ["theme", "reality", "runMode", "run", "mode", "seed"];
  const ALLOWED_MODE_VALUES = new Set(["story", "infinite", "endless", "arcade", "freeplay", "free-play"]);
  const ALLOWED_THEME_VALUES = new Set(["auto", "cozy", "horror", "true", "false", "1", "0"]);
  const VALID_SNAPSHOT_PHASES = new Set(["prep", "result", "victoryCutscene"]);
  const DEFAULT_SLOT_LIMITS = Object.freeze({
    boardLength: 9,
    benchLength: 8,
    itemBenchLength: 8,
    drinkLength: 6,
    shopLength: 8,
  });

  function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  const MAX_SAFE_UID = 1e12;

  function isSafePositiveUid(uid) {
    return Number.isSafeInteger(uid) && uid > 0 && uid <= MAX_SAFE_UID;
  }

  function isFiniteNonNegative(value) {
    return Number.isFinite(value) && value >= 0;
  }

  function isValidTransitionObject(value, options = {}) {
    if (value == null) return true;
    if (!isPlainObject(value)) return false;
    if (value.navigated === true) return false;
    if (value.elapsed != null && !isFiniteNonNegative(value.elapsed)) return false;
    if (options.finalVictory) {
      if (!Number.isFinite(value.duration) || value.duration <= 0) return false;
      if (!isFiniteNonNegative(value.resetAt) || value.resetAt > value.duration) return false;
      if (value.holdDuration != null && (!Number.isFinite(value.holdDuration) || value.holdDuration <= 0 || value.holdDuration > value.duration)) return false;
      if (value.staticDuration != null && (!Number.isFinite(value.staticDuration) || value.staticDuration <= 0)) return false;
      return true;
    }
    if (options.reboot) {
      if (!Number.isFinite(value.duration) || value.duration <= 0) return false;
      if (!isFiniteNonNegative(value.resetAt) || value.resetAt > value.duration) return false;
      return true;
    }
    if (options.cutscene) {
      if (!Number.isFinite(value.total) || value.total <= 0) return false;
      if (value.transition != null && !isValidTransitionObject(value.transition)) return false;
      return true;
    }
    if (options.postGiraffe) {
      const hasValidDuration = Number.isFinite(value.duration) && value.duration > 0;
      const hasValidClearAt = Number.isFinite(value.clearAt) && value.clearAt > 0;
      if (value.duration != null && !hasValidDuration) return false;
      if (value.clearAt != null && !hasValidClearAt) return false;
      return hasValidDuration || hasValidClearAt;
    }
    if (!Number.isFinite(value.duration) || value.duration <= 0) return false;
    if (value.switchAt != null && (!Number.isFinite(value.switchAt) || value.switchAt <= 0 || value.switchAt > value.duration)) return false;
    return true;
  }

  function isValidItemEntry(entry, limits, seenUids) {
    if (!isPlainObject(entry)) return false;
    if (entry.kind !== "item") return false;
    if (typeof entry.id !== "string" || !entry.id.trim()) return false;
    if (limits?.validItemIds && !limits.validItemIds.has(entry.id)) return false;
    if (entry.tier != null && (!Number.isInteger(entry.tier) || entry.tier < 1)) return false;
    if (entry.uid != null) {
      if (!isSafePositiveUid(entry.uid)) return false;
      if (seenUids) {
        if (seenUids.has(entry.uid)) return false;
        seenUids.add(entry.uid);
      }
    }
    if (entry.purchaseGold != null && !isFiniteNonNegative(entry.purchaseGold)) return false;
    return true;
  }

  function isValidUnitEntry(entry, limits, seenUids) {
    if (!isPlainObject(entry)) return false;
    if (entry.kind === "item") return false;
    if (typeof entry.typeId !== "string" || !entry.typeId.trim()) return false;
    if (limits?.validUnitIds && !limits.validUnitIds.has(entry.typeId)) return false;
    if (!Number.isInteger(entry.tier) || entry.tier < 1) return false;
    if (entry.uid != null) {
      if (!isSafePositiveUid(entry.uid)) return false;
      if (seenUids) {
        if (seenUids.has(entry.uid)) return false;
        seenUids.add(entry.uid);
      }
    }
    if (entry.item != null && !isValidItemEntry(entry.item, limits, seenUids)) return false;
    if (entry.permanentHpBonus != null && !isFiniteNonNegative(entry.permanentHpBonus)) return false;
    if (entry.purchaseGold != null && !isFiniteNonNegative(entry.purchaseGold)) return false;
    return true;
  }

  function maxUidInValue(value) {
    if (!value || typeof value !== "object") return 0;
    let max = isSafePositiveUid(value.uid) ? value.uid : 0;
    if (Array.isArray(value)) {
      value.forEach((entry) => {
        max = Math.max(max, maxUidInValue(entry));
      });
      return max;
    }
    Object.values(value).forEach((entry) => {
      max = Math.max(max, maxUidInValue(entry));
    });
    return max;
  }

  function isValidSnapshotState(restored, limits = DEFAULT_SLOT_LIMITS) {
    if (!isPlainObject(restored)) return false;
    if (!VALID_SNAPSHOT_PHASES.has(restored.phase)) return false;
    if (!Number.isFinite(restored.round) || restored.round < 1) return false;
    if (!isFiniteNonNegative(restored.gold)) return false;
    if (!isFiniteNonNegative(restored.hearts)) return false;
    if (!Number.isFinite(restored.shopLevel) || restored.shopLevel < 1) return false;
    const resolvedLimits = { ...DEFAULT_SLOT_LIMITS, ...(limits || {}) };
    const checks = [
      ["board", resolvedLimits.boardLength],
      ["bench", resolvedLimits.benchLength],
      ["itemBench", resolvedLimits.itemBenchLength],
      ["drinks", resolvedLimits.drinkLength],
      ["shop", resolvedLimits.shopLength],
      ["shopFrozen", resolvedLimits.shopLength],
      ["shopSales", resolvedLimits.shopLength],
      ["shopUnlocked", resolvedLimits.shopLength],
    ];
    for (const [key, expectedLength] of checks) {
      if (!Array.isArray(restored[key])) return false;
      if (Number.isInteger(expectedLength) && restored[key].length !== expectedLength) return false;
    }
    const seenUids = new Set();
    for (const entry of restored.board) {
      if (entry !== null && !isValidUnitEntry(entry, resolvedLimits, seenUids)) return false;
    }
    for (const entry of restored.drinks) {
      if (entry === null) continue;
      if (!isValidItemEntry(entry, resolvedLimits, seenUids)) return false;
      if (entry.type != null && entry.type !== "drink") return false;
    }
    for (const entry of restored.itemBench) {
      if (entry !== null && !isValidItemEntry(entry, resolvedLimits, seenUids)) return false;
    }
    for (const entry of restored.bench) {
      if (entry === null) continue;
      if (entry.kind === "item") {
        if (!isValidItemEntry(entry, resolvedLimits, seenUids)) return false;
      } else if (!isValidUnitEntry(entry, resolvedLimits, seenUids)) {
        return false;
      }
    }
    for (const entry of restored.shop) {
      if (entry === null) continue;
      if (entry.kind === "item") {
        if (!isValidItemEntry(entry, resolvedLimits, seenUids)) return false;
      } else if (!isValidUnitEntry(entry, resolvedLimits, seenUids)) {
        return false;
      }
    }
    for (const flagKey of ["shopFrozen", "shopSales", "shopUnlocked"]) {
      if (restored[flagKey].some((flag) => typeof flag !== "boolean")) return false;
    }
    if (restored.seenStoryMilestones != null) {
      if (!Array.isArray(restored.seenStoryMilestones)) return false;
      if (restored.seenStoryMilestones.some((id) => typeof id !== "string")) return false;
    }
    const optionalNonNegativeNumbers = [
      "freeRolls",
      "rollsThisRound",
      "nextShopUpgradeDiscountGold",
      "winStreak",
      "lossStreak",
      "battleSpeedIndex",
      "realityBreakTimer",
    ];
    for (const numKey of optionalNonNegativeNumbers) {
      if (restored[numKey] != null && !isFiniteNonNegative(restored[numKey])) return false;
    }
    if (restored.activeStory != null) {
      if (!isPlainObject(restored.activeStory)) return false;
      if (!Array.isArray(restored.activeStory.beats) || restored.activeStory.beats.length === 0) return false;
      if (restored.activeStory.beats.some((beat) => !isPlainObject(beat))) return false;
      if (restored.activeStory.backgroundRanges != null && !Array.isArray(restored.activeStory.backgroundRanges)) return false;
      if (restored.activeStory.index != null && (!Number.isInteger(restored.activeStory.index) || restored.activeStory.index < 0 || restored.activeStory.index >= restored.activeStory.beats.length)) {
        return false;
      }
    }
    if (restored.rewardChoices !== undefined) {
      if (!Array.isArray(restored.rewardChoices)) return false;
      if (restored.rewardChoices.length > 3) return false;
      if (restored.rewardChoices.some((choice) => !isPlainObject(choice))) return false;
    }
    if (!isValidTransitionObject(restored.shopReturnStaticTransition)) return false;
    if (!isValidTransitionObject(restored.rebootTransition, { reboot: true })) return false;
    if (!isValidTransitionObject(restored.finalTabsStoryTransition)) return false;
    if (!isValidTransitionObject(restored.postGiraffeHorrorTransition, { postGiraffe: true })) return false;
    if (!isValidTransitionObject(restored.finalVictoryTransition, { finalVictory: true })) return false;
    if (!isValidTransitionObject(restored.level10RevealCutscene, { cutscene: true })) return false;
    if (restored.phase === "victoryCutscene") {
      if (!isPlainObject(restored.victoryCutscene)) return false;
      if (restored.victoryCutscene.elapsed != null && !isFiniteNonNegative(restored.victoryCutscene.elapsed)) return false;
    } else if (restored.victoryCutscene != null) {
      if (!isPlainObject(restored.victoryCutscene)) return false;
      if (restored.victoryCutscene.elapsed != null && !isFiniteNonNegative(restored.victoryCutscene.elapsed)) return false;
    }
    const hasAdvancingShopReturn =
      Boolean(restored.shopReturnStaticTransition) &&
      restored.shopReturnStaticTransition.screenChanged !== true &&
      restored.shopReturnStaticTransition.source !== "normalMenuReturn" &&
      restored.shopReturnStaticTransition.source !== "cozyDefeatReturn";
    const hasAdvancingReboot =
      Boolean(restored.rebootTransition) &&
      restored.rebootTransition.resetDone !== true &&
      restored.rebootTransition.source !== "defeat";
    const hasAdvancingEnding =
      (Boolean(restored.finalTabsStoryTransition) && restored.finalTabsStoryTransition.screenChanged !== true) ||
      (Boolean(restored.finalVictoryTransition) && restored.finalVictoryTransition.resetDone !== true) ||
      (restored.endingPending === true && restored.activeStory?.id === "level20FinalTabs");
    if (
      restored.phase === "result" &&
      restored.hearts > 0 &&
      (!Array.isArray(restored.rewardChoices) || restored.rewardChoices.length === 0) &&
      !hasAdvancingShopReturn &&
      !hasAdvancingReboot &&
      !hasAdvancingEnding
    ) {
      return false;
    }
    return true;
  }

  function targetUrl(run, options) {
    const fallback = options.appUrl(options.gameTarget);
    fallback.searchParams.set("from", "start-menu");
    fallback.searchParams.set("continue", "1");
    if (!run || typeof run.route !== "string") return fallback.href;
    try {
      const baseHref = options.baseURI || window.location.href;
      const baseUrl = new URL(baseHref);
      const url = new URL(run.route, baseUrl);
      if (!["http:", "https:", "file:"].includes(url.protocol)) return fallback.href;
      if (url.protocol !== baseUrl.protocol) return fallback.href;
      if (url.origin !== "null" && baseUrl.origin !== "null" && url.origin !== baseUrl.origin) return fallback.href;
      const target = options.appUrl(options.gameTarget);
      ALLOWED_ROUTE_PARAMS.forEach((key) => {
        const value = url.searchParams.get(key);
        if (!value) return;
        const normalized = value.trim().toLowerCase();
        if ((key === "mode" || key === "runMode" || key === "run") && !ALLOWED_MODE_VALUES.has(normalized)) return;
        if ((key === "theme" || key === "reality") && !ALLOWED_THEME_VALUES.has(normalized)) return;
        target.searchParams.set(key, value);
      });
      target.searchParams.set("from", "start-menu");
      target.searchParams.set("continue", "1");
      return target.href;
    } catch {
      return fallback.href;
    }
  }

  window.FoodAnimalsRunStorage = {
    DEFAULT_SLOT_LIMITS,
    SAVE_VERSION,
    STORAGE_KEY,
    VALID_SNAPSHOT_PHASES,
    activeRecord,
    buildRecord,
    canUseLocalStorage,
    clear,
    cloneValue,
    isValidSnapshotState,
    maxUidInValue,
    read,
    targetUrl,
    write,
  };
})();
