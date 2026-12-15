import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isWav } from "../skills/voice-recap/scripts/lib/wav.mjs";
import { ProviderError } from "../skills/voice-recap/scripts/providers/errors.mjs";
import { PROVIDERS } from "../skills/voice-recap/scripts/providers/index.mjs";
import * as google from "../skills/voice-recap/scripts/providers/google.mjs";
import { clearTokenCache, serviceAccountToken } from "../skills/voice-recap/scripts/providers/google-jwt.mjs";
import { KEY, fakeFetch, json, status, visibleParts, wavBytes } from "./fake-fetch.mjs";
import { cleanup, tmpHome } from "./helpers.mjs";

const TOKEN_URI = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/cloud-platform";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" });

// A service-account file in a folder with a space and an accent.
function saFile(dir, extra = {}) {
  const sub = join(dir, "contas ção");
  mkdirSync(sub, { recursive: true });
  const file = join(sub, `sa-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(file, JSON.stringify({ type: "service_account", client_email: "tts@proj.iam.gserviceaccount.com", private_key: PEM, private_key_id: "kid-1", token_uri: TOKEN_URI, ...extra }));
  return file;
}

const decode = (part) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
const tokenReply = (token = "ya29.test", expires = 3600) => json({ access_token: token, expires_in: expires, token_type: "Bearer" });
const audioReply = () => json({ audioContent: wavBytes().toString("base64") });
const base = { text: "Olá, tudo bem?", voice: null, lang: "pt-BR", speed: 1, key: KEY, keyName: "GOOGLE_API_KEY" };

test("google is registered and not experimental", () => {
  assert.equal(PROVIDERS.google, google);
  assert.equal(google.id, "google");
  assert.equal(google.experimental, false);
  assert.deepEqual(google.supports, { speed: true, style: false });
});

test("serviceAccountToken signs a verifiable RS256 JWT with the right claims and swaps it at token_uri", async () => {
  clearTokenCache();
  const dir = tmpHome("sa");
  try {
    const file = saFile(dir);
    const fetch = fakeFetch(() => tokenReply("ya29.abc"));
    const now = Date.UTC(2026, 11, 14, 12, 0, 0);
    const token = await serviceAccountToken(file, { fetch, now });
    assert.equal(token, "ya29.abc");
    const call = fetch.calls[0];
    assert.equal(call.url, TOKEN_URI);
    assert.equal(call.init.method, "POST");
    assert.equal(call.headers["content-type"], "application/x-www-form-urlencoded");
    const form = new URLSearchParams(call.body);
    assert.equal(form.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
    const [h, p, s] = form.get("assertion").split(".");
    assert.deepEqual(decode(h), { alg: "RS256", typ: "JWT", kid: "kid-1" });
    const claims = decode(p);
    assert.equal(claims.iss, "tts@proj.iam.gserviceaccount.com");
    assert.equal(claims.scope, SCOPE);
    assert.equal(claims.aud, TOKEN_URI);
    assert.equal(claims.iat, Math.floor(now / 1000));
    assert.equal(claims.exp - claims.iat, 3600);
    const ok = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s, "base64url"));
    assert.equal(ok, true);
  } finally { cleanup(dir); }
});

test("the token is cached until 5 minutes before it expires", async () => {
  clearTokenCache();
  const dir = tmpHome("sa");
  try {
    const file = saFile(dir);
    const fetch = fakeFetch((url, init, n) => tokenReply(`tok-${n}`));
    const t0 = Date.UTC(2026, 11, 14, 12, 0, 0);
    assert.equal(await serviceAccountToken(file, { fetch, now: t0 }), "tok-1");
    assert.equal(await serviceAccountToken(file, { fetch, now: t0 + 54 * 60000 }), "tok-1");
    assert.equal(fetch.calls.length, 1);
    assert.equal(await serviceAccountToken(file, { fetch, now: t0 + 56 * 60000 }), "tok-2");
    assert.equal(fetch.calls.length, 2);
  } finally { cleanup(dir); }
});

test("a missing, broken or incomplete service account file is auth, without leaking its content", async () => {
  clearTokenCache();
  const dir = tmpHome("sa");
  try {
    const fetch = fakeFetch(() => assert.fail("must not reach the network"));
    await assert.rejects(serviceAccountToken(join(dir, "nope.json"), { fetch }), (e) => e instanceof ProviderError && e.kind === "auth");
    const bad = saFile(dir, { private_key: "not a key" });
    await assert.rejects(serviceAccountToken(bad, { fetch }), (e) => e.kind === "auth" && !e.message.includes("not a key"));
    const missing = saFile(dir, { client_email: undefined });
    await assert.rejects(serviceAccountToken(missing, { fetch }), (e) => e.kind === "auth");
  } finally { cleanup(dir); }
});

test("token endpoint answers: 400/401 is auth, 5xx is bad_response, no token is bad_response", async () => {
  clearTokenCache();
  const dir = tmpHome("sa");
  try {
    const file = saFile(dir);
    const grant = fakeFetch(() => status(400, JSON.stringify({ error: "invalid_grant", error_description: "Invalid JWT Signature." })));
    await assert.rejects(serviceAccountToken(file, { fetch: grant }), (e) => e.kind === "auth");
    await assert.rejects(serviceAccountToken(file, { fetch: fakeFetch(() => status(401)) }), (e) => e.kind === "auth");
    await assert.rejects(serviceAccountToken(file, { fetch: fakeFetch(() => status(503)) }), (e) => e.kind === "bad_response");
    await assert.rejects(serviceAccountToken(file, { fetch: fakeFetch(() => json({})) }), (e) => e.kind === "bad_response");
  } finally { cleanup(dir); }
});

test("with an API key: header x-goog-api-key, the token endpoint is never called, key not in URL or body", async () => {
  const fetch = fakeFetch(audioReply);
  const wav = await google.synth({ ...base, fetch });
  assert.equal(isWav(wav), true);
  assert.equal(fetch.calls.length, 1);
  const call = fetch.calls[0];
  assert.equal(call.url, "https://texttospeech.googleapis.com/v1/text:synthesize");
  assert.equal(call.headers["x-goog-api-key"], KEY);
  assert.equal(call.headers.authorization, undefined);
  assert.equal(visibleParts(call).includes(KEY), false);
  assert.equal(call.url.includes("oauth2"), false);
});

test("request body: Chirp 3 HD voice, LINEAR16, speakingRate follows speed", async () => {
  const fetch = fakeFetch(audioReply);
  await google.synth({ ...base, speed: 1.25, fetch });
  const { body } = fetch.calls[0];
  assert.deepEqual(body.input, { text: "Olá, tudo bem?" });
  assert.deepEqual(body.voice, { languageCode: "pt-BR", name: "pt-BR-Chirp3-HD-Kore" });
  assert.equal(body.audioConfig.audioEncoding, "LINEAR16");
  assert.equal(body.audioConfig.speakingRate, 1.25);
  const bare = fakeFetch(audioReply);
  await google.synth({ ...base, lang: "pt", voice: "pt-BR-Chirp3-HD-Puck", fetch: bare });
  assert.deepEqual(bare.calls[0].body.voice, { languageCode: "pt-BR", name: "pt-BR-Chirp3-HD-Puck" });
  const en = fakeFetch(audioReply);
  await google.synth({ ...base, lang: "en", fetch: en });
  assert.equal(en.calls[0].body.voice.name, "en-US-Chirp3-HD-Kore");
});

test("with a service account file: Bearer token from the exchange, no API key header", async () => {
  clearTokenCache();
  const dir = tmpHome("sa");
  try {
    const file = saFile(dir);
    const fetch = fakeFetch((url) => (url === TOKEN_URI ? tokenReply("ya29.zzz") : audioReply()));
    await google.synth({ ...base, key: file, keyName: "GOOGLE_APPLICATION_CREDENTIALS", fetch });
    assert.equal(fetch.calls.length, 2);
    assert.equal(fetch.calls[0].url, TOKEN_URI);
    const synthCall = fetch.calls[1];
    assert.equal(synthCall.headers.authorization, "Bearer ya29.zzz");
    assert.equal(synthCall.headers["x-goog-api-key"], undefined);
    assert.equal(visibleParts(synthCall).includes("ya29.zzz"), false);
  } finally { cleanup(dir); }
});

test("errors: 403 is auth, 429 is rate_limit, an invalid API key (HTTP 400) is auth, network and abort are mapped", async () => {
  await assert.rejects(google.synth({ ...base, fetch: fakeFetch(() => status(403, "{}")) }), (e) => e.kind === "auth");
  await assert.rejects(google.synth({ ...base, fetch: fakeFetch(() => status(429)) }), (e) => e.kind === "rate_limit");
  const invalid = status(400, JSON.stringify({ error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } }));
  await assert.rejects(google.synth({ ...base, fetch: fakeFetch(() => invalid) }), (e) => e.kind === "auth");
  const other = status(400, JSON.stringify({ error: { message: "Voice does not exist" } }));
  await assert.rejects(google.synth({ ...base, fetch: fakeFetch(() => other) }), (e) => e.kind === "bad_response");
  await assert.rejects(google.synth({ ...base, fetch: fakeFetch(() => new TypeError("fetch failed")) }), (e) => e.kind === "network");
  const abort = Object.assign(new Error("x"), { name: "AbortError" });
  await assert.rejects(google.synth({ ...base, fetch: fakeFetch(() => abort) }), (e) => e.kind === "timeout");
});

test("no audioContent, a non-WAV payload, or text over 5,000 bytes is bad_response (and never hits the network)", async () => {
  await assert.rejects(google.synth({ ...base, fetch: fakeFetch(() => json({})) }), (e) => e.kind === "bad_response");
  const raw = json({ audioContent: Buffer.alloc(64).toString("base64") });
  await assert.rejects(google.synth({ ...base, fetch: fakeFetch(() => raw) }), (e) => e.kind === "bad_response");
  const fetch = fakeFetch(() => assert.fail("must not call"));
  await assert.rejects(google.synth({ ...base, text: "é".repeat(2600), fetch }), (e) => e.kind === "bad_response" && /5,?000/.test(e.detail));
});

test("listVoices keeps only Chirp 3 HD voices for the language", async () => {
  const fetch = fakeFetch(() => json({ voices: [
    { languageCodes: ["pt-BR"], name: "pt-BR-Standard-A", ssmlGender: "FEMALE" },
    { languageCodes: ["pt-BR"], name: "pt-BR-Chirp3-HD-Kore", ssmlGender: "FEMALE" },
    { languageCodes: ["pt-BR"], name: "pt-BR-Chirp3-HD-Puck", ssmlGender: "MALE" },
  ] }));
  const list = await google.listVoices({ lang: "pt-BR", key: KEY, keyName: "GOOGLE_API_KEY", fetch });
  assert.deepEqual(list, [
    { id: "pt-BR-Chirp3-HD-Kore", name: "Kore", lang: "pt-BR" },
    { id: "pt-BR-Chirp3-HD-Puck", name: "Puck", lang: "pt-BR" },
  ]);
  const { url, headers } = fetch.calls[0];
  assert.equal(url, "https://texttospeech.googleapis.com/v1/voices?languageCode=pt-BR");
  assert.equal(headers["x-goog-api-key"], KEY);
});
