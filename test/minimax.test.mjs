import { test } from "node:test";
import assert from "node:assert/strict";
import { isWav } from "../skills/voice-recap/scripts/lib/wav.mjs";
import { ProviderError } from "../skills/voice-recap/scripts/providers/errors.mjs";
import { PROVIDERS } from "../skills/voice-recap/scripts/providers/index.mjs";
import * as minimax from "../skills/voice-recap/scripts/providers/minimax.mjs";
import { KEY, fakeFetch, json, status, visibleParts } from "./fake-fetch.mjs";

const base = { text: "Olá, tudo bem?", voice: null, lang: "pt-BR", speed: 1, key: KEY };
const OK = { status_code: 0, status_msg: "success" };
const reply = (hex = "00".repeat(480)) => ({ data: { audio: hex, status: 2 }, extra_info: { audio_sample_rate: 24000 }, base_resp: OK });

test("minimax is registered and verified (not experimental)", () => {
  assert.equal(PROVIDERS.minimax, minimax);
  assert.equal(minimax.id, "minimax");
  assert.equal(minimax.experimental, false);
  assert.deepEqual(minimax.supports, { speed: true, style: false });
});

test("hex PCM becomes a 24 kHz WAV; the key is only in the Authorization header", async () => {
  const fetch = fakeFetch(() => reply());
  const wav = await minimax.synth({ ...base, fetch });
  assert.equal(isWav(wav), true);
  assert.equal(wav.length, 44 + 480);
  assert.equal(wav.readUInt32LE(24), 24000);
  const call = fetch.calls[0];
  assert.equal(call.url, "https://api.minimax.io/v1/t2a_v2");
  assert.equal(call.init.method, "POST");
  assert.equal(call.headers.authorization, `Bearer ${KEY}`);
  assert.equal(visibleParts(call).includes(KEY), false);
});

test("request body: model, hex output, PCM 24 kHz mono, voice and speed", async () => {
  const fetch = fakeFetch(() => reply());
  await minimax.synth({ ...base, voice: "Portuguese_SentimentalLady", speed: 3, fetch });
  const { body } = fetch.calls[0];
  assert.equal(body.model, "speech-2.8-turbo");
  assert.equal(body.text, "Olá, tudo bem?");
  assert.equal(body.stream, false);
  assert.equal(body.output_format, "hex");
  assert.deepEqual(body.voice_setting, { voice_id: "Portuguese_SentimentalLady", speed: 2 });
  assert.deepEqual(body.audio_setting, { format: "pcm", sample_rate: 24000, channel: 1 });
  assert.equal(body.language_boost, "Portuguese");
  const slow = fakeFetch(() => reply());
  await minimax.synth({ ...base, speed: 0.1, fetch: slow });
  assert.equal(slow.calls[0].body.voice_setting.speed, 0.5);
});

test("a default voice follows the language when none is saved", async () => {
  const pt = fakeFetch(() => reply());
  await minimax.synth({ ...base, fetch: pt });
  assert.match(pt.calls[0].body.voice_setting.voice_id, /^Portuguese_/);
  const ja = fakeFetch(() => reply());
  await minimax.synth({ ...base, lang: "ja", fetch: ja });
  assert.ok(ja.calls[0].body.voice_setting.voice_id.length > 0);
  assert.equal(ja.calls[0].body.language_boost, "Japanese");
  const xx = fakeFetch(() => reply());
  await minimax.synth({ ...base, lang: "xx", fetch: xx });
  assert.equal(xx.calls[0].body.language_boost, "auto");
});

test("base_resp status codes map to provider errors, even with HTTP 200", async () => {
  const cases = [
    [1004, "login fail: Please carry the API secret key", "auth"],
    [2049, "invalid api key", "auth"],
    [1008, "insufficient balance", "quota"],
    [1002, "rate limit exceeded", "rate_limit"],
    [1039, "TPM rate limit exceeded", "rate_limit"],
    [9999, "Your account balance is not enough", "quota"],
    [1001, "timeout", "timeout"],
    [2013, "invalid params", "bad_response"],
  ];
  for (const [code, msg, kind] of cases) {
    const fetch = fakeFetch(() => ({ data: null, base_resp: { status_code: code, status_msg: msg } }));
    await assert.rejects(minimax.synth({ ...base, fetch }), (e) => e instanceof ProviderError && e.kind === kind, `${code}`);
  }
});

test("HTTP errors: 401 is auth, 429 is rate_limit; network and abort are mapped; the key is never echoed", async () => {
  await assert.rejects(minimax.synth({ ...base, fetch: fakeFetch(() => status(401)) }), (e) => e.kind === "auth");
  await assert.rejects(minimax.synth({ ...base, fetch: fakeFetch(() => status(429)) }), (e) => e.kind === "rate_limit");
  await assert.rejects(minimax.synth({ ...base, fetch: fakeFetch(() => new TypeError("fetch failed")) }), (e) => e.kind === "network");
  const abort = Object.assign(new Error("x"), { name: "AbortError" });
  await assert.rejects(minimax.synth({ ...base, fetch: fakeFetch(() => abort) }), (e) => e.kind === "timeout");
  const echo = fakeFetch(() => ({ data: null, base_resp: { status_code: 2013, status_msg: `bad ${KEY}` } }));
  await assert.rejects(minimax.synth({ ...base, fetch: echo }), (e) => e.kind === "bad_response" && !e.message.includes(KEY));
});

test("missing, empty or non-hex audio is bad_response", async () => {
  for (const out of [{ base_resp: OK }, { data: { audio: "" }, base_resp: OK }, { data: { audio: "zz" }, base_resp: OK }, { data: { audio: "abc" }, base_resp: OK }]) {
    await assert.rejects(minimax.synth({ ...base, fetch: fakeFetch(() => out) }), (e) => e.kind === "bad_response");
  }
  await assert.rejects(minimax.synth({ ...base, fetch: fakeFetch(() => status(200, "<html>")) }), (e) => e.kind === "bad_response");
});

test("listVoices reads the system voices and derives the language from the id prefix", async () => {
  const fetch = fakeFetch(() => json({ system_voice: [
    { voice_id: "English_Graceful_Lady", voice_name: "Graceful Lady", description: ["x"] },
    { voice_id: "Portuguese_SentimentalLady", voice_name: "Sentimental Lady" },
    { voice_id: "Chinese (Mandarin)_Lyrical_Voice", voice_name: "Lyrical" },
    { voice_id: "Arrogant_Miss", voice_name: "Arrogant Miss" },
  ], base_resp: OK }));
  const list = await minimax.listVoices({ lang: "pt-BR", key: KEY, fetch });
  assert.deepEqual(list[0], { id: "English_Graceful_Lady", name: "Graceful Lady", lang: "en" });
  assert.equal(list[1].lang, "pt");
  assert.equal(list[2].lang, "zh");
  assert.equal(list[3].lang, "");
  const call = fetch.calls[0];
  assert.equal(call.url, "https://api.minimax.io/v1/get_voice");
  assert.deepEqual(call.body, { voice_type: "system" });
  assert.equal(call.headers.authorization, `Bearer ${KEY}`);
});
