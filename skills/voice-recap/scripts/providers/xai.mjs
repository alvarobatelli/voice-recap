// xAI (Grok) text to speech (experimental: not verified against a live key).
// Docs: https://docs.grok.com/developers/model-capabilities/audio/text-to-speech.md
import { clamp, ensureWav, readBytes, readJson, send } from "./http.mjs";

export const id = "xai";
export const experimental = true;
export const supports = { speed: true, style: false };

const BASE = "https://api.x.ai/v1";
const DEFAULT_VOICE = "eve";

export async function synth({ text, voice, lang, speed = 1, key, fetch, signal }) {
  const body = {
    text,
    voice_id: voice || DEFAULT_VOICE,
    language: lang || "auto",
    speed: clamp(speed, 0.7, 1.5),
    output_format: { codec: "wav", sample_rate: 24000 },
  };
  const res = await send(fetch, `${BASE}/tts`, {
    method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body),
  }, { signal, key });
  return ensureWav(await readBytes(res));
}

// The voices are not tied to a language: the request names the language, so
// every voice is offered for the one asked, with the default voice first.
export async function listVoices({ lang, key, fetch, signal }) {
  const res = await send(fetch, `${BASE}/tts/voices`, { method: "GET", headers: { authorization: `Bearer ${key}` } }, { signal, key });
  const voices = (await readJson(res)).voices ?? [];
  const out = voices.map((v) => ({ id: v.voice_id, name: v.name ?? v.voice_id, lang: lang ?? "" }));
  return [...out.filter((v) => v.id === DEFAULT_VOICE), ...out.filter((v) => v.id !== DEFAULT_VOICE)];
}
