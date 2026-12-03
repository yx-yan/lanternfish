import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { card, claudeFromOAuth, claudeFromStatusLine, codexFromRateLimits } from "../src/providers";
import { titleOf } from "../src/render";
import { cached } from "../src/sources";
import { connect, disconnect, isConnected } from "../src/statusLineSetup";

const ROOT = path.join(__dirname, "..", "..");            // vscode/
const FIXTURES = path.join(ROOT, "..", "tests", "fixtures");
const SCRIPT = path.join(ROOT, "resources", "lanternfish-statusline.js");
const NOW = new Date("2026-11-22T09:30:00Z");

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "lanternfish-"));
}

// Shape of `codex app-server` account/rateLimits/read, account id removed.
const CODEX = {
  rateLimits: {
    limitId: "codex",
    primary: { usedPercent: 58, windowDurationMins: 300, resetsAt: 1795836000 },
    secondary: { usedPercent: 12.5, windowDurationMins: 10080, resetsAt: 1796302711 },
    credits: { hasCredits: false, unlimited: false, balance: "0" },
    planType: "plus",
  },
};

test("codex limits from the app server", () => {
  const codex = codexFromRateLimits(CODEX);
  assert.equal(codex.plan, "plus");
  assert.deepEqual(codex.windows.map((w) => [w.label, w.left_percent]), [["5-hour", 42], ["Weekly", 87.5]]);
  assert.equal(codex.windows[0].resets_at, new Date(1795836000 * 1000).toISOString());
  assert.match(codexFromRateLimits({ rateLimits: null }).error ?? "", /no usage windows/);
});

test("claude limits from the status line, reset windows start over", () => {
  const saved = {
    received: "2026-11-22T09:20:00Z",
    rate_limits: {
      five_hour: { used_percentage: 16, resets_at: Date.parse("2026-11-22T09:00:00Z") / 1000 },   // passed
      seven_day: { used_percentage: 20, resets_at: Date.parse("2026-11-25T02:00:00Z") / 1000 },
    },
  };
  const claude = claudeFromStatusLine(saved, NOW);
  assert.deepEqual(claude.windows.map((w) => [w.label, w.left_percent, w.resets_at]),
    [["5-hour", 100, null], ["Weekly", 80, "2026-11-25T02:00:00.000Z"]]);
  assert.match(claude.note ?? "", /^from Claude Code \d\d:\d\d$/);
  assert.match(claudeFromStatusLine({}, NOW).error ?? "", /no limits/);
});

test("claude limits from the OAuth usage endpoint fixture", () => {
  const data = JSON.parse(fs.readFileSync(path.join(FIXTURES, "claude_usage.json"), "utf8"));
  const claude = claudeFromOAuth(data, "max");
  assert.equal(claude.plan, "max");
  assert.deepEqual(claude.windows.map((w) => [w.label, w.left_percent]), [["5-hour", 87], ["Weekly", 80]]);
});

test("title like the app's", () => {
  assert.equal(titleOf([claudeFromOAuth({ five_hour: { utilization: 16.4 } }, null), card("Codex", "X", { error: "x" })]),
    "C 84% · X —");
});

test("connect wraps the old status line and disconnect restores it", () => {
  const old = { theme: "dark", statusLine: { type: "command", command: "~/bin/my line.sh", padding: 1 } };
  const connected = connect(old, "/usr/bin/node", "/s/lanternfish-statusline.js", "/s/out.json");
  assert.ok(isConnected(connected));
  assert.equal(connected.theme, "dark");
  assert.equal(connected.statusLine.padding, 1);
  assert.match(connected.statusLine.command, /^"\/usr\/bin\/node" "\/s\/lanternfish-statusline.js" --out "\/s\/out.json" --wrap /);
  assert.deepEqual(connect(connected, "a", "/s/lanternfish-statusline.js", "c"), connected);   // idempotent
  const moved = connect(connected, "/usr/bin/node", "/t/lanternfish-statusline.js", "/t/out.json");   // new install path
  assert.match(moved.statusLine.command, /"\/t\/lanternfish-statusline.js" --out "\/t\/out.json" --wrap /);
  assert.deepEqual(disconnect(moved), old);
  assert.deepEqual(disconnect(connected), old);
  const none = connect({}, "/usr/bin/node", "/s/lanternfish-statusline.js", "/s/out.json");
  assert.deepEqual(disconnect(none), {});
  assert.throws(() => connect({}, '/a"b/node', "s", "o"));
});

test("status line script saves limits and runs the wrapped command", () => {
  const dir = tmp();
  const out = path.join(dir, "limits.json");
  const wrap = Buffer.from(JSON.stringify({ type: "command", command: "cat" })).toString("base64");
  const input = JSON.stringify({ model: { id: "x" }, rate_limits: { five_hour: { used_percentage: 3, resets_at: 1 } } });
  const run = spawnSync(process.execPath, [SCRIPT, "--out", out, "--wrap", wrap], { input, encoding: "utf8" });
  assert.equal(run.status, 0);
  assert.equal(run.stdout, input);                                             // old status line output intact
  const saved = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(saved.rate_limits.five_hour.used_percentage, 3);
  assert.ok(Date.parse(saved.received) > 0);

  fs.rmSync(out);
  const quiet = spawnSync(process.execPath, [SCRIPT, "--out", out], { input: '{"model":{}}', encoding: "utf8" });
  assert.equal(quiet.status, 0);
  assert.equal(quiet.stdout, "");
  assert.equal(fs.existsSync(out), false);                                     // no limits, nothing saved
});

test("cache is shared and keeps the last good numbers while rate limited", async () => {
  const file = path.join(tmp(), "cache.json");
  let calls = 0;
  const good = codexFromRateLimits(CODEX);
  const first = await cached(file, 60_000, async () => { calls++; return good; });
  const second = await cached(file, 60_000, async () => { calls++; return good; });
  assert.equal(calls, 1);
  assert.deepEqual(first, second);
  const limited = await cached(file, 0, async () => card("Codex", "X", { error: "rate limited", rate_limited: true }));
  assert.equal(limited.rate_limited, true);
  assert.deepEqual(limited.windows, good.windows);
  assert.ok(limited.stale_at);
});
