import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectRuntimeAssetAllowlist } from "./runtime-asset-allowlist.mjs";

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(toolsDir, "..");
const MIB = 1024 * 1024;
const WEBP_ONLY = new Set([".webp"]);
const RUNTIME_EXTENSIONS = new Set([".webp", ".png", ".mp3", ".wav"]);

function filesUnder(relativeDir, extensions = null, { excludeProvenance = true } = {}) {
  const root = path.join(repoRoot, relativeDir);
  const files = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (excludeProvenance && (entry.name === "source" || entry.name === "transparent")) continue;
        visit(absolute);
      } else if (!extensions || extensions.has(path.extname(entry.name).toLowerCase())) {
        files.push(absolute);
      }
    }
  };
  visit(root);
  return files;
}

function totalSize(files) {
  return files.reduce((total, file) => total + fs.statSync(file).size, 0);
}

function assertBudget(label, files, limitMib) {
  const size = totalSize(files);
  assert.ok(size <= limitMib * MIB, `${label} is ${(size / MIB).toFixed(2)} MiB; budget is ${limitMib.toFixed(2)} MiB`);
  return `${label} ${(size / MIB).toFixed(2)}/${limitMib.toFixed(2)} MiB`;
}

const allWebps = filesUnder("assets", WEBP_ONLY);
const largestWebp = allWebps.reduce((largest, file) => fs.statSync(file).size > fs.statSync(largest).size ? file : largest);
const largestWebpSize = fs.statSync(largestWebp).size;
assert.ok(
  largestWebpSize <= 3.25 * MIB,
  `largest WebP is ${(largestWebpSize / MIB).toFixed(2)} MiB: ${path.relative(repoRoot, largestWebp)}`,
);

const criticalMenuFiles = [
  "assets/start-menu/cozy-picnic-start-bg-v1.webp",
  "assets/start-menu/harvest-friends-title-v2.webp",
  "assets/start-menu/harvest-friends-mascot-cluster-v1.webp",
  "assets/start-menu/run-mode-selector-cozy-bg-v1.webp",
  "assets/start-menu/run-mode-selector-horror-bg-v1.webp",
].map((relativePath) => path.join(repoRoot, relativePath));
criticalMenuFiles.forEach((file) => assert.ok(fs.existsSync(file), `critical menu asset should exist: ${path.relative(repoRoot, file)}`));

const allowlist = collectRuntimeAssetAllowlist(repoRoot);
assert.equal(allowlist.missing.length, 0, `Allowlisted runtime assets missing: ${allowlist.missing.join(", ")}`);
const allowlistedFiles = allowlist.assets.map((relativePath) => path.join(repoRoot, relativePath));

const reports = [
  assertBudget("all WebP assets", allWebps, 118),
  assertBudget("start-menu WebP assets", filesUnder("assets/start-menu", WEBP_ONLY), 56),
  assertBudget("opening-vn WebP assets", filesUnder("assets/opening-vn", WEBP_ONLY), 17),
  assertBudget("background WebP assets", filesUnder("assets/backgrounds", WEBP_ONLY), 27),
  assertBudget("runtime UI WebP assets", filesUnder("assets/ui/runtime", WEBP_ONLY), 10),
  assertBudget("critical menu WebP assets", criticalMenuFiles, 1.5),
  assertBudget("background runtime assets", filesUnder("assets/backgrounds", RUNTIME_EXTENSIONS), 90),
  assertBudget("runtime UI assets", filesUnder("assets/ui/runtime", RUNTIME_EXTENSIONS), 68),
  assertBudget("runtime sprite assets", filesUnder("assets/sprites/runtime", RUNTIME_EXTENSIONS), 50),
  assertBudget("runtime item assets", filesUnder("assets/items/runtime", RUNTIME_EXTENSIONS), 19),
  assertBudget("audio assets", filesUnder("assets/audio", RUNTIME_EXTENSIONS), 25),
  assertBudget("Pages allowlisted runtime assets", allowlistedFiles, 265),
];

console.log(`Asset budgets passed: ${reports.join("; ")}; largest ${(largestWebpSize / MIB).toFixed(2)} MiB.`);
