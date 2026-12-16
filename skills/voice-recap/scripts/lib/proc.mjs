// "Is this pid still the process we started?" The system reuses pids, so before stopping
// the audio we check that the process is a node program that began when we recorded it.
import { spawnSync } from "node:child_process";
import { readlinkSync } from "node:fs";

const TOLERANCE_MS = 10000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const encode = (script) => Buffer.from(script, "utf16le").toString("base64");

const WIN_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$p = Get-Process -Id ([int]$env:VR_PID)",
  "'{0}|{1}' -f $p.ProcessName, [DateTimeOffset]::new($p.StartTime).ToUnixTimeMilliseconds()",
].join("\n");

// Pure: the command that tells the program name and the start time of a pid.
export function inspectCommand(platform, pid) {
  if (platform === "win32") {
    return {
      cmd: "powershell",
      args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", encode(WIN_SCRIPT)],
      env: { VR_PID: String(pid) },
    };
  }
  return { cmd: "ps", args: ["-o", "lstart=", "-o", "comm=", "-p", String(pid)], env: { LC_ALL: "C" } };
}

const baseName = (s) => String(s).split(/[\/]/).pop().replace(/\.exe$/i, "");

// Pure: {name, startedAt (ms)} from the output of inspectCommand, or null.
export function parseProcessInfo(platform, out) {
  const text = String(out ?? "").trim();
  if (platform === "win32") {
    const m = /^(.+)\|(\d+)$/.exec(text);
    return m ? { name: baseName(m[1]), startedAt: Number(m[2]) } : null;
  }
  const m = /^\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d\d):(\d\d):(\d\d)\s+(\d{4})\s+(.+)$/.exec(text);
  const month = m ? MONTHS.indexOf(m[1]) : -1;
  if (!m || month < 0) return null;
  const startedAt = new Date(Number(m[6]), month, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])).getTime();
  return { name: baseName(m[7]), startedAt };
}

// Windows starts PowerShell cold for this: 0.3 s when idle, over 5 s on a busy or scanned machine
// (seen on CI). A timeout reads as "cannot tell" and the audio would not be stopped, so it is long.
export const INSPECT_TIMEOUT_MS = 30000;
const defaultRun = (spec) => spawnSync(spec.cmd, spec.args, {
  env: { ...process.env, ...spec.env }, encoding: "utf8", windowsHide: true, timeout: INSPECT_TIMEOUT_MS,
});

// Linux: the "comm" that ps prints is the name of the main THREAD, and Node 24 names it
// "MainThread". The program itself is whatever /proc/<pid>/exe points to.
const readExeLinux = (pid) => readlinkSync(`/proc/${pid}/exe`);

export function inspectProcess(pid, { platform = process.platform, run = defaultRun, readExe = readExeLinux } = {}) {
  try {
    const r = run(inspectCommand(platform, pid));
    const live = r.status === 0 ? parseProcessInfo(platform, r.stdout) : null;
    if (live && platform === "linux") {
      try { live.name = baseName(String(readExe(pid)).replace(/ \(deleted\)$/, "")); } catch { /* no /proc: keep what ps said */ }
    }
    return live;
  } catch { return null; }
}

// `rec` is what playing.json says ({pid, started}); `live` is what the system says now.
export function isSameProcess(rec, live) {
  if (!live || !/^node(js)?$/i.test(live.name)) return false;
  return Math.abs(live.startedAt - rec.started) <= TOLERANCE_MS;
}
