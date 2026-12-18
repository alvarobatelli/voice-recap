import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run as runCli } from "../skills/voice-recap/scripts/lib/cli.mjs";
import { t } from "../skills/voice-recap/scripts/lib/i18n.mjs";
import { splitGrowing } from "../skills/voice-recap/scripts/lib/split.mjs";
import { PROVIDERS } from "../skills/voice-recap/scripts/providers/index.mjs";
import { fakeFetch, json, status } from "./fake-fetch.mjs";
import { tmpHome, cleanup, cleanEnv, withEnv, NO_KEYS } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("./cli-entry.mjs", import.meta.url));

function run(home, args, { input = "", env = {} } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    env: cleanEnv(home, env), input, encoding: "utf8", timeout: 20000,
  });
}

test("config set speed 3 exits 1 with the config_invalid message", () => {
  const h = tmpHome();
  const r = run(h, ["config", "set", "speed", "3"]);
  assert.equal(r.status, 1);
  assert.equal(r.stderr.trim(), t("en", "config_invalid", { detail: "speed must be between 0.5 and 2.0" }));
  assert.equal(existsSync(join(h, "config.json")), false, "nothing was saved");
  cleanup(h);
});

test("config set / show round trip", () => {
  const h = tmpHome();
  assert.equal(run(h, ["config", "set", "mode", "auto"]).status, 0);
  assert.equal(run(h, ["config", "set", "auto_after_minutes", "5"]).status, 0);
  assert.equal(run(h, ["config", "set", "voices.gemini.pt", "Kore"]).status, 0);
  const r = run(h, ["config", "show"]);
  assert.match(r.stdout, /mode: auto/);
  assert.match(r.stdout, /auto_after_minutes: 5/);
  assert.match(r.stdout, /"Kore"/);
  assert.match(r.stdout, /speed is used by: system/);
  cleanup(h);
});

test("config set apps: shows orca by default, saves none and a list, refuses a bad name", () => {
  const h = tmpHome();
  assert.match(run(h, ["config", "show"]).stdout, /^apps: orca$/m);
  const off = run(h, ["config", "set", "apps", "none"]);
  assert.equal(off.status, 0);
  assert.equal(off.stdout.trim(), t("en", "config_apps_none"));
  assert.match(run(h, ["config", "show"]).stdout, /^apps: none$/m);
  assert.equal(run(h, ["config", "set", "apps", "orca,,x"]).status, 1, "an empty name between commas is refused");
  const ok = run(h, ["config", "set", "apps", "orca,", "other-app"]);
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout.trim(), t("en", "config_apps_saved", { apps: "orca, other-app" }));
  assert.match(run(h, ["config", "show"]).stdout, /^apps: orca, other-app$/m);
  const bad = run(h, ["config", "set", "apps", "Orca"]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /lowercase/);
  cleanup(h);
});

test("config show never prints a key, only configured / missing", () => {
  const h = tmpHome();
  writeFileSync(join(h, "keys.env"), "XAI_API_KEY=test-key-123\n");
  const r = run(h, ["config", "show"], { env: { GEMINI_API_KEY: "test-key-456" } });
  assert.equal(r.status, 0);
  assert.ok(!r.stdout.includes("test-key-123") && !r.stdout.includes("test-key-456"));
  assert.match(r.stdout, /xai: configured/);
  assert.match(r.stdout, /gemini: configured/);
  assert.match(r.stdout, /minimax: missing/);
  cleanup(h);
});

test("speak with the fake provider: one result line, a WAV is saved, nothing is played", () => {
  const h = tmpHome();
  const env = {};
  const r = run(h, ["speak", "--lang", "pt-BR"], { input: "Concluído. Tudo certo.", env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Falei 22 caracteres com system/);
  assert.equal(readdirSync(join(h, "recaps")).filter((f) => f.endsWith(".wav")).length, 1);
  assert.equal(existsSync(join(h, "playing.json")), false);
  cleanup(h);
});

test("speak --auto is accepted, plays, and writes no spoke.json; plain speak writes it", () => {
  const h = tmpHome();
  const a = run(h, ["speak", "--auto", "--lang", "en"], { input: "Done." });
  assert.equal(a.status, 0, a.stderr);
  assert.match(a.stdout, /Spoke 5 characters/);
  assert.equal(readdirSync(join(h, "recaps")).filter((f) => f.endsWith(".wav")).length, 1);
  assert.equal(existsSync(join(h, "spoke.json")), false);
  const b = run(h, ["speak", "--lang", "en"], { input: "Done." });
  assert.equal(b.status, 0, b.stderr);
  assert.equal(existsSync(join(h, "spoke.json")), true);
  cleanup(h);
});

test("--auto is only for speak, and takes no value", () => {
  const h = tmpHome();
  const t1 = run(h, ["test", "--auto"]);
  assert.equal(t1.status, 1);
  assert.match(t1.stderr, /--auto/);
  const s = run(h, ["speak", "--auto", "--lang", "en"], { input: "Done." });
  assert.equal(s.status, 0, s.stderr);
  cleanup(h);
});

test("speak with empty stdin fails with empty_text; unknown command prints usage", () => {
  const h = tmpHome();
  const r = run(h, ["speak"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /nothing to say/i);
  const u = run(h, ["wat"]);
  assert.equal(u.status, 1);
  assert.match(u.stderr, /Usage/);
  cleanup(h);
});

test("an unconfigured provider falls back to the system voice with the reason", () => {
  const h = tmpHome();
  assert.equal(run(h, ["config", "set", "provider", "xai"]).status, 0);
  const r = run(h, ["speak", "--lang", "en"], { input: "Done." });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(t("en", "no_key", { provider: "xai" })));
  cleanup(h);
});

test("speak --provider applies to that one recap only and saves nothing", () => {
  const h = tmpHome();
  const r = run(h, ["speak", "--provider", "minimax", "--lang", "en"], { input: "Done." });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(t("en", "no_key", { provider: "minimax" })), "the flag was honored: minimax was tried");
  assert.equal(existsSync(join(h, "config.json")), false, "the config was not touched");
  cleanup(h);
});

test("speak --voice is used for that recap only", () => {
  const h = tmpHome();
  const r = run(h, ["speak", "--voice", "fake-en", "--lang", "en"], { input: "Done." });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /voice: fake-en/);
  assert.equal(existsSync(join(h, "config.json")), false);
  cleanup(h);
});

test("an unknown provider is refused with the list of providers", () => {
  const h = tmpHome();
  for (const cmd of ["speak", "test"]) {
    const r = run(h, [cmd, "--provider", "nope"], { input: "Done." });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /nope/);
    assert.match(r.stderr, /minimax/);
  }
  cleanup(h);
});

test("unknown or incomplete options are refused, never ignored", () => {
  const h = tmpHome();
  const env = {};
  for (const args of [["stop", "--x"], ["config", "show", "--foo", "1"], ["voices", "--bar", "1"], ["speak", "--lang"], ["speak", "--colour", "red"], ["key", "xai", "--what", "1"]]) {
    const r = run(h, args, { input: "Done.", env });
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.stderr, /--/, args.join(" "));
  }
  cleanup(h);
});

test("config set keeps a value that starts with dashes", () => {
  const h = tmpHome();
  assert.equal(run(h, ["config", "set", "style", "--calm and warm"]).status, 0);
  assert.match(run(h, ["config", "show"]).stdout, /style: --calm and warm/);
  cleanup(h);
});

test("stop with nothing playing, and voices with the fake provider", () => {
  const h = tmpHome();
  assert.equal(run(h, ["stop"]).stdout.trim(), t("en", "nothing_playing"));
  const v = run(h, ["voices", "--lang", "pt-BR"]);
  assert.equal(v.status, 0, v.stderr);
  assert.match(v.stdout.split("\n")[0], /^fake-pt\t/);
  cleanup(h);
});

test("voices for a service without a key names that service, not the saved one", () => {
  const h = tmpHome();
  const r = run(h, ["voices", "--provider", "minimax"]);
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes(t("en", "no_key", { provider: "minimax" })), r.stderr);
  assert.ok(!r.stderr.includes("system"));
  cleanup(h);
});

test("config show says where each key comes from, and the key file wins over the environment", () => {
  const h = tmpHome();
  writeFileSync(join(h, "keys.env"), "XAI_API_KEY=test-key-123\n");
  const r = run(h, ["config", "show"], { env: { XAI_API_KEY: "test-key-789", GEMINI_API_KEY: "test-key-456" } });
  assert.match(r.stdout, /xai: configured \(key file\)/);
  assert.match(r.stdout, /gemini: configured \(environment\) \(experimental\)/);
  assert.match(r.stdout, /minimax: missing/);
  assert.ok(!/test-key-/.test(r.stdout));
  cleanup(h);
});

test("without a sound player the first line does not claim the recap was spoken", () => {
  const h = tmpHome();
  const r = run(h, ["speak", "--lang", "en"], { input: "Done.", env: { VR_TEST_PLAYER: "none" } });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");
  assert.equal(lines[0], t("en", "not_played", { chars: 5, provider: "system", voice: "fake-en" }));
  assert.ok(!/^Spoke/.test(lines[0]));
  assert.ok(lines.some((l) => l.includes("sound")), "the no_player note follows");
  cleanup(h);
});

test("a broken config.json is announced when speaking and in config show", () => {
  const h = tmpHome();
  writeFileSync(join(h, "config.json"), "{ not json");
  const spoke = run(h, ["speak", "--lang", "en"], { input: "Done." });
  assert.equal(spoke.status, 0, spoke.stderr);
  assert.ok(spoke.stdout.includes(t("en", "config_broken")));
  assert.ok(run(h, ["config", "show"]).stdout.includes(t("en", "config_broken")));
  cleanup(h);
});

test("repeat command: plays the last audio again; a new folder has nothing to repeat", () => {
  const h = tmpHome();
  const none = run(h, ["repeat"]);
  assert.equal(none.status, 0, none.stderr);
  assert.equal(none.stdout.trim(), t("en", "nothing_to_repeat"));
  assert.equal(run(h, ["speak", "--lang", "en"], { input: "Done." }).status, 0);
  const r = run(h, ["repeat"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), t("en", "repeated"));
  const bad = run(h, ["repeat", "--x", "1"]);
  assert.equal(bad.status, 1, "repeat takes no options");
  cleanup(h);
});

test("repeat without a sound player says where the recording is", () => {
  const h = tmpHome();
  run(h, ["speak", "--lang", "en"], { input: "Done." });
  const r = run(h, ["repeat"], { env: { VR_TEST_PLAYER: "none" } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(".wav"), r.stdout);
  assert.ok(r.stdout.includes("sound"));
  assert.ok(!r.stdout.includes(t("en", "repeated")));
  cleanup(h);
});

// ---- local voices ----

const NO_LOCAL_KEY = { LOCAL_TTS_API_KEY: "" };

test("config show lists the local block without the command", () => {
  const h = tmpHome();
  const secretPath = join(h, "my-private-adapter.py");
  writeFileSync(join(h, "config.json"), JSON.stringify({ local: { command: [process.execPath, secretPath] } }));
  let r = run(h, ["config", "show"], { env: NO_LOCAL_KEY });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /local\.url: http:\/\/127\.0\.0\.1:8880\/v1/);
  assert.match(r.stdout, /local\.model: kokoro/);
  assert.match(r.stdout, /local\.command: configured/);
  assert.ok(!r.stdout.includes("my-private-adapter") && !r.stdout.includes(process.execPath), "the command itself is never printed");
  assert.match(r.stdout, /local-server: optional \(LOCAL_TTS_API_KEY\) not set/);
  r = run(h, ["config", "show"], { env: { LOCAL_TTS_API_KEY: "test-key-local-1" } });
  assert.match(r.stdout, /local-server: optional \(LOCAL_TTS_API_KEY\) configured/);
  assert.ok(!r.stdout.includes("test-key-local-1"));
  cleanup(h);
  const h2 = tmpHome();
  assert.match(run(h2, ["config", "show"], { env: NO_LOCAL_KEY }).stdout, /local\.command: not configured/);
  cleanup(h2);
});

test("local providers are never missing keys", () => {
  const h = tmpHome();
  const r = run(h, ["config", "show"], { env: NO_LOCAL_KEY });
  assert.doesNotMatch(r.stdout, /local-server: missing|local-command: missing/);
  assert.doesNotMatch(r.stdout, /local-command:/, "local-command has no key line at all");
  assert.match(r.stdout, /minimax: missing/, "online services still say missing");
  cleanup(h);
});

test("key for a local provider says no key is needed", () => {
  const h = tmpHome();
  for (const p of ["local-server", "local-command"]) {
    const r = run(h, ["key", p]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), t("en", "local_no_key"));
    assert.equal(existsSync(join(h, "keys.env")), false, "no key file was opened");
  }
  cleanup(h);
});

test("config set refuses a remote local.url and the command", () => {
  const h = tmpHome();
  let r = run(h, ["config", "set", "local.url", "http://192.168.1.9:8880/v1"]);
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes("127.0.0.1, localhost or [::1]"), r.stderr);
  r = run(h, ["config", "set", "local.command", "python x.py"]);
  assert.equal(r.status, 1);
  assert.equal(r.stderr.trim(), t("en", "local_command_by_hand"));
  assert.equal(run(h, ["config", "set", "local.url", "http://localhost:9000/v1"]).status, 0);
  assert.equal(run(h, ["config", "set", "provider", "local-server"]).status, 0);
  assert.match(run(h, ["config", "show"], { env: NO_LOCAL_KEY }).stdout, /provider: local-server/);
  cleanup(h);
});

// In-process: a fake fetch is handed in, and what the program prints is captured.
async function inProcess(h, argv, fetch) {
  const outs = [], errs = [];
  const w = process.stdout.write, ew = process.stderr.write, code0 = process.exitCode;
  process.stdout.write = (c) => { outs.push(String(c)); return true; };
  process.stderr.write = (c) => { errs.push(String(c)); return true; };
  let code;
  try {
    await withEnv({ ...NO_KEYS, VOICE_RECAP_HOME: h, LOCAL_TTS_API_KEY: undefined }, () => runCli(argv, { providers: PROVIDERS, play: async () => ({ pid: 0 }), fetch }));
    code = process.exitCode ?? 0;
  } finally {
    process.stdout.write = w; process.stderr.write = ew; process.exitCode = code0;
  }
  return { out: outs.join(""), err: errs.join(""), code };
}

test("voices for local-server needs no key", async () => {
  const h = tmpHome();
  writeFileSync(join(h, "config.json"), JSON.stringify({ provider: "local-server", local: { url: "http://127.0.0.1:8880/v1" } }));
  const f = fakeFetch(() => json({ voices: [{ id: "af_heart" }, { id: "pf_dora" }, { id: "pm_alex" }] }));
  const r = await inProcess(h, ["voices", "--lang", "pt-BR"], f);
  assert.equal(r.code, 0, r.err);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, "http://127.0.0.1:8880/v1/audio/voices");
  assert.equal(f.calls[0].headers.authorization, undefined);
  assert.deepEqual(r.out.trim().split("\n").map((l) => l.split("\t")[0]), ["pf_dora", "pm_alex", "af_heart"], "the language of the voices comes first");
  assert.doesNotMatch(r.err, /key/i);
  cleanup(h);
});

test("voices for local-command is an empty list, not a missing key", async () => {
  const h = tmpHome();
  const r = await inProcess(h, ["voices", "--provider", "local-command", "--lang", "pt-BR"], fakeFetch(() => assert.fail("no network")));
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.trim(), t("pt-BR", "voices_none", { lang: "pt-BR" }));
  cleanup(h);
});

test("detect-local found", async () => {
  const h = tmpHome();
  const f = fakeFetch(() => json({ voices: [{ id: "a" }, { id: "b" }] }));
  const r = await inProcess(h, ["config", "detect-local"], f);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.trim(), t("en", "detect_found", { url: "http://127.0.0.1:8880/v1", count: 2 }));
  cleanup(h);
});

test("detect-local none", async () => {
  const h = tmpHome();
  const r = await inProcess(h, ["config", "detect-local"], fakeFetch(() => status(404)));
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.trim(), t("en", "detect_none"));
  cleanup(h);
});

test("detect-local saves nothing", async () => {
  const h = tmpHome();
  await inProcess(h, ["config", "detect-local"], fakeFetch(() => json({ voices: [{ id: "a" }] })));
  assert.equal(existsSync(join(h, "config.json")), false);
  assert.deepEqual(readdirSync(h), []);
  cleanup(h);
});

// ---- a long text with a local voice starts speaking early ----

const STREAM_ENV = { VR_TEST_STREAM: "1", LOCAL_TTS_API_KEY: "" };
const longText = Array.from({ length: 12 }, (_, i) => `Sentence number ${i} ${"x".repeat(80)}.`).join(" ");

test("speak prints started_streaming for a long local text, and played for a short one", () => {
  const h = tmpHome();
  writeFileSync(join(h, "config.json"), JSON.stringify({ provider: "local-server" }));
  const long = run(h, ["speak", "--lang", "en"], { input: longText, env: STREAM_ENV });
  assert.equal(long.status, 0, long.stderr);
  const parts = splitGrowing(longText).length;
  assert.ok(parts > 1);
  assert.equal(long.stdout.split("\n")[0], t("en", "started_streaming", { chars: longText.length, provider: "local-server", voice: "default", parts }));
  assert.equal(JSON.parse(readFileSync(join(h, "recaps", "last.json"), "utf8")).inProgress, true);
  const short = run(h, ["speak", "--lang", "en"], { input: "Done. All good.", env: STREAM_ENV });
  assert.equal(short.status, 0, short.stderr);
  assert.equal(short.stdout.split("\n")[0], t("en", "played", { chars: 15, provider: "local-server", voice: "default" }));
  cleanup(h);
});

test("repeat prints still_speaking during a stream, and plays after it is over", () => {
  const h = tmpHome();
  writeFileSync(join(h, "config.json"), JSON.stringify({ provider: "local-server" }));
  assert.equal(run(h, ["speak", "--lang", "en"], { input: longText, env: STREAM_ENV }).status, 0);
  const during = run(h, ["repeat"], { env: STREAM_ENV });
  assert.equal(during.status, 0, during.stderr);
  assert.equal(during.stdout.trim(), t("en", "still_speaking"));
  // the same speech after the runner is gone (the fake looks for pid 7 only): "stop" ended it
  const last = JSON.parse(readFileSync(join(h, "recaps", "last.json"), "utf8"));
  writeFileSync(join(h, "recaps", "last.json"), JSON.stringify({ ...last, runner: { pid: 8, started: 1000 } }));
  writeFileSync(join(h, "recaps", "stream-note.json"), JSON.stringify({ part: 2, parts: 4, detail: "the local server did not answer" }));
  const after = run(h, ["repeat"], { env: STREAM_ENV });
  assert.equal(after.status, 0, after.stderr);
  assert.deepEqual(after.stdout.trim().split("\n"), [t("en", "repeated"), t("en", "stream_stopped", { part: 2, parts: 4, detail: "the local server did not answer" })]);
  cleanup(h);
});
