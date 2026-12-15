// Where Claude Code keeps the transcripts of a project, and which files belong to it.
// Doc: sessions.md#where-transcripts-are-stored. Measured details: docs/history-format.md, sections 1, 2 and 8.
import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const SESSION_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/i;
const MAX_NAME = 200;
const HEAD_BYTES = 16 * 1024;

// VOICE_RECAP_HISTORY_DIR is the projects folder itself (tests and unusual setups).
export function historyRoot(env = process.env, home = homedir()) {
  if (env.VOICE_RECAP_HISTORY_DIR) return env.VOICE_RECAP_HISTORY_DIR;
  const base = env.CLAUDE_CONFIG_DIR || join(home, ".claude");
  return join(base, "projects");
}

// The folder name Claude Code gives a working directory: every character that is not A-Z a-z 0-9 becomes "-".
export const encodeCwd = (p) => String(p).replace(/[^A-Za-z0-9]/g, "-");

// Not tested for characters outside the BMP (emoji): try both ways of counting them.
export function namePrefixes(cwd) {
  const dir = resolve(cwd);
  const byUnit = encodeCwd(dir);
  const byPoint = Array.from(dir).map((c) => (/[A-Za-z0-9]/.test(c) ? c : "-")).join("");
  return [...new Set([byUnit, byPoint])].map((n) => n.slice(0, MAX_NAME).toLowerCase());
}

const slashes = (p) => String(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

// Is `cwd` the project root or inside it? Windows or POSIX separators, letter case ignored.
export function isUnder(cwd, root) {
  const c = slashes(cwd), r = slashes(resolve(root));
  return c === r || c.startsWith(r + "/");
}

// The first top-level `cwd` of a transcript, from its first 16 KB (null when it is not there).
export async function firstCwd(file) {
  let fh;
  try {
    fh = await open(file, "r");
    const buf = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0);
    const lines = buf.subarray(0, bytesRead).toString("utf8").split("\n");
    if (bytesRead === HEAD_BYTES) lines.pop(); // the last line may be cut
    for (const line of lines) {
      try {
        const e = JSON.parse(line);
        if (typeof e?.cwd === "string") return e.cwd;
      } catch { /* metadata line or a cut one: next */ }
    }
    return null;
  } catch { return null; } finally { await fh?.close().catch(() => {}); }
}

async function folderFiles(dir, fromMs) {
  let names;
  try { names = await readdir(dir); } catch { return []; }
  const found = [];
  for (const name of names.filter((n) => SESSION_FILE.test(n))) {
    const file = join(dir, name);
    try {
      const st = await stat(file);
      if (st.isFile() && st.mtimeMs >= fromMs) found.push(file);
    } catch { /* gone while we looked */ }
  }
  return found;
}

// Transcripts of the project at `cwd` (and of its subfolders) touched on or after `fromMs`.
// Never sub-agent files: only <session-id>.jsonl directly inside a project folder.
export async function findSessionFiles(root, cwd, fromMs) {
  let dirs;
  try { dirs = await readdir(root, { withFileTypes: true }); } catch { return []; }
  const prefixes = namePrefixes(cwd);
  const files = [];
  for (const d of dirs.filter((x) => x.isDirectory())) {
    const lower = d.name.toLowerCase();
    if (!prefixes.some((p) => lower.startsWith(p))) continue;
    const exact = prefixes.includes(lower.slice(0, MAX_NAME));
    for (const file of await folderFiles(join(root, d.name), fromMs)) {
      const first = await firstCwd(file);
      if (first === null ? exact : isUnder(first, cwd)) files.push(file);
    }
  }
  return files;
}
