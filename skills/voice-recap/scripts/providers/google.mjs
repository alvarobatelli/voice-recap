// Google Cloud Text-to-Speech, Chirp 3 HD voices. Authenticates with a plain API
// key (GOOGLE_API_KEY) or a service-account file (GOOGLE_APPLICATION_CREDENTIALS).
// Docs: https://cloud.google.com/text-to-speech/docs/reference/rest/v1/text/synthesize
//       https://cloud.google.com/text-to-speech/docs/reference/rest/v1/voices/list
import { ProviderError } from "./errors.mjs";
import { serviceAccountToken } from "./google-jwt.mjs";
import { clamp, ensureWav, primaryLang, readJson, send } from "./http.mjs";
import { fromBase64 } from "../lib/wav.mjs";

export const id = "google";
export const experimental = false;
export const supports = { speed: true, style: false };

const BASE = "https://texttospeech.googleapis.com/v1";
const MAX_BYTES = 5000; // total bytes per request, from the service quotas
const DEFAULT_VOICE_NAME = "Kore";

// Chirp 3 HD voice names need a full locale. A bare language gets its usual one.
const LOCALES = {
  en: "en-US", pt: "pt-BR", es: "es-ES", fr: "fr-FR", de: "de-DE", it: "it-IT", ja: "ja-JP", ko: "ko-KR",
  zh: "cmn-CN", ru: "ru-RU", ar: "ar-XA", hi: "hi-IN", nl: "nl-NL", pl: "pl-PL", tr: "tr-TR", id: "id-ID",
  vi: "vi-VN", th: "th-TH", uk: "uk-UA", sv: "sv-SE", ro: "ro-RO", bn: "bn-IN",
};
const HAS_REGION = /^[A-Za-z]{2,3}-[A-Za-z0-9]{2,8}$/;
const locale = (lang) => {
  const clean = String(lang ?? "en").replace(/_/g, "-");
  return HAS_REGION.test(clean) ? clean : LOCALES[primaryLang(clean)] ?? "en-US";
};

async function authHeaders({ key, keyName, fetch, signal }) {
  if (keyName === "GOOGLE_APPLICATION_CREDENTIALS") {
    return { authorization: `Bearer ${await serviceAccountToken(key, { fetch, signal })}` };
  }
  return { "x-goog-api-key": key };
}

// The API or billing is switched off in the person's Google Cloud project (HTTP 403, sometimes 400).
const SETUP_RE = /billing|has not been used|is disabled|SERVICE_DISABLED/i;

// Google answers a wrong API key with HTTP 400 (API_KEY_INVALID), not 401, and a project
// with the API or billing off with HTTP 403: not a key problem, so it gets its own message.
function asAuthIfBadKey(e) {
  if (!(e instanceof ProviderError)) return e;
  if ((e.kind === "auth" || e.kind === "bad_response") && SETUP_RE.test(e.detail)) return new ProviderError("google_setup", e.detail);
  if (e.kind === "bad_response" && /api[ _]key/i.test(e.detail)) return new ProviderError("auth", e.detail);
  return e;
}

// "pt-BR-Chirp3-HD-Kore" speaks pt-BR whatever the conversation language was.
function pickVoice(voice, lang) {
  const name = voice || `${locale(lang)}-Chirp3-HD-${DEFAULT_VOICE_NAME}`;
  const fromName = /^([A-Za-z]{2,3}-[A-Za-z0-9]{2,8})-/.exec(name);
  return { languageCode: fromName ? fromName[1] : locale(lang), name };
}

export async function synth({ text, voice, lang, speed = 1, key, keyName, fetch, signal }) {
  if (Buffer.byteLength(text, "utf8") > MAX_BYTES) {
    throw new ProviderError("bad_response", "the text is over the 5,000-byte limit of Google Text-to-Speech");
  }
  const body = {
    input: { text },
    voice: pickVoice(voice, lang),
    audioConfig: { audioEncoding: "LINEAR16", speakingRate: clamp(speed, 0.25, 2), sampleRateHertz: 24000 },
  };
  try {
    const headers = { ...(await authHeaders({ key, keyName, fetch, signal })), "content-type": "application/json" };
    const res = await send(fetch, `${BASE}/text:synthesize`, { method: "POST", headers, body: JSON.stringify(body) }, { signal, key });
    const data = await readJson(res);
    if (typeof data?.audioContent !== "string" || !data.audioContent) throw new ProviderError("bad_response", "the reply had no audio");
    return ensureWav(fromBase64(data.audioContent)); // LINEAR16 comes with its WAV header
  } catch (e) {
    throw asAuthIfBadKey(e);
  }
}

export async function listVoices({ lang, key, keyName, fetch, signal }) {
  try {
    const headers = await authHeaders({ key, keyName, fetch, signal });
    const res = await send(fetch, `${BASE}/voices?languageCode=${encodeURIComponent(locale(lang))}`, { method: "GET", headers }, { signal, key });
    const voices = (await readJson(res)).voices ?? [];
    return voices.filter((v) => /Chirp3-HD/.test(v.name ?? "")).map((v) => ({
      id: v.name, name: v.name.split("Chirp3-HD-")[1] ?? v.name, lang: v.languageCodes?.[0] ?? locale(lang),
    }));
  } catch (e) {
    throw asAuthIfBadKey(e);
  }
}
