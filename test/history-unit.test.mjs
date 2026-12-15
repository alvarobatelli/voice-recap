import { test } from "node:test";
import assert from "node:assert/strict";
import { ConfigError } from "../skills/voice-recap/scripts/lib/config.mjs";
import { localDay, localTime, parseDay, windowOf } from "../skills/voice-recap/scripts/lib/history-dates.mjs";
import { CAP_BYTES, buildDigest } from "../skills/voice-recap/scripts/lib/history-format.mjs";
import { cleanPrompt, isHumanEntry } from "../skills/voice-recap/scripts/lib/history-prompt.mjs";
import { encodeCwd, historyRoot, isUnder } from "../skills/voice-recap/scripts/lib/history-paths.mjs";
import { scrub, shorten } from "../skills/voice-recap/scripts/lib/scrub.mjs";
import { MESSAGES } from "../skills/voice-recap/scripts/lib/i18n.mjs";

test("dates: real local dates only, both ends inclusive", () => {
  assert.deepEqual(parseDay("2026-12-14", "--from"), { y: 2026, mo: 12, d: 14 });
  for (const bad of ["yesterday", "2026-13-01", "2026-02-30", "2026-1-5", "", undefined]) {
    assert.throws(() => parseDay(bad, "--from"), ConfigError, String(bad));
  }
  const w = windowOf("2026-12-08", "2026-12-14");
  assert.equal(w.days, 7);
  assert.equal(localDay(w.startMs), "2026-12-08");
  assert.equal(localDay(w.endMs - 1), "2026-12-14");
  assert.equal(localTime(new Date(2026, 11, 8, 23, 30).getTime()), "23:30");
  assert.throws(() => windowOf("2026-12-14", "2026-12-08"), /not be after/);
  assert.throws(() => windowOf("2020-01-01", "2026-12-08"), /longer than/);
});

test("a late local entry belongs to its local day, whatever UTC says", () => {
  const ms = new Date(2026, 11, 8, 23, 30).getTime();
  assert.equal(localDay(ms), "2026-12-08");
  assert.equal(localDay(ms + 60 * 60 * 1000), "2026-12-09");
});

test("scrub hides keys, tokens and e-mail addresses and leaves normal text alone", () => {
  const fake = {
    openai: "sk-" + "a1B2c3D4e5F6g7H8i9J0",
    google: "AIza" + "Sy" + "A1b2C3d4E5f6G7h8I9j0K1l2",
    jwt: "eyJ" + "hbGciOiJIUzI1NiJ9." + "eyJzdWIiOiIxMjM0NTY3ODkw." + "abcDEF123_-xyz",
    gh: "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3",
    pat: "github_pat_" + "11ABCDEFG0abcdefghij_klmnopqrst",
    hex: "0123456789abcdef".repeat(3),
    b64: "dGhpcyBpcyBhIGxvbmcgYmFzZTY0IHN0cmluZyB3aXRoIGRpZ2l0czEyMzQ1Njc4OTA=",
    mail: ["jane.doe", "example.com"].join("@"),
  };
  for (const [name, secret] of Object.entries(fake)) {
    const out = scrub(`before ${secret} after`);
    assert.ok(!out.includes(secret.slice(0, 14)), name);
    assert.match(out, /before \*\*\* after/, name);
  }
  assert.equal(scrub("api_key = abcd1234efgh"), "api_key = ***");
  const plain = "Fixed the login in skills/voice-recap/scripts/lib/cli.mjs on 2026-12-14, 3 files.";
  assert.equal(scrub(plain), plain);
});

test("shorten makes one line and never splits an emoji", () => {
  assert.equal(shorten("a\n\n  b   c", 20), "a b c");
  const cut = shorten("ab😀cd", 4);
  assert.ok(!/[\uD800-\uDBFF]…?$/.test(cut.replace("…", "")));
  assert.ok(cut.endsWith("…"));
});

test("cleanPrompt keeps the person's words and drops injected blocks", () => {
  assert.equal(cleanPrompt("<system-reminder>be good</system-reminder>Fix the login"), "Fix the login");
  assert.equal(cleanPrompt("Fix <system-reminder>never closed"), "Fix");
  assert.equal(cleanPrompt("<system-reminder>only this</system-reminder>"), "");
  assert.equal(cleanPrompt("<task-notification>job done</task-notification>"), "");
  assert.equal(cleanPrompt("<local-command-caveat>Caveat: x</local-command-caveat>"), "");
  assert.equal(cleanPrompt("<command-message>m</command-message><command-name>/plan</command-name><command-args>the API</command-args>"), "/plan the API");
  assert.equal(cleanPrompt("see <pasted_content id=\"1\">0123456789</pasted_content> please"), "see [pasted 10 chars] please");
  assert.equal(cleanPrompt("[Request interrupted by user]"), "");
  assert.equal(cleanPrompt("<bash-input>ls</bash-input><bash-stdout>x</bash-stdout>"), "");
  assert.equal(cleanPrompt("[Image #1] what is this"), "[Image #1] what is this");
});

test("isHumanEntry follows the rule of the format notes", () => {
  const ok = { type: "user", origin: { kind: "human" }, message: { content: "hi" } };
  assert.equal(isHumanEntry(ok), true);
  for (const patch of [{ isSidechain: true }, { isMeta: true }, { isCompactSummary: true }, { isVisibleInTranscriptOnly: true },
    { origin: { kind: "peer" } }, { origin: { kind: "task-notification" } }, { type: "assistant" },
    { message: { content: [{ type: "tool_result", content: "x" }] } }]) {
    assert.equal(isHumanEntry({ ...ok, ...patch }), false, JSON.stringify(patch));
  }
  assert.equal(isHumanEntry({ type: "user", promptSource: "typed", message: { content: "hi" } }), true, "fallback without origin");
  assert.equal(isHumanEntry({ type: "user", promptSource: "sdk", message: { content: "hi" } }), false);
});

test("folder names: every non-alphanumeric character becomes a dash", () => {
  assert.equal(encodeCwd("C:\\Users\\jane\\my proj"), "C--Users-jane-my-proj");
  assert.equal(encodeCwd("D:\\a\\dot.name_v2"), "D--a-dot-name-v2");
  assert.equal(encodeCwd("ação ç é"), "a--o----");
  assert.equal(encodeCwd("/home/jane/proj"), "-home-jane-proj");
});

test("the history root: test override, then CLAUDE_CONFIG_DIR, then the home folder", () => {
  assert.equal(historyRoot({ VOICE_RECAP_HISTORY_DIR: "/x/p", CLAUDE_CONFIG_DIR: "/y" }, "/h"), "/x/p");
  assert.match(historyRoot({ CLAUDE_CONFIG_DIR: "/y" }, "/h").replace(/\\/g, "/"), /^\/y\/projects$/);
  assert.match(historyRoot({}, "/h").replace(/\\/g, "/"), /^\/h\/\.claude\/projects$/);
});

test("isUnder accepts the root and its subfolders, with either slash, and refuses lookalikes", () => {
  const root = process.platform === "win32" ? "C:\\Work\\Proj" : "/work/proj";
  const sep = process.platform === "win32" ? "\\" : "/";
  assert.equal(isUnder(root, root), true);
  assert.equal(isUnder(root + sep + "sub" + sep + "x", root), true);
  assert.equal(isUnder(root.replace(/\\/g, "/").toUpperCase() + "/sub", root), true, "letter case is ignored");
  assert.equal(isUnder(root + "ior", root), false);
});

test("the digest stays under the size cap, keeps every day, and says what it dropped", () => {
  const turns = [];
  for (let day = 8; day <= 14; day++) {
    for (let i = 0; i < 90; i++) {
      const ms = new Date(2026, 11, day, 8 + (i % 10), i % 60).getTime();
      turns.push({ ms, day: localDay(ms), time: localTime(ms), prompt: `request ${day}-${i} ` + "word ".repeat(40 + (i % 7) * 20), final: "answer " + "text ".repeat(120) });
    }
  }
  const win = windowOf("2026-12-08", "2026-12-14");
  const out = buildDigest({ lang: "en", win, turns, git: null, unrecognized: false });
  assert.ok(Buffer.byteLength(out) <= CAP_BYTES, `size ${Buffer.byteLength(out)}`);
  for (let day = 8; day <= 14; day++) assert.match(out, new RegExp(`== 2026-12-${String(day).padStart(2, "0")} ==`));
  assert.match(out, /left out/);
  assert.match(out, /2026-12-08 to 2026-12-14, local time/);
});

test("a short day keeps requests and answers whole", () => {
  const ms = new Date(2026, 11, 14, 9, 5).getTime();
  const turns = [{ ms, day: localDay(ms), time: localTime(ms), prompt: "ok", final: "Done." }];
  const out = buildDigest({ lang: "en", win: windowOf("2026-12-14", "2026-12-14"), turns, git: null, unrecognized: false });
  assert.match(out, /Period: 2026-12-14, local time\./);
  assert.match(out, /09:05 Asked: ok\n +Answer: Done\./);
  assert.ok(!/left out/.test(out));
});

test("every history message exists in English and Portuguese", () => {
  const keys = Object.keys(MESSAGES.en).filter((k) => k.startsWith("history_"));
  assert.ok(keys.length >= 10);
  for (const k of keys) assert.ok(MESSAGES.pt[k], `missing pt: ${k}`);
});
