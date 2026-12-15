import { test } from "node:test";
import assert from "node:assert/strict";
import { asProviderError, budget, withTimeout } from "../skills/voice-recap/scripts/lib/deadline.mjs";
import { ProviderError } from "../skills/voice-recap/scripts/providers/errors.mjs";

test("withTimeout raises a timeout and aborts the signal; a fast function passes", async () => {
  let aborted = false;
  await assert.rejects(withTimeout(30, (signal) => { signal.addEventListener("abort", () => { aborted = true; }); return new Promise(() => {}); }), (e) => e.kind === "timeout");
  assert.equal(aborted, true);
  assert.equal(await withTimeout(1000, async () => "ok"), "ok");
});

test("budget counts down from one start and never reaches zero", () => {
  let now = 1000;
  const left = budget(20000, () => now);
  assert.equal(left(), 20000);
  now += 7000;
  assert.equal(left(), 13000);
  now += 99999;
  assert.equal(left(), 1);
});

test("asProviderError: names the service, maps timeouts, hides the key before cutting", () => {
  const kept = asProviderError(new ProviderError("auth"), "k", "minimax");
  assert.equal(kept.kind, "auth");
  assert.equal(kept.provider, "minimax");
  assert.equal(asProviderError(new DOMException("t", "TimeoutError"), "k", "xai").kind, "timeout");
  assert.equal(asProviderError(Object.assign(new Error("x"), { name: "AbortError" }), "k", "xai").kind, "timeout");
  const e = asProviderError(new Error("z".repeat(158) + "test-key-123"), "test-key-123", "xai");
  assert.equal(e.kind, "bad_response");
  assert.ok(!e.detail.includes("test-"), e.detail);
  assert.equal(e.provider, "xai");
});
