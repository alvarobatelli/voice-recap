// A voice server that runs on this computer and speaks the OpenAI "audio/speech" protocol
// (for example Kokoro-FastAPI). No key needed; LOCAL_TTS_API_KEY is sent only when it exists.
import { createHash } from "node:crypto";
import { withTimeout } from "../lib/deadline.mjs";
import { clamp, ensureWav, readBytes, readJson, send } from "./http.mjs";

export const id = "local-server";
export const experimental = false;
export const needsKey = false;
export const local = true;
export const supports = { speed: true, style: false };

const DEFAULT_VOICE = "af_heart";
// Where Kokoro-FastAPI listens by default; `detect` looks only here.
const DETECT_URLS = ["http://127.0.0.1:8880/v1", "http://localhost:8880/v1"];

const base = (local) => String(local?.url ?? "").replace(/\/+$/, "");
const authHeader = (key) => (key ? { authorization: `Bearer ${key}` } : {});

// The first letter of a Kokoro voice id is its language (VOICES.md of hexgrad/Kokoro-82M).
const KOKORO_LANG = { a: "en-US", b: "en-GB", e: "es", f: "fr-FR", h: "hi", i: "it", j: "ja", p: "pt-BR", z: "zh" };
export function kokoroLang(voiceId) {
  const m = /^([a-z])[fm]_/.exec(typeof voiceId === "string" ? voiceId : "");
  return (m && KOKORO_LANG[m[1]]) || "";
}

// One cache file per server address, so a new address never reuses the old list.
export const cacheKey = (local) => `local-server-${createHash("sha1").update(base(local)).digest("hex").slice(0, 8)}`;

export async function synth({ text, voice, speed = 1, key, fetch, signal, local }) {
  const body = { model: local.model, input: text, voice: voice || DEFAULT_VOICE, response_format: "wav", speed: clamp(speed, 0.5, 2) };
  const res = await send(fetch, `${base(local)}/audio/speech`, {
    method: "POST", headers: { ...authHeader(key), "content-type": "application/json" }, body: JSON.stringify(body),
  }, { signal, key });
  return ensureWav(await readBytes(res));
}

// {voices:[{id,name?,lang?}]}, {voices:["id"]} or ["id"]. null when it is none of them.
function readVoiceList(body) {
  const list = Array.isArray(body) ? body : body?.voices;
  if (!Array.isArray(list)) return null;
  return list
    .map((v) => (typeof v === "string" ? { id: v } : v))
    .filter((v) => v && typeof v.id === "string" && v.id !== "")
    .map((v) => ({ id: v.id, name: typeof v.name === "string" && v.name ? v.name : v.id, lang: typeof v.lang === "string" && v.lang ? v.lang : kokoroLang(v.id) }));
}

export async function listVoices({ key, fetch, signal, local }) {
  let res;
  try {
    res = await send(fetch, `${base(local)}/audio/voices`, { method: "GET", headers: authHeader(key) }, { signal, key });
  } catch (e) {
    if (e?.kind === "bad_response" && /^HTTP 404\b/.test(e.detail)) return []; // a server with no voice list
    throw e;
  }
  return readVoiceList(await readJson(res)) ?? [];
}

// Looks for a server on the default address. Nothing is saved. Gives { url, voices } or null.
export async function detect({ fetch = globalThis.fetch, timeoutMs = 1000 } = {}) {
  for (const url of DETECT_URLS) {
    try {
      const list = await withTimeout(timeoutMs, async (signal) => {
        const res = await send(fetch, `${url}/audio/voices`, { method: "GET" }, { signal });
        return readVoiceList(await readJson(res));
      });
      if (list) return { url, voices: list.length };
    } catch { /* not here: try the next address */ }
  }
  return null;
}
