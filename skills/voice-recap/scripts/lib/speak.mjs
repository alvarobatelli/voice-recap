// speak(): validate the text, cut it into parts, pick provider + voice once, synthesize the parts
// inside one time budget, fall back to the system voice with the reason, join the parts into one
// WAV, save it, play it, and leave the files "repeat" and the Stop hook read.
// A long text with a local voice is different: only the first small part is made here, and a
// detached runner (stream.mjs, stream-runner.mjs) makes and plays the rest while it is heard.
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { PROVIDERS } from "../providers/index.mjs";
import { NoSystemVoiceError, ProviderError, tagProvider } from "../providers/errors.mjs";
import { ensureHome, getKey, home, spokeFile } from "./config.mjs";
import { asProviderError, budget, withTimeout } from "./deadline.mjs";
import { t } from "./i18n.mjs";
import { NoPlayerError, hasPlayer, play as realPlay, stop as realStop } from "./play.mjs";
import { inspectProcess, isSameProcess } from "./proc.mjs";
import { listVoicesCached, resolveVoice } from "./voices.mjs";
import { splitGrowing, splitText } from "./split.mjs";
import { STREAM_MIN_CHARS, localFirstMs, realStartStream, takeStreamNote } from "./stream.mjs";
import { isWav, joinWavs } from "./wav.mjs";

export { spokeFile };
export const MAX_CHARS = 6000;
// Base budget for one attempt with one service: listing its voices plus making the audio.
export const TIMEOUT_MS = 20000;
const PARALLEL = 2;

// A voice that runs on this computer can be slow (no graphics card): its attempt gets one budget
// for the whole text, 15 s plus 100 ms per character, up to 300 s. Online and system voices keep
// attemptMs. A local speech is run from a Bash tool with a long timeout (see SKILL.md).
export const localAttemptMs = (chars) => Math.min(15000 + 100 * chars, 300000);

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
  const cacheKey = mod.cacheKey?.(cfg.local);
  try {
    list = await listVoicesCached(providerId, lang, () => withTimeout(left(), (signal) =>
      mod.listVoices({ lang, key: key?.value, keyName: key?.name, fetch, signal, ...(mod.local ? { local: cfg.local } : {}) })),
    now, { cacheFailure: true, ...(cacheKey ? { cacheKey } : {}) });
  } catch { list = null; }
  const r = resolveVoice(cfg, providerId, lang, list);
  if (r.auto) notes.push(t(msgLang, "voice_auto_picked", { lang, voice: r.name, provider: providerId }));
  // A local program or server with no voice list has no voices to be missing: it uses its own voice.
  const noList = mod.local && Array.isArray(list) && list.length === 0;
  if (r.langMissing && !noList) notes.push(t(msgLang, "voice_lang_missing", { lang, provider: providerId }));
  return r.id;
}

// All the parts with the voice already chosen, PARALLEL at a time (one at a time for a local
// voice), in order. The first failure stops new parts from starting and is the one that is raised.
// `session` is the open program of a local-command voice: the parts go through it.
async function synthParts(mod, providerId, key, ctx, voice, lang, session) {
  const { cfg, fetch, parts } = ctx;
  const wavs = new Array(parts.length);
  let next = 0, failed = false;
  const one = async (text) => {
    let wav;
    try {
      wav = await withTimeout(ctx.left(), (signal) => (session
        ? session.synth({ text, voice, lang, speed: cfg.speed, signal })
        : mod.synth({
          text, voice, lang, speed: cfg.speed, style: mod.supports?.style ? cfg.style : "",
          key: key?.value, keyName: key?.name, fetch, signal, ...(mod.local ? { local: cfg.local } : {}),
        })));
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
  await Promise.all(Array.from({ length: Math.min(mod.local ? 1 : PARALLEL, parts.length) }, worker));
  return wavs;
}

async function synthWith(mod, providerId, lang, key, ctx0, notes) {
  const ms = mod.local ? ctx0.localBudget(ctx0.chars) : attemptMs(ctx0.parts.length, ctx0.timeoutMs);
  const ctx = { ...ctx0, left: budget(ms) };
  const voice = await pickVoiceFor(mod, providerId, lang, key, ctx, notes);
  let session = null;
  let wavs;
  try {
    if (mod.openSession) {
      try { session = mod.openSession({ local: ctx.cfg.local }); } catch (e) { throw asProviderError(e, key?.value, providerId); }
    }
    wavs = await synthParts(mod, providerId, key, ctx, voice, lang, session);
  } finally {
    try { session?.close(); } catch { /* the program is already gone */ }
  }
  const wav = joinWavs(wavs);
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

export async function speak({ text, lang, cfg, fetch = globalThis.fetch, now = Date.now(), providers = PROVIDERS, play = realPlay, timeoutMs = TIMEOUT_MS, store = "recaps", markSpoke = true, localAttemptMs: localBudget = localAttemptMs, stop = realStop, canPlay = hasPlayer, startStream = realStartStream }) {
  const body = String(text ?? "").trim();
  const msgLang = cfg.language && cfg.language !== "auto" ? cfg.language : (lang ?? "en");
  if (!body) throw new SpeakError("empty_text");
  if (body.length > MAX_CHARS) throw new SpeakError("too_long", { max: MAX_CHARS });
  const useLang = lang ?? (cfg.language && cfg.language !== "auto" ? cfg.language : "en");
  const ctx = { cfg, fetch, timeoutMs, msgLang, now, parts: splitText(body), chars: body.length, localBudget };
  const notes = cfg.broken ? [t(msgLang, "config_broken")] : [];
  const stopped = takeStreamNote(store); // why the last speech stopped part-way: shown once
  if (stopped) notes.push(t(msgLang, "stream_stopped", stopped));
  let providerId = cfg.provider || "system";
  let result = null;
  let streamParts = null;

  if (providerId !== "system") {
    const mod = providers[providerId];
    const key = getKey(providerId); // a local voice needs none: its key, if there is one, is optional
    try {
      if (!key && mod?.needsKey !== false) throw new ProviderError("no_key");
      if (!mod) throw new ProviderError("bad_response", `unknown provider ${providerId}`);
      if (mod.local) stop(); // two local voices at once would fight for the processor
      if (mod.local && body.length > STREAM_MIN_CHARS && canPlay()) streamParts = splitGrowing(body);
      // A stream makes only its first part here, with the budget of that part alone.
      result = await synthWith(mod, providerId, useLang, key, streamParts
        ? { ...ctx, parts: [streamParts[0]], chars: streamParts[0].length, localBudget: localFirstMs } : ctx, notes);
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      streamParts = null;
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
  if (streamParts) {
    const runner = beginStream({ startStream, store, now, notes, msgLang, parts: streamParts, file, keep: cfg.keep_audio ?? 20, providerId, voice: result.voice ?? null, lang: useLang, cfg });
    if (runner) {
      if (markSpoke) writeFileSync(spokeFile(), JSON.stringify({ at: now }));
      return { provider: providerId, voice: result.voice ?? "default", chars: body.length, parts: streamParts.length, file, fellBack: false, played: true, streaming: true, notes };
    }
  }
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
  return { provider: providerId, voice: result.voice ?? "default", chars: body.length, parts: ctx.parts.length, file, fellBack, played, streaming: false, notes };
}

// Part 1 is saved: hand the rest of the speech to the runner. Gives the runner's pid, or null
// when it could not start (then part 1 is played alone and the note says where it stopped).
function beginStream({ startStream, store, now, notes, msgLang, parts, file, keep, providerId, voice, lang, cfg }) {
  const job = { speechId: randomUUID(), parts, file, store, keep, provider: providerId, voice, lang, speed: cfg.speed, local: cfg.local };
  writeFileSync(lastFile(store), JSON.stringify({ file, at: now, speechId: job.speechId, inProgress: true }));
  let runner;
  try {
    runner = startStream(job);
  } catch (e) {
    notes.push(t(msgLang, "stream_stopped", { part: 2, parts: parts.length, detail: String(e?.message ?? e).slice(0, 100) }));
    return null;
  }
  try { // the runner keeps last.json up to date; this only adds its pid, if the speech is still ours
    const last = JSON.parse(readFileSync(lastFile(store), "utf8"));
    if (last.speechId === job.speechId) writeFileSync(lastFile(store), JSON.stringify({ ...last, runner }));
  } catch { /* last.json is the runner's business now */ }
  return runner;
}

// Plays the file of the last request again (last.json of the store). No synthesis, no cost.
// After a "stop" in the middle of a long speech the file holds every part that was made. While the
// speech still runs it is not played a second time: SpeakError("still_speaking").
export async function repeat({ store = "recaps", play = realPlay, now = Date.now(), inspect = inspectProcess, lang = "en" } = {}) {
  let last;
  try { last = JSON.parse(readFileSync(lastFile(store), "utf8")); } catch { last = null; }
  const file = last?.file;
  if (typeof file !== "string" || !existsSync(file)) throw new SpeakError("nothing_to_repeat");
  const runner = last.runner;
  if (last.inProgress === true && Number.isInteger(runner?.pid) && Number.isFinite(runner?.started)
    && isSameProcess(runner, inspect(runner.pid))) throw new SpeakError("still_speaking");
  const stopped = takeStreamNote(store); // why the last speech stopped part-way: shown once
  const notes = stopped ? [t(lang, "stream_stopped", stopped)] : [];
  try {
    await play(file);
  } catch (e) {
    if (!(e instanceof NoPlayerError)) throw e;
    return { played: false, file, notes };
  }
  writeFileSync(spokeFile(), JSON.stringify({ at: now }));
  return { played: true, file, notes };
}
