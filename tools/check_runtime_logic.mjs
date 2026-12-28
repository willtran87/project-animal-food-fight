import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBrowserLikeContext, loadBrowserScripts } from "./browser_script_loader.mjs";
import { runtimeBundleFiles, runtimeEntryGroups } from "./runtime-entry-groups.mjs";

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(toolsDir, "..");

function sequenceRandom(values) {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)];
}

const context = loadBrowserScripts(
  repoRoot,
  [
    "src/dynamic-asset-manifest.js",
    "src/rng-runtime.js",
    "src/presentation-data.js",
    "src/shop-economy.js",
    "src/catalog-runtime.js",
    "src/shop-flow-runtime.js",
    "src/run-storage.js",
    "src/slot-layout.js",
    "src/transition-canvas.js",
    "src/battle-canvas.js",
    "src/reward-runtime.js",
    "src/enemy-team-runtime.js",
    "src/battle-flow-runtime.js",
    "src/combat-ledger-capture.js",
    "src/combat-ledger-canvas.js",
    "src/battle-ability-runtime.js",
    "src/battle-item-runtime.js",
    "src/status-runtime.js",
    "src/merge-runtime.js",
    "src/trait-arena-runtime.js",
    "src/codex-canvas.js",
    "src/field-guide-runtime.js",
    "src/shop-transaction-runtime.js",
    "src/particle-runtime.js",
    "src/result-runtime.js",
    "src/route-harness.js",
    "src/audio-settings.js",
    "src/card-canvas.js",
    "src/canvas-text.js",
    "src/copy-presentation.js",
  ],
  createBrowserLikeContext(),
);

const shop = context.FoodAnimalsShopEconomy;
const rng = context.FoodAnimalsRngRuntime;
const manifest = context.FoodAnimalsDynamicAssetManifest;
const catalog = context.FoodAnimalsCatalogRuntime;
const presentation = context.FoodAnimalsPresentationData;
assert.ok(rng, "FoodAnimalsRngRuntime should load");
assert.equal(rng.normalizeSeed("  abc  "), "abc", "rng seed normalization should trim explicit seeds");
const firstRng = rng.createState("fixed-seed");
const firstValues = [rng.next(firstRng), rng.next(firstRng), rng.next(firstRng)];
const replayRng = rng.createState("fixed-seed");
assert.deepEqual(
  [rng.next(replayRng), rng.next(replayRng), rng.next(replayRng)],
  firstValues,
  "same seed should replay the same random stream",
);
const resumedRng = rng.createState("fixed-seed", 2);
assert.equal(rng.next(resumedRng), firstValues[2], "rng call count should resume the stream exactly");
assert.ok(manifest, "FoodAnimalsDynamicAssetManifest should load");
assert.ok(catalog, "FoodAnimalsCatalogRuntime should load");
assert.ok(presentation, "FoodAnimalsPresentationData should load");
assert.equal(
  manifest.audioSfx.length,
  manifest.expectedAudioSfxCount,
  "dynamic SFX manifest should enumerate each theme/id path once",
);
assert.deepEqual(
  manifest.gameSfxIds,
  presentation.GAME_SFX_IDS,
  "dynamic SFX manifest should stay aligned with presentation game SFX ids",
);
for (const relPath of manifest.audioSfx) {
  assert.ok(fs.existsSync(path.join(repoRoot, relPath)), `dynamic SFX manifest path should exist: ${relPath}`);
}
const seededUnit = catalog.makeUnitData(
  {
    id: "seed_test",
    name: "Seed Test",
    forms: [{ name: "Seed Test", short: "Seed" }],
    hp: 10,
    atk: 4,
    speed: 1,
  },
  1,
  99,
  {
    random: () => 0.5,
    tierScaling: [{}, { hp: 1, atk: 1, ability: 1, speed: 1 }],
  },
);
assert.equal(seededUnit.cooldown, 0.125, "unit creation should accept injected deterministic random");
assert.equal(shop.slotUnlockCost([0, 0, 30], 2), 30, "shop slot unlock cost should read by index");
assert.equal(shop.upgradeCost([{ upgradeCost: 80 }], 1, 25), 55, "upgrade discount should reduce cost");
assert.equal(shop.itemResaleValue(36), 16, "item resale should stay below the 50% sale floor");
assert.equal(shop.itemResaleValue(18, 0), 0, "zero-cost sale purchases should not resell for profit");
assert.equal(shop.cappedSellValue(45, 30), 30, "tracked purchases should cap resale at the paid cost");
assert.equal(
  JSON.stringify(shop.entryTierChances(5)),
  JSON.stringify({ tier2: 0.25, tier3: 0.1 }),
  "level 5 should expose tier 2/3 roll chances",
);
assert.equal(shop.rollEntryTier(5, () => 0.05), 3, "low level-5 roll should become tier 3");
assert.equal(shop.rollEntryTier(5, () => 0.2), 2, "mid level-5 roll should become tier 2");
assert.equal(shop.rollEntryTier(5, () => 0.9), 1, "high level-5 roll should stay tier 1");
assert.equal(
  shop.chooseRarity(
    { common: { id: "common" }, rare: { id: "rare" } },
    { common: 1, rare: 3 },
    () => 0.99,
  ),
  "rare",
  "weighted rarity choice should honor weights",
);

const shopFlow = context.FoodAnimalsShopFlowRuntime;
const rerollState = { phase: "prep", gold: 25, freeRolls: 0, rollsThisRound: 1 };
const rerollDecision = shopFlow.rerollDecision({ ...rerollState, cost: 14 });
assert.equal(rerollDecision.spendGold, 14, "paid reroll should spend the current roll cost");
assert.equal(rerollDecision.incrementRolls, true, "paid reroll should increment paid roll count");
assert.equal(shopFlow.applyRerollCost(rerollState, rerollDecision), true, "reroll cost should apply to state");
assert.deepEqual(
  rerollState,
  { phase: "prep", gold: 11, freeRolls: 0, rollsThisRound: 2 },
  "reroll cost application should update gold and rolls",
);
assert.equal(shopFlow.unlockDecision({ phase: "prep", index: 2, slotCount: 8, unlocked: true, gold: 99, cost: 30 }).reason, "alreadyOpen");
assert.equal(shopFlow.upgradeDecision({ phase: "prep", cost: null, gold: 999 }).reason, "maxed");
assert.equal(shopFlow.freezeDecision({ phase: "prep", unlocked: true, hasEntry: false }).reason, "empty");
let frozenSaleRolls = 0;
assert.equal(
  shopFlow.shopSaleState({
    hasEntry: true,
    frozen: true,
    previousSale: false,
    rollSale: () => {
      frozenSaleRolls += 1;
      return true;
    },
  }),
  false,
  "locked full-price shop entries should not become sale entries on refresh",
);
assert.equal(frozenSaleRolls, 0, "locked shop sale state should not roll while preserving price");
assert.equal(
  shopFlow.shopSaleState({ hasEntry: true, frozen: true, previousSale: true, rollSale: false }),
  true,
  "locked sale shop entries should keep their sale price on refresh",
);
assert.equal(shopFlow.shopSaleState({ hasEntry: true, frozen: false, rollSale: true }), true, "unlocked shop entries should roll sale state");
assert.equal(
  shopFlow.buyTargetDecision({
    phase: "prep",
    unlocked: true,
    hasEntry: true,
    gold: 30,
    cost: 18,
    entryType: "drink",
    targetArea: "board",
    targetInRange: true,
  }).reason,
  "drinkTarget",
);

const runStorage = context.FoodAnimalsRunStorage;
const circular = { name: "root" };
circular.self = circular;
circular.child = { owner: circular };
const cloned = runStorage.cloneValue(circular);
assert.equal(cloned.name, "root", "run storage clone should keep plain fields");
assert.equal(cloned.self, undefined, "run storage clone should drop direct ancestor cycles");
assert.equal(JSON.stringify(cloned.child), "{}", "run storage clone should drop nested ancestor cycles");
assert.equal(runStorage.cloneValue(() => {}), undefined, "run storage clone should safely handle non-JSON values");

const storageStore = new Map();
const storageContext = loadBrowserScripts(
  repoRoot,
  ["src/run-storage.js"],
  createBrowserLikeContext({
    localStorage: {
      getItem: (key) => storageStore.get(key) || null,
      setItem: (key, value) => storageStore.set(key, value),
      removeItem: (key) => storageStore.delete(key),
    },
  }),
).FoodAnimalsRunStorage;
const validActiveSnapState = {
  phase: "prep",
  round: 1,
  gold: 40,
  hearts: 10,
  shopLevel: 1,
  board: Array(9).fill(null),
  bench: Array(8).fill(null),
  itemBench: Array(8).fill(null),
  drinks: Array(6).fill(null),
  shop: Array(8).fill(null),
  shopFrozen: Array(8).fill(false),
  shopSales: Array(8).fill(false),
  shopUnlocked: Array(8).fill(true),
  seenStoryMilestones: [],
};
storageContext.write({ active: true, route: "game.html", snapshot: { version: 99, state: validActiveSnapState } });
assert.equal(storageContext.activeRecord(), null, "activeRecord should reject incompatible snapshot versions");
storageContext.write({ active: true, route: "game.html", snapshot: [] });
assert.equal(storageContext.activeRecord(), null, "activeRecord should reject array snapshots");
storageContext.write({ active: true, route: "game.html", snapshot: { version: 1, state: [] } });
assert.equal(storageContext.activeRecord(), null, "activeRecord should reject array snapshot states");
storageContext.write({ active: true, route: "game.html", snapshot: { version: 1, state: { phase: "prep" } } });
assert.equal(storageContext.activeRecord(), null, "activeRecord should reject incomplete snapshot states");
storageContext.write({ active: true, route: "game.html", snapshot: { version: 1, state: validActiveSnapState } });
assert.ok(storageContext.activeRecord(), "activeRecord should accept valid current-version records");
const sanitizedContinueUrl = new URL(storageContext.targetUrl(
  { route: "game.html?screen=level-10&smoke=basic&story=level2&phase=battle&mode=battle&theme=horror&runMode=infinite&seed=abc#ignored" },
  {
    baseURI: "https://example.test/index.html",
    gameTarget: "local-test-pages/game.html",
    appUrl: (pathName) => new URL(pathName, "https://example.test/"),
  },
));
assert.equal(sanitizedContinueUrl.pathname, "/local-test-pages/game.html");
assert.equal(sanitizedContinueUrl.searchParams.get("screen"), null, "targetUrl must strip screen harness param");
assert.equal(sanitizedContinueUrl.searchParams.get("smoke"), null, "targetUrl must strip smoke harness param");
assert.equal(sanitizedContinueUrl.searchParams.get("story"), null, "targetUrl must strip story harness param");
assert.equal(sanitizedContinueUrl.searchParams.get("phase"), null, "targetUrl must strip phase harness param");
assert.equal(sanitizedContinueUrl.searchParams.get("mode"), null, "targetUrl must reject battle mode param");
assert.equal(sanitizedContinueUrl.searchParams.get("theme"), "horror");
assert.equal(sanitizedContinueUrl.searchParams.get("runMode"), "infinite");
assert.equal(sanitizedContinueUrl.searchParams.get("seed"), "abc");
assert.equal(sanitizedContinueUrl.searchParams.get("continue"), "1");
assert.equal(sanitizedContinueUrl.hash, "", "targetUrl must not forward arbitrary hashes");
const crossOriginContinueUrl = new URL(storageContext.targetUrl(
  { route: "https://evil.example/game.html?theme=horror&seed=stolen" },
  {
    baseURI: "https://example.test/index.html",
    gameTarget: "local-test-pages/game.html",
    appUrl: (pathName) => new URL(pathName, "https://example.test/"),
  },
));
assert.equal(crossOriginContinueUrl.origin, "https://example.test");
assert.equal(crossOriginContinueUrl.searchParams.get("seed"), null, "cross-origin saved routes must fall back cleanly");

const slots = context.FoodAnimalsSlotLayout;
assert.equal(JSON.stringify(slots.grid(5, 3)), JSON.stringify({ col: 2, row: 1 }), "slot layout grid should map index to row/col");
assert.equal(
  JSON.stringify(slots.gridPosition(5, { cols: 3, x: 10, y: 20, gapX: 7, gapY: 11 })),
  JSON.stringify({ x: 24, y: 31, col: 2, row: 1 }),
  "slot layout grid position should apply origin and gaps",
);
assert.equal(slots.itemBenchSlotKind(3, 4), "drink", "first item bench slots should accept drinks");
assert.equal(slots.itemBenchSlotKind(4, 4), "topping", "later item bench slots should accept toppings");

const transitionCanvas = context.FoodAnimalsTransitionCanvas;
assert.equal(transitionCanvas.progress({ elapsed: 0.5, duration: 2 }), 0.25, "transition progress should normalize elapsed time");
assert.equal(transitionCanvas.progress(null), 1, "missing transition should be complete");
assert.equal(transitionCanvas.prepToBattleVisual({ elapsed: 1.45, duration: 1.45 }, 1.45).progress, 1);
assert.equal(transitionCanvas.battleToResultVisual({ elapsed: 0, duration: 1.45 }, 1.45).reveal, 0);

const battleCanvas = context.FoodAnimalsBattleCanvas;
assert.equal(
  JSON.stringify(battleCanvas.battleDrinkSlotPosition("ally", { axis: "row", targetIndex: 2 }, { allyBaseX: 300, enemyBaseX: 700, colGap: 80, topY: 100, rowGap: 50 }, 3)),
  JSON.stringify({ x: 220, y: 200 }),
  "ally row drink slot should sit left of ally board",
);
assert.equal(
  battleCanvas.sideUnitsInRenderOrder([{ col: 0, id: "back" }, { col: 2, id: "front" }], { frontCol: 2, slotGrid: slots.grid }).map((unit) => unit.id).join(","),
  "front,back",
  "battle canvas should render front columns before back columns",
);
assert.equal(Math.round(battleCanvas.projectileFrame({ x: 0, y: 0 }, { x: 100, y: 0 }, 0.5, 1, 20).x), 75);
assert.equal(battleCanvas.projectileFrame({ x: 0, y: 100 }, { x: 300, y: 100 }, 0.5, 1).y, 44, "throws should rise 56 pixels above the direct path");
assert.equal(battleCanvas.projectileFrame({ x: 0, y: 100 }, { x: 300, y: 100 }, 1, 1).y, 100);
assert.ok(Math.abs(battleCanvas.projectileFrame({ x: 0, y: 100 }, { x: 300, y: 100 }, 0, 1).y - 100) < 1e-9, "the higher arc must still land at the target");
assert.equal(battleCanvas.projectileFxFrame(0, 1, "damage").launchAlpha, 1);
assert.ok(Math.abs(battleCanvas.projectileFxFrame(1, 1, "damage").arrivalAlpha - 1) < 1e-9);
assert.equal(battleCanvas.projectileFxFrame(0.5, 3, "support").support, true);
assert.ok(
  battleCanvas.projectileFxFrame(0.5, 4, "damage").haloScale > battleCanvas.projectileFxFrame(0.5, 1, "damage").haloScale,
  "higher-tier projectiles should carry more visual weight",
);
for (const budget of [64, 96]) {
  for (const total of [0, 1, 21, 32, 48, 97, 160, 1000]) {
    const counts = Array.from({ length: total }, (_, index) => battleCanvas.projectileTrailCount(index, total, budget));
    assert.ok(counts.every((count) => Number.isInteger(count) && count >= 0 && count <= 3));
    assert.equal(counts.reduce((sum, count) => sum + count, 0), Math.min(total * 3, budget));
  }
}
for (const direction of [-1, 1]) {
  const from = { x: 500, y: 250 }, to = { x: 500 + direction * 300, y: 350 };
  for (let index = 0; index < 3; index++) {
    const frame = battleCanvas.projectileTrailFrame(from, to, 0.6, index, direction * 6);
    const head = battleCanvas.projectileFrame(from, to, 0.4, 1);
    const pastHead = battleCanvas.projectileFrame(from, to, 1 - (0.6 - (index + 1) * 0.1), 1);
    assert.equal(frame.x, pastHead.x);
    assert.equal(frame.y, pastHead.y, "trail copies must follow the same lob as the main projectile");
    assert.ok(direction * (head.x - frame.x) > 0, "trail copies must follow behind the projectile on either side");
    assert.ok(Math.abs(frame.scale - [0.6, 0.48, 0.36][index]) < 1e-9);
    assert.ok(frame.alpha > 0 && frame.alpha < 1);
    assert.equal(battleCanvas.projectileTrailFrame(from, to, 0, index, 6), null);
    assert.equal(battleCanvas.projectileTrailFrame(from, to, 1, index, 6), null);
    assert.notEqual(frame.rotation, battleCanvas.projectileTrailFrame(from, to, 0.65, index, direction * 6).rotation);
    assert.ok(battleCanvas.projectileTrailFrame(from, to, 0.99, index, 6).alpha < frame.alpha, "copies fade before impact");
  }
}
assert.equal(
  JSON.stringify(battleCanvas.unitPresentationState({ hp: 0, shield: 0, dead: true, visualHp: 12, visualShield: 4, visualDefeatPending: true, pendingVisualImpactCount: 1 })),
  JSON.stringify({ pendingImpact: true, defeated: false, hp: 12, shield: 4 }),
  "a lethal projectile should keep the prior unit presentation visible until impact",
);
assert.equal(
  battleCanvas.unitPresentationState({ hp: 0, shield: 0, dead: true }).defeated,
  true,
  "a resolved lethal impact should expose the defeat presentation",
);
assert.equal(battleCanvas.hasPendingProjectileImpacts([{ t: 0.2, impact: { targetUid: 2 } }]), true);
assert.equal(battleCanvas.hasPendingProjectileImpacts([{ t: 0.2, kind: "support" }]), false);

const battleFlow = context.FoodAnimalsBattleFlowRuntime;
assert.equal(battleFlow.battleStartDecision({ phase: "prep", allyCount: 0 }).reason, "emptyTeam");
assert.equal(battleFlow.phaseTransitionBlocksBattle(battleFlow.phaseTransition("prepToBattle", 1)), true);
assert.equal(battleFlow.updatePhaseTransition({ type: "battleToResult", elapsed: 0.2, duration: 1 }, 0.3).elapsed, 0.5);
assert.equal(battleFlow.updatePhaseTransition({ type: "battleToResult", elapsed: 0.8, duration: 1 }, 0.3), null);
assert.equal(battleFlow.shouldAdvanceRound({ retryGiraffeBoss: false, retryFinalBoss: false, finalDefeat: false }), true);
assert.equal(battleFlow.shouldAdvanceRound({ retryGiraffeBoss: true, retryFinalBoss: false, finalDefeat: false }), false);
assert.equal(
  battleFlow.shouldAdvanceRound({ retryGiraffeBoss: false, retryFinalBoss: false, finalDefeat: false, defeatWithHealth: true }),
  false,
  "defeat with health or hull remaining should retry the same round",
);

const ledgerCapture = context.FoodAnimalsCombatLedgerCapture;
const ledgerAlly = { uid: 1, side: "ally", name: "Ally", short: "Ally", typeId: "ally", tier: 1 };
const ledgerEnemy = { uid: 2, side: "enemy", name: "Enemy", short: "Enemy", typeId: "enemy", tier: 1 };
const ledgerBattle = {
  elapsed: 1,
  allies: [ledgerAlly],
  enemies: [ledgerEnemy],
  ledger: ledgerCapture.createLedger([ledgerAlly], [ledgerEnemy]),
};
for (let index = 0; index < 5; index += 1) {
  ledgerCapture.recordDamage(ledgerBattle, ledgerAlly, ledgerEnemy, 3, 1, { status: true, maxEvents: 2 });
  ledgerCapture.recordDamage(ledgerBattle, ledgerEnemy, ledgerAlly, 2, 2, { maxEvents: 2 });
}
const ledgerSummary = ledgerCapture.summarize(ledgerBattle, { won: true, heartDamage: 0 });
assert.equal(ledgerSummary.events.length, 2, "combat event display history should stay bounded");
assert.equal(ledgerSummary.ally.statusDamageDealt, 20, "status totals should survive event-history eviction");
assert.equal(ledgerSummary.ally.shieldAbsorbed, 10, "shield totals should survive event-history eviction");

const rewards = context.FoodAnimalsRewardRuntime;
const rewardState = { gold: 90, freeRolls: 0 };
assert.equal(rewards.claimReward(rewardState, { type: "arenaPurse", amount: 20, freeRolls: 1 }, { maxGold: 100 }).claimed, true);
assert.deepEqual(rewardState, { gold: 100, freeRolls: 1 }, "arena purse should cap gold and add free roll");
assert.equal(rewards.rewardKey({ type: "copy", typeId: "toast_tortoise" }), "copy:toast_tortoise");
const fullRewardState = { gold: 5, freeRolls: 0 };
const fullRewardResult = rewards.claimReward(
  fullRewardState,
  { type: "item", itemId: "sunny_side_egg", tier: 1 },
  {
    fallbackGold: 15,
    makeItem: () => ({ kind: "item", type: "topping" }),
    maxGold: 100,
    moveItemToBench: () => false,
  },
);
assert.equal(fullRewardResult.fallback.reason, "storageFull", "full item storage should report fallback reason");
assert.equal(fullRewardResult.fallback.goldAdded, 15, "full item storage should convert reward to fallback gold");
assert.equal(fullRewardState.gold, 20, "fallback gold should be applied to state");

const enemy = context.FoodAnimalsEnemyTeamRuntime;
assert.equal(enemy.stochasticRound(2.75, () => 0.7), 3, "stochastic round should round up by fractional chance");
assert.equal(enemy.stochasticRound(2.75, () => 0.9), 2, "stochastic round should round down above fractional chance");
assert.equal(
  enemy.weightedChoice([{ id: "a", w: 1 }, { id: "b", w: 3 }], (entry) => entry.w, () => 0.99).id,
  "b",
  "weighted choice should pick late weighted entries",
);
assert.equal(enemy.enemyTierForPlan({ targetExtraTier: 2, tier3Chance: 0.4, tier4Chance: 0.1 }, () => 0.05), 4);
assert.equal(enemy.enemyTierForPlan({ targetExtraTier: 2, tier3Chance: 0.4, tier4Chance: 0.1 }, () => 0.3), 3);

const ability = context.FoodAnimalsBattleAbilityRuntime;
const unit = { slot: 4, ability: "execute" };
const foes = [{ slot: 0, hp: 20, maxHp: 30 }, { slot: 2, hp: 5, maxHp: 30 }];
assert.equal(ability.chooseTarget(unit, foes).slot, 2, "execute should target weakest enemy");
assert.equal(ability.attackClockMultiplier({ haste: { pct: 0.2 }, attackSlow: { pct: 0.1 } }), 1.08);
const decoyOwner = { uid: 10, col: 2, row: 2, x: 436, y: 486, dead: false };
const decoyUnit = { uid: 11, col: 2, row: 2, x: 464, y: 514, dead: false, decoySourceUid: 10 };
const diagonalAttacker = { uid: 20, col: 2, row: 0, x: 588, y: 266, ability: "basic" };
assert.equal(
  ability.chooseTarget(diagonalAttacker, [decoyOwner, decoyUnit]).uid,
  11,
  "decoy should intercept attacks targeting its owner even from diagonal rows",
);
const nearbyTank = { uid: 12, col: 2, row: 0, x: 436, y: 266, dead: false };
assert.equal(
  ability.chooseTarget(diagonalAttacker, [nearbyTank, decoyOwner, decoyUnit]).uid,
  12,
  "decoy should not taunt attackers away from a closer unrelated frontline unit",
);

const battleItem = context.FoodAnimalsBattleItemRuntime;
assert.equal(battleItem.adjacent({ slot: 4 }, { slot: 5 }), true, "side-by-side slots should be adjacent");
assert.equal(battleItem.selfHealAmount({ maxHp: 100, item: { selfHealPct: 0.12 } }), 12);
const crossFoes = [
  { uid: 1, col: 0, row: 0, dead: false },
  { uid: 2, col: 2, row: 0, dead: false },
  { uid: 3, col: 2, row: 1, dead: false },
  { uid: 4, col: 2, row: 2, dead: false },
];
assert.deepEqual(
  battleItem.crossSideSplashTargets({ uid: 99, col: 0, row: 0 }, crossFoes).map((entry) => entry.uid),
  [2, 3],
  "cross-side splash should hit frontmost enemy column in adjacent rows, not enemy backline",
);
assert.deepEqual(
  battleItem.crossSideSplashTargets({ uid: 99, col: 2, row: 0 }, [{ uid: 4, col: 2, row: 2, dead: false }]).map((entry) => entry.uid),
  [4],
  "cross-side splash should fall back to nearest frontmost enemy when no row is adjacent",
);

const statusRuntime = context.FoodAnimalsStatusRuntime;
const burnTarget = { uid: 1, hp: 50, dead: false, burn: null };
statusRuntime.applyBurn(burnTarget, { remaining: 3, damage: 10, source: { uid: 2 } });
assert.equal(JSON.stringify(burnTarget.burn), JSON.stringify({ remaining: 3, tick: 1, damage: 10, source: { uid: 2 } }));
burnTarget.burn.tick = 0.2;
statusRuntime.applyBurn(burnTarget, { remaining: 2, damage: 4, source: { uid: 3 } });
assert.equal(burnTarget.burn.tick, 0.2, "reapplying burn must preserve existing tick countdown");
assert.equal(burnTarget.burn.remaining, 3, "shorter burn must not truncate remaining duration");
assert.equal(burnTarget.burn.damage, 10, "weaker burn must not overwrite stronger burn damage");
assert.equal(burnTarget.burn.source.uid, 2, "weaker burn must keep stronger burn source");
statusRuntime.applyBurn(burnTarget, { remaining: 4.5, damage: 14, source: { uid: 4 } });
assert.equal(burnTarget.burn.tick, 0.2, "stronger burn must still preserve existing tick countdown");
assert.equal(burnTarget.burn.remaining, 4.5);
assert.equal(burnTarget.burn.damage, 14);
assert.equal(burnTarget.burn.source.uid, 4);
const deadBurnTarget = { uid: 9, hp: 0, dead: true, burn: null };
assert.equal(statusRuntime.applyBurn(deadBurnTarget, { remaining: 3, damage: 10, source: { uid: 2 } }), null);

const mergeRuntime = context.FoodAnimalsMergeRuntime;
const ownedFox = { area: "board", index: 0, unit: { typeId: "fortune_cookie_fox", tier: 2, item: null } };
const incomingFox = { typeId: "fortune_cookie_fox", tier: 2 };
assert.equal(
  mergeRuntime.unitRefsWithIncoming(incomingFox, ownedFox.unit, [ownedFox], "board", 0, 4, () => 0).length,
  0,
  "1 owned + 1 incoming without phantom copy must not merge",
);
assert.equal(
  mergeRuntime.unitRefsWithIncoming(incomingFox, ownedFox.unit, [ownedFox], "board", 0, 4, () => 1).length,
  1,
  "1 owned + 1 incoming Fortune Cookie Fox with phantom copy must merge directly",
);

const traitArenaRuntime = context.FoodAnimalsTraitArenaRuntime;
const sweetUnit = { traits: ["sweet"], family: "pastry" };
const streetUnit = { traits: ["street_food"], family: "snack" };
assert.equal(
  traitArenaRuntime.supportMultiplier({ id: "sunny_breakfast_patio" }, sweetUnit),
  0.94,
  "Sunny Breakfast Patio should soften Sweet support",
);
assert.equal(
  traitArenaRuntime.supportMultiplier({ id: "spice_bazaar" }, sweetUnit),
  1,
  "Spice Bazaar should not apply Sunny Breakfast Patio's Sweet support penalty",
);
assert.equal(
  traitArenaRuntime.statusDurationBonus({ id: "spice_bazaar" }, streetUnit),
  0.16,
  "Spice Bazaar should extend Street Food status duration",
);

const codexCanvas = context.FoodAnimalsCodexCanvas;
const toppingsLayout = codexCanvas.listLayout({
  list: { x: 40, y: 120, w: 460, h: 444 },
  filterHeight: 53,
  tabId: "toppings",
});
assert.ok(toppingsLayout.rows * toppingsLayout.cols >= 62, "Codex Toppings grid must fit all 62 toppings");
assert.ok(codexCanvas.entryRect(61, toppingsLayout), "62nd topping entry must have a clickable rect");

const ledgerCanvas = context.FoodAnimalsCombatLedgerCanvas;
for (const count of [21, 30]) {
  const unitList = Array.from({ length: count }, (_, index) => ({ uid: index === 0 ? "all" : index, side: index % 2 ? "ally" : "enemy" }));
  const rects = ledgerCanvas.reviewRects({
    panel: { x: 40, y: 50, w: 944, h: 520 },
    units: unitList,
    filters: [],
  });
  assert.equal(rects.units.length, count);
  for (let i = 0; i < rects.units.length; i += 1) {
    const a = rects.units[i].rect;
    for (let j = i + 1; j < rects.units.length; j += 1) {
      const b = rects.units[j].rect;
      const overlaps = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
      assert.equal(overlaps, false, `ledger participant tabs ${i} and ${j} must not overlap for ${count} units`);
    }
  }
}

const fieldGuide = context.FoodAnimalsFieldGuideRuntime;
const guideView = { zoom: 2, panX: 0, panY: 0 };
assert.equal(
  fieldGuide.zoomView(guideView, { left: 0, right: 200, top: 0, bottom: 200, width: 200, height: 200 }, 0, 100, 100).changed,
  false,
  "horizontal trackpad scroll (deltaY === 0) must not zoom the Field Guide out",
);
assert.equal(guideView.zoom, 2);

const audioListeners = [];
let rejectFirstPlay = null;
let resolveSecondPlay = null;
let playAttempt = 0;
class MockAudio {
  constructor(src) {
    this.src = src;
    this.paused = true;
    this.volume = 1;
    this.currentTime = 0;
  }
  pause() { this.paused = true; }
  load() {}
  removeAttribute(name) { if (name === "src") this.src = ""; }
  play() {
    playAttempt += 1;
    if (playAttempt === 1) {
      return new Promise((_resolve, reject) => { rejectFirstPlay = reject; });
    }
    this.paused = false;
    return new Promise((resolve) => { resolveSecondPlay = resolve; });
  }
}
const audioCtx = loadBrowserScripts(
  repoRoot,
  ["src/audio-runtime.js"],
  createBrowserLikeContext({
    Audio: MockAudio,
    document: {
      hidden: false,
      hasFocus: () => true,
      addEventListener: (type, fn) => audioListeners.push(["doc", type, fn]),
      removeEventListener: (type, fn) => {
        const idx = audioListeners.findIndex((entry) => entry[0] === "doc" && entry[1] === type && entry[2] === fn);
        if (idx >= 0) audioListeners.splice(idx, 1);
      },
    },
    addEventListener: (type, fn) => audioListeners.push(["win", type, fn]),
    removeEventListener: (type, fn) => {
      const idx = audioListeners.findIndex((entry) => entry[0] === "win" && entry[1] === type && entry[2] === fn);
      if (idx >= 0) audioListeners.splice(idx, 1);
    },
  }),
).FoodAnimalsAudioRuntime;
const musicRuntime = { armed: true, audio: null, playPromise: null, blocked: false };
audioCtx.syncMusic(musicRuntime, { track: { id: "a", src: "a.mp3" }, volume: 0.5 });
audioCtx.syncMusic(musicRuntime, { track: { id: "b", src: "b.mp3" }, volume: 0.5 });
rejectFirstPlay(Object.assign(new Error("aborted"), { name: "AbortError" }));
await Promise.resolve();
await Promise.resolve();
assert.equal(musicRuntime.blocked, false, "superseded aborted play() must not mark the new track blocked");
assert.ok(musicRuntime.playPromise, "superseded aborted play() must not clear the new track's playPromise");
resolveSecondPlay();
await Promise.resolve();
assert.equal(musicRuntime.playPromise, null);
audioCtx.release(musicRuntime);
assert.equal(audioListeners.length, 0, "release() must unregister all window/document audio listeners");
const sfxAudio = new MockAudio("sfx.mp3");
sfxAudio.paused = false;
const sfxOnlyRuntime = { armed: true, pools: new Map([["sfx.mp3", [sfxAudio]]]) };
assert.equal(audioCtx.pauseForHiddenTab(sfxOnlyRuntime, true), true, "pauseForHiddenTab must pause SFX-only runtimes");
audioCtx.release(sfxOnlyRuntime);

const shopTx = context.FoodAnimalsShopTransactionRuntime;
const purchaseState = { phase: "prep", gold: 10 };
assert.equal(
  JSON.stringify(shopTx.purchaseFailure(purchaseState, 12, { needMessage: "Need coins" })),
  JSON.stringify({ ok: false, message: "Need coins", sfx: "invalid" }),
);

const particles = context.FoodAnimalsParticleRuntime.createBurst(
  { x: 10, y: 20 },
  "#fff",
  { count: 2, speedMin: 10, speedMax: 10, lifeMin: 1, lifeMax: 1 },
  {},
  sequenceRandom([0, 0.25, 0.5, 0.75, 0.9, 0.1]),
);
assert.equal(particles.length, 2, "particle burst should create requested count");
assert.equal(particles[0].x, 10);
assert.equal(particles[0].y, 22.5);

const resultRuntime = context.FoodAnimalsResultRuntime;
assert.equal(
  resultRuntime.shouldReturnToMenuAfterResult({ phase: "result", hearts: 0, realityBroken: false }),
  true,
  "cozy game-over result should return to menu",
);
assert.equal(
  resultRuntime.shouldReturnToMenuAfterResult({ phase: "result", hearts: 0, realityBroken: true }),
  false,
  "horror game-over result should stay in game flow",
);
assert.equal(resultRuntime.rebootTransitionNavigatesToMenu({ source: "defeat" }), true);
assert.equal(resultRuntime.shopReturnTransitionNavigatesToMenu({ source: "cozyDefeatReturn" }), true);
assert.equal(
  JSON.stringify(resultRuntime.battleResultTitle(
    { gameOver: true, horror: false, won: false },
    { cozyRunOver: "cozy-run-over", realityRunOver: "system-down" },
  )),
  JSON.stringify({ src: "cozy-run-over", fallback: "RUN OVER" }),
);

// Phase 4 regressions: status helpers, enemy budget/tier gates, snapshot validation, and M24/M25 guards.
const timedTarget = { dead: false };
statusRuntime.setTimedPctStatus(timedTarget, "haste", 0.25, 4);
statusRuntime.setTimedPctStatus(timedTarget, "haste", 0.1, 2);
assert.equal(JSON.stringify(timedTarget.haste), JSON.stringify({ remaining: 4, pct: 0.25 }), "weaker haste must not downgrade stronger haste");
statusRuntime.setTimedRemaining(timedTarget, "slowed", 3);
statusRuntime.setTimedRemaining(timedTarget, "slowed", 1);
assert.equal(timedTarget.slowed.remaining, 3, "shorter slow must not shorten existing slow");
statusRuntime.setTimedMark(timedTarget, { sourceUid: 1, remaining: 4, damagePct: 0.2 });
statusRuntime.setTimedMark(timedTarget, { sourceUid: 2, remaining: 2, damagePct: 0.1 });
assert.equal(JSON.stringify(timedTarget.mark), JSON.stringify({ sourceUid: 1, remaining: 4, damagePct: 0.2 }));
statusRuntime.setTimedAntiSupport(timedTarget, { remaining: 3, reductionPct: 0.3 });
statusRuntime.setTimedAntiSupport(timedTarget, { remaining: 5, reductionPct: 0.15 });
assert.equal(JSON.stringify(timedTarget.antiSupport), JSON.stringify({ remaining: 5, reductionPct: 0.3 }));

assert.equal(enemy.enemyEconomyTierWeight(3, { tier3Chance: 0, storyRewardPressure: 0.8 }), 0, "tier 3 weight must stay 0 when tier3Chance is 0");
assert.equal(enemy.enemyEconomyTierWeight(4, { tier4Chance: 0, storyRewardPressure: 0.8 }), 0, "tier 4 weight must stay 0 when tier4Chance is 0");
assert.ok(enemy.enemyEconomyTierWeight(3, { tier3Chance: 0.05 }) > 0);
const reserved = enemy.reserveEnemySupportBudgets(200, { round: 6 });
assert.ok(reserved.toppingReserve > 0 && reserved.drinkReserve > 0 && reserved.upgradeBudget + reserved.toppingReserve + reserved.drinkReserve === 200);

const validSnapState = {
  phase: "prep",
  round: 1,
  gold: 10,
  hearts: 10,
  shopLevel: 1,
  board: Array(9).fill(null),
  bench: Array(8).fill(null),
  itemBench: Array(8).fill(null),
  drinks: Array(6).fill(null),
  shop: Array(8).fill(null),
  shopFrozen: Array(8).fill(false),
  shopSales: Array(8).fill(false),
  shopUnlocked: Array(8).fill(true),
  seenStoryMilestones: [],
};
const limits = { boardLength: 9, benchLength: 8, itemBenchLength: 8, drinkLength: 6, shopLength: 8 };
assert.equal(runStorage.isValidSnapshotState(validSnapState, limits), true);
assert.equal(runStorage.isValidSnapshotState({ ...validSnapState, phase: "battle" }, limits), false, "phase:battle snapshot must be rejected");
assert.equal(runStorage.isValidSnapshotState({ ...validSnapState, shop: Array(4).fill(null) }, limits), false, "mismatched shop length must be rejected");
assert.equal(runStorage.maxUidInValue({ a: [{ uid: 4 }, { nested: { uid: 19 } }] }), 19);

assert.equal(context.FoodAnimalsRouteHarness.routeElapsed("?elapsed="), null, "empty elapsed param must return null");
assert.equal(context.FoodAnimalsRouteHarness.routeElapsed("?elapsed=2.5"), 2.5);

const festUnit = { traits: ["street_food"], col: 2, arenaFestivalHits: 0 };
const festTarget = { traits: ["sweet"], col: 2 };
assert.ok(traitArenaRuntime.damageMultiplier({ id: "street_festival" }, festUnit, festTarget, { frontCol: 2, backCol: 0 }) > 1);
assert.equal(festUnit.arenaFestivalHits, 0, "pure damageMultiplier call must not mutate arenaFestivalHits");
traitArenaRuntime.damageMultiplier({ id: "street_festival" }, festUnit, festTarget, { frontCol: 2, backCol: 0, consumeHits: true });
assert.equal(festUnit.arenaFestivalHits, 1, "consumeHits:true must increment arenaFestivalHits");

const nanRng = context.FoodAnimalsRngRuntime.createState("seed-check", 0);
nanRng.calls = Number.NaN;
const r1 = context.FoodAnimalsRngRuntime.next(nanRng);
const r2 = context.FoodAnimalsRngRuntime.next(nanRng);
assert.ok(Number.isFinite(r1) && Number.isFinite(r2) && nanRng.calls === 2, "NaN rng calls must recover cleanly");

const audioSettings = context.FoodAnimalsAudioSettings;
assert.equal(audioSettings.clampSetting(null, 0, 10, 7), 7, "null setting must fall back");
assert.equal(audioSettings.clampSetting("", 0, 10, 7), 7, "empty string setting must fall back");
assert.equal(audioSettings.clampSetting(0, 0, 10, 7), 0, "explicit 0 setting must be kept");

const freeRollDecision = shopFlow.rerollDecision({ phase: "prep", gold: 0, cost: 20, freeRolls: 1 });
assert.equal(freeRollDecision.ok, true, "freeRolls > 0 must succeed even when gold < cost");
assert.equal(freeRollDecision.consumeFreeRoll, true);

const zeroDurFrame = battleCanvas.projectileFrame({ x: 0, y: 0 }, { x: 100, y: 0 }, 0, 0);
assert.ok(Number.isFinite(zeroDurFrame.x) && Number.isFinite(zeroDurFrame.y), "zero duration projectileFrame must not return NaN");
const zeroDurPulse = battleCanvas.drinkPulseMotion({ drinkPulseAnimStart: 0 }, { elapsed: 1 }, { duration: 0, hopPixels: 8 });
assert.equal(JSON.stringify(zeroDurPulse), JSON.stringify({ y: 0, scaleX: 1, scaleY: 1 }));
const customArcTrail = battleCanvas.projectileTrailFrame({ x: 0, y: 100 }, { x: 100, y: 100 }, 0.6, 0, 4, 0, false, 120);
const defaultArcTrail = battleCanvas.projectileTrailFrame({ x: 0, y: 100 }, { x: 100, y: 100 }, 0.6, 0, 4, 0, false, 56);
assert.ok(customArcTrail.y < defaultArcTrail.y, "projectileTrailFrame must honor custom arcHeight");

const narrowChips = context.FoodAnimalsCardCanvas.traitChipLayout(["breakfast", "street_food"], 0, 0, 44, {
  fitRow: true,
  minWidth: 28,
  measure: () => 30,
});
assert.equal(narrowChips.chips.length, 2, "fitRow must keep scaled chips instead of dropping them below minWidth");

const drawnLines = [];
const fakeTextCtx = { font: "12px Inter", fillStyle: "#000", measureText: (s) => ({ width: s.length * 10 }), fillText: (s) => drawnLines.push(s) };
assert.equal(context.FoodAnimalsCanvasText.drawLimited(fakeTextCtx, "hello world", 0, 0, 100, 12, 0), 0, "maxLines <= 0 must draw 0 lines");
const fittedCalls = [];
context.FoodAnimalsCanvasText.drawLimited(fakeTextCtx, "supercalifragilistic", 0, 0, 50, 12, 2, {
  fitText: (v) => fittedCalls.push(v),
});
assert.equal(fittedCalls.length, 1, "oversized single word must be routed through fitText");

const breadstickLv1 = catalog.makeItemData({ id: "breadstick_dummy", firstHitRedirect: true, firstHitRedirectRechargeAt: 12 }, 1, 1, { scaling: { 1: 1, 2: 1.5, 3: 2.15 } });
const breadstickLv3 = catalog.makeItemData({ id: "breadstick_dummy", firstHitRedirect: true, firstHitRedirectRechargeAt: 12 }, 3, 2, { scaling: { 1: 1, 2: 1.5, 3: 2.15 } });
assert.ok(breadstickLv3.firstHitRedirectRechargeAt < breadstickLv1.firstHitRedirectRechargeAt, "breadstick_dummy recharge must scale down at higher tiers");
const clampedUnit = catalog.makeUnitData({ id: "x", name: "X", hp: 0, atk: 0, forms: [{ name: "X1", short: "X1" }] }, 99, 1, { tierScaling: [{ hp: 1, atk: 1, ability: 1, speed: 1 }, { hp: 1, atk: 1, ability: 1, speed: 1 }] });
assert.equal(clampedUnit.tier, 1);
assert.ok(clampedUnit.maxHp >= 1 && clampedUnit.atk >= 1);

const uninitRewardState = { gold: 0 };
context.FoodAnimalsRewardRuntime.claimReward(uninitRewardState, { type: "freeRolls", amount: 2 });
assert.equal(uninitRewardState.freeRolls, 2, "freeRolls claim on uninitialized state must not produce NaN");

const copyApi = context.FoodAnimalsCopyPresentation?.create
  ? context.FoodAnimalsCopyPresentation.create({
      COPY_THEMES: { cozy: {}, horror: {} },
      HORROR_ARENA_COLORS: {},
      realityBroken: () => false,
      isUnit: () => false,
      isDrink: () => false,
      isItem: () => false,
      isCatalogLine: () => false,
    })
  : null;
if (copyApi) {
  assert.equal(copyApi.copyLookup("toString"), undefined, "copyLookup must ignore prototype properties");
  assert.equal(copyApi.themedArena(null), null, "themedArena(null) must not throw");
}

// Round 2 regression assertions: save validation, merge consumption, decoys, options, audio, ledger.
{
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, board: [{}, ...Array(8).fill(null)] }, limits),
  false,
  "empty object unit slot must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState(
    {
      ...validSnapState,
      board: [{ uid: 5, typeId: "toast_tortoise", tier: 1 }, { uid: 5, typeId: "sushi_seal", tier: 1 }, ...Array(7).fill(null)],
    },
    limits,
  ),
  false,
  "duplicate uid across slots must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, activeStory: { id: "level2", beats: [] } }, limits),
  false,
  "activeStory with empty beats must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, phase: "result", hearts: 5, rewardChoices: [] }, limits),
  false,
  "result phase with hearts > 0 and no rewards/ending/transition must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, shopReturnStaticTransition: { elapsed: Number.NaN, duration: 1 } }, limits),
  false,
  "transition with NaN elapsed must be rejected",
);

const r2MergeRuntime = context.FoodAnimalsMergeRuntime;
assert.equal(
  r2MergeRuntime.mergeItemIsConsumed({ area: "board", unit: { item: { id: "cookie_crumb", mergeProgressBonus: 1 } } }),
  false,
  "board-equipped cookie_crumb contributes 0 merge progress and must not be consumed",
);
assert.equal(
  r2MergeRuntime.mergeItemIsConsumed({ area: "bench", unit: { item: { id: "cookie_crumb", mergeProgressBonus: 1 } } }),
  true,
  "bench-equipped cookie_crumb contributes merge progress and is consumed",
);

const r2AbilityRuntime = context.FoodAnimalsBattleAbilityRuntime;
const ownerTarget = { uid: 10, hp: 10, maxHp: 100, col: 0, x: 100, y: 100, dead: false };
const decoyGuard = { uid: 11, hp: 50, maxHp: 50, col: 0, x: 120, y: 120, dead: false, isDecoy: true, decoySourceUid: 10 };
const execAttacker = { uid: 1, ability: "execute", col: 2, x: 0, y: 100 };
assert.equal(
  r2AbilityRuntime.chooseTarget(execAttacker, [ownerTarget, decoyGuard]).uid,
  11,
  "execute targeting must respect owner's living guardian decoy",
);
assert.equal(
  r2AbilityRuntime.weakest([ownerTarget, { ...decoyGuard, hp: 1, maxHp: 100 }]).uid,
  10,
  "weakest() must prefer real living allies over decoys",
);
assert.equal(
  r2AbilityRuntime.lowestShieldedAlly([{ ...ownerTarget, shield: 10 }, { ...decoyGuard, shield: 0 }]).uid,
  10,
  "lowestShieldedAlly() must prefer real living allies over decoys",
);

const optionsCtx = loadBrowserScripts(repoRoot, ["src/options-menu-runtime.js"], createBrowserLikeContext()).FoodAnimalsOptionsMenuRuntime;
assert.equal(optionsCtx.canOpen({ phase: "prep", level10RevealCutscene: { id: "x" } }), false, "options must not open during level10RevealCutscene");
assert.equal(optionsCtx.canOpen({ phase: "prep", finalTabsStoryTransition: { elapsed: 0 } }), false, "options must not open during finalTabsStoryTransition");
assert.equal(optionsCtx.canOpen({ phase: "prep", menuRebootTransition: { elapsed: 0 } }), false, "options must not open during menuRebootTransition");
const optState = { optionsMenu: { open: false, selected: "exit", dragSlider: "music", exitWithoutSaveReady: true } };
optionsCtx.open(optState);
assert.equal(optState.optionsMenu.exitWithoutSaveReady, false, "open() must clear exitWithoutSaveReady");
optState.optionsMenu.exitWithoutSaveReady = true;
optionsCtx.close(optState);
assert.equal(optState.optionsMenu.exitWithoutSaveReady, false, "close() must clear exitWithoutSaveReady");

const muteTestRuntime = { armed: true, audio: new MockAudio("m.mp3"), playPromise: Promise.resolve(), blocked: false };
audioCtx.pauseAll(muteTestRuntime);
assert.equal(muteTestRuntime.playPromise, null, "pauseAll() must clear playPromise");
muteTestRuntime.playPromise = Promise.resolve();
audioCtx.syncMusic(muteTestRuntime, { audio: muteTestRuntime.audio, volume: 0 });
assert.equal(muteTestRuntime.playPromise, null, "syncMusic() mute path must clear playPromise");
audioCtx.release(muteTestRuntime);

const largeLedgerUnits = Array.from({ length: 50 }, (_, index) => ({ uid: index === 0 ? "all" : index, side: index % 2 ? "ally" : "enemy" }));
const largeLedgerRects = ledgerCanvas.reviewRects({
  panel: { x: 40, y: 50, w: 944, h: 520 },
  units: largeLedgerUnits,
  filters: [],
});
assert.equal(largeLedgerRects.units.length, 50);
assert.ok(largeLedgerRects.maxParticipantScroll > 0, "50 participants must enable scrollable participantsViewport");
assert.ok(largeLedgerRects.units.every((entry) => entry.rect.h >= 12), "scrollable participant tabs must maintain readable height");

const ledgerRuntimeCtx = loadBrowserScripts(repoRoot, ["src/combat-ledger-runtime.js"], createBrowserLikeContext()).FoodAnimalsCombatLedgerRuntime;
const legacyLedgerStats = ledgerRuntimeCtx.teamStats({
  result: "win",
  duration: 5,
  units: [
    { uid: 1, side: "ally" },
    { uid: 2, side: "enemy" },
  ],
  ally: { damageDealt: 10, damageTaken: 0, healingReceived: 0, shieldingReceived: 0, kos: 0, losses: 0 },
  events: [
    { type: "damage", kind: "status", sourceUid: 1, targetUid: 1, amount: 99 },
    { type: "damage", kind: "status", sourceUid: 1, targetUid: 2, amount: 15 },
  ],
});
assert.equal(legacyLedgerStats.statusDamage, 15, "legacy statusDamage fallback must exclude non-hostile self-damage");

for (const [entry, names] of Object.entries(runtimeEntryGroups)) {
  const fileName = runtimeBundleFiles[entry];
  const bundleCode = fs.readFileSync(path.join(repoRoot, "dist", fileName), "utf8");
  const mapFileName = `${fileName}.map`;
  const mapRaw = fs.readFileSync(path.join(repoRoot, "dist", mapFileName), "utf8");
  const expectedMapVersion = `h-${crypto.createHash("sha256").update(mapRaw).digest("hex").slice(0, 12)}`;
  assert.ok(
    bundleCode.trimEnd().endsWith(`//# sourceMappingURL=${mapFileName}?v=${expectedMapVersion}`),
    `${fileName} must reference cache-busted external sourcemap ${mapFileName}?v=${expectedMapVersion}`,
  );
  const parsedMap = JSON.parse(mapRaw);
  assert.equal(parsedMap.version, 3, `${mapFileName} must be a Source Map v3 file`);
  assert.equal(parsedMap.file, fileName, `${mapFileName} file field must match ${fileName}`);
  assert.deepEqual(
    parsedMap.sources,
    names.map((name) => `../src/${name}.js`),
    `${mapFileName} sources must map 1-to-1 to runtimeEntryGroups.${entry}`,
  );
  assert.equal(parsedMap.sourcesContent?.length, names.length, `${mapFileName} must embed sourcesContent for every source file`);
  assert.ok(typeof parsedMap.mappings === "string" && parsedMap.mappings.length > 0, `${mapFileName} must contain VLQ mappings`);
}

// Verify exact VLQ line/file accuracy on the minified game bundle sourcemap.
const gameBundleLines = fs.readFileSync(path.join(repoRoot, "dist", runtimeBundleFiles.game), "utf8").split("\n");
const gameMap = JSON.parse(fs.readFileSync(path.join(repoRoot, "dist", `${runtimeBundleFiles.game}.map`), "utf8"));
const vlqChars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const vlqDecodeMap = Object.fromEntries([...vlqChars].map((ch, idx) => [ch, idx]));
const decodeVlq = (seg) => {
  const out = [];
  let i = 0;
  while (i < seg.length) {
    let result = 0;
    let shift = 0;
    let cont = true;
    while (cont) {
      const digit = vlqDecodeMap[seg[i++]];
      cont = (digit & 32) !== 0;
      result += (digit & 31) << shift;
      shift += 5;
    }
    out.push(result & 1 ? -(result >> 1) : result >> 1);
  }
  return out;
};
const probeText = "Command lattice severed. Nursery sector unlocked.";
const genLineIdx = gameBundleLines.findIndex((line) => line.includes(probeText));
assert.ok(genLineIdx >= 0, "game.bundle.js should contain probe string");
const genCol = gameBundleLines[genLineIdx].indexOf(probeText);
const mapLines = gameMap.mappings.split(";");
let mapSrc = 0;
let mapOrigLine = 0;
let mapOrigCol = 0;
let mappedPos = null;
for (let li = 0; li <= genLineIdx; li += 1) {
  let gCol = 0;
  for (const seg of (mapLines[li] || "").split(",")) {
    if (!seg) continue;
    const fields = decodeVlq(seg);
    gCol += fields[0];
    if (fields.length >= 4) {
      mapSrc += fields[1];
      mapOrigLine += fields[2];
      mapOrigCol += fields[3];
    }
    if (li === genLineIdx && gCol <= genCol) {
      mappedPos = { source: gameMap.sources[mapSrc], line: mapOrigLine + 1, col: mapOrigCol };
    }
  }
}
assert.ok(mappedPos, "sourcemap must resolve probe string position");
assert.equal(mappedPos.source, "../src/game.js", "sourcemap must map probe string back to ../src/game.js");
const mappedSourceLine = gameMap.sourcesContent[gameMap.sources.indexOf(mappedPos.source)].split("\n")[mappedPos.line - 1] || "";
assert.ok(
  mappedSourceLine.includes("Command lattice severed"),
  `sourcemap line ${mappedPos.line} in ${mappedPos.source} must match original source line (got: ${mappedSourceLine.trim()})`,
);

// Round 3 regression assertions: save transitions/result guards, cookie_crumb consumption,
// decoy cross-row targeting & ledger exclusion, fitComplete overflow, short trait chips,
// Codex layout bounds, ledger scrollbar thumb, and audio pauseForHiddenTab semantics.
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, shopReturnStaticTransition: {} }, limits),
  false,
  "transition missing duration must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, rebootTransition: { elapsed: 0, duration: 2 } }, limits),
  false,
  "rebootTransition missing resetAt must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, finalVictoryTransition: { elapsed: 0, duration: 3 } }, limits),
  false,
  "finalVictoryTransition missing resetAt must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, level10RevealCutscene: { elapsed: 0 } }, limits),
  false,
  "level10RevealCutscene missing total must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, phase: "result", hearts: 5, rewardChoices: [], endingPending: true }, limits),
  false,
  "bare endingPending:true result without activeStory or final transition must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({
    ...validSnapState,
    phase: "result",
    hearts: 5,
    rewardChoices: [],
    shopReturnStaticTransition: { elapsed: 0, duration: 2, source: "normalMenuReturn" },
  }, limits),
  false,
  "result with menu-returning shopReturnStaticTransition and no rewards must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({
    ...validSnapState,
    phase: "result",
    hearts: 5,
    rewardChoices: [],
    shopReturnStaticTransition: { elapsed: 0, duration: 2, source: "cozyRewardReturn" },
  }, limits),
  true,
  "result with advancing cozyRewardReturn transition must be accepted",
);

const crumbBoardA = { area: "board", index: 0, unit: { uid: 1 } };
const crumbBoardB = { area: "board", index: 1, unit: { uid: 2 } };
const crumbBenchA = { area: "bench", index: 0, unit: { uid: 3, item: { id: "cookie_crumb", mergeProgressBonus: 1 } } };
const crumbBenchB = { area: "bench", index: 1, unit: { uid: 4, item: { id: "cookie_crumb", mergeProgressBonus: 1 } } };
assert.equal(
  r2MergeRuntime.consumedMergeItemRefs([crumbBoardA, crumbBoardB, crumbBenchA], { incomingCount: 0, phantom: 0 }).size,
  0,
  "3 real copies must not consume benched cookie_crumb",
);
const twoBenchConsumed = r2MergeRuntime.consumedMergeItemRefs([crumbBenchA, crumbBenchB], { incomingCount: 0, phantom: 0 });
assert.equal(twoBenchConsumed.size, 1, "2 bench cookie_crumb copies must consume only 1 crumb");
assert.equal(twoBenchConsumed.has(crumbBenchB), true, "non-keeper crumb should be consumed first");

const row1Enemy = { uid: 20, col: 1, row: 1, x: 710, y: 316, dead: false };
const row0Owner = { uid: 21, col: 2, row: 0, x: 436, y: 194, dead: false };
const row0Decoy = { uid: 22, col: 2, row: 0, x: 466, y: 220, dead: false, isDecoy: true, decoySourceUid: 21 };
const row1Ally = { uid: 23, col: 2, row: 1, x: 436, y: 316, dead: false };
assert.equal(
  r2AbilityRuntime.chooseTarget(row1Enemy, [row0Owner, row0Decoy, row1Ally]).uid,
  23,
  "forward-offset row-0 decoy must not cross-row taunt row-1 attacker off row-1 ally",
);
const row0Enemy = { uid: 24, col: 1, row: 0, x: 710, y: 194, dead: false };
assert.equal(
  r2AbilityRuntime.chooseTarget(row0Enemy, [row0Owner, row0Decoy, row1Ally]).uid,
  22,
  "row-0 attacker aiming at row-0 owner must still be intercepted by owner's decoy",
);

const decoyBattle = {
  elapsed: 2.5,
  allies: [
    { uid: 1, side: "ally", name: "Toast", short: "Toast", typeId: "toast_tortoise", tier: 1, slot: 2, x: 400, y: 200, hp: 50, maxHp: 50, shield: 0, cooldown: 1, dead: false },
    { uid: 2, side: "ally", name: "Ginger Decoy", short: "Decoy", typeId: "gingerbread_golem", tier: 1, slot: 2, x: 430, y: 226, hp: 0, maxHp: 20, shield: 0, cooldown: 999, dead: true, isDecoy: true, decoySourceUid: 1 },
  ],
  enemies: [
    { uid: 3, side: "enemy", name: "Enemy", short: "Enemy", typeId: "taco_tiger", tier: 1, slot: 2, x: 600, y: 200, hp: 0, maxHp: 40, shield: 0, cooldown: 1, dead: true },
  ],
};
decoyBattle.ledger = context.FoodAnimalsCombatLedgerCapture.createLedger(decoyBattle.allies, decoyBattle.enemies);
context.FoodAnimalsCombatLedgerCapture.recordKo(decoyBattle, decoyBattle.enemies[0], decoyBattle.allies[1]);
context.FoodAnimalsCombatLedgerCapture.recordKo(decoyBattle, decoyBattle.allies[0], decoyBattle.enemies[0]);
const decoySummary = context.FoodAnimalsCombatLedgerCapture.summarize(decoyBattle, { won: true, heartDamage: 0 });
assert.equal(decoySummary.ally.losses, 0, "decoy defeat must not count as ally team loss");
assert.equal(decoySummary.enemy.kos, 0, "decoy defeat must not count as enemy KO");
assert.equal(decoySummary.ally.kos, 1, "real enemy defeat must still count as ally KO");

const fitFallbackCalls = [];
context.FoodAnimalsCanvasText.fitComplete(fakeTextCtx, "VeryLongHorrorUnitHeader", 0, 0, 40, "900 12px Inter, sans-serif", "#fff", {
  minPx: 8,
  fitText: (val) => fitFallbackCalls.push(val),
});
assert.equal(fitFallbackCalls.length, 1, "fitComplete must invoke fitText fallback when minPx still overflows maxWidth");

const shortChipLayout = context.FoodAnimalsCardCanvas.traitChipLayout(["bakery", "spicy", "sweet"], 0, 0, 72, {
  fitRow: true,
  fontSize: 5.5,
  minWidth: 22,
  gap: 2,
  textFor: () => "Shrapnel",
  shortTextFor: () => "SHP",
  measure: (text) => text.length * 4,
});
assert.equal(shortChipLayout.chips.length, 3);
assert.equal(shortChipLayout.chips[0].text, "SHP", "fitRow must switch to shortTextFor when full labels crush below 0.9x");

const codexCtx = loadBrowserScripts(repoRoot, ["src/codex-canvas.js"], createBrowserLikeContext()).FoodAnimalsCodexCanvas;
assert.ok(codexCtx.tabRect({ x: 60, y: 20, w: 904, h: 600 }, 0).w >= 112, "Codex tab width must fit Horror tab labels");
assert.ok(codexCtx.previewRect({ x: 100, y: 120, w: 400, h: 400 }).h <= 132, "Codex preview frame must leave clearance above ATK/HP metrics");

assert.ok(largeLedgerRects.participantScrollThumb, "scrollable ledger participants must expose interactive participantScrollThumb");

const hiddenTabRuntime = { armed: true, audio: new MockAudio("m.mp3"), playPromise: null, blocked: false };
hiddenTabRuntime.audio.paused = true;
assert.equal(audioCtx.pauseForHiddenTab(hiddenTabRuntime, true), true, "pauseForHiddenTab must return true while hidden even if audio was already paused by blur");
audioCtx.release(hiddenTabRuntime);

// Round 4 regression assertions: orphaned decoys, secondaryHit 3rd-attack charges,
// transition NaN/bounds validation, audio pending-play race, slot badge clearance, and fitComplete align.
const orphanedFrontDecoy = { uid: 30, col: 2, row: 0, x: 460, y: 200, hp: 20, maxHp: 20, dead: false, isDecoy: true, decoySourceUid: 999 };
const midRealFoe = { uid: 31, col: 1, row: 1, x: 400, y: 300, hp: 50, maxHp: 50, dead: false };
const frontAttacker = { uid: 32, ability: "front", col: 2, row: 0, x: 700, y: 200 };
assert.equal(
  r2AbilityRuntime.chooseTarget(frontAttacker, [orphanedFrontDecoy, midRealFoe]).uid,
  31,
  "orphaned front-column decoy must not hijack front targeting off real foes in behind columns",
);
const orphanedBackDecoy = { uid: 33, col: 0, row: 0, x: 300, y: 200, hp: 20, maxHp: 20, dead: false, isDecoy: true, itemDecoySourceUid: 998 };
const backAttacker = { uid: 34, ability: "back_row", col: 0, row: 0, x: 700, y: 200 };
assert.equal(
  r2AbilityRuntime.chooseTarget(backAttacker, [orphanedBackDecoy, midRealFoe]).uid,
  31,
  "orphaned back-column decoy must not hijack back_row targeting off real foes",
);
assert.equal(
  r2AbilityRuntime.weakestDamaged([
    { uid: 35, hp: 100, maxHp: 100, dead: false },
    { uid: 36, hp: 5, maxHp: 20, dead: false, isDecoy: true, decoySourceUid: 35 },
  ]),
  null,
  "weakestDamaged() must return null instead of falling back to a damaged decoy",
);

const r4ItemRuntime = context.FoodAnimalsBattleItemRuntime;
const splashTargets = r4ItemRuntime.crossSideSplashTargets(frontAttacker, [orphanedFrontDecoy, midRealFoe]);
assert.deepEqual(splashTargets.map((unit) => unit.uid), [31], "crossSideSplashTargets must ignore orphaned front decoy");
const piercePrimary = { uid: 37, col: 2, row: 1, dead: false };
const pierceOrphanDecoy = { uid: 38, col: 1, row: 1, dead: false, isDecoy: true, decoySourceUid: 997 };
const pierceRealBack = { uid: 39, col: 0, row: 1, dead: false };
assert.equal(
  r4ItemRuntime.pierceTarget(piercePrimary, [piercePrimary, pierceOrphanDecoy, pierceRealBack])?.uid,
  39,
  "pierceTarget must skip orphaned decoy in the row and hit real foe behind it",
);
const startSummary = r4ItemRuntime.startItemEffectSummary(
  { uid: 40, col: 1, row: 1, hp: 50, maxHp: 50, dead: false, item: { adjacentStartShieldPct: 0.1 } },
  [
    { uid: 40, col: 1, row: 1, hp: 50, maxHp: 50, dead: false },
    { uid: 41, col: 1, row: 1, hp: 20, maxHp: 20, dead: false, isDecoy: true, decoySourceUid: 40 },
  ],
);
assert.deepEqual(startSummary.adjacentAllies.map((unit) => unit.uid), [40], "startItemEffectSummary must exclude decoys from adjacentAllies");

const fest3Source = { traits: ["street_food"], col: 1, arenaFestivalHits: 2 };
const fest3Target = { traits: ["sweet"], col: 1 };
const fest3Primary = traitArenaRuntime.damageMultiplier({ id: "street_festival" }, fest3Source, fest3Target, { frontCol: 2, backCol: 0, consumeHits: true });
const fest3Secondary = traitArenaRuntime.damageMultiplier({ id: "street_festival" }, fest3Source, fest3Target, { frontCol: 2, backCol: 0, secondaryHit: true });
assert.equal(fest3Source.arenaFestivalHits, 3);
assert.equal(fest3Primary, 1.1, "3rd attack primary hit must get Street Festival bonus");
assert.equal(fest3Secondary, 1.1, "3rd attack secondaryHit must keep Street Festival bonus");
const fest4Primary = traitArenaRuntime.damageMultiplier({ id: "street_festival" }, fest3Source, fest3Target, { frontCol: 2, backCol: 0, consumeHits: true });
const fest4Secondary = traitArenaRuntime.damageMultiplier({ id: "street_festival" }, fest3Source, fest3Target, { frontCol: 2, backCol: 0, secondaryHit: true });
assert.equal(fest4Primary, 1, "4th attack primary hit must not get Street Festival bonus");
assert.equal(fest4Secondary, 1, "4th attack secondaryHit must not get Street Festival bonus");

const victoryRebootCtx = loadBrowserScripts(repoRoot, ["src/victory-reboot-runtime.js"], createBrowserLikeContext()).FoodAnimalsVictoryRebootRuntime;
const omittedElapsedTransition = { duration: 2, resetAt: 1 };
victoryRebootCtx.advanceTransition(omittedElapsedTransition, 0.5);
assert.equal(omittedElapsedTransition.elapsed, 0.5, "advanceTransition must default omitted elapsed to 0 instead of NaN");

assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, rebootTransition: { elapsed: 0, duration: 2, resetAt: 3 } }, limits),
  false,
  "rebootTransition with resetAt > duration must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, finalVictoryTransition: { elapsed: 0, duration: 3, holdDuration: 4, resetAt: 2 } }, limits),
  false,
  "finalVictoryTransition with holdDuration > duration must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, shopReturnStaticTransition: { elapsed: 0, duration: 2, navigated: true } }, limits),
  false,
  "transition with navigated:true must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, shopReturnStaticTransition: { elapsed: 0, duration: 2, switchAt: 3 } }, limits),
  false,
  "transition with switchAt > duration must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({
    ...validSnapState,
    phase: "result",
    hearts: 5,
    rewardChoices: [],
    shopReturnStaticTransition: { elapsed: 1, duration: 2, source: "cozyRewardReturn", screenChanged: true },
  }, limits),
  false,
  "result with already-switched shopReturnStaticTransition and no rewards must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({
    ...validSnapState,
    phase: "result",
    hearts: 5,
    rewardChoices: [],
    endingPending: true,
    activeStory: { id: "course2", beats: [{ text: "not ending" }] },
  }, limits),
  false,
  "result with endingPending and non-final activeStory must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({
    ...validSnapState,
    phase: "result",
    hearts: 5,
    rewardChoices: [],
    endingPending: true,
    activeStory: { id: "level20FinalTabs", beats: [{ text: "ending" }] },
  }, limits),
  true,
  "result with endingPending and level20FinalTabs activeStory must be accepted",
);
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, rewardChoices: [{}, {}, {}, {}] }, limits),
  false,
  "rewardChoices with more than 3 entries must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, activeStory: { id: "course2", beats: [null] } }, limits),
  false,
  "activeStory containing non-object beat must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, activeStory: { id: "course2", beats: [{ text: "ok" }], backgroundRanges: "bad" } }, limits),
  false,
  "activeStory with non-array backgroundRanges must be rejected",
);
assert.equal(
  runStorage.isValidSnapshotState({ ...validSnapState, board: [{ uid: Number.MAX_SAFE_INTEGER, typeId: "toast_tortoise", tier: 1 }, ...Array(8).fill(null)] }, limits),
  false,
  "uid at MAX_SAFE_INTEGER must be rejected to keep unitSeq headroom",
);

let resolveR4Play = null;
class DeferredMockAudio {
  constructor(src) {
    this.src = src;
    this.paused = true;
    this.volume = 1;
    this.currentTime = 0;
  }
  pause() { this.paused = true; }
  load() {}
  removeAttribute(name) { if (name === "src") this.src = ""; }
  play() {
    this.paused = false;
    return new Promise((resolve) => { resolveR4Play = resolve; });
  }
}
const r4AudioCtx = loadBrowserScripts(
  repoRoot,
  ["src/audio-runtime.js"],
  createBrowserLikeContext({
    Audio: DeferredMockAudio,
    document: { hidden: false, hasFocus: () => true, addEventListener: () => {}, removeEventListener: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
  }),
).FoodAnimalsAudioRuntime;
const r4MusicRuntime = { armed: true, audio: null, playPromise: null, blocked: false };
r4AudioCtx.syncMusic(r4MusicRuntime, { track: { id: "c", src: "c.mp3" }, volume: 0.5, enabled: true });
r4AudioCtx.pauseAll(r4MusicRuntime);
r4MusicRuntime.audio.paused = false;
resolveR4Play();
await Promise.resolve();
await Promise.resolve();
assert.equal(r4MusicRuntime.audio.paused, true, "superseded pending play() after pauseAll() must pause on resolve");
r4AudioCtx.syncMusic(r4MusicRuntime, { track: { id: "c", src: "c.mp3" }, volume: 0.5, enabled: true });
r4AudioCtx.syncMusic(r4MusicRuntime, { track: { id: "c", src: "c.mp3" }, volume: 0.5, enabled: false });
r4MusicRuntime.audio.paused = false;
resolveR4Play();
await Promise.resolve();
await Promise.resolve();
assert.equal(r4MusicRuntime.audio.paused, true, "superseded pending play() after enabled:false must pause on resolve");
r4AudioCtx.release(r4MusicRuntime);

const slotCanvasCtx = loadBrowserScripts(repoRoot, ["src/slot-canvas.js"], createBrowserLikeContext()).FoodAnimalsSlotCanvas;
for (const horrorFlag of [false, true]) {
  const freeze = slotCanvasCtx.freezeRect(100, 146, 86, 162);
  const mergeBadge = slotCanvasCtx.mergeBadgeRect(100, 146, 86, 162, horrorFlag);
  const overlapsFreeze = mergeBadge.x < freeze.x + freeze.w && mergeBadge.x + mergeBadge.w > freeze.x && mergeBadge.y < freeze.y + freeze.h && mergeBadge.y + mergeBadge.h > freeze.y;
  assert.equal(overlapsFreeze, false, `mergeBadgeRect(horror=${horrorFlag}) must not overlap freezeRect`);
  assert.ok(mergeBadge.y + mergeBadge.h <= 146 - 81 + 7, `mergeBadgeRect(horror=${horrorFlag}) must clear rarity badge top`);
}

let observedFitAlign = null;
const alignTestCtx = {
  font: "12px Inter",
  fillStyle: "#000",
  textAlign: "left",
  measureText: (s) => ({ width: s.length * 6 }),
  fillText: () => { observedFitAlign = alignTestCtx.textAlign; },
};
context.FoodAnimalsCanvasText.fitComplete(alignTestCtx, "Short", 10, 10, 100, "12px Inter", "#fff", { align: "center" });
assert.equal(observedFitAlign, "center", "fitComplete must honor options.align when text fits");
assert.equal(alignTestCtx.textAlign, "left", "fitComplete must restore ctx.textAlign after drawing");
context.FoodAnimalsCanvasText.fitComplete(alignTestCtx, "VeryLongTextThatOverflows", 10, 10, 20, "12px Inter", "#fff", {
  minPx: 10,
  align: "right",
  fitText: (_v, _x, _y, _w, _f, _c, align) => { alignTestCtx.textAlign = align; },
});
assert.equal(alignTestCtx.textAlign, "left", "fitComplete must restore ctx.textAlign after overflow fitText");
}

console.log("Runtime logic check passed.");
