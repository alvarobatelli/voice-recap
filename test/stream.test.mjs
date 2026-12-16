import { test } from "node:test";
import assert from "node:assert/strict";
import { runStream, localFirstMs, localNextMs, STREAM_MIN_CHARS } from "../skills/voice-recap/scripts/lib/stream.mjs";
import { joinWavs, pcmToWav } from "../skills/voice-recap/scripts/lib/wav.mjs";
import { ProviderError } from "../skills/voice-recap/scripts/providers/errors.mjs";

const wavOf = (n) => pcmToWav(Buffer.alloc(480, n), 24000);
const PARTS = ["part zero.", "part one.", "part two.", "part three."];

// Fake deps that record what happens, in order, in `events`.
function setup({ parts = PARTS, synth, play, last = { speechId: "s1" }, nextMs } = {}) {
  const events = [], files = [], lasts = [], notes = [];
  let current = last;
  const deps = {
    synth: synth ?? (async (text) => { events.push(["synth", text]); return wavOf(parts.indexOf(text)); }),
    play: play ?? (async (_wav, i) => { events.push(["play", i]); }),
    writeFile: (path, buf) => files.push({ path, buf }),
    readLast: () => current,
    writeLast: (o) => { lasts.push(o); current = o; },
    writeNote: (o) => notes.push(o),
    now: () => 1234,
    ...(nextMs ? { nextMs } : {}),
  };
  const job = { speechId: "s1", parts, first: wavOf(0), file: "speech.wav", store: "recaps" };
  return { deps, job, events, files, lasts, notes };
}

const plays = (events) => events.filter((e) => e[0] === "play").map((e) => e[1]);

test("plays every part in order", async () => {
  const s = setup();
  const r = await runStream(s.job, s.deps);
  assert.deepEqual(plays(s.events), [0, 1, 2, 3]);
  assert.deepEqual(r, { played: 4, failedAt: null });
  assert.deepEqual(s.notes, []);
});

test("makes the next part while the current one plays", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const s = setup({
    synth: async (text) => { s.events.push(["synth", text]); release(); return wavOf(1); },
    play: async (_wav, i) => {
      s.events.push(["play-start", i]);
      if (i === 0) await Promise.race([gate, new Promise((r) => setTimeout(r, 1000))]);
      s.events.push(["play-end", i]);
    },
    parts: ["a.", "b."],
  });
  await runStream(s.job, s.deps);
  const at = (name, x) => s.events.findIndex((e) => e[0] === name && e[1] === x);
  assert.ok(at("synth", "b.") >= 0 && at("synth", "b.") < at("play-end", 0), JSON.stringify(s.events));
});

test("never plays two parts at once", async () => {
  let active = 0, max = 0;
  const s = setup({
    play: async () => {
      active++; max = Math.max(max, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
    },
  });
  await runStream(s.job, s.deps);
  assert.equal(max, 1);
});

test("rewrites the speech file and last.json after each part", async () => {
  const s = setup();
  await runStream(s.job, s.deps);
  assert.equal(s.files.length, 3);
  assert.ok(s.files.every((f) => f.path === "speech.wav"));
  assert.deepEqual(s.files.at(-1).buf, joinWavs([0, 1, 2, 3].map(wavOf)));
  assert.deepEqual(s.files[0].buf, joinWavs([0, 1].map(wavOf)));
  assert.equal(s.lasts.length, 4);
  assert.ok(s.lasts.slice(0, 3).every((l) => l.inProgress === true && l.file === "speech.wav" && l.speechId === "s1" && l.at === 1234));
  assert.equal(s.lasts.at(-1).inProgress, false);
  assert.equal(s.lasts.at(-1).speechId, "s1");
});

test("a newer speech owns last.json", async () => {
  const s = setup({ last: { speechId: "other" } });
  await runStream(s.job, s.deps);
  assert.deepEqual(s.lasts, []);
  assert.equal(s.files.length, 3, "the speech file is still written");
  assert.deepEqual(s.notes, []);
});

test("keeps the other fields of last.json", async () => {
  const s = setup({ last: { speechId: "s1", runner: { pid: 7, started: 5 }, file: "x.wav", at: 1 } });
  await runStream(s.job, s.deps);
  assert.deepEqual(s.lasts[0].runner, { pid: 7, started: 5 });
  assert.deepEqual(s.lasts.at(-1).runner, { pid: 7, started: 5 });
});

test("a failed part stops the speech and leaves a note", async () => {
  const s = setup({
    synth: async (text) => {
      s.events.push(["synth", text]);
      if (text === PARTS[2]) throw Object.assign(new Error("boom"), { detail: "the local server did not answer" });
      return wavOf(PARTS.indexOf(text));
    },
  });
  const r = await runStream(s.job, s.deps);
  assert.deepEqual(plays(s.events), [0, 1]);
  assert.deepEqual(r, { played: 2, failedAt: 3 });
  assert.deepEqual(s.notes, [{ speechId: "s1", part: 3, parts: 4, detail: "the local server did not answer" }]);
  assert.equal(s.events.filter((e) => e[0] === "synth").length, 2, "no part is tried after the failure");
  assert.equal(s.lasts.at(-1).inProgress, false);
  assert.deepEqual(s.files.at(-1).buf, joinWavs([0, 1].map(wavOf)), "the file holds what was made");
});

test("the note detail is cut to 200 characters and falls back to the message", async () => {
  const s = setup({ parts: ["a.", "b."], synth: async () => { throw new Error("x".repeat(500)); } });
  await runStream(s.job, s.deps);
  assert.equal(s.notes[0].detail.length, 200);
});

test("a part that times out counts as failed", async () => {
  const s = setup({
    nextMs: () => 20,
    synth: async (text) => {
      if (text === PARTS[1]) return new Promise(() => {});
      return wavOf(0);
    },
  });
  const r = await runStream(s.job, s.deps);
  assert.deepEqual(plays(s.events), [0]);
  assert.deepEqual(r, { played: 1, failedAt: 2 });
  assert.equal(s.notes[0].part, 2);
});

test("parts that do not match count as failed", async () => {
  const odd = pcmToWav(Buffer.alloc(480), 16000);
  const s = setup({ synth: async (text) => (text === PARTS[1] ? odd : wavOf(0)) });
  const r = await runStream(s.job, s.deps);
  assert.deepEqual(r, { played: 1, failedAt: 2 });
  assert.equal(s.notes[0].detail, "the audio parts do not match");
});

test("a write that fails neither stops the playback nor counts as a failed part", async () => {
  const s = setup();
  s.deps.writeFile = () => { throw Object.assign(new Error("busy"), { code: "EBUSY" }); };
  s.deps.writeLast = () => { throw new Error("busy"); };
  const r = await runStream(s.job, s.deps);
  assert.deepEqual(r, { played: 4, failedAt: null });
});

test("a player that fails ends the speech and stops making parts", async () => {
  const s = setup({
    play: async (_w, i) => { s.events.push(["play", i]); if (i === 1) throw new Error("no sound"); },
  });
  const r = await runStream(s.job, s.deps);
  assert.deepEqual(plays(s.events), [0, 1]);
  assert.equal(r.failedAt, null);
  assert.equal(r.played, 1);
  assert.equal(s.lasts.at(-1).inProgress, false);
});

test("localFirstMs and localNextMs", () => {
  assert.equal(localFirstMs(300), 45000);
  assert.equal(localFirstMs(1000), 60000);
  assert.equal(localNextMs(375), 71250);
  assert.equal(localNextMs(2000), 240000);
  assert.equal(STREAM_MIN_CHARS, 300);
});
