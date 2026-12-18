// Configuration (config.json) and API keys (keys.env + environment).
import { chmodSync, readFileSync, writeFileSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

export const KEY_ENV = {
  gemini: "GEMINI_API_KEY",
  elevenlabs: "ELEVENLABS_API_KEY",
  minimax: "MINIMAX_API_KEY",
  google: ["GOOGLE_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS"],
  mistral: "MISTRAL_API_KEY",
  xai: "XAI_API_KEY",
};

// Where a person gets (or creates) a key for each service.
export const KEY_URL = {
  gemini: "https://aistudio.google.com/apikey",
  elevenlabs: "https://elevenlabs.io/app/api/api-keys",
  minimax: "https://platform.minimax.io/user-center/basic-information/interface-key",
  google: "https://console.cloud.google.com/apis/credentials",
  mistral: "https://console.mistral.ai/api-keys",
  xai: "https://console.x.ai/team/default/api-keys",
};

// Voices that run on this computer: no key needed (local-server may use an optional one).
export const LOCAL_PROVIDERS = ["local-server", "local-command"];

// A key some local servers ask for, though it can be any text. Optional: never "missing".
export const OPTIONAL_KEY_ENV = { "local-server": "LOCAL_TTS_API_KEY" };

export const PROVIDER_IDS = ["system", ...Object.keys(KEY_ENV), ...LOCAL_PROVIDERS];

// local.command is null, or the program and its arguments (the first is a full path).
export const DEFAULT_LOCAL = Object.freeze({ url: "http://127.0.0.1:8880/v1", model: "kokoro", command: null });

export const DEFAULTS = Object.freeze({
  mode: "auto", auto_after_minutes: 2, provider: "system", voices: {},
  language: "auto", speed: 1.0, style: "", keep_audio: 20, local: DEFAULT_LOCAL, apps: Object.freeze(["orca"]),
});

// `apps`: names of Claude Code entrypoints (CLAUDE_CODE_ENTRYPOINT, lowercase) where someone watches the
// chat even though Claude Code says nobody is attending, for example an app that runs it through the SDK.
// On from the start for Orca; `config set apps none` turns it off and the empty list is saved.
export const MAX_APPS = 10;
export const APP_NAME_RE = /^[a-z0-9._-]{1,40}$/;
const appOk = (v) => typeof v === "string" && APP_NAME_RE.test(v) && v !== "none";

export class ConfigError extends Error {
  constructor(detail, msgKey = "config_invalid") {
    super(detail);
    this.name = "ConfigError";
    this.msgKey = msgKey;
    this.params = { detail };
  }
}

export function home() {
  return process.env.VOICE_RECAP_HOME || join(homedir(), ".voice-recap");
}
export const configPath = () => join(home(), "config.json");
export const keysPath = () => join(home(), "keys.env");
// speak() writes this each time audio really started; the Stop hook reads it (docs/hooks-contract.md).
export const spokeFile = () => join(home(), "spoke.json");

// Creates the settings folder (private to the person on Mac and Linux) and returns it.
export function ensureHome() {
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  return home();
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const fresh = () => ({ ...DEFAULTS, voices: {}, local: { ...DEFAULT_LOCAL }, apps: [...DEFAULTS.apps] });
const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const CONTROL_RE = /[\u0000-\u001f]/;
const inRange = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

// What a value in config.json must look like. A field that fails goes back to its default.
const VALID = {
  mode: (v) => v === "on-request" || v === "auto",
  auto_after_minutes: (v) => inRange(v, 0, 1440),
  keep_audio: (v) => inRange(v, 1, 500),
  provider: (v) => PROVIDER_IDS.includes(v),
  language: (v) => typeof v === "string" && (v === "auto" || LANG_RE.test(v)),
  speed: (v) => typeof v === "number" && v >= 0.5 && v <= 2,
  style: (v) => typeof v === "string" && v.length <= 300,
};

const voiceOk = (v) => typeof v === "string" && v !== "" && v.length <= 200 && !CONTROL_RE.test(v);

function cleanVoices(raw) {
  const out = {};
  if (!isObj(raw)) return out;
  for (const provider of PROVIDER_IDS) {
    if (!Object.hasOwn(raw, provider) || !isObj(raw[provider])) continue;
    const langs = Object.entries(raw[provider]).filter(([lang, voice]) => LANG_RE.test(lang) && voiceOk(voice));
    if (langs.length) out[provider] = Object.fromEntries(langs);
  }
  return out;
}

// Missing or not a list: the default. A list: invalid names and repeats are dropped (an empty list stays
// empty, that is how "none" is saved); only the first MAX_APPS stay.
function cleanApps(raw) {
  if (!Array.isArray(raw)) return [...DEFAULTS.apps];
  return [...new Set(raw.filter(appOk))].slice(0, MAX_APPS);
}

const HTTP_PROTOCOLS = ["http:", "https:"];
function parseHttpUrl(url) {
  if (typeof url !== "string" || url.length > 300 || CONTROL_RE.test(url)) return null;
  try {
    const u = new URL(url);
    return HTTP_PROTOCOLS.includes(u.protocol) ? u : null;
  } catch { return null; }
}

// Only this computer: a local voice must never be a way to send text to another machine.
export function isLoopbackUrl(url) {
  const u = parseHttpUrl(url);
  return u !== null && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
}

const modelOk = (v) => typeof v === "string" && v !== "" && v.length <= 200 && !CONTROL_RE.test(v);
const commandOk = (v) => Array.isArray(v) && v.length >= 1 && v.length <= 20
  && v.every((x) => typeof x === "string" && x !== "" && x.length <= 1000 && !CONTROL_RE.test(x)) && isAbsolute(v[0]);

// Each local field that fails goes back to its default. A remote url written by hand is kept.
function cleanLocal(raw) {
  const out = { ...DEFAULT_LOCAL };
  if (!isObj(raw)) return out;
  if (parseHttpUrl(raw.url)) out.url = raw.url;
  if (modelOk(raw.model)) out.model = raw.model;
  if (commandOk(raw.command)) out.command = [...raw.command];
  return out;
}

function sanitize(parsed) {
  const cfg = fresh();
  for (const [field, ok] of Object.entries(VALID)) {
    if (Object.hasOwn(parsed, field) && ok(parsed[field])) cfg[field] = parsed[field];
  }
  cfg.voices = cleanVoices(parsed.voices);
  cfg.local = cleanLocal(parsed.local);
  cfg.apps = cleanApps(parsed.apps);
  return cfg;
}

export function loadConfig() {
  let raw;
  try {
    raw = readFileSync(configPath(), "utf8");
  } catch (e) {
    const missing = e.code === "ENOENT" || e.code === "ENOTDIR";
    return missing ? fresh() : { ...fresh(), broken: true };
  }
  try {
    const parsed = JSON.parse(raw.replace(/^﻿/, ""));
    if (!isObj(parsed)) throw new Error("not an object");
    return sanitize(parsed);
  } catch {
    return { ...fresh(), broken: true };
  }
}

export function saveConfig(cfg) {
  const { broken, ...clean } = cfg;
  const { command, ...local } = cleanLocal(cfg.local);
  clean.local = command ? { ...local, command } : local;
  clean.apps = cleanApps(cfg.apps);
  ensureHome();
  const tmp = join(home(), `config.json.${process.pid}.tmp`);
  try {
    writeFileSync(tmp, JSON.stringify(clean, null, 2) + "\n", "utf8");
    renameSync(tmp, configPath());
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

function toInt(name, value, min, max = Infinity) {
  if (!/^\d+$/.test(value)) throw new ConfigError(`${name} must be a whole number >= ${min}`);
  const n = Number(value);
  if (n < min || n > max) throw new ConfigError(`${name} must be between ${min} and ${max}`);
  return n;
}

function parseScalar(path, value) {
  switch (path) {
    case "mode":
      if (value !== "on-request" && value !== "auto") throw new ConfigError("mode must be on-request or auto");
      return value;
    case "auto_after_minutes": return toInt(path, value, 0, 1440);
    case "keep_audio": return toInt(path, value, 1, 500);
    case "provider":
      if (!PROVIDER_IDS.includes(value)) throw new ConfigError(`provider must be one of: ${PROVIDER_IDS.join(", ")}`);
      return value;
    case "language":
      if (value !== "auto" && !LANG_RE.test(value)) throw new ConfigError("language must be auto or a code like en, pt-BR");
      return value;
    case "speed": {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0.5 || n > 2) throw new ConfigError("speed must be between 0.5 and 2.0");
      return n;
    }
    case "style":
      if (value.length > 300) throw new ConfigError("style must be at most 300 characters");
      return value;
    default: throw new ConfigError(`unknown field: ${path}`);
  }
}

// "orca" or "orca, other" (a comma separates names); "none" empties the list.
function parseApps(value) {
  const text = value.trim();
  if (text.toLowerCase() === "none") return [];
  const names = text.split(",").map((n) => n.trim());
  const bad = names.find((n) => !appOk(n));
  if (bad !== undefined) throw new ConfigError(`apps: each name must be 1 to 40 lowercase letters, digits, dots, dashes or underscores (and not "none"); "${bad.slice(0, 40)}" is not valid`);
  const unique = [...new Set(names)];
  if (unique.length > MAX_APPS) throw new ConfigError(`apps: at most ${MAX_APPS} names`);
  return unique;
}

function setLocal(next, field, value) {
  if (field === "command") throw new ConfigError("the command can only be saved by editing config.json", "local_command_by_hand");
  if (field === "url") {
    if (!isLoopbackUrl(value)) throw new ConfigError("local.url must start with http:// or https:// and point to 127.0.0.1, localhost or [::1]", "local_url_not_loopback");
  } else if (field === "model") {
    if (!modelOk(value)) throw new ConfigError("local.model must be a non-empty single line of at most 200 characters");
  } else {
    throw new ConfigError(`unknown field: local.${field}`);
  }
  next.local = { ...next.local, [field]: value };
  return next;
}

// Returns a new config; never mutates the input.
export function setField(cfg, path, value) {
  const next = { ...cfg, voices: JSON.parse(JSON.stringify(cfg.voices ?? {})), local: cleanLocal(cfg.local) };
  const parts = String(path).split(".");
  if (parts[0] === "local" && parts.length === 2) return setLocal(next, parts[1], String(value));
  if (parts[0] === "voices") {
    const [, provider, ...rest] = parts;
    const lang = rest.join(".");
    if (!PROVIDER_IDS.includes(provider)) throw new ConfigError(`voices.<provider>.<lang>: provider must be one of ${PROVIDER_IDS.join(", ")}`);
    if (!LANG_RE.test(lang)) throw new ConfigError("voices.<provider>.<lang>: lang must look like en or pt-BR");
    if (!voiceOk(value)) throw new ConfigError("voice id must be a non-empty single line");
    next.voices[provider] = { ...(next.voices[provider] ?? {}), [lang]: value };
    return next;
  }
  if (parts.length !== 1) throw new ConfigError(`unknown field: ${path}`);
  if (path === "apps") { next.apps = parseApps(String(value)); return next; }
  next[path] = parseScalar(path, String(value));
  return next;
}

const KNOWN_NAMES = [...Object.values(KEY_ENV), ...Object.values(OPTIONAL_KEY_ENV)].flat();
const NAME_LINE = /^\s*([A-Z0-9_]+)\s*=(.*)$/;
const KNOWN_LINE = new RegExp("^\\s*(" + KNOWN_NAMES.join("|") + ")\\s*=");

// A quoted value ends at its closing quote; a plain one ends before " #" (a note).
function cleanValue(raw) {
  const v = raw.trim();
  const q = v[0];
  if ((q === '"' || q === "'") && v.indexOf(q, 1) > 0) return v.slice(1, v.indexOf(q, 1));
  return v.startsWith("#") ? "" : v.replace(/\s+#.*$/, "").trim();
}

// Only the line right below an empty NAME= may hold a key pasted on its own.
const isBareKey = (line) => line !== undefined && line.trim() !== "" && !line.trim().startsWith("#") && !KNOWN_LINE.test(line);

export function parseKeysEnv(text) {
  const out = {};
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = NAME_LINE.exec(lines[i]);
    if (!m) continue;
    let v = cleanValue(m[2]);
    if (!v && KNOWN_NAMES.includes(m[1]) && isBareKey(lines[i + 1])) v = cleanValue(lines[++i]);
    if (v) out[m[1]] = v;
  }
  return out;
}

export function readKeysFile({ platform = process.platform, chmod = chmodSync } = {}) {
  let text;
  try { text = readFileSync(keysPath(), "utf8"); } catch { return {}; }
  if (platform !== "win32") { try { chmod(keysPath(), 0o600); } catch { /* best effort */ } }
  return parseKeysEnv(text);
}

// The key file decides first (any name of the service), then the environment.
// `source` says which one gave the key: "file" or "environment".
export function getKey(provider) {
  const names = [KEY_ENV[provider] ?? OPTIONAL_KEY_ENV[provider] ?? []].flat();
  const file = readKeysFile();
  for (const name of names) {
    if (file[name]) return { name, value: file[name], source: "file" };
  }
  for (const name of names) {
    const value = (process.env[name] ?? "").trim();
    if (value) return { name, value, source: "environment" };
  }
  return null;
}
