// Gemini speech generation (experimental: not verified against a live key).
// Docs: https://aistudio.google.com/docs/speech-generation
import { ProviderError } from "./errors.mjs";
import { ensureWav, readJson, send } from "./http.mjs";
import { fromBase64 } from "../lib/wav.mjs";

export const id = "gemini";
export const experimental = true;
export const supports = { speed: false, style: true };

const BASE = "https://generativelanguage.googleapis.com/v1beta";
const MODEL = "gemini-3.8-flash-lite-tts";
const DEFAULT_VOICE = "Kore";

const headers = (key) => ({ "x-goog-api-key": key, "content-type": "application/json" });

// The unary reply is a WAV (24 kHz mono) as base64 in the last audio block of the model output.
function audioFrom(data) {
  const blocks = (data?.steps ?? [])
    .filter((s) => s?.type === "model_output")
    .flatMap((s) => s.content ?? [])
    .filter((c) => c?.type === "audio" && typeof c.data === "string" && c.data);
  const last = blocks.at(-1);
  if (!last) throw new ProviderError("bad_response", "the reply had no audio");
  return fromBase64(last.data);
}

export async function synth({ text, voice, style, key, fetch, signal }) {
  const item = { type: "text", text };
  if (style) item.annotations = [{ type: "speech_metadata", style }];
  const body = {
    model: MODEL,
    input: [{ type: "user_input", content: [item] }],
    response_format: { type: "audio", mime_type: "audio/wav", sample_rate: 24000 },
    generation_config: { speech_config: [{ voice: voice || DEFAULT_VOICE }] },
  };
  const res = await send(fetch, `${BASE}/interactions`, { method: "POST", headers: headers(key), body: JSON.stringify(body) }, { signal, key });
  return ensureWav(audioFrom(await readJson(res)));
}

export async function listVoices({ lang, key, fetch, signal }) {
  const query = new URLSearchParams({ type: "prebuilt", page_size: "100" });
  if (lang) query.set("language_code", lang);
  const res = await send(fetch, `${BASE}/voices?${query}`, { method: "GET", headers: { "x-goog-api-key": key } }, { signal, key });
  const data = await readJson(res);
  return (data.voices ?? []).map((v) => ({ id: v.id, name: v.display_name ?? v.id, lang: v.language_code ?? lang ?? "" }));
}
