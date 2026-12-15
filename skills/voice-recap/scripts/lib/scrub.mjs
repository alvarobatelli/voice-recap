// Takes secrets and e-mail addresses out of text before it is printed. A false alarm only
// costs a "***"; a miss would put a key in the agent's context.

const MASK = "***";

const PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}/g,                                       // OpenAI / Anthropic style
  /\bAIza[0-9A-Za-z_-]{20,}/g,                                       // Google API keys
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g,      // JWT with three parts
  /\beyJ[A-Za-z0-9_-]{20,}/g,                                        // JWT cut short
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,                                   // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,                                 // Slack
  /\bAKIA[0-9A-Z]{16}\b/g,                                           // AWS access key id
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi,
  /\b[0-9a-fA-F]{32,}\b/g,                                           // long hex runs
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g,            // e-mail addresses
];

// name = value for words that name a secret: keep the name, hide the value.
const ASSIGNED = /\b((?:api[_-]?key|secret|token|password|passwd|authorization)[A-Za-z0-9_]*)(\s*[:=]\s*)(["']?)[^\s"',;]{4,}/gi;

// Long unbroken runs that mix letters and digits look like base64 keys.
const RUN = /[A-Za-z0-9+/_-]{40,}={0,2}/g;
const looksLikeKey = (s) => /\d/.test(s) && /[A-Za-z]/.test(s);

export function scrub(text) {
  let s = String(text ?? "");
  for (const re of PATTERNS) s = s.replace(re, MASK);
  s = s.replace(ASSIGNED, (_m, name, sep, quote) => `${name}${sep}${quote}${MASK}`);
  return s.replace(RUN, (run) => (looksLikeKey(run) ? MASK : run));
}

// One line, at most `max` characters, never cutting a surrogate pair in half.
export function shorten(text, max) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  let cut = s.slice(0, Math.max(0, max - 1));
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return cut.trimEnd() + "…";
}
