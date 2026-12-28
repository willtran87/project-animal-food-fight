import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createBrowserLikeContext, loadBrowserScripts } from "./browser_script_loader.mjs";
import { baseUrl, ensureServer, loadPlaywright, repoRoot } from "./visual-check-helpers.mjs";

const storageKey = "harvest-friends:active-run:v1";
const failures = [];
async function check(name, run) {
  try {
    await run();
    console.log(`PASS: ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`FAIL: ${name}: ${error.stack || error.message}`);
  }
}

await check("storage recovers after quota errors and permits read/delete", () => {
  const records = new Map();
  let denyWrites = false;
  const localStorage = {
    getItem: (key) => records.get(key) || null,
    removeItem: (key) => records.delete(key),
    setItem(key, value) {
      if (denyWrites) throw new Error("QuotaExceededError");
      records.set(key, value);
    },
  };
  const load = () => loadBrowserScripts(repoRoot, ["src/run-storage.js"], createBrowserLikeContext({ localStorage })).FoodAnimalsRunStorage;
  const storage = load();
  assert.equal(storage.write({ round: 4 }), true);
  denyWrites = true;
  assert.equal(storage.write({ round: 5 }), false);
  assert.equal(storage.read()?.round, 4, "a write failure must not hide an existing save");
  const freshRuntime = load();
  assert.equal(freshRuntime.canUseLocalStorage(), false);
  assert.equal(freshRuntime.read()?.round, 4, "reading must work even when a write probe fails");
  assert.equal(freshRuntime.clear(), true, "deleting must not require spare storage quota");
  denyWrites = false;
  assert.equal(freshRuntime.canUseLocalStorage(), true, "an initial failed probe must be retried");
  assert.equal(storage.write({ round: 6 }), true, "saving must retry after quota recovers");
  assert.equal(storage.read()?.round, 6);
});

const server = await ensureServer();
const browser = await loadPlaywright().chromium.launch({ headless: true });
const browserErrors = [];

// Waits until no tracked request has been in flight for idleMs. Playwright's "networkidle" also
// counts traffic its request events never report (e.g. streaming music), so on some runs it
// never fires even though every page request has finished. Screenshots only need images, so
// streamed media is ignored here.
function trackNetwork(page) {
  const inflight = new Set();
  let lastChange = Date.now();
  page.on("request", (request) => {
    if (request.resourceType() === "media") return;
    inflight.add(request);
    lastChange = Date.now();
  });
  const settle = (request) => { if (inflight.delete(request)) lastChange = Date.now(); };
  page.on("requestfinished", settle);
  page.on("requestfailed", settle);
  return async function waitForQuietNetwork({ idleMs = 500, timeout = 30000 } = {}) {
    const deadline = Date.now() + timeout;
    while (inflight.size || Date.now() - lastChange < idleMs) {
      if (Date.now() > deadline) {
        throw new Error(`Network stayed busy for ${timeout}ms: ${[...inflight].map((request) => request.url()).join(", ")}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
}

async function openGame({ record = null, mobile = false, route = "", viewport = null, manualTime = true } = {}) {
  const context = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }
    : { viewport: viewport || { width: 1366, height: 768 } });
  // Save probes use deterministic time; fullscreen probes retain native resize frames.
  await context.addInitScript(({ record, storageKey, manualTime }) => {
    if (manualTime) window.requestAnimationFrame = () => 0;
    window.__recoveryAudioStarted = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      const playing = play.apply(this, args);
      playing.then(() => window.__recoveryAudioStarted.push(this.src), () => {});
      return playing;
    };
    if (record) localStorage.setItem(storageKey, JSON.stringify(record));
  }, { record, storageKey, manualTime });
  const page = await context.newPage();
  page.on("pageerror", (error) => browserErrors.push(error.message));
  const waitForQuietNetwork = trackNetwork(page);
  await page.goto(`${baseUrl}/local-test-pages/game.html${route || (record ? "?continue=1" : "")}`);
  await page.waitForFunction(() => Boolean(window.__foodAnimals), {}, { polling: 100 });
  return { page, context, waitForQuietNetwork };
}

try {
  await check("unit merges preserve equipment or wait for sufficient compatible storage", async () => {
    for (const direct of [true, false]) {
      const { page, context } = await openGame();
      try {
        const result = await page.evaluate((direct) => {
          const g = window.__foodAnimals, s = g.state;
          const items = Object.values(window.FoodAnimalsItemData.ITEMS);
          const tops = items.filter((item) => item.type !== "drink" && !item.mergeProgressBonus);
          const drinks = items.filter((item) => item.type === "drink");
          s.board.fill(null);
          s.bench = s.bench.map((_, i) => g.makeItem(tops[i].id));
          s.itemBench = s.itemBench.map((_, i) => g.makeItem((i < 4 ? drinks[i] : tops[i + 8]).id));
          for (let i = 0; i < (direct ? 2 : 3); i++) {
            s.board[i] = g.makeUnit("taco_tiger");
            s.board[i].item = g.makeItem(tops[20 + i].id);
          }
          s.shop[0] = g.makeUnit("taco_tiger");
          s.gold = 300;
          const equipment = s.board.filter(Boolean).map((unit) => unit.item.uid);
          const before = JSON.stringify([s.board, s.bench, s.itemBench, s.shop, s.gold]);
          const started = direct ? g.buyShopToSlot(0, "board", 0) : g.mergeTriples("taco_tiger", 1);
          window.advanceTime(4000);
          const unchanged = before === JSON.stringify([s.board, s.bench, s.itemBench, s.shop, s.gold]);
          // Empty drink-only storage cannot hold displaced toppings.
          s.selected = { area: "itemBench", index: 0 };
          g.sellSelectedItem();
          const rejectedWrongRail = direct ? !g.buyShopToSlot(0, "board", 0) : !s.mergeCutscene;
          let saleIncome = 0;
          for (let i = 0; i < (direct ? 1 : 2); i++) {
            saleIncome += g.itemSellValue(s.bench[i]);
            s.selected = { area: "bench", index: i };
            g.sellSelectedItem();
          }
          const retryStarted = direct ? g.buyShopToSlot(0, "board", 0) : Boolean(s.mergeCutscene);
          window.advanceTime(5000);
          const stored = [...s.bench, ...s.itemBench, ...s.board.map((unit) => unit?.item)].filter(Boolean);
          return { started, unchanged, rejectedWrongRail, retryStarted,
            tier: s.board[0]?.tier, retained: equipment.map((uid) => stored.filter((item) => item.uid === uid).length),
            shopConsumed: !s.shop[0], saleIncome };
        }, direct);
        assert.equal(result.started, false, "full storage must reject before starting or charging for a merge");
        assert.equal(result.unchanged, true, "blocked merges must preserve all inventory and gold");
        assert.equal(result.rejectedWrongRail, true);
        assert.equal(result.retryStarted, true, "freeing enough storage must permit the merge without reloading");
        assert.equal(result.tier, 2);
        assert.deepEqual(result.retained, direct ? [1, 1] : [1, 1, 1]);
        assert.equal(result.shopConsumed, direct);
      } finally { await context.close(); }
    }
  });

  await check("merge storage handles freed bench slots, consumables, and stale queued capacity", async () => {
    for (const scenario of ["direct-freed", "auto-freed", "consumable", "queued-full"]) {
      const { page, context } = await openGame();
      try {
        const result = await page.evaluate((scenario) => {
          const g = window.__foodAnimals, s = g.state;
          const items = Object.values(window.FoodAnimalsItemData.ITEMS);
          const tops = items.filter((item) => item.type !== "drink" && !item.mergeProgressBonus);
          const drinks = items.filter((item) => item.type === "drink");
          s.board.fill(null);
          s.bench = s.bench.map((_, i) => g.makeItem(tops[i].id));
          s.itemBench = s.itemBench.map((_, i) => g.makeItem((i < 4 ? drinks[i] : tops[i + 8]).id));
          const count = scenario === "auto-freed" ? 3 : 2;
          const units = Array.from({ length: count }, (_, i) => {
            const unit = g.makeUnit("taco_tiger");
            unit.item = g.makeItem(tops[20 + i].id);
            return unit;
          });
          let keeper;
          if (scenario === "auto-freed") {
            units.forEach((unit, i) => { s.bench[i] = unit; });
            keeper = "bench";
          } else if (scenario === "consumable") {
            units[0].item = g.makeItem(items.find((item) => item.mergeProgressBonus).id);
            s.bench[0] = units[0]; s.bench[1] = units[1];
            keeper = "bench";
          } else {
            s.board[0] = units[0];
            s[scenario === "direct-freed" ? "bench" : "board"][1] = units[1];
            keeper = "board";
          }
          const equipment = units.filter((unit) => !unit.item.mergeProgressBonus).map((unit) => unit.item.uid);
          s.shop[0] = g.makeUnit("taco_tiger"); s.gold = 300;
          s.shopSales[0] = null;
          if (scenario === "queued-full") {
            s.bench[0] = null;
            s.activeStory = { id: "queued-merge-test", index: 0, beats: [{ speaker: "You", text: "Wait." }] };
          }
          const direct = scenario.startsWith("direct") || scenario === "queued-full";
          const started = direct ? g.buyShopToSlot(0, "board", 0) : g.mergeTriples("taco_tiger", 1);
          if (scenario === "queued-full") {
            s.bench[0] = g.makeItem(tops[0].id);
            g.advanceStoryConversation(true);
          }
          window.advanceTime(5000);
          const ownedItems = [...s.bench, ...s.itemBench, ...s.board.map((unit) => unit?.item),
            ...s.bench.map((unit) => unit?.item)].filter(Boolean);
          return { started, tier: s[keeper][0]?.tier, gold: s.gold, cutscene: Boolean(s.mergeCutscene),
            retained: equipment.map((uid) => ownedItems.filter((item) => item.uid === uid).length),
            consumedItemRetained: ownedItems.some((item) => item.mergeProgressBonus),
            shopPresent: Boolean(s.shop[0]) };
        }, scenario);
        assert.equal(result.started, true, scenario);
        assert.equal(result.tier, scenario === "queued-full" ? 1 : 2, scenario);
        assert.equal(result.cutscene, false);
        assert.ok(result.retained.every((count) => count === 1), `${scenario}: equipment must exist exactly once`);
        assert.equal(result.gold, scenario === "queued-full" ? 300 : scenario === "direct-freed" ? 278 : 308);
        assert.equal(result.shopPresent, scenario !== "direct-freed");
        if (scenario === "consumable") assert.equal(result.consumedItemRetained, false);
      } finally { await context.close(); }
    }
  });

  await check("earned permanent HP survives both merge paths, equipment refresh, battle, and reload", async () => {
    for (const direct of [true, false]) {
      const original = await openGame();
      let fixture;
      try {
        fixture = await original.page.evaluate(({ direct, key }) => {
          const g = window.__foodAnimals, s = g.state;
          s.runMode = "infinite";
          s.board.fill(null); s.bench.fill(null); s.itemBench.fill(null);
          for (let i = 0; i < 2; i++) s.board[i] = g.makeUnit("mochi_mammoth");
          const hpItem = Object.values(window.FoodAnimalsItemData.ITEMS).find((item) => item.maxHpBonusPct);
          s.bench[0] = g.makeItem(hpItem.id);
          g.attachItemFromBench(0, "board", 0);
          g.startBattle(); s.phaseTransition = null;
          s.battle.enemies.forEach((unit) => { unit.hp = 0; unit.dead = true; });
          window.advanceTime(3000);
          const earned = s.board.slice(0, 2).map((unit) => unit.permanentHpBonus);
          g.continuePrep();
          if (s.activeStory) g.advanceStoryConversation(true);
          window.advanceTime(5000);
          s.selected = { area: "board", index: 0 };
          g.detachSelectedItem();
          s.bench[0] = g.makeItem(hpItem.id);
          g.attachItemFromBench(0, "board", 0);
          const equipped = { hp: s.board[0].maxHp, expected: Math.round((g.makeUnit("mochi_mammoth").maxHp + earned[0]) * (1 + s.board[0].item.maxHpBonusPct)) };
          s.gold = 300;
          if (direct) { s.shop[0] = g.makeUnit("mochi_mammoth"); g.buyShopToSlot(0, "board", 0); }
          else { s.board[2] = g.makeUnit("mochi_mammoth"); g.resolveMerges(); }
          window.advanceTime(5000);
          const merged = structuredClone(s.board[0]);
          g.saveCurrentRun({ silent: true });
          return { earned, equipped, merged, base: g.makeUnit("mochi_mammoth", 2).maxHp,
            record: JSON.parse(localStorage.getItem(key)) };
        }, { direct, key: storageKey });
      } finally { await original.context.close(); }
      assert.deepEqual(fixture.earned, [9, 9], "fixture must earn growth through real combat");
      assert.equal(fixture.equipped.hp, fixture.equipped.expected, "equipping must not remove permanent growth");
      assert.equal(fixture.merged.tier, 2);
      assert.equal(fixture.merged.permanentHpBonus, 18, "all consumed units contribute their earned growth");
      const expectedHp = Math.round((fixture.base + 18) * (1 + fixture.merged.item.maxHpBonusPct));
      assert.equal(fixture.merged.maxHp, expectedHp);
      const restored = await openGame({ record: fixture.record });
      try {
        const result = await restored.page.evaluate(() => {
          const g = window.__foodAnimals, s = g.state;
          const restoredHp = s.board[0].maxHp;
          s.selected = { area: "board", index: 0 };
          g.detachSelectedItem();
          const nakedHp = s.board[0].maxHp;
          g.startBattle();
          return { restoredHp, nakedHp, battleBase: s.battle.allies[0].baseMaxHp, bonus: s.battle.allies[0].permanentHpBonus };
        });
        assert.deepEqual(result, { restoredHp: expectedHp, nakedHp: fixture.base + 18, battleBase: fixture.base + 18, bonus: 18 });
      } finally { await restored.context.close(); }
    }
  });

  await check("burn defeats stop periodic effects without removing lingering damage", async () => {
    for (const speed of [0, 1, 2, 3]) {
      const { page, context } = await openGame();
      try {
        const result = await page.evaluate((speed) => {
          const game = window.__foodAnimals;
          game.state.board.fill(null);
          game.state.board[0] = game.makeUnit("taco_tiger", 1);
          game.state.board[0].item = game.makeItem("popcorn_kernel", 1);
          game.startBattle();
          game.state.phaseTransition = null;
          game.state.battleSpeedIndex = speed;
          const battle = game.state.battle;
          battle.enemies = battle.enemies.slice(0, 1);
          const ally = battle.allies[0], enemy = battle.enemies[0];
          for (const unit of [ally, enemy]) { unit.hp = 1; unit.shield = 0; unit.cooldown = 100; }
          ally.burn = { remaining: 5, tick: 0, damage: 2, source: enemy };
          ally.periodicItemTick = 0;
          window.advanceTime(20);
          const afterTick = { allyDead: ally.dead, enemyDead: enemy.dead, result: battle.outcomePresentation?.result };
          window.advanceTime(3000);
          return { afterTick, finalResult: battle.result, hearts: game.state.hearts };
        }, speed);
        assert.deepEqual(result, { afterTick: { allyDead: true, enemyDead: false, result: "loss" }, finalResult: "loss", hearts: 9 });
      } finally { await context.close(); }
    }
    const { page, context } = await openGame();
    try {
      const result = await page.evaluate(() => {
        const game = window.__foodAnimals;
        game.state.board[0] = game.makeUnit("taco_tiger", 1);
        game.state.board[0].item = game.makeItem("popcorn_kernel", 1);
        game.startBattle();
        game.state.phaseTransition = null;
        const battle = game.state.battle;
        battle.enemies = battle.enemies.slice(0, 1);
        const ally = battle.allies[0], enemy = battle.enemies[0];
        for (const unit of [ally, enemy]) { unit.hp = 100; unit.shield = 0; unit.cooldown = 100; }
        const defeatedSource = { ...enemy, uid: 999999, dead: true };
        ally.burn = { remaining: 5, tick: 0, damage: 2, source: defeatedSource };
        ally.periodicItemTick = 0;
        window.advanceTime(20);
        return { allyHp: ally.hp, enemyHp: enemy.hp, allyDead: ally.dead };
      });
      assert.equal(result.allyHp, 98, "existing burns must persist after their source dies");
      assert.equal(result.allyDead, false);
      assert.ok(result.enemyHp < 100, "living units must still fire periodic items");
    } finally { await context.close(); }
  });

  await check("the final ending survives interruption until its menu return", async () => {
    const original = await openGame();
    let record;
    try {
      record = await original.page.evaluate((key) => {
        const game = window.__foodAnimals;
        game.state.round = 20;
        game.state.realityBroken = true;
        game.state.realityOverride = true;
        game.state.enemyPreview = null;
        game.state.board[0] = game.makeUnit("taco_tiger", 1);
        game.startBattle();
        game.state.phaseTransition = null;
        game.state.battle.enemies.forEach((unit) => { unit.hp = 0; unit.dead = true; });
        window.advanceTime(500);
        return JSON.parse(localStorage.getItem(key));
      }, storageKey);
      assert.equal(record?.snapshot.state.endingPending, true, "winning must checkpoint the pending ending immediately");
      assert.ok(record.snapshot.state.finalTabsStoryTransition, "the handoff before dialogue must be resumable");
    } finally { await original.context.close(); }

    const checkpoints = ["handoff", "dialogue", "epilogueTransition", "epilogue"];
    for (const checkpoint of checkpoints) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await context.addInitScript(({ record, key }) => {
        if (!sessionStorage.getItem("ending-fixture-seeded")) {
          localStorage.setItem(key, JSON.stringify(record));
          sessionStorage.setItem("ending-fixture-seeded", "1");
        }
        if (location.pathname.endsWith("game.html")) window.requestAnimationFrame = () => 0;
      }, { record, key: storageKey });
      const page = await context.newPage();
      page.on("pageerror", (error) => browserErrors.push(error.message));
      const waitForQuietNetwork = trackNetwork(page);
      try {
        await page.goto(`${baseUrl}/`);
        await page.waitForFunction(() => window.render_game_to_text);
        assert.equal(await page.evaluate(() => JSON.parse(window.render_game_to_text()).activeRun.available), true, `${checkpoint} must appear in Continue`);
        await page.locator('[data-action="continue"]').click();
        const frame = page.frameLocator(".campaign-frame");
        await frame.locator("#game").waitFor({ state: "visible" });
        const canvas = frame.locator("#game");
        // The canvas is in the DOM before game.js finishes starting; wait for the game itself.
        const gameFrame = await (await canvas.elementHandle()).ownerFrame();
        await gameFrame.waitForFunction(() => Boolean(window.__foodAnimals), {}, { polling: 100, timeout: 30000 });
        const before = await canvas.evaluate(() => {
          const state = window.__foodAnimals.state;
          return { gold: state.gold, endingPending: state.endingPending, concluded: state.runConcluded, rngCalls: state.rngCalls };
        });
        assert.equal(before.endingPending, true);
        assert.equal(before.concluded, true);
        assert.equal(before.gold, record.snapshot.state.gold, "resume must not repeat victory income");
        assert.equal(before.rngCalls, record.snapshot.state.rngCalls, "ending recovery must not generate another opponent");
        if (checkpoint === "handoff") {
          await canvas.evaluate(() => window.advanceTime(2500));
          assert.equal(await canvas.evaluate(() => window.__foodAnimals.state.activeStory?.id), "level20FinalTabs");
          assert.equal(
            await frame.locator("#mobile-story-ui").isHidden(),
            true,
            "mobile story UI must stay hidden while finalTabsStoryTransition fades out",
          );
          await canvas.evaluate(() => window.advanceTime(1200));
          await frame.locator('[data-mobile-story-action="advance"]').click();
          assert.equal(await canvas.evaluate(() => window.__foodAnimals.state.activeStory.index), 1);
        } else if (checkpoint === "dialogue") {
          assert.equal(await canvas.evaluate(() => window.__foodAnimals.state.activeStory.index), 1);
          await canvas.evaluate(() => {
            window.__foodAnimals.advanceStoryConversation(true);
            window.advanceTime(500);
          });
          assert.ok(await canvas.evaluate(() => window.__foodAnimals.state.finalVictoryTransition));
        } else if (checkpoint === "epilogueTransition") {
          await canvas.evaluate(() => window.advanceTime(15000));
          assert.equal(await canvas.evaluate(() => window.__foodAnimals.state.phase), "victoryCutscene");
        } else {
          await canvas.evaluate(() => window.advanceTime(120000));
          await waitForQuietNetwork();
          await canvas.evaluate(() => window.advanceTime(16));
          const outputDir = path.join(repoRoot, "output", "ending-recovery");
          fs.mkdirSync(outputDir, { recursive: true });
          await page.screenshot({ path: path.join(outputDir, "mobile-epilogue.png") });
          await canvas.press("Enter");
          assert.equal(await canvas.evaluate(() => window.__foodAnimals.state.endingPending), false);
          await canvas.evaluate(() => window.advanceTime(5000));
          await page.waitForFunction(() => window.render_game_to_text && JSON.parse(window.render_game_to_text()).campaignShell?.active === false);
          assert.equal(await page.evaluate((key) => localStorage.getItem(key), storageKey), null);
          assert.equal(await page.evaluate(() => JSON.parse(window.render_game_to_text()).activeRun.available), false);
          continue;
        }
        record = await canvas.evaluate((_canvas, key) => {
          window.dispatchEvent(new Event("pagehide"));
          return JSON.parse(localStorage.getItem(key));
        }, storageKey);
        assert.ok(record, `${checkpoint}: unloading must preserve the pending ending`);
        assert.equal(record.snapshot.state.endingPending, true);
        if (checkpoint === "handoff") {
          const outputDir = path.join(repoRoot, "output", "ending-recovery");
          fs.mkdirSync(outputDir, { recursive: true });
          await waitForQuietNetwork();
          await canvas.evaluate(() => window.advanceTime(16));
          await page.screenshot({ path: path.join(outputDir, "mobile-dialogue.png") });
          const desktop = await openGame({ record, viewport: { width: 2560, height: 1600 } });
          try {
            await desktop.waitForQuietNetwork();
            await desktop.page.evaluate(() => window.advanceTime(500));
            assert.equal(await desktop.page.evaluate(() => window.__foodAnimals.state.activeStory.index), 1);
            await desktop.page.screenshot({ path: path.join(outputDir, "high-dialogue.png") });
          } finally { await desktop.context.close(); }
        }
      } finally { await context.close(); }
    }
  });

  await check("save and exit preserves the last save on failure and succeeds on retry", async () => {
    const { page, context } = await openGame();
    try {
      await page.evaluate((key) => {
        const game = window.__foodAnimals;
        game.state.gold = 231;
        if (!game.saveCurrentRun()) throw new Error("initial save failed");
        window.__previousExitSave = localStorage.getItem(key);
        const setItem = Storage.prototype.setItem;
        const removeItem = Storage.prototype.removeItem;
        window.__restoreExitWrites = () => { Storage.prototype.setItem = setItem; };
        Storage.prototype.setItem = function (name, value) {
          if (name === key) throw new DOMException("Storage quota exceeded", "QuotaExceededError");
          return setItem.call(this, name, value);
        };
        Storage.prototype.removeItem = function (name) {
          if (name === key) sessionStorage.setItem("exit-save-deleted", "1");
          return removeItem.call(this, name);
        };
        game.state.gold = 199;
        game.openOptionsMenu();
        game.state.optionsMenu.selected = "exit";
      }, storageKey);
      await page.keyboard.press("Enter");
      assert.deepEqual(await page.evaluate((key) => ({
        open: window.__foodAnimals.state.optionsMenu.open,
        transition: window.__foodAnimals.state.shopReturnStaticTransition,
        message: window.__foodAnimals.state.message,
        preserved: localStorage.getItem(key) === window.__previousExitSave,
      }), storageKey), { open: true, transition: null, message: "Save unavailable", preserved: true });
      const saveStatusRendered = await page.evaluate(() => {
        const texts = [];
        const fillText = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
          texts.push(text);
          return fillText.call(this, text, ...args);
        };
        try { window.advanceTime(500); } finally { CanvasRenderingContext2D.prototype.fillText = fillText; }
        return texts.includes("Save unavailable");
      });
      assert.equal(saveStatusRendered, true, "the open options panel must visibly report the failed save");
      const outputDir = path.join(repoRoot, "output", "save-exit-pointer-recovery");
      fs.mkdirSync(outputDir, { recursive: true });
      await page.screenshot({ path: path.join(outputDir, "save-failure.png") });
      await page.evaluate(() => window.__restoreExitWrites());
      await page.keyboard.press("Enter");
      await page.evaluate(() => window.advanceTime(2500));
      await page.waitForURL(`${baseUrl}/`);
      const result = await page.evaluate((key) => ({
        deleted: sessionStorage.getItem("exit-save-deleted"),
        record: JSON.parse(localStorage.getItem(key)),
      }), storageKey);
      assert.equal(result.deleted, null, "successful menu return must never delete the active save");
      assert.equal(result.record?.snapshot.state.gold, 199);
      const restored = await openGame({ record: result.record });
      try {
        await restored.page.evaluate(() => window.advanceTime(4000));
        assert.equal(await restored.page.evaluate(() => window.__foodAnimals.state.gold), 199);
      } finally {
        await restored.context.close();
      }
    } finally {
      await context.close();
    }
  });

  await check("finished runs can return to the menu without creating another save", async () => {
    const { page, context } = await openGame();
    try {
      assert.deepEqual(await page.evaluate(() => {
        const game = window.__foodAnimals;
        game.state.board[0] = game.makeUnit("taco_tiger", 1);
        game.state.hearts = 1;
        game.startBattle();
        game.state.battle.allies.forEach((unit) => { unit.hp = 0; unit.dead = true; });
        window.advanceTime(5000);
        const concluded = game.state.runConcluded;
        const open = game.openOptionsMenu();
        game.state.optionsMenu.selected = "exit";
        return { concluded, open, canSave: game.saveCurrentRun() };
      }), { concluded: true, open: true, canSave: false });
      await page.keyboard.press("Enter");
      assert.equal(await page.evaluate(() => window.__foodAnimals.state.shopReturnStaticTransition?.source), "normalMenuReturn");
      assert.equal(await page.evaluate(() => window.__foodAnimals.state.message), "Returning to menu");
      await page.evaluate(() => window.advanceTime(2500));
      await page.waitForURL(`${baseUrl}/`);
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), storageKey), null);
    } finally {
      await context.close();
    }
  });

  await check("touch drags remain owned by their initiating pointer", async () => {
    for (const secondOnOccupiedSlot of [false, true]) {
      const { page, context } = await openGame({ mobile: true });
      try {
        const points = await page.evaluate(() => {
          const game = window.__foodAnimals;
          game.state.board.fill(null);
          game.state.bench.fill(null);
          game.state.bench[0] = game.makeUnit("taco_tiger", 1);
          game.state.bench[1] = game.makeUnit("toast_tortoise", 1);
          window.advanceTime(1000);
          const rect = document.querySelector("#game").getBoundingClientRect();
          return [[70, 600], [382, 278], [460, 278], [148, 600]].map(([x, y]) => ({
            x: rect.x + x / 1024 * rect.width, y: rect.y + y / 640 * rect.height,
          }));
        });
        const cdp = await context.newCDPSession(page);
        const first = { ...points[0], id: 1 };
        const held = { ...points[1], id: 1 };
        const second = { ...points[secondOnOccupiedSlot ? 3 : 2], id: 2 };
        const touch = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
        await touch("touchStart", [first]);
        await touch("touchMove", [held]);
        await touch("touchStart", [held, second]);
        await touch("touchMove", [held, { ...points[2], id: 2 }]);
        // CDP touchEnd lists the contacts being released, not those still held.
        await touch("touchEnd", [{ ...points[2], id: 2 }]);
        assert.deepEqual(await page.evaluate(() => {
          const state = window.__foodAnimals.state;
          return { dragging: state.drag?.index, bench: state.bench.filter(Boolean).length, board: state.board.filter(Boolean).length };
        }), { dragging: 0, bench: 2, board: 0 }, "secondary finger must not replace or finish the primary drag");
        await page.evaluate(() => {
          const canvas = document.querySelector("#game");
          for (const type of ["pointercancel", "pointerleave", "lostpointercapture"]) {
            canvas.dispatchEvent(new PointerEvent(type, { pointerId: 999, pointerType: "touch" }));
          }
        });
        assert.equal(await page.evaluate(() => window.__foodAnimals.state.drag?.index), 0,
          "unrelated pointer cancellation must not cancel the owner");
        await touch("touchEnd", [held]);
        assert.deepEqual(await page.evaluate(() => {
          const state = window.__foodAnimals.state;
          return { drag: state.drag, placed: state.board[0]?.typeId, untouched: state.bench[1]?.typeId };
        }), { drag: null, placed: "taco_tiger", untouched: "toast_tortoise" });
        await touch("touchStart", [{ ...points[3], id: 3 }]);
        await touch("touchMove", [{ ...points[2], id: 3 }]);
        await touch("touchCancel", []);
        assert.equal(await page.evaluate(() => window.__foodAnimals.state.drag), null);
        assert.equal(await page.evaluate(() => window.__foodAnimals.state.bench[1]?.typeId), "toast_tortoise");
        await page.mouse.move(points[3].x, points[3].y);
        await page.mouse.down();
        await page.mouse.move(points[2].x, points[2].y, { steps: 3 });
        await page.mouse.up();
        assert.equal(await page.evaluate(() => window.__foodAnimals.state.board[1]?.typeId), "toast_tortoise",
          "mouse dragging must still work after a cancelled touch");
      } finally {
        await context.close();
      }
    }
  });

  await check("fullscreen includes story controls and returns to playable combat", async () => {
    const outputDir = path.join(repoRoot, "output", "fullscreen-story-recovery");
    fs.mkdirSync(outputDir, { recursive: true });
    for (const size of ["high", "desktop", "mobile"]) {
      const { page, context, waitForQuietNetwork } = await openGame({ mobile: size === "mobile", viewport: size === "high" ? { width: 2560, height: 1600 } : null, manualTime: false });
      try {
        await page.keyboard.press("f");
        await page.waitForFunction(() => Boolean(document.fullscreenElement), {}, { polling: 100 });
        assert.equal(await page.evaluate(() => document.fullscreenElement.contains(document.querySelector("#mobile-story-ui"))), true,
          "fullscreen must contain the DOM story layer as well as the canvas");
        await page.evaluate(() => {
          const story = window.FoodAnimalsStoryData.STORY_MILESTONES.level2;
          window.__foodAnimals.startStoryConversation({ ...story, id: "fullscreen-test", index: 0, beats: story.beats.slice(0, 2) });
          window.advanceTime(1000);
        });
        await waitForQuietNetwork();
        await page.evaluate(() => window.advanceTime(16));
        await page.screenshot({ path: path.join(outputDir, `${size}-story.png`) });
        if (size === "mobile") {
          const reachable = await page.locator('[data-mobile-story-action="advance"]').evaluate((button) => {
            const rect = button.getBoundingClientRect();
            return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === button;
          });
          assert.equal(reachable, true, "mobile fullscreen story button must be reachable");
          await page.locator('[data-mobile-story-action="advance"]').click();
          assert.equal(await page.evaluate(() => window.__foodAnimals.state.activeStory.index), 1);
          await page.locator('[data-mobile-story-action="advance"]').click();
        } else {
          await page.keyboard.press("Enter");
          await page.keyboard.press("Enter");
        }
        await page.evaluate(() => window.advanceTime(1000));
        assert.equal(await page.evaluate(() => window.__foodAnimals.state.activeStory), null);
        assert.equal(await page.locator("#game").evaluate((canvas) => getComputedStyle(canvas).opacity), "1");
        const raster = await page.locator("#game").evaluate((canvas) => {
          const rect = canvas.getBoundingClientRect();
          const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
          const colors = new Set();
          for (let i = 0; i < data.length; i += 4096) colors.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
          const touchFirst = JSON.parse(window.render_game_to_text_full()).rendering.touchFirst;
          return { colors: colors.size, width: canvas.width, requiredWidth: Math.min(rect.width * window.devicePixelRatio, 1024 * (touchFirst ? 2 : 2.5)) };
        });
        assert.ok(raster.colors > 20, "fullscreen return must render the game, not a blank frame");
        assert.ok(raster.width + 1 >= raster.requiredWidth, "fullscreen backing resolution must follow the displayed canvas");
        await page.evaluate(() => {
          window.__foodAnimals.state.board[0] = window.__foodAnimals.makeUnit("taco_tiger", 1);
        });
        await page.keyboard.press("Space");
        assert.equal(await page.evaluate(() => window.__foodAnimals.state.phase), "battle");
        await page.keyboard.press("f");
        await page.waitForFunction(() => !document.fullscreenElement, {}, { polling: 100 });
        await page.evaluate(() => window.advanceTime(100));
        await page.screenshot({ path: path.join(outputDir, `${size}-returned.png`) });
      } finally {
        await context.close();
      }
    }
  });

  await check("combat results stay fixed while pending impacts finish", async () => {
    const cases = [false, true].flatMap((pendingImpacts) => [0, 1, 2, 3].map((speed) => ({ speed, pendingImpacts })));
    for (const { speed, pendingImpacts } of cases) {
      const { page, context } = await openGame();
      const result = await page.evaluate(({ speed, pendingImpacts }) => {
        const game = window.__foodAnimals;
        const state = game.state;
        state.board.fill(null);
        state.board[0] = game.makeUnit("taco_tiger", 1);
        game.startBattle();
        state.phaseTransition = null;
        state.battleSpeedIndex = speed;
        const battle = state.battle;
        battle.allyDrinks = [];
        battle.enemyDrinks = [];
        battle.moldNextTick = 9999;
        battle.allies.forEach((unit) => { unit.dead = true; unit.hp = 0; });
        battle.enemies = battle.enemies.slice(0, 1);
        const enemy = battle.enemies[0];
        enemy.hp = 1;
        enemy.shield = 0;
        enemy.item = null;
        enemy.cooldown = 999;
        enemy.burn = { remaining: 1, tick: 0.12, damage: 10, source: battle.allies[0] };
        battle.drinkTosses = [];
        battle.attacks = pendingImpacts ? [{ from: enemy.uid, to: battle.allies[0].uid, t: 0.3, duration: 0.3,
          impact: { targetUid: battle.allies[0].uid, sourceUid: enemy.uid, redirect: true } }] : [];
        window.advanceTime(16);
        const latched = battle.outcomePresentation?.result;
        const burnTick = enemy.burn.tick;
        const burn = enemy.burn;
        window.advanceTime(1600);
        return { latched, final: state.lastCombatLedger?.result, hearts: state.hearts,
          pending: battle.attacks.length, enemyAlive: !enemy.dead, burnTick, finalBurnTick: burn.tick };
      }, { speed, pendingImpacts });
      await context.close();
      assert.equal(result.latched, "loss", "the result must latch even with an impact in flight");
      assert.equal(result.final, "loss");
      assert.equal(result.hearts, 9);
      assert.equal(result.pending, 0, "the last projectile must finish");
      assert.equal(result.enemyAlive, true, "burn must not kill the survivor during the presentation hold");
      assert.equal(result.finalBurnTick, result.burnTick);
    }
  });

  await check("an arena reward survives interrupted battles but is consumed on completion", async () => {
    const original = await openGame();
    const fixture = await original.page.evaluate((key) => {
      const game = window.__foodAnimals;
      const state = game.state;
      state.runMode = "infinite";
      state.phase = "result";
      state.board.fill(null);
      state.board[0] = game.makeUnit("taco_tiger", 1);
      state.rewardChoices = [{ type: "arenaPrepBuff", arenaId: state.arenaId, arenaShort: "Arena", traitIds: ["spicy"],
        shieldPct: 0.12, hastePct: 0.1, attackPct: 0.08, duration: 3, title: "Arena Prep" }];
      game.applyRewardChoice(0);
      window.advanceTime(4000);
      const buff = structuredClone(state.arenaPrepBuff);
      game.startBattle();
      game.saveCurrentRun({ silent: true });
      return { buff, record: JSON.parse(localStorage.getItem(key)) };
    }, storageKey);
    await original.context.close();
    assert.deepEqual(fixture.record.snapshot.state.arenaPrepBuff, fixture.buff, "the battle restart snapshot must refund the consumed reward");
    const restored = await openGame({ record: fixture.record });
    const actual = await restored.page.evaluate((key) => {
      const game = window.__foodAnimals;
      const state = game.state;
      const restoredBuff = structuredClone(state.arenaPrepBuff);
      game.startBattle();
      const boost = structuredClone(state.battle.allies[0].attackBoost);
      state.phaseTransition = null;
      state.battle.enemies.forEach((unit) => { unit.dead = true; unit.hp = 0; });
      window.advanceTime(1000);
      game.saveCurrentRun({ silent: true });
      return { restoredBuff, boost, phase: state.phase, savedBuff: JSON.parse(localStorage.getItem(key)).snapshot.state.arenaPrepBuff };
    }, storageKey);
    await restored.context.close();
    assert.deepEqual(actual.restoredBuff, fixture.buff);
    assert.deepEqual(actual.boost, { remaining: 3, pct: 0.08 });
    assert.equal(actual.phase, "result");
    assert.equal(actual.savedBuff, null, "a completed battle must consume its reward exactly once");
  });

  await check("shop return saves completed setup and restores without replay", async () => {
    const original = await openGame();
    const fixture = await original.page.evaluate((key) => {
      const game = window.__foodAnimals;
      const state = game.state;
      state.phase = "result";
      state.runMode = "infinite";
      state.activeStory = null;
      state.phaseTransition = null;
      state.lastIncome = { result: "win" };
      state.rewardChoices = [];
      state.freeRolls = 0;
      state.keepArenaNextRound = true;
      game.continueFromResult();
      window.advanceTime(state.shopReturnStaticTransition.switchAt * 1000 + 30);
      return {
        record: JSON.parse(localStorage.getItem(key)),
        expected: { arena: state.arenaId, freeRolls: state.freeRolls, gold: state.gold, shop: state.shop },
      };
    }, storageKey);
    await original.context.close();
    assert.equal(fixture.record.snapshot.state.shopReturnStaticTransition.screenChanged, true,
      "the synchronous setup save must already mark the transition complete");
    // Previously shipped snapshots can contain prep plus screenChanged=false.
    for (const legacy of [false, true]) {
      const record = structuredClone(fixture.record);
      if (legacy) record.snapshot.state.shopReturnStaticTransition.screenChanged = false;
      const restored = await openGame({ record });
      const actual = await restored.page.evaluate(() => {
        window.advanceTime(3000);
        const state = window.__foodAnimals.state;
        return { arena: state.arenaId, freeRolls: state.freeRolls, gold: state.gold, shop: state.shop };
      });
      await restored.context.close();
      assert.deepEqual(actual, fixture.expected, `restoring ${legacy ? "legacy" : "new"} saves must not repeat setup`);
    }
  });

  await check("interrupted unit/item merges resume once, including behind a story", async () => {
    for (const elapsed of [0, 2200, 8000]) {
      const original = await openGame();
      const fixture = await original.page.evaluate(({ key, elapsed }) => {
        const game = window.__foodAnimals;
        const state = game.state;
        state.board.fill(null);
        state.bench.fill(null);
        state.itemBench.fill(null);
        state.drinks.fill(null);
        for (let i = 0; i < 3; i++) {
          state.bench[i] = game.makeUnit("taco_tiger", 1);
          state.bench[i].item = game.makeItem(["maple_leaf", "marshmallow_cube", "popcorn_kernel"][i]);
          state.itemBench[i] = game.makeItem("berry_fizz", 1);
        }
        const equipment = state.bench.filter(Boolean).map((unit) => unit.item.uid).sort((a, b) => a - b);
        state.bench[0].permanentHpBonus = 9;
        state.bench[0].maxHp += 9;
        state.bench[0].hp += 9;
        game.resolveItemMerges();
        game.resolveMerges();
        window.advanceTime(elapsed);
        game.saveCurrentRun({ silent: true });
        const record = JSON.parse(localStorage.getItem(key));
        window.advanceTime(9000);
        return { record, expectedGold: state.gold, equipment };
      }, { key: storageKey, elapsed });
      await original.context.close();
      if (elapsed === 0) {
        fixture.record.snapshot.state.activeStory = {
          id: "recovery-test", index: 0, beats: [{ speaker: "You", text: "Pause the merge." }],
        };
      }
      const restored = await openGame({ record: fixture.record });
      const actual = await restored.page.evaluate(() => {
        const state = window.__foodAnimals.state;
        if (state.activeStory) {
          window.advanceTime(4000);
          if (state.itemBench.filter(Boolean).length !== 3) throw new Error("merge must wait for the story");
          window.__foodAnimals.advanceStoryConversation(true);
        }
        window.advanceTime(12000);
        const units = [...state.bench, ...state.board].filter((entry) => entry?.kind === "unit");
        const looseItems = [...state.bench, ...state.itemBench].filter((entry) => entry?.kind === "item");
        return { units: units.map((unit) => unit.tier),
          drinks: looseItems.filter((item) => item.type === "drink").map((item) => item.tier), gold: state.gold,
          bonus: units[0]?.permanentHpBonus,
          equipment: [...looseItems.filter((item) => item.type !== "drink"), ...units.map((unit) => unit.item)].filter(Boolean).map((item) => item.uid).sort((a, b) => a - b) };
      });
      await restored.context.close();
      assert.deepEqual(actual, { units: [2], drinks: [2], gold: fixture.expectedGold, bonus: 9, equipment: fixture.equipment }, `merge recovery at ${elapsed}ms must commit each reward once without losing equipment or growth`);
    }
  });

  await check("automatic merges retain the same resale cap as direct shop merges", async () => {
    const results = [];
    for (const direct of [false, true]) {
      const { page, context } = await openGame();
      results.push(await page.evaluate((direct) => {
        const game = window.__foodAnimals;
        const state = game.state;
        state.board.fill(null);
        state.bench.fill(null);
        state.gold = 500;
        const costs = [];
        for (let i = 0; i < 3; i++) {
          state.shop[0] = game.makeUnit("taco_tiger", 2);
          state.shopSales[0] = true;
          const before = state.gold;
          if (!game.buyShopToSlot(0, "bench", direct && i === 2 ? 0 : i)) throw new Error("purchase failed");
          if (i < 2 || !direct) costs.push(before - state.gold);
        }
        window.advanceTime(4000);
        const unit = state.bench.find(Boolean);
        return { tier: unit.tier, purchaseGold: unit.purchaseGold, sellValue: game.sellValue(unit), costs };
      }, direct));
      await context.close();
    }
    assert.equal(results[0].tier, 3);
    assert.equal(results[0].purchaseGold, results[0].costs.reduce((sum, value) => sum + value, 0), "automatic merge must retain actual purchase costs");
    assert.equal(results[0].purchaseGold, results[1].purchaseGold);
    assert.equal(results[0].sellValue, results[1].sellValue);
  });

  await check("mobile story controls activate music and SFX on fresh load", async () => {
    for (const action of ["advance", "skip", "back"]) {
      const { page, context } = await openGame({ mobile: true, route: "?screen=conversation&story=level10&reality=horror" });
      await page.evaluate(() => {
        window.__foodAnimals.state.activeStory.index = 1;
        window.advanceTime(1000);
      });
      await page.locator(`[data-mobile-story-action="${action}"]`).click();
      await page.waitForFunction(() => new Set(window.__recoveryAudioStarted).size >= 2, {}, { polling: 100, timeout: 5000 });
      const audio = await page.evaluate(() => {
        const { music, sfx } = JSON.parse(window.render_game_to_text_full());
        return { music: music.armed, sfx: sfx.armed };
      });
      await context.close();
      assert.deepEqual(audio, { music: true, sfx: true }, `${action} must activate audio`);
    }
  });

  await check("fast burners tick burn damage, decoys stand in front and intercept, dead units stay dead, and 4x speed matches 1x", async () => {
    const { page, context } = await openGame({ route: "?seed=phase1-combat-check" });
    try {
      const combat = await page.evaluate(() => {
        const g = window.__foodAnimals;
        const s = g.state;
        // 1) Fast burner (pepper_prawn speed 0.84s < 1.0s) still ticks burn damage.
        s.board.fill(null);
        s.board[5] = g.makeUnit("pepper_prawn", 1);
        g.startBattle();
        s.phaseTransition = null;
        const burnBattle = s.battle;
        s.battleSpeedIndex = 1;
        burnBattle.enemyDrinks = [];
        burnBattle.enemies = burnBattle.enemies.slice(0, 1);
        const burner = burnBattle.allies[0];
        burner.maxHp = 5000; burner.hp = 5000;
        const dummy = burnBattle.enemies[0];
        dummy.ability = "basic"; dummy.traits = [];
        dummy.maxHp = 5000; dummy.hp = 5000; dummy.shield = 0; dummy.atk = 0; dummy.cooldown = 999; dummy.item = null;
        window.advanceTime(3500);
        const burnStatusEvents = burnBattle.ledger.events.filter((event) => event.kind === "status" && event.targetUid === dummy.uid);

        // 2) Decoy stands in front of owner and absorbs hits before owner takes damage.
        s.phase = "prep"; s.battle = null; s.board.fill(null);
        s.board[5] = g.makeUnit("gingerbread_golem", 1);
        g.startBattle();
        s.phaseTransition = null;
        const decoyBattle = s.battle;
        const golem = decoyBattle.allies.find((u) => u.typeId === "gingerbread_golem" && !u.decoySourceUid);
        const decoy = decoyBattle.allies.find((u) => u.decoySourceUid === golem.uid);
        decoyBattle.enemies = decoyBattle.enemies.slice(0, 1);
        const enemy = decoyBattle.enemies[0];
        enemy.col = 2; enemy.row = 1; enemy.atk = 15; enemy.cooldown = 0.01; enemy.hp = 1000; enemy.maxHp = 1000;
        golem.cooldown = 999;
        const ownerHpBefore = golem.hp;
        const decoyHpBefore = decoy.hp;
        window.advanceTime(250);
        const decoyOutcome = {
          decoyInFront: decoy.x > golem.x,
          ownerUntouched: golem.hp === ownerHpBefore,
          decoyHit: decoy.hp < decoyHpBefore || decoy.dead,
        };

        // 3) Dead attacker killed by thorns does not resurrect via lifesteal or gain taunt/shield.
        s.phase = "prep"; s.battle = null; s.board.fill(null);
        const attacker = g.makeUnit("waffle_walrus", 1);
        attacker.item = g.makeItem("avocado_fan", 1);
        s.board[5] = attacker;
        g.startBattle();
        s.phaseTransition = null;
        const thornBattle = s.battle;
        const bAttacker = thornBattle.allies[0];
        bAttacker.ability = "taunt_guard";
        bAttacker.hp = 1; bAttacker.shield = 0; bAttacker.cooldown = 0.01;
        thornBattle.enemies = thornBattle.enemies.slice(0, 1);
        const thornTarget = thornBattle.enemies[0];
        thornTarget.ability = "thorns"; thornTarget.hp = 500; thornTarget.maxHp = 500; thornTarget.cooldown = 999; thornTarget.shield = 0;
        window.advanceTime(100);
        const deadAttackerCheck = {
          dead: bAttacker.dead,
          hp: bAttacker.hp,
          shield: bAttacker.shield,
          taunt: Boolean(bAttacker.taunt),
        };

        // 4) Back-row decoy crumble hits enemy frontliners (col=2), not enemy backliners (col=0).
        s.phase = "prep"; s.battle = null; s.board.fill(null);
        s.board[0] = g.makeUnit("gingerbread_golem", 1);
        g.startBattle();
        s.phaseTransition = null;
        const crumbleBattle = s.battle;
        const backDecoy = crumbleBattle.allies.find((u) => u.decoySourceUid);
        const frontEnemy = g.makeUnit("toast_tortoise", 1);
        const backEnemy = g.makeUnit("toast_tortoise", 1);
        frontEnemy.side = "enemy"; frontEnemy.col = 2; frontEnemy.row = 0; frontEnemy.hp = 200; frontEnemy.maxHp = 200; frontEnemy.cooldown = 999; frontEnemy.shield = 0;
        backEnemy.side = "enemy"; backEnemy.col = 0; backEnemy.row = 0; backEnemy.hp = 200; backEnemy.maxHp = 200; backEnemy.cooldown = 999; backEnemy.shield = 0;
        crumbleBattle.enemies = [frontEnemy, backEnemy];
        crumbleBattle.allies.forEach((u) => { u.cooldown = 999; });
        backDecoy.hp = 1;
        frontEnemy.cooldown = 0.01; frontEnemy.atk = 50;
        window.advanceTime(100);
        const crumbleCheck = {
          frontDamaged: frontEnemy.hp < 200,
          backUntouched: backEnemy.hp === 200,
        };

        return { burnStatusCount: burnStatusEvents.length, decoyOutcome, deadAttackerCheck, crumbleCheck };
      });
      assert.ok(combat.burnStatusCount >= 2, `fast burner must tick burn multiple times (got ${combat.burnStatusCount})`);
      assert.deepEqual(combat.decoyOutcome, { decoyInFront: true, ownerUntouched: true, decoyHit: true });
      assert.deepEqual(combat.deadAttackerCheck, { dead: true, hp: 0, shield: 0, taunt: false });
      assert.deepEqual(combat.crumbleCheck, { frontDamaged: true, backUntouched: true });
    } finally {
      await context.close();
    }

    // 5) 1x and 4x battle speeds simulate identically via fixed-step sub-stepping.
    const speedOutcomes = [];
    for (const speedIndex of [1, 3]) {
      const { page, context } = await openGame({ route: "?seed=speed-parity-seed" });
      try {
        speedOutcomes.push(await page.evaluate((speedIndex) => {
          const g = window.__foodAnimals;
          const s = g.state;
          s.board.fill(null);
          s.board[5] = g.makeUnit("churro_cheetah", 2);
          s.board[4] = g.makeUnit("pepper_prawn", 2);
          s.board[2] = g.makeUnit("toast_tortoise", 2);
          g.startBattle();
          s.phaseTransition = null;
          s.battleSpeedIndex = speedIndex;
          const steps = speedIndex === 3 ? 250 : 1000;
          for (let i = 0; i < steps && s.phase === "battle"; i += 1) window.advanceTime(16);
          return {
            phase: s.phase,
            result: s.lastCombatLedger?.result || s.battle?.result || null,
            allyHp: (s.postCombatBattle || s.battle)?.allies.map((u) => u.hp) || [],
            enemyHp: (s.postCombatBattle || s.battle)?.enemies.map((u) => u.hp) || [],
          };
        }, speedIndex));
      } finally {
        await context.close();
      }
    }
    assert.deepEqual(speedOutcomes[1], speedOutcomes[0], "4x battle speed must match 1x outcomes");
  });

  await check("battle exit pauses combat, never leaks normalMenuReturn into save, and preserves battle-interrupt prep state", async () => {
    const { page, context } = await openGame();
    try {
      const snapshotCheck = await page.evaluate((key) => {
        const g = window.__foodAnimals;
        const s = g.state;
        s.board.fill(null);
        s.board[0] = g.makeUnit("taco_tiger", 1);
        s.hearts = 1;
        s.freeRolls = 2;
        s.rollsThisRound = 3;
        s.arenaHoldNotice = { arenaId: s.arenaId, arenaShort: "Hold" };
        g.startBattle();
        s.phaseTransition = null;
        const battleElapsedBeforeExit = s.battle.elapsed;
        s.battle.allies.forEach((u) => { u.hp = 1; u.shield = 0; });
        s.battle.enemies.forEach((u) => { u.atk = 999; u.cooldown = 0.01; });
        g.openOptionsMenu();
        s.optionsMenu.selected = "exit";
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        window.advanceTime(1000);
        window.dispatchEvent(new Event("pagehide"));
        const saved = JSON.parse(localStorage.getItem(key));
        return {
          elapsedAdvanced: s.battle ? s.battle.elapsed - battleElapsedBeforeExit : -1,
          phase: s.phase,
          runConcluded: s.runConcluded,
          savedTransition: saved?.snapshot?.state?.shopReturnStaticTransition || null,
          savedFreeRolls: saved?.snapshot?.state?.freeRolls,
          savedRollsThisRound: saved?.snapshot?.state?.rollsThisRound,
          savedHoldNotice: saved?.snapshot?.state?.arenaHoldNotice,
          record: saved,
        };
      }, storageKey);
      assert.equal(snapshotCheck.elapsedAdvanced, 0, "combat must stay paused behind the menu-exit curtain");
      assert.equal(snapshotCheck.phase, "battle");
      assert.equal(snapshotCheck.runConcluded, false, "battle must not conclude and delete the save behind the exit curtain");
      assert.equal(snapshotCheck.savedTransition, null, "normalMenuReturn transition must never be saved");
      assert.equal(snapshotCheck.savedFreeRolls, 2, "battle-interrupt save must preserve unused freeRolls");
      assert.equal(snapshotCheck.savedRollsThisRound, 3, "battle-interrupt save must preserve escalated rollsThisRound");
      assert.deepEqual(snapshotCheck.savedHoldNotice, { arenaId: snapshotCheck.record.snapshot.state.arenaId, arenaShort: "Hold" });
      // Also verify legacy save containing normalMenuReturn recovers without bouncing back to menu.
      const legacyRecord = structuredClone(snapshotCheck.record);
      legacyRecord.snapshot.state.shopReturnStaticTransition = { source: "normalMenuReturn", elapsed: 0, duration: 1.9, switchAt: 1.37, screenChanged: false };
      const restored = await openGame({ record: legacyRecord });
      try {
        await restored.page.evaluate(() => window.advanceTime(3000));
        assert.equal(await restored.page.evaluate(() => window.__foodAnimals.state.shopReturnStaticTransition), null);
        assert.equal(await restored.page.evaluate(() => window.__foodAnimals.state.freeRolls), 2);
        assert.equal(await restored.page.evaluate(() => window.__foodAnimals.state.rollsThisRound), 3);
      } finally {
        await restored.context.close();
      }
    } finally {
      await context.close();
    }
  });

  await check("cancelling Run Mode keeps active save; harness routes, corrupt saves, right-click, and queued item merges stay safe", async () => {
    // 1) Cancelling Run Mode selector on Start Menu must NOT erase active run.
    const menuContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const seedRecord = {
      active: true,
      route: "game.html",
      theme: "cozy",
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      markerOnly: false,
      snapshot: {
        version: 1,
        unitSeq: 5,
        runSeed: "keep-me",
        rngCalls: 1,
        savedAt: new Date().toISOString(),
        state: {
          phase: "prep", runMode: "story", round: 3, gold: 88, hearts: 9, shopLevel: 2,
          board: Array(9).fill(null), bench: Array(8).fill(null), itemBench: Array(8).fill(null), drinks: Array(6).fill(null),
          shop: Array(8).fill(null), shopFrozen: Array(8).fill(false), shopSales: Array(8).fill(false), shopUnlocked: [true, true, true, true, false, false, false, false],
          seenStoryMilestones: [],
        },
      },
      summary: { round: 3, phase: "prep", hearts: 9, gold: 88, shopLevel: 2 },
    };
    await menuContext.addInitScript(({ key, record }) => {
      localStorage.setItem(key, JSON.stringify(record));
    }, { key: storageKey, record: seedRecord });
    const menuPage = await menuContext.newPage();
    menuPage.on("pageerror", (error) => browserErrors.push(error.message));
    try {
      await menuPage.goto(`${baseUrl}/`);
      await menuPage.waitForFunction(() => Boolean(window.render_game_to_text));
      await menuPage.locator('[data-action="start"]').click();
      await menuPage.keyboard.press("Escape");
      const menuAfterCancel = await menuPage.evaluate((key) => ({
        stored: Boolean(localStorage.getItem(key)),
        continueVisible: !document.querySelector('[data-action="continue"]').hidden,
      }), storageKey);
      assert.deepEqual(menuAfterCancel, { stored: true, continueVisible: true }, "cancelling Run Mode must keep active run");
    } finally {
      await menuContext.close();
    }

    // 2) Harness route (?smoke=basic) must not overwrite an existing active campaign save.
    const harness = await openGame({ record: seedRecord, route: "?smoke=basic" });
    try {
      const preservedGold = await harness.page.evaluate((key) => JSON.parse(localStorage.getItem(key))?.snapshot?.state?.gold, storageKey);
      assert.equal(preservedGold, 88, "smoke route must not overwrite existing campaign save");
    } finally {
      await harness.context.close();
    }

    // 3) Corrupt / incompatible version save must fail gracefully without throwing.
    const corrupt = await openGame({
      record: { active: true, route: "game.html", snapshot: { version: 99, state: { phase: "prep", board: null } } },
      route: "?continue=1",
    });
    try {
      assert.equal(await corrupt.page.evaluate(() => window.__foodAnimals.state.phase), "prep");
    } finally {
      await corrupt.context.close();
    }

    // 4) Right-click does not strand canvas pointer, and queued item merge validates slots + blocks prep mutators.
    const { page, context } = await openGame();
    try {
      const checks = await page.evaluate(() => {
        const g = window.__foodAnimals;
        const s = g.state;
        const canvas = document.querySelector("#game");
        const rect = canvas.getBoundingClientRect();
        const rollX = rect.x + 800 / 1024 * rect.width;
        const rollY = rect.y + 56 / 640 * rect.height;
        const goldBeforeRightClick = s.gold;
        canvas.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 42, pointerType: "mouse", button: 2, clientX: rollX, clientY: rollY, bubbles: true }));
        // Notice: no pointerup (simulating browser context menu swallowing it); next primary pointer must still work.
        s.bench.fill(null);
        s.board.fill(null);
        s.bench[0] = g.makeUnit("taco_tiger", 1);
        const bx = rect.x + 70 / 1024 * rect.width;
        const by = rect.y + 600 / 640 * rect.height;
        canvas.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 43, pointerType: "touch", button: 0, clientX: bx, clientY: by, bubbles: true }));
        const touchDragStarted = Boolean(s.drag);
        window.dispatchEvent(new Event("blur"));
        const clearedOnBlur = s.drag === null;

        // Queued item merge must block prep mutators and reject stale slots at commit time.
        s.itemBench.fill(null);
        s.bench.fill(null);
        for (let i = 0; i < 3; i += 1) s.itemBench[i] = g.makeItem("berry_fizz", 1);
        s.activeStory = { id: "item-merge-guard", index: 0, beats: [{ speaker: "You", text: "Hold." }] };
        g.resolveItemMerges();
        const sellBlockedWhileQueued = !g.sellSelectedItem() && !g.moveUnitToOpenSlot("itemBench", 0, "itemBench", 3);
        const goldBeforeTamper = s.gold;
        // Simulate external slot tamper before commit.
        s.itemBench[1] = g.makeItem("garden_spritz", 1);
        g.advanceStoryConversation(true);
        window.advanceTime(5000);
        return {
          goldUnchangedOnRightClick: s.gold === goldBeforeRightClick,
          touchDragStarted,
          clearedOnBlur,
          sellBlockedWhileQueued,
          tamperedItemPreserved: s.itemBench[1]?.id === "garden_spritz",
          noFreeMergeGold: s.gold === goldBeforeTamper,
        };
      });
      assert.deepEqual(checks, {
        goldUnchangedOnRightClick: true,
        touchDragStarted: true,
        clearedOnBlur: true,
        sellBlockedWhileQueued: true,
        tamperedItemPreserved: true,
        noFreeMergeGold: true,
      });
    } finally {
      await context.close();
    }
  });

  await check("Phase 2 gameplay/UX: Fox direct merge, projected stats, enemy toppings, full-storage rewards, board-first merge, Start Menu & Opening VN", async () => {
    const { page, context } = await openGame({ route: "?seed=phase2-gameplay-check" });
    try {
      const gameplay = await page.evaluate(() => {
        const g = window.__foodAnimals;
        const s = g.state;

        // 1) Tier 2 Fortune Cookie Fox direct shop merge succeeds with 1 owned + 1 shop copy.
        s.board.fill(null); s.bench.fill(null); s.itemBench.fill(null); s.drinks.fill(null);
        s.board[0] = g.makeUnit("fortune_cookie_fox", 2);
        s.shop[0] = g.makeUnit("fortune_cookie_fox", 2);
        s.gold = 300;
        const foxMergeStarted = g.buyShopToSlot(0, "board", 0);
        window.advanceTime(4000);
        const foxTier = s.board[0]?.tier;

        // 2) Projected Team Stats: no quadratic damageBonusPct double-count & drink passives apply.
        s.board.fill(null); s.drinks.fill(null);
        s.board[4] = g.makeUnit("toast_tortoise", 1);
        const baseProj = JSON.parse(window.render_game_to_text_full()).teamStats.planning;
        const baseAtk = s.board[4].atk;
        s.bench[0] = g.makeItem("glass_candy", 3);
        g.attachItemFromBench(0, "board", 4);
        const toppedAtk = s.board[4].atk;
        const toppedProj = JSON.parse(window.render_game_to_text_full()).teamStats.planning;
        const dpsRatio = toppedProj.dps / baseProj.dps;
        const atkRatio = toppedAtk / baseAtk;
        const speedDrink = Object.values(window.FoodAnimalsItemData.ITEMS).find((item) => item.type === "drink" && item.drinkAttackSpeedPct > 0);
        const hpDrink = Object.values(window.FoodAnimalsItemData.ITEMS).find((item) => item.type === "drink" && item.drinkMaxHpPct > 0);
        s.drinks[1] = g.makeItem(speedDrink.id, 1); // row 1 covers board[4]
        const withSpeedDrink = JSON.parse(window.render_game_to_text_full()).teamStats.planning;
        s.drinks[4] = g.makeItem(hpDrink.id, 1); // col 1 covers board[4]
        const withBothDrinks = JSON.parse(window.render_game_to_text_full()).teamStats.planning;

        // 3) Story Mode enemies equip toppings once rounds progress (no longer starved to 0).
        let enemyToppingTotal = 0;
        for (let round = 6; round <= 14; round += 2) {
          s.round = round;
          s.enemyPreview = null;
          const enemies = g.ensureEnemyPreview();
          enemyToppingTotal += enemies.filter((u) => Boolean(u.item)).length;
        }
        s.round = 1; s.enemyPreview = null;

        // 4) Full bench + full itemBench still generates 3 post-battle reward choices.
        s.bench = s.bench.map(() => g.makeUnit("toast_tortoise", 1));
        s.itemBench = s.itemBench.map((_, idx) => g.makeItem(idx < 4 ? "berry_fizz" : "sunny_side_egg", 1));
        const fullStorageChoices = g.generateRewardChoices(true);

        // 5) Auto-merge prioritizes board over bench and preserves equipped topping.
        s.board.fill(null); s.bench.fill(null); s.itemBench.fill(null);
        s.board[2] = g.makeUnit("toast_tortoise", 1);
        s.board[2].item = g.makeItem("pickle_chip", 1);
        s.board[5] = g.makeUnit("toast_tortoise", 1);
        s.bench[0] = g.makeUnit("toast_tortoise", 1);
        g.resolveMerges();
        window.advanceTime(4000);
        const boardMergeResult = {
          onBoard: s.board[2]?.tier === 2,
          keptTopping: s.board[2]?.item?.id === "pickle_chip",
          benchCleared: s.bench[0] === null,
        };

        return {
          foxMergeStarted,
          foxTier,
          noDoubleCount: Math.abs(dpsRatio - atkRatio) < 0.08,
          drinkBoostedDps: withSpeedDrink.dps > toppedProj.dps,
          drinkBoostedHp: withBothDrinks.hp > withSpeedDrink.hp,
          enemyToppingTotal,
          fullStorageChoiceCount: fullStorageChoices.length,
          boardMergeResult,
        };
      });
      assert.equal(gameplay.foxMergeStarted, true);
      assert.equal(gameplay.foxTier, 3, "Tier 2 Fortune Fox direct merge must reach Tier 3");
      assert.equal(gameplay.noDoubleCount, true, "projected DPS must not double-count damageBonusPct");
      assert.equal(gameplay.drinkBoostedDps, true, "drink attack-speed passive must increase projected DPS");
      assert.equal(gameplay.drinkBoostedHp, true, "drink max-HP passive must increase projected HP");
      assert.ok(gameplay.enemyToppingTotal >= 3, `Story Mode enemies must equip toppings (got ${gameplay.enemyToppingTotal})`);
      assert.equal(gameplay.fullStorageChoiceCount, 3, "full storage must still offer 3 reward choices");
      assert.deepEqual(gameplay.boardMergeResult, { onBoard: true, keptTopping: true, benchCleared: true });
    } finally {
      await context.close();
    }

    // Start Menu theme music sync (M17) & iframe load error recovery + image restoration (H14).
    const menuContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    await menuContext.addInitScript(() => {
      localStorage.setItem("harvest-friends:horror-revealed:v1", "1");
      localStorage.setItem("harvest-friends:horror-menu-unlocked:v1", "1");
    });
    const menuPage = await menuContext.newPage();
    menuPage.on("pageerror", (error) => browserErrors.push(error.message));
    try {
      await menuPage.goto(`${baseUrl}/`);
      await menuPage.waitForFunction(() => Boolean(window.setStartMenuTheme));
      const musicTracks = await menuPage.evaluate(() => {
        window.setStartMenuTheme("cozy");
        const cozyTrack = JSON.parse(window.render_game_to_text()).settings.musicTrack;
        window.setStartMenuTheme("horror");
        const horrorTrack = JSON.parse(window.render_game_to_text()).settings.musicTrack;
        return { cozyTrack, horrorTrack };
      });
      assert.equal(musicTracks.cozyTrack, "market");
      assert.equal(musicTracks.horrorTrack, "horror-market");

      // Simulate iframe error during Start Run handoff: must unlock menu cleanly instead of softlocking.
      await menuPage.locator('[data-action="start"]').click();
      await menuPage.locator('[data-run-mode="infinite"]').click();
      await menuPage.waitForFunction(() => {
        const frame = document.querySelector(".campaign-frame");
        return frame && !frame.hidden && Boolean(frame.getAttribute("src"));
      }, null, { timeout: 6000 });
      await menuPage.evaluate(() => {
        document.querySelector(".campaign-frame").dispatchEvent(new Event("error"));
      });
      const recovered = await menuPage.evaluate(() => ({
        phase: JSON.parse(window.render_game_to_text()).phase,
        startDisabled: document.querySelector('[data-action="start"]').disabled,
        alertVisible: !document.querySelector(".campaign-load-error")?.hidden,
      }));
      assert.deepEqual(recovered, { phase: "menu", startDisabled: false, alertVisible: true });
    } finally {
      await menuContext.close();
    }

    // Opening VN keyboard accessibility (H15) & Back during completion (M19).
    const vnContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const vnPage = await vnContext.newPage();
    vnPage.on("pageerror", (error) => browserErrors.push(error.message));
    try {
      await vnPage.goto(`${baseUrl}/local-test-pages/opening-vn.html`);
      await vnPage.waitForSelector('[data-action="next"]');
      await vnPage.locator('[data-action="next"]').click();
      const indexAfterNext = await vnPage.evaluate(() => JSON.parse(window.render_game_to_text()).index);
      assert.equal(indexAfterNext, 1);
      await vnPage.locator('[data-action="back"]').focus();
      await vnPage.keyboard.press("Enter");
      const indexAfterKeyboardBack = await vnPage.evaluate(() => JSON.parse(window.render_game_to_text()).index);
      assert.equal(indexAfterKeyboardBack, 0, "pressing Enter while Back is focused must go back, not advance");

      // Skip to tutorial, then skip to complete, then immediately click Back to cancel completion cleanly.
      for (let i = 0; i < 4; i += 1) {
        await vnPage.locator('[data-action="skip"]').click();
        await vnPage.waitForTimeout(25);
      }
      assert.equal(await vnPage.evaluate(() => JSON.parse(window.render_game_to_text()).phase), "complete");
      await vnPage.locator('[data-action="back"]').click();
      await vnPage.waitForTimeout(900);
      const afterBackFromComplete = await vnPage.evaluate(() => ({
        phase: JSON.parse(window.render_game_to_text()).phase,
        curtainStuck: document.querySelector(".scene-transition-curtain").classList.contains("is-completing"),
        stillOnVn: location.pathname.endsWith("opening-vn.html"),
      }));
      assert.deepEqual(afterBackFromComplete, { phase: "tutorial", curtainStuck: false, stillOnVn: true });
    } finally {
      await vnContext.close();
    }
  });

  await check("root index.html Story Mode handoff flows through opening-vn into playable game without broken transition images", async () => {
    const e2eContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const e2ePage = await e2eContext.newPage();
    e2ePage.on("pageerror", (error) => browserErrors.push(error.message));
    try {
      await e2ePage.goto(`${baseUrl}/`, { waitUntil: "load" });
      await e2ePage.waitForSelector('[data-action="start"]');
      await e2ePage.locator('[data-action="start"]').click();
      await e2ePage.locator('[data-run-mode="story"]').click();

      // Wait for opening-vn iframe to finish loading and for scheduleCampaignMenuRelease to release menu images.
      await e2ePage.waitForFunction(
        () => document.body.dataset.campaignScreen === "opening"
          && document.body.dataset.campaignFrameReady === "true"
          && document.body.dataset.campaignAssetsReleased === "true",
        null,
        { timeout: 15000 },
      );

      // Verify menu transition image was released and stashed, then observe its restoration on game handoff.
      const releaseState = await e2ePage.evaluate(() => {
        const msg = document.querySelector(".start-transition-message");
        window.__gameHandoffObservedSrc = null;
        const observer = new MutationObserver(() => {
          if (document.body.dataset.campaignScreen === "game" && window.__gameHandoffObservedSrc === null) {
            window.__gameHandoffObservedSrc = document.querySelector(".start-transition-message")?.getAttribute("src") || "";
            observer.disconnect();
          }
        });
        observer.observe(document.body, { attributes: true, attributeFilter: ["data-campaign-screen"] });
        return {
          srcCleared: !msg?.getAttribute("src"),
          stashedSrc: Boolean(msg?.dataset.releasedSrc),
        };
      });
      assert.deepEqual(releaseState, { srcCleared: true, stashedSrc: true });

      // Skip Opening and Tutorial inside the embedded opening-vn iframe.
      const vnFrame = e2ePage.frameLocator(".campaign-frame");
      await vnFrame.locator('[data-action="skip"]').waitFor({ state: "visible", timeout: 10000 });
      for (let i = 0; i < 4; i += 1) {
        await vnFrame.locator('[data-action="skip"]').click();
        await e2ePage.waitForTimeout(40);
      }

      // Wait for parent index.html to receive opening-vn:complete and transition the iframe into playable game.html.
      await e2ePage.waitForFunction(
        () => document.body.dataset.campaignScreen === "game" && document.body.dataset.campaignFrameReady === "true",
        null,
        { timeout: 15000 },
      );
      const observedSrc = await e2ePage.evaluate(() => window.__gameHandoffObservedSrc);
      assert.ok(observedSrc && observedSrc.includes("assets/start-menu/"), `transition image must be restored on handoff (got ${JSON.stringify(observedSrc)})`);

      const gameFrameHandle = await e2ePage.locator(".campaign-frame").elementHandle();
      const gameFrame = await gameFrameHandle.contentFrame();
      await gameFrame.waitForFunction(() => Boolean(window.__foodAnimals?.state), null, { timeout: 10000 });
      const gameState = await gameFrame.evaluate(() => ({
        phase: window.__foodAnimals.state.phase,
        runMode: window.__foodAnimals.state.runMode,
        round: window.__foodAnimals.state.round,
        pathname: window.location.pathname,
      }));
      assert.equal(gameState.phase, "prep");
      assert.equal(gameState.runMode, "story");
      assert.equal(gameState.round, 1);
      assert.ok(gameState.pathname.endsWith("/local-test-pages/game.html"), `unexpected game frame path: ${gameState.pathname}`);

      // Self-review regressions:
      // 1) Direct shop merge onto a bare keeper must promote a topping from a consumed copy.
      // 2) Restoring a malformed snapshot with phase "battle" (no battle object) must be rejected.
      const gameRegressions = await gameFrame.evaluate((key) => {
        const g = window.__foodAnimals, s = g.state;
        s.board.fill(null); s.bench.fill(null); s.itemBench.fill(null);
        s.gold = 300;
        const bareBoard = g.makeUnit("toast_tortoise", 1);
        const toppedBench = g.makeUnit("toast_tortoise", 1);
        toppedBench.item = g.makeItem("maple_leaf", 1);
        const toppingUid = toppedBench.item.uid;
        s.board[0] = bareBoard;
        s.bench[0] = toppedBench;
        s.shop[0] = g.makeUnit("toast_tortoise", 1);
        s.shopSales[0] = null;
        const directMerged = g.buyShopToSlot(0, "board", 0);
        window.advanceTime(5000);
        const promotedUid = s.board[0]?.item?.uid || null;

        s.round = 4;
        g.saveCurrentRun({ silent: true });
        const savedRecord = JSON.parse(localStorage.getItem(key));
        return { directMerged, tier: s.board[0]?.tier, promotedMatches: promotedUid === toppingUid, savedRecord };
      }, storageKey);
      assert.equal(gameRegressions.directMerged, true);
      assert.equal(gameRegressions.tier, 2);
      assert.equal(gameRegressions.promotedMatches, true);

      const badBattleRecord = structuredClone(gameRegressions.savedRecord);
      badBattleRecord.snapshot.state.phase = "battle";
      const badBattleGame = await openGame({ record: badBattleRecord });
      try {
        const loaded = await badBattleGame.page.evaluate(() => ({
          phase: window.__foodAnimals.state.phase,
          round: window.__foodAnimals.state.round,
        }));
        assert.deepEqual(loaded, { phase: "prep", round: 1 }, "malformed phase:battle save must be rejected");
      } finally {
        await badBattleGame.context.close();
      }

      // 3) After menu asset release, duplicate/out-of-screen opening-vn:complete is ignored while on "game",
      //    and a valid opening-stage handoff strips disallowed query params and recovers cleanly on iframe error.
      await e2ePage.waitForFunction(
        () => document.body.dataset.campaignAssetsReleased === "true",
        null,
        { timeout: 6000 },
      );
      const frameSrcBeforeDuplicate = await e2ePage.evaluate(() => document.querySelector(".campaign-frame").getAttribute("src") || "");
      await e2ePage.evaluate(() => {
        window.dispatchEvent(new MessageEvent("message", {
          origin: window.location.origin,
          source: document.querySelector(".campaign-frame").contentWindow,
          data: { type: "food-animals:opening-vn:complete", targetUrl: "local-test-pages/game.html?runMode=infinite" },
        }));
      });
      const frameSrcAfterDuplicate = await e2ePage.evaluate(() => document.querySelector(".campaign-frame").getAttribute("src") || "");
      assert.equal(frameSrcAfterDuplicate, frameSrcBeforeDuplicate, "opening-vn:complete must be ignored when campaignScreen is not opening");

      await e2ePage.evaluate(() => {
        document.body.dataset.campaignScreen = "opening";
        window.dispatchEvent(new MessageEvent("message", {
          origin: window.location.origin,
          source: document.querySelector(".campaign-frame").contentWindow,
          data: { type: "food-animals:opening-vn:complete", targetUrl: "local-test-pages/game.html?mode=debug&theme=bogus&runMode=infinite" },
        }));
      });
      const sanitizedFrameSrc = await e2ePage.evaluate(() => document.querySelector(".campaign-frame").getAttribute("src") || "");
      assert.ok(sanitizedFrameSrc.includes("runMode=infinite"), `valid runMode should pass through (${sanitizedFrameSrc})`);
      assert.ok(!sanitizedFrameSrc.includes("mode=debug"), `disallowed mode must be stripped (${sanitizedFrameSrc})`);
      assert.ok(!sanitizedFrameSrc.includes("theme=bogus"), `disallowed theme must be stripped (${sanitizedFrameSrc})`);
      await e2ePage.evaluate(() => {
        document.querySelector(".campaign-frame").dispatchEvent(new Event("error"));
      });
      const menuRecovered = await e2ePage.evaluate(() => ({
        phase: JSON.parse(window.render_game_to_text()).phase,
        hasAlert: !document.querySelector(".campaign-load-error")?.hidden,
        transitionImageRestored: Boolean(document.querySelector(".start-transition-message")?.getAttribute("src")),
      }));
      assert.deepEqual(menuRecovered, { phase: "menu", hasAlert: true, transitionImageRestored: true });
    } finally {
      await e2eContext.close();
    }
  });

  await check("Phase 4 gameplay & lifecycle: brine coaster side, symmetric Fresh cleanse, sell item merge, board-bench swap, scout upgrade, compacted ledger, and offline exit", async () => {
    const { page, context } = await openGame();
    try {
      const checks = await page.evaluate(() => {
        const g = window.__foodAnimals, s = g.state;
        // 1) Board <-> Bench unit swap via drag helper (moveUnitToOpenSlot)
        s.board.fill(null); s.bench.fill(null); s.itemBench.fill(null); s.drinks.fill(null);
        const boardUnit = g.makeUnit("toast_tortoise", 1);
        const benchUnit = g.makeUnit("taco_tiger", 1);
        s.board[0] = boardUnit;
        s.bench[0] = benchUnit;
        const swapped = g.moveUnitToOpenSlot("board", 0, "bench", 0);
        const swapWorked = swapped && s.board[0]?.uid === benchUnit.uid && s.bench[0]?.uid === boardUnit.uid;

        // 2) upgradeShop decrements arenaScout.shopsRemaining
        s.gold = 300;
        s.shopLevel = 1;
        s.arenaScout = { arenaId: "sunny_breakfast_patio", arenaShort: "Patio", traitIds: ["breakfast"], shopsRemaining: 1 };
        g.upgradeShop();
        const scoutClearedOnUpgrade = s.arenaScout === null;

        // 3) sellOwnedUnit returning a topping triggers item merge when 2 copies already exist
        s.board.fill(null); s.bench.fill(null); s.itemBench.fill(null);
        s.itemBench[4] = g.makeItem("maple_leaf", 1);
        s.itemBench[5] = g.makeItem("maple_leaf", 1);
        const holder = g.makeUnit("toast_tortoise", 1);
        holder.item = g.makeItem("maple_leaf", 1);
        s.board[0] = holder;
        s.selected = { area: "board", index: 0 };
        g.sellSelectedUnit();
        window.advanceTime(5000);
        const mergedToppings = [...s.itemBench, ...s.bench].filter((e) => e?.id === "maple_leaf");
        const sellTriggeredItemMerge = mergedToppings.length === 1 && mergedToppings[0].tier === 2;

        // 4) Symmetric Fresh (stage 2 = 4 units) cleanse vs Ocean opening slow + Brine drink toss launches from ally coaster
        s.board.fill(null); s.bench.fill(null); s.itemBench.fill(null); s.drinks.fill(null);
        s.board[0] = g.makeUnit("herb_hare", 1);
        s.board[1] = g.makeUnit("cucumber_cobra", 1);
        s.board[2] = g.makeUnit("green_juice_goose", 1);
        s.board[3] = g.makeUnit("avocado_axolotl", 1);
        const brineDrink = Object.values(window.FoodAnimalsItemData.ITEMS).find((i) => i.drinkPulseType === "brine");
        s.drinks[0] = g.makeItem(brineDrink.id, 2);
        s.enemyPreview = {
          round: s.round,
          units: [g.makeUnit("sushi_seal", 1), g.makeUnit("kelp_koala", 1)],
          drinks: Array(6).fill(null),
          plan: null,
        };
        g.startBattle();
        s.phaseTransition = null;
        const allyFreshCleansed = s.battle.allies.every((u) => !u.slowed);
        s.battle.allies.forEach((u) => { u.cooldown = 99; u.hp = u.maxHp = 5000; });
        s.battle.enemies.forEach((u) => { u.cooldown = 99; u.hp = u.maxHp = 5000; u.row = 0; });
        s.battle.drinkTosses = [];
        s.battle.allyDrinks[0].drinkPulseTimer = 0.01;
        window.advanceTime(100);
        const brineToss = s.battle.drinkTosses.find((t) => t.kind === "brine");
        const brineFromAllySide = Boolean(brineToss && brineToss.side === "ally");

        // 5) Compacted ledger blocks openCombatLedgerReview
        s.phase = "result";
        s.battle = null;
        s.lastCombatLedger = { result: "win", heartDamage: 0, compacted: true, units: {}, events: [], frames: [] };
        const openedCompactedLedger = g.openCombatLedgerReview();

        return {
          swapWorked,
          scoutClearedOnUpgrade,
          sellTriggeredItemMerge,
          allyFreshCleansed,
          brineFromAllySide,
          openedCompactedLedger,
        };
      });
      assert.deepEqual(checks, {
        swapWorked: true,
        scoutClearedOnUpgrade: true,
        sellTriggeredItemMerge: true,
        allyFreshCleansed: true,
        brineFromAllySide: true,
        openedCompactedLedger: false,
      });

      // 6) Fresh unrevealed run ignores 'h' spoiler hotkey; second-click exit without saving escapes disabled storage
      await page.evaluate(() => {
        localStorage.removeItem("harvest-friends:horror-revealed:v1");
        localStorage.removeItem("harvest-friends:horror-menu-unlocked:v1");
        localStorage.removeItem("harvest-friends:game-completed:v1");
        window.__foodAnimals.state.phase = "prep";
        window.__foodAnimals.state.realityBroken = false;
        window.__foodAnimals.state.realityOverride = null;
      });
      await page.keyboard.press("h");
      const realityAfterH = await page.evaluate(() => window.__foodAnimals.state.realityOverride);
      assert.equal(realityAfterH, null, "fresh unrevealed run must ignore h spoiler hotkey");

      // Drive real Enter x2 with storage blocked to confirm 1st warns & 2nd exits cleanly.
      await page.evaluate((key) => {
        window.__origSetItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (name, value) {
          if (name === key) throw new DOMException("blocked", "QuotaExceededError");
          return window.__origSetItem.call(this, name, value);
        };
        window.__foodAnimals.openOptionsMenu();
        window.__foodAnimals.state.optionsMenu.selected = "exit";
      }, storageKey);
      await page.keyboard.press("Enter");
      const afterFirstBlockedExit = await page.evaluate(() => ({
        open: window.__foodAnimals.state.optionsMenu.open,
        transition: Boolean(window.__foodAnimals.state.shopReturnStaticTransition),
      }));
      assert.deepEqual(afterFirstBlockedExit, { open: true, transition: false });
      await page.keyboard.press("Enter");
      const afterSecondBlockedExit = await page.evaluate(() => {
        Storage.prototype.setItem = window.__origSetItem;
        return {
          open: window.__foodAnimals.state.optionsMenu.open,
          transitionSource: window.__foodAnimals.state.shopReturnStaticTransition?.source || null,
        };
      });
      assert.deepEqual(afterSecondBlockedExit, { open: false, transitionSource: "normalMenuReturn" });
    } finally {
      await context.close();
    }
  });
  assert.deepEqual(browserErrors, [], "recovery checks must not produce browser exceptions");
} finally {
  await browser.close();
  server?.kill();
}
if (failures.length) throw new Error(`${failures.length} recovery checks failed: ${failures.join(", ")}`);
