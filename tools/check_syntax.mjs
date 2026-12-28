import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(toolsDir, "..");
const scanRoots = ["src", "tools", "dist"];
const syntaxExtensions = new Set([".js", ".mjs"]);
const htmlFiles = [
  "index.html",
  ...walk("local-test-pages", new Set([".html"])),
]
  .filter((file, index, all) => all.indexOf(file) === index)
  .sort((a, b) => a.localeCompare(b));

function walk(relativeDir, extensions) {
  const absoluteDir = path.join(repoRoot, relativeDir);
  if (!fs.existsSync(absoluteDir)) return [];
  return fs.readdirSync(absoluteDir, { withFileTypes: true }).flatMap((entry) => {
    const relativePath = path.join(relativeDir, entry.name);
    if (entry.isDirectory()) return walk(relativePath, extensions);
    return extensions.has(path.extname(entry.name)) ? [relativePath] : [];
  });
}

function findPythonCommand() {
  const candidates = [process.env.PYTHON, "python", "python3"].filter(Boolean);
  for (const cmd of candidates) {
    const probe = spawnSync(cmd, ["--version"], { cwd: repoRoot, encoding: "utf8" });
    if (probe.status === 0) return cmd;
  }
  return null;
}

const files = scanRoots
  .flatMap((dir) => walk(dir, syntaxExtensions))
  .filter((file, index, all) => all.indexOf(file) === index)
  .sort((a, b) => a.localeCompare(b));

const failures = [];
for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  if (result.status === 0) continue;
  failures.push({ file, stdout: result.stdout, stderr: result.stderr });
}

let inlineScriptCount = 0;
for (const htmlFile of htmlFiles) {
  const abs = path.join(repoRoot, htmlFile);
  if (!fs.existsSync(abs)) continue;
  const content = fs.readFileSync(abs, "utf8");
  const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let blockIndex = 0;
  for (const match of content.matchAll(scriptPattern)) {
    const attrs = match[1] || "";
    const body = (match[2] || "").trim();
    if (/\bsrc\s*=/i.test(attrs) || !body) continue;
    blockIndex += 1;
    inlineScriptCount += 1;
    try {
      new vm.Script(body, { filename: `${htmlFile}#inline-script-${blockIndex}` });
    } catch (error) {
      failures.push({
        file: `${htmlFile} (inline <script> #${blockIndex})`,
        stdout: "",
        stderr: error.stack || error.message,
      });
    }
  }
}

const pythonFiles = walk("tools", new Set([".py"])).sort((a, b) => a.localeCompare(b));
let checkedPythonCount = 0;
if (pythonFiles.length) {
  const pythonCmd = findPythonCommand();
  if (pythonCmd) {
    const pyCheck = spawnSync(
      pythonCmd,
      [
        "-c",
        "import ast, pathlib, sys\nfor p in sys.argv[1:]:\n    ast.parse(pathlib.Path(p).read_text(encoding='utf-8'), filename=p)",
        ...pythonFiles,
      ],
      { cwd: repoRoot, encoding: "utf8" },
    );
    checkedPythonCount = pythonFiles.length;
    if (pyCheck.status !== 0) {
      failures.push({
        file: "tools/*.py",
        stdout: pyCheck.stdout,
        stderr: pyCheck.stderr,
      });
    }
  }
}

if (failures.length) {
  console.error(`Syntax check failed: ${failures.length} failure(s).`);
  for (const failure of failures) {
    console.error(`\n${failure.file}`);
    if (failure.stdout) console.error(failure.stdout.trimEnd());
    if (failure.stderr) console.error(failure.stderr.trimEnd());
  }
  process.exit(1);
}

console.log(
  `Syntax check passed: ${files.length} JS/MJS files, ${inlineScriptCount} inline HTML script(s), ${checkedPythonCount} Python tool(s) checked.`,
);
