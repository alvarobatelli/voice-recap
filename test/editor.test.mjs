import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { editorCommand, openKeyFile } from "../skills/voice-recap/scripts/lib/editor.mjs";
import { KEY_URL } from "../skills/voice-recap/scripts/lib/config.mjs";
import { tmpHome, cleanup, withEnv } from "./helpers.mjs";

test("editorCommand per platform", () => {
  assert.deepEqual(editorCommand("win32", "C:\\a b\\keys.env", () => true), { cmd: "notepad.exe", args: ["C:\\a b\\keys.env"] });
  assert.deepEqual(editorCommand("darwin", "/t/keys.env", () => true), { cmd: "open", args: ["-t", "/t/keys.env"] });
  assert.equal(editorCommand("linux", "/t/keys.env", () => true, {}), null, "no display");
  assert.equal(editorCommand("linux", "/t/keys.env", () => false, { DISPLAY: ":0" }), null, "no xdg-open");
  assert.equal(editorCommand("linux", "/t/keys.env", () => true, { WAYLAND_DISPLAY: "w0" }).cmd, "xdg-open");
});

test("openKeyFile creates keys.env with the provider line and opens the editor", () => {
  const h = tmpHome();
  const calls = [];
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const r = openKeyFile("xai", {
      platform: "win32", has: () => true,
      spawn: (cmd, args) => { calls.push([cmd, args]); return { unref() {}, on() {} }; },
    });
    assert.equal(r.line, "XAI_API_KEY=");
    assert.equal(r.opened, true);
    assert.equal(r.file, join(h, "keys.env"));
    const text = readFileSync(r.file, "utf8");
    assert.match(text, /^XAI_API_KEY=$/m);
    assert.doesNotMatch(text, /GEMINI_API_KEY|MINIMAX_API_KEY/, "only the line that was asked for");
    assert.deepEqual(calls, [["notepad.exe", [r.file]]]);
  });
  cleanup(h);
});

test("a new keys.env ends right after NAME=, so the pasted key lands on the same line", () => {
  const h = tmpHome();
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const r = openKeyFile("google", { platform: "linux", has: () => false, env: {} });
    const text = readFileSync(r.file, "utf8");
    assert.ok(text.endsWith("GOOGLE_APPLICATION_CREDENTIALS="), "no line break after the last NAME=");
    assert.match(text, /^GOOGLE_API_KEY=\n/m);
  });
  cleanup(h);
});

test("a new keys.env has a plain header in the person's language, all comments, with the link", () => {
  for (const [lang, word] of [["en", /Paste your key/], ["pt-BR", /Cole sua chave/]]) {
    const h = tmpHome();
    withEnv({ VOICE_RECAP_HOME: h }, () => {
      const r = openKeyFile("minimax", { lang, platform: "linux", has: () => false, env: {} });
      const lines = readFileSync(r.file, "utf8").split("\n").filter((l) => l !== "");
      const header = lines.filter((l) => !l.startsWith("MINIMAX_API_KEY="));
      assert.ok(header.length >= 3 && header.every((l) => l.startsWith("#")), "every header line is a comment");
      assert.match(header.join("\n"), word);
      assert.ok(header.join("\n").includes(KEY_URL.minimax));
      assert.deepEqual(lines.filter((l) => l.startsWith("MINIMAX_API_KEY=")), ["MINIMAX_API_KEY="]);
    });
    cleanup(h);
  }
});

test("openKeyFile leaves an existing value untouched and adds only a missing line", () => {
  const h = tmpHome();
  const file = join(h, "keys.env");
  writeFileSync(file, "XAI_API_KEY=abc\nGEMINI_API_KEY=zzz");
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    openKeyFile("xai", { platform: "linux", has: () => false, env: {}, spawn: () => assert.fail("no editor") });
    assert.equal(readFileSync(file, "utf8"), "XAI_API_KEY=abc\nGEMINI_API_KEY=zzz");
    const r = openKeyFile("minimax", { platform: "linux", has: () => false, env: {} });
    assert.equal(r.opened, false);
    assert.equal(readFileSync(file, "utf8"), "XAI_API_KEY=abc\nGEMINI_API_KEY=zzz\nMINIMAX_API_KEY=", "no line break after the new NAME=");
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
  });
  cleanup(h);
});

test("openKeyFile for google adds both names; unknown provider throws", () => {
  const h = tmpHome();
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const r = openKeyFile("google", { platform: "linux", has: () => false, env: {} });
    assert.equal(r.line, "GOOGLE_API_KEY=");
    const text = readFileSync(r.file, "utf8");
    assert.match(text, /^GOOGLE_APPLICATION_CREDENTIALS=$/m);
    assert.match(text, /service account/i, "the Google hint is there");
    assert.throws(() => openKeyFile("system"));
  });
  cleanup(h);
});
