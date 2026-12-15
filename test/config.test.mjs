import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  home, loadConfig, saveConfig, setField, getKey, ConfigError, DEFAULTS, KEY_ENV,
  parseKeysEnv, readKeysFile, ensureHome,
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
