import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  home, loadConfig, saveConfig, setField, getKey, ConfigError, DEFAULTS, KEY_ENV,
  parseKeysEnv, readKeysFile, ensureHome, DEFAULT_LOCAL, LOCAL_PROVIDERS, PROVIDER_IDS, isLoopbackUrl,
} from "../skills/voice-recap/scripts/lib/config.mjs";
import { tmpHome, cleanup, withEnv, NO_KEYS } from "./helpers.mjs";

test("loadConfig without a file returns the defaults", () => {
  const h = tmpHome();
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const cfg = loadConfig();
    assert.deepEqual({ ...cfg }, { ...DEFAULTS });
    assert.equal(cfg.broken, undefined);
    assert.equal(cfg.mode, "auto");
    assert.equal(cfg.auto_after_minutes, 2);
    assert.equal(cfg.provider, "system");
  });
  cleanup(h);
});

test("the default mode is auto after 2 minutes", () => {
  assert.equal(DEFAULTS.mode, "auto");
  assert.equal(DEFAULTS.auto_after_minutes, 2);
});

test("a saved config with mode on-request still loads as on-request (no migration)", () => {
  const h = tmpHome();
  writeFileSync(join(h, "config.json"), JSON.stringify({ mode: "on-request", auto_after_minutes: 2 }));
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const cfg = loadConfig();
    assert.equal(cfg.mode, "on-request");
    assert.equal(cfg.broken, undefined);
    saveConfig(setField(cfg, "provider", "xai"));
    assert.equal(loadConfig().mode, "on-request", "saveConfig keeps the saved mode");
  });
  cleanup(h);
});

test("loadConfig with broken JSON returns defaults and broken = true", () => {
  const h = tmpHome();
  writeFileSync(join(h, "config.json"), "{ not json");
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const cfg = loadConfig();
    assert.equal(cfg.broken, true);
    assert.equal(cfg.provider, "system");
  });
  cleanup(h);
});

test("loadConfig when home is a file (not a folder) returns defaults without throwing", () => {
  const h = tmpHome();
  const f = join(h, "afile");
  writeFileSync(f, "x");
  withEnv({ VOICE_RECAP_HOME: f }, () => {
    assert.equal(loadConfig().provider, "system");
  });
  cleanup(h);
});

test("setField validates ranges and values", () => {
  const cfg = { ...DEFAULTS, voices: {} };
  assert.throws(() => setField(cfg, "speed", "3"), ConfigError);
  assert.throws(() => setField(cfg, "speed", "abc"), ConfigError);
  assert.equal(setField(cfg, "speed", "1.5").speed, 1.5);
  assert.equal(setField(cfg, "mode", "auto").mode, "auto");
  assert.throws(() => setField(cfg, "mode", "sometimes"), ConfigError);
  assert.equal(setField(cfg, "auto_after_minutes", "5").auto_after_minutes, 5);
  assert.equal(setField(cfg, "auto_after_minutes", "0").auto_after_minutes, 0);
  assert.throws(() => setField(cfg, "auto_after_minutes", "-1"), ConfigError);
  assert.throws(() => setField(cfg, "auto_after_minutes", "2.5"), ConfigError);
  assert.throws(() => setField(cfg, "provider", "nope"), ConfigError);
  assert.equal(setField(cfg, "provider", "xai").provider, "xai");
  assert.throws(() => setField(cfg, "nope", "1"), ConfigError);
  assert.equal(cfg.mode, DEFAULTS.mode, "setField must not mutate its input");
});

test("setField writes nested voices.<provider>.<lang>", () => {
  const cfg = setField({ ...DEFAULTS, voices: {} }, "voices.gemini.pt", "Kore");
  assert.deepEqual(cfg.voices, { gemini: { pt: "Kore" } });
  assert.throws(() => setField(cfg, "voices.__proto__.x", "y"), ConfigError);
  assert.throws(() => setField(cfg, "voices.gemini", "Kore"), ConfigError);
});

test("saveConfig + loadConfig round trip with a space and accent in the path", () => {
  const h = tmpHome();
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const cfg = setField(loadConfig(), "voices.system.pt-BR", "Maria");
    saveConfig(cfg);
    assert.equal(existsSync(join(home(), "config.json")), true);
    assert.deepEqual(loadConfig().voices, { system: { "pt-BR": "Maria" } });
  });
  cleanup(h);
});

test("getKey reads keys.env; the key file wins over the environment and says where the key came from", () => {
  const h = tmpHome();
  mkdirSync(h, { recursive: true });
  writeFileSync(join(h, "keys.env"), "# comment\r\nXAI_API_KEY=test-key-123\r\nGEMINI_API_KEY=\r\n");
  withEnv({ ...NO_KEYS, VOICE_RECAP_HOME: h }, () => {
    assert.deepEqual(getKey("xai"), { name: "XAI_API_KEY", value: "test-key-123", source: "file" });
    assert.equal(getKey("gemini"), null, "empty value = absent");
    assert.equal(getKey("minimax"), null);
    withEnv({ XAI_API_KEY: "from-env" }, () => {
      assert.equal(getKey("xai").value, "test-key-123", "the file wins");
    });
    withEnv({ GEMINI_API_KEY: "from-env" }, () => {
      assert.deepEqual(getKey("gemini"), { name: "GEMINI_API_KEY", value: "from-env", source: "environment" });
    });
  });
  cleanup(h);
});

test("getKey for google: the file decides first, then the environment, each in name order", () => {
  const h = tmpHome();
  writeFileSync(join(h, "keys.env"), "GOOGLE_APPLICATION_CREDENTIALS=C:\\a b\\sa.json\n");
  withEnv({ ...NO_KEYS, VOICE_RECAP_HOME: h }, () => {
    assert.deepEqual(getKey("google"), { name: "GOOGLE_APPLICATION_CREDENTIALS", value: "C:\\a b\\sa.json", source: "file" });
    withEnv({ GOOGLE_API_KEY: "test-key-123" }, () => {
      assert.equal(getKey("google").name, "GOOGLE_APPLICATION_CREDENTIALS", "any value in the file beats the environment");
    });
  });
  writeFileSync(join(h, "keys.env"), "GOOGLE_API_KEY=\n");
  withEnv({ ...NO_KEYS, VOICE_RECAP_HOME: h, GOOGLE_API_KEY: "env-key" }, () => {
    assert.deepEqual(getKey("google"), { name: "GOOGLE_API_KEY", value: "env-key", source: "environment" });
  });
  assert.deepEqual(KEY_ENV.google, ["GOOGLE_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS"]);
  cleanup(h);
});

test("parseKeysEnv: a trailing # comment is not part of the key, a # glued to the value is", () => {
  const out = parseKeysEnv("XAI_API_KEY=abc123   # my key\nGEMINI_API_KEY=ab#cd\nMISTRAL_API_KEY=\"q w\" # note\nMINIMAX_API_KEY='zz'\n");
  assert.equal(out.XAI_API_KEY, "abc123");
  assert.equal(out.GEMINI_API_KEY, "ab#cd");
  assert.equal(out.MISTRAL_API_KEY, "q w");
  assert.equal(out.MINIMAX_API_KEY, "zz");
});

test("parseKeysEnv: a key pasted alone on the line below an empty NAME= is accepted", () => {
  const out = parseKeysEnv("# header\nMINIMAX_API_KEY=\n  sk-pasted-key-1  \nXAI_API_KEY=\n# a note\nGEMINI_API_KEY=\nELEVENLABS_API_KEY=real\n\nGOOGLE_API_KEY=\n\nstray\n");
  assert.equal(out.MINIMAX_API_KEY, "sk-pasted-key-1");
  assert.equal(out.XAI_API_KEY, undefined, "a comment is not a key");
  assert.equal(out.GEMINI_API_KEY, undefined, "the next line is another NAME=, not a key");
  assert.equal(out.ELEVENLABS_API_KEY, "real");
  assert.equal(out.GOOGLE_API_KEY, undefined, "only the line right below counts");
  assert.equal(Object.values(out).includes("stray"), false);
});

test("parseKeysEnv: a pasted key in capital letters is not mistaken for a NAME=", () => {
  assert.equal(parseKeysEnv("XAI_API_KEY=\nABCDEF123456==\n").XAI_API_KEY, "ABCDEF123456==");
});

test("readKeysFile tightens the file mode to 600 on Mac and Linux, never on Windows", () => {
  const h = tmpHome();
  writeFileSync(join(h, "keys.env"), "XAI_API_KEY=abc\n");
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const calls = [];
    const chmod = (f, m) => calls.push([f, m]);
    assert.equal(readKeysFile({ platform: "linux", chmod }).XAI_API_KEY, "abc");
    assert.deepEqual(calls, [[join(h, "keys.env"), 0o600]]);
    readKeysFile({ platform: "win32", chmod });
    assert.equal(calls.length, 1);
    assert.deepEqual(readKeysFile({ platform: "linux", chmod: () => { throw new Error("no"); } }), { XAI_API_KEY: "abc" }, "chmod trouble is ignored");
  });
  cleanup(h);
});

test("ensureHome creates the folder, private on Mac and Linux", () => {
  const h = join(tmpHome(), "inner");
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    assert.equal(ensureHome(), h);
    assert.equal(existsSync(h), true);
    if (process.platform !== "win32") assert.equal(statSync(h).mode & 0o777, 0o700);
  });
  cleanup(h);
});

test("loadConfig sends every invalid field back to its default", () => {
  const h = tmpHome();
  const bad = {
    mode: "sometimes", auto_after_minutes: "abc", provider: "nope", language: 42, speed: "fast", style: 7,
    keep_audio: "abc", voices: { nope: { en: "x" }, xai: { en: "ok", "bad lang!": "x", pt: "" } },
  };
  writeFileSync(join(h, "config.json"), JSON.stringify(bad));
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const cfg = loadConfig();
    for (const k of ["mode", "auto_after_minutes", "provider", "language", "speed", "style", "keep_audio"]) assert.equal(cfg[k], DEFAULTS[k], k);
    assert.deepEqual(cfg.voices, { xai: { en: "ok" } });
    assert.equal(cfg.broken, undefined, "the file was readable");
  });
  writeFileSync(join(h, "config.json"), JSON.stringify({ mode: "auto", auto_after_minutes: 7, keep_audio: 3, speed: 1.5, language: "pt-BR", provider: "minimax", style: "calm" }));
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const cfg = loadConfig();
    assert.deepEqual([cfg.mode, cfg.auto_after_minutes, cfg.keep_audio, cfg.speed, cfg.language, cfg.provider, cfg.style], ["auto", 7, 3, 1.5, "pt-BR", "minimax", "calm"]);
  });
  cleanup(h);
});

const ABS = process.execPath;
const writeCfg = (h, obj) => writeFileSync(join(h, "config.json"), JSON.stringify(obj));

test("local defaults are filled on load", () => {
  const h = tmpHome();
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    assert.deepEqual(loadConfig().local, { url: "http://127.0.0.1:8880/v1", model: "kokoro", command: null });
    assert.deepEqual({ ...DEFAULT_LOCAL }, { url: "http://127.0.0.1:8880/v1", model: "kokoro", command: null });
  });
  writeCfg(h, { provider: "system" });
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    assert.deepEqual(loadConfig().local, { ...DEFAULT_LOCAL });
  });
  cleanup(h);
});

test("local block survives a set of another field", () => {
  const h = tmpHome();
  writeCfg(h, { local: { url: "http://localhost:9000/v1", model: "my-model", command: [ABS, "x.py"] } });
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const cfg = setField(loadConfig(), "provider", "local-command");
    saveConfig(cfg);
    const again = loadConfig();
    assert.equal(again.provider, "local-command");
    assert.deepEqual(again.local, { url: "http://localhost:9000/v1", model: "my-model", command: [ABS, "x.py"] });
    const onDisk = JSON.parse(readFileSync(join(h, "config.json"), "utf8"));
    assert.deepEqual(onDisk.local.command, [ABS, "x.py"]);
  });
  cleanup(h);
});

test("a saved config without a command has no command key on disk", () => {
  const h = tmpHome();
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    saveConfig(loadConfig());
    const onDisk = JSON.parse(readFileSync(join(h, "config.json"), "utf8"));
    assert.deepEqual(onDisk.local, { url: "http://127.0.0.1:8880/v1", model: "kokoro" });
  });
  cleanup(h);
});

test("bad local fields go back to defaults", () => {
  const h = tmpHome();
  const load = (local) => { writeCfg(h, { local }); return withEnv({ VOICE_RECAP_HOME: h }, () => loadConfig().local); };
  assert.deepEqual(load({ command: ["relative/python", "x.py"] }), { ...DEFAULT_LOCAL });
  assert.deepEqual(load({ command: "python x.py" }), { ...DEFAULT_LOCAL });
  assert.deepEqual(load({ command: [] }), { ...DEFAULT_LOCAL });
  assert.deepEqual(load({ command: [ABS, ""] }), { ...DEFAULT_LOCAL });
  assert.deepEqual(load({ command: [ABS, "a\nb"] }), { ...DEFAULT_LOCAL });
  assert.deepEqual(load({ command: Array.from({ length: 21 }, () => ABS) }), { ...DEFAULT_LOCAL });
  assert.equal(load({ url: "ftp://127.0.0.1/v1" }).url, DEFAULT_LOCAL.url);
  assert.equal(load({ url: "not a url" }).url, DEFAULT_LOCAL.url);
  assert.equal(load({ model: 5 }).model, "kokoro");
  assert.equal(load({ model: "" }).model, "kokoro");
  assert.equal(load({ model: "a\nb" }).model, "kokoro");
  assert.deepEqual(load("nope"), { ...DEFAULT_LOCAL });
  // a remote address written by hand is allowed (only "config set" refuses it)
  assert.equal(load({ url: "http://192.168.0.5:8880/v1" }).url, "http://192.168.0.5:8880/v1");
  cleanup(h);
});

test("local.url accepts only loopback", () => {
  const cfg = { ...DEFAULTS, voices: {}, local: { ...DEFAULT_LOCAL } };
  assert.equal(setField(cfg, "local.url", "http://127.0.0.1:8880/v1").local.url, "http://127.0.0.1:8880/v1");
  assert.equal(setField(cfg, "local.url", "http://localhost:9000/v1").local.url, "http://localhost:9000/v1");
  assert.equal(setField(cfg, "local.url", "https://[::1]:9000/v1").local.url, "https://[::1]:9000/v1");
  for (const bad of ["http://192.168.0.5:8880/v1", "https://example.com/v1", "ftp://127.0.0.1/v1", "not a url", "http://127.0.0.1.evil.com/v1"]) {
    assert.throws(() => setField(cfg, "local.url", bad), (e) => e instanceof ConfigError && e.msgKey === "local_url_not_loopback", bad);
  }
  assert.equal(cfg.local.url, DEFAULT_LOCAL.url, "setField must not mutate its input");
  assert.equal(isLoopbackUrl("http://127.0.0.1:1/x"), true);
  assert.equal(isLoopbackUrl("http://10.0.0.1/x"), false);
});

test("local.model is a short single line", () => {
  const cfg = { ...DEFAULTS, voices: {}, local: { ...DEFAULT_LOCAL } };
  assert.equal(setField(cfg, "local.model", "tts-1").local.model, "tts-1");
  assert.throws(() => setField(cfg, "local.model", ""), ConfigError);
  assert.throws(() => setField(cfg, "local.model", "a".repeat(201)), ConfigError);
  assert.throws(() => setField(cfg, "local.model", "a\nb"), ConfigError);
});

test("local.command cannot be set", () => {
  const cfg = { ...DEFAULTS, voices: {}, local: { ...DEFAULT_LOCAL } };
  assert.throws(() => setField(cfg, "local.command", "python x.py"), (e) => e instanceof ConfigError && e.msgKey === "local_command_by_hand");
  assert.throws(() => setField(cfg, "local.other", "x"), ConfigError);
});

test("local providers are valid provider ids", () => {
  assert.deepEqual(LOCAL_PROVIDERS, ["local-server", "local-command"]);
  for (const id of LOCAL_PROVIDERS) assert.ok(PROVIDER_IDS.includes(id));
  assert.equal(KEY_ENV["local-server"], undefined);
  const cfg = { ...DEFAULTS, voices: {}, local: { ...DEFAULT_LOCAL } };
  assert.equal(setField(cfg, "provider", "local-server").provider, "local-server");
  assert.equal(setField(cfg, "voices.local-server.pt-BR", "pf_dora").voices["local-server"]["pt-BR"], "pf_dora");
  const h = tmpHome();
  writeCfg(h, { provider: "local-command", voices: { "local-server": { pt: "pf_dora" } } });
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const loaded = loadConfig();
    assert.equal(loaded.provider, "local-command");
    assert.deepEqual(loaded.voices, { "local-server": { pt: "pf_dora" } });
  });
  cleanup(h);
});

test("LOCAL_TTS_API_KEY is read for local-server", () => {
  const h = tmpHome();
  withEnv({ ...NO_KEYS, VOICE_RECAP_HOME: h, LOCAL_TTS_API_KEY: undefined }, () => {
    assert.equal(getKey("local-server"), null);
    assert.equal(getKey("local-command"), null);
  });
  withEnv({ ...NO_KEYS, VOICE_RECAP_HOME: h, LOCAL_TTS_API_KEY: "envkey" }, () => {
    assert.deepEqual(getKey("local-server"), { name: "LOCAL_TTS_API_KEY", value: "envkey", source: "environment" });
    assert.equal(getKey("local-command"), null);
    writeFileSync(join(h, "keys.env"), "LOCAL_TTS_API_KEY=filekey\n");
    assert.deepEqual(getKey("local-server"), { name: "LOCAL_TTS_API_KEY", value: "filekey", source: "file" });
  });
  cleanup(h);
});

// ---- apps: entrypoints of apps where someone watches (on from the start for orca) ----
test("apps: the default is [orca], also for a saved config that has no apps key", () => {
  assert.deepEqual([...DEFAULTS.apps], ["orca"]);
  const h = tmpHome();
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    assert.deepEqual(loadConfig().apps, ["orca"]);
    writeFileSync(join(h, "config.json"), JSON.stringify({ mode: "auto" }));
    assert.deepEqual(loadConfig().apps, ["orca"]);
    writeFileSync(join(h, "config.json"), JSON.stringify({ apps: "orca" }));
    assert.deepEqual(loadConfig().apps, ["orca"], "not a list: back to the default");
  });
  cleanup(h);
});

test("apps: config set takes names, a comma separates them, none empties the list, and it is saved", () => {
  const h = tmpHome();
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const base = loadConfig();
    assert.deepEqual(setField(base, "apps", "orca").apps, ["orca"]);
    assert.deepEqual(setField(base, "apps", "orca, my-app.2,orca").apps, ["orca", "my-app.2"]);
    assert.deepEqual(setField(base, "apps", "none").apps, []);
    saveConfig(setField(base, "apps", "none"));
    assert.deepEqual(loadConfig().apps, [], "the empty list is kept, it does not go back to orca");
    saveConfig(setField(loadConfig(), "apps", "orca,other"));
    assert.deepEqual(loadConfig().apps, ["orca", "other"]);
    assert.deepEqual(base.apps, ["orca"], "setField must not mutate its input");
  });
  cleanup(h);
});

test("apps: invalid names are refused by config set", () => {
  const base = { ...DEFAULTS, voices: {} };
  for (const bad of ["Orca", "or ca", "orca,", ",orca", "orca,,x", "", "a/b", "ça", "none,orca", "orca,none", "x".repeat(41)]) {
    assert.throws(() => setField(base, "apps", bad), ConfigError, JSON.stringify(bad));
  }
  assert.equal(setField(base, "apps", "x".repeat(40)).apps[0].length, 40);
  const eleven = Array.from({ length: 11 }, (_, i) => `app${i}`).join(",");
  assert.throws(() => setField(base, "apps", eleven), ConfigError);
  assert.equal(setField(base, "apps", eleven.replace(",app10", "")).apps.length, 10);
});

test("apps: invalid names are dropped on load, repeats too, and only 10 stay", () => {
  const h = tmpHome();
  const many = Array.from({ length: 12 }, (_, i) => `app${i}`);
  writeFileSync(join(h, "config.json"), JSON.stringify({ apps: ["orca", "Orca", "a b", 7, null, "", "none", "orca", "x".repeat(41), "ok_1"] }));
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    assert.deepEqual(loadConfig().apps, ["orca", "ok_1"]);
    writeFileSync(join(h, "config.json"), JSON.stringify({ apps: many }));
    assert.deepEqual(loadConfig().apps, many.slice(0, 10));
    writeFileSync(join(h, "config.json"), JSON.stringify({ apps: [] }));
    assert.deepEqual(loadConfig().apps, []);
  });
  cleanup(h);
});
