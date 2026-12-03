// Lanternfish in the VS Code status bar. It only reads what the menu bar app already fetched
// (usage.json), so the rate-limited usage endpoints are never asked twice.

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";

import { Snapshot, isStale, level, parse, statusText, tooltip } from "./render";

const DIR = path.join(os.homedir(), "Library", "Application Support", "Lanternfish");
const FILE = "usage.json";
const TICK_MS = 60 * 1000;               // countdowns and staleness
const CLI_EVERY_MS = 5 * 60 * 1000;      // same pace as the app
const CLI_TIMEOUT_MS = 60 * 1000;

let item: vscode.StatusBarItem;
let snapshot: Snapshot | null = null;
let problem: string | undefined;
let lastCli = 0;
let cliRunning = false;

export function activate(context: vscode.ExtensionContext): void {
  item = vscode.window.createStatusBarItem("lanternfish.usage", vscode.StatusBarAlignment.Right, 100);
  item.name = "Lanternfish";
  item.command = "lanternfish.refresh";
  context.subscriptions.push(item);
  context.subscriptions.push(vscode.commands.registerCommand("lanternfish.refresh", () => refresh(true)));

  // The app replaces the file atomically (a new inode), so watch the folder, not the file.
  const watcher = watchFolder();
  if (watcher) context.subscriptions.push({ dispose: () => watcher.close() });
  const timer = setInterval(() => refresh(false), TICK_MS);
  context.subscriptions.push({ dispose: () => clearInterval(timer) });

  refresh(false);
  item.show();
}

export function deactivate(): void {}

function watchFolder(): fs.FSWatcher | undefined {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    return fs.watch(DIR, (_event, name) => {
      if (name === FILE) readFile();
    });
  } catch {
    return undefined;   // the minute timer still picks up changes
  }
}

function refresh(clicked: boolean): void {
  readFile();
  const now = new Date();
  if (snapshot === null || isStale(snapshot, now)) {
    if (clicked || Date.now() - lastCli >= CLI_EVERY_MS) runCli();
  }
}

function readFile(): void {
  try {
    const fresh = parse(fs.readFileSync(path.join(DIR, FILE), "utf8"));
    // Keep a newer CLI result over an older file.
    if (!snapshot || new Date(fresh.updated) >= new Date(snapshot.updated)) snapshot = fresh;
    problem = undefined;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") problem = `Could not read ${FILE}: ${(error as Error).message}`;
  }
  render();
}

/** Fallback while the app is not running: ask the CLI, if one is configured. */
function runCli(): void {
  const configured = vscode.workspace.getConfiguration("lanternfish").get<string>("command", "").trim();
  if (!configured || cliRunning) return;
  const command = configured.replace(/^~(?=$|\/)/, os.homedir());
  cliRunning = true;
  lastCli = Date.now();
  execFile(command, ["--json"], { timeout: CLI_TIMEOUT_MS }, (error, stdout) => {
    cliRunning = false;
    try {
      if (error) throw error;
      snapshot = parse(stdout);
      problem = undefined;
    } catch (err) {
      problem = `lanternfish --json failed: ${(err as Error).message.split("\n")[0]}`;
    }
    render();
  });
}

function render(): void {
  const now = new Date();
  item.text = statusText(snapshot);
  const md = new vscode.MarkdownString(tooltip(snapshot, now, problem));
  md.supportThemeIcons = true;
  item.tooltip = md;
  const severity = level(snapshot);
  item.backgroundColor = severity === "ok" ? undefined
    : new vscode.ThemeColor(severity === "error" ? "statusBarItem.errorBackground" : "statusBarItem.warningBackground");
  item.color = snapshot && isStale(snapshot, now) ? new vscode.ThemeColor("disabledForeground") : undefined;
}
