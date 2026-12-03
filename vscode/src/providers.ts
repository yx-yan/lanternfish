// Pure parsers: each source's data -> one provider card. No I/O, so they are tested on fixtures.

import { SnapshotProvider, SnapshotWindow, hhmm } from "./render";

export function card(name: string, short: string | null, fields: Partial<SnapshotProvider> = {}): SnapshotProvider {
  return {
    name, short, plan: null, error: null, rate_limited: false, token_expired: false,
    retry_at: null, stale_at: null, windows: [], money: [], ...fields,
  };
}

export function window(label: string, used: number, resetsAt: Date | null): SnapshotWindow {
  return {
    label, group: null, used_percent: used,
    left_percent: Math.min(100, Math.max(0, 100 - used)),
    resets_at: resetsAt ? resetsAt.toISOString() : null,
  };
}

function epoch(seconds: unknown): Date | null {
  return typeof seconds === "number" && seconds > 0 ? new Date(seconds * 1000) : null;
}

function windowLabel(minutes: unknown, fallback: string): string {
  if (minutes === 300) return "5-hour";
  if (minutes === 10080) return "Weekly";
  if (typeof minutes === "number" && minutes > 0 && minutes % 60 === 0) return `${minutes / 60}-hour`;
  return fallback;
}

/** Codex: the result of `codex app-server`'s account/rateLimits/read. */
export function codexFromRateLimits(result: any): SnapshotProvider {
  const limits = result?.rateLimits;
  const windows: SnapshotWindow[] = [];
  for (const [key, fallback] of [["primary", "Short"], ["secondary", "Long"]] as const) {
    const block = limits?.[key];
    if (typeof block?.usedPercent !== "number") continue;
    windows.push(window(windowLabel(block.windowDurationMins, fallback), block.usedPercent, epoch(block.resetsAt)));
  }
  if (!windows.length) return card("Codex", "X", { error: "no usage windows in response" });
  return card("Codex", "X", { plan: limits?.planType ?? null, windows });
}

/**
 * Claude: the `rate_limits` Claude Code passes to its status line command, saved by
 * lanternfish-statusline.js with the time it arrived. A window whose reset time has passed
 * has started over, so it shows as full until Claude Code reports it again.
 */
export function claudeFromStatusLine(saved: any, now: Date): SnapshotProvider {
  const limits = saved?.rate_limits ?? {};
  const windows: SnapshotWindow[] = [];
  for (const [key, label] of [["five_hour", "5-hour"], ["seven_day", "Weekly"]] as const) {
    const block = limits[key];
    if (typeof block?.used_percentage !== "number") continue;
    const resets = epoch(block.resets_at);
    windows.push(resets && resets <= now ? window(label, 0, null) : window(label, block.used_percentage, resets));
  }
  if (!windows.length) return card("Claude", "C", { error: "no limits from Claude Code yet" });
  const received = typeof saved.received === "string" ? saved.received : null;
  return card("Claude", "C", { windows, note: received ? `from Claude Code ${hhmm(received)}` : undefined });
}

/** Claude: GET /api/oauth/usage, only when the user turned on lanternfish.claude.useOAuthToken. */
export function claudeFromOAuth(data: any, plan: string | null): SnapshotProvider {
  const windows: SnapshotWindow[] = [];
  for (const [key, label] of [["five_hour", "5-hour"], ["seven_day", "Weekly"]] as const) {
    const block = data?.[key];
    if (typeof block?.utilization !== "number") continue;
    windows.push(window(label, block.utilization, block.resets_at ? new Date(block.resets_at) : null));
  }
  if (!windows.length) return card("Claude", "C", { error: "no usage windows in response" });
  return card("Claude", "C", { plan, windows });
}
