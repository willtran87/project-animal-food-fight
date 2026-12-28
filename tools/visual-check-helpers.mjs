import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const helpersDir = path.dirname(fileURLToPath(import.meta.url));

export const repoRoot = path.resolve(helpersDir, "..");
export const port = Number(process.env.FOOD_ANIMALS_PORT || 8173);
export const baseUrl = process.env.FOOD_ANIMALS_BASE_URL || `http://127.0.0.1:${port}`;

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wav": "audio/wav",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

export function loadPlaywright() {
  const localRequire = createRequire(import.meta.url);
  try {
    return localRequire("playwright");
  } catch (_err) {
    const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
    const skillClient = path.join(codexHome, "skills", "develop-web-game", "scripts", "web_game_playwright_client.js");
    try {
      return createRequire(skillClient)("playwright");
    } catch (fallbackErr) {
      throw new Error(
        `Playwright is required for this visual guard. Install it locally or run from Codex with the develop-web-game skill available.\n${fallbackErr.message}`,
      );
    }
  }
}

export async function urlResponds(url) {
  try {
    const response = await fetch(url, { method: "GET" });
    return response.ok;
  } catch (_err) {
    return false;
  }
}

async function serverListening(url) {
  try {
    await fetch(url, { method: "GET" });
    return true;
  } catch (_err) {
    return false;
  }
}

async function matchesThisCheckout() {
  const sentinelPath = path.join(repoRoot, "src", "app-scripts.js");
  const expected = fs.readFileSync(sentinelPath, "utf8").replace(/\r\n/g, "\n");
  try {
    const response = await fetch(new URL("/src/app-scripts.js", `${baseUrl}/`).href, { method: "GET" });
    if (!response.ok) return false;
    const actual = (await response.text()).replace(/\r\n/g, "\n");
    return actual === expected;
  } catch (_err) {
    return false;
  }
}

export async function waitForServer(url, timeoutMs = 6000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await urlResponds(url) && await matchesThisCheckout()) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

function createStaticServer(rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  return http.createServer((req, res) => {
    const method = req.method || "GET";
    if (method !== "GET" && method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method Not Allowed");
      return;
    }
    let pathname = "/";
    try {
      pathname = decodeURIComponent(new URL(req.url || "/", "http://127.0.0.1").pathname);
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad Request");
      return;
    }
    let filePath = path.resolve(resolvedRoot, `.${pathname}`);
    if (filePath !== resolvedRoot && !filePath.startsWith(`${resolvedRoot}${path.sep}`)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, "index.html");
    }
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const stat = fs.statSync(filePath);
    const totalSize = stat.size;
    const rangeHeader = typeof req.headers.range === "string" ? req.headers.range.trim() : "";
    let statusCode = 200;
    let start = 0;
    let end = totalSize > 0 ? totalSize - 1 : 0;
    const headers = {
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-cache",
    };
    if (rangeHeader.startsWith("bytes=") && totalSize > 0) {
      const firstSpec = rangeHeader.slice("bytes=".length).split(",")[0].trim();
      const match = firstSpec.match(/^(\d*)-(\d*)$/);
      if (match && (match[1] !== "" || match[2] !== "")) {
        let rangeStart = match[1] === "" ? null : Number(match[1]);
        let rangeEnd = match[2] === "" ? null : Number(match[2]);
        if (rangeStart === null && rangeEnd !== null) {
          rangeStart = Math.max(0, totalSize - rangeEnd);
          rangeEnd = totalSize - 1;
        } else {
          if (rangeEnd === null || rangeEnd >= totalSize) rangeEnd = totalSize - 1;
        }
        if (
          !Number.isInteger(rangeStart) ||
          !Number.isInteger(rangeEnd) ||
          rangeStart < 0 ||
          rangeStart >= totalSize ||
          rangeEnd < rangeStart
        ) {
          res.writeHead(416, { "Content-Range": `bytes */${totalSize}` });
          res.end();
          return;
        }
        statusCode = 206;
        start = rangeStart;
        end = rangeEnd;
        headers["Content-Range"] = `bytes ${start}-${end}/${totalSize}`;
        headers["Content-Length"] = end - start + 1;
      }
    }
    if (statusCode === 200) {
      headers["Content-Length"] = totalSize;
    }
    res.writeHead(statusCode, headers);
    if (method === "HEAD" || totalSize === 0) {
      res.end();
      return;
    }
    const stream = statusCode === 206 ? fs.createReadStream(filePath, { start, end }) : fs.createReadStream(filePath);
    const cleanupStream = () => {
      if (!res.writableEnded) stream.destroy();
    };
    res.once("close", cleanupStream);
    stream.on("error", () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
  });
}

function resolveLocalBindTarget() {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== "http:") {
    throw new Error(
      `FOOD_ANIMALS_BASE_URL (${baseUrl}) uses unsupported protocol ${parsed.protocol}; local static server only serves http:// URLs.`,
    );
  }
  const normalizedHost = parsed.hostname.replace(/^\[|\]$/g, "");
  const localHosts = new Set(["127.0.0.1", "localhost", "::1"]);
  if (!localHosts.has(normalizedHost)) {
    throw new Error(
      `FOOD_ANIMALS_BASE_URL (${baseUrl}) is not reachable and does not target a local host; start that server before running checks.`,
    );
  }
  const bindPort = parsed.port ? Number(parsed.port) : 80;
  const bindHost = normalizedHost === "localhost" ? "127.0.0.1" : normalizedHost;
  return { bindHost, bindPort };
}

export async function ensureServer(targetPath = "/") {
  const target = new URL(targetPath, `${baseUrl}/`).href;
  if (await serverListening(`${baseUrl}/`)) {
    if (await matchesThisCheckout() && await urlResponds(target)) return null;
    throw new Error(
      `Another server is already listening at ${baseUrl}, but it does not serve this checkout's src/app-scripts.js. Stop it or set FOOD_ANIMALS_PORT.`,
    );
  }
  const { bindHost, bindPort } = resolveLocalBindTarget();
  const httpServer = createStaticServer(repoRoot);
  let closed = false;
  let onExit = null;
  let onSigInt = null;
  let onSigTerm = null;
  const stop = () => {
    if (closed) return;
    closed = true;
    if (onExit) process.off("exit", onExit);
    if (onSigInt) process.off("SIGINT", onSigInt);
    if (onSigTerm) process.off("SIGTERM", onSigTerm);
    onExit = null;
    onSigInt = null;
    onSigTerm = null;
    try {
      httpServer.closeAllConnections?.();
      httpServer.close();
    } catch {
      // Ignore shutdown errors.
    }
  };
  await new Promise((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(bindPort, bindHost, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });
  httpServer.unref?.();
  onExit = () => stop();
  onSigInt = () => {
    stop();
    process.exit(130);
  };
  onSigTerm = () => {
    stop();
    process.exit(143);
  };
  process.once("exit", onExit);
  process.once("SIGINT", onSigInt);
  process.once("SIGTERM", onSigTerm);
  const ready = await waitForServer(target);
  if (!ready) {
    stop();
    throw new Error(`Could not start local static server at ${baseUrl}`);
  }
  return {
    kill: stop,
    close: stop,
    server: httpServer,
  };
}

export function assertNear(actual, expected, tolerance, message) {
  if (Math.abs(actual - expected) > tolerance) {
    throw new Error(`${message}: expected ${expected} +/- ${tolerance}, got ${actual}`);
  }
}
