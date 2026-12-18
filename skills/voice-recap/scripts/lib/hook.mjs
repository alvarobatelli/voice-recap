// Claude Code hooks for the automatic mode.
// `prompt` (UserPromptSubmit) saves when the request started. `stop` (Stop) measures the
// time and, once per request, asks the agent for a spoken recap if it ran long.
// Files only, no network. Any error means: exit 0 and print nothing, so the hook can never
// break the session. Contract: docs/hooks-contract.md.
import { existsSync, mkdirSync, readFileSync, lstatSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { home, loadConfig, spokeFile } from "./config.mjs";
import { t } from "./i18n.mjs";

const STALE_MS = 24 * 3600 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const MINUTE = 60000;

const sessionsDir = () => join(home(), "sessions");
const startFile = (id) => join(sessionsDir(), `${id}.json`);
const markerFile = (id) => join(sessionsDir(), `${id}.marker`);

// Pure. Block only in auto mode, once per request, after the configured number of minutes.
// Never block when something already spoke since the request began (spokeAt, from spoke.json):
// asking for a recap then would cut a long speech that is still playing.
export function decideStop({ cfg, retry, startedAt, marker, now, lang, spokeAt }) {
  if (cfg.mode !== "auto" || retry || marker) return { block: false };
  if (!Number.isFinite(startedAt)) return { block: false };
  if (Number.isFinite(spokeAt) && spokeAt >= startedAt) return { block: false };
  const elapsed = now - startedAt;
  if (elapsed < cfg.auto_after_minutes * MINUTE) return { block: false };
  const minutes = Math.max(1, Math.round(elapsed / MINUTE));
  return { block: true, reason: t(lang, "hook_reason", { minutes }) };
}

// The event JSON from stdin, or null when it is not usable.
function parseEvent(text) {
  let ev;
  try { ev = JSON.parse(text.replace(/^﻿/, "")); } catch { return null; }
  if (ev === null || typeof ev !== "object" || Array.isArray(ev)) return null;
  if (typeof ev.session_id !== "string" || !ID_RE.test(ev.session_id)) return null;
  return { id: ev.session_id, retry: ev.stop_hook_active === true };
}

function readStart(id) {
  try {
    const started = JSON.parse(readFileSync(startFile(id), "utf8")).started;
    return Number.isFinite(started) ? started : null;
  } catch { return null; }
}

// When audio last really started, from spoke.json. Missing or unreadable means: no speech.
function readSpoke() {
  try {
    const at = JSON.parse(readFileSync(spokeFile(), "utf8")).at;
    return Number.isFinite(at) ? at : null;
  } catch { return null; }
}

function removeState(id) {
  rmSync(startFile(id), { force: true });
  rmSync(markerFile(id), { force: true });
}

// Files of sessions that never reached Stop (window closed, crash) are removed after 24 h.
// lstat: a link is never followed, and only plain files are deleted.
function cleanOldSessions(now) {
  for (const name of readdirSync(sessionsDir())) {
    const file = join(sessionsDir(), name);
    try {
      const st = lstatSync(file);
      if (st.isFile() && now - st.mtimeMs > STALE_MS) rmSync(file, { force: true });
    } catch { /* skip */ }
  }
}

function onPrompt(ev, now) {
  if (loadConfig().mode !== "auto") return "";
  mkdirSync(sessionsDir(), { recursive: true });
  cleanOldSessions(now);
  rmSync(markerFile(ev.id), { force: true });
  writeFileSync(startFile(ev.id), JSON.stringify({ started: now }));
  return "";
}

function onStop(ev, now) {
  const cfg = loadConfig();
  const lang = cfg.language !== "auto" ? cfg.language : "en";
  const marker = existsSync(markerFile(ev.id));
  const d = decideStop({ cfg, retry: ev.retry, startedAt: readStart(ev.id), marker, now, lang, spokeAt: readSpoke() });
  if (!d.block) { removeState(ev.id); return ""; }
  writeFileSync(markerFile(ev.id), "");
  return JSON.stringify({ decision: "block", reason: d.reason }) + "\n";
}

// True when nobody is watching this session, so a spoken recap would be asked for nothing:
// `claude -p` and scripts. Claude Code sets CLAUDE_CODE_SESSION_ATTENDED=0 for them (seen on
// version 2.1.337; it is not in the docs, and stdin.isTTY is useless: it is not a TTY in any hook).
// VOICE_RECAP_DISABLE=1 is the sure way to switch the hooks off, for any script, and it always wins.
// Exception: an app that runs Claude Code through the SDK with a person watching the chat (Orca) gets the
// same ATTENDED=0. Its name (CLAUDE_CODE_ENTRYPOINT, lowercase) in the `apps` setting counts as attended.
// `apps` is only read when ATTENDED=0 (passed in as a function, so no file is read otherwise).
export function isUnattended(env = process.env, apps = () => []) {
  if (env.VOICE_RECAP_DISABLE === "1") return true;
  if (env.CLAUDE_CODE_SESSION_ATTENDED !== "0") return false;
  const entrypoint = String(env.CLAUDE_CODE_ENTRYPOINT ?? "").toLowerCase();
  return entrypoint === "" || !apps().includes(entrypoint);
}

// A config that cannot be read never breaks the hook: no apps, so the session stays "unattended".
function configuredApps() {
  try {
    const apps = loadConfig().apps;
    return Array.isArray(apps) ? apps : [];
  } catch { return []; }
}

// Returns the text to print on stdout ("" for nothing). Throws on I/O trouble; runHook hides it.
export function handleHook(kind, stdinText, now = Date.now(), env = process.env) {
  if (isUnattended(env, configuredApps)) return "";
  const ev = parseEvent(stdinText);
  if (!ev) return "";
  if (kind === "prompt") return onPrompt(ev, now);
  if (kind === "stop") return onStop(ev, now);
  return "";
}

async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

export async function runHook(kind) {
  // Failsafe: a hook must never hang the session.
  setTimeout(() => process.exit(0), 5000).unref();
  try {
    const text = handleHook(kind, await readStdin());
    if (text) process.stdout.write(text);
  } catch { /* silent on purpose */ }
  process.exitCode = 0;
}
