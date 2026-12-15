import { test } from "node:test";
import assert from "node:assert/strict";
import { pickVoice, resolveVoice, listVoicesCached } from "../skills/voice-recap/scripts/lib/voices.mjs";
import { ProviderError } from "../skills/voice-recap/scripts/providers/errors.mjs";
import { tmpHome, cleanup, withEnv } from "./helpers.mjs";

const LIST = [
  { id: "a", name: "A", lang: "en-US" },
  { id: "b", name: "B", lang: "pt-PT" },
  { id: "c", name: "C", lang: "pt-BR" },
];

test("pickVoice prefers the exact region, then the language", () => {
  assert.equal(pickVoice(LIST, "pt-BR").id, "c");
  assert.equal(pickVoice(LIST, "pt").id, "b");
  assert.equal(pickVoice(LIST, "pt_br").id, "c");
  assert.equal(pickVoice(LIST, "ja"), null);
  assert.equal(pickVoice([], "en"), null);
});

test("resolveVoice: saved wins, then first of the language, then langMissing", () => {
  const cfg = { voices: { gemini: { pt: "Kore" } } };
  assert.deepEqual(resolveVoice(cfg, "gemini", "pt-BR", LIST), { id: "Kore", name: "Kore", auto: false, langMissing: false });
  const auto = resolveVoice({ voices: {} }, "system", "pt-BR", LIST);
  assert.equal(auto.id, "c");
  assert.equal(auto.auto, true);
  const miss = resolveVoice({ voices: {} }, "system", "ja", LIST);
  assert.deepEqual([miss.id, miss.auto, miss.langMissing], [null, false, true]);
  const unknown = resolveVoice({ voices: {} }, "system", "ja", null);
  assert.deepEqual([unknown.id, unknown.langMissing], [null, false]);
});

test("listVoicesCached lists once within 7 days, again after", async () => {
  const h = tmpHome();
  await withEnv({ VOICE_RECAP_HOME: h }, async () => {
    let calls = 0;
    const fetchList = async () => { calls++; return LIST; };
    const t0 = 1_000_000;
    assert.deepEqual(await listVoicesCached("gemini", "pt", fetchList, t0), LIST);
    await listVoicesCached("gemini", "pt", fetchList, t0 + 6 * 86400000);
    assert.equal(calls, 1);
    await listVoicesCached("gemini", "en", fetchList, t0 + 1000);
    assert.equal(calls, 2, "a different language is a different slot");
    await listVoicesCached("gemini", "pt", fetchList, t0 + 8 * 86400000);
    assert.equal(calls, 3, "after 7 days it lists again");
  });
  cleanup(h);
});

test("a failed listing is remembered for 5 minutes when asked, and never served to a plain request", async () => {
  const h = tmpHome();
  await withEnv({ VOICE_RECAP_HOME: h }, async () => {
    let calls = 0;
    const down = async () => { calls++; throw new ProviderError("network", "ENOTFOUND"); };
    const t0 = 2_000_000;
    await assert.rejects(listVoicesCached("xai", "en", down, t0, { cacheFailure: true }), (e) => e.kind === "network");
    await assert.rejects(listVoicesCached("xai", "en", down, t0 + 4 * 60000, { cacheFailure: true }), (e) => e.kind === "network" && e.detail === "ENOTFOUND");
    assert.equal(calls, 1, "no new attempt inside 5 minutes");
    await assert.rejects(listVoicesCached("xai", "en", down, t0 + 6 * 60000, { cacheFailure: true }), ProviderError);
    assert.equal(calls, 2, "a new attempt after 5 minutes");
    await assert.rejects(listVoicesCached("xai", "en", down, t0 + 6 * 60000 + 1), ProviderError);
    assert.equal(calls, 3, "without the option the remembered failure is ignored");
    assert.deepEqual(await listVoicesCached("xai", "en", async () => LIST, t0 + 6 * 60000 + 2), LIST);
    assert.deepEqual(await listVoicesCached("xai", "en", down, t0 + 7 * 60000, { cacheFailure: true }), LIST, "a good list replaces the failure");
  });
  cleanup(h);
});
