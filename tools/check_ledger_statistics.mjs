import assert from "node:assert/strict";
import { loadBrowserScripts } from "./browser_script_loader.mjs";
import { repoRoot } from "./visual-check-helpers.mjs";
import { readOnlyGuard } from "./read_only_guard.mjs";

const context = loadBrowserScripts(repoRoot, ["src/combat-ledger-runtime.js", "src/combat-ledger-capture.js"]);
const api = context.FoodAnimalsCombatLedgerRuntime;
const plain = value => JSON.parse(JSON.stringify(value));
const ally = { uid: 1, side: "ally", name: "Ally", short: "Ally", typeId: "ally", tier: 1 };
const enemy = { uid: 2, side: "enemy", name: "Enemy", short: "Enemy", typeId: "enemy", tier: 1 };
const events = [
  { t: 0, type: "damage", kind: "status", sourceUid: 1, targetUid: 2, amount: 10.4 },
  { t: 1, type: "damage", sourceUid: 2, targetUid: 1, amount: 8, shieldDamage: 3 },
  { t: 1, type: "support", kind: "heal", sourceUid: 1, targetUid: 1, amount: 4 },
  { t: 1, type: "support", kind: "shield", sourceUid: 1, targetUid: 1, amount: 5 },
  { t: 1.5, type: "ko", sourceUid: 1, targetUid: 2 },
  { t: 2, type: "damage", sourceUid: 1, targetUid: 2, amount: 20 },
  { t: 2, type: "ko", sourceUid: 2, targetUid: 1 },
  { t: 2, type: "control", sourceUid: 1, targetUid: 2, amount: 99 },
  { t: 3, type: "support", kind: "heal", sourceUid: 2, targetUid: 2, amount: 9 },
  { t: 3, type: "support", kind: "heal", sourceUid: null, targetUid: 1, amount: 7 },
  { t: 3, type: "support", kind: "shield", sourceUid: 2, targetUid: 1, amount: 2 },
  { t: 3, type: "damage", kind: "status", sourceUid: 999, targetUid: 1, amount: 6, shieldDamage: 2 },
];
// Legacy ledger (frames without allyFlow), guarded so any write by the summaries throws.
// A freeze would not do: combat-ledger-runtime.js is sloppy-mode and drops writes silently.
const ledger = readOnlyGuard({
  duration: 3, result: "win", units: { 1: ally, 2: enemy }, events,
  frames: [{ t: 0 }, { t: 1 }, { t: 2 }, { t: 3 }],
  ally: { damageDealt: 50, damageTaken: 14, healingReceived: 4, shieldingReceived: 5, kos: 1, losses: 1 },
}, "ledger");
// Rates are unrounded so display rounds once (10.46/s must show "10", not 10.5 -> "11").
const expected = {
  mode: "actual", result: "win", duration: 3, damageDealt: 50, damageTaken: 14,
  dps: 50 / 3, incomingPerSecond: 14 / 3, statusDamage: 10, healingReceived: 4,
  shieldingReceived: 5, sustain: 9, sustainPerSecond: 3, shieldAbsorbed: 5,
  netSurvival: -5, kos: 1, losses: 1,
};
assert.deepEqual(plain(api.teamStats(ledger)), expected);
assert.deepEqual(plain(api.teamStats({ ...ledger, units: [ally, enemy] })), expected, "Array and record unit formats must agree");
assert.deepEqual(plain(api.roundedTeamStatRates(api.teamStats(ledger))), { ...expected, dps: 16.7, incomingPerSecond: 4.7 }, "Exported copies round rates to 0.1");
assert.deepEqual(plain(api.roundedTeamStatRates({ hp: 12.345, effectiveDps: 1.06, dotPerTick: 2.04 })), { hp: 12.345, effectiveDps: 1.1, dotPerTick: 2 }, "Only rate fields are rounded");
assert.equal(api.roundedTeamStatRates(null), null);
// render_game_to_text passes the shared projected-stats cache, so rounding must never write back.
const cachedStats = readOnlyGuard({ dps: 10.46, sustainPerSecond: 3.33, hp: 5 }, "cached stats");
const roundedCopy = api.roundedTeamStatRates(cachedStats);
assert.notEqual(roundedCopy, cachedStats, "Rounding returns a new object");
assert.deepEqual(plain(roundedCopy), { dps: 10.5, sustainPerSecond: 3.3, hp: 5 });
assert.equal(cachedStats.dps, 10.46);
for (const [value, text] of [[0, "0.0"], [9.94, "9.9"], [9.95, "10"], [9.99, "10"], [10.46, "10"], [10.5, "11"], [99.6, "100"], [100.46, "100"], [3.25, "3.3"], [NaN, "0.0"], [Infinity, "0.0"], [undefined, "0.0"]]) {
  assert.equal(api.formatRate(value), text, `formatRate(${value}) rounds once`);
}
assert.equal(api.teamStats({ ...ledger, duration: 50, ally: { ...ledger.ally, damageDealt: 523 } }).dps, 10.46);
assert.equal(api.teamStats(null), null);
assert.equal(api.frameTeamStats(null), null);
assert.equal(api.frameTeamStats({}), null);
assert.equal(api.frameTeamStats({ frames: [] }), null);

const zeroFrame = { damageDealt: 0, damageTaken: 0, statusDamage: 0, healing: 0, shielding: 0, kos: 0, losses: 0, sustain: 0, netSurvival: 0 };
const expectedFrames = [
  { ...zeroFrame, index: 0, t: 0, damageDealt: 10.4, statusDamage: 10.4 },
  { ...zeroFrame, index: 1, t: 1, damageTaken: 8, healing: 4, shielding: 5, sustain: 9, netSurvival: 1 },
  { ...zeroFrame, index: 2, t: 2, damageDealt: 20, kos: 1, losses: 1 },
  // Support is credited by target side: source-less and enemy-sourced support on an ally counts.
  { ...zeroFrame, index: 3, t: 3, damageTaken: 6, healing: 7, shielding: 2, sustain: 9, netSurvival: 3 },
];
expectedFrames.forEach((frame, index) => {
  assert.deepEqual(plain(api.frameTeamStats(ledger, index)), frame, `Frame ${index} must use (previous timestamp, current timestamp]`);
  assert.deepEqual(plain(api.frameTeamStats({ ...ledger, units: [ally, enemy] }, index)), frame);
});
for (const index of [undefined, -1, -20, 0.5, NaN, Infinity, 999]) {
  assert.deepEqual(plain(api.frameTeamStats(ledger, index)), expectedFrames[3], `Invalid/out-of-range frame selection ${index} must retain last-frame behavior`);
}
assert.equal(api.frameTeamStats({ ...ledger, frames: [{ t: 1 }, { t: 1 }] }, 1).damageTaken, 0, "Repeated timestamps must not double-count events");

for (const value of [0, 25]) {
  const totals = api.teamStats({ ...ledger, ally: { ...ledger.ally, statusDamageDealt: value, shieldAbsorbed: value } });
  assert.equal(totals.statusDamage, value, "Finite retained totals, including zero, override events");
  assert.equal(totals.shieldAbsorbed, value);
}
for (const value of [undefined, null, NaN, Infinity]) {
  const totals = api.teamStats({ ...ledger, ally: { ...ledger.ally, statusDamageDealt: value, shieldAbsorbed: value } });
  assert.equal(totals.statusDamage, 10, "Missing/nonfinite totals use legacy event fallback");
  assert.equal(totals.shieldAbsorbed, 5);
}
for (const duration of [undefined, 0, -3, NaN]) {
  const totals = api.teamStats({ ...ledger, duration });
  assert.equal(totals.duration, 0.1);
  assert.equal(totals.dps, 500);
}
const empty = api.teamStats({});
assert.equal(empty.dps, 0);
assert.equal(empty.statusDamage, 0);
assert.equal(empty.shieldAbsorbed, 0);
assert.equal(api.teamStats({ ...ledger, units: {} }).statusDamage, 0);
assert.equal(api.teamStats({ ...ledger, units: [{ ...ally, uid: "1" }, enemy] }).statusDamage, 0, "UID matching remains strict");

// Frames that carry capture-time totals use them instead of recounting retained events.
const flowFrames = [{ t: 0, allyFlow: { damageDealt: 1, damageTaken: 2, statusDamage: 0.5, healing: 3, shielding: 4, kos: 1, losses: 0 } }, { t: 1, allyFlow: { damageDealt: NaN } }];
assert.deepEqual(plain(api.frameTeamStats({ ...ledger, frames: flowFrames }, 0)),
  { index: 0, t: 0, damageDealt: 1, damageTaken: 2, statusDamage: 0.5, healing: 3, shielding: 4, kos: 1, losses: 0, sustain: 7, netSurvival: 5 });
assert.deepEqual(plain(api.frameTeamStats({ ...ledger, frames: flowFrames }, 1)), { ...zeroFrame, index: 1, t: 1 }, "Missing or nonfinite flow fields read as zero");

// "Big moments": amount already equals hpDamage + shieldDamage, so it is not counted twice.
const bigLedger = { units: [{ uid: 1, side: "ally", damageTaken: 110 }] };
const hit = (fields) => api.importantEvent({ type: "damage", targetUid: 1, ...fields }, bigLedger);
assert.equal(hit({ amount: 10, hpDamage: 10 }), false, "A 10 damage hit is below the 20 threshold");
assert.equal(hit({ amount: 19, hpDamage: 10, shieldDamage: 9 }), false);
assert.equal(hit({ amount: 20, hpDamage: 15, shieldDamage: 5 }), true);
assert.equal(hit({ hpDamage: 15, shieldDamage: 5 }), true, "Events without amount fall back to hp + shield");
assert.equal(hit({ hpDamage: 15 }), false);

// Event -> frame mapping matches the (previous t, frame t] window frameTeamStats counts.
const timeline = readOnlyGuard({ frames: [{ t: 0 }, { t: 1 }, { t: 2 }] }, "timeline");
for (const [t, frameIndex] of [[0, 0], [0.5, 1], [1, 1], [1.4, 2], [2, 2], [5, 2]]) {
  assert.equal(api.frameIndexForEvent(timeline, { t }), frameIndex, `Event at t=${t} belongs to frame ${frameIndex}`);
}
assert.equal(api.frameIndexForEvent({ frames: [] }, { t: 1 }), -1);
const near = (frameIndex, times) => api.nearestEventForFrame(timeline, { frameIndex }, times.map((t, id) => ({ id, t })))?.t;
assert.equal(near(1, [0.2, 0.9, 1.4]), 0.9, "Prefer the latest event inside the frame window");
assert.equal(near(1, [0.2, 1, 1.4]), 1, "An event exactly at the frame time is inside its window");
assert.equal(near(1, [0.3, 1.05]), 0.3, "An event inside the window wins over a closer one outside it");
assert.equal(near(2, [1.4, 2.6]), 1.4, "Events after the frame time are not inside its window");
assert.equal(near(2, [0.2, 2.6]), 2.6, "Without an event in the window, fall back to the nearest one");
assert.equal(near(0, [0, 0.4]), 0);
// A win/loss frame captured at the same time as the last tick frame has an empty window; it
// must focus the same event as that tick frame, not flip to an earlier tied one.
const sameTime = readOnlyGuard({ frames: [{ t: 0 }, { t: 15.09 }, { t: 15.09 }] }, "same-time frames");
const tied = [{ id: 126, t: 14.61 }, { id: 127, t: 14.61 }];
assert.equal(api.nearestEventForFrame(sameTime, { frameIndex: 1 }, tied).id, 127);
assert.equal(api.nearestEventForFrame(sameTime, { frameIndex: 2 }, tied).id, 127, "Same-time frames focus the same event");

for (const [value, digits, expectedNumber] of [[12.34, 1, 12.3], [-12.36, 1, -12.4], [9.9, 0, 10], [Infinity, 1, 0], [NaN, 1, 0], ["12", 1, 0], [null, 1, 0]]) {
  assert.equal(api.statNumber(value, digits), expectedNumber);
}

const capture = context.FoodAnimalsCombatLedgerCapture;
const battle = { elapsed: 1, allies: [ally], enemies: [enemy], ledger: capture.createLedger([ally], [enemy]) };
for (let i = 0; i < 5; i++) {
  capture.recordDamage(battle, ally, enemy, 3, 1, { status: true, maxEvents: 2 });
  capture.recordDamage(battle, enemy, ally, 2, 2, { maxEvents: 2 });
}
const summary = capture.summarize(battle, { won: true, heartDamage: 0 });
assert.equal(summary.events.length, 2);
assert.equal(api.teamStats(summary).statusDamage, 20, "History trimming must not lose retained status damage");
assert.equal(api.teamStats(summary).shieldAbsorbed, 10, "History trimming must not lose retained shield absorption");

// Replay frames stay exact when old events are trimmed. Two battles get the same events; one
// keeps every event, the other only the last 4. The untrimmed one, with its capture-time totals
// removed, is recounted from events by the legacy path, and every frame must agree.
const third = { uid: 3, side: "enemy", name: "Third", short: "Third", typeId: "third", tier: 1 };
const makeBattle = () => ({ elapsed: 0, allies: [ally], enemies: [enemy, third], ledger: capture.createLedger([ally], [enemy, third]) });
const trimmed = makeBattle();
const full = makeBattle();
const frameOptions = { frameSeconds: 1, statusList: () => [] };
const both = (fn) => [[trimmed, { maxEvents: 4 }], [full, {}]].forEach(([b, options]) => fn(b, options));
for (let step = 0; step <= 24; step++) {
  both((b, options) => {
    b.elapsed = step * 0.25;
    if (step % 5 === 0) capture.recordDamage(b, ally, enemy, 3.5, 1, { ...options, status: true }); // same t, before the frame
    capture.captureDueFrames(b, frameOptions);
    if (step % 8 === 4) capture.captureFrame(b, { ...frameOptions, reason: "ko" }); // repeated timestamp
    capture.recordDamage(b, ally, enemy, 7, 0, options);
    capture.recordDamage(b, third, ally, 2, step % 3, options);
    capture.recordSupport(b, ally, 1.5, step % 2 ? "heal" : "shield", step % 4 ? null : enemy, options);
    capture.recordSupport(b, enemy, 9, "heal", third, options);
    if (step % 6 === 5) capture.recordKo(b, ally, third, options);
    if (step % 7 === 6) capture.recordKo(b, enemy, ally, options);
  });
}
const trimmedSummary = capture.summarize(trimmed, { won: true });
const fullSummary = capture.summarize(full, { won: true });
assert.equal(trimmedSummary.events.length, 4);
assert.ok(trimmedSummary.frames.length >= 7 && trimmedSummary.frames.every((frame) => frame.allyFlow), "Captured frames carry their own totals");
const legacy = { ...fullSummary, frames: fullSummary.frames.map(({ allyFlow, ...frame }) => frame) };
trimmedSummary.frames.forEach((_, index) => {
  const fromCapture = plain(api.frameTeamStats(trimmedSummary, index));
  assert.deepEqual(fromCapture, plain(api.frameTeamStats(legacy, index)), `Frame ${index} totals must survive event trimming`);
});
assert.ok(api.frameTeamStats(trimmedSummary, 1).damageDealt > 0, "Early frames keep their damage after trimming");

// Self-damage (e.g. Molten Cheese self-burn) must count as damageTaken/losses, never team damageDealt or KOs.
const selfBurnBattle = {
  elapsed: 1,
  allies: [ally],
  enemies: [enemy],
  ledger: capture.createLedger([ally], [enemy]),
};
capture.captureFrame(selfBurnBattle, { reason: "start", statusList: () => [] });
selfBurnBattle.elapsed = 1.5;
capture.recordDamage(selfBurnBattle, ally, ally, 12, 0, { status: true });
capture.recordKo(selfBurnBattle, ally, ally);
capture.captureFrame(selfBurnBattle, { reason: "ko", statusList: () => [] });
const selfBurnSummary = capture.summarize(selfBurnBattle, { won: false, heartDamage: 1 });
assert.equal(selfBurnSummary.ally.damageDealt, 0, "self-damage must not credit ally damageDealt");
assert.equal(selfBurnSummary.ally.statusDamageDealt, 0, "self-burn must not credit ally statusDamageDealt");
assert.equal(selfBurnSummary.ally.damageTaken, 12, "self-damage must still count as damageTaken");
assert.equal(selfBurnSummary.ally.kos, 0, "self-KO must not credit ally KOs");
const selfBurnFrame = plain(api.frameTeamStats(selfBurnSummary, 1));
const selfBurnLegacy = plain(api.frameTeamStats({ ...selfBurnSummary, frames: selfBurnSummary.frames.map(({ allyFlow, ...f }) => f) }, 1));
assert.equal(selfBurnFrame.damageDealt, 0);
assert.equal(selfBurnFrame.statusDamage, 0);
assert.equal(selfBurnFrame.damageTaken, 12);
assert.equal(selfBurnFrame.kos, 0);
assert.equal(selfBurnFrame.losses, 1);
assert.deepEqual(selfBurnFrame, selfBurnLegacy, "capture and legacy frame recounts must agree on self-damage");

// Omitting event-type filter definitions must preserve toggled-off filters instead of resetting all to true.
const preservedFilters = api.normalizeEventTypeFilters({ damage: false, support: true, ko: true, control: false });
assert.equal(preservedFilters.damage, false, "normalizeEventTypeFilters without definitions must keep disabled damage filter");
assert.equal(preservedFilters.control, false, "normalizeEventTypeFilters without definitions must keep disabled control filter");
assert.equal(preservedFilters.support, true);

console.log("Ledger statistics passed: retained and legacy totals, capture-time frame totals under trimming, unrounded rates, big moments, event-frame mapping, unit formats, and read-only inputs.");
