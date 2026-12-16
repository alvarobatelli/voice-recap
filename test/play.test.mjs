import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { playerCommand, hasPlayer, play, stop, killTree, NoPlayerError } from "../skills/voice-recap/scripts/lib/play.mjs";
import { tmpHome, cleanup, withEnv } from "./helpers.mjs";

test("playerCommand win32 keeps the path out of the command line", () => {
  const wav = "C:\\Users\\João Silva\\a.wav";
  const spec = playerCommand("win32", wav, () => true);
  assert.equal(spec.cmd, "powershell");
  assert.ok(spec.args.every((a) => !a.includes("João")));
  assert.equal(spec.env.VR_WAV, wav);
  assert.ok(spec.args.includes("Hidden"));
});

test("playerCommand darwin and linux", () => {
  assert.deepEqual(playerCommand("darwin", "/t/a.wav", () => false), { cmd: "afplay", args: ["/t/a.wav"] });
  assert.equal(playerCommand("linux", "/t/a.wav", (b) => b === "aplay").cmd, "aplay");
  assert.equal(playerCommand("linux", "/t/a.wav", (b) => b === "ffplay").cmd, "ffplay");
  assert.equal(playerCommand("linux", "/t/a.wav", () => true).cmd, "paplay");
  assert.equal(playerCommand("linux", "/t/a.wav", () => false), null);
});

const ours = () => ({ name: "node", startedAt: Date.now() });

test("stop() still works 15 minutes into a long speech", () => {
  const h = tmpHome();
  const started = Date.now() - 15 * 60000;
  writeFileSync(join(h, "playing.json"), JSON.stringify({ pid: 4242, started }));
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const killed = [];
    assert.deepEqual(stop({ kill: (p) => { killed.push(p); return true; }, inspect: () => ({ name: "node", startedAt: started - 300 }) }), { stopped: true });
    assert.deepEqual(killed, [4242]);
  });
  cleanup(h);
});

test("stop() ignores a playing.json older than 20 minutes and deletes it", () => {
  const h = tmpHome();
  writeFileSync(join(h, "playing.json"), JSON.stringify({ pid: process.pid, started: Date.now() - 21 * 60000 }));
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const killed = [];
    assert.deepEqual(stop({ kill: (p) => { killed.push(p); return true; }, inspect: ours }), { stopped: false });
    assert.deepEqual(killed, []);
    assert.equal(existsSync(join(h, "playing.json")), false);
  });
  cleanup(h);
});

test("stop() kills a fresh pid once, and does nothing without a file", () => {
  const h = tmpHome();
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    assert.deepEqual(stop({ kill: () => assert.fail("should not kill"), inspect: ours }), { stopped: false });
    const started = Date.now() - 1000;
    writeFileSync(join(h, "playing.json"), JSON.stringify({ pid: 4242, started }));
    const killed = [];
    assert.deepEqual(stop({ kill: (p) => { killed.push(p); return true; }, inspect: () => ({ name: "node", startedAt: started - 300 }) }), { stopped: true });
    assert.deepEqual(killed, [4242]);
    assert.equal(existsSync(join(h, "playing.json")), false);
  });
  cleanup(h);
});

test("play() stops the previous audio before spawning the detached runner and records its pid", async () => {
  const h = tmpHome();
  const order = [];
  const fakeSpawn = (cmd, args, opts) => {
    order.push("spawn");
    assert.equal(cmd, process.execPath);
    assert.match(args[0], /play-runner.mjs$/);
    assert.equal(args[1], "/t/a b.wav");
    assert.equal(opts.detached, true);
    assert.equal(opts.stdio, "ignore");
    assert.equal(opts.windowsHide, true);
    assert.equal(opts.env.VOICE_RECAP_HOME, h);
    return { pid: 777, unref() { order.push("unref"); }, on() {} };
  };
  await withEnv({ VOICE_RECAP_HOME: h }, async () => {
    const r = await play("/t/a b.wav", { spawn: fakeSpawn, stop: () => order.push("stop"), platform: "linux", has: (b) => b === "aplay" });
    assert.equal(r.pid, 777);
    assert.deepEqual(order, ["stop", "spawn", "unref"]);
    assert.equal(JSON.parse(readFileSync(join(h, "playing.json"), "utf8")).pid, 777);
  });
  cleanup(h);
});

test("play() throws NoPlayerError when no player exists", async () => {
  const h = tmpHome();
  await withEnv({ VOICE_RECAP_HOME: h }, async () => {
    await assert.rejects(play("/t/a.wav", { spawn: () => assert.fail(), stop: () => {}, platform: "linux", has: () => false }), NoPlayerError);
  });
  cleanup(h);
});

test("stop() never kills a reused pid: another program, or the same pid started later", () => {
  const h = tmpHome();
  withEnv({ VOICE_RECAP_HOME: h }, () => {
    const started = Date.now() - 1000;
    const record = () => writeFileSync(join(h, "playing.json"), JSON.stringify({ pid: 4242, started }));
    const nokill = () => assert.fail("must not kill");
    record();
    assert.deepEqual(stop({ kill: nokill, inspect: () => ({ name: "chrome", startedAt: started }) }), { stopped: false });
    assert.equal(existsSync(join(h, "playing.json")), false, "the stale record is deleted");
    record();
    assert.deepEqual(stop({ kill: nokill, inspect: () => ({ name: "node", startedAt: started + 3600000 }) }), { stopped: false });
    record();
    assert.deepEqual(stop({ kill: nokill, inspect: () => null }), { stopped: false }, "process gone or unknown");
    assert.equal(existsSync(join(h, "playing.json")), false);
  });
  cleanup(h);
});

test("hasPlayer: always on windows and mac, on linux only when a player exists", () => {
  assert.equal(hasPlayer("win32", () => false), true);
  assert.equal(hasPlayer("darwin", () => false), true);
  assert.equal(hasPlayer("linux", () => false), false);
  assert.equal(hasPlayer("linux", (b) => b === "aplay"), true);
});

// taskkill /T /F ends the process it was asked for and then exits 128 or 255 when something else in
// the tree was already gone or could not be ended (seen on every Windows CI run). That is a stop.
test("killTree on Windows: taskkill exit 0 is stopped", () => {
  const calls = [];
  const run = (cmd, args) => { calls.push([cmd, args]); return { status: 0 }; };
  assert.equal(killTree(77, { platform: "win32", run, alive: () => assert.fail("not needed"), wait() {} }), true);
  assert.deepEqual(calls[0], ["taskkill", ["/PID", "77", "/T", "/F", "/FI", "IMAGENAME eq node.exe"]]);
});

test("killTree on Windows: a non-zero exit is still stopped when the process is gone", () => {
  for (const status of [128, 255, 1]) {
    let polls = 0;
    const alive = () => ++polls < 3; // gone on the third look
    assert.equal(killTree(77, { platform: "win32", run: () => ({ status }), alive, wait() {} }), true, `exit ${status}`);
  }
});

test("killTree on Windows: a non-zero exit with the process still running is not stopped", () => {
  let waited = 0;
  assert.equal(killTree(77, { platform: "win32", run: () => ({ status: 128 }), alive: () => true, wait: () => { waited++; } }), false);
  assert.ok(waited > 0 && waited <= 40, "it waits a little, then gives up");
});

test("killTree elsewhere signals the process group, then the process", () => {
  const sent = [];
  const kill = (id, sig) => { sent.push([id, sig]); if (id < 0) throw new Error("ESRCH"); };
  assert.equal(killTree(9, { platform: "linux", kill }), true);
  assert.deepEqual(sent, [[-9, "SIGTERM"], [9, "SIGTERM"]]);
  assert.equal(killTree(9, { platform: "linux", kill: () => { throw new Error("ESRCH"); } }), false);
});
