import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import * as localServer from "../skills/voice-recap/scripts/providers/local-server.mjs";
import { PROVIDERS } from "../skills/voice-recap/scripts/providers/index.mjs";
import { ProviderError } from "../skills/voice-recap/scripts/providers/errors.mjs";
import { listVoicesCached } from "../skills/voice-recap/scripts/lib/voices.mjs";
import { isWav } from "../skills/voice-recap/scripts/lib/wav.mjs";
import { fakeFetch, wavBytes, bytes, status, json } from "./fake-fetch.mjs";
import { tmpHome, cleanup, withEnv } from "./helpers.mjs";

const { synth, listVoices, kokoroLang, detect } = localServer;
const LOCAL = { url: "http://127.0.0.1:8880/v1", model: "kokoro", command: null };
const SIGNAL = new AbortController().signal;

test("the provider is registered and keyless", () => {
  assert.equal(PROVIDERS["local-server"], localServer);
  assert.deepEqual([localServer.id, localServer.experimental, localServer.needsKey, localServer.local], ["local-server", false, false, true]);
  assert.deepEqual(localServer.supports, { speed: true, style: false });
});

test("synth posts the openai body and returns the wav", async () => {
  const f = fakeFetch(() => bytes(wavBytes()));
  const wav = await synth({ text: "Olá, mundo", voice: "pf_dora", lang: "pt-BR", speed: 1.2, fetch: f, signal: SIGNAL, local: LOCAL });
  assert.equal(isWav(wav), true);
  assert.equal(f.calls.length, 1);
  const c = f.calls[0];
  assert.equal(c.url, "http://127.0.0.1:8880/v1/audio/speech");
  assert.equal(c.init.method, "POST");
  assert.equal(c.headers["content-type"], "application/json");
  assert.deepEqual(c.body, { model: "kokoro", input: "Olá, mundo", voice: "pf_dora", response_format: "wav", speed: 1.2 });
});

test("synth uses the default voice, clamps the speed and tolerates a trailing slash", async () => {
  const f = fakeFetch(() => bytes(wavBytes()));
  await synth({ text: "x", speed: 9, fetch: f, signal: SIGNAL, local: { ...LOCAL, url: "http://localhost:9000/v1/", model: "tts-1" } });
  assert.equal(f.calls[0].url, "http://localhost:9000/v1/audio/speech");
  assert.equal(f.calls[0].body.voice, "af_heart");
  assert.equal(f.calls[0].body.speed, 2);
  assert.equal(f.calls[0].body.model, "tts-1");
});

test("bearer header only when a key exists", async () => {
  const f = fakeFetch(() => bytes(wavBytes()));
  await synth({ text: "x", fetch: f, signal: SIGNAL, local: LOCAL });
  assert.equal(f.calls[0].headers.authorization, undefined);
  await synth({ text: "x", key: "secret-1", fetch: f, signal: SIGNAL, local: LOCAL });
  assert.equal(f.calls[1].headers.authorization, "Bearer secret-1");
  assert.ok(!(f.calls[1].url + JSON.stringify(f.calls[1].body)).includes("secret-1"));
});

test("non-wav answer is bad_response", async () => {
  const f = fakeFetch(() => bytes(Buffer.from("<html>not audio</html>")));
  await assert.rejects(synth({ text: "x", fetch: f, signal: SIGNAL, local: LOCAL }), (e) => e instanceof ProviderError && e.kind === "bad_response");
});

test("http 500 is bad_response with the detail", async () => {
  const f = fakeFetch(() => status(500, JSON.stringify({ detail: "model not loaded" })));
  await assert.rejects(synth({ text: "x", fetch: f, signal: SIGNAL, local: LOCAL }), (e) => e.kind === "bad_response" && /HTTP 500/.test(e.detail) && /model not loaded/.test(e.detail));
});

test("connection refused is network", async () => {
  const f = fakeFetch(() => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }));
  await assert.rejects(synth({ text: "x", fetch: f, signal: SIGNAL, local: LOCAL }), (e) => e.kind === "network" && /ECONNREFUSED/.test(e.detail));
});

test("voices in the three shapes", async () => {
  const shapes = [
    { voices: [{ id: "pf_dora", name: "Dora", lang: "pt-BR" }, { id: "af_heart" }] },
    { voices: ["pf_dora", "af_heart"] },
    ["pf_dora", "af_heart"],
  ];
  for (const body of shapes) {
    const f = fakeFetch(() => json(body));
    const list = await listVoices({ lang: "pt", fetch: f, signal: SIGNAL, local: LOCAL });
    assert.equal(f.calls[0].url, "http://127.0.0.1:8880/v1/audio/voices");
    assert.equal(f.calls[0].init.method, "GET");
    assert.deepEqual(list.map((v) => v.id), ["pf_dora", "af_heart"]);
    assert.equal(list[0].lang, "pt-BR", "a voice with no language gets one from the Kokoro prefix");
    assert.equal(list[1].lang, "en-US");
    assert.equal(list[1].name, "af_heart");
  }
});

test("404 on voices gives an empty list", async () => {
  const f = fakeFetch(() => status(404, "not found"));
  assert.deepEqual(await listVoices({ lang: "pt", fetch: f, signal: SIGNAL, local: LOCAL }), []);
  const g = fakeFetch(() => status(500, "boom"));
  await assert.rejects(listVoices({ lang: "pt", fetch: g, signal: SIGNAL, local: LOCAL }), (e) => e.kind === "bad_response");
});

test("kokoroLang maps pf_dora to pt-BR and unknown to empty", () => {
  const table = { af_heart: "en-US", am_adam: "en-US", bf_emma: "en-GB", bm_george: "en-GB", ef_dora: "es", em_alex: "es", ff_siwis: "fr-FR", hf_alpha: "hi", hm_omega: "hi", if_sara: "it", im_nicola: "it", jf_alpha: "ja", jm_kumo: "ja", pf_dora: "pt-BR", pm_alex: "pt-BR", pm_santa: "pt-BR", zf_xiaobei: "zh", zm_yunjian: "zh" };
  for (const [id, lang] of Object.entries(table)) assert.equal(kokoroLang(id), lang, id);
  for (const id of ["", "x", "my-voice", "qf_x", "pf", "pdora", undefined, 5]) assert.equal(kokoroLang(id), "", String(id));
});

test("detect finds the first answering address", async () => {
  const f = fakeFetch((url) => (url.startsWith("http://127.0.0.1:8880/") ? json({ voices: [{ id: "a" }, { id: "b" }, { id: "c" }] }) : new Error("no")));
  assert.deepEqual(await detect({ fetch: f }), { url: "http://127.0.0.1:8880/v1", voices: 3 });
  assert.equal(f.calls.length, 1);
  const g = fakeFetch((url) => (url.startsWith("http://localhost:8880/") ? json(["a"]) : status(404)));
  assert.deepEqual(await detect({ fetch: g }), { url: "http://localhost:8880/v1", voices: 1 });
  assert.deepEqual(g.calls.map((c) => c.url), ["http://127.0.0.1:8880/v1/audio/voices", "http://localhost:8880/v1/audio/voices"]);
});

test("detect skips an answer that is not a voice list", async () => {
  const f = fakeFetch((url) => (url.includes("127.0.0.1") ? bytes(Buffer.from("<html>hi</html>")) : json({ voices: ["x"] })));
  assert.deepEqual(await detect({ fetch: f }), { url: "http://localhost:8880/v1", voices: 1 });
});

test("detect gives null when nothing answers within the time", async () => {
  const never = () => new Promise(() => {}); // ignores the signal on purpose
  const t0 = Date.now();
  assert.equal(await detect({ fetch: never, timeoutMs: 60 }), null);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(await detect({ fetch: fakeFetch(() => new Error("refused")), timeoutMs: 60 }), null);
});

test("voice cache is per server address", async () => {
  const h = tmpHome();
  await withEnv({ VOICE_RECAP_HOME: h }, async () => {
    let calls = 0;
    const list = async () => { calls++; return [{ id: "a", name: "A", lang: "en-US" }]; };
    const keyA = localServer.cacheKey({ url: "http://127.0.0.1:8880/v1" });
    const keyB = localServer.cacheKey({ url: "http://127.0.0.1:9999/v1" });
    assert.match(keyA, /^local-server-[0-9a-f]{8}$/);
    assert.notEqual(keyA, keyB);
    await listVoicesCached("local-server", "en", list, 1000, { cacheKey: keyA });
    await listVoicesCached("local-server", "en", list, 2000, { cacheKey: keyA });
    assert.equal(calls, 1);
    await listVoicesCached("local-server", "en", list, 3000, { cacheKey: keyB });
    assert.equal(calls, 2, "another address does not reuse the list");
    assert.deepEqual(readdirSync(join(h, "cache")).sort(), [`voices-${keyA}.json`, `voices-${keyB}.json`].sort());
    await listVoicesCached("local-server", "en", list, 4000);
    assert.equal(calls, 3, "without a cacheKey the provider id names the file (as before)");
  });
  cleanup(h);
});
