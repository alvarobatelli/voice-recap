import { test } from "node:test";
import assert from "node:assert/strict";
import { t, MESSAGES } from "../skills/voice-recap/scripts/lib/i18n.mjs";

test("t picks Portuguese for pt*, English otherwise", () => {
  const pt = t("pt-BR", "too_long", { max: 1500 });
  assert.match(pt, /1500/);
  assert.match(pt, /curto|encurt/i);
  const en = t("en", "too_long", { max: 1500 });
  assert.match(en, /1500/);
  assert.match(en, /shorter/i);
  assert.equal(t("de", "too_long", { max: 9 }), t("en", "too_long", { max: 9 }));
  assert.equal(t("pt", "too_long", { max: 9 }), t("pt-PT", "too_long", { max: 9 }));
});

test("unknown key returns the key itself", () => {
  assert.equal(t("en", "nope_not_here"), "nope_not_here");
});

test("every English key exists in Portuguese", () => {
  for (const k of Object.keys(MESSAGES.en)) assert.ok(k in MESSAGES.pt, `missing pt: ${k}`);
});

test("all required keys exist", () => {
  const need = ["empty_text", "too_long", "no_key", "auth", "quota", "network", "timeout",
    "bad_response", "fallback_system", "played", "no_player", "no_system_voice", "key_opened",
    "key_manual", "config_saved", "config_invalid", "stopped", "nothing_playing",
    "voice_auto_picked", "voice_lang_missing", "hook_reason"];
  for (const k of need) assert.ok(k in MESSAGES.en, k);
});

test("failure messages are plain words for the person: what to say to the agent, no commands", () => {
  for (const lang of ["en", "pt"]) {
    for (const k of Object.keys(MESSAGES[lang])) {
      if (k === "usage" || k === "hook_reason") continue; // these two are read by the agent
      assert.doesNotMatch(MESSAGES[lang][k], /voice-recap\.mjs|config set|--\w+|stdin|env(ironment)? var/i, `${lang}.${k}`);
    }
  }
  for (const k of ["no_key", "auth"]) assert.match(t("en", k, { provider: "xai" }), /Tell your agent/);
  assert.match(t("pt", "no_key", { provider: "xai" }), /Diga ao seu agente/);
});

test("both languages use the same placeholders", () => {
  const holes = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
  for (const k of Object.keys(MESSAGES.en)) assert.equal(holes(MESSAGES.pt[k]), holes(MESSAGES.en[k]), k);
});

test("placeholders are filled and hook_reason stays English", () => {
  assert.match(t("pt-BR", "hook_reason", { minutes: 3 }), /3 min/);
  assert.equal(t("pt-BR", "hook_reason", { minutes: 3 }), t("en", "hook_reason", { minutes: 3 }));
});
