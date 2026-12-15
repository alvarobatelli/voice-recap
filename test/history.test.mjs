import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpHome, cleanup, cleanEnv } from "./helpers.mjs";
import { at, encode, human, said, toolResult, toolUse, writeSession } from "./history-fixtures.mjs";

const CLI = fileURLToPath(new URL("./cli-entry.mjs", import.meta.url));

// A temp home with a fake Claude Code projects folder and a project folder to ask about.
function setup() {
  const home = tmpHome("hist");
  const projects = join(home, "claude-projects");
  const proj = join(home, "proj x");
  mkdirSync(projects, { recursive: true });
  mkdirSync(proj, { recursive: true });
  return { home, projects, proj, folder: encode(proj) };
}

function history(s, args, env = {}) {
  const r = spawnSync(process.execPath, [CLI, "history", ...args], {
    env: cleanEnv(s.home, { VOICE_RECAP_HISTORY_DIR: s.projects, ...env }), encoding: "utf8", timeout: 30000,
  });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

const day = (s, d, extra = []) => history(s, ["--from", d, "--to", d, "--cwd", s.proj, ...extra]);

test("bad or missing dates and unknown options are refused", () => {
  const s = setup();
  for (const args of [[], ["--from", "2026-12-14"], ["--from", "yesterday", "--to", "2026-12-14"],
    ["--from", "2026-12-14", "--to", "2026-12-08"], ["--from", "2026-12-14", "--to", "2026-12-14", "--x", "1"], ["--from"]]) {
    const r = history(s, args);
    assert.equal(r.status, 1, args.join(" "));
    assert.ok(r.err.length > 0);
  }
  cleanup(s.home);
});

test("a day: real requests with the final answer, nothing else", () => {
  const s = setup();
  const c = s.proj;
  writeSession(s.projects, s.folder, 1, [
    { type: "permission-mode", mode: "x" },
    human(at(2026, 12, 8, 9, 0), "Fix the login bug", c),
    toolUse(at(2026, 12, 8, 9, 1), c),
    toolResult(at(2026, 12, 8, 9, 2), c),
    said(at(2026, 12, 8, 9, 3), "Looking at the code now.", c, "tool_use"),
    said(at(2026, 12, 8, 9, 4), "The login bug is fixed and tests pass.", c),
    human(at(2026, 12, 8, 10, 0), "<system-reminder>injected rules</system-reminder>", c),
    human(at(2026, 12, 8, 10, 1), "meta note", c, { isMeta: true }),
    human(at(2026, 12, 8, 10, 2), "agent message", c, { origin: { kind: "peer" } }),
    human(at(2026, 12, 8, 10, 3), "compact text", c, { isCompactSummary: true }),
    human(at(2026, 12, 8, 10, 4), "sidechain prompt", c, { isSidechain: true }),
    said(at(2026, 12, 8, 10, 5), "sidechain answer", c, "end_turn", { isSidechain: true }),
    human(at(2026, 12, 8, 11, 0), "<command-name>/plan</command-name><command-args>the API</command-args>", c),
    said(at(2026, 12, 8, 11, 5), "Plan written.", c),
    human(at(2026, 12, 9, 9, 0), "Tomorrow's request", c),
  ]);
  const r = day(s, "2026-12-08");
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /Period: 2026-12-08, local time\./);
  assert.match(r.out, /09:00 Asked: Fix the login bug\n +Answer: The login bug is fixed and tests pass\./);
  assert.match(r.out, /11:00 Asked: \/plan the API\n +Answer: Plan written\./);
  for (const gone of ["SECRET-TOOL-OUTPUT", "Looking at the code", "injected rules", "meta note", "agent message",
    "compact text", "sidechain", "Tomorrow", "system-reminder"]) assert.ok(!r.out.includes(gone), gone);
  cleanup(s.home);
});

test("local days: 23:30 stays on its day and 00:10 starts the next, whatever UTC says", () => {
  const s = setup();
  writeSession(s.projects, s.folder, 1, [
    human(at(2026, 12, 8, 23, 30), "late request", s.proj), said(at(2026, 12, 8, 23, 31), "late answer", s.proj),
    human(at(2026, 12, 9, 0, 10), "after midnight", s.proj),
  ]);
  const d8 = day(s, "2026-12-08").out, d9 = day(s, "2026-12-09").out;
  assert.match(d8, /23:30 Asked: late request/);
  assert.ok(!d8.includes("after midnight"));
  assert.match(d9, /00:10 Asked: after midnight/);
  assert.ok(!d9.includes("late request"));
  cleanup(s.home);
});

test("an entry written at 02:30Z on the 9th is the 8th when the clock is UTC-3", { skip: new Date().getTimezoneOffset() !== 180 }, () => {
  const s = setup();
  writeSession(s.projects, s.folder, 1, [{ ...human("2026-12-09T02:30:00.000Z", "evening request", s.proj) }]);
  assert.match(day(s, "2026-12-08").out, /evening request/);
  assert.ok(!day(s, "2026-12-09").out.includes("evening request"));
  cleanup(s.home);
});

test("file order pairs an answer with its request even when timestamps jump back", () => {
  const s = setup();
  const c = s.proj;
  writeSession(s.projects, s.folder, 1, [
    human(at(2026, 12, 8, 12, 0), "request A", c), said(at(2026, 12, 8, 12, 5), "answer A", c),
    human(at(2026, 12, 2, 12, 0), "old request", c), said(at(2026, 12, 2, 12, 5), "old answer", c),
    human(at(2026, 12, 8, 9, 0), "request C", c), said(at(2026, 12, 8, 9, 5), "answer C", c),
  ]);
  const out = day(s, "2026-12-08").out;
  assert.match(out, /09:00 Asked: request C\n +Answer: answer C/);
  assert.match(out, /12:00 Asked: request A\n +Answer: answer A/);
  assert.ok(!out.includes("old request") && !out.includes("old answer"));
  assert.ok(out.indexOf("request C") < out.indexOf("request A"), "shown in time order");
  cleanup(s.home);
});

test("files: old ones skipped by mtime, long ones read for their in-window entries, broken lines skipped", () => {
  const s = setup();
  const c = s.proj;
  const longAgo = new Date(2026, 10, 1);
  writeSession(s.projects, s.folder, 1, [human(at(2026, 12, 8, 9, 0), "in an untouched file", c)], longAgo);
  writeSession(s.projects, s.folder, 2, [
    human(at(2026, 12, 1, 9, 0), "started long before", c),
    "{ this is not json", '{"type":"user","message":',
    human(at(2026, 12, 8, 10, 0), "inside the window", c),
  ]);
  const out = day(s, "2026-12-08").out;
  assert.match(out, /inside the window/);
  assert.ok(!out.includes("untouched file") && !out.includes("started long before"));
  cleanup(s.home);
});

test("project folders: the folder and its subfolders count; lookalikes, sub-agents and odd names do not", () => {
  const s = setup();
  const sub = join(s.proj, "sub");
  const other = join(s.home, "proj xior");
  writeSession(s.projects, s.folder, 1, [human(at(2026, 12, 8, 9, 0), "from the root folder", s.proj)]);
  writeSession(s.projects, encode(sub), 2, [human(at(2026, 12, 8, 9, 1), "from the subfolder", sub)]);
  writeSession(s.projects, encode(other), 3, [human(at(2026, 12, 8, 9, 2), "from a lookalike project", other)]);
  writeSession(s.projects, s.folder.toUpperCase(), 4, [human(at(2026, 12, 8, 9, 3), "folder name in capitals", s.proj)]);
  writeSession(s.projects, join(s.folder, "00000000-0000-4000-8000-000000000001", "subagents"), 5, [human(at(2026, 12, 8, 9, 4), "from a sub-agent", s.proj)]);
  writeFileSync(join(s.projects, s.folder, "notes.jsonl"), JSON.stringify(human(at(2026, 12, 8, 9, 5), "odd file name", s.proj)) + "\n");
  const out = day(s, "2026-12-08").out;
  for (const yes of ["from the root folder", "from the subfolder", "folder name in capitals"]) assert.ok(out.includes(yes), yes);
  for (const no of ["lookalike", "sub-agent", "odd file name"]) assert.ok(!out.includes(no), no);
  cleanup(s.home);
});

test("keys and e-mail addresses never reach the output", () => {
  const s = setup();
  const mail = ["jane.doe", "example.com"].join("@");
  const key = "sk-" + "a1B2c3D4e5F6g7H8i9J0k1L2";
  writeSession(s.projects, s.folder, 1, [
    human(at(2026, 12, 8, 9, 0), `use ${key} and write to ${mail}`, s.proj),
    said(at(2026, 12, 8, 9, 1), `Stored it. ${key} ${mail} <system-reminder>hidden</system-reminder>`, s.proj),
  ]);
  const out = day(s, "2026-12-08").out;
  assert.ok(!out.includes(key.slice(0, 12)) && !out.includes(mail) && !out.includes("hidden") && !/system-reminder/.test(out));
  assert.match(out, /use \*\*\* and write to \*\*\*/);
  cleanup(s.home);
});

test("a replayed block (same time and text, new uuids) is shown once, in one file or across files", () => {
  const s = setup();
  const c = s.proj;
  const block = (tag) => [
    human(at(2026, 12, 8, 9, 0), "first request", c, { uuid: "u1" + tag }), said(at(2026, 12, 8, 9, 5), "first answer", c, "end_turn", { uuid: "a1" + tag }),
    human(at(2026, 12, 8, 10, 0), "second request", c, { uuid: "u2" + tag }), said(at(2026, 12, 8, 10, 5), "second answer", c, "end_turn", { uuid: "a2" + tag }),
  ];
  const own = block("x");
  writeSession(s.projects, s.folder, 2, block("z"));
  writeSession(s.projects, s.folder, 1, [...own, human(at(2026, 12, 8, 12, 0), "third request", c), ...block("y"), ...own]);
  const out = day(s, "2026-12-08").out;
  for (const text of ["first request", "second request", "third request"]) {
    assert.equal(out.split("Asked: " + text).length - 1, 1, text);
  }
  assert.equal(out.split("Answer: first answer").length - 1, 1);
  cleanup(s.home);
});

test("nothing recorded: the digest says so and tells the agent not to invent", () => {
  const s = setup();
  const r = day(s, "2026-12-08");
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /Nothing was recorded for this period/);
  assert.match(r.out, /do not invent/);
  const pt = day(s, "2026-12-08", ["--lang", "pt-BR"]).out;
  assert.match(pt, /Período: 2026-12-08, hora local/);
  assert.match(pt, /não invente/);
  cleanup(s.home);
});

test("git only: commits of the window are listed when there is no Claude history", { skip: !gitOk() }, () => {
  const s = setup();
  const git = (args, date) => execFileSync("git", ["-C", s.proj, "-c", "commit.gpgsign=false", ...args], {
    env: { ...process.env, GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture", GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture",
      ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) }, stdio: "pipe",
  });
  git(["init", "-q"]);
  writeFileSync(join(s.proj, "a.txt"), "1");
  git(["add", "."]);
  git(["commit", "-q", "-m", "Add the login page"], at(2026, 12, 8, 10, 0));
  writeFileSync(join(s.proj, "a.txt"), "2");
  git(["commit", "-q", "-am", "Outside the window"], at(2026, 12, 20, 10, 0));
  const out = day(s, "2026-12-08").out;
  assert.match(out, /Claude Code requests were found.*git commits only/);
  assert.match(out, /Git commits \(1\):\n2026-12-08 10:00 Add the login page/);
  assert.ok(!out.includes("Outside the window"));
  cleanup(s.home);
});

test("a history in an unknown format is reported, not guessed", () => {
  const s = setup();
  const e = human(at(2026, 12, 8, 9, 0), "who knows", s.proj);
  delete e.origin; delete e.promptSource;
  writeSession(s.projects, s.folder, 1, [e]);
  const out = day(s, "2026-12-08").out;
  assert.match(out, /format was not recognized/);
  assert.ok(!out.includes("who knows"));
  cleanup(s.home);
});

test("a busy week fits the cap, keeps every day and says it was cut", () => {
  const s = setup();
  const entries = [];
  for (let d = 8; d <= 14; d++) {
    for (let i = 0; i < 80; i++) {
      entries.push(human(at(2026, 12, d, 8 + (i % 12), i % 60), `task ${d}-${i} ` + "detail ".repeat(60), s.proj));
      entries.push(said(at(2026, 12, d, 8 + (i % 12), (i % 60)), "result ".repeat(150), s.proj));
    }
  }
  writeSession(s.projects, s.folder, 1, entries);
  const r = history(s, ["--from", "2026-12-08", "--to", "2026-12-14", "--cwd", s.proj]);
  assert.equal(r.status, 0, r.err);
  assert.ok(Buffer.byteLength(r.out) <= 40000, String(Buffer.byteLength(r.out)));
  for (let d = 8; d <= 14; d++) assert.ok(r.out.includes(`== 2026-12-${String(d).padStart(2, "0")} ==`));
  assert.match(r.out, /left out/);
  assert.match(r.out, /2026-12-08 to 2026-12-14, local time/);
  cleanup(s.home);
});

test("the test env never points at the real Claude Code folder", () => {
  const env = cleanEnv("/tmp/h");
  assert.ok(env.VOICE_RECAP_HISTORY_DIR.startsWith("/tmp/h") || env.VOICE_RECAP_HISTORY_DIR.includes("h"));
  assert.ok(!/\.claude/.test(env.CLAUDE_CONFIG_DIR));
});

test("SKILL.md: period triggers keep the voice intent and plain questions do not load the skill", () => {
  const text = readFileSync(fileURLToPath(new URL("../skills/voice-recap/SKILL.md", import.meta.url)), "utf8");
  const desc = /^description: (.*)$/m.exec(text)[1];
  assert.ok(desc.length <= 1024, `description is ${desc.length} characters`);
  for (const phrase of ["resumo de ontem", "voice recap of yesterday", "resumo falado da semana"]) assert.ok(desc.includes(phrase), phrase);
  assert.match(desc, /plain text question/i);
  assert.match(desc, /not a request for audio/i);
});

test("SKILL.md: the replay trigger is about the recap, never a bare 'say it again'", () => {
  const text = readFileSync(fileURLToPath(new URL("../skills/voice-recap/SKILL.md", import.meta.url)), "utf8");
  const desc = /^description: (.*)$/m.exec(text)[1];
  assert.ok(desc.includes('"say the recap again"') && desc.includes('"fala o resumo de novo"'));
  assert.ok(!/"say it again"|"fala de novo"/i.test(desc), "bare triggers are gone from the description");
  assert.ok(text.includes('"say the recap again"'), "the settings table uses the same wording");
  for (const f of ["README.md", "README.pt-BR.md"]) {
    const r = readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), "utf8");
    assert.ok(/"(Say the recap again|Fala o resumo de novo)\."/.test(r), f);
    assert.ok(!/"(Say it again|Fala de novo)\."/.test(r), f);
  }
});

function gitOk() {
  try { execFileSync("git", ["--version"], { stdio: "pipe" }); return true; } catch { return false; }
}
