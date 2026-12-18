import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { decideStop, handleHook, isUnattended } from "../skills/voice-recap/scripts/lib/hook.mjs";
import { t } from "../skills/voice-recap/scripts/lib/i18n.mjs";
import { tmpHome, cleanup, cleanEnv, withEnv } from "./helpers.mjs";

const SCRIPTS = new URL("../skills/voice-recap/scripts/", import.meta.url);
const HOOK = fileURLToPath(new URL("hook.mjs", SCRIPTS));
const CLI = fileURLToPath(new URL("voice-recap.mjs", SCRIPTS));
const MIN = 60000;
const SID = "67385510-53f4-4ae1-a839-ea542efafd93";

function runHook(home, kind, event, script = HOOK, extraEnv = {}) {
  const args = script === CLI ? [CLI, "hook", kind] : [HOOK, kind];
  const input = typeof event === "string" ? event : JSON.stringify(event);
  return spawnSync(process.execPath, args, { env: cleanEnv(home, extraEnv), input, encoding: "utf8", timeout: 20000, windowsHide: true });
}
const prompt = (extra = {}) => ({ session_id: SID, hook_event_name: "UserPromptSubmit", prompt: "hi", ...extra });
const stop = (extra = {}) => ({ session_id: SID, hook_event_name: "Stop", stop_hook_active: false, ...extra });
const setConfig = (h, cfg) => writeFileSync(join(h, "config.json"), JSON.stringify(cfg));
const auto = (minutes) => ({ mode: "auto", auto_after_minutes: minutes });
const onRequest = () => ({ mode: "on-request", auto_after_minutes: 2 });
const sessionFiles = (h) => (existsSync(join(h, "sessions")) ? readdirSync(join(h, "sessions")).sort() : []);

const base = { cfg: { mode: "auto", auto_after_minutes: 2 }, sessionId: SID, retry: false, marker: false, lang: "en" };

test("decideStop: on-request never blocks", () => {
  const r = decideStop({ ...base, cfg: { mode: "on-request", auto_after_minutes: 2 }, startedAt: 0, now: 99 * MIN });
  assert.deepEqual(r, { block: false });
});

test("decideStop: auto blocks only after the threshold", () => {
  assert.equal(decideStop({ ...base, startedAt: 0, now: 1 * MIN }).block, false);
  const r = decideStop({ ...base, startedAt: 0, now: 3 * MIN });
  assert.equal(r.block, true);
  assert.match(r.reason, /3 min/);
  assert.equal(decideStop({ ...base, startedAt: 0, now: 2 * MIN }).block, true, "exactly at the threshold counts");
});

test("decideStop: a retry or a marker never blocks", () => {
  assert.equal(decideStop({ ...base, retry: true, startedAt: 0, now: 9 * MIN }).block, false);
  assert.equal(decideStop({ ...base, marker: true, startedAt: 0, now: 9 * MIN }).block, false);
});

test("decideStop: no start time means no block; custom and zero thresholds work", () => {
  assert.equal(decideStop({ ...base, startedAt: null, now: 9 * MIN }).block, false);
  const ten = { ...base, cfg: { mode: "auto", auto_after_minutes: 10 } };
  assert.equal(decideStop({ ...ten, startedAt: 0, now: 9 * MIN }).block, false);
  assert.equal(decideStop({ ...ten, startedAt: 0, now: 10 * MIN }).block, true);
  const zero = { ...base, cfg: { mode: "auto", auto_after_minutes: 0 } };
  assert.equal(decideStop({ ...zero, startedAt: 5, now: 5 }).block, true);
});

test("decideStop: the reason asks for the result first, in under 80 words", () => {
  const r = decideStop({ ...base, startedAt: 0, now: 3 * MIN });
  assert.equal(r.reason, t("en", "hook_reason", { minutes: 3 }));
  assert.match(r.reason, /voice-recap/);
  assert.match(r.reason, /80 words/);
  assert.match(r.reason, /failed/);
});

test("the hook reason tells the agent to speak with --auto, in en and pt", () => {
  for (const lang of ["en", "pt", "pt-BR"]) {
    assert.match(t(lang, "hook_reason", { minutes: 3 }), /speak --auto/, lang);
  }
  const r = decideStop({ ...base, startedAt: 0, now: 3 * MIN, lang: "pt-BR" });
  assert.match(r.reason, /speak --auto/);
});

test("hook prompt writes the start time only in auto mode", () => {
  const h = tmpHome("hook");
  setConfig(h, onRequest());
  assert.equal(runHook(h, "prompt", prompt()).status, 0);
  assert.deepEqual(sessionFiles(h), [], "on-request: zero writes");
  setConfig(h, auto(2));
  const r = runHook(h, "prompt", prompt());
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  assert.deepEqual(sessionFiles(h), [`${SID}.json`]);
  cleanup(h);
});

test("no config.json at all: the prompt hook writes the start time and the stop hook blocks after 2 minutes", () => {
  const h = tmpHome("hook");
  assert.equal(existsSync(join(h, "config.json")), false);
  assert.equal(runHook(h, "prompt", prompt()).status, 0);
  assert.deepEqual(sessionFiles(h), [`${SID}.json`], "auto is the default: the start time is saved");
  assert.equal(runHook(h, "stop", stop()).stdout, "", "a short task is not asked for a recap");
  runHook(h, "prompt", prompt());
  writeFileSync(join(h, "sessions", `${SID}.json`), JSON.stringify({ started: Date.now() - 3 * MIN }));
  const r = runHook(h, "stop", stop());
  assert.equal(JSON.parse(r.stdout).decision, "block");
  assert.match(JSON.parse(r.stdout).reason, /3 min/);
  cleanup(h);
});

test("a saved on-request mode keeps both hooks silent even after a long task", () => {
  const h = tmpHome("hook");
  setConfig(h, onRequest());
  runHook(h, "prompt", prompt());
  mkdirSync(join(h, "sessions"));
  writeFileSync(join(h, "sessions", `${SID}.json`), JSON.stringify({ started: Date.now() - 9 * MIN }));
  assert.equal(runHook(h, "stop", stop()).stdout, "");
  cleanup(h);
});

test("full chain: long task is blocked once, then allowed to stop", () => {
  const h = tmpHome("hook");
  setConfig(h, auto(0));
  runHook(h, "prompt", prompt());
  const first = runHook(h, "stop", stop());
  assert.equal(first.status, 0);
  const out = JSON.parse(first.stdout);
  assert.equal(out.decision, "block");
  assert.match(out.reason, /voice-recap/);
  assert.ok(sessionFiles(h).includes(`${SID}.marker`));
  const second = runHook(h, "stop", stop({ stop_hook_active: true }));
  assert.equal(second.status, 0);
  assert.equal(second.stdout, "", "no loop");
  assert.deepEqual(sessionFiles(h), [], "state removed");
  cleanup(h);
});

test("a marker alone stops the loop even if stop_hook_active is missing", () => {
  const h = tmpHome("hook");
  setConfig(h, auto(0));
  runHook(h, "prompt", prompt());
  runHook(h, "stop", { session_id: SID, hook_event_name: "Stop" });
  const again = runHook(h, "stop", { session_id: SID, hook_event_name: "Stop" });
  assert.equal(again.stdout, "");
  assert.deepEqual(sessionFiles(h), []);
  cleanup(h);
});

test("a new prompt clears an old marker, so the next long task is asked again", () => {
  const h = tmpHome("hook");
  setConfig(h, auto(0));
  runHook(h, "prompt", prompt());
  assert.ok(runHook(h, "stop", stop()).stdout.includes("block"));
  runHook(h, "prompt", prompt());
  assert.ok(runHook(h, "stop", stop()).stdout.includes("block"));
  cleanup(h);
});

test("short task: silent and the start time is removed", () => {
  const h = tmpHome("hook");
  setConfig(h, auto(5));
  runHook(h, "prompt", prompt());
  const r = runHook(h, "stop", stop());
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  assert.deepEqual(sessionFiles(h), []);
  cleanup(h);
});

test("elapsed minutes come from the saved start time", () => {
  const h = tmpHome("hook");
  setConfig(h, auto(2));
  mkdirSync(join(h, "sessions"));
  writeFileSync(join(h, "sessions", `${SID}.json`), JSON.stringify({ started: Date.now() - 3 * MIN }));
  const r = runHook(h, "stop", stop());
  assert.match(JSON.parse(r.stdout).reason, /3 min/);
  cleanup(h);
});

test("stop with no start time is silent", () => {
  const h = tmpHome("hook");
  setConfig(h, auto(0));
  const r = runHook(h, "stop", stop());
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  cleanup(h);
});

test("VOICE_RECAP_HOME pointing at a file: both hooks exit 0 and print nothing", () => {
  const h = tmpHome("hook");
  const file = join(h, "not-a-folder");
  writeFileSync(file, "x");
  for (const [kind, ev] of [["prompt", prompt()], ["stop", stop()]]) {
    const r = runHook(file, kind, ev);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
  }
  cleanup(h);
});

test("sessions folder that cannot be written: exit 0, nothing printed", () => {
  const h = tmpHome("hook");
  setConfig(h, auto(0));
  writeFileSync(join(h, "sessions"), "a file where the folder should be");
  for (const [kind, ev] of [["prompt", prompt()], ["stop", stop()]]) {
    const r = runHook(h, kind, ev);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
  }
  cleanup(h);
});

test("corrupt config.json: exit 0, nothing printed", () => {
  const h = tmpHome("hook");
  writeFileSync(join(h, "config.json"), "{ not json");
  runHook(h, "prompt", prompt());
  const r = runHook(h, "stop", stop());
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  cleanup(h);
});

test("bad stdin or a hostile session id: exit 0, nothing printed, nothing written outside", () => {
  const h = tmpHome("hook");
  setConfig(h, auto(0));
  for (const input of ["", "not json", "[]", "null", JSON.stringify({ hook_event_name: "Stop" }),
    JSON.stringify({ session_id: "../../evil", hook_event_name: "Stop" }),
    JSON.stringify({ session_id: 42 })]) {
    for (const kind of ["prompt", "stop"]) {
      const r = runHook(h, kind, input);
      assert.equal(r.status, 0);
      assert.equal(r.stdout, "");
    }
  }
  assert.deepEqual(readdirSync(h), ["config.json"], "no sessions folder, no stray files");
  cleanup(h);
});

test("unknown hook kind exits 0 silently", () => {
  const h = tmpHome("hook");
  const r = runHook(h, "bogus", prompt());
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  cleanup(h);
});

test("sessions older than 24 h are deleted when a new prompt arrives", () => {
  const h = tmpHome("hook");
  setConfig(h, auto(2));
  mkdirSync(join(h, "sessions"));
  const old = join(h, "sessions", "old-session.json");
  writeFileSync(old, JSON.stringify({ started: 1 }));
  const long = new Date(Date.now() - 25 * 3600 * 1000);
  utimesSync(old, long, long);
  runHook(h, "prompt", prompt());
  assert.deepEqual(sessionFiles(h), [`${SID}.json`]);
  cleanup(h);
});

test("cleanup of old start times: only plain files, a link is never followed", () => {
  const h = tmpHome("hook");
  setConfig(h, auto(2));
  const dir = join(h, "sessions");
  mkdirSync(dir);
  const outside = join(h, "outside.txt");
  writeFileSync(outside, "keep me");
  const long = new Date(Date.now() - 25 * 3600 * 1000);
  utimesSync(outside, long, long);
  let linked = true;
  try { symlinkSync(outside, join(dir, "link.json")); } catch { linked = false; }
  const fresh = join(dir, "fresh-session.json");
  writeFileSync(fresh, JSON.stringify({ started: Date.now() }));
  runHook(h, "prompt", prompt());
  assert.ok(existsSync(outside), "the target of a link is never touched");
  assert.ok(existsSync(fresh), "a recent file stays");
  if (linked) assert.ok(readdirSync(dir).includes("link.json"), "the link itself is not followed to decide its age");
  cleanup(h);
});

test("the same hooks work through the CLI: voice-recap hook prompt|stop", () => {
  const h = tmpHome("hook");
  setConfig(h, auto(0));
  assert.equal(runHook(h, "prompt", prompt(), CLI).status, 0);
  const r = runHook(h, "stop", stop(), CLI);
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).decision, "block");
  cleanup(h);
});

// A session nobody watches (claude -p, scripts) must never be asked for a spoken recap.
for (const [label, env] of [
  ["Claude Code says nobody is attending (CLAUDE_CODE_SESSION_ATTENDED=0)", { CLAUDE_CODE_SESSION_ATTENDED: "0" }],
  ["VOICE_RECAP_DISABLE=1", { VOICE_RECAP_DISABLE: "1" }],
]) {
  test(`hooks stay silent and write nothing: ${label}`, () => {
    const h = tmpHome("hook");
    setConfig(h, auto(0));
    const p = runHook(h, "prompt", prompt(), HOOK, env);
    assert.equal(p.status, 0);
    assert.deepEqual(sessionFiles(h), []);
    mkdirSync(join(h, "sessions"));
    writeFileSync(join(h, "sessions", `${SID}.json`), JSON.stringify({ started: Date.now() - 9 * MIN }));
    const s = runHook(h, "stop", stop(), HOOK, env);
    assert.equal(s.status, 0);
    assert.equal(s.stdout, "");
    cleanup(h);
  });
}

// Apps that run Claude Code through the SDK with a person watching (Orca): ATTENDED=0 but the entrypoint
// is in `apps`. In process, so the setting comes from the config file in a temp home.
function stopInApp(cfg, env) {
  const h = tmpHome("hook");
  try {
    return withEnv({ VOICE_RECAP_HOME: h }, () => {
      setConfig(h, { mode: "auto", auto_after_minutes: 2, ...cfg });
      const t0 = 1_800_000_000_000;
      handleHook("prompt", JSON.stringify(prompt()), t0, env);
      return handleHook("stop", JSON.stringify(stop()), t0 + 3 * MIN, env);
    });
  } finally { cleanup(h); }
}
const ORCA = { CLAUDE_CODE_SESSION_ATTENDED: "0", CLAUDE_CODE_ENTRYPOINT: "orca" };

test("apps: ATTENDED=0 with the orca entrypoint speaks by default (no apps in the config)", () => {
  assert.equal(JSON.parse(stopInApp({}, ORCA)).decision, "block");
});

test("apps: a config saved with apps [orca] speaks, and the entrypoint is compared in lowercase", () => {
  assert.equal(JSON.parse(stopInApp({ apps: ["orca"] }, ORCA)).decision, "block");
  assert.equal(JSON.parse(stopInApp({ apps: ["orca"] }, { ...ORCA, CLAUDE_CODE_ENTRYPOINT: "Orca" })).decision, "block");
});

test("apps: an empty list (config set apps none) keeps ATTENDED=0 silent, even for orca", () => {
  assert.equal(stopInApp({ apps: [] }, ORCA), "");
});

test("apps: VOICE_RECAP_DISABLE=1 always wins, even for orca", () => {
  assert.equal(stopInApp({ apps: ["orca"] }, { ...ORCA, VOICE_RECAP_DISABLE: "1" }), "");
});

test("apps: another entrypoint (sdk-ts, sdk-cli) or none stays silent under ATTENDED=0", () => {
  assert.equal(stopInApp({ apps: ["orca"] }, { ...ORCA, CLAUDE_CODE_ENTRYPOINT: "sdk-ts" }), "");
  assert.equal(stopInApp({ apps: ["orca"] }, { CLAUDE_CODE_SESSION_ATTENDED: "0" }), "");
  assert.equal(stopInApp({ apps: ["orca"] }, { ...ORCA, CLAUDE_CODE_ENTRYPOINT: "" }), "");
});

test("apps: the list is not read unless ATTENDED=0 (nothing changes for everyone else)", () => {
  let reads = 0;
  const apps = () => { reads++; return ["orca"]; };
  assert.equal(isUnattended({ CLAUDE_CODE_ENTRYPOINT: "orca" }, apps), false);
  assert.equal(isUnattended({ CLAUDE_CODE_SESSION_ATTENDED: "1", CLAUDE_CODE_ENTRYPOINT: "orca" }, apps), false);
  assert.equal(isUnattended({ VOICE_RECAP_DISABLE: "1", CLAUDE_CODE_ENTRYPOINT: "orca" }, apps), true);
  assert.equal(reads, 0);
  assert.equal(isUnattended(ORCA, apps), false);
  assert.equal(reads, 1);
});

test("apps: a broken or unreadable config never breaks the hook (defaults apply; the failsafe stays)", () => {
  const h = tmpHome("hook");
  try {
    writeFileSync(join(h, "config.json"), "{ not json");
    for (const kind of ["prompt", "stop"]) {
      const r = runHook(h, kind, kind === "prompt" ? prompt() : stop(), HOOK, ORCA);
      assert.equal(r.status, 0);
      assert.equal(r.stdout, "");
    }
    const file = join(h, "afile");
    writeFileSync(file, "x");
    const r = runHook(file, "stop", stop(), HOOK, ORCA);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
  } finally { cleanup(h); }
});

test("apps: through the real hook process, orca speaks and an empty apps list does not", () => {
  const h = tmpHome("hook");
  try {
    setConfig(h, { ...auto(0), apps: ["orca"] });
    runHook(h, "prompt", prompt(), HOOK, ORCA);
    assert.equal(JSON.parse(runHook(h, "stop", stop(), HOOK, ORCA).stdout).decision, "block");
    setConfig(h, { ...auto(0), apps: [] });
    const r = runHook(h, "prompt", prompt(), HOOK, ORCA);
    assert.equal(r.status, 0);
    assert.equal(runHook(h, "stop", stop(), HOOK, ORCA).stdout, "");
  } finally { cleanup(h); }
});

test("an attended session (CLAUDE_CODE_SESSION_ATTENDED=1) and VOICE_RECAP_DISABLE=0 still work", () => {
  const h = tmpHome("hook");
  setConfig(h, auto(0));
  const env = { CLAUDE_CODE_SESSION_ATTENDED: "1", VOICE_RECAP_DISABLE: "0" };
  runHook(h, "prompt", prompt(), HOOK, env);
  assert.ok(runHook(h, "stop", stop(), HOOK, env).stdout.includes("block"));
  cleanup(h);
});

test("decideStop: a speech after the request started means no recap is asked for", () => {
  const started = { ...base, startedAt: 0, now: 3 * MIN };
  assert.equal(decideStop({ ...started, spokeAt: 1 * MIN }).block, false);
  assert.equal(decideStop({ ...started, spokeAt: 0 }).block, false, "at the very start counts");
  assert.equal(decideStop({ ...started, spokeAt: -1 }).block, true, "before the start does not");
  assert.equal(decideStop({ ...started, spokeAt: null }).block, true);
  assert.equal(decideStop({ ...started, spokeAt: NaN }).block, true);
});

// In-process, with injected times: the home folder comes from VOICE_RECAP_HOME.
function stopAfterLongTask(spoke) {
  const h = tmpHome("hook");
  try {
    return withEnv({ VOICE_RECAP_HOME: h }, () => {
      setConfig(h, auto(2));
      const t0 = 1_800_000_000_000;
      assert.equal(handleHook("prompt", JSON.stringify(prompt()), t0, {}), "");
      if (spoke !== undefined) writeFileSync(join(h, "spoke.json"), typeof spoke === "string" ? spoke : JSON.stringify({ at: t0 + spoke }));
      return handleHook("stop", JSON.stringify(stop()), t0 + 3 * MIN, {});
    });
  } finally { cleanup(h); }
}

test("stop hook stays quiet when something spoke after the request started (a long speech)", () => {
  assert.equal(stopAfterLongTask(60000), "");
});

test("stop hook still blocks when the last speech was before the request, or there is none, or the file is unreadable", () => {
  assert.equal(JSON.parse(stopAfterLongTask(-60000)).decision, "block");
  assert.equal(JSON.parse(stopAfterLongTask(undefined)).decision, "block");
  assert.equal(JSON.parse(stopAfterLongTask("not json {")).decision, "block");
  assert.equal(JSON.parse(stopAfterLongTask(JSON.stringify({ at: "yesterday" }))).decision, "block");
});
