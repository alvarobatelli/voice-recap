// The system voice: Windows SAPI, macOS say, Linux espeak-ng. No key needed.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasBin } from "../lib/which.mjs";
import { NoSystemVoiceError, ProviderError } from "./errors.mjs";
import { listCommand, parseVoices, synthCommand } from "./system-cmd.mjs";

export const id = "system";
export const experimental = false;
export const supports = { speed: true, style: false };

// First useful line of what a command printed. Windows PowerShell wraps its errors in XML
// ("#< CLIXML"): that says nothing to a person, so it is replaced by a plain sentence.
export function failureDetail(text) {
  const first = String(text).split(/\r?\n/).find((l) => l.trim())?.trim() ?? "";
  return first.startsWith("#<") ? "the voice could not be used" : first.slice(0, 160);
}

// Runs a command, hidden, with the abort signal. Resolves with stdout.
export function runCommand(spec, signal) {
  return new Promise((resolve, reject) => {
    execFile(spec.cmd, spec.args, {
      env: { ...process.env, ...(spec.env ?? {}) }, windowsHide: true, signal,
      encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      if (err.code === "ABORT_ERR" || err.name === "AbortError") return reject(new ProviderError("timeout"));
      if (err.code === "ENOENT") return reject(new NoSystemVoiceError());
      reject(new ProviderError("bad_response", failureDetail(stderr || err.message)));
    });
  });
}

export async function synth({ text, voice, speed = 1, signal, run = runCommand, platform = process.platform, has = hasBin }) {
  const dir = mkdtempSync(join(tmpdir(), "voice-recap-"));
  try {
    const textFile = join(dir, "in.txt");
    const outFile = join(dir, "out.wav");
    writeFileSync(textFile, text, "utf8");
    const spec = synthCommand(platform, { textFile, outFile, voice, speed, has });
    if (!spec) throw new NoSystemVoiceError();
    await run(spec, signal);
    return readFileSync(outFile);
  } catch (e) {
    if (e?.code === "ENOENT" && !(e instanceof ProviderError)) throw new ProviderError("bad_response", "no audio was produced");
    throw e;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function listVoices({ signal, run = runCommand, platform = process.platform, has = hasBin } = {}) {
  const spec = listCommand(platform, has);
  if (!spec) return [];
  const out = await run(spec, signal);
  return parseVoices(platform, out);
}
