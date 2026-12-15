// Mistral Voxtral text to speech (experimental: not verified against a live key).
// Docs: https://docs.mistral.ai/studio/audio/text-to-speech/generate-speech
//       https://docs.mistral.ai/api/endpoint/audio/voices
import { ProviderError } from "./errors.mjs";
import { ensureWav, readJson, send } from "./http.mjs";
import { fromBase64 } from "../lib/wav.mjs";

export const id = "mistral";
export const experimental = true;
export const supports = { speed: false, style: false };

const BASE = "https://api.mistral.ai";
const MODEL = "voxtral-mini-tts-3-0";

export async function synth({ text, voice, key, fetch, signal }) {
  const body = { model: MODEL, input: text, response_format: "wav" };
  if (voice) body.voice_id = voice; // optional in the API: omitted, the service picks its default
  const res = await send(fetch, `${BASE}/v1/audio/speech`, {
    method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body),
  }, { signal, key });
  const data = await readJson(res);
  if (typeof data?.audio_data !== "string" || !data.audio_data) throw new ProviderError("bad_response", "the reply had no audio");
  return ensureWav(fromBase64(data.audio_data));
}

// One entry per (voice, language) so that pickVoice can match "pt" or "pt-BR".
export async function listVoices({ key, fetch, signal }) {
  const res = await send(fetch, `${BASE}/v1/audio/voices?type=preset&limit=100`, { method: "GET", headers: { authorization: `Bearer ${key}` } }, { signal, key });
  const items = (await readJson(res)).items ?? [];
  return items.flatMap((v) => (v.languages ?? []).map((lang) => ({ id: v.slug || v.id, name: v.name ?? v.slug ?? v.id, lang })));
}
