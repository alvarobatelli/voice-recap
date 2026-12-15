import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { t } from "../skills/voice-recap/scripts/lib/i18n.mjs";
import { tmpHome, cleanup, cleanEnv } from "./helpers.mjs";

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
