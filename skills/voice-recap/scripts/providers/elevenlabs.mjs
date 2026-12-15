// ElevenLabs text to speech (experimental: not verified against a live key).
// Docs: https://elevenlabs.io/docs/api-reference/text-to-speech/convert
//       https://elevenlabs.io/docs/api-reference/voices/search
import { clamp, ensureWav, primaryLang, readBytes, readJson, send } from "./http.mjs";

export const id = "elevenlabs";
export const experimental = true;
export const supports = { speed: true, style: false };

const BASE = "https://api.elevenlabs.io";
const MODEL = "eleven_v4_turbo"; // 90+ languages
// "Rachel", a premade voice every account has; used only when no voice is saved.
const DEFAULT_VOICE = "21m00Tcm4TlvDq8ikWAM";
// The docs give no range for speed; 0.7 to 1.2 is the range the service enforces.
const SPEED_MIN = 0.7;
const SPEED_MAX = 1.2;

export async function synth({ text, voice, speed = 1, key, fetch, signal }) {
  const url = `${BASE}/v1/text-to-speech/${encodeURIComponent(voice || DEFAULT_VOICE)}?output_format=wav_24000`;
  const body = { text, model_id: MODEL, voice_settings: { speed: clamp(speed, SPEED_MIN, SPEED_MAX) } };
  const res = await send(fetch, url, {
    method: "POST", headers: { "xi-api-key": key, "content-type": "application/json" }, body: JSON.stringify(body),
  }, { signal, key });
  return ensureWav(await readBytes(res));
}

const speaks = (voice, lang) => (voice.verified_languages ?? []).some((l) =>
  primaryLang(l.locale ?? l.language) === primaryLang(lang) || primaryLang(l.language) === primaryLang(lang));

// The model is multilingual, so every voice can speak the language; the ones
// verified for it come first.
export async function listVoices({ lang, key, fetch, signal }) {
  const res = await send(fetch, `${BASE}/v2/voices?page_size=100`, { method: "GET", headers: { "xi-api-key": key } }, { signal, key });
  const voices = (await readJson(res)).voices ?? [];
  const sorted = [...voices.filter((v) => speaks(v, lang)), ...voices.filter((v) => !speaks(v, lang))];
  return sorted.map((v) => ({ id: v.voice_id, name: v.name ?? v.voice_id, lang: lang ?? "" }));
}
