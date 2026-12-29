import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ASSET_PATTERN = /(?:^|["'(`=\s])((?:\.\.\/)?assets\/[^"'`)<>\s]+)(?=["'`)\s]|$)/g;
const HTML_REF_PATTERN = /\b(?:href|src|data-src)=["']([^"']+)["']/gi;

export const RUNTIME_ASSET_EXTENSIONS = new Set([".json", ".mp3", ".png", ".wav", ".webp"]);

export const RUNTIME_HTML_FILES = [
  "index.html",
  "local-test-pages/game.html",
  "local-test-pages/opening-vn.html",
];

function walkFiles(repoRoot, relativeDir, extensions) {
  const absDir = path.join(repoRoot, relativeDir);
  if (!fs.existsSync(absDir)) return [];
  return fs.readdirSync(absDir, { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(relativeDir, entry.name).replaceAll("\\", "/");
    if (entry.isDirectory()) return walkFiles(repoRoot, rel, extensions);
    return extensions.has(path.extname(entry.name).toLowerCase()) ? [rel] : [];
  });
}

export function stripUrlSuffix(value) {
  return String(value).split(/[?#]/, 1)[0];
}

export function normalizeAssetPath(value, sourceFile, repoRoot) {
  const withoutSuffix = stripUrlSuffix(value).replaceAll("\\", "/");
  if (!withoutSuffix || withoutSuffix.includes("${")) return null;
  if (withoutSuffix.startsWith("assets/")) return withoutSuffix;
  if (withoutSuffix.startsWith("../assets/")) {
    return path.relative(repoRoot, path.resolve(repoRoot, path.dirname(sourceFile), withoutSuffix)).replaceAll("\\", "/");
  }
  return null;
}

export function extractFieldGuideAssetPaths(repoRoot) {
  const startMenuPath = path.join(repoRoot, "src", "start-menu.js");
  const source = fs.readFileSync(startMenuPath, "utf8").replace(/\r\n/g, "\n");
  const pagesBlockMatch = source.match(
    /const FIELD_GUIDE_ASSET_BASE = [\s\S]*?const SPECIFICATIONS_PAGES = \[[\s\S]*?\n\];/,
  );
  if (!pagesBlockMatch) {
    throw new Error("Could not extract FIELD_GUIDE_PAGES / SPECIFICATIONS_PAGES definitions from src/start-menu.js");
  }
  const titleCaseMatch = source.match(/function titleCaseSlug\([\s\S]*?\n\}/);
  const horrorSrcMatch = source.match(/function horrorFieldGuideSrc\([\s\S]*?\n\}/);
  if (!titleCaseMatch || !horrorSrcMatch) {
    throw new Error("Could not extract Field Guide helper functions from src/start-menu.js");
  }
  const snippet = `${titleCaseMatch[0]}\n${horrorSrcMatch[0]}\n${pagesBlockMatch[0]}\n({ FIELD_GUIDE_PAGES, SPECIFICATIONS_PAGES });`;
  const evaluated = vm.runInNewContext(snippet, {});
  const cozyPages = (evaluated.FIELD_GUIDE_PAGES || []).map((page) => stripUrlSuffix(page.src).replaceAll("\\", "/"));
  const horrorPages = (evaluated.SPECIFICATIONS_PAGES || []).map((page) => stripUrlSuffix(page.src).replaceAll("\\", "/"));
  return {
    cozyPages,
    horrorPages,
    all: [...new Set([...cozyPages, ...horrorPages])],
  };
}

export function collectRuntimeAssetAllowlist(repoRoot) {
  const sourceFiles = [
    ...RUNTIME_HTML_FILES,
    ...walkFiles(repoRoot, "src", new Set([".js"])),
    ...walkFiles(repoRoot, "styles", new Set([".css"])),
  ].filter((file, index, all) => all.indexOf(file) === index);

  const candidates = new Set();
  for (const sourceFile of sourceFiles) {
    const abs = path.join(repoRoot, sourceFile);
    if (!fs.existsSync(abs)) {
      throw new Error(`Expected runtime source file is missing: ${sourceFile}`);
    }
    const content = fs.readFileSync(abs, "utf8");
    for (const match of content.matchAll(ASSET_PATTERN)) {
      const normalized = normalizeAssetPath(match[1], sourceFile, repoRoot);
      if (normalized) candidates.add(normalized);
    }
    if (path.extname(sourceFile).toLowerCase() === ".html") {
      for (const match of content.matchAll(HTML_REF_PATTERN)) {
        const normalized = normalizeAssetPath(match[1], sourceFile, repoRoot);
        if (normalized) candidates.add(normalized);
      }
    }
  }

  const fieldGuide = extractFieldGuideAssetPaths(repoRoot);
  for (const relPath of fieldGuide.all) {
    candidates.add(relPath);
  }

  const assets = [];
  const missing = [];
  for (const relPath of [...candidates].sort((a, b) => a.localeCompare(b))) {
    const abs = path.join(repoRoot, relPath);
    if (!fs.existsSync(abs)) {
      missing.push(relPath);
      continue;
    }
    if (fs.statSync(abs).isDirectory()) continue;
    assets.push(relPath);
  }

  return {
    assets,
    missing,
    fieldGuide,
    sourceFiles,
  };
}
