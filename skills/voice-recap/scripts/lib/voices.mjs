// Choosing a voice for a language, and caching each provider's voice list.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ProviderError } from "../providers/errors.mjs";
import { ensureHome, home } from "./config.mjs";

const norm = (s) => String(s ?? "").replace(/_/g, "-").toLowerCase();
const primary = (s) => norm(s).split("-")[0];

// "pt-BR" matches "pt-BR" first, then any "pt". Returns {id, name} or null.
export function pickVoice(voices, lang) {
  if (!Array.isArray(voices) || !lang) return null;
  const want = norm(lang);
  const hit = voices.find((v) => norm(v.lang) === want) ?? voices.find((v) => primary(v.lang) === primary(want));
  return hit ? { id: hit.id, name: hit.name ?? hit.id } : null;
}

// A saved voice wins; else the first voice of that language; else the
// provider's own default (id null) and langMissing says the language has none.
// list === null means "could not list": no warning, just the default.
export function resolveVoice(cfg, providerId, lang, list) {
  const saved = cfg.voices?.[providerId] ?? {};
  const key = Object.keys(saved).find((k) => norm(k) === norm(lang)) ?? Object.keys(saved).find((k) => norm(k) === primary(lang));
  if (key) return { id: saved[key], name: saved[key], auto: false, langMissing: false };
  if (!Array.isArray(list)) return { id: null, name: null, auto: false, langMissing: false };
  const picked = pickVoice(list, lang);
  if (picked) return { id: picked.id, name: picked.name, auto: true, langMissing: false };
  return { id: null, name: null, auto: false, langMissing: true };
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const FAIL_MS = 5 * 60 * 1000;
const cacheFile = (name) => join(home(), "cache", `voices-${name}.json`);

function saveSlot(name, cache, slot, entry) {
  try {
    ensureHome();
    mkdirSync(join(home(), "cache"), { recursive: true });
    writeFileSync(cacheFile(name), JSON.stringify({ ...cache, [slot]: entry }));
  } catch { /* cache is optional */ }
}

// Voice list with a 7-day cache in home/cache/voices-<provider>.json.
// `fetchList` is only called on a miss. The system voice list does not depend on lang.
// With cacheFailure, a failed listing is remembered for 5 minutes (the same error is raised
// again, with no waiting), so a service that is down is not waited on for every recap.
// `cacheKey` names the cache file when the list depends on more than the provider (a local
// server's address); it defaults to the provider id.
export async function listVoicesCached(providerId, lang, fetchList, now = Date.now(), { cacheFailure = false, cacheKey = providerId } = {}) {
  const slot = providerId === "system" ? "*" : norm(lang);
  let cache = {};
  try { cache = JSON.parse(readFileSync(cacheFile(cacheKey), "utf8")); } catch { /* no cache yet */ }
  const hit = cache[slot];
  if (hit && Array.isArray(hit.voices) && now - hit.at < WEEK_MS) return hit.voices;
  if (cacheFailure && hit?.failed && now - hit.at < FAIL_MS) throw new ProviderError(hit.failed.kind, hit.failed.detail);
  let voices;
  try {
    voices = await fetchList();
  } catch (e) {
    if (cacheFailure) saveSlot(cacheKey, cache, slot, { at: now, failed: { kind: e?.kind ?? "bad_response", detail: e?.detail ?? "" } });
    throw e;
  }
  saveSlot(cacheKey, cache, slot, { at: now, voices });
  return voices;
}
