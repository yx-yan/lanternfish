#!/usr/bin/env node
// Claude Code status line command installed by the Lanternfish VS Code extension.
//
// Claude Code pipes the session's JSON to this script on stdin. If it carries `rate_limits`
// (Pro/Max subscribers, after the first reply), they are saved to --out with the time they
// arrived, for the extension to show. Then the status line the user had before, passed as
// --wrap (base64 JSON of their old statusLine setting), runs with the same input, so their
// status line looks exactly as it did. Without --wrap it prints nothing.
"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

function save(out, input) {
  let data;
  try {
    data = JSON.parse(input);
  } catch {
    return;
  }
  const limits = data && data.rate_limits;
  if (!limits || (!limits.five_hour && !limits.seven_day)) return;
  const tmp = path.join(path.dirname(out), `.${path.basename(out)}.${process.pid}`);
  try {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ received: new Date().toISOString(), rate_limits: limits }));
    fs.renameSync(tmp, out);
  } catch {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

function wrapped() {
  const encoded = arg("--wrap");
  if (!encoded) return undefined;
  try {
    const setting = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
    return typeof setting.command === "string" && setting.command ? setting.command : undefined;
  } catch {
    return undefined;
  }
}

const chunks = [];
process.stdin.on("data", (chunk) => chunks.push(chunk));
process.stdin.on("end", () => {
  const input = Buffer.concat(chunks).toString("utf8");
  const out = arg("--out");
  if (out) save(out, input);
  const command = wrapped();
  if (!command) return;
  const child = spawn(command, { shell: true, stdio: ["pipe", "inherit", "inherit"] });
  child.on("error", () => process.exit(1));
  child.on("exit", (code) => process.exit(code ?? 0));
  child.stdin.on("error", () => {});
  child.stdin.end(input);
});
