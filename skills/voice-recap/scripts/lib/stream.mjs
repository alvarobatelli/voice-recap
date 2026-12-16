// A long text with a local voice: part 1 is made by speak(), the rest by a detached runner that
// plays each part as soon as the one before it ends. runStream is the pipeline and touches no
// file and no process: everything goes through `deps`, so it is tested with fakes.
import { spawn as nodeSpawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { home } from "./config.mjs";
import { withTimeout } from "./deadline.mjs";
import { playingFile, stop as realStop } from "./play.mjs";
import { joinWavs } from "./wav.mjs";

const RUNNER = fileURLToPath(new URL("./stream-runner.mjs", import.meta.url));

// A text longer than this is made in parts that start playing early (local voices only).
export const STREAM_MIN_CHARS = 300;

// Time budget of one part: the first (made inside speak) and each one after it (made in the runner).
export const localFirstMs = (chars) => Math.min(15000 + 100 * chars, 60000);
export const localNextMs = (chars) => Math.min(15000 + 150 * chars, 240000);

// Why the last speech stopped part-way; shown once by the next speak, repeat or test.
export const streamNoteFile = (store = "recaps") => join(home(), store, "stream-note.json");

// Reads the note and deletes it, so it is shown once. A file that is not a note is just deleted.
export function takeStreamNote(store = "recaps") {
  const file = streamNoteFile(store);
  let raw;
  try { raw = readFileSync(file, "utf8"); } catch { return null; }
  rmSync(file, { force: true });
  try {
    const n = JSON.parse(raw);
    if (Number.isInteger(n?.part) && Number.isInteger(n?.parts)) return { part: n.part, parts: n.parts, detail: typeof n.detail === "string" ? n.detail : "" };
  } catch { /* a broken note is dropped */ }
  return null;
}

// Starts the runner for the rest of a speech, detached from the agent, and records it in
// playing.json like play() does, so stop() reaches it. The job (the text) goes through a private
// temp file that the runner deletes at once, never through the command line.
export function realStartStream(job, { spawn = nodeSpawn, stopFn = realStop } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "voice-recap-job-"));
  try {
    const jobFile = join(dir, "job.json");
    writeFileSync(jobFile, JSON.stringify(job), { mode: 0o600 });
    stopFn(); // a speech another session started while part 1 was made must not overlap this one
    const child = spawn(process.execPath, [RUNNER, jobFile], {
      detached: true, stdio: "ignore", windowsHide: true,
      env: { ...process.env, VOICE_RECAP_HOME: home() },
    });
    child.on?.("error", () => {});
    child.unref?.();
    if (!Number.isInteger(child.pid)) throw new Error("could not start the player process");
    const runner = { pid: child.pid, started: Date.now() };
    try {
      mkdirSync(home(), { recursive: true });
      writeFileSync(playingFile(), JSON.stringify(runner));
    } catch { /* it still plays; stop just cannot find it */ }
    return runner;
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

const NOTE_DETAIL_MAX = 200;
const noteDetail = (e) => String(e?.detail || e?.message || e).slice(0, NOTE_DETAIL_MAX);

// A write that fails (a file held for a moment by an antivirus, say) must never stop the sound.
const safe = (fn, fallback = undefined) => { try { return fn(); } catch { return fallback; } };

// job = { speechId, parts, first (WAV of parts[0]), file (the speech file of the store), store }
// deps = { synth(text, signal), play(wav, index), writeFile(path, buf), readLast(), writeLast(obj),
//          writeNote(obj), now(), nextMs?(chars) }
// Two loops at once: the producer makes parts[1..] one at a time, the consumer plays them in order.
// Returns { played, failedAt }: failedAt is the part (counted from 1) that could not be made.
export async function runStream(job, deps) {
  const { speechId, parts, first, file } = job;
  const nextMs = deps.nextMs ?? localNextMs;
  const owner = () => safe(() => deps.readLast()?.speechId === speechId, false);
  const ready = [first];
  let producing = true, ended = false, failure = null, wake = null;
  const poke = () => { const w = wake; wake = null; w?.(); };

  const produce = async () => {
    try {
      for (let k = 1; k < parts.length && !ended; k++) {
        let wav;
        try {
          wav = await withTimeout(nextMs(parts[k].length), (signal) => deps.synth(parts[k], signal));
        } catch (e) { failure = { k, detail: noteDetail(e) }; return; }
        const joined = joinWavs([...ready, wav]);
        if (!joined) { failure = { k, detail: "the audio parts do not match" }; return; }
        ready.push(wav);
        safe(() => deps.writeFile(file, joined));
        if (owner()) safe(() => deps.writeLast({ ...deps.readLast(), file, at: deps.now(), speechId, inProgress: true }));
        poke();
      }
    } finally { producing = false; poke(); }
  };
  const producer = produce();

  let played = 0, playerFailed = false;
  try {
    for (let i = 0; ; ) {
      if (i < ready.length) {
        await deps.play(ready[i], i);
        played++; i++;
      } else if (!producing) break;
      else await new Promise((r) => { wake = r; });
    }
  } catch { playerFailed = true; /* the player failed: the speech ends here */ } finally { ended = true; }
  if (!playerFailed) await producer; // after a player failure no part is waited for

  const mine = owner();
  if (failure && mine) safe(() => deps.writeNote({ speechId, part: failure.k + 1, parts: parts.length, detail: failure.detail }));
  if (mine) safe(() => deps.writeLast({ ...deps.readLast(), inProgress: false }));
  return { played, failedAt: failure ? failure.k + 1 : null };
}
