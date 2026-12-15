// Invented Claude Code transcripts for the history tests. No real content, names or paths.
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const encode = (p) => p.replace(/[^A-Za-z0-9]/g, "-");
export const sessionName = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}.jsonl`;

// Local wall-clock time as the ISO UTC string Claude Code writes.
export const at = (y, mo, d, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi, 0).toISOString();

const base = (ts, cwd, extra) => ({ isSidechain: false, timestamp: ts, cwd, sessionId: "s1", version: "9.9.9", ...extra });

export const human = (ts, text, cwd, extra = {}) => base(ts, cwd, {
  type: "user", origin: { kind: "human" }, promptSource: "typed", message: { role: "user", content: text }, ...extra,
});

export const said = (ts, text, cwd, stop = "end_turn", extra = {}) => base(ts, cwd, {
  type: "assistant", message: { role: "assistant", stop_reason: stop, content: [{ type: "text", text }] }, ...extra,
});

export const toolUse = (ts, cwd) => base(ts, cwd, {
  type: "assistant", message: { role: "assistant", stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] },
});

export const toolResult = (ts, cwd) => base(ts, cwd, {
  type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "SECRET-TOOL-OUTPUT" }] },
});

// Writes <projects>/<folder>/<n>.jsonl; `mtime` (Date) is optional. Entries may also be raw strings (broken lines).
export function writeSession(projects, folder, n, entries, mtime) {
  const dir = join(projects, folder);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, sessionName(n));
  writeFileSync(file, entries.map((e) => (typeof e === "string" ? e : JSON.stringify(e))).join("\n") + "\n");
  if (mtime) utimesSync(file, mtime, mtime);
  return file;
}
