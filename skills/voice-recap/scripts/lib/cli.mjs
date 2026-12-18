// The voice-recap command line: speak a short recap with the system voice or an online voice.
// run(argv, runtime) is the whole program; tests hand it a runtime with a fake voice and no sound.
import "./quiet.mjs";
import { PROVIDERS } from "../providers/index.mjs";
import { NoSystemVoiceError, ProviderError } from "../providers/errors.mjs";
import { detect } from "../providers/local-server.mjs";
import { ConfigError, KEY_URL, LOCAL_PROVIDERS, OPTIONAL_KEY_ENV, PROVIDER_IDS, getKey, loadConfig, saveConfig, setField, KEY_ENV } from "./config.mjs";
import { asProviderError, withTimeout } from "./deadline.mjs";
import { openKeyFile } from "./editor.mjs";
import { t } from "./i18n.mjs";
import { historyDigest } from "./history.mjs";
import { play, stop } from "./play.mjs";
import { SpeakError, TIMEOUT_MS, repeat, speak } from "./speak.mjs";
import { listVoicesCached, pickVoice } from "./voices.mjs";

// Options each command accepts. Anything else is refused out loud, never ignored.
const OPTIONS = {
  speak: ["lang", "provider", "voice"], test: ["lang", "provider", "voice"],
  voices: ["provider", "lang"], key: ["lang"], config: [], stop: [], repeat: [],
  history: ["from", "to", "cwd", "lang"],
};

// Switches take no value: --auto marks the recap the hook asked for (it does not write spoke.json).
const SWITCHES = { speak: ["auto"] };

function parseFlags(command, args) {
  const allowed = [...(OPTIONS[command] ?? []), ...(SWITCHES[command] ?? [])], flags = {}, rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("--")) { rest.push(a); continue; }
    const name = a.slice(2);
    if (!allowed.includes(name)) throw new ConfigError(`unknown option ${a} for "${command}"` + (allowed.length ? ` (allowed: ${allowed.map((n) => "--" + n).join(", ")})` : ""), "bad_option");
    if (SWITCHES[command]?.includes(name)) { flags[name] = true; continue; }
    const value = args[++i];
    if (value === undefined || value.startsWith("--")) throw new ConfigError(`option ${a} needs a value`, "bad_option");
    flags[name] = value;
  }
  return { flags, rest };
}

const langOf = (cfg, flags) => flags.lang ?? (cfg.language !== "auto" ? cfg.language : "en");

// --provider and --voice change this one recap only: nothing is saved.
function withOverrides(cfg, flags) {
  let c = cfg;
  if (flags.provider !== undefined) {
    if (!PROVIDER_IDS.includes(flags.provider)) throw new ConfigError(`unknown provider "${flags.provider}". Choose one of: ${PROVIDER_IDS.join(", ")}`, "bad_option");
    c = setField(c, "provider", flags.provider);
  }
  if (flags.voice !== undefined) c = setField(c, `voices.${c.provider}.${langOf(cfg, flags)}`, flags.voice);
  return c;
}

async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8").replace(/^﻿/, "");
}

const out = (s) => process.stdout.write(s + "\n");
const fail = (s) => { process.stderr.write(s + "\n"); process.exitCode = 1; };

// First line says what really happened (spoken, started speaking, or only recorded), then the notes.
function report(lang, r) {
  const key = r.streaming ? "started_streaming" : r.played ? "played" : "not_played";
  out(t(lang, key, { chars: r.chars, provider: r.provider, voice: r.voice, parts: r.parts }));
  for (const n of r.notes) out(n);
}

// What a test hands in to keep a long local speech from starting a real runner. Undefined means
// the real one, because speak() has a default for each.
const fakes = (rt) => ({ stop: rt.stop, canPlay: rt.canPlay, startStream: rt.startStream });

async function cmdSpeak(cfg, flags, rt) {
  const text = await readStdin();
  const r = await speak({ text, lang: flags.lang, cfg: withOverrides(cfg, flags), providers: rt.providers, play: rt.play, markSpoke: !flags.auto, ...fakes(rt) });
  report(cfg.language !== "auto" ? cfg.language : flags.lang, r);
}

async function cmdVoices(cfg, flags, rt) {
  const id = flags.provider ?? cfg.provider;
  const mod = rt.providers[id];
  if (!mod) throw new ConfigError(`unknown provider "${id}". Choose one of: ${PROVIDER_IDS.join(", ")}`, "bad_option");
  const lang = flags.lang ?? (cfg.language !== "auto" ? cfg.language : "en");
  const keyless = id === "system" || mod.needsKey === false; // a local voice needs no key
  const key = id === "system" ? null : getKey(id);
  const cacheKey = mod.cacheKey?.(cfg.local);
  let list;
  try {
    if (!keyless && !key) throw new ProviderError("no_key");
    list = await listVoicesCached(id, lang, () => withTimeout(TIMEOUT_MS, (signal) =>
      mod.listVoices({ lang, key: key?.value, keyName: key?.name, fetch: rt.fetch ?? globalThis.fetch, signal, ...(mod.local ? { local: cfg.local } : {}) })),
    Date.now(), cacheKey ? { cacheKey } : {});
  } catch (e) {
    if (e instanceof NoSystemVoiceError) throw e;
    throw asProviderError(e, key?.value, id);
  }
  const first = pickVoice(list, lang);
  const matches = (v) => first && v.lang.toLowerCase().split("-")[0] === lang.toLowerCase().split("-")[0];
  const sorted = [...list.filter(matches), ...list.filter((v) => !matches(v))];
  if (sorted.length === 0 || !first) out(t(lang, "voices_none", { lang }));
  for (const v of sorted.slice(0, 50)) out(`${v.id}\t${v.name}\t${v.lang}`);
  if (sorted.length > 50) out(t(lang, "voices_more", { count: sorted.length - 50 }));
}

// Looks for a voice server on the usual address. Saves nothing.
async function cmdDetectLocal(cfg, rt) {
  const found = await detect({ fetch: rt.fetch ?? globalThis.fetch });
  out(found ? t(cfg.language, "detect_found", { url: found.url, count: found.voices }) : t(cfg.language, "detect_none"));
}

function cmdConfig(cfg, rest) {
  if (rest[0] === "set") {
    if (rest.length < 3) throw new ConfigError("usage: config set <field> <value>", "bad_option");
    const value = rest.slice(2).join(" ");
    const next = setField(cfg, rest[1], value);
    saveConfig(next);
    if (rest[1] === "apps") return out(t(cfg.language, next.apps.length ? "config_apps_saved" : "config_apps_none", { apps: next.apps.join(", ") }));
    return out(t(cfg.language, "config_saved", { field: rest[1], value }));
  }
  if (cfg.broken) out(t(cfg.language, "config_broken"));
  for (const f of ["mode", "auto_after_minutes", "provider", "language", "speed", "style", "keep_audio"]) out(`${f}: ${cfg[f]}`);
  out(`apps: ${cfg.apps.length ? cfg.apps.join(", ") : "none"}`);
  out(`voices: ${JSON.stringify(cfg.voices)}`);
  out(`local.url: ${cfg.local.url}`);
  out(`local.model: ${cfg.local.model}`);
  out(`local.command: ${cfg.local.command ? "configured" : "not configured"}`); // never the command itself
  out("keys:");
  for (const p of Object.keys(KEY_ENV)) {
    const exp = PROVIDERS[p]?.experimental ? " (experimental)" : "";
    const key = getKey(p);
    const state = key ? `configured (${key.source === "file" ? "key file" : "environment"})` : "missing";
    out(`  ${p}: ${state}${exp}`);
  }
  for (const [p, name] of Object.entries(OPTIONAL_KEY_ENV)) out(`  ${p}: optional (${name}) ${getKey(p) ? "configured" : "not set"}`);
  const using = (field) => PROVIDER_IDS.filter((p) => PROVIDERS[p]?.supports?.[field]).join(", ") || "none yet";
  out(`speed is used by: ${using("speed")}`);
  out(`style is used by: ${using("style")}`);
}

function cmdKey(cfg, flags, rest) {
  const provider = rest[0];
  if (LOCAL_PROVIDERS.includes(provider)) return out(t(langOf(cfg, flags), "local_no_key"));
  if (!provider || !KEY_ENV[provider]) throw new ConfigError(`key needs a provider: ${Object.keys(KEY_ENV).join(", ")}`, "bad_option");
  const lang = langOf(cfg, flags);
  const r = openKeyFile(provider, { lang });
  out(t(lang, r.opened ? "key_opened" : "key_manual", { file: r.file, line: r.line, url: KEY_URL[provider] }));
}

async function cmdHistory(cfg, flags) {
  out(await historyDigest({ from: flags.from, to: flags.to, cwd: flags.cwd, lang: langOf(cfg, flags) }));
}

async function cmdRepeat(cfg, rt) {
  const lang = cfg.language !== "auto" ? cfg.language : "en";
  let r;
  try {
    r = await repeat({ play: rt.play, inspect: rt.inspect, lang });
  } catch (e) {
    if (e instanceof SpeakError && (e.msgKey === "nothing_to_repeat" || e.msgKey === "still_speaking")) return out(t(lang, e.msgKey));
    throw e;
  }
  out(t(lang, r.played ? "repeated" : "no_player", { file: r.file }));
  for (const n of r.notes) out(n);
}

async function cmdTest(cfg, flags, rt) {
  const lang = langOf(cfg, flags);
  const r = await speak({ text: t(lang, "test_phrase"), lang, cfg: withOverrides(cfg, flags), providers: rt.providers, play: rt.play, ...fakes(rt) });
  report(lang, r);
}

async function main(argv, rt) {
  if (argv[0] === "hook") return (await import("./hook.mjs")).runHook(argv[1]);
  const cfg = loadConfig();
  const isSet = argv[0] === "config" && argv[1] === "set"; // after "set", dashes belong to the value
  const { flags, rest } = isSet ? { flags: {}, rest: argv.slice(1) } : parseFlags(argv[0], argv.slice(1));
  switch (argv[0]) {
    case "speak": return cmdSpeak(cfg, flags, rt);
    case "voices": return cmdVoices(cfg, flags, rt);
    case "config": return rest[0] === "detect-local" ? cmdDetectLocal(cfg, rt) : cmdConfig(cfg, rest);
    case "key": return cmdKey(cfg, flags, rest);
    case "test": return cmdTest(cfg, flags, rt);
    case "history": return cmdHistory(cfg, flags);
    case "repeat": return cmdRepeat(cfg, rt);
    case "stop": return out(t(cfg.language, stop().stopped ? "stopped" : "nothing_playing"));
    default: return fail(t(cfg.language, "usage"));
  }
}

// The words for a failure. A ProviderError names the service that really failed.
export function explain(e) {
  const cfg = loadConfig();
  const lang = cfg.language !== "auto" ? cfg.language : "en";
  if (e instanceof ConfigError) return t(lang, e.msgKey, e.params);
  if (e instanceof SpeakError) return t(lang, e.msgKey, e.params);
  if (e instanceof NoSystemVoiceError) return t(lang, "no_system_voice", { text: "" });
  if (e instanceof ProviderError) return t(lang, e.kind, { provider: e.provider ?? cfg.provider, detail: e.detail });
  return t(lang, "unexpected", { detail: String(e?.message ?? e).slice(0, 160) });
}

export async function run(argv, rt = { providers: PROVIDERS, play }) {
  try { await main(argv, rt); } catch (e) { fail(explain(e)); }
}
