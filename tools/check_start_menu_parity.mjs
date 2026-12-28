import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(toolsDir, "..");

function readNormalized(relativePath) {
  return fs
    .readFileSync(path.join(repoRoot, relativePath), "utf8")
    .replace(/\r\n/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "");
}

function normalizeMarkup(block) {
  return block
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

function extractMain(html, label) {
  const match = html.match(/<main\b[^>]*class="start-menu"[^>]*>[\s\S]*?<\/main>/);
  assert.ok(match, `${label} must contain <main class="start-menu">...</main>`);
  return normalizeMarkup(match[0]);
}

function extractTags(html, pattern) {
  return [...html.matchAll(pattern)].map((match) => match[0].replace(/\s+/g, " ").trim());
}

const rootHtml = readNormalized("index.html");
const directHtml = readNormalized("local-test-pages/start-menu.html");

const rootMain = extractMain(rootHtml, "index.html");
const directMain = extractMain(directHtml, "local-test-pages/start-menu.html");
assert.equal(
  directMain,
  rootMain,
  "local-test-pages/start-menu.html <main class=\"start-menu\"> markup has drifted from index.html",
);

const titlePattern = /<title\b[^>]*>[\s\S]*?<\/title>/g;
assert.deepEqual(
  extractTags(directHtml, titlePattern),
  extractTags(rootHtml, titlePattern),
  "<title> tag must match between index.html and local-test-pages/start-menu.html",
);

const iconPattern = /<link\b[^>]*rel="icon"[^>]*>/g;
assert.deepEqual(
  extractTags(directHtml, iconPattern),
  extractTags(rootHtml, iconPattern),
  "Favicon <link> tags must match between index.html and local-test-pages/start-menu.html",
);

const preloadPattern = /<link\b[^>]*rel="preload"[^>]*>/g;
assert.deepEqual(
  extractTags(directHtml, preloadPattern),
  extractTags(rootHtml, preloadPattern),
  "Preload <link> tags must match between index.html and local-test-pages/start-menu.html",
);

const stylesheetPattern = /<link\b[^>]*rel="stylesheet"[^>]*>/g;
assert.deepEqual(
  extractTags(directHtml, stylesheetPattern),
  extractTags(rootHtml, stylesheetPattern),
  "Stylesheet <link> tags must match between index.html and local-test-pages/start-menu.html",
);

const entryScriptPattern = /<script\b[^>]*data-entry="start-menu"[^>]*><\/script>/g;
assert.deepEqual(
  extractTags(directHtml, entryScriptPattern),
  extractTags(rootHtml, entryScriptPattern),
  "Start Menu entry <script> tags must match between index.html and local-test-pages/start-menu.html",
);

for (const overlayClass of ["menu-reboot-static-overlay", "menu-load-transition-overlay"]) {
  const overlayPattern = new RegExp(`<div\\b[^>]*class="${overlayClass}"[^>]*><\\/div>`, "g");
  const rootOverlays = extractTags(rootHtml, overlayPattern);
  const directOverlays = extractTags(directHtml, overlayPattern);
  assert.ok(rootOverlays.length > 0, `index.html missing .${overlayClass}`);
  assert.deepEqual(
    directOverlays,
    rootOverlays,
    `.${overlayClass} attributes must match between index.html and local-test-pages/start-menu.html`,
  );
}

assert.match(rootHtml, /<body\b[^>]*data-campaign-shell="root"/, "index.html must declare data-campaign-shell=\"root\"");
assert.match(rootHtml, /<iframe\b[^>]*class="campaign-frame"[^>]*hidden[^>]*><\/iframe>/, "index.html must include hidden .campaign-frame");
assert.doesNotMatch(rootHtml, /<base\b/i, "index.html must not declare a <base> tag");

assert.match(directHtml, /<base\s+href="\.\.\/"\s*\/>/, "local-test-pages/start-menu.html must declare <base href=\"../\" />");
assert.doesNotMatch(directHtml, /class="campaign-frame"/, "local-test-pages/start-menu.html must stay a direct harness without .campaign-frame");

console.log("Start Menu HTML parity check passed: index.html and local-test-pages/start-menu.html are aligned.");
