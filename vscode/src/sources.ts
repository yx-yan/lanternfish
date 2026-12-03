// I/O for each source. Every fetch resolves to a provider card; failures become card errors.

import { execFile, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { card, claudeFromOAuth, codexFromRateLimits } from "./providers";
import { Snapshot, SnapshotProvider, parse } from "./render";

const HOME = os.homedir();
const FETCH_TIMEOUT_MS = 20 * 1000;

export const APP_SNAPSHOT = path.join(HOME, "Library", "Application Support", "Lanternfish", "usage.json");
export const APP_FRESH_MS = 10 * 60 * 1000;   // the app refreshes every 5 minutes

export function claudeDir(): string {
  return process.env.CLAUDE_CONFIG_DIR || path.join(HOME, ".claude");
}

export function codexDir(): string {
  return process.env.CODEX_HOME || path.join(HOME, ".codex");
}

export function readJson(file: string): any | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

/** The menu bar app's snapshot, when it is recent enough to stand in for our own fetches. */
export function readAppSnapshot(now: Date): Snapshot | null {
  try {
    const snapshot = parse(fs.readFileSync(APP_SNAPSHOT, "utf8"));
    return now.getTime() - new Date(snapshot.updated).getTime() <= APP_FRESH_MS ? snapshot : null;
  } catch {
    return null;
  }
}

// ---------- Codex: `codex app-server`, account/rateLimits/read ----------

function newestFirst(dirs: string[]): string[] {
  return dirs.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
}

/** The codex binary: the setting, PATH, then the copies the OpenAI extension and ChatGPT app ship. */
export function findCodex(setting: string): string | null {
  const exe = process.platform === "win32" ? "codex.exe" : "codex";
  if (setting.trim()) return setting.trim().replace(/^~(?=$|[\\/])/, HOME);
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (dir && fs.existsSync(path.join(dir, exe))) return path.join(dir, exe);
  }
  const candidates: string[] = [];
  for (const root of [".vscode", ".vscode-insiders", ".cursor", ".windsurf"].map((d) => path.join(HOME, d, "extensions"))) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(root).filter((name) => name.startsWith("openai.chatgpt-"));
    } catch {
      continue;
    }
    for (const name of names) {
      const bin = path.join(root, name, "bin");
      try {
        for (const platform of fs.readdirSync(bin)) {
          const file = path.join(bin, platform, exe);
          if (fs.existsSync(file)) candidates.push(file);
        }
      } catch {
        // no bin folder in this version
      }
    }
  }
  if (candidates.length) return newestFirst(candidates)[0];
  const app = "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex";
  return process.platform === "darwin" && fs.existsSync(app) ? app : null;
}

/** One JSON-RPC exchange with a short-lived app server: initialize, then read the limits. */
function codexRateLimits(bin: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["app-server"], { stdio: ["pipe", "pipe", "ignore"] });
    let buffer = "";
    let done = false;
    const finish = (error: Error | null, value?: any) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error("codex app-server timed out")), FETCH_TIMEOUT_MS);
    child.on("error", (error) => finish(error));
    child.on("exit", (code) => finish(new Error(`codex app-server exited (${code})`)));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        let message: any;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.id !== 2) continue;
        if (message.error) finish(new Error(message.error.message ?? "request failed"));
        else finish(null, message.result);
      }
    });
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + "\n");
    child.stdin.on("error", () => {});
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "lanternfish", version: "0.2.0" } } });
    send({ method: "initialized" });
    send({ id: 2, method: "account/rateLimits/read" });
  });
}

export async function fetchCodex(bin: string): Promise<SnapshotProvider> {
  try {
    return codexFromRateLimits(await codexRateLimits(bin));
  } catch (error) {
    return card("Codex", "X", { error: firstLine(error) });
  }
}

// ---------- Claude (opt-in): Claude Code's OAuth token, GET /api/oauth/usage ----------

const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const RELOGIN = "run `claude` to sign in again";

function claudeCredentials(): Promise<string> {
  const file = path.join(claudeDir(), ".credentials.json");
  if (process.platform !== "darwin") return fs.promises.readFile(file, "utf8");
  return new Promise((resolve, reject) => {
    execFile("security", ["find-generic-password", "-s", "Claude Code-credentials", "-w"], { timeout: 10000 },
      (error, stdout) => {
        if (!error) return resolve(stdout);
        fs.promises.readFile(file, "utf8").then(resolve, reject);
      });
  });
}

export async function fetchClaudeOAuth(): Promise<SnapshotProvider> {
  let oauth: any;
  try {
    oauth = JSON.parse(await claudeCredentials()).claudeAiOauth;
  } catch {
    return card("Claude", "C", { error: `no Claude Code login; ${RELOGIN}` });
  }
  if (!oauth?.accessToken) return card("Claude", "C", { error: "unreadable Claude Code credentials" });
  if (typeof oauth.expiresAt === "number" && oauth.expiresAt < Date.now()) {
    return card("Claude", "C", { error: `token expired; ${RELOGIN}`, token_expired: true });
  }
  try {
    const response = await fetch(CLAUDE_USAGE_URL, {
      headers: { Authorization: `Bearer ${oauth.accessToken}`, "anthropic-beta": "oauth-2025-04-20" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (response.status === 429) {
      const seconds = Number(response.headers.get("retry-after"));
      const retryAt = seconds > 0 ? new Date(Date.now() + seconds * 1000).toISOString() : null;
      return card("Claude", "C", { error: "rate limited", rate_limited: true, retry_at: retryAt });
    }
    if (response.status === 401 || response.status === 403) {
      return card("Claude", "C", { error: `auth rejected (HTTP ${response.status})` });
    }
    if (!response.ok) return card("Claude", "C", { error: `HTTP ${response.status}` });
    return claudeFromOAuth(await response.json(), oauth.subscriptionType ?? null);
  } catch (error) {
    return card("Claude", "C", { error: (error as Error).name === "TimeoutError" ? "network error" : firstLine(error) });
  }
}

// ---------- shared cache, so several VS Code windows make one request per refresh ----------

interface Entry {
  at: number;
  card: SnapshotProvider;
  good?: SnapshotProvider;
  goodAt?: number;
}

/**
 * The cached card when it is younger than maxAgeMs, else a fresh fetch. While rate limited,
 * the last good numbers stay on screen with the time they were fetched.
 */
export async function cached(file: string, maxAgeMs: number, fetcher: () => Promise<SnapshotProvider>): Promise<SnapshotProvider> {
  const entry: Entry | undefined = readJson(file);
  const now = Date.now();
  if (entry?.card && now - entry.at < maxAgeMs) return entry.card;
  let shown = await fetcher();
  const next: Entry = { at: now, card: shown, good: entry?.good, goodAt: entry?.goodAt };
  if (!shown.error) {
    next.good = shown;
    next.goodAt = now;
  } else if (shown.rate_limited && entry?.good && entry.goodAt) {
    shown = { ...shown, plan: entry.good.plan, windows: entry.good.windows,
      stale_at: new Date(entry.goodAt).toISOString() };
    next.card = shown;
  }
  writeAtomic(file, JSON.stringify(next));
  return shown;
}

export function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  } catch {
    fs.rmSync(tmp, { force: true });
  }
}

function firstLine(error: unknown): string {
  return String((error as Error)?.message ?? error).split("\n")[0];
}
