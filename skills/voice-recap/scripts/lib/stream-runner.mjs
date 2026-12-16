// Makes and plays the rest of a long speech with a local voice. Started detached by
// realStartStream() in stream.mjs, never from the command line.
// Usage: node stream-runner.mjs <job file>   (the job file is read and deleted at once)
//
// Part 1 is already in the speech file. This process plays it, makes parts 2, 3... one at a time
// and plays each one when the one before it ends (runStream does that). The voice program, if
// there is one, is a child of this process, so stop() (which ends this process and everything
// under it) silences everything and leaves nothing running.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { PROVIDERS } from "../providers/index.mjs";
import { ProviderError } from "../providers/errors.mjs";
import { getKey } from "./config.mjs";
import { asProviderError } from "./deadline.mjs";
import { playerCommand, playingFile } from "./play.mjs";
import { lastFile } from "./speak.mjs";
import { runStream, streamNoteFile } from "./stream.mjs";
import { isWav, wavDurationMs } from "./wav.mjs";
import { hasBin } from "./which.mjs";

const JOB_DIR_PREFIX = "voice-recap-job-";
const TMP_PREFIX = "voice-recap-stream-";
const STALE_MS = 60 * 60 * 1000;

let job = null;
try { job = JSON.parse(readFileSync(process.argv[2] ?? "", "utf8")); } catch { /* checked below */ }
// The job holds the text of the speech: it is gone before anything else happens.
try {
  const dir = dirname(process.argv[2]);
  if (basename(dir).startsWith(JOB_DIR_PREFIX)) rmSync(dir, { recursive: true, force: true });
} catch { /* nothing to delete */ }

const mod = job ? PROVIDERS[job.provider] : null;
if (!mod?.local || !Array.isArray(job.parts) || typeof job.file !== "string" || typeof job.speechId !== "string") process.exit(2);
const store = job.store ?? "recaps";

// Pieces that an earlier runner killed in the middle could not delete.
try {
  for (const name of readdirSync(tmpdir())) {
    if (!name.startsWith(TMP_PREFIX)) continue;
    const dir = join(tmpdir(), name);
    if (Date.now() - statSync(dir).mtimeMs > STALE_MS) rmSync(dir, { recursive: true, force: true });
  }
} catch { /* a tidy-up that fails is not a problem */ }
const tmp = mkdtempSync(join(tmpdir(), TMP_PREFIX));

function forgetMe() {
  try {
    if (JSON.parse(readFileSync(playingFile(), "utf8")).pid === process.pid) rmSync(playingFile(), { force: true });
  } catch { /* nothing to clean */ }
}
function cleanup() {
  rmSync(tmp, { recursive: true, force: true });
  rmSync(job.file + ".tmp", { force: true });
  forgetMe();
}
for (const sig of ["SIGTERM", "SIGHUP"]) process.on(sig, () => { cleanup(); process.exit(143); });

// A file is written beside its final name and renamed onto it: a "stop" in the middle of a write
// never leaves a cut WAV for "repeat", and a reader never sees half of a JSON file.
function writeAtomic(path, data) {
  const partial = path + ".tmp";
  writeFileSync(partial, data);
  renameSync(partial, path);
}

const key = getKey(job.provider); // a local voice needs none; the optional one is sent when it exists
let session = null, openError = null;
if (mod.openSession) { // started now, so the program loads its model while part 1 plays
  try { session = mod.openSession({ local: job.local }); } catch (e) { openError = e; }
}

const deps = {
  async synth(text, signal) {
    if (openError) throw asProviderError(openError, key?.value, job.provider);
    let wav;
    try {
      wav = session
        ? await session.synth({ text, voice: job.voice, lang: job.lang, speed: job.speed, signal })
        : await mod.synth({
          text, voice: job.voice, lang: job.lang, speed: job.speed, style: "",
          key: key?.value, keyName: key?.name, fetch: globalThis.fetch, signal, local: job.local,
        });
    } catch (e) { throw asProviderError(e, key?.value, job.provider); }
    if (!isWav(wav)) throw new ProviderError("bad_response", "the audio is not a WAV file");
    return wav;
  },
  // Resolves when the audio of this part ends. A player that cannot run counts as ended, so the
  // speech file still gets every part; with no player at all the part's own length is waited.
  play: (wav, i) => new Promise((resolve) => {
    const part = join(tmp, `part-${i}.wav`);
    const done = () => { rmSync(part, { force: true }); resolve(); };
    try { writeFileSync(part, wav); } catch { return resolve(); }
    const spec = playerCommand(process.platform, part, hasBin);
    if (!spec) { setTimeout(done, wavDurationMs(wav)); return; }
    const child = spawn(spec.cmd, spec.args, { stdio: "ignore", windowsHide: true, env: { ...process.env, ...(spec.env ?? {}) } });
    child.on("error", done);
    child.on("exit", done);
  }),
  writeFile: writeAtomic,
  readLast() { try { return JSON.parse(readFileSync(lastFile(store), "utf8")); } catch { return null; } },
  writeLast: (o) => writeAtomic(lastFile(store), JSON.stringify(o)),
  writeNote: (o) => writeAtomic(streamNoteFile(store), JSON.stringify(o)),
  now: Date.now,
};

let code = 0;
try {
  await runStream({ speechId: job.speechId, parts: job.parts, first: readFileSync(job.file), file: job.file, store }, deps);
} catch { code = 1; } finally {
  try { session?.close(); } catch { /* the program is already gone */ }
  cleanup();
}
process.exitCode = code;
setTimeout(() => process.exit(code), 10000).unref(); // the program is closed or killed within 2 s; this is the last resort
