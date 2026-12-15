import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { speak, SpeakError } from "../skills/voice-recap/scripts/lib/speak.mjs";
import { DEFAULTS } from "../skills/voice-recap/scripts/lib/config.mjs";
import { t } from "../skills/voice-recap/scripts/lib/i18n.mjs";
import { NoPlayerError } from "../skills/voice-recap/scripts/lib/play.mjs";
import { pcmToWav } from "../skills/voice-recap/scripts/lib/wav.mjs";
import { NoSystemVoiceError, ProviderError } from "../skills/voice-recap/scripts/providers/errors.mjs";
import { tmpHome, cleanup, withEnv, NO_KEYS } from "./helpers.mjs";

const wav = () => pcmToWav(Buffer.alloc(480), 24000);
const fakeSystem = (calls = []) => ({
  id: "system", supports: { speed: true, style: false },
  synth: async (a) => { calls.push(a); return wav(); },
  listVoices: async () => [{ id: "sys-en", name: "Sys En", lang: "en-US" }],
});
const cfg = (over = {}) => ({ ...DEFAULTS, voices: {}, ...over });
const played = [];
const play = async (file) => { played.push(file); return { pid: 1 }; };

async function inHome(fn, env = {}) {
  const h = tmpHome();
  try { return await withEnv({ ...NO_KEYS, VOICE_RECAP_HOME: h, ...env }, () => fn(h)); } finally { cleanup(h); }
}

test("empty and too-long text are refused", async () => {
  await inHome(async () => {
    const base = { cfg: cfg(), providers: { system: fakeSystem() }, play };
    await assert.rejects(speak({ ...base, text: "   " }), (e) => e instanceof SpeakError && e.msgKey === "empty_text");
    await assert.rejects(speak({ ...base, text: "a".repeat(1501) }), (e) => e.msgKey === "too_long" && e.params.max === 1500);
    const ok = await speak({ ...base, text: "a".repeat(1500) });
    assert.equal(ok.chars, 1500);
  });
});

test("provider without a key falls back to the system voice with the no_key note", async () => {
  await inHome(async () => {
    const synthCalls = [];
    const xai = { id: "xai", supports: {}, synth: async () => assert.fail("must not run"), listVoices: async () => [] };
    const r = await speak({ text: "Hello there", lang: "en", cfg: cfg({ provider: "xai" }), providers: { system: fakeSystem(synthCalls), xai }, play });
    assert.equal(r.fellBack, true);
    assert.equal(r.provider, "system");
    assert.ok(r.notes.includes(t("en", "no_key", { provider: "xai" })));
    assert.equal(synthCalls.length, 1);
    assert.equal(existsSync(r.file), true);
  });
});

test("a provider that never answers times out and falls back with the timeout note", async () => {
  await inHome(async () => {
    const xai = { id: "xai", supports: {}, synth: () => new Promise(() => {}), listVoices: async () => [] };
    const c = cfg({ provider: "xai", voices: { xai: { en: "v1" } } });
    const t0 = Date.now();
    const r = await speak({ text: "Hello", lang: "en", cfg: c, providers: { system: fakeSystem(), xai }, play, timeoutMs: 50 });
    assert.ok(Date.now() - t0 < 3000);
    assert.equal(r.fellBack, true);
    assert.ok(r.notes.includes(t("en", "timeout", { provider: "xai" })));
  }, { XAI_API_KEY: "test-key-123" });
});

test("a provider error never leaks the key into the notes", async () => {
  await inHome(async () => {
    const xai = {
      id: "xai", supports: {}, listVoices: async () => [],
      synth: async () => { throw new Error("bad header Bearer test-key-123 oops"); },
    };
    const c = cfg({ provider: "xai", voices: { xai: { en: "v1" } } });
    const r = await speak({ text: "Hello", lang: "en", cfg: c, providers: { system: fakeSystem(), xai }, play });
    assert.equal(r.fellBack, true);
    assert.ok(!JSON.stringify(r).includes("test-key-123"));
  }, { XAI_API_KEY: "test-key-123" });
});

test("provider audio that is not a WAV falls back with bad_response", async () => {
  await inHome(async () => {
    const xai = { id: "xai", supports: {}, listVoices: async () => [], synth: async () => Buffer.from("ID3....") };
    const c = cfg({ provider: "xai", voices: { xai: { en: "v1" } } });
    const r = await speak({ text: "Hello", lang: "en", cfg: c, providers: { system: fakeSystem(), xai }, play });
    assert.equal(r.fellBack, true);
    assert.match(r.notes[0], /could not play/);
  }, { XAI_API_KEY: "test-key-123" });
});

test("keep_audio keeps the newest WAVs only", async () => {
  await inHome(async (h) => {
    const dir = join(h, "recaps");
    mkdirSync(dir, { recursive: true });
    ["20200101-000001", "20200101-000002", "20200101-000003"].forEach((n, i) => {
      const f = join(dir, `${n}.wav`);
      writeFileSync(f, wav());
      utimesSync(f, new Date(2020, 0, 1, 0, 0, i + 1), new Date(2020, 0, 1, 0, 0, i + 1));
    });
    const r = await speak({ text: "Hello", lang: "en", cfg: cfg({ keep_audio: 2 }), providers: { system: fakeSystem() }, play });
    const left = readdirSync(dir).sort();
    assert.equal(left.length, 2);
    assert.ok(left.includes("20200101-000003.wav"));
    assert.ok(left.includes(r.file.split(/[\\/]/).pop()));
  });
});

test("two recaps in the same second get different files", async () => {
  await inHome(async () => {
    const base = { text: "Hello", lang: "en", cfg: cfg(), providers: { system: fakeSystem() }, play, now: 1_700_000_000_000 };
    const a = await speak(base), b = await speak(base);
    assert.notEqual(a.file, b.file);
  });
});

test("the voice is auto-picked from the list and noted; a saved voice is used silently", async () => {
  await inHome(async () => {
    const calls = [];
    const r = await speak({ text: "Hello", lang: "en", cfg: cfg(), providers: { system: fakeSystem(calls) }, play });
    assert.equal(calls[0].voice, "sys-en");
    assert.ok(r.notes.includes(t("en", "voice_auto_picked", { lang: "en", voice: "Sys En", provider: "system" })));
    const saved = await speak({ text: "Hello", lang: "en", cfg: cfg({ voices: { system: { en: "mine" } } }), providers: { system: fakeSystem(calls) }, play });
    assert.equal(calls[1].voice, "mine");
    assert.deepEqual(saved.notes, []);
  });
});

test("a language the voice list lacks uses the default voice and says so", async () => {
  await inHome(async () => {
    const calls = [];
    const r = await speak({ text: "Olá", lang: "pt-BR", cfg: cfg(), providers: { system: fakeSystem(calls) }, play });
    assert.equal(calls[0].voice, null);
    assert.ok(r.notes.includes(t("pt-BR", "voice_lang_missing", { lang: "pt-BR", provider: "system" })));
  });
});

test("no player: the recap is kept and a note says where", async () => {
  await inHome(async () => {
    const r = await speak({ text: "Hello", lang: "en", cfg: cfg(), providers: { system: fakeSystem() }, play: async () => { throw new NoPlayerError(); } });
    assert.ok(r.notes.some((n) => n.includes(r.file)));
  });
});

test("no system voice at all raises no_system_voice with the text", async () => {
  await inHome(async () => {
    const sys = { ...fakeSystem(), synth: async () => { throw new NoSystemVoiceError(); } };
    await assert.rejects(speak({ text: "Read me", lang: "en", cfg: cfg(), providers: { system: sys }, play }),
      (e) => e.msgKey === "no_system_voice" && e.params.text === "Read me");
  });
});

test("one time budget covers the voice list and the audio, and a failed list is not waited on again", async () => {
  await inHome(async () => {
    let listCalls = 0;
    const xai = { id: "xai", supports: {}, listVoices: () => { listCalls++; return new Promise(() => {}); }, synth: () => new Promise(() => {}) };
    const base = { text: "Hello", lang: "en", cfg: cfg({ provider: "xai" }), providers: { system: fakeSystem(), xai }, play, timeoutMs: 300 };
    const t0 = Date.now();
    const r = await speak(base);
    const took = Date.now() - t0;
    assert.ok(took < 590, `list and synth share 300 ms, took ${took}`);
    assert.equal(r.fellBack, true);
    assert.equal(listCalls, 1);
    await speak(base);
    assert.equal(listCalls, 1, "the failed list is remembered for a few minutes");
  }, { XAI_API_KEY: "test-key-123" });
});

test("the key is hidden before the error text is cut, so no piece of it leaks", async () => {
  await inHome(async () => {
    const xai = {
      id: "xai", supports: {}, listVoices: async () => [],
      synth: async () => { throw new Error("y".repeat(155) + "test-key-123 and more"); },
    };
    const c = cfg({ provider: "xai", voices: { xai: { en: "v1" } } });
    const r = await speak({ text: "Hello", lang: "en", cfg: c, providers: { system: fakeSystem(), xai }, play });
    assert.ok(!r.notes.join("\n").includes("test-"), r.notes.join("\n"));
  }, { XAI_API_KEY: "test-key-123" });
});

test("a saved system voice that is gone: the system voice is tried again without it, and the note says so", async () => {
  await inHome(async () => {
    const calls = [];
    const sys = {
      ...fakeSystem(),
      synth: async (a) => { calls.push(a.voice); if (a.voice === "gone-voice") throw new ProviderError("bad_response", "no such voice"); return wav(); },
    };
    const c = cfg({ voices: { system: { en: "gone-voice" } } });
    const r = await speak({ text: "Hello", lang: "en", cfg: c, providers: { system: sys }, play });
    assert.deepEqual(calls, ["gone-voice", "sys-en"]);
    assert.equal(r.provider, "system");
    assert.ok(r.notes.includes(t("en", "saved_voice_gone", { voice: "gone-voice" })));
    assert.equal(r.fellBack, false);
  });
});

test("a system voice that fails with no saved voice is not retried; the error names the system voice", async () => {
  await inHome(async () => {
    let n = 0;
    const sys = { ...fakeSystem(), synth: async () => { n++; throw new ProviderError("bad_response", "boom"); } };
    await assert.rejects(speak({ text: "Hello", lang: "en", cfg: cfg(), providers: { system: sys }, play }), (e) => e.kind === "bad_response" && e.provider === "system");
    assert.equal(n, 1);
  });
});

test("an error from the fallback voice does not borrow the name of the failed service", async () => {
  await inHome(async () => {
    const xai = { id: "xai", supports: {}, listVoices: async () => [], synth: async () => { throw new ProviderError("auth"); } };
    const sys = { ...fakeSystem(), synth: async () => { throw new ProviderError("bad_response", "boom"); } };
    const c = cfg({ provider: "xai", voices: { xai: { en: "v1" } } });
    await assert.rejects(speak({ text: "Hello", lang: "en", cfg: c, providers: { system: sys, xai }, play }), (e) => e.provider === "system");
  }, { XAI_API_KEY: "test-key-123" });
});

test("played says whether the audio really started; a broken config.json leaves a note", async () => {
  await inHome(async () => {
    const ok = await speak({ text: "Hello", lang: "en", cfg: cfg(), providers: { system: fakeSystem() }, play });
    assert.equal(ok.played, true);
    const none = await speak({ text: "Hello", lang: "en", cfg: cfg(), providers: { system: fakeSystem() }, play: async () => { throw new NoPlayerError(); } });
    assert.equal(none.played, false);
    const broken = await speak({ text: "Hello", lang: "pt-BR", cfg: cfg({ broken: true }), providers: { system: fakeSystem() }, play });
    assert.equal(broken.notes[0], t("pt-BR", "config_broken"));
    assert.equal(ok.notes.includes(t("en", "config_broken")), false);
  });
});
