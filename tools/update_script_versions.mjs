import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(toolsDir, "..");
const appScriptsPath = path.join(repoRoot, "src", "app-scripts.js");
const htmlPaths = [
  path.join(repoRoot, "index.html"),
  path.join(repoRoot, "local-test-pages", "game.html"),
  path.join(repoRoot, "local-test-pages", "opening-vn.html"),
  path.join(repoRoot, "local-test-pages", "start-menu.html"),
];
const checkOnly = process.argv.includes("--check");

function hashContent(content) {
  return `h-${crypto.createHash("sha256").update(content).digest("hex").slice(0, 12)}`;
}

function readText(filePath) {
  return fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
}

function hashFile(filePath) {
  return hashContent(readText(filePath));
}

function replaceLoaderVersions(source, loaderVersion) {
  let matched = false;
  const updated = source.replace(/src="src\/app-scripts\.js\?v=[^"]+"/g, () => {
    matched = true;
    return `src="src/app-scripts.js?v=${loaderVersion}"`;
  });
  if (!matched) {
    throw new Error("Expected at least one src/app-scripts.js?v=... tag");
  }
  return updated;
}

function replaceStylesheetVersions(source) {
  let matched = false;
  const updated = source.replace(/href="(styles\/[^"?]+\.css)(?:\?v=[^"]*)?"/g, (_, relativePath) => {
    const cssPath = path.join(repoRoot, relativePath);
    if (!fs.existsSync(cssPath)) {
      throw new Error(`Referenced stylesheet does not exist: ${relativePath}`);
    }
    matched = true;
    return `href="${relativePath}?v=${hashFile(cssPath)}"`;
  });
  if (!matched) {
    throw new Error("Expected at least one styles/*.css stylesheet link");
  }
  return updated;
}

const loaderVersion = hashFile(appScriptsPath);

const pendingUpdates = [];
const htmlUpdates = htmlPaths.map((htmlPath) => {
  const originalHtml = readText(htmlPath);
  const updatedHtml = replaceStylesheetVersions(replaceLoaderVersions(originalHtml, loaderVersion));
  if (updatedHtml !== originalHtml) pendingUpdates.push(path.relative(repoRoot, htmlPath));
  return { htmlPath, updatedHtml };
});

if (checkOnly) {
  if (pendingUpdates.length) {
    console.error("Script and stylesheet cache versions are stale:");
    pendingUpdates.forEach((filePath) => console.error(`- ${filePath}`));
    console.error("Run `npm run build:runtime` (or `npm run update:script-versions`) to refresh them.");
    process.exit(1);
  }
  console.log(`Script and stylesheet cache versions are current (${loaderVersion}).`);
  process.exit(0);
}

for (const update of htmlUpdates) {
  fs.writeFileSync(update.htmlPath, update.updatedHtml);
}

console.log(`Updated script and stylesheet cache versions with ${loaderVersion}.`);
