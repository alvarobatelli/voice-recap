import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { speak, repeat, SpeakError, attemptMs, localAttemptMs, lastFile, spokeFile } from "../skills/voice-recap/scripts/lib/speak.mjs";
import { DEFAULTS } from "../skills/voice-recap/scripts/lib/config.mjs";
import { t } from "../skills/voice-recap/scripts/lib/i18n.mjs";
import { NoPlayerError } from "../skills/voice-recap/scripts/lib/play.mjs";
import { splitGrowing } from "../skills/voice-recap/scripts/lib/split.mjs";
import { isWav, pcmToWav } from "../skills/voice-recap/scripts/lib/wav.mjs";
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
    await assert.rejects(speak({ ...base, text: "a".repeat(6001) }), (e) => e.msgKey === "too_long" && e.params.max === 6000);
    const ok = await speak({ ...base, text: "a".repeat(6000) });
    assert.equal(ok.chars, 6000);
  });
});

// 32 sentences of 99 characters: 3,199 characters, three parts of at most 1,500.
const sentences = (n) => Array.from({ length: n }, () => "a".repeat(98) + ".").join(" ");
const wavData = (file) => readFileSync(file).readUInt32LE(40);

test("long text is made in parts and played as one file", async () => {
  await inHome(async () => {
    const calls = [], plays = [];
    const r = await speak({ text: sentences(32), lang: "en", cfg: cfg(), providers: { system: fakeSystem(calls) }, play: async (f) => { plays.push(f); return { pid: 1 }; } });
    assert.equal(calls.length, 3);
    assert.ok(calls.every((c) => c.text.length <= 1500));
    assert.deepEqual(plays, [r.file]);
    assert.equal(r.parts, 3);
    assert.equal(wavData(r.file), 3 * 480);
  });
});

test("at most 2 parts at a time, in order", async () => {
  await inHome(async () => {
    let now = 0, max = 0;
    const sys = {
      ...fakeSystem(),
      synth: async (a) => {
        now++; max = Math.max(max, now);
        await new Promise((r) => setTimeout(r, 15));
        now--;
        return pcmToWav(Buffer.alloc(480, Number(a.text[0])), 24000);
      },
    };
    // each part starts with its own digit, so the order in the file can be checked
    const text = [1, 2, 3, 4].map((d) => String(d) + "a".repeat(1400) + ".").join(" ");
    const r = await speak({ text, lang: "en", cfg: cfg(), providers: { system: sys }, play });
    assert.equal(r.parts, 4);
    assert.equal(max, 2);
    const data = readFileSync(r.file).subarray(44);
    assert.deepEqual([...data].filter((_, i) => i % 480 === 0), [1, 2, 3, 4]);
  });
});

test("one voice per speech: a service that fails on part 2 sends the whole request to the system voice", async () => {
  await inHome(async () => {
    const sysCalls = [];
    let n = 0;
    const xai = {
      id: "xai", supports: {}, listVoices: async () => [],
      synth: async () => { if (++n === 2) throw new ProviderError("network", "down"); return wav(); },
    };
    const c = cfg({ provider: "xai", voices: { xai: { en: "v1" } } });
    const r = await speak({ text: sentences(32), lang: "en", cfg: c, providers: { system: fakeSystem(sysCalls), xai }, play });
    assert.equal(r.provider, "system");
    assert.equal(r.fellBack, true);
    assert.equal(sysCalls.length, 3);
    assert.equal(r.notes.filter((x) => x === t("en", "fallback_system", { provider: "xai" })).length, 1);
    assert.equal(wavData(r.file), 3 * 480);
  }, { XAI_API_KEY: "test-key-123" });
});

test("the voice is chosen once per request", async () => {
  await inHome(async () => {
    const calls = [];
    const r = await speak({ text: sentences(32), lang: "en", cfg: cfg(), providers: { system: fakeSystem(calls) }, play });
    assert.equal(calls.length, 3);
    assert.ok(calls.every((c) => c.voice === "sys-en"));
    assert.equal(r.notes.filter((x) => x.includes("Sys En")).length, 1);
  });
});

test("a hung service stays inside the budget", async () => {
  await inHome(async () => {
    const xai = { id: "xai", supports: {}, listVoices: async () => [], synth: () => new Promise(() => {}) };
    const c = cfg({ provider: "xai", voices: { xai: { en: "v1" } } });
    const text = sentences(55); // 5,499 characters: four parts
    const t0 = Date.now();
    const r = await speak({ text, lang: "en", cfg: c, providers: { system: fakeSystem(), xai }, play, timeoutMs: 40 });
    assert.equal(r.parts, 4);
    assert.equal(r.provider, "system");
    assert.ok(Date.now() - t0 < attemptMs(4, 40) + 500, `took ${Date.now() - t0}`);
  }, { XAI_API_KEY: "test-key-123" });
});

test("attemptMs grows with the parts up to 2.5 times the base", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map((n) => attemptMs(n)), [20000, 30000, 40000, 50000, 50000, 50000]);
  assert.equal(attemptMs(4, 40), 100);
});

test("store picks the folder; last.json and spoke.json are written", async () => {
  await inHome(async (h) => {
    const now = 1_700_000_000_000;
    const r = await speak({ text: "Hello", lang: "en", cfg: cfg(), providers: { system: fakeSystem() }, play, now, store: "out-loud" });
    assert.equal(r.file.startsWith(join(h, "out-loud")), true);
    assert.equal(lastFile("out-loud"), join(h, "out-loud", "last.json"));
    const last = JSON.parse(readFileSync(lastFile("out-loud"), "utf8"));
    assert.equal(last.file, r.file);
    assert.equal(last.at, now);
    assert.equal(spokeFile(), join(h, "spoke.json"));
    assert.deepEqual(JSON.parse(readFileSync(spokeFile(), "utf8")), { at: now });
    assert.equal(existsSync(join(h, "recaps")), false);
  });
});

test("no player: no spoke.json, but last.json is still saved", async () => {
  await inHome(async () => {
    const r = await speak({ text: "Hello", lang: "en", cfg: cfg(), providers: { system: fakeSystem() }, play: async () => { throw new NoPlayerError(); } });
    assert.equal(r.played, false);
    assert.equal(existsSync(spokeFile()), false);
    assert.equal(JSON.parse(readFileSync(lastFile(), "utf8")).file, r.file);
  });
});

test("markSpoke: false plays the recap but leaves spoke.json alone", async () => {
  await inHome(async () => {
    const plays = [];
    const r = await speak({ text: "Hello", lang: "en", cfg: cfg(), providers: { system: fakeSystem() }, play: async (f) => { plays.push(f); return { pid: 1 }; }, markSpoke: false });
    assert.equal(r.played, true);
    assert.deepEqual(plays, [r.file]);
    assert.equal(existsSync(spokeFile()), false);
    assert.equal(JSON.parse(readFileSync(lastFile(), "utf8")).file, r.file, "repeat still works");
  });
});

test("markSpoke: false does not touch an existing spoke.json", async () => {
  await inHome(async () => {
    mkdirSync(join(spokeFile(), ".."), { recursive: true });
    writeFileSync(spokeFile(), JSON.stringify({ at: 5 }));
    await speak({ text: "Hello", lang: "en", cfg: cfg(), providers: { system: fakeSystem() }, play, now: 9_000, markSpoke: false });
    assert.deepEqual(JSON.parse(readFileSync(spokeFile(), "utf8")), { at: 5 });
  });
});

test("parts that cannot be joined: the computer voice raises join_failed", async () => {
  await inHome(async () => {
    let n = 0;
    const sys = { ...fakeSystem(), synth: async () => pcmToWav(Buffer.alloc(480), n++ === 0 ? 24000 : 22050) };
    await assert.rejects(speak({ text: sentences(32), lang: "en", cfg: cfg(), providers: { system: sys }, play }), (e) => e instanceof SpeakError && e.msgKey === "join_failed");
  });
});

test("parts that cannot be joined: an online service falls back to the computer voice", async () => {
  await inHome(async () => {
    let n = 0;
    const xai = { id: "xai", supports: {}, listVoices: async () => [], synth: async () => pcmToWav(Buffer.alloc(480), n++ === 0 ? 24000 : 22050) };
    const c = cfg({ provider: "xai", voices: { xai: { en: "v1" } } });
    const r = await speak({ text: sentences(32), lang: "en", cfg: c, providers: { system: fakeSystem(), xai }, play });
    assert.equal(r.provider, "system");
    assert.equal(r.fellBack, true);
  }, { XAI_API_KEY: "test-key-123" });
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
    const left = readdirSync(dir).filter((f) => f.endsWith(".wav")).sort(); // last.json lives here too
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

test("repeat plays the last request again without synthesis", async () => {
  await inHome(async () => {
    const calls = [], plays = [];
    const rec = async (f) => { plays.push(f); return { pid: 1 }; };
    const r = await speak({ text: "Hello", lang: "en", cfg: cfg(), providers: { system: fakeSystem(calls) }, play: rec, now: 1000 });
    rmSync(spokeFile());
    const again = await repeat({ play: rec, now: 5000 });
    assert.deepEqual(again, { played: true, file: r.file, notes: [] });
    assert.deepEqual(plays, [r.file, r.file]);
    assert.equal(calls.length, 1, "no new synthesis");
    assert.deepEqual(JSON.parse(readFileSync(spokeFile(), "utf8")), { at: 5000 });
  });
});

test("repeat with no sound player says so and writes no spoke.json", async () => {
  await inHome(async () => {
    const r = await speak({ text: "Hello", lang: "en", cfg: cfg(), providers: { system: fakeSystem() }, play });
    rmSync(spokeFile());
    const again = await repeat({ play: async () => { throw new NoPlayerError(); } });
    assert.deepEqual(again, { played: false, file: r.file, notes: [] });
    assert.equal(existsSync(spokeFile()), false);
  });
});

test("repeat follows the store, and with nothing saved it says so", async () => {
  await inHome(async () => {
    await assert.rejects(repeat({ play }), (e) => e instanceof SpeakError && e.msgKey === "nothing_to_repeat");
    const r = await speak({ text: "Hello", lang: "en", cfg: cfg(), providers: { system: fakeSystem() }, play, store: "out-loud" });
    await assert.rejects(repeat({ play }), (e) => e.msgKey === "nothing_to_repeat", "the default store has nothing");
    assert.equal((await repeat({ play, store: "out-loud" })).file, r.file);
    rmSync(r.file);
    await assert.rejects(repeat({ play, store: "out-loud" }), (e) => e.msgKey === "nothing_to_repeat", "the file is gone");
    writeFileSync(lastFile("out-loud"), "{ not json");
    await assert.rejects(repeat({ play, store: "out-loud" }), (e) => e.msgKey === "nothing_to_repeat", "unreadable last.json");
  });
});

// ---- local voices: no key, one part at a time, one session, a longer budget ----

const NO_LOCAL_KEY = { LOCAL_TTS_API_KEY: undefined };
// These tests are about the whole text made in one go (the 0.5.0 path), so no player is pretended.
const NO_PLAYER = () => false;
const localProvider = (over = {}) => ({
  id: "local-server", needsKey: false, local: true, supports: { speed: true, style: false },
  synth: async () => wav(), listVoices: async () => [{ id: "pf_dora", name: "pf_dora", lang: "pt-BR" }],
  ...over,
});
const localCfg = (over = {}) => cfg({ provider: "local-server", local: { url: "http://127.0.0.1:8880/v1", model: "kokoro", command: null }, ...over });

test("keyless local provider is tried without a key", async () => {
  await inHome(async () => {
    const calls = [];
    const lp = localProvider({ synth: async (a) => { calls.push(a); return wav(); } });
    const r = await speak({ text: "Hello there", lang: "pt-BR", cfg: localCfg(), providers: { system: fakeSystem(), "local-server": lp }, play });
    assert.equal(r.provider, "local-server");
    assert.equal(r.fellBack, false);
    assert.equal(r.notes.some((n) => n === t("en", "no_key", { provider: "local-server" })), false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].key, undefined);
    assert.equal(calls[0].voice, "pf_dora");
  }, NO_LOCAL_KEY);
});

test("the optional key goes to a keyless provider when it exists", async () => {
  await inHome(async () => {
    const calls = [];
    const lp = localProvider({ synth: async (a) => { calls.push(a); return wav(); } });
    await speak({ text: "Hello there", lang: "pt-BR", cfg: localCfg(), providers: { system: fakeSystem(), "local-server": lp }, play });
    assert.equal(calls[0].key, "secret-local");
  }, { LOCAL_TTS_API_KEY: "secret-local" });
});

test("a provider that needs a key still falls back without one", async () => {
  await inHome(async () => {
    const xai = { id: "xai", supports: {}, needsKey: true, synth: async () => assert.fail("must not run"), listVoices: async () => [] };
    const r = await speak({ text: "Hello", lang: "en", cfg: cfg({ provider: "xai" }), providers: { system: fakeSystem(), xai }, play });
    assert.equal(r.fellBack, true);
    assert.ok(r.notes.includes(t("en", "no_key", { provider: "xai" })));
  });
});

test("local provider gets cfg.local", async () => {
  await inHome(async () => {
    const synthArgs = [], listArgs = [];
    const lp = localProvider({
      synth: async (a) => { synthArgs.push(a); return wav(); },
      listVoices: async (a) => { listArgs.push(a); return [{ id: "pf_dora", name: "pf_dora", lang: "pt-BR" }]; },
    });
    const c = localCfg({ local: { url: "http://localhost:9000/v1", model: "m", command: null } });
    await speak({ text: "Hello there", lang: "pt-BR", cfg: c, providers: { system: fakeSystem(), "local-server": lp }, play });
    assert.deepEqual(synthArgs[0].local, c.local);
    assert.deepEqual(listArgs[0].local, c.local);
    // an online provider does not get it
    const seen = [];
    const xai = { id: "xai", supports: {}, listVoices: async () => [], synth: async (a) => { seen.push(a); return wav(); } };
    await speak({ text: "Hello", lang: "en", cfg: cfg({ provider: "xai", voices: { xai: { en: "v" } } }), providers: { system: fakeSystem(), xai }, play });
    assert.equal("local" in seen[0], false);
  }, { ...NO_LOCAL_KEY, XAI_API_KEY: "test-key-123" });
});

test("local parts are made one at a time", async () => {
  await inHome(async () => {
    let now = 0, max = 0;
    const lp = localProvider({
      synth: async (a) => {
        now++; max = Math.max(max, now);
        await new Promise((r) => setTimeout(r, 10));
        now--;
        return pcmToWav(Buffer.alloc(480, Number(a.text[0])), 24000);
      },
    });
    const text = [1, 2, 3, 4].map((d) => String(d) + "a".repeat(1400) + ".").join(" ");
    const r = await speak({ text, lang: "pt-BR", cfg: localCfg(), providers: { system: fakeSystem(), "local-server": lp }, play, canPlay: NO_PLAYER });
    assert.equal(r.parts, 4);
    assert.equal(max, 1);
    const data = readFileSync(r.file).subarray(44);
    assert.deepEqual([...data].filter((_, i) => i % 480 === 0), [1, 2, 3, 4]);
  }, NO_LOCAL_KEY);
});

test("one session for all parts and closed after", async () => {
  await inHome(async () => {
    const log = [];
    const lp = localProvider({
      id: "local-command",
      synth: async () => assert.fail("a provider with a session is made through it"),
      openSession: ({ local }) => {
        log.push(["open", local.url]);
        return { synth: async (a) => { log.push(["part", a.voice, a.lang]); return wav(); }, close: () => log.push(["close"]) };
      },
    });
    const r = await speak({ text: sentences(32), lang: "pt-BR", cfg: localCfg({ provider: "local-command" }), providers: { system: fakeSystem(), "local-command": lp }, play, canPlay: NO_PLAYER });
    assert.equal(r.provider, "local-command");
    assert.deepEqual(log.map((x) => x[0]), ["open", "part", "part", "part", "close"]);
    assert.equal(log[1][2], "pt-BR");
  }, NO_LOCAL_KEY);
});

test("the session is closed after a failure and the speech falls back", async () => {
  await inHome(async () => {
    const log = [];
    let n = 0;
    const lp = localProvider({
      id: "local-command",
      openSession: () => ({
        synth: async () => { if (++n === 2) throw new ProviderError("bad_response", "model broke"); return wav(); },
        close: () => log.push("close"),
      }),
    });
    const sysCalls = [];
    const r = await speak({ text: sentences(32), lang: "pt-BR", cfg: localCfg({ provider: "local-command" }), providers: { system: fakeSystem(sysCalls), "local-command": lp }, play, canPlay: NO_PLAYER });
    assert.deepEqual(log, ["close"]);
    assert.equal(r.fellBack, true);
    assert.equal(r.provider, "system");
    assert.ok(r.notes.includes(t("pt-BR", "bad_response", { provider: "local-command", detail: "model broke" })));
    assert.equal(sysCalls.length, 3);
  }, NO_LOCAL_KEY);
});

test("a session that cannot open falls back with the reason", async () => {
  await inHome(async () => {
    const lp = localProvider({ id: "local-command", openSession: () => { throw new ProviderError("local_setup", "no command saved"); } });
    const r = await speak({ text: "Hello there", lang: "en", cfg: localCfg({ provider: "local-command" }), providers: { system: fakeSystem(), "local-command": lp }, play });
    assert.equal(r.fellBack, true);
    assert.ok(r.notes.includes(t("en", "local_setup", { provider: "local-command", detail: "no command saved" })));
  }, NO_LOCAL_KEY);
});

test("local voice that times out falls back to the system voice", async () => {
  await inHome(async () => {
    const log = [];
    const lp = localProvider({
      id: "local-command",
      openSession: () => ({ synth: () => new Promise(() => {}), close: () => log.push("close") }),
    });
    const t0 = Date.now();
    const r = await speak({
      text: "Hello there", lang: "en", cfg: localCfg({ provider: "local-command" }),
      providers: { system: fakeSystem(), "local-command": lp }, play, localAttemptMs: () => 60,
    });
    assert.ok(Date.now() - t0 < 3000);
    assert.equal(r.fellBack, true);
    assert.equal(r.provider, "system");
    assert.ok(r.notes.includes(t("en", "timeout", { provider: "local-command" })));
    assert.deepEqual(log, ["close"]);
  }, NO_LOCAL_KEY);
});

test("the local budget covers all the text, not one part", async () => {
  await inHome(async () => {
    const seen = [];
    const lp = localProvider({ synth: async () => wav() });
    await speak({ text: sentences(32), lang: "pt-BR", cfg: localCfg(), providers: { system: fakeSystem(), "local-server": lp }, play, canPlay: NO_PLAYER, localAttemptMs: (chars) => { seen.push(chars); return 5000; } });
    assert.deepEqual(seen, [3199]);
  }, NO_LOCAL_KEY);
});

test("a local provider with an empty voice list uses its own voice without a warning", async () => {
  await inHome(async () => {
    const calls = [];
    const lp = localProvider({ listVoices: async () => [], synth: async (a) => { calls.push(a); return wav(); } });
    const r = await speak({ text: "Hello there", lang: "pt-BR", cfg: localCfg(), providers: { system: fakeSystem(), "local-server": lp }, play });
    assert.equal(r.provider, "local-server");
    assert.equal(calls[0].voice, null);
    assert.deepEqual(r.notes, []);
  }, NO_LOCAL_KEY);
});

test("the voice list of a local server is cached per address", async () => {
  await inHome(async (h) => {
    const lp = localProvider({ cacheKey: (local) => "local-server-" + local.url.length });
    await speak({ text: "Hello there", lang: "pt-BR", cfg: localCfg(), providers: { system: fakeSystem(), "local-server": lp }, play });
    assert.deepEqual(readdirSync(join(h, "cache")), ["voices-local-server-" + localCfg().local.url.length + ".json"]);
  }, NO_LOCAL_KEY);
});

test("localAttemptMs values", () => {
  assert.equal(localAttemptMs(0), 15000);
  assert.equal(localAttemptMs(1500), 165000);
  assert.equal(localAttemptMs(6000), 300000);
  assert.equal(attemptMs(4), 50000, "online budgets are unchanged");
});

// ---- a long text with a local voice starts speaking after its first part ----

const NOW = 1700000000000;
const longText = () => Array.from({ length: 12 }, (_, i) => `Sentence number ${i} ${"x".repeat(80)}.`).join(" ");
const noStore = (h) => join(h, "recaps");

// Fakes for a stream: a stop that counts, a player that exists, a runner that is only recorded.
function kit(over = {}) {
  const events = [], jobs = [];
  return {
    events, jobs,
    opts: {
      now: NOW,
      stop: () => events.push("stop"),
      canPlay: () => true,
      startStream: (job) => { events.push("start"); jobs.push(job); return { pid: 1, started: NOW }; },
      ...over,
    },
  };
}
const recording = (events, over = {}) => localProvider({ synth: async (a) => { events.push(["synth", a.text]); return wav(); }, ...over });

test("a long local text starts a stream", async () => {
  await inHome(async (h) => {
    const k = kit(), plays = [];
    const text = longText();
    assert.ok(text.length > 1000);
    const lp = recording(k.events);
    const r = await speak({ text, lang: "pt-BR", cfg: localCfg(), providers: { system: fakeSystem(), "local-server": lp }, play: async (f) => { plays.push(f); }, ...k.opts });
    const parts = splitGrowing(text);
    assert.deepEqual(k.events, ["stop", ["synth", parts[0]], "start"]);
    assert.deepEqual(plays, [], "the runner plays, not speak");
    const job = k.jobs[0];
    assert.deepEqual(job.parts, parts);
    assert.equal(job.provider, "local-server");
    assert.equal(job.store, "recaps");
    assert.equal(job.lang, "pt-BR");
    assert.equal(job.voice, "pf_dora");
    assert.equal(job.speed, 1);
    assert.deepEqual(job.local, localCfg().local);
    assert.ok(existsSync(job.file));
    assert.ok(isWav(readFileSync(job.file)), "the speech file holds part 1");
    assert.equal(r.streaming, true);
    assert.equal(r.played, true);
    assert.equal(r.parts, parts.length);
    assert.equal(r.file, job.file);
    const last = JSON.parse(readFileSync(lastFile("recaps"), "utf8"));
    assert.equal(last.speechId, job.speechId);
    assert.equal(last.inProgress, true);
    assert.equal(last.file, job.file);
    assert.deepEqual(last.runner, { pid: 1, started: NOW });
    assert.ok(existsSync(spokeFile()));
    assert.ok(existsSync(noStore(h)));
  }, NO_LOCAL_KEY);
});

test("--auto does not mark spoke for a stream", async () => {
  await inHome(async () => {
    const k = kit();
    const r = await speak({ text: longText(), lang: "pt-BR", cfg: localCfg(), providers: { system: fakeSystem(), "local-server": recording(k.events) }, play, markSpoke: false, ...k.opts });
    assert.equal(r.streaming, true);
    assert.equal(existsSync(spokeFile()), false);
  }, NO_LOCAL_KEY);
});

test("a local voice stops the old speech first, an online voice does not", async () => {
  await inHome(async () => {
    const k = kit();
    await speak({ text: "Hello there", lang: "pt-BR", cfg: localCfg(), providers: { system: fakeSystem(), "local-server": recording(k.events) }, play, ...k.opts });
    assert.equal(k.events[0], "stop");
    assert.equal(k.events.filter((e) => e === "stop").length, 1);
    const k2 = kit();
    const xai = { id: "xai", supports: {}, listVoices: async () => [], synth: async () => wav() };
    await speak({ text: longText(), lang: "en", cfg: cfg({ provider: "xai", voices: { xai: { en: "v" } } }), providers: { system: fakeSystem(), xai }, play, ...k2.opts });
    assert.deepEqual(k2.events, [], "an online voice never stops or streams");
  }, { ...NO_LOCAL_KEY, XAI_API_KEY: "test-key-123" });
});

test("a short local text does not stream", async () => {
  await inHome(async () => {
    const k = kit(), plays = [];
    const text = "x".repeat(299) + ".";
    assert.equal(text.length, 300);
    const r = await speak({ text, lang: "pt-BR", cfg: localCfg(), providers: { system: fakeSystem(), "local-server": recording(k.events) }, play: async (f) => { plays.push(f); }, ...k.opts });
    assert.equal(r.streaming, false);
    assert.equal(k.jobs.length, 0);
    assert.equal(plays.length, 1);
    const last = JSON.parse(readFileSync(lastFile("recaps"), "utf8"));
    assert.equal(last.inProgress, undefined);
  }, NO_LOCAL_KEY);
});

test("no audio player, no stream: the whole text is made as in 0.5.0", async () => {
  await inHome(async () => {
    const k = kit({ canPlay: () => false }), plays = [], calls = [];
    const lp = localProvider({ synth: async (a) => { calls.push(a.text); return wav(); } });
    const text = longText();
    const r = await speak({ text, lang: "pt-BR", cfg: localCfg(), providers: { system: fakeSystem(), "local-server": lp }, play: async (f) => { plays.push(f); }, ...k.opts });
    assert.equal(k.jobs.length, 0);
    assert.equal(r.streaming, false);
    assert.equal(calls.length, 1, "1,200 characters fit in one 1,500 part");
    assert.equal(calls[0], text);
    assert.equal(plays.length, 1);
  }, NO_LOCAL_KEY);
});

test("an online voice with a long text keeps the 0.5.0 path", async () => {
  await inHome(async () => {
    const k = kit(), plays = [], calls = [];
    const xai = { id: "xai", supports: {}, listVoices: async () => [], synth: async (a) => { calls.push(a.text); return wav(); } };
    const r = await speak({ text: sentences(32), lang: "en", cfg: cfg({ provider: "xai", voices: { xai: { en: "v" } } }), providers: { system: fakeSystem(), xai }, play: async (f) => { plays.push(f); }, ...k.opts });
    assert.equal(r.provider, "xai");
    assert.equal(r.streaming, false);
    assert.equal(calls.length, 3);
    assert.equal(plays.length, 1);
    assert.deepEqual(k.events, []);
  }, { ...NO_LOCAL_KEY, XAI_API_KEY: "test-key-123" });
});

test("a failed first part falls back to the computer voice with the whole text", async () => {
  await inHome(async () => {
    const k = kit(), plays = [], sysCalls = [];
    const lp = localProvider({ synth: async () => { throw new ProviderError("network", "refused"); } });
    const text = longText();
    const r = await speak({ text, lang: "en", cfg: localCfg(), providers: { system: fakeSystem(sysCalls), "local-server": lp }, play: async (f) => { plays.push(f); }, ...k.opts });
    assert.equal(k.jobs.length, 0);
    assert.equal(r.provider, "system");
    assert.equal(r.fellBack, true);
    assert.equal(r.streaming, false);
    assert.ok(r.notes.includes(t("en", "fallback_system", { provider: "local-server" })));
    assert.ok(r.notes.includes(t("en", "network", { provider: "local-server", detail: "refused" })));
    assert.deepEqual(sysCalls.map((c) => c.text), [text], "the whole text, made by the computer voice");
    assert.equal(plays.length, 1);
  }, NO_LOCAL_KEY);
});

test("a stream that cannot start plays part 1 and says where it stopped", async () => {
  await inHome(async () => {
    const k = kit({ startStream: () => { throw new Error("no runner"); } }), plays = [];
    const text = longText();
    const r = await speak({ text, lang: "en", cfg: localCfg(), providers: { system: fakeSystem(), "local-server": recording(k.events) }, play: async (f) => { plays.push(f); }, ...k.opts });
    assert.equal(r.streaming, false);
    assert.equal(plays.length, 1);
    assert.equal(plays[0], r.file);
    assert.ok(r.notes.includes(t("en", "stream_stopped", { part: 2, parts: splitGrowing(text).length, detail: "no runner" })));
    assert.equal(JSON.parse(readFileSync(lastFile("recaps"), "utf8")).inProgress, undefined);
  }, NO_LOCAL_KEY);
});

test("a stream note is shown once, and a refused text does not eat it", async () => {
  await inHome(async (h) => {
    mkdirSync(noStore(h), { recursive: true });
    const noteFile = join(noStore(h), "stream-note.json");
    writeFileSync(noteFile, JSON.stringify({ speechId: "x", part: 3, parts: 5, detail: "the local server did not answer" }));
    const base = { lang: "en", cfg: cfg({ voices: { system: { en: "sys-en" } } }), providers: { system: fakeSystem() }, play };
    await assert.rejects(speak({ ...base, text: "   " }), (e) => e.msgKey === "empty_text");
    assert.ok(existsSync(noteFile), "a refused text leaves the note for the next speech");
    const first = await speak({ ...base, text: "Done." });
    assert.ok(first.notes.includes(t("en", "stream_stopped", { part: 3, parts: 5, detail: "the local server did not answer" })));
    assert.equal(existsSync(noteFile), false);
    const second = await speak({ ...base, text: "Done." });
    assert.deepEqual(second.notes, []);
    writeFileSync(noteFile, "{ not json");
    const third = await speak({ ...base, text: "Done." });
    assert.deepEqual(third.notes, [], "a broken note is just deleted");
    assert.equal(existsSync(noteFile), false);
  });
});

// ---- repeat during and after a stream ----

function streamedHome(h, last = {}) {
  mkdirSync(noStore(h), { recursive: true });
  const file = join(noStore(h), "speech.wav");
  writeFileSync(file, wav());
  writeFileSync(lastFile("recaps"), JSON.stringify({ file, at: NOW, speechId: "s1", inProgress: true, runner: { pid: 7, started: NOW }, ...last }));
  return file;
}
const running = () => ({ name: "node", startedAt: NOW });

test("repeat says still speaking while the stream runs", async () => {
  await inHome(async (h) => {
    streamedHome(h);
    const plays = [];
    await assert.rejects(repeat({ play: async (f) => { plays.push(f); }, inspect: running }), (e) => e instanceof SpeakError && e.msgKey === "still_speaking");
    assert.deepEqual(plays, []);
    await assert.rejects(repeat({ play, inspect: () => ({ name: "node", startedAt: NOW + 3600000 }) }).then(() => { throw new Error("played"); }), /played/, "a pid reused later by another program is not the stream");
  });
});

test("repeat after stop plays what was made", async () => {
  await inHome(async (h) => {
    const file = streamedHome(h);
    const plays = [];
    const r = await repeat({ play: async (f) => { plays.push(f); }, inspect: () => null, now: NOW });
    assert.deepEqual(plays, [file]);
    assert.equal(r.played, true);
    assert.deepEqual(r.notes, []);
    assert.ok(existsSync(spokeFile()));
  });
});

test("repeat of a finished speech plays it without asking the system about a process", async () => {
  await inHome(async (h) => {
    const file = streamedHome(h, { inProgress: false });
    const plays = [];
    await repeat({ play: async (f) => { plays.push(f); }, inspect: () => assert.fail("a speech that ended has no process to look for") });
    assert.deepEqual(plays, [file]);
  });
});

test("repeat shows the stream note once, and a still-speaking answer keeps it", async () => {
  await inHome(async (h) => {
    streamedHome(h);
    const noteFile = join(noStore(h), "stream-note.json");
    writeFileSync(noteFile, JSON.stringify({ speechId: "s1", part: 3, parts: 5, detail: "the local server did not answer" }));
    await assert.rejects(repeat({ play, inspect: running }), (e) => e.msgKey === "still_speaking");
    assert.ok(existsSync(noteFile));
    const first = await repeat({ play, inspect: () => null, lang: "pt-BR" });
    assert.deepEqual(first.notes, [t("pt-BR", "stream_stopped", { part: 3, parts: 5, detail: "the local server did not answer" })]);
    assert.equal(existsSync(noteFile), false);
    assert.deepEqual((await repeat({ play, inspect: () => null })).notes, []);
  });
});
