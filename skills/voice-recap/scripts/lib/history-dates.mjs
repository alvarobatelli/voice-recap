// Dates for the history command. Days are LOCAL days: a 23:30 entry belongs to the day on the
// person's clock even when UTC says the next day. No words like "yesterday" here: the agent maps those.
import { ConfigError } from "./config.mjs";

const MAX_DAYS = 366;
const pad = (n) => String(n).padStart(2, "0");

export function parseDay(text, flag) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? ""));
  if (!m) throw new ConfigError(`${flag} needs a date like 2026-12-31`, "bad_option");
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) {
    throw new ConfigError(`${flag} is not a real date: ${text}`, "bad_option");
  }
  return { y, mo, d };
}

// {startMs, endMs (exclusive), days} for two local dates, both inclusive.
export function windowOf(from, to) {
  const a = parseDay(from, "--from"), b = parseDay(to, "--to");
  const startMs = new Date(a.y, a.mo - 1, a.d).getTime();
  const endMs = new Date(b.y, b.mo - 1, b.d + 1).getTime();
  if (endMs <= startMs) throw new ConfigError("--from must not be after --to", "bad_option");
  const days = Math.round((new Date(b.y, b.mo - 1, b.d).getTime() - startMs) / 86400000) + 1;
  if (days > MAX_DAYS) throw new ConfigError(`the period is longer than ${MAX_DAYS} days`, "bad_option");
  return { from, to, startMs, endMs, days };
}

export function localDay(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function localTime(ms) {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
