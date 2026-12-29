# Runtime Architecture

Project Animal Food Fight is a static browser game with no framework runtime. HTML pages load `src/app-scripts.js`, which selects a generated entry bundle. `tools/build_runtime_bundles.mjs` concatenates the ordered classic scripts itself, minifies the result with esbuild's `transform` API, and emits external v3 `.map` sourcemaps remapped to individual `../src/*.js` files. Nothing is bundled and no imports are resolved, so each source file must stay a self-contained IIFE with no `import`/`export`; each helper publishes a small `window.FoodAnimals...` API for later scripts to consume.

The current shape is intentionally split between lightweight entry screens and one large game orchestrator:

- `index.html` is the root campaign shell. It renders the start menu and embeds the opening VN or game route in an iframe so `/` stays stable during the campaign.
- `local-test-pages/start-menu.html`, `local-test-pages/opening-vn.html`, and `local-test-pages/game.html` are direct harnesses for isolated screen checks.
- `src/start-menu.js` handles DOM menu navigation, field-guide browsing, audio settings, run-mode selection, root iframe handoff, and menu-only effects.
- `src/opening-vn.js` handles the opening/tutorial visual-novel flow and notifies the parent shell when the tutorial is complete.
- `src/game.js` owns the full canvas game state, combat loop, shop loop, story gates, route harness, rendering order, and browser test hooks.
- Smaller `src/*-runtime.js`, `src/*-canvas.js`, and `src/*-data.js` files keep reusable logic and static data out of the main file while still loading as classic scripts.

## Entry Flow

```mermaid
flowchart TD
  Browser["Browser opens / or a local test page"]
  Root["index.html root campaign shell"]
  StartDirect["local-test-pages/start-menu.html"]
  OpeningDirect["local-test-pages/opening-vn.html"]
  GameDirect["local-test-pages/game.html"]
  Loader["src/app-scripts.js"]
  Start["src/start-menu.js"]
  Opening["src/opening-vn.js"]
  Game["src/game.js"]
  Frame[".campaign-frame iframe"]
  Complete["food-animals:opening-vn:complete message"]

  Browser --> Root
  Browser --> StartDirect
  Browser --> OpeningDirect
  Browser --> GameDirect
  Root --> Loader
  StartDirect --> Loader
  OpeningDirect --> Loader
  GameDirect --> Loader
  Loader --> Start
  Loader --> Opening
  Loader --> Game
  Start -- "Start Run / Continue Run" --> Frame
  Frame --> Opening
  Opening --> Complete
  Complete --> Start
  Start -- "loads game route in same iframe" --> Game
```

## Script Loading Contract

`tools/runtime-entry-groups.mjs` is the source of truth for script order within each bundle. Its `runtimeEntryGroups` entries must keep dependencies before consumers. The game group loads helpers, rendering utilities, route/test utilities, static data, and finally `src/game.js`. `src/app-scripts.js` selects the generated bundle and its content-hashed cache token.

```mermaid
flowchart LR
  AppScripts["tools/runtime-entry-groups.mjs (build order)"]
  StartGroup["startMenu group"]
  OpeningGroup["openingVn group"]
  GameGroup["game group"]

  AppScripts --> StartGroup
  AppScripts --> OpeningGroup
  AppScripts --> GameGroup

  StartGroup --> StartDeps["theme/audio/field-guide/storage/lob runtimes"]
  StartDeps --> StartMenu["src/start-menu.js"]

  OpeningGroup --> OpeningDeps["audio settings/runtime"]
  OpeningDeps --> OpeningVN["src/opening-vn.js"]

  GameGroup --> RuntimeHelpers["canvas, audio, shop, storage, drag, codex, reward, ledger, battle, merge, status helpers"]
  RuntimeHelpers --> DataModules["presentation, copy, story, trait/arena, unit, item, economy/enemy, rarity, status data"]
  DataModules --> GameMain["src/game.js"]
```

Maintenance notes:

- Add a new browser-loaded script to the right `runtimeEntryGroups` entry before any file that reads its `window.FoodAnimals...` export.
- After changing browser-loaded scripts or styles, run `npm run build:runtime` (which automatically updates script and stylesheet content-hashed cache tokens via `update:script-versions`).
- `npm run check:runtime-bundles` verifies bundle and external `.map` sourcemap freshness; `npm run check:start-menu-parity` verifies `index.html` and `local-test-pages/start-menu.html` stay structurally aligned; `npm run check:assets` validates literal asset and source references.

## Module Families

The codebase uses classic script globals rather than imports. Most helper files export exactly one object:

| Family | Typical files | Responsibility |
| --- | --- | --- |
| Entry screens | `start-menu.js`, `opening-vn.js`, `game.js` | Boot visible screens, bind events, own high-level state. |
| Data | `unit-data.js`, `item-data.js`, `story-data.js`, `copy-data.js`, `presentation-data.js`, `trait-arena-data.js`, `economy-enemy-data.js`, `rarity-shop-data.js`, `status-effect-data.js` | Static catalogs, tuning, copy, sprite paths, story beats, and layout constants. |
| Runtime rules | `shop-flow-runtime.js`, `shop-transaction-runtime.js`, `merge-runtime.js`, `battle-flow-runtime.js`, `battle-ability-runtime.js`, `battle-item-runtime.js`, `enemy-team-runtime.js`, `reward-runtime.js`, `status-runtime.js`, `run-storage.js` | Pure or mostly pure decisions used by `game.js` and unit-tested by `npm run check:logic`. |
| Canvas drawing | `canvas-ui.js`, `canvas-text.js`, `card-canvas.js`, `battle-canvas.js`, `slot-canvas.js`, `codex-canvas.js`, `combat-ledger-canvas.js`, `transition-canvas.js`, `story-canvas.js`, `reality-fx-canvas.js`, `selected-panel-canvas.js` | Shared drawing, layout, hit geometry, and animation helpers for the single canvas game surface. |
| Browser services | `audio-settings.js`, `audio-runtime.js`, `runtime-assets.js`, `rng-runtime.js`, `dynamic-asset-manifest.js`, `route-harness.js`, `interaction-runtime.js`, `drag-drop-runtime.js`, `options-menu-runtime.js`, `food-lob-runtime.js`, `field-guide-runtime.js` | Local storage, audio, seeded randomness, dynamic asset manifests, asset caching, route params, input helpers, DOM effects, and test harness support. |

## Copy Presentation Boundary

`src/copy-presentation.js` owns cozy/horror copy lookup, unit/catalog/item names, type labels, terminology, UI colors, and arena presentation. `FoodAnimalsCopyPresentation.create` receives copy data, arena colors, the live `realityBroken` callback, the existing entry classifiers, and `isCatalogLine`. It returns a frozen helper API without reading state during construction.

In horror mode, units without authored horror copy get generic `<line> Mk <tier>` names, but only for shop-catalog lines (`isCatalogLine`). Units outside the catalog, such as the final boss, its minions and the giraffe boss, keep their own authored `name` and `short`.

The module does not own game state, caches, DOM/canvas objects, timers, randomness, or saves. Theme selection is evaluated on every call, so story-driven and manual theme changes remain live. Arena presentation returns cloned effect objects. Theme transitions, generated-text caching, and mechanical item descriptions remain in `game.js`.

`npm run check:copy-presentation` covers catalog unit tiers 1-4, the non-catalog boss and minion lines (minion tiers 1-5), items, arenas, theme switching, fallbacks, and read-only inputs (game data is wrapped by `tools/read_only_guard.mjs` so any write throws; `npm run check:read-only-guard` tests the guard itself). It uses stand-in dependencies, so `npm run check:copy-wiring` loads the real game in a browser and checks the `create(...)` wiring in `game.js`: reality override vs. story flag, drink/topping classification, and catalog-only generic names. Keep future extractions equally bounded: establish a baseline, move behavior without redesigning it, compare outputs, and run the full check suite before expanding scope.

## Ledger Statistics Boundary

`src/combat-ledger-runtime.js` owns whole-battle and per-frame ledger summaries through `teamStats` and `frameTeamStats`, plus the existing numeric presentation rule exposed as `statNumber`. These helpers only read supplied ledger data; event capture, battle updates, replay selection, rendering, and saving remain with their existing owners. `game.js` delegates through thin wrappers to preserve its call sites.

Whole-battle status-damage and absorbed-shield summaries prefer finite retained counters, including zero, and fall back to events for older ledgers. A replay frame owns the events in `(previous timestamp, current timestamp]`; the first frame includes time-zero events, and among frames sharing a timestamp the earliest owns them. `src/combat-ledger-capture.js` adds each event to its frame's `allyFlow` totals as it is recorded, so `frameTeamStats` stays exact after the event history is trimmed to `COMBAT_LEDGER_MAX_EVENTS`. Ledgers whose frames lack `allyFlow` (older saves) are recounted from retained events. `frameIndexForEvent` maps an event to the frame that owns it, and `nearestEventForFrame` prefers the latest event inside the frame's window.

`teamStats` and the projected team stats return unrounded rates (`dps`, `incomingPerSecond`, `sustainPerSecond`, `effectiveDps`, `dotPerTick`). `formatRate` (used by `formatStatRate` in `game.js`) rounds them once for display, picking one decimal or a whole number from the 0.1-rounded value; `roundedTeamStatRates` gives a compact 0.1-rounded copy for `render_game_to_text`. The ledger's "big moments" filter sizes a hit by `amount` (already HP plus shield), falling back to `hpDamage + shieldDamage` for events without it.

These rules are covered by `npm run check:ledger-statistics`, including frame totals under event trimming (checked against a full recount), event/frame mapping, rate rounding, array/record unit formats, invalid frame indices, and read-only inputs.

## Game State Flow

`src/game.js` maintains a single mutable `state` object and advances it through prep, battle, result, story, transition, and victory overlays. The state is serialized through `FoodAnimalsRunStorage` for active-run continuation when possible.

```mermaid
stateDiagram-v2
  [*] --> RouteBoot
  RouteBoot --> Prep: normal run or smoke route
  RouteBoot --> Story: conversation/story route
  RouteBoot --> Battle: start=battle route
  Prep --> Prep: shop, buy, sell, freeze, merge, equip, rewards
  Prep --> Battle: deploy/start battle
  Battle --> Result: battle timeout or team defeated
  Result --> Prep: claim result and advance/retry
  Result --> MenuReturn: cozy run over
  Result --> RebootStatic: horror defeat or final transitions
  Prep --> Story: milestone gate
  Story --> Prep: story complete
  Battle --> Level10Reveal: wave 10 boss resolved
  Level10Reveal --> Story: T.A.B.S. reveal story
  Battle --> FinalVictory: wave 20 cleared
  FinalVictory --> MenuReturn: reboot to menu
  MenuReturn --> [*]
```

Important state layers:

- Board/shop/bench/item state drives the prep loop and drag/drop behavior.
- Battle state is derived from deployed allies plus generated enemies; it records frames/events into the combat ledger.
- Story state is layered on top of prep/battle routes and can force horror copy/art when the milestone requires reality to be broken.
- Transition state blocks certain actions while visual handoffs play.
- Persistent run records include the active route, run mode, round, hearts/hull, gold/scrap, shop level, team, bench, item storage, story progress, and reality flags.

## Data Flow

```mermaid
flowchart TB
  UnitData["unit-data.js<br/>catalog, cozy sprites, horror sprites, defeat stills"]
  ItemData["item-data.js<br/>items, drinks, toppings, particles, item sprites"]
  TraitData["trait-arena-data.js<br/>traits, arenas, favorite toppings"]
  StoryData["story-data.js<br/>milestones and final conversation"]
  PresentationData["presentation-data.js<br/>audio ids, UI art, cutscene art, layout constants"]
  CopyData["copy-data.js<br/>cozy/horror labels and names"]
  EconomyData["economy-enemy-data.js<br/>economy, scaling, enemy plans"]
  RarityData["rarity-shop-data.js<br/>rarities and shop level weights"]
  StatusData["status-effect-data.js<br/>status styles and glyph sprites"]

  Game["game.js"]
  Canvas["Canvas renderer"]
  Storage["localStorage/sessionStorage"]
  TextHook["window.render_game_to_text()"]
  TestTools["tools/check_*.mjs"]

  UnitData --> Game
  ItemData --> Game
  TraitData --> Game
  StoryData --> Game
  PresentationData --> Game
  CopyData --> Game
  EconomyData --> Game
  RarityData --> Game
  StatusData --> Game
  Game --> Canvas
  Game --> Storage
  Game --> TextHook
  TestTools --> UnitData
  TestTools --> ItemData
  TestTools --> Game
  TextHook --> TestTools
```

When adding content, wire all three layers:

1. Static data: add catalog/tuning/copy/story entries in the relevant `src/*-data.js` file.
2. Asset files: add runtime assets under `assets/` and reference them with literal paths where possible.
3. Validation: run `npm run check:data` for exported data contracts and `npm run check:assets` for path coverage.

## Reality Theme System

The game has a cozy presentation layer and a horror/future-war layer. The main runtime determines the current copy/art theme from route params, story progress, run mode, and persistent reveal flags.

```mermaid
flowchart LR
  RouteParams["theme= / reality= / screen="]
  StoryFlags["seen story milestones"]
  StorageFlags["horror revealed, menu unlocked, game completed"]
  ThemeDecision["current copy/art theme"]
  CozyAssets["cozy names, sprites, arenas, UI, music/SFX"]
  HorrorAssets["horror names, war-machine sprites, horror arenas, UI, music/SFX"]
  Draw["draw frame / play audio / render text hook"]

  RouteParams --> ThemeDecision
  StoryFlags --> ThemeDecision
  StorageFlags --> ThemeDecision
  ThemeDecision --> CozyAssets
  ThemeDecision --> HorrorAssets
  CozyAssets --> Draw
  HorrorAssets --> Draw
```

Theme-sensitive data generally lives in paired maps:

- Units: `RUNTIME_SPRITES`, `REALITY_RUNTIME_SPRITES`, `DEFEAT_STILL_SPRITES`, `REALITY_DEFEAT_STILL_SPRITES`.
- Items/drinks: cozy item sprites, horror replacement item sprites, attack particles, and drink throwable sprites.
- Copy: `COPY_THEMES.cozy` and `COPY_THEMES.horror`.
- Arenas: cozy arena backgrounds and horror arena replacements.
- Audio/UI: theme-specific music/SFX ids and art assets in `presentation-data.js`.

## Routes And Harnesses

Primary routes:

- `/` root campaign shell.
- `/local-test-pages/start-menu.html` isolated start menu.
- `/local-test-pages/opening-vn.html` isolated opening/tutorial VN.
- `/local-test-pages/game.html` isolated game canvas.

Common query params:

- `?smoke=basic` or `?smoke=core-loop` seeds deterministic game state.
- `?seed=<value>` reproduces the same shop, reward, enemy, combat, and particle random stream for debugging.
- `?theme=cozy` or `?theme=horror` requests a presentation theme.
- `?reality=cozy` or `?reality=horror` forces the reality layer.
- `?screen=conversation&story=level2|level3|level4|level5|level10|level15|level20PreFinal|level20FinalTabs` opens specific in-game conversation milestones.
- `?screen=level-10`, `?screen=final-fight`, and `?screen=victory-epilogue` jump to major late-game routes.
- `?start=battle` begins supported boss/final routes immediately in battle.

Browser test hooks:

- `window.render_game_to_text()` returns a JSON string summarizing the current screen, phase, route, visible story/cutscene state, and important gameplay data.
- `window.advanceTime(ms)` advances deterministic harness time where supported.
- `window.__foodAnimals` exposes selected game internals for targeted debug and tests.
- `window.spawnFoodLob()`, `window.explodeFirstFoodLob()`, and `window.setStartMenuTheme()` are menu harness helpers.

## Verification Map

```mermaid
flowchart TD
  Edit["Change code, data, asset paths, layout, or routes"]
  Syntax["npm run check:syntax"]
  Assets["npm run check:assets"]
  Data["npm run check:data"]
  Logic["npm run check:logic"]
  Visual["npm run check:visual"]
  Tutorial["npm run check:tutorial"]
  Full["npm run check"]

  Edit --> Syntax
  Edit --> Assets
  Edit --> Data
  Edit --> Logic
  Edit --> Visual
  Edit --> Tutorial
  Syntax --> Full
  Assets --> Full
  Data --> Full
  Logic --> Full
  Visual --> Full
  Tutorial --> Full
```

Use the narrow checks while iterating, then `npm run check` before handing off broad runtime or asset changes. The high-resolution route check writes screenshots and metrics to `output/game-routes-highres-check/`.

## Change Notes

- Script order matters because globals are read synchronously at file load time. A missing or late data module usually fails with an explicit `FoodAnimals... must load before game.js` error.
- Prefer adding pure decisions to small runtime helpers and covering them in `tools/check_runtime_logic.mjs`; keep `game.js` focused on orchestration and canvas integration when possible.
- Prefer literal asset paths in data modules. Dynamic paths are harder for `npm run check:assets` and `npm run report:unused-assets` to reason about.
- Route pages in `local-test-pages/` should stay thin wrappers around the real app. They are harnesses, not alternate implementations.
- `progress.md` is a chronological log. Use this document, the README, and focused asset docs as the stable onboarding/reference layer.
