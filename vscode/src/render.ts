// Pure text for the status bar and its tooltip, built from the app's usage.json (version 1).
// No vscode import, so it can be tested with plain node.

export interface SnapshotWindow {
  label: string;
  group: string | null;
  used_percent: number;
  left_percent: number;
  resets_at: string | null;
}

export interface SnapshotMoney {
  label: string;
  amount: number;
  currency: string;
}

export interface SnapshotProvider {
  name: string;
  short: string | null;
  plan: string | null;
  error: string | null;
  rate_limited: boolean;
  token_expired: boolean;
  retry_at: string | null;
  stale_at: string | null;
  windows: SnapshotWindow[];
  money: SnapshotMoney[];
  note?: string;           // extension only: where the numbers came from, e.g. "from Claude Code 14:03"
}

export interface Snapshot {
  version: number;
  updated: string;
  title: string;
  providers: SnapshotProvider[];
}

export const SUPPORTED_VERSION = 1;
export const STALE_MS = 15 * 60 * 1000;   // the app refreshes every 5 minutes
const BAR_CELLS = 15;
const CARD_WIDTH = 36;   // label + bar + % + countdown
const ICON = "$(pulse)";

export type Level = "ok" | "warning" | "error";

export function parse(text: string): Snapshot {
  const data = JSON.parse(text);
  if (data?.version !== SUPPORTED_VERSION || !Array.isArray(data.providers)) {
    throw new Error(`unsupported usage.json (version ${data?.version})`);
  }
  return data as Snapshot;
}

export function isStale(snapshot: Snapshot, now: Date): boolean {
  return now.getTime() - new Date(snapshot.updated).getTime() > STALE_MS;
}

/** Status bar title, as the app writes it: 'C 84% · X 42%', what is left in each first window. */
export function titleOf(providers: SnapshotProvider[]): string {
  return providers
    .filter((p) => p.short !== null)
    .map((p) => `${p.short} ${p.windows.length ? `${Math.round(p.windows[0].left_percent)}%` : "—"}`)
    .join(" · ");
}

export function snapshotOf(providers: SnapshotProvider[], updated: Date): Snapshot {
  return { version: SUPPORTED_VERSION, updated: updated.toISOString(), title: titleOf(providers), providers };
}

export function statusText(snapshot: Snapshot | null): string {
  return snapshot?.title ? `${ICON} ${snapshot.title}` : `${ICON} Lanternfish`;
}

/** Colour of the status bar item: judged on the windows its text shows, at the alert levels. */
export function level(snapshot: Snapshot | null): Level {
  const shown = (snapshot?.providers ?? [])
    .filter((p) => p.short !== null && p.windows.length > 0)
    .map((p) => Math.round(p.windows[0].left_percent));
  const lowest = Math.min(...shown);
  if (lowest <= 5) return "error";
  if (lowest <= 20) return "warning";
  return "ok";
}

export function until(when: string | null, now: Date): string {
  if (!when) return "";
  const minutes = Math.floor((new Date(when).getTime() - now.getTime()) / 60000);
  if (minutes <= 0) return "now";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function bar(left: number): string {
  const filled = Math.round((Math.min(100, Math.max(0, left)) / 100) * BAR_CELLS);
  return "▓".repeat(filled) + "░".repeat(BAR_CELLS - filled);
}

export function hhmm(when: string): string {
  const date = new Date(when);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

const SYMBOLS: Record<string, string> = { USD: "$", CNY: "¥", SGD: "S$", EUR: "€" };

function money(value: SnapshotMoney): string {
  const amount = value.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const symbol = SYMBOLS[value.currency.toUpperCase()];
  return symbol ? `${symbol}${amount}` : `${amount} ${value.currency}`;
}

function errorLine(provider: SnapshotProvider): string {
  if (!provider.rate_limited) return `— ${provider.error}`;
  const from = provider.stale_at ? ` · data from ${hhmm(provider.stale_at)}` : "";
  return `rate limited${from}`;
}

/** One monospace card per provider, like the menu: label, bar, % left, reset countdown. */
export function cards(snapshot: Snapshot, now: Date): string {
  const blocks: string[] = [];
  for (const provider of snapshot.providers) {
    const plan = provider.plan ? provider.plan[0].toUpperCase() + provider.plan.slice(1) : "";
    const lines = [plan ? `${provider.name.padEnd(CARD_WIDTH - plan.length)}${plan}` : provider.name];
    if (provider.error) lines.push(errorLine(provider));
    if (provider.note) lines.push(provider.note);
    let group: string | null = null;
    for (const window of provider.windows) {
      if (window.group !== group) {
        group = window.group;
        if (group) lines.push(group);
      }
      const left = `${Math.round(window.left_percent)}%`.padStart(4);
      lines.push(`${window.label.padEnd(7)} ${bar(window.left_percent)} ${left}  ${until(window.resets_at, now)}`.trimEnd());
    }
    for (const value of provider.money) lines.push(`${value.label.padEnd(12)} ${money(value)}`);
    blocks.push(lines.join("\n"));
  }
  return blocks.join("\n\n");
}

/** Tooltip markdown: the cards in a code block, then when the data is from. */
export function tooltip(snapshot: Snapshot | null, now: Date, problem?: string): string {
  if (!snapshot) {
    return problem ?? "No usage yet. Start the Lanternfish menu bar app.";
  }
  const parts = ["```text", cards(snapshot, now), "```"];
  let footer = `Updated ${hhmm(snapshot.updated)}`;
  if (isStale(snapshot, now)) footer += " — is the Lanternfish app running?";
  parts.push(footer + "  ·  click to refresh");
  if (problem) parts.push(problem);
  return parts.join("\n");
}
