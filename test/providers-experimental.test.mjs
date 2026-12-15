import { test } from "node:test";
import assert from "node:assert/strict";
import { isWav } from "../skills/voice-recap/scripts/lib/wav.mjs";
import { ProviderError } from "../skills/voice-recap/scripts/providers/errors.mjs";
import { PROVIDERS } from "../skills/voice-recap/scripts/providers/index.mjs";
import * as gemini from "../skills/voice-recap/scripts/providers/gemini.mjs";
import * as elevenlabs from "../skills/voice-recap/scripts/providers/elevenlabs.mjs";
import * as mistral from "../skills/voice-recap/scripts/providers/mistral.mjs";
import * as xai from "../skills/voice-recap/scripts/providers/xai.mjs";
import { KEY, bytes, fakeFetch, json, status, visibleParts, wavBytes } from "./fake-fetch.mjs";

const base = { text: "Hello there", voice: null, lang: "en", speed: 1, style: "", key: KEY };
const wavB64 = () => wavBytes().toString("base64");

// One happy response per provider, as its documentation describes it.
const HAPPY = {
  gemini: () => json({ steps: [{ type: "model_output", content: [{ type: "audio", data: wavB64() }] }] }),
  elevenlabs: () => bytes(wavBytes()),
  mistral: () => json({ audio_data: wavB64() }),
  xai: () => bytes(wavBytes()),
};
const MODS = { gemini, elevenlabs, mistral, xai };
const HEADER = { gemini: "x-goog-api-key", elevenlabs: "xi-api-key", mistral: "authorization", xai: "authorization" };

test("all four are registered and marked experimental", () => {
  for (const [id, mod] of Object.entries(MODS)) {
    assert.equal(PROVIDERS[id], mod);
    assert.equal(mod.id, id);
    assert.equal(mod.experimental, true);
  }
});

for (const [id, mod] of Object.entries(MODS)) {
  test(`${id}: happy path returns a WAV; the key is only in its header`, async () => {
    const fetch = fakeFetch(HAPPY[id]);
    const wav = await mod.synth({ ...base, fetch });
    assert.equal(isWav(wav), true);
    assert.equal(fetch.calls.length, 1);
    const call = fetch.calls[0];
    assert.ok(call.url.startsWith("https://"));
    assert.ok(call.headers[HEADER[id]].includes(KEY), "key sent in the documented header");
    assert.equal(visibleParts(call).includes(KEY), false, "key is not in the URL or the body");
    assert.equal(call.init.method, "POST");
  });

  test(`${id}: 401 is auth, 403 is auth, 429 is rate_limit, 402 is quota`, async () => {
    for (const [code, kind] of [[401, "auth"], [403, "auth"], [429, "rate_limit"], [402, "quota"]]) {
      const fetch = fakeFetch(() => status(code, "{}"));
      await assert.rejects(mod.synth({ ...base, fetch }), (e) => e instanceof ProviderError && e.kind === kind, `${code}`);
    }
  });

  test(`${id}: a network failure is network, an abort is timeout, an echoed key is scrubbed`, async () => {
    await assert.rejects(mod.synth({ ...base, fetch: fakeFetch(() => new TypeError("fetch failed")) }), (e) => e.kind === "network");
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    await assert.rejects(mod.synth({ ...base, fetch: fakeFetch(() => abort) }), (e) => e.kind === "timeout");
    const echo = fakeFetch(() => status(400, JSON.stringify({ error: { message: `bad key ${KEY} here` } })));
    await assert.rejects(mod.synth({ ...base, fetch: echo }), (e) => e.kind === "bad_response" && !e.message.includes(KEY));
  });

  test(`${id}: a reply with no usable audio is bad_response`, async () => {
    const empty = id === "gemini" ? json({ steps: [] }) : id === "mistral" ? json({}) : bytes(Buffer.alloc(0));
    await assert.rejects(mod.synth({ ...base, fetch: fakeFetch(() => empty) }), (e) => e.kind === "bad_response");
  });
}

test("gemini: model, voice and style follow the documented body", async () => {
  const fetch = fakeFetch(HAPPY.gemini);
  await gemini.synth({ ...base, voice: "Puck", style: "calm", fetch });
  const { url, body } = fetch.calls[0];
  assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/interactions");
  assert.equal(body.model, "gemini-3.8-flash-lite-tts");
  assert.deepEqual(body.generation_config.speech_config, [{ voice: "Puck" }]);
  assert.equal(body.response_format.type, "audio");
  const item = body.input[0].content[0];
  assert.equal(item.text, "Hello there");
  assert.deepEqual(item.annotations, [{ type: "speech_metadata", style: "calm" }]);
});

test("gemini: default voice is Kore and an empty style sends no annotation", async () => {
  const fetch = fakeFetch(HAPPY.gemini);
  await gemini.synth({ ...base, fetch });
  const { body } = fetch.calls[0];
  assert.deepEqual(body.generation_config.speech_config, [{ voice: "Kore" }]);
  assert.equal(body.input[0].content[0].annotations, undefined);
  assert.equal(gemini.supports.style, true);
});

test("gemini: takes the last audio block of the model output; text-only output is bad_response", async () => {
  const other = Buffer.from("not used").toString("base64");
  const fetch = fakeFetch(() => json({ steps: [
    { type: "user_input", content: [{ type: "text", text: "x" }] },
    { type: "model_output", content: [{ type: "audio", data: other }, { type: "audio", data: wavB64() }] },
  ] }));
  assert.equal(isWav(await gemini.synth({ ...base, fetch })), true);
  const textOnly = fakeFetch(() => json({ steps: [{ type: "model_output", content: [{ type: "text", text: "no" }] }] }));
  await assert.rejects(gemini.synth({ ...base, fetch: textOnly }), (e) => e.kind === "bad_response");
});

test("gemini: listVoices maps the voices array", async () => {
  const fetch = fakeFetch(() => json({ voices: [{ id: "Kore", display_name: "Kore", language_code: "pt-BR" }, { id: "Puck", display_name: "Puck", language_code: "pt-BR" }] }));
  const list = await gemini.listVoices({ lang: "pt-BR", key: KEY, fetch });
  assert.deepEqual(list[0], { id: "Kore", name: "Kore", lang: "pt-BR" });
  assert.equal(list.length, 2);
  const { url, headers } = fetch.calls[0];
  assert.ok(url.startsWith("https://generativelanguage.googleapis.com/v1beta/voices?"));
  assert.ok(url.includes("language_code=pt-BR"));
  assert.equal(headers["x-goog-api-key"], KEY);
  assert.equal(url.includes(KEY), false);
});

test("elevenlabs: wav_24000 in the query, model and speed in the body; speed stays in the safe range", async () => {
  const fetch = fakeFetch(HAPPY.elevenlabs);
  await elevenlabs.synth({ ...base, voice: "voice/abc 1", speed: 2, fetch });
  const { url, body } = fetch.calls[0];
  assert.equal(url, "https://api.elevenlabs.io/v1/text-to-speech/voice%2Fabc%201?output_format=wav_24000");
  assert.equal(body.model_id, "eleven_v4_turbo");
  assert.equal(body.text, "Hello there");
  assert.equal(body.voice_settings.speed, 1.2);
  const slow = fakeFetch(HAPPY.elevenlabs);
  await elevenlabs.synth({ ...base, speed: 0.5, fetch: slow });
  assert.equal(slow.calls[0].body.voice_settings.speed, 0.7);
  const normal = fakeFetch(HAPPY.elevenlabs);
  await elevenlabs.synth({ ...base, speed: 1.1, fetch: normal });
  assert.equal(normal.calls[0].body.voice_settings.speed, 1.1);
});

test("elevenlabs: a default voice is used when none is saved; a non-WAV answer is bad_response", async () => {
  const fetch = fakeFetch(HAPPY.elevenlabs);
  await elevenlabs.synth({ ...base, fetch });
  assert.match(fetch.calls[0].url, /\/v1\/text-to-speech\/[A-Za-z0-9]+\?output_format=wav_24000$/);
  const mp3 = fakeFetch(() => bytes(Buffer.from("ID3....")));
  await assert.rejects(elevenlabs.synth({ ...base, fetch: mp3 }), (e) => e.kind === "bad_response");
});

test("elevenlabs: listVoices reads /v2/voices and puts voices verified for the language first", async () => {
  const fetch = fakeFetch(() => json({ voices: [
    { voice_id: "v-en", name: "Anna", verified_languages: [{ language: "en", locale: "en-US" }] },
    { voice_id: "v-pt", name: "Bia", verified_languages: [{ language: "pt", locale: "pt-BR" }] },
    { voice_id: "v-none", name: "Cris" },
  ], has_more: false }));
  const list = await elevenlabs.listVoices({ lang: "pt-BR", key: KEY, fetch });
  assert.equal(list[0].id, "v-pt");
  assert.deepEqual(list.map((v) => v.id).sort(), ["v-en", "v-none", "v-pt"]);
  assert.ok(list.every((v) => v.lang === "pt-BR"));
  assert.ok(fetch.calls[0].url.startsWith("https://api.elevenlabs.io/v2/voices?"));
  assert.equal(fetch.calls[0].headers["xi-api-key"], KEY);
});

test("mistral: documented body, voice only when saved, base64 audio_data", async () => {
  const fetch = fakeFetch(HAPPY.mistral);
  await mistral.synth({ ...base, voice: "gb_jane_neutral", fetch });
  const { url, body, headers } = fetch.calls[0];
  assert.equal(url, "https://api.mistral.ai/v1/audio/speech");
  assert.deepEqual(body, { model: "voxtral-mini-tts-3-0", input: "Hello there", voice_id: "gb_jane_neutral", response_format: "wav" });
  assert.equal(headers.authorization, `Bearer ${KEY}`);
  const none = fakeFetch(HAPPY.mistral);
  await mistral.synth({ ...base, fetch: none });
  assert.equal("voice_id" in none.calls[0].body, false);
});

test("mistral: a PCM-looking answer that is not WAV is bad_response; listVoices flattens languages", async () => {
  const raw = fakeFetch(() => json({ audio_data: Buffer.alloc(100).toString("base64") }));
  await assert.rejects(mistral.synth({ ...base, fetch: raw }), (e) => e.kind === "bad_response");
  const fetch = fakeFetch(() => json({ items: [
    { id: "id-1", slug: "fr_marie_neutral", name: "Marie", languages: ["fr"] },
    { id: "voice_480", slug: null, name: "Voz", languages: ["pt", "pt-BR"] },
  ] }));
  const list = await mistral.listVoices({ lang: "pt", key: KEY, fetch });
  assert.deepEqual(list, [
    { id: "fr_marie_neutral", name: "Marie", lang: "fr" },
    { id: "voice_480", name: "Voz", lang: "pt" },
    { id: "voice_480", name: "Voz", lang: "pt-BR" },
  ]);
  assert.ok(fetch.calls[0].url.startsWith("https://api.mistral.ai/v1/audio/voices?"));
});

test("xai: body follows the docs and speed is capped at 1.5 (floor 0.7)", async () => {
  const fetch = fakeFetch(HAPPY.xai);
  await xai.synth({ ...base, lang: "pt-BR", speed: 2, fetch });
  const { url, body, headers } = fetch.calls[0];
  assert.equal(url, "https://api.x.ai/v1/tts");
  assert.equal(body.text, "Hello there");
  assert.equal(body.voice_id, "eve");
  assert.equal(body.language, "pt-BR");
  assert.equal(body.speed, 1.5);
  assert.deepEqual(body.output_format, { codec: "wav", sample_rate: 24000 });
  assert.equal(headers.authorization, `Bearer ${KEY}`);
  const slow = fakeFetch(HAPPY.xai);
  await xai.synth({ ...base, speed: 0.5, fetch: slow });
  assert.equal(slow.calls[0].body.speed, 0.7);
  assert.equal(xai.supports.speed, true);
});

test("xai: listVoices keeps eve first and tags voices with the asked language", async () => {
  const fetch = fakeFetch(() => json({ voices: [{ voice_id: "ara", name: "Ara" }, { voice_id: "eve", name: "Eve" }] }));
  const list = await xai.listVoices({ lang: "pt-BR", key: KEY, fetch });
  assert.deepEqual(list[0], { id: "eve", name: "Eve", lang: "pt-BR" });
  assert.equal(list.length, 2);
  assert.equal(fetch.calls[0].url, "https://api.x.ai/v1/tts/voices");
  assert.equal(fetch.calls[0].init.method ?? "GET", "GET");
});
