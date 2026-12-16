import { test } from "node:test";
import assert from "node:assert/strict";
import {
  INSPECT_TIMEOUT_MS, inspectCommand, inspectProcess, isSameProcess, parseProcessInfo,
} from "../skills/voice-recap/scripts/lib/proc.mjs";

test("Windows: the pid travels in an environment variable and the script is encoded", () => {
  const spec = inspectCommand("win32", 4242);
  assert.equal(spec.cmd, "powershell");
  assert.equal(spec.env.VR_PID, "4242");
  assert.ok(spec.args.includes("-EncodedCommand"));
  assert.ok(!JSON.stringify(spec.args).includes("4242"));
});

test("macOS and Linux ask ps for the start time and the program name", () => {
  const spec = inspectCommand("linux", 4242);
  assert.equal(spec.cmd, "ps");
  assert.ok(spec.args.includes("-p") && spec.args.includes("4242"));
  assert.equal(spec.env.LC_ALL, "C");
});

test("parseProcessInfo reads the Windows answer", () => {
  assert.deepEqual(parseProcessInfo("win32", "node|1765778645123\r\n"), { name: "node", startedAt: 1765778645123 });
  assert.equal(parseProcessInfo("win32", ""), null);
  assert.equal(parseProcessInfo("win32", "node|abc"), null);
});

test("parseProcessInfo reads ps output (Linux program name, macOS full path)", () => {
  const at = new Date(2026, 11, 15, 3, 4, 5).getTime();
  assert.deepEqual(parseProcessInfo("linux", "Tue Dec 15 03:04:05 2026 node\n"), { name: "node", startedAt: at });
  assert.deepEqual(parseProcessInfo("darwin", " Tue Dec  5 03:04:05 2026 /usr/local/bin/node\n"),
    { name: "node", startedAt: new Date(2026, 11, 5, 3, 4, 5).getTime() });
  assert.equal(parseProcessInfo("linux", "garbage"), null);
});

test("inspectProcess returns null when the process is gone or the command fails", () => {
  assert.equal(inspectProcess(1, { platform: "linux", run: () => ({ status: 1, stdout: "" }) }), null);
  assert.equal(inspectProcess(1, { platform: "linux", run: () => { throw new Error("no ps"); } }), null);
  const live = inspectProcess(1, { platform: "win32", run: () => ({ status: 0, stdout: "node.exe|1000\n" }) });
  assert.deepEqual(live, { name: "node", startedAt: 1000 });
});

test("isSameProcess needs a node process that started about when we recorded it", () => {
  const rec = { pid: 7, started: 100000 };
  assert.equal(isSameProcess(rec, { name: "node", startedAt: 98000 }), true);
  assert.equal(isSameProcess(rec, { name: "node", startedAt: 101500 }), true);
  assert.equal(isSameProcess(rec, { name: "node", startedAt: 100000 + 60000 }), false, "a newer process reused the pid");
  assert.equal(isSameProcess(rec, { name: "chrome", startedAt: 100000 }), false, "not node");
  assert.equal(isSameProcess(rec, null), false);
});

test("a real node process is recognised on this computer (any Node version, any system)", async () => {
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });
  const started = Date.now();
  try {
    await new Promise((r) => setTimeout(r, 200));
    const live = inspectProcess(child.pid);
    assert.ok(live, "the system could tell what this pid is");
    assert.equal(isSameProcess({ pid: child.pid, started }, live), true, `seen as ${JSON.stringify(live)}`);
  } finally { child.kill(); }
});

test("Linux: the program name is the executable, never the thread name Node 24 gives the main thread", () => {
  const ps = "Wed Dec 16 01:14:33 2026 MainThread\n";
  const live = inspectProcess(7, { platform: "linux", run: () => ({ status: 0, stdout: ps }), readExe: () => "/usr/local/bin/node" });
  assert.equal(live.name, "node");
  assert.equal(inspectProcess(7, { platform: "linux", run: () => ({ status: 0, stdout: ps }), readExe: () => "/usr/bin/node (deleted)" }).name, "node", "node upgraded while it ran");
  assert.equal(inspectProcess(7, { platform: "linux", run: () => ({ status: 0, stdout: ps }), readExe: () => "/usr/bin/chrome" }).name, "chrome");
  const noProc = () => { throw new Error("ENOENT"); };
  assert.equal(inspectProcess(7, { platform: "linux", run: () => ({ status: 0, stdout: ps }), readExe: noProc }).name, "MainThread", "no /proc: what ps said");
  const mac = inspectProcess(7, { platform: "darwin", run: () => ({ status: 0, stdout: " Tue Dec  5 03:04:05 2026 /usr/local/bin/node\n" }), readExe: () => assert.fail("macOS has no /proc") });
  assert.equal(mac.name, "node");
});

test("the process lookup waits long enough for a cold PowerShell on a busy computer", () => {
  assert.ok(INSPECT_TIMEOUT_MS >= 20000, "5 s was not enough on Windows CI: stop() did nothing");
});
