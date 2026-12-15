// Commits of a folder in a time window: the part of the history that works with any agent.
// git is called with an argument list (no shell). Not a repository, or no git: null, quietly.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { localDay, localTime } from "./history-dates.mjs";
import { scrub, shorten } from "./scrub.mjs";

export const MAX_COMMITS = 50;
const SUBJECT_MAX = 100;
const run = promisify(execFile);

// -> { commits: [{ms, day, time, subject}], more } or null
export async function gitCommits(cwd, win, exec = run) {
  const args = ["-C", cwd, "log", "--no-merges", `--since=${Math.floor(win.startMs / 1000)}`,
    `--until=${Math.ceil(win.endMs / 1000)}`, "-n", String(MAX_COMMITS + 1), "--pretty=format:%ct%x09%s"];
  let out;
  try {
    ({ stdout: out } = await exec("git", args, {
      windowsHide: true, timeout: 8000, maxBuffer: 2 * 1024 * 1024, encoding: "utf8",
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
    }));
  } catch { return null; }
  const commits = [];
  for (const line of String(out).split(/\r?\n/)) {
    const tab = line.indexOf("\t");
    const ms = Number(line.slice(0, tab)) * 1000;
    if (tab < 0 || !Number.isFinite(ms) || ms < win.startMs || ms >= win.endMs) continue;
    commits.push({ ms, day: localDay(ms), time: localTime(ms), subject: shorten(scrub(line.slice(tab + 1)), SUBJECT_MAX) });
  }
  return { commits: commits.slice(0, MAX_COMMITS), more: commits.length > MAX_COMMITS };
}
