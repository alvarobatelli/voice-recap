// Turns requests and commits into one compact plain-text digest the agent reads to write the
// spoken recap. About 40 KB at most: a long period gets shorter lines, then no answers, then fewer requests.
import { t } from "./i18n.mjs";
import { shorten } from "./scrub.mjs";

export const CAP_BYTES = 40000;
const NOTES_ROOM = 600;
const bytes = (s) => Buffer.byteLength(s, "utf8");

// From richest to leanest. p / f: characters kept of the request / of the answer (0 = no answer).
// minP: requests shorter than this ("ok", "yes") are dropped, they say nothing.
const LEVELS = [
  { p: 300, f: 240, minP: 0 },
  { p: 160, f: 100, minP: 0 },
  { p: 140, f: 0, minP: 13 },
  { p: 100, f: 0, minP: 25 },
];

function render(turn, lv, lang) {
  const lines = [`${turn.time} ${t(lang, "history_asked")}: ${shorten(turn.prompt, lv.p)}`];
  const answer = lv.f ? shorten(turn.final, lv.f) : "";
  if (answer) lines.push(`      ${t(lang, "history_answer")}: ${answer}`);
  return { day: turn.day, text: lines.join("\n"), size: turn.prompt.length };
}

const total = (blocks) => blocks.reduce((n, b) => n + bytes(b.text) + 1, 0);

// Last resort: every day keeps a share of the room, longest requests first, shown in time order.
function shareByDay(blocks, room) {
  const days = [...new Set(blocks.map((b) => b.day))];
  const each = Math.floor(room / Math.max(1, days.length));
  const kept = new Set();
  for (const day of days) {
    let used = 0;
    for (const b of blocks.filter((x) => x.day === day).sort((x, y) => y.size - x.size)) {
      const cost = bytes(b.text) + 1;
      if (used + cost <= each) { kept.add(b); used += cost; }
    }
  }
  return blocks.filter((b) => kept.has(b));
}

// -> { blocks, level, dropped }
export function fit(turns, lang, room, startLevel) {
  let blocks = [];
  for (let i = startLevel; i < LEVELS.length; i++) {
    blocks = turns.filter((x) => x.prompt.length >= LEVELS[i].minP).map((x) => render(x, LEVELS[i], lang));
    if (total(blocks) <= room) return { blocks, level: i, dropped: turns.length - blocks.length };
  }
  const kept = shareByDay(blocks, room);
  return { blocks: kept, level: LEVELS.length - 1, dropped: turns.length - kept.length };
}

function head(win, lang) {
  const key = win.from === win.to ? "history_period_one" : "history_period_range";
  return t(lang, key, { from: win.from, to: win.to });
}

function turnSection(fitted) {
  const out = [];
  let day = "";
  for (const b of fitted.blocks) {
    if (b.day !== day) { day = b.day; out.push(`== ${day} ==`); }
    out.push(b.text);
  }
  return out;
}

function gitSection(git, lang) {
  if (!git || git.commits.length === 0) return [];
  const out = [t(lang, "history_git_header", { count: git.commits.length })];
  for (const c of git.commits) out.push(`${c.day} ${c.time} ${c.subject}`);
  if (git.more) out.push(t(lang, "history_git_more", { count: git.commits.length }));
  return out;
}

// input: { lang, win, turns, git, unrecognized }
export function buildDigest({ lang, win, turns, git, unrecognized }) {
  const gitLines = gitSection(git, lang);
  const lines = [head(win, lang)];
  if (unrecognized) lines.push(t(lang, "history_unrecognized"));
  if (turns.length === 0 && gitLines.length === 0) return [...lines, t(lang, "history_nothing")].join("\n");
  if (turns.length === 0) lines.push(t(lang, "history_git_only"));
  else lines.push(t(lang, "history_source_claude", { count: turns.length }));
  const room = CAP_BYTES - bytes(lines.join("\n")) - bytes(gitLines.join("\n")) - NOTES_ROOM - 30 * win.days;
  const fitted = fit(turns, lang, room, win.days > 2 ? 1 : 0);
  const notes = [];
  if (fitted.level >= 2) notes.push(t(lang, "history_trim_answers"));
  if (fitted.dropped > 0) notes.push(t(lang, "history_trim_turns", { count: fitted.dropped }));
  return [...lines, ...turnSection(fitted), ...gitLines, ...notes].join("\n");
}
