import { test } from "node:test";
import assert from "node:assert/strict";
import { ProviderError, kindFromStatus, tagProvider } from "../skills/voice-recap/scripts/providers/errors.mjs";
import { scrub, send } from "../skills/voice-recap/scripts/providers/http.mjs";
import * as google from "../skills/voice-recap/scripts/providers/google.mjs";
import { MESSAGES, t } from "../skills/voice-recap/scripts/lib/i18n.mjs";
import { KEY, fakeFetch, status } from "./fake-fetch.mjs";

const base = { text: "Olá", voice: null, lang: "pt-BR", speed: 1, key: KEY, keyName: "GOOGLE_API_KEY" };

test("kindFromStatus: 429 is a rate limit, 402 is no credit, 401 and 403 are auth", () => {
  assert.equal(kindFromStatus(429), "rate_limit");
  assert.equal(kindFromStatus(402), "quota");
  assert.equal(kindFromStatus(401), "auth");
  assert.equal(kindFromStatus(403), "auth");
  assert.equal(kindFromStatus(200), null);
  assert.equal(kindFromStatus(500), "bad_response");
});

test("tagProvider puts the service id on a ProviderError once, and ignores other errors", () => {
  const e = tagProvider(new ProviderError("no_key"), "minimax");
  assert.equal(e.provider, "minimax");
  assert.equal(tagProvider(e, "system").provider, "minimax", "the first id stays");
  const plain = new Error("x");
  assert.equal(tagProvider(plain, "minimax"), plain);
  assert.equal(plain.provider, undefined);
});

test("scrub hides the key first and cuts afterwards, so a key near the cut never leaks", () => {
  const text = "x".repeat(92) + KEY + " and some more words after it";
  const out = scrub(text, KEY);
  assert.ok(!out.includes("test-k") && !out.includes("key-123"), out);
  assert.ok(out.includes("***"));
  assert.ok(out.length <= 100);
  assert.equal(scrub("  a   b \n c ", KEY), "a b c");
  assert.equal(scrub(undefined, KEY), "");
});

test("a network failure carries a short reason with the key hidden; a TimeoutError is a timeout", async () => {
  const dns = Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
  await assert.rejects(send(fakeFetch(() => dns), "https://x.test", {}, { key: KEY }), (e) => e.kind === "network" && e.detail === "ENOTFOUND");
  const echo = Object.assign(new TypeError("fetch failed"), { cause: { message: `connect failed for ${KEY}` } });
  await assert.rejects(send(fakeFetch(() => echo), "https://x.test", {}, { key: KEY }), (e) => e.kind === "network" && !JSON.stringify(e).includes(KEY) && e.detail.includes("***"));
  const bare = new TypeError("fetch failed");
  await assert.rejects(send(fakeFetch(() => bare), "https://x.test", {}, { key: KEY }), (e) => e.kind === "network" && e.detail === "fetch failed");
  const slow = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  await assert.rejects(send(fakeFetch(() => slow), "https://x.test", {}, { key: KEY }), (e) => e.kind === "timeout");
});

test("google: API off or billing off (HTTP 403) is its own setup problem, not a wrong key", async () => {
  const off = JSON.stringify({ error: { code: 403, message: "Cloud Text-to-Speech API has not been used in project 123 before or it is disabled.", status: "PERMISSION_DENIED" } });
  await assert.rejects(google.synth({ ...base, fetch: fakeFetch(() => status(403, off)) }), (e) => e.kind === "google_setup");
  const billing = JSON.stringify({ error: { message: "This API method requires billing to be enabled." } });
  await assert.rejects(google.synth({ ...base, fetch: fakeFetch(() => status(403, billing)) }), (e) => e.kind === "google_setup");
  await assert.rejects(google.listVoices({ lang: "pt-BR", key: KEY, keyName: "GOOGLE_API_KEY", fetch: fakeFetch(() => status(403, off)) }), (e) => e.kind === "google_setup");
  await assert.rejects(google.synth({ ...base, fetch: fakeFetch(() => status(403, "{}")) }), (e) => e.kind === "auth", "a plain 403 is still auth");
});

test("new messages exist in both languages, in plain words", () => {
  for (const k of ["rate_limit", "google_setup", "not_played", "config_broken", "saved_voice_gone"]) {
    assert.ok(k in MESSAGES.en && k in MESSAGES.pt, k);
  }
  assert.match(t("en", "rate_limit", { provider: "xai" }), /Wait a minute/i);
  assert.match(t("pt", "rate_limit", { provider: "xai" }), /espere um minuto/i);
  assert.doesNotMatch(t("en", "rate_limit", { provider: "xai" }), /credit/i, "not the no-credit message");
  for (const lang of ["en", "pt"]) {
    const m = t(lang, "google_setup", { provider: "google" });
    assert.ok(m.includes("https://console.cloud.google.com/"), m);
    assert.match(m, lang === "en" ? /billing/i : /faturamento/i);
  }
});

test("the network message shows the short reason; an empty reason leaves no empty brackets", () => {
  assert.match(t("en", "network", { provider: "xai", detail: "ENOTFOUND" }), /ENOTFOUND/);
  assert.match(t("pt", "network", { provider: "xai", detail: "ENOTFOUND" }), /ENOTFOUND/);
  for (const lang of ["en", "pt"]) {
    assert.doesNotMatch(t(lang, "network", { provider: "xai", detail: "" }), /\(\)/);
    assert.doesNotMatch(t(lang, "bad_response", { provider: "xai", detail: "" }), /\(\)/);
  }
});
