// Reads one transcript line by line and returns the requests in a time window, each with the
// last thing the agent said in that turn. Never loads the file: a long session is hundreds of MB.
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { localDay, localTime } from "./history-dates.mjs";
import { assistantText, cleanPrompt, entryText, hasOriginInfo, isCandidate, isHumanEntry } from "./history-prompt.mjs";
import { scrub, shorten } from "./scrub.mjs";

const KEEP_PROMPT = 600;
const KEEP_FINAL = 800;

const parse = (line) => { try { return JSON.parse(line); } catch { return null; } };

// A turn starts at a real request and ends at the next one, in FILE order (timestamps are not ordered).
function closeTurn(state) {
  const cur = state.cur;
  state.cur = null;
  if (!cur) return;
  const final = shorten(scrub(cur.endText || cur.lastText), KEEP_FINAL);
  state.turns.push({
    ms: cur.ms, day: localDay(cur.ms), time: localTime(cur.ms),
    prompt: shorten(scrub(cur.prompt), KEEP_PROMPT), final,
  });
}

function onUser(state, e, win) {
  if (isCandidate(e)) { state.userSeen++; if (hasOriginInfo(e)) state.infoSeen++; }
  if (!isHumanEntry(e)) return;
  const prompt = cleanPrompt(entryText(e));
  if (!prompt) return;
  closeTurn(state);
  const ms = Date.parse(e.timestamp);
  // A request outside the window still ends the previous turn; its answers are ignored.
  if (Number.isFinite(ms) && ms >= win.startMs && ms < win.endMs) state.cur = { ms, prompt, endText: "", lastText: "" };
}

function onAssistant(state, e) {
  if (!state.cur || e.isSidechain === true) return;
  const text = assistantText(e);
  if (!text) return;
  state.cur.lastText = text;
  if (e.message?.stop_reason === "end_turn") state.cur.endText = text;
}

// The same entry written twice (same uuid): count it once.
function repeated(state, e) {
  if (typeof e.uuid !== "string") return false;
  if (state.seen.has(e.uuid)) return true;
  state.seen.add(e.uuid);
  return false;
}

// Claude Code can replay earlier entries when a session is resumed or compacted: the same request
// at the same time with new uuids (measured: 20 of 40 requests of one day, twice in one file).
// Same time + same text is the same request; keep the copy that has the longer answer.
export function dedupeTurns(turns) {
  const kept = new Map();
  for (const turn of turns) {
    const key = turn.ms + "|" + turn.prompt;
    const old = kept.get(key);
    if (!old) kept.set(key, turn);
    else if (turn.final.length > old.final.length) kept.set(key, { ...turn });
  }
  return [...kept.values()];
}

export async function scanFile(file, win) {
  const state = { cur: null, turns: [], userSeen: 0, infoSeen: 0, seen: new Set() };
  const rl = createInterface({ input: createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      const isUser = line.includes('"type":"user"');
      if (!isUser && !line.includes('"type":"assistant"')) continue;
      const e = parse(line);
      if (!e || repeated(state, e)) continue;
      if (e?.type === "user") onUser(state, e, win);
      else if (e?.type === "assistant") onAssistant(state, e);
    }
  } catch { /* unreadable or vanished file: keep what was read */ }
  closeTurn(state);
  return { turns: dedupeTurns(state.turns), userSeen: state.userSeen, infoSeen: state.infoSeen };
}
