// MiniMax text to speech over HTTP. Verified with a real key on Windows.
// Docs: https://platform.minimax.io/docs/api-reference/speech-t2a-http
//       https://platform.minimax.io/docs/api-reference/voice-management-get
// The service sends raw PCM as hex inside JSON, so it is wrapped into a WAV here.
import { ProviderError } from "./errors.mjs";
import { clamp, primaryLang, readJson, scrub, send } from "./http.mjs";
import { fromHex, pcmToWav } from "../lib/wav.mjs";

export const id = "minimax";
export const experimental = false;
export const supports = { speed: true, style: false };

const BASE = "https://api.minimax.io/v1";
const MODEL = "speech-2.8-turbo";
const RATE = 24000;

// language code -> name used by `language_boost` and by system voice id prefixes
const LANGS = {
  en: "English", pt: "Portuguese", es: "Spanish", fr: "French", de: "German", it: "Italian",
  ja: "Japanese", ko: "Korean", ru: "Russian", ar: "Arabic", tr: "Turkish", nl: "Dutch",
  id: "Indonesian", vi: "Vietnamese", uk: "Ukrainian", th: "Thai", pl: "Polish", ro: "Romanian",
  el: "Greek", cs: "Czech", fi: "Finnish", hi: "Hindi", zh: "Chinese",
};
const PREFIX_LANG = { ...Object.fromEntries(Object.entries(LANGS).map(([c, n]) => [n.toLowerCase(), c])), "chinese (mandarin)": "zh", cantonese: "yue" };

// Used only when no voice is saved and the list could not be read.
const DEFAULT_VOICES = { en: "English_Graceful_Lady", pt: "Portuguese_SentimentalLady", es: "Spanish_SereneWoman" };
const FALLBACK_VOICE = DEFAULT_VOICES.en;

const authHeaders = (key) => ({ authorization: `Bearer ${key}`, "content-type": "application/json" });

// base_resp.status_code is 0 on success; anything else is an error even with HTTP 200.
function checkBase(data, key) {
  const code = data?.base_resp?.status_code;
  if (code === undefined || code === 0) return;
  const msg = scrub(data.base_resp.status_msg, key);
  if (code === 1004 || code === 2049) throw new ProviderError("auth", `${code}`);
  if (code === 1001) throw new ProviderError("timeout", `${code}`);
  if (code === 1002 || code === 1039) throw new ProviderError("rate_limit", `${code}`);
  if (code === 1008 || /balance|insufficient|quota|credit/i.test(msg)) throw new ProviderError("quota", `${code}`);
  throw new ProviderError("bad_response", `${code}${msg ? `: ${msg}` : ""}`);
}

function toWav(data) {
  const hex = data?.data?.audio;
  if (typeof hex !== "string" || !hex) throw new ProviderError("bad_response", "the reply had no audio");
  let pcm;
  try { pcm = fromHex(hex); } catch { throw new ProviderError("bad_response", "the audio was not valid hex"); }
  if (pcm.length === 0) throw new ProviderError("bad_response", "the reply had no audio");
  return pcmToWav(pcm, RATE);
}

export async function synth({ text, voice, lang, speed = 1, key, fetch, signal }) {
  const code = primaryLang(lang);
  const body = {
    model: MODEL,
    text,
    stream: false,
    output_format: "hex",
    voice_setting: { voice_id: voice || DEFAULT_VOICES[code] || FALLBACK_VOICE, speed: clamp(speed, 0.5, 2) },
    audio_setting: { format: "pcm", sample_rate: RATE, channel: 1 },
    language_boost: LANGS[code] ?? "auto",
  };
  const res = await send(fetch, `${BASE}/t2a_v2`, { method: "POST", headers: authHeaders(key), body: JSON.stringify(body) }, { signal, key });
  const data = await readJson(res);
  checkBase(data, key);
  return toWav(data);
}

// System voice ids look like "Portuguese_SentimentalLady"; the prefix says the language.
function langOfVoice(voiceId) {
  const prefix = String(voiceId).split("_")[0].toLowerCase();
  return PREFIX_LANG[prefix] ?? "";
}

export async function listVoices({ key, fetch, signal }) {
  const res = await send(fetch, `${BASE}/get_voice`, { method: "POST", headers: authHeaders(key), body: JSON.stringify({ voice_type: "system" }) }, { signal, key });
  const data = await readJson(res);
  checkBase(data, key);
  return (data.system_voice ?? []).map((v) => ({ id: v.voice_id, name: v.voice_name ?? v.voice_id, lang: langOfVoice(v.voice_id) }));
}
