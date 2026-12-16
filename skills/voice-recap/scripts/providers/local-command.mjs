// A program on this computer that makes the voice (a script that uses Kokoro, Piper, anything
// that writes a WAV). It is started once per speech and speaks a line protocol on stdin/stdout:
//   in : one JSON line per part: {"text","out","voice","lang","speed"}   (UTF-8)
//   out: one line when the WAV is written to "out": "ok", or "error: <reason>"
//   other lines on stdout are ignored; when stdin closes the program ends.
// The command is never run through a shell and the text never goes on a command line.
import { spawn as nodeSpawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProviderError } from "./errors.mjs";
import { ensureWav, scrub } from "./http.mjs";

export const id = "local-command";
export const experimental = false;
export const needsKey = false;
export const local = true;
export const supports = { speed: true, style: false };

const CLOSE_GRACE_MS = 2000;
const STDERR_KEEP = 2000;
const STDOUT_MAX = 1024 * 1024;

// The program and everything it started, so a hung voice leaves nothing behind.
function killTree(child, platform) {
  try {
    if (platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else child.kill("SIGKILL");
  } catch { /* already gone */ }
  try { child.kill(); } catch { /* already gone */ }
}

export function openSession({ local: cfg, platform = process.platform, spawn = nodeSpawn, closeMs = CLOSE_GRACE_MS } = {}) {
  const command = cfg?.command;
  if (!Array.isArray(command) || command.length === 0) throw new ProviderError("local_setup", "no command saved");
  if (platform === "win32" && /\.(bat|cmd)$/i.test(command[0])) {
    throw new ProviderError("local_setup", ".bat/.cmd needs a shell; point to the program itself");
  }

  let child;
  try {
    child = spawn(command[0], command.slice(1), { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: false });
  } catch (e) {
    throw new ProviderError("local_setup", `cannot start the program (${e?.code ?? "error"})`);
  }

  let pending = null; // { resolve, reject } of the part being made
  let ended = null;   // the error every later call gets once the program is gone
  let exited = false;
  let stderrTail = "";
  let outBuf = "";
  let closeTimer = null;

  const settle = (kind, value) => {
    const p = pending;
    pending = null;
    if (p) p[kind](value);
  };
  const end = (err) => { ended ??= err; settle("reject", ended); };

  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (chunk) => {
    outBuf += chunk;
    let i;
    while ((i = outBuf.indexOf("\n")) >= 0) {
      const line = outBuf.slice(0, i).trim();
      outBuf = outBuf.slice(i + 1);
      if (line === "ok") settle("resolve");
      else if (line.startsWith("error:")) settle("reject", new ProviderError("bad_response", scrub(line.slice(6))));
    }
    if (outBuf.length > STDOUT_MAX) outBuf = "";
  });
  child.stderr?.on("data", (chunk) => { stderrTail = (stderrTail + chunk).slice(-STDERR_KEEP); });
  child.stdin?.on("error", () => { /* the program is gone: "close" says why */ });
  child.on("error", (e) => {
    exited = true;
    end(new ProviderError("local_setup", `cannot start the program (${e?.code ?? "error"})`));
  });
  child.on("close", (code) => {
    exited = true;
    clearTimeout(closeTimer);
    const tail = stderrTail.replace(/\s+/g, " ").trim().slice(-100);
    end(new ProviderError("bad_response", tail || `the program stopped (exit code ${code})`));
  });

  const one = async ({ text, voice, lang, speed, signal }) => {
    if (signal?.aborted) throw new ProviderError("timeout");
    if (ended) throw ended;
    const dir = mkdtempSync(join(tmpdir(), "voice-recap-local-"));
    const out = join(dir, "out.wav");
    let onAbort;
    try {
      const answered = new Promise((resolve, reject) => { pending = { resolve, reject }; });
      onAbort = () => {
        ended ??= new ProviderError("timeout");
        killTree(child, platform);
        settle("reject", new ProviderError("timeout"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      child.stdin.write(JSON.stringify({ text, out, voice: voice ?? "", lang, speed }) + "\n", "utf8");
      await answered;
      let wav;
      try { wav = readFileSync(out); } catch { throw new ProviderError("bad_response", "no audio was produced"); }
      return ensureWav(wav);
    } finally {
      pending = null;
      if (onAbort) signal?.removeEventListener("abort", onAbort);
      rmSync(dir, { recursive: true, force: true });
    }
  };

  // One line in flight at a time: the program makes one part, then the next.
  let tail = Promise.resolve();
  const synth = (args) => {
    const run = tail.then(() => one(args));
    tail = run.catch(() => {});
    return run;
  };

  const close = () => {
    try { child.stdin?.end(); } catch { /* already closed */ }
    if (exited) return;
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => { if (!exited) killTree(child, platform); }, closeMs);
  };

  return { synth, close };
}

// One speech with one part: the program is started, asked once and closed.
export async function synth({ local: cfg, ...args }) {
  const session = openSession({ local: cfg });
  try {
    return await session.synth(args);
  } finally {
    session.close();
  }
}

export async function listVoices() {
  return [];
}
