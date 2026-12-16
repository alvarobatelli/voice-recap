// Play a WAV file detached from the agent, and stop it on demand.
//
// The player never runs straight from the CLI. A small detached Node process
// (play-runner.mjs) runs it, because on Windows a detached powershell.exe exits
// without doing anything, and a non-detached child dies with its parent.
// The runner's pid is what playing.json records, so stop() works at once.
import { spawn as nodeSpawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { home } from "./config.mjs";
import { inspectProcess, isSameProcess } from "./proc.mjs";
import { hasBin } from "./which.mjs";

export class NoPlayerError extends Error {
  constructor() { super("no audio player found"); this.name = "NoPlayerError"; this.msgKey = "no_player"; }
}

// A speech of 6,000 characters at half speed can run past 10 minutes.
const MAX_AGE_MS = 20 * 60 * 1000;
const RUNNER = fileURLToPath(new URL("./play-runner.mjs", import.meta.url));
export const playingFile = () => join(home(), "playing.json");

// Pure: which command plays this file on this platform. The Windows path
// travels in an environment variable, never inside the command line.
export function playerCommand(platform, wavPath, has) {
  if (platform === "win32") {
    return {
      cmd: "powershell",
      args: ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command",
        "(New-Object Media.SoundPlayer $env:VR_WAV).PlaySync()"],
      env: { VR_WAV: wavPath },
    };
  }
  if (platform === "darwin") return { cmd: "afplay", args: [wavPath] };
  if (has("paplay")) return { cmd: "paplay", args: [wavPath] };
  if (has("aplay")) return { cmd: "aplay", args: [wavPath] };
  if (has("ffplay")) return { cmd: "ffplay", args: ["-nodisp", "-autoexit", "-loglevel", "quiet", wavPath] };
  return null;
}

// Is there a program that can play a WAV on this computer?
export function hasPlayer(platform = process.platform, has = hasBin) {
  return playerCommand(platform, "x.wav", has) !== null;
}

const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

// Ends the process and everything under it. taskkill /T /F ends the process it was asked for and
// then exits 128 or 255 when something else in the tree was already gone or could not be ended,
// so on Windows "stopped" means the process is gone, whatever the exit code says.
export function killTree(pid, { platform = process.platform, run = spawnSync, kill = process.kill.bind(process), alive = isAlive, wait = sleepMs } = {}) {
  if (platform === "win32") {
    const r = run("taskkill", ["/PID", String(pid), "/T", "/F", "/FI", "IMAGENAME eq node.exe"], { windowsHide: true, stdio: "ignore" });
    if (r.status === 0) return true;
    for (let i = 0; i < 40; i++) { // up to 2 s for the system to finish ending it
      if (!alive(pid)) return true;
      wait(50);
    }
    return false;
  }
  try { kill(-pid, "SIGTERM"); return true; } catch { /* not a group leader */ }
  try { kill(pid, "SIGTERM"); return true; } catch { return false; }
}

const defaultKill = (pid) => killTree(pid);

// Pids are reused by the system. Only a node process that began when we recorded the audio is
// stopped; anything else (or a process we cannot identify) is left alone.
export function stop({ kill = defaultKill, now = Date.now(), inspect = inspectProcess } = {}) {
  let info;
  try { info = JSON.parse(readFileSync(playingFile(), "utf8")); } catch { return { stopped: false }; }
  rmSync(playingFile(), { force: true });
  const fresh = Number.isInteger(info?.pid) && Number.isFinite(info?.started) && now - info.started < MAX_AGE_MS;
  if (!fresh || !isSameProcess(info, inspect(info.pid))) return { stopped: false };
  return { stopped: Boolean(kill(info.pid)) };
}

export async function play(wavPath, deps = {}) {
  const { spawn = nodeSpawn, stop: stopFn = stop, platform = process.platform, has = hasBin } = deps;
  stopFn(); // two recaps in a row must never overlap
  if (!playerCommand(platform, wavPath, has)) throw new NoPlayerError();
  const child = spawn(process.execPath, [RUNNER, wavPath], {
    detached: true, stdio: "ignore", windowsHide: true,
    env: { ...process.env, VOICE_RECAP_HOME: home() },
  });
  child.on?.("error", () => {});
  child.unref?.();
  try {
    mkdirSync(home(), { recursive: true });
    writeFileSync(playingFile(), JSON.stringify({ pid: child.pid, started: Date.now() }));
  } catch { /* playing still works; stop just cannot find it */ }
  return { pid: child.pid };
}
