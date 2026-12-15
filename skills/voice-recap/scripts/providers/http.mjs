// HTTP plumbing shared by the online providers: one place that turns
// network errors and bad statuses into ProviderError, and never echoes a key.
import { isWav } from "../lib/wav.mjs";
import { kindFromStatus, ProviderError } from "./errors.mjs";

export function clamp(value, lo, hi) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : 1;
}

// "pt-BR" -> "pt"
export const primaryLang = (lang) => String(lang ?? "").replace(/_/g, "-").split("-")[0].toLowerCase();

// Hide the key first, cut afterwards: cutting first could leave a piece of the key in the text.
export function scrub(text, key) {
  const raw = String(text ?? "");
  const hidden = key ? raw.split(key).join("***") : raw;
  return hidden.replace(/\s+/g, " ").trim().slice(0, 100);
}

async function errorDetail(res, key) {
  let text = "";
  try { text = await res.text(); } catch { /* no body */ }
  let msg = text;
  try {
    const j = JSON.parse(text);
    const pick = j?.error?.message ?? j?.detail?.message ?? j?.detail ?? j?.message ?? j?.error ?? "";
    msg = typeof pick === "string" ? pick : JSON.stringify(pick);
  } catch { /* not JSON: use the raw text */ }
  const body = scrub(msg, key);
  return `HTTP ${res.status}${body ? `: ${body}` : ""}`;
}

// Maps a thrown error from fetch or from reading a body. AbortSignal.timeout() raises a
// TimeoutError, a manual abort raises an AbortError: both mean "took too long".
export function mapThrown(e, key) {
  if (e instanceof ProviderError) return e;
  if (e?.name === "AbortError" || e?.name === "TimeoutError" || e?.code === "ABORT_ERR") return new ProviderError("timeout");
  return new ProviderError("network", scrub(e?.cause?.code ?? e?.cause?.message ?? e?.message ?? "", key));
}

// fetch + status check. The key goes in `init.headers` only; `key` is here just to scrub messages.
export async function send(fetchFn, url, init = {}, { signal, key } = {}) {
  let res;
  try {
    res = await fetchFn(url, { ...init, signal });
  } catch (e) {
    throw mapThrown(e, key);
  }
  if (res.ok) return res;
  throw new ProviderError(kindFromStatus(res.status) ?? "bad_response", await errorDetail(res, key));
}

export async function readJson(res) {
  try {
    return await res.json();
  } catch (e) {
    const mapped = mapThrown(e);
    if (mapped.kind === "timeout") throw mapped;
    throw new ProviderError("bad_response", "the response was not JSON");
  }
}

// Every provider hands back a WAV; anything else is not usable audio.
export function ensureWav(buf) {
  if (!isWav(buf)) throw new ProviderError("bad_response", "the audio is not a WAV file");
  return buf;
}

export async function readBytes(res) {
  try {
    return Buffer.from(await res.arrayBuffer());
  } catch (e) {
    throw mapThrown(e);
  }
}
