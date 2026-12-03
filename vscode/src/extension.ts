// Lanternfish in the VS Code status bar: Claude and Codex usage limits while you code.
//
// Sources, in order: the Lanternfish menu bar app's usage.json while it is fresh (no requests
// at all); otherwise Codex through `codex app-server` and Claude through the rate limits Claude
// Code passes to its status line. Reading Claude Code's OAuth token is opt-in.

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";

import { card, claudeFromStatusLine } from "./providers";
import { Snapshot, SnapshotProvider, level, snapshotOf, statusText, tooltip } from "./render";
import {
  APP_SNAPSHOT, cached, claudeDir, codexDir, fetchClaudeOAuth, fetchCodex, findCodex, readAppSnapshot, readJson,
} from "./sources";
import { SCRIPT_NAME, connect, disconnect, isConnected, isConnectedTo } from "./statusLineSetup";

const TICK_MS = 60 * 1000;                     // re-read files, redraw countdowns
const REFRESH_MS = 5 * 60 * 1000 - 30 * 1000;  // network fetches, shared by all windows
const CLICK_MIN_AGE_MS = 60 * 1000;            // a click never asks more than once a minute
const LIMITS_FILE = "claude-rate-limits.json";

let item: vscode.StatusBarItem;
let storage: string;
let snapshot: Snapshot | null = null;
let fromApp = false;
let busy = false;

export function activate(context: vscode.ExtensionContext): void {
  storage = context.globalStorageUri.fsPath;
  fs.mkdirSync(storage, { recursive: true });
  installScript(context);

  item = vscode.window.createStatusBarItem("lanternfish.usage", vscode.StatusBarAlignment.Right, 100);
  item.name = "Lanternfish";
  item.command = "lanternfish.refresh";
  context.subscriptions.push(
    item,
    vscode.commands.registerCommand("lanternfish.refresh", () => update(true)),
    vscode.commands.registerCommand("lanternfish.connectClaude", connectClaude),
    vscode.commands.registerCommand("lanternfish.disconnectClaude", disconnectClaude),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("lanternfish")) update(true);
    }),
  );

  // Files are replaced atomically (a new inode), so watch their folders, not the files.
  watch(context, storage, LIMITS_FILE);
  watch(context, path.dirname(APP_SNAPSHOT), path.basename(APP_SNAPSHOT));
  const timer = setInterval(() => update(false), TICK_MS);
  context.subscriptions.push({ dispose: () => clearInterval(timer) });

  render();
  item.show();
  update(false);
}

export function deactivate(): void {}

/** Keep a copy of the status line script at a path that survives extension updates. */
function installScript(context: vscode.ExtensionContext): void {
  const source = context.asAbsolutePath(path.join("resources", SCRIPT_NAME));
  const target = path.join(storage, SCRIPT_NAME);
  const text = fs.readFileSync(source, "utf8");
  if (readText(target) !== text) fs.writeFileSync(target, text);
}

function watch(context: vscode.ExtensionContext, dir: string, file: string): void {
  try {
    const watcher = fs.watch(dir, (_event, name) => {
      if (name === file) update(false);
    });
    context.subscriptions.push({ dispose: () => watcher.close() });
  } catch {
    // folder missing: the minute timer still picks changes up
  }
}

async function update(clicked: boolean): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const now = new Date();
    const app = readAppSnapshot(now);
    fromApp = app !== null;
    if (app) {
      snapshot = app;
      return;
    }
    const maxAge = clicked ? CLICK_MIN_AGE_MS : REFRESH_MS;
    const providers = [await claudeCard(now, maxAge), await codexCard(maxAge)]
      .filter((p): p is SnapshotProvider => p !== null);
    snapshot = providers.length ? snapshotOf(providers, now) : null;
  } finally {
    busy = false;
    render();
  }
}

async function claudeCard(now: Date, maxAge: number): Promise<SnapshotProvider | null> {
  if (config().get<boolean>("claude.useOAuthToken", false)) {
    return cached(path.join(storage, "claude-oauth-cache.json"), maxAge, fetchClaudeOAuth);
  }
  const saved = readJson(path.join(storage, LIMITS_FILE));
  if (saved) return claudeFromStatusLine(saved, now);
  if (!fs.existsSync(claudeDir())) return null;   // no Claude Code here
  const connected = isConnected(readJson(claudeSettings()));
  return card("Claude", "C", {
    error: connected ? "updates when you use Claude Code in a terminal" : "not connected; run Lanternfish: Connect Claude Code",
  });
}

async function codexCard(maxAge: number): Promise<SnapshotProvider | null> {
  const bin = findCodex(config().get<string>("codexPath", ""));
  if (!bin) {
    return fs.existsSync(codexDir()) ? card("Codex", "X", { error: "codex not found; set lanternfish.codexPath" }) : null;
  }
  return cached(path.join(storage, "codex-cache.json"), maxAge, () => fetchCodex(bin));
}

function render(): void {
  const now = new Date();
  item.text = statusText(snapshot);
  const extra = fromApp ? "From the Lanternfish app." : undefined;
  const md = new vscode.MarkdownString(snapshot ? tooltip(snapshot, now, extra) : emptyTooltip());
  md.supportThemeIcons = true;
  md.isTrusted = { enabledCommands: ["lanternfish.connectClaude"] };
  item.tooltip = md;
  const severity = level(snapshot);
  item.backgroundColor = severity === "ok" ? undefined
    : new vscode.ThemeColor(severity === "error" ? "statusBarItem.errorBackground" : "statusBarItem.warningBackground");
}

function emptyTooltip(): string {
  return "No Claude Code or Codex found on this machine.\n\n"
    + "[Connect Claude Code](command:lanternfish.connectClaude) after installing it, "
    + "or set `lanternfish.codexPath`.";
}

// ---------- Claude Code status line ----------

function claudeSettings(): string {
  return path.join(claudeDir(), "settings.json");
}

async function connectClaude(): Promise<void> {
  const file = claudeSettings();
  const existing = readText(file);
  let settings: any = {};
  if (existing !== undefined) {
    try {
      settings = JSON.parse(existing);
    } catch {
      vscode.window.showErrorMessage(`Lanternfish could not read ${file}: it is not valid JSON.`);
      return;
    }
  }
  if (isConnectedTo(settings, path.join(storage, SCRIPT_NAME))) {
    vscode.window.showInformationMessage("Claude Code is already connected to Lanternfish.");
    return;
  }
  const node = await findNode();
  if (!node) {
    vscode.window.showErrorMessage("Lanternfish needs Node.js to run its status line script, and none was found on PATH.");
    return;
  }
  const keeps = settings.statusLine ? " Your current status line keeps showing as before." : "";
  const choice = await vscode.window.showInformationMessage(
    `Lanternfish will set Claude Code's status line command in ${file}, to save the usage limits Claude Code `
    + `reports after each reply.${keeps} A backup of the file is kept next to it.`,
    { modal: true }, "Connect");
  if (choice !== "Connect") return;
  if (existing !== undefined) fs.writeFileSync(`${file}.lanternfish-backup`, existing);
  const next = connect(settings, node, path.join(storage, SCRIPT_NAME), path.join(storage, LIMITS_FILE));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + "\n");
  vscode.window.showInformationMessage(
    "Claude Code connected. Limits appear after its next reply in a terminal (Pro, Max and Ultra plans report them; the VS Code panel does not run status lines).");
  update(false);
}

async function disconnectClaude(): Promise<void> {
  const file = claudeSettings();
  const settings = readJson(file);
  if (!isConnected(settings)) {
    vscode.window.showInformationMessage("Claude Code is not connected to Lanternfish.");
    return;
  }
  fs.writeFileSync(file, JSON.stringify(disconnect(settings), null, 2) + "\n");
  fs.rmSync(path.join(storage, LIMITS_FILE), { force: true });
  vscode.window.showInformationMessage("Claude Code disconnected; its previous status line is back.");
  update(false);
}

/** An absolute node path, since Claude Code may run the status line with a different PATH. */
function findNode(): Promise<string | null> {
  const run = (command: string, args: string[]) => new Promise<string | null>((resolve) => {
    execFile(command, args, { timeout: 10000 }, (error, stdout) => {
      const first = stdout?.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
      resolve(!error && first && fs.existsSync(first) ? first : null);
    });
  });
  if (process.platform === "win32") return run("where", ["node"]);
  return run("/bin/sh", ["-c", "command -v node"]).then((found) =>
    found ?? run(process.env.SHELL || "/bin/zsh", ["-lc", "command -v node"]));
}

function config(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration("lanternfish");
}

function readText(file: string): string | undefined {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}
