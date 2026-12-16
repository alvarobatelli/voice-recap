import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stop } from "../skills/voice-recap/scripts/lib/play.mjs";
import { realStartStream } from "../skills/voice-recap/scripts/lib/stream.mjs";
import { pcmToWav, readWav } from "../skills/voice-recap/scripts/lib/wav.mjs";
import { tmpHome, cleanup, withEnv } from "./helpers.mjs";

const ADAPTER = fileURLToPath(new URL("./fake-adapter.mjs", import.meta.url));
const RUNNER_SOURCE = fileURLToPath(new URL("../skills/voice-recap/scripts/lib/stream-runner.mjs", import.meta.url));
const STREAM_SOURCE = fileURLToPath(new URL("../skills/voice-recap/scripts/lib/stream.mjs", import.meta.url));

// Silence only: nothing in these tests can be heard.
const silence = (seconds) => pcmToWav(Buffer.alloc(48000 * seconds), 24000);
const PARTS = ["Part one is here.", "Part two is here.", "Part three is here."];
const local = { url: "http://127.0.0.1:8880/v1", model: "kokoro", command: [process.execPath, ADAPTER] };

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
async function waitFor(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return fn();
}

// The runner and its voice program use a temp folder of their own, so what they make cannot be
// counted by another test that looks at the real one (local-command.test.mjs does).
function isolated(h, extra = {}) {
  const tmp = join(h, "tmp");
  mkdirSync(tmp, { recursive: true });
  return { VOICE_RECAP_HOME: h, TEMP: tmp, TMP: tmp, TMPDIR: tmp, ...extra };
}

function jobIn(h, over = {}, seconds = 3) {
  mkdirSync(join(h, "recaps"), { recursive: true });
  const file = join(h, "recaps", "speech.wav");
  writeFileSync(file, silence(seconds));
  return { speechId: "s1", parts: PARTS, file, store: "recaps", keep: 5, provider: "local-command", voice: null, lang: "en", speed: 1, local, ...over };
}

test("realStartStream stops the old speech, hands the job through a file, and records the runner", () => {
  const h = tmpHome();
  withEnv(isolated(h), () => {
    const order = [];
    let seen;
    const job = jobIn(h, { parts: ["A secret sentence.", "Another one."] });
    const runner = realStartStream(job, {
      stopFn: () => order.push("stop"),
      spawn: (cmd, args, opts) => {
        order.push("spawn");
        assert.equal(cmd, process.execPath);
        assert.match(args[0], /stream-runner\.mjs$/);
        assert.equal(args.length, 2);
        assert.ok(!args.join(" ").includes("secret"), "the text never travels on the command line");
        seen = JSON.parse(readFileSync(args[1], "utf8"));
        assert.equal(opts.detached, true);
        assert.equal(opts.stdio, "ignore");
        assert.equal(opts.windowsHide, true);
        assert.equal(opts.env.VOICE_RECAP_HOME, h);
        return { pid: 4321, unref() { order.push("unref"); }, on() {} };
      },
    });
    assert.deepEqual(order, ["stop", "spawn", "unref"]);
    assert.deepEqual(seen, job);
    assert.equal(runner.pid, 4321);
    const rec = JSON.parse(readFileSync(join(h, "playing.json"), "utf8"));
    assert.deepEqual(rec, runner);
    assert.ok(Number.isFinite(rec.started));
  });
  cleanup(h);
});

test("realStartStream gives an error when the runner has no pid", () => {
  const h = tmpHome();
  withEnv(isolated(h), () => {
    assert.throws(() => realStartStream(jobIn(h), { stopFn() {}, spawn: () => ({ pid: undefined, unref() {}, on() {} }) }), /could not start/);
    assert.equal(existsSync(join(h, "playing.json")), false);
  });
  cleanup(h);
});

test("the runner writes the speech file through a rename, never in place", () => {
  const runner = readFileSync(RUNNER_SOURCE, "utf8");
  assert.match(runner, /renameSync\(/);
  assert.match(runner, /\.tmp/);
  assert.match(runner, /writeFile: writeAtomic/);
  assert.match(runner, /writeLast: \(o\) => writeAtomic\(/);
  assert.doesNotMatch(runner, /import \{[^}]*\bplay\b[^}]*\} from "\.\/play\.mjs"/, "the runner never uses play(), which would stop the runner itself");
  assert.doesNotMatch(readFileSync(STREAM_SOURCE, "utf8"), /speak\.mjs/, "stream.mjs does not import speak.mjs");
});

test("stop() kills the runner, the voice program and a program that program started", async () => {
  const h = tmpHome();
  const side = join(h, "adapter.pid");
  const pids = [];
  try {
    await withEnv(isolated(h, { FAKE_ADAPTER_MODE: "hang-pid", FAKE_ADAPTER_SIDE: side }), async () => {
      const job = jobIn(h);
      const runner = realStartStream(job);
      pids.push(runner.pid);
      assert.ok(await waitFor(() => existsSync(side + ".sleeper"), 20000), "the voice program was asked for part 2");
      const adapter = Number(readFileSync(side, "utf8")), sleeper = Number(readFileSync(side + ".sleeper", "utf8"));
      pids.push(adapter, sleeper);
      assert.ok(pids.every(alive), "all three are running before the stop");
      assert.deepEqual(stop(), { stopped: true });
      assert.ok(await waitFor(() => !pids.some(alive), 5000), `still running after stop: ${pids.filter(alive)}`);
      assert.notEqual(readWav(readFileSync(job.file)), null, "the speech file is still a valid WAV");
      assert.equal(existsSync(join(h, "playing.json")), false);
    });
  } finally {
    for (const pid of pids) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
    cleanup(h);
  }
});

// A whole speech in a real runner, with a fast fake voice program: the speech file ends with all
// the parts, the runner leaves by itself and leaves nothing behind.
async function wholeSpeech(h, last) {
  const speechFile = join(h, "recaps", "last.json");
  const job = jobIn(h, {}, 1);
  if (last) writeFileSync(speechFile, JSON.stringify(last));
  const runner = realStartStream(job);
  try {
    assert.ok(await waitFor(() => !alive(runner.pid), 40000), "the runner ends by itself");
  } finally { try { process.kill(runner.pid, "SIGKILL"); } catch { /* gone */ } }
  return { job, speechFile };
}

test("a runner that finishes: all parts in the file, last.json closed, nothing left", async () => {
  const h = tmpHome();
  try {
    await withEnv(isolated(h, { FAKE_ADAPTER_MODE: "ok", FAKE_ADAPTER_SIDE: undefined }), async () => {
      const { job, speechFile } = await wholeSpeech(h, { file: "x", at: 1, speechId: "s1", inProgress: true });
      assert.equal(readWav(readFileSync(job.file)).data.length, 48000 + 2 * 4800, "part 1 plus two parts");
      const last = JSON.parse(readFileSync(speechFile, "utf8"));
      assert.equal(last.inProgress, false);
      assert.equal(last.speechId, "s1");
      assert.equal(existsSync(join(h, "playing.json")), false);
      assert.equal(existsSync(join(h, "recaps", "stream-note.json")), false);
      assert.equal(existsSync(job.file + ".tmp"), false);
    });
  } finally { cleanup(h); }
});

test("a runner whose speech is no longer the newest leaves last.json alone", async () => {
  const h = tmpHome();
  try {
    await withEnv(isolated(h, { FAKE_ADAPTER_MODE: "ok", FAKE_ADAPTER_SIDE: undefined }), async () => {
      const newer = { file: "newer.wav", at: 2, speechId: "newer", inProgress: true };
      const { speechFile } = await wholeSpeech(h, newer);
      assert.deepEqual(JSON.parse(readFileSync(speechFile, "utf8")), newer);
    });
  } finally { cleanup(h); }
});

test("a runner whose voice program fails leaves the note and what was made", async () => {
  const h = tmpHome();
  try {
    await withEnv(isolated(h, { FAKE_ADAPTER_MODE: "error", FAKE_ADAPTER_SIDE: undefined }), async () => {
      const { job, speechFile } = await wholeSpeech(h, { file: "x", at: 1, speechId: "s1", inProgress: true });
      assert.equal(readWav(readFileSync(job.file)).data.length, 48000, "only part 1 was made");
      const note = JSON.parse(readFileSync(join(h, "recaps", "stream-note.json"), "utf8"));
      assert.deepEqual({ ...note, detail: undefined }, { speechId: "s1", part: 2, parts: 3, detail: undefined });
      assert.match(note.detail, /voice model missing/);
      assert.equal(JSON.parse(readFileSync(speechFile, "utf8")).inProgress, false);
    });
  } finally { cleanup(h); }
});
