import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  collectRuntimeAssetAllowlist,
  RUNTIME_ASSET_EXTENSIONS,
  RUNTIME_HTML_FILES,
} from "./runtime-asset-allowlist.mjs";

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(toolsDir, "..");
const outputRoot = path.join(repoRoot, "pages-dist");
const manifestOutputPath = path.join(repoRoot, "output", "deployment-manifest.json");

function resetOutput() {
  fs.rmSync(outputRoot, { recursive: true, force: true });
  fs.mkdirSync(outputRoot, { recursive: true });
}

function copyFile(relativePath) {
  const source = path.join(repoRoot, relativePath);
  const target = path.join(outputRoot, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

function copyDirectory(relativeDir, filter = () => true) {
  const sourceDir = path.join(repoRoot, relativeDir);
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    const relativePath = path.join(relativeDir, entry.name);
    if (entry.isDirectory()) copyDirectory(relativePath, filter);
    else if (filter(relativePath)) copyFile(relativePath);
  }
}

function assertDeployableAsset(relativePath) {
  const normalized = relativePath.replaceAll("\\", "/");
  if (normalized.includes("/source/") || normalized.includes("/transparent/")) {
    throw new Error(`Refusing to ship provenance asset in Pages artifact: ${normalized}`);
  }
  const ext = path.extname(normalized).toLowerCase();
  if (!RUNTIME_ASSET_EXTENSIONS.has(ext)) {
    throw new Error(`Refusing to ship non-runtime asset extension in Pages artifact: ${normalized}`);
  }
}

function assertFieldGuideArtifact(fieldGuide) {
  for (const [theme, pages] of [
    ["cozy", fieldGuide.cozyPages],
    ["horror", fieldGuide.horrorPages],
  ]) {
    const plates = pages.filter((relPath) => relPath.startsWith(`assets/start-menu/field-guide/${theme}/`));
    if (plates.length < 44) {
      throw new Error(`Runtime allowlist is missing ${theme} field-guide plates (${plates.length}/44).`);
    }
    const relativeDir = `assets/start-menu/field-guide/${theme}`;
    const absoluteDir = path.join(outputRoot, relativeDir);
    const copiedCount = fs.existsSync(absoluteDir)
      ? fs.readdirSync(absoluteDir).filter((file) => RUNTIME_ASSET_EXTENSIONS.has(path.extname(file).toLowerCase())).length
      : 0;
    if (copiedCount < 44) {
      throw new Error(`Pages artifact is missing ${theme} field-guide pages (${copiedCount}/44 copied).`);
    }
  }
}

const allowlist = collectRuntimeAssetAllowlist(repoRoot);
if (allowlist.missing.length) {
  throw new Error(`Runtime asset allowlist references missing files:\n- ${allowlist.missing.join("\n- ")}`);
}

resetOutput();
[
  ".nojekyll",
  ...RUNTIME_HTML_FILES,
  "src/app-scripts.js",
  "src/field-guide-worker.js",
].forEach(copyFile);
copyDirectory("styles", (relativePath) => path.extname(relativePath).toLowerCase() === ".css");
copyDirectory("dist", (relativePath) => [".js", ".map"].includes(path.extname(relativePath).toLowerCase()));

for (const assetPath of allowlist.assets) {
  assertDeployableAsset(assetPath);
  copyFile(assetPath);
}

assertFieldGuideArtifact(allowlist.fieldGuide);

const deployedFiles = [];
function collect(relativeDir = "") {
  const absoluteDir = path.join(outputRoot, relativeDir);
  for (const entry of fs.readdirSync(absoluteDir, { withFileTypes: true })) {
    const relativePath = path.join(relativeDir, entry.name);
    if (entry.isDirectory()) collect(relativePath);
    else deployedFiles.push({ path: relativePath.replaceAll("\\", "/"), bytes: fs.statSync(path.join(outputRoot, relativePath)).size });
  }
}
collect();
const totalBytes = deployedFiles.reduce((sum, file) => sum + file.bytes, 0);
fs.mkdirSync(path.dirname(manifestOutputPath), { recursive: true });
fs.writeFileSync(
  manifestOutputPath,
  `${JSON.stringify({ generatedAt: new Date().toISOString(), fileCount: deployedFiles.length, totalBytes, files: deployedFiles }, null, 2)}\n`,
);
console.log(
  `Pages artifact built: ${deployedFiles.length} files, ${totalBytes.toLocaleString()} bytes (${(totalBytes / (1024 * 1024)).toFixed(2)} MiB). Manifest written to ${path.relative(repoRoot, manifestOutputPath)}.`,
);
