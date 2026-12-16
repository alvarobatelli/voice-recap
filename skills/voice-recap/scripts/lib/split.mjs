// Cut a long text into parts for synthesis, at sentence ends when possible.
// Pure: no I/O. A part is never empty, never has spaces at its ends and never passes `max`.
export const PART_CHARS = 1500;

const SPACE = /\s/;
const WIDE_ENDS = new Set(["。", "！", "？"]); // CJK: a sentence ends here with no space after
const ENDS = new Set([".", "!", "?", "…"]); // a sentence ends here when a space or the end follows

// Index of the last sentence end that fits in the first `max` characters, or -1.
function lastSentenceEnd(rest, max) {
  for (let i = Math.min(max, rest.length) - 1; i >= 0; i--) {
    const c = rest[i];
    if (WIDE_ENDS.has(c)) return i;
    if (ENDS.has(c) && (i + 1 >= rest.length || SPACE.test(rest[i + 1]))) return i;
  }
  return -1;
}

// Index of the last space in the first `max + 1` characters (so a space right after the limit
// still counts), or -1.
function lastSpace(rest, max) {
  for (let i = Math.min(max, rest.length - 1); i > 0; i--) if (SPACE.test(rest[i])) return i;
  return -1;
}

// Where to cut `rest` (longer than `max`): after the last sentence end that fits, else at the
// last space, else hard. Never splits a surrogate pair.
function cutIndex(rest, max) {
  const end = lastSentenceEnd(rest, max);
  if (end >= 0) return end + 1;
  const space = lastSpace(rest, max);
  let cut = space > 0 ? space : max;
  const last = rest.charCodeAt(cut - 1);
  if (space <= 0 && last >= 0xd800 && last <= 0xdbff && cut > 1) cut -= 1;
  return cut;
}

export function splitText(text, max = PART_CHARS) {
  const parts = [];
  let rest = String(text ?? "").trim();
  while (rest.length > max) {
    const cut = cutIndex(rest, max);
    const part = rest.slice(0, cut).trim();
    if (part) parts.push(part);
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

// For a voice that starts playing before the text is all made: a small first part, then each part
// at most `growth` times the one before, never above `max`. A text of `first` characters or less
// is one part. Same cutting rules as splitText.
export function splitGrowing(text, { first = 300, growth = 1.25, max = PART_CHARS } = {}) {
  const parts = [];
  let rest = String(text ?? "").trim();
  for (;;) {
    const limit = Math.min(max, Math.floor(first * growth ** parts.length));
    if (rest.length <= limit) break;
    const cut = cutIndex(rest, limit);
    const part = rest.slice(0, cut).trim();
    if (part) parts.push(part);
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}
