// speak(): validate the text, cut it into parts, pick provider + voice once, synthesize the parts
// inside one time budget, fall back to the system voice with the reason, join the parts into one
// WAV, save it, play it, and leave the files "repeat" and the Stop hook read.
import { mkdirSync, readdirSync, readFileSync, statSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { PROVIDERS } from "../providers/index.mjs";
import { NoSystemVoiceError, ProviderError, tagProvider } from "../providers/errors.mjs";
import { ensureHome, getKey, home, spokeFile } from "./config.mjs";
import { asProviderError, budget, withTimeout } from "./deadline.mjs";
import { t } from "./i18n.mjs";
import { NoPlayerError, play as realPlay } from "./play.mjs";
import { listVoicesCached, resolveVoice } from "./voices.mjs";
import { splitText } from "./split.mjs";
import { isWav, joinWavs } from "./wav.mjs";

export { spokeFile };
export const MAX_CHARS = 6000;
// Base budget for one attempt with one service: listing its voices plus making the audio.
export const TIMEOUT_MS = 20000;
const PARALLEL = 2;

// The budget of one attempt with one service grows with the parts (20, 30, 40, 50 s) and stops
// at 2.5 times the base: online plus computer voice stay under the 120 s default of a Bash tool.
export const attemptMs = (parts, base = TIMEOUT_MS) => Math.min(base + (base / 2) * (parts - 1), base * 2.5);

export const lastFile = (store = "recaps") => join(home(), store, "last.json");

export class SpeakError extends Error {
  constructor(msgKey, params = {}) { super(msgKey); this.name = "SpeakError"; this.msgKey = msgKey; this.params = params; }
}

const stamp = (ms) => {
  const d = new Date(ms), p = (n, w = 2) => String(n).padStart(w, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

function saveWav(wav, now, keep, store) {
  const dir = join(ensureHome(), store);
  mkdirSync(dir, { recursive: true });
  let file = join(dir, `${stamp(now)}.wav`);
  for (let n = 1; existsSync(file); n++) file = join(dir, `${stamp(now)}-${n}.wav`);
  writeFileSync(file, wav);
  const all = readdirSync(dir).filter((f) => f.endsWith(".wav")).map((f) => ({ f, m: statSync(join(dir, f)).mtimeMs }));
  all.sort((a, b) => b.m - a.m || (a.f < b.f ? 1 : -1));
  for (const old of all.slice(Math.max(1, keep))) rmSync(join(dir, old.f), { force: true });
  return file;
}

async function pickVoiceFor(mod, providerId, lang, key, ctx, notes) {
  const { cfg, fetch, left, msgLang, now } = ctx;
  const saved = resolveVoice(cfg, providerId, lang, []);
  if (!saved.langMissing) return saved.id; // a saved voice
  let list = null;
  try {
    list = await listVoicesCached(providerId, lang, () => withTimeout(left(), (signal) =>
      mod.listVoices({ lang, key: key?.value, keyName: key?.name, fetch, signal })), now, { cacheFailure: true });
  } catch { list = null; }
  const r = resolveVoice(cfg, providerId, lang, list);
  if (r.auto) notes.push(t(msgLang, "voice_auto_picked", { lang, voice: r.name, provider: providerId }));
  if (r.langMissing) notes.push(t(msgLang, "voice_lang_missing", { lang, provider: providerId }));
  return r.id;
}

// All the parts with the voice already chosen, PARALLEL at a time, in order. The first failure
// stops new parts from starting and is the one that is raised.
async function synthParts(mod, providerId, key, ctx, voice, lang) {
  const { cfg, fetch, parts } = ctx;
  const wavs = new Array(parts.length);
  let next = 0, failed = false;
  const one = async (text) => {
    let wav;
    try {
      wav = await withTimeout(ctx.left(), (signal) => mod.synth({
        text, voice, lang, speed: cfg.speed, style: mod.supports?.style ? cfg.style : "",
        key: key?.value, keyName: key?.name, fetch, signal,
      }));
    } catch (e) {
      if (e instanceof NoSystemVoiceError) throw e;
      throw asProviderError(e, key?.value, providerId);
    }
    if (!isWav(wav)) throw tagProvider(new ProviderError("bad_response", "the audio is not a WAV file"), providerId);
    return wav;
  };
  const worker = async () => {
    while (!failed && next < parts.length) {
      const i = next++;
      try { wavs[i] = await one(parts[i]); } catch (e) { failed = true; throw e; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, parts.length) }, worker));
  return wavs;
}

async function synthWith(mod, providerId, lang, key, ctx0, notes) {
  const ctx = { ...ctx0, left: budget(attemptMs(ctx0.parts.length, ctx0.timeoutMs)) };
  const voice = await pickVoiceFor(mod, providerId, lang, key, ctx, notes);
  const wav = joinWavs(await synthParts(mod, providerId, key, ctx, voice, lang));
  if (!wav) {
    if (providerId === "system") throw new SpeakError("join_failed");
    throw tagProvider(new ProviderError("bad_response", "the audio parts do not match"), providerId);
  }
  return { wav, voice };
}

// The voice of the computer. If the voice the person saved is gone (uninstalled), it is tried
// once more with no saved voice, so a recap is never lost to a stale setting.
async function synthSystem(providers, lang, ctx, notes) {
  try {
    return await synthWith(providers.system, "system", lang, null, ctx, notes);
  } catch (e) {
    const saved = resolveVoice(ctx.cfg, "system", lang, []);
    if (!(e instanceof ProviderError) || saved.langMissing) throw e;
    notes.push(t(ctx.msgLang, "saved_voice_gone", { voice: saved.id }));
    const plain = { ...ctx, cfg: { ...ctx.cfg, voices: { ...ctx.cfg.voices, system: {} } } };
    return synthWith(providers.system, "system", lang, null, plain, notes);
  }
}

export async function speak({ text, lang, cfg, fetch = globalThis.fetch, now = Date.now(), providers = PROVIDERS, play = realPlay, timeoutMs = TIMEOUT_MS, store = "recaps", markSpoke = true }) {
  const body = String(text ?? "").trim();
  const msgLang = cfg.language && cfg.language !== "auto" ? cfg.language : (lang ?? "en");
  if (!body) throw new SpeakError("empty_text");
  if (body.length > MAX_CHARS) throw new SpeakError("too_long", { max: MAX_CHARS });
  const useLang = lang ?? (cfg.language && cfg.language !== "auto" ? cfg.language : "en");
  const ctx = { cfg, fetch, timeoutMs, msgLang, now, parts: splitText(body) };
  const notes = cfg.broken ? [t(msgLang, "config_broken")] : [];
  let providerId = cfg.provider || "system";
  let result = null;

  if (providerId !== "system") {
    const mod = providers[providerId];
    const key = getKey(providerId);
    try {
      if (!key) throw new ProviderError("no_key");
      if (!mod) throw new ProviderError("bad_response", `unknown provider ${providerId}`);
      result = await synthWith(mod, providerId, useLang, key, ctx, notes);
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      notes.push(t(msgLang, e.kind, { provider: providerId, detail: e.detail }));
      notes.push(t(msgLang, "fallback_system", { provider: providerId }));
    }
  }
  const fellBack = providerId !== "system" && result === null;
  if (result === null) {
    providerId = "system";
    try {
      result = await synthSystem(providers, useLang, ctx, notes);
    } catch (e) {
      if (e instanceof NoSystemVoiceError) throw new SpeakError("no_system_voice", { text: body });
      throw tagProvider(e, "system");
    }
  }
  const file = saveWav(result.wav, now, cfg.keep_audio ?? 20, store);
  writeFileSync(lastFile(store), JSON.stringify({ file, at: now }));
  let played = true;
  try {
    await play(file);
  } catch (e) {
    if (!(e instanceof NoPlayerError)) throw e;
    played = false;
    notes.push(t(msgLang, "no_player", { file }));
  }
  // markSpoke is false for the recap the hook asked for (--auto): it must not tell the other
  // sessions "something spoke", or their own automatic recap would stay quiet.
  if (played && markSpoke) writeFileSync(spokeFile(), JSON.stringify({ at: now }));
  return { provider: providerId, voice: result.voice ?? "default", chars: body.length, parts: ctx.parts.length, file, fellBack, played, notes };
}

// Plays the file of the last request again (last.json of the store). No synthesis, no cost.
export async function repeat({ store = "recaps", play = realPlay, now = Date.now() } = {}) {
  let file;
  try { file = JSON.parse(readFileSync(lastFile(store), "utf8")).file; } catch { file = null; }
  if (typeof file !== "string" || !existsSync(file)) throw new SpeakError("nothing_to_repeat");
  try {
    await play(file);
  } catch (e) {
    if (!(e instanceof NoPlayerError)) throw e;
    return { played: false, file };
  }
  writeFileSync(spokeFile(), JSON.stringify({ at: now }));
  return { played: true, file };
}
