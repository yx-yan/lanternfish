import * as assert from "node:assert/strict";
import { test } from "node:test";

import { Snapshot, bar, cards, isStale, level, parse, statusText, tooltip, until } from "../src/render";

const NOW = new Date("2026-11-22T09:30:00Z");

function snap(lefts: number[], extra: Partial<Snapshot> = {}): Snapshot {
  return {
    version: 1,
    updated: "2026-11-22T09:28:00Z",
    title: "C 84% · X 42%",
    providers: lefts.map((left, i) => ({
      name: `P${i}`, short: `S${i}`, plan: null, error: null, rate_limited: false, token_expired: false,
      retry_at: null, stale_at: null, money: [],
      windows: [{ label: "5-hour", group: null, used_percent: 100 - left, left_percent: left, resets_at: null }],
    })),
    ...extra,
  };
}

test("parse rejects other versions", () => {
  assert.throws(() => parse('{"version": 2, "providers": []}'));
  assert.equal(parse(JSON.stringify(snap([50]))).title, "C 84% · X 42%");
});

test("status text falls back to the name", () => {
  assert.equal(statusText(null), "$(pulse) Lanternfish");
  assert.equal(statusText(snap([50])), "$(pulse) C 84% · X 42%");
});

test("level follows the shown windows at the alert levels", () => {
  assert.equal(level(snap([84, 42])), "ok");
  assert.equal(level(snap([84, 20.4])), "warning");
  assert.equal(level(snap([84, 5])), "error");
  assert.equal(level(null), "ok");
  const menuOnly = snap([3]);
  menuOnly.providers[0].short = null;     // API rows never colour the status bar
  assert.equal(level(menuOnly), "ok");
});

test("stale after 15 minutes", () => {
  assert.equal(isStale(snap([50]), NOW), false);
  assert.equal(isStale(snap([50], { updated: "2026-11-22T09:10:00Z" }), NOW), true);
});

test("countdown and bar", () => {
  assert.equal(until("2026-11-22T14:02:00Z", NOW), "4h 32m");
  assert.equal(until("2026-11-25T14:30:00Z", NOW), "3d 5h");
  assert.equal(until("2026-11-22T09:00:00Z", NOW), "now");
  assert.equal(until(null, NOW), "");
  assert.equal(bar(100), "▓".repeat(15));
  assert.equal(bar(0), "░".repeat(15));
  assert.equal(bar(84), "▓".repeat(13) + "░".repeat(2));
});

test("cards show plan, groups, errors and money", () => {
  const s = snap([84]);
  s.providers[0] = { ...s.providers[0], name: "Gemini", plan: "pro", windows: [
    { label: "5-hour", group: null, used_percent: 1, left_percent: 99, resets_at: "2026-11-22T10:00:00Z" },
    { label: "Weekly", group: "Claude & GPT", used_percent: 0, left_percent: 100, resets_at: null },
  ] };
  s.providers.push({ name: "Codex", short: "X", plan: null, error: "network error", rate_limited: false,
    token_expired: false, retry_at: null, stale_at: null, windows: [], money: [] });
  s.providers.push({ name: "DeepSeek API", short: null, plan: null, error: null, rate_limited: false,
    token_expired: false, retry_at: null, stale_at: null, windows: [],
    money: [{ label: "Balance", amount: 1234.5, currency: "CNY" }] });
  const text = cards(s, NOW);
  assert.match(text, /^Gemini {27}Pro$/m);
  assert.match(text, /^5-hour  ▓{15}  99%  30m$/m);
  assert.match(text, /^Claude & GPT\nWeekly  ▓{15} 100%$/m);
  assert.match(text, /^Codex\n— network error$/m);
  assert.match(text, /^Balance      ¥1,234.50$/m);
});

test("tooltip without data asks for the app", () => {
  assert.match(tooltip(null, NOW), /Start the Lanternfish/);
  assert.match(tooltip(snap([50], { updated: "2026-11-22T09:00:00Z" }), NOW), /is the Lanternfish app running/);
});
