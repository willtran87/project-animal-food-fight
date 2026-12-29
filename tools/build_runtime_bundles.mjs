import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";
import { runtimeBundleFiles, runtimeEntryGroups } from "./runtime-entry-groups.mjs";

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(toolsDir, "..");
const distDir = path.join(repoRoot, "dist");
const appScriptsPath = path.join(repoRoot, "src", "app-scripts.js");
const checkOnly = process.argv.includes("--check");
// The field-guide worker is loaded by URL rather than bundled, so its cache token lives in the
// runtime that starts it. Rewrite that token from the worker's content hash before bundling.
const workerPath = path.join(repoRoot, "src", "field-guide-worker.js");
const workerLoaderPath = path.join(repoRoot, "src", "field-guide-runtime.js");
// Only a quoted URL literal matches: comments mentioning the path are left alone, and the token
// can't run past whitespace or the closing quote.
const workerUrlPattern = /(["'`])(src\/field-guide-worker\.js\?v=)[^"'`\s]+\1/g;
const sourceOverrides = new Map();

const VLQ_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const VLQ_DECODE = Object.fromEntries([...VLQ_CHARS].map((ch, idx) => [ch, idx]));

function decodeVlqSegment(segment) {
  const values = [];
  let index = 0;
  while (index < segment.length) {
    let result = 0;
    let shift = 0;
    let continuation = true;
    while (continuation) {
      const digit = VLQ_DECODE[segment[index++]];
      if (digit === undefined) throw new Error(`Invalid VLQ digit in sourcemap segment: ${segment}`);
      continuation = (digit & 32) !== 0;
      result += (digit & 31) << shift;
      shift += 5;
    }
    const negative = (result & 1) === 1;
    const magnitude = result >> 1;
    values.push(negative ? -magnitude : magnitude);
  }
  return values;
}

function encodeVlqValue(value) {
  let vlq = value < 0 ? ((-value) << 1) | 1 : value << 1;
  let encoded = "";
  do {
    let digit = vlq & 31;
    vlq >>>= 5;
    if (vlq > 0) digit |= 32;
    encoded += VLQ_CHARS[digit];
  } while (vlq > 0);
  return encoded;
}

function encodeVlqSegment(values) {
  let out = "";
  for (let i = 0; i < values.length; i += 1) out += encodeVlqValue(values[i]);
  return out;
}

function locateSourceFile(lineNumber, ranges) {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const range = ranges[mid];
    if (lineNumber < range.headerLine) {
      hi = mid - 1;
    } else if (lineNumber > range.endLine) {
      lo = mid + 1;
    } else {
      return {
        sourceIndex: mid,
        originalLine: Math.max(0, lineNumber - range.startLine),
      };
    }
  }
  const fallbackIndex = Math.max(0, Math.min(ranges.length - 1, hi));
  const range = ranges[fallbackIndex];
  return {
    sourceIndex: fallbackIndex,
    originalLine: Math.max(0, Math.min(range.lineCount - 1, lineNumber - range.startLine)),
  };
}

function remapConcatenatedSourceMap(rawMapJson, ranges, fileName) {
  const parsed = JSON.parse(rawMapJson);
  const inputLines = String(parsed.mappings || "").split(";");
  let prevInSrc = 0;
  let prevInLine = 0;
  let prevInCol = 0;
  let prevInName = 0;

  let prevOutSrc = 0;
  let prevOutLine = 0;
  let prevOutCol = 0;
  let prevOutName = 0;

  const outputLines = inputLines.map((line) => {
    if (!line) return "";
    let prevInGenCol = 0;
    let prevOutGenCol = 0;
    const outSegments = [];
    for (const seg of line.split(",")) {
      if (!seg) continue;
      const fields = decodeVlqSegment(seg);
      if (fields.length === 0) continue;
      const genCol = prevInGenCol + fields[0];
      prevInGenCol = genCol;
      if (fields.length < 4) {
        outSegments.push(encodeVlqSegment([genCol - prevOutGenCol]));
        prevOutGenCol = genCol;
        continue;
      }
      prevInSrc += fields[1];
      prevInLine += fields[2];
      prevInCol += fields[3];
      const hasName = fields.length >= 5;
      if (hasName) prevInName += fields[4];

      const mapped = locateSourceFile(prevInLine, ranges);
      const outCol = prevInLine < ranges[mapped.sourceIndex].startLine ? 0 : prevInCol;
      const outFields = [
        genCol - prevOutGenCol,
        mapped.sourceIndex - prevOutSrc,
        mapped.originalLine - prevOutLine,
        outCol - prevOutCol,
      ];
      prevOutGenCol = genCol;
      prevOutSrc = mapped.sourceIndex;
      prevOutLine = mapped.originalLine;
      prevOutCol = outCol;
      if (hasName) {
        outFields.push(prevInName - prevOutName);
        prevOutName = prevInName;
      }
      outSegments.push(encodeVlqSegment(outFields));
    }
    return outSegments.join(",");
  });

  const remapped = {
    version: 3,
    file: fileName,
    sources: ranges.map((range) => `../${range.relativePath}`),
    sourcesContent: ranges.map((range) => range.source),
    names: parsed.names || [],
    mappings: outputLines.join(";"),
  };
  return `${JSON.stringify(remapped)}\n`;
}

function hashContent(content) {
  return `h-${crypto.createHash("sha256").update(content).digest("hex").slice(0, 12)}`;
}

function readText(filePath) {
  return fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
}

async function bundleContent(entry, fileName, names) {
  const ranges = [];
  const sections = [];
  let cursorLine = 0;
  for (let i = 0; i < names.length; i += 1) {
    const name = names[i];
    const relativePath = `src/${name}.js`;
    const absolutePath = path.join(repoRoot, relativePath);
    const source = (sourceOverrides.get(absolutePath) ?? readText(absolutePath)).trimEnd();
    const headerLine = cursorLine;
    const startLine = headerLine + 1;
    const lineCount = source.split("\n").length;
    const endLine = startLine + lineCount - 1;
    ranges.push({ relativePath, source, headerLine, startLine, endLine, lineCount });
    sections.push(`/* ${relativePath} */\n${source}`);
    // Joining sections with ";\n\n" adds 2 newline characters between sections.
    cursorLine = endLine + 2;
  }

  const banner = `/* Generated by npm run build:runtime. Do not edit. Entry: ${entry}. */`;
  const result = await transform(sections.join(";\n\n"), {
    banner,
    charset: "ascii",
    legalComments: "none",
    minify: true,
    sourcemap: "external",
    sourcefile: `${entry}.concat.js`,
    sourcesContent: false,
    target: "es2020",
  });
  const mapFileName = `${fileName}.map`;
  const map = remapConcatenatedSourceMap(result.map, ranges, fileName);
  const mapVersion = hashContent(map);
  const code = `${result.code.trimEnd()}\n//# sourceMappingURL=${mapFileName}?v=${mapVersion}\n`;
  return { code, map, mapFileName };
}

function replaceBundleVersion(source, entry, fileName, version) {
  const pattern = new RegExp(`(${entry}:\\s*\\[\\s*"dist/${fileName.replace(".", "\\.")}"\\s*,\\s*")[^"]+("\\s*\\])`);
  if (!pattern.test(source)) throw new Error(`Missing ${entry} bundle entry in src/app-scripts.js`);
  return source.replace(pattern, `$1${version}$2`);
}

// Every bundle must be named in all three places; otherwise a bundle is silently never built
// (missing group) or never loaded (missing loader entry).
function assertBundleListsAgree() {
  const loaderEntries = [...readText(appScriptsPath).matchAll(/(\w+):\s*\[\s*"dist\/[^"]+"/g)].map((match) => match[1]);
  const lists = {
    "runtimeEntryGroups (tools/runtime-entry-groups.mjs)": Object.keys(runtimeEntryGroups),
    "runtimeBundleFiles (tools/runtime-entry-groups.mjs)": Object.keys(runtimeBundleFiles),
    "BUNDLE_ENTRIES (src/app-scripts.js)": loaderEntries,
  };
  const all = [...new Set(Object.values(lists).flat())].sort();
  const problems = Object.entries(lists).flatMap(([name, keys]) => {
    const missing = all.filter((key) => !keys.includes(key));
    const duplicated = keys.filter((key, index) => keys.indexOf(key) !== index);
    return [
      ...(missing.length ? [`${name} is missing: ${missing.join(", ")}`] : []),
      ...(duplicated.length ? [`${name} repeats: ${duplicated.join(", ")}`] : []),
    ];
  });
  if (problems.length) throw new Error(`Runtime bundle lists disagree:\n- ${problems.join("\n- ")}`);
}
assertBundleListsAgree();

const originalWorkerLoader = readText(workerLoaderPath);
const workerUrlMatches = originalWorkerLoader.match(workerUrlPattern) || [];
if (workerUrlMatches.length !== 1) {
  throw new Error(`Expected exactly one quoted src/field-guide-worker.js?v=... URL in src/field-guide-runtime.js, found ${workerUrlMatches.length}`);
}
const workerToken = hashContent(readText(workerPath));
const workerLoader = originalWorkerLoader.replace(workerUrlPattern, (_, quote, prefix) => `${quote}${prefix}${workerToken}${quote}`);
sourceOverrides.set(workerLoaderPath, workerLoader);

const bundles = await Promise.all(Object.entries(runtimeEntryGroups).map(async ([entry, names]) => {
  const fileName = runtimeBundleFiles[entry];
  const { code, map, mapFileName } = await bundleContent(entry, fileName, names);
  return { entry, fileName, mapFileName, content: code, map, version: hashContent(code) };
}));

const originalAppScripts = readText(appScriptsPath);
let appScripts = originalAppScripts;
for (const bundle of bundles) {
  appScripts = replaceBundleVersion(appScripts, bundle.entry, bundle.fileName, bundle.version);
}

const stale = [];
for (const bundle of bundles) {
  const outputPath = path.join(distDir, bundle.fileName);
  const current = fs.existsSync(outputPath) ? readText(outputPath) : null;
  if (current !== bundle.content) stale.push(path.relative(repoRoot, outputPath));

  const mapOutputPath = path.join(distDir, bundle.mapFileName);
  const currentMap = fs.existsSync(mapOutputPath) ? readText(mapOutputPath) : null;
  if (currentMap !== bundle.map) stale.push(path.relative(repoRoot, mapOutputPath));
}
if (originalAppScripts !== appScripts) stale.push(path.relative(repoRoot, appScriptsPath));
if (originalWorkerLoader !== workerLoader) stale.push(path.relative(repoRoot, workerLoaderPath));

if (checkOnly) {
  if (stale.length) {
    console.error("Runtime bundles are stale:");
    stale.forEach((file) => console.error(`- ${file}`));
    process.exit(1);
  }
  console.log(`Runtime bundles and sourcemaps are current (${bundles.map((bundle) => `${bundle.entry}:${bundle.version}`).join(", ")}).`);
  process.exit(0);
}

fs.mkdirSync(distDir, { recursive: true });
for (const bundle of bundles) {
  fs.writeFileSync(path.join(distDir, bundle.fileName), bundle.content);
  fs.writeFileSync(path.join(distDir, bundle.mapFileName), bundle.map);
}
fs.writeFileSync(appScriptsPath, appScripts);
if (originalWorkerLoader !== workerLoader) fs.writeFileSync(workerLoaderPath, workerLoader);
console.log(`Built ${bundles.length} runtime bundles and sourcemaps.`);
