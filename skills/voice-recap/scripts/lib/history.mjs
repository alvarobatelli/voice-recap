// The history command: what was asked and answered in a period (Claude Code history, experimental)
// plus the git commits of the same folder. Prints a digest for the agent; never raw transcript lines.
import { resolve } from "node:path";
import { buildDigest } from "./history-format.mjs";
import { windowOf } from "./history-dates.mjs";
import { gitCommits } from "./history-git.mjs";
import { findSessionFiles, historyRoot } from "./history-paths.mjs";
import { dedupeTurns, scanFile } from "./history-scan.mjs";
import { ConfigError } from "./config.mjs";

// flags: { from, to, cwd }. deps are replaceable by tests.
export async function historyDigest({ from, to, cwd, lang }, { env = process.env, git = gitCommits } = {}) {
  if (from === undefined || to === undefined) throw new ConfigError("history needs --from YYYY-MM-DD and --to YYYY-MM-DD", "bad_option");
  const win = windowOf(from, to);
  const dir = resolve(cwd ?? process.cwd());
  const files = await findSessionFiles(historyRoot(env), dir, win.startMs);
  const turns = [];
  let userSeen = 0, infoSeen = 0;
  for (const file of files) {
    const r = await scanFile(file, win);
    turns.push(...r.turns);
    userSeen += r.userSeen;
    infoSeen += r.infoSeen;
  }
  const unique = dedupeTurns(turns).sort((a, b) => a.ms - b.ms);
  return buildDigest({ lang, win, turns: unique, git: await git(dir, win), unrecognized: userSeen > 0 && infoSeen === 0 });
}
