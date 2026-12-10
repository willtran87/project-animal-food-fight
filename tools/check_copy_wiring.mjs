// Exercises the real copyPresentation.create(...) wiring in src/game.js. check_copy_presentation
// uses stand-in dependencies, so only this check notices a miswired realityBroken, isDrink/isItem
// or isCatalogLine argument.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { runtimeEntryGroups } from "./runtime-entry-groups.mjs";
import { baseUrl, ensureServer, loadPlaywright, repoRoot } from "./visual-check-helpers.mjs";

const hook = "window.__foodAnimals = {";
let source = runtimeEntryGroups.game.map((name) => fs.readFileSync(path.join(repoRoot, `src/${name}.js`), "utf8")).join("\n");
assert.equal(source.split(hook).length, 2, "Expected exactly one debug hook in the game bundle source");
source = source.replace(hook, `window.__copyWiringTest = {
  displayUnitFormName, displayUnitShort, displayEntryTypeLabel, itemRailLabel, makeFinalBossUnit,
  FINAL_BOSS_TYPE_ID, FINAL_BOSS_MINION_TYPE_ID,
}; ${hook}`);

const server = await ensureServer();
const browser = await loadPlaywright().chromium.launch({ headless: true });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await context.addInitScript(() => { window.requestAnimationFrame = () => 0; });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/dist/game.bundle.js*", (route) => route.fulfill({ contentType: "text/javascript", body: source }));
  await page.goto(`${baseUrl}/local-test-pages/game.html?smoke=basic&seed=copy-wiring`);
  await page.waitForFunction(() => window.__copyWiringTest && window.__foodAnimals, {}, { polling: 100 });
  const result = await page.evaluate(() => {
    const g = window.__foodAnimals, t = window.__copyWiringTest, s = g.state;
    const themes = g.copyThemes;
    const out = {};
    // Override must win over the story flag in both directions.
    s.realityBroken = true; s.realityOverride = false;
    out.cozyOverride = g.currentCopyThemeId();
    s.realityBroken = false; s.realityOverride = true;
    out.horrorOverride = g.currentCopyThemeId();
    s.realityOverride = null; s.realityBroken = true;
    out.storyHorror = g.currentCopyThemeId();

    for (const mode of ["cozy", "horror"]) {
      s.realityOverride = mode === "horror";
      const drink = g.makeItem("bean_brew", 1);
      const topping = g.makeItem("sunny_side_egg", 1);
      const boss = t.makeFinalBossUnit(t.FINAL_BOSS_TYPE_ID);
      const minion = t.makeFinalBossUnit(t.FINAL_BOSS_MINION_TYPE_ID, { tier: 5 });
      out[mode] = {
        drinkRail: t.itemRailLabel(drink),
        toppingRail: t.itemRailLabel(topping),
        drinkType: t.displayEntryTypeLabel(drink),
        toppingType: t.displayEntryTypeLabel(topping),
        unitType: t.displayEntryTypeLabel(g.makeUnit("toast_tortoise", 1)),
        bossName: t.displayUnitFormName(boss),
        bossShort: t.displayUnitShort(boss),
        minionName: t.displayUnitFormName(minion),
        minionShort: t.displayUnitShort(minion),
        catalogName: t.displayUnitFormName(g.makeUnit("toast_tortoise", 2)),
        // pepper_prawn has no authored horror form names, so only the catalog gate decides it.
        genericName: t.displayUnitFormName(g.makeUnit("pepper_prawn", 2)),
        genericShort: t.displayUnitShort(g.makeUnit("pepper_prawn", 2)),
        expected: {
          drink: mode === "horror" ? themes.horror.ui.types.drink : "Drink",
          topping: mode === "horror" ? themes.horror.ui.types.topping : "Topping",
          food: mode === "horror" ? themes.horror.ui.types.food : "Food animal",
          bossName: boss.name, bossShort: boss.short, minionName: minion.name, minionShort: minion.short,
          prawnFormOverride: Boolean(themes.horror.units?.pepper_prawn?.forms?.["2"]),
          genericName: mode === "horror"
            ? `${themes.horror.units?.pepper_prawn?.lineName || g.makeUnit("pepper_prawn", 2).lineName} Mk 2`
            : g.makeUnit("pepper_prawn", 2).name,
          genericShort: mode === "horror"
            ? (themes.horror.units?.pepper_prawn?.short ? `${themes.horror.units.pepper_prawn.short} 2` : null)
            : g.makeUnit("pepper_prawn", 2).short || g.makeUnit("pepper_prawn", 2).name,
          catalogName: themes.horror.units?.toast_tortoise?.forms?.["2"]?.name
            || `${themes.horror.units?.toast_tortoise?.lineName || "Toast Tortoise"} Mk 2`,
        },
      };
    }
    return out;
  });
  assert.equal(result.cozyOverride, "cozy", "realityOverride=false must force cozy copy even after the story break");
  assert.equal(result.horrorOverride, "horror", "realityOverride=true must force horror copy");
  assert.equal(result.storyHorror, "horror", "Without an override, the story break selects horror copy");
  for (const mode of ["cozy", "horror"]) {
    const r = result[mode];
    assert.equal(r.drinkRail, r.expected.drink, `${mode}: drink rail label`);
    assert.equal(r.toppingRail, r.expected.topping, `${mode}: topping rail label`);
    assert.equal(r.drinkType, r.expected.drink, `${mode}: drink type label`);
    assert.equal(r.toppingType, r.expected.topping, `${mode}: topping type label`);
    assert.equal(r.unitType, r.expected.food, `${mode}: unit type label`);
    assert.equal(r.bossName, r.expected.bossName, `${mode}: final boss keeps its authored name`);
    assert.equal(r.bossShort, r.expected.bossShort, `${mode}: final boss keeps its authored short name`);
    assert.equal(r.minionName, r.expected.minionName, `${mode}: tier-5 minion keeps its authored name`);
    assert.equal(r.minionShort, r.expected.minionShort, `${mode}: tier-5 minion keeps its authored short name`);
  }
  assert.equal(result.horror.catalogName, result.horror.expected.catalogName, "Catalog units still use horror copy");
  assert.equal(result.horror.expected.prawnFormOverride, false, "pepper_prawn must stay without authored horror forms to exercise the catalog gate");
  for (const mode of ["cozy", "horror"]) {
    const r = result[mode];
    assert.equal(r.genericName, r.expected.genericName, `${mode}: catalog line without horror forms`);
    assert.equal(r.genericShort, r.expected.genericShort ?? r.expected.genericName, `${mode}: catalog line short without horror forms`);
  }
  assert.notEqual(result.horror.catalogName, result.cozy.catalogName);
  assert.deepEqual(errors, []);
  console.log("Copy wiring passed: reality override, item/drink classification, catalog-only generic horror names.");
} finally { await browser.close(); server?.kill(); }
