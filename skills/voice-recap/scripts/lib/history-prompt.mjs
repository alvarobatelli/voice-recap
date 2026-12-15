// What is a real request from the person, and what is the agent's answer, in one Claude Code
// transcript entry. The format is internal to Claude Code and changes between versions:
// every field is optional here and anything unexpected is simply not a request.
// Rules and counts: docs/history-format.md, section 4.

// Blocks the harness or another tool puts inside a prompt. Their content is never the person's words.
const INJECTED = [
  "system-reminder", "local-command-caveat", "local-command-stdout", "local-command-stderr",
  "task-notification", "bash-input", "bash-stdout", "bash-stderr", "user-prompt-submit-hook",
  "hook-additional-context", "handback", "agent-handback", "teammate-message",
  "ide_opened_file", "ide_selection", "command-message", "command-contents",
].join("|");
const CLOSED = new RegExp(String.raw`<(${INJECTED})\b[^>]*>[\s\S]*?</\1>`, "gi");
const OPEN_ENDED = new RegExp(String.raw`<(?:${INJECTED})\b[^>]*>[\s\S]*$`, "gi");
const PASTED = /<pasted_content\b[^>]*>([\s\S]*?)<\/pasted_content>/gi;
const PASTED_OPEN = /<pasted_content\b[^>]*>[\s\S]*$/i;
const NOT_A_REQUEST = /^(?:\[Request interrupted by user|Caveat: The messages below|Tool loaded\.?$|\[Image: source:)/;

const blocksOf = (e) => (Array.isArray(e?.message?.content) ? e.message.content : []);

// The entry rule of section 4 (all conditions), with the documented fallback when `origin` is absent.
export function isHumanEntry(e) {
  if (e?.type !== "user" || e.isSidechain === true || e.isMeta === true) return false;
  if (e.isCompactSummary === true || e.isVisibleInTranscriptOnly === true) return false;
  if (blocksOf(e).some((b) => b?.type === "tool_result")) return false;
  if (e.origin !== undefined && e.origin !== null) return e.origin.kind === "human";
  return e.promptSource === "typed" || e.promptSource === "queued" || e.turnOrigin === "human";
}

// Does this user entry say anything about where it came from? None of them: format not recognized.
export const hasOriginInfo = (e) =>
  (e.origin !== undefined && e.origin !== null) || e.promptSource !== undefined || e.turnOrigin !== undefined;

// A user entry that could be a request, whatever its origin (used to notice an unknown format).
export const isCandidate = (e) =>
  e?.type === "user" && e.isSidechain !== true && e.isMeta !== true && !blocksOf(e).some((b) => b?.type === "tool_result");

export function entryText(e) {
  const c = e?.message?.content;
  if (typeof c === "string") return c;
  return blocksOf(e).filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n");
}

const tagBody = (text, tag) => {
  const m = new RegExp(String.raw`<${tag}>([\s\S]*?)</${tag}>`).exec(text);
  return m ? m[1].trim() : "";
};

// The request as plain text, or "" when nothing of the person's own words is left.
export function cleanPrompt(raw) {
  let s = String(raw ?? "");
  const name = tagBody(s, "command-name");
  if (name) return `${name} ${tagBody(s, "command-args")}`.replace(/\s+/g, " ").trim();
  s = s.replace(PASTED, (_m, body) => `[pasted ${body.length} chars]`).replace(PASTED_OPEN, "[pasted text]");
  s = s.replace(CLOSED, " ").replace(OPEN_ENDED, " ").replace(/<command-[a-z-]+>[\s\S]*?<\/command-[a-z-]+>/gi, " ");
  s = s.replace(/\s+/g, " ").trim();
  return NOT_A_REQUEST.test(s) ? "" : s;
}

// The last text block of an assistant entry, without injected blocks. "" when it has none.
export function assistantText(e) {
  const texts = blocksOf(e).filter((b) => b?.type === "text" && typeof b.text === "string");
  if (texts.length === 0) return "";
  return cleanPrompt(texts[texts.length - 1].text);
}
