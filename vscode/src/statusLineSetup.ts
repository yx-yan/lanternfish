// Pure edits of Claude Code's settings.json for connecting the status line script.
// The user's previous statusLine is kept inside our command (--wrap), so disconnecting
// restores it exactly, even after a reinstall of the extension.

export const SCRIPT_NAME = "lanternfish-statusline.js";

export function isConnected(settings: any): boolean {
  const command = settings?.statusLine?.command;
  return typeof command === "string" && command.includes(SCRIPT_NAME);
}

function quote(value: string): string {
  if (value.includes('"')) throw new Error(`path contains a quote: ${value}`);
  return `"${value}"`;
}

/** Connected to this script path (not an older install's, e.g. under a previous extension id). */
export function isConnectedTo(settings: any, script: string): boolean {
  return isConnected(settings) && settings.statusLine.command.includes(quote(script));
}

export function connect(settings: any, node: string, script: string, out: string): any {
  if (isConnectedTo(settings, script)) return settings;
  if (isConnected(settings)) settings = disconnect(settings);   // repoint, keeping the wrapped status line
  const previous = settings?.statusLine;
  let command = `${quote(node)} ${quote(script)} --out ${quote(out)}`;
  if (previous && typeof previous === "object") {
    command += ` --wrap ${Buffer.from(JSON.stringify(previous), "utf8").toString("base64")}`;
  }
  const statusLine: any = { type: "command", command };
  if (typeof previous?.padding === "number") statusLine.padding = previous.padding;
  return { ...settings, statusLine };
}

export function disconnect(settings: any): any {
  if (!isConnected(settings)) return settings;
  const match = /--wrap ([A-Za-z0-9+/=]+)/.exec(settings.statusLine.command);
  const { statusLine: _ours, ...rest } = settings;
  if (!match) return rest;
  try {
    return { ...rest, statusLine: JSON.parse(Buffer.from(match[1], "base64").toString("utf8")) };
  } catch {
    return rest;
  }
}
