import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn as nodeSpawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as localCommand from "../skills/voice-recap/scripts/providers/local-command.mjs";
import { ProviderError } from "../skills/voice-recap/scripts/providers/errors.mjs";
import { isWav } from "../skills/voice-recap/scripts/lib/wav.mjs";
import { tmpHome, cleanup, withEnv } from "./helpers.mjs";

const ADAPTER = fileURLToPath(new URL("./fake-adapter.mjs", import.meta.url));
const local = { url: "http://127.0.0.1:8880/v1", model: "kokoro", command: [process.execPath, ADAPTER] };
const { openSession } = localCommand;

// A spawn that remembers the children it started.
function watched() {
  const children = [];
  const spawn = (...args) => { const c = nodeSpawn(...args); children.push(c); return c; };
  return { spawn, children };
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function goneWithin(pid, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (!alive(pid)) return true; await new Promise((r) => setTimeout(r, 50)); }
  return !alive(pid);
}
const req = (over = {}) => ({ text: "Hello there.", voice: "pf_dora", lang: "pt-BR", speed: 1, ...over });
const mode = (m, extra = {}) => ({ FAKE_ADAPTER_MODE: m, ...extra });

test("the provider is keyless and local", () => {
  assert.deepEqual([localCommand.id, localCommand.experimental, localCommand.needsKey, localCommand.local], ["local-command", false, false, true]);
  assert.deepEqual(localCommand.supports, { speed: true, style: false });
});

test("two parts in one session start the program once", async () => {
  const { spawn, children } = watched();
  await withEnv(mode("ok"), async () => {
    const s = openSession({ local, spawn });
    const a = await s.synth(req({ text: "Part one." }));
    const b = await s.synth(req({ text: "Part two." }));
    assert.equal(isWav(a) && isWav(b), true);
    s.close();
  });
  assert.equal(children.length, 1);
  assert.equal(await goneWithin(children[0].pid, 3000), true, "close lets the program end");
});

test("calls in a session are made one at a time, in order", async () => {
  const { spawn } = watched();
  await withEnv(mode("ok"), async () => {
    const s = openSession({ local, spawn });
    const all = await Promise.all([s.synth(req()), s.synth(req()), s.synth(req())]);
    assert.equal(all.every(isWav), true);
    s.close();
  });
});

test("the one-shot synth hands the text to the program", async () => {
  const h = tmpHome();
  const side = join(h, "line.txt");
  await withEnv(mode("echo-utf8", { FAKE_ADAPTER_SIDE: side }), async () => {
    await localCommand.synth({ ...req({ text: "Plain text." }), local });
  });
  assert.equal(readFileSync(side, "utf8"), "Plain text.");
  cleanup(h);
});

test("utf8 text reaches the adapter intact", async () => {
  const h = tmpHome();
  const side = join(h, "side.txt");
  const text = "Ação concluída, não há erros.";
  await withEnv(mode("echo-utf8", { FAKE_ADAPTER_SIDE: side }), async () => {
    const s = openSession({ local });
    await s.synth(req({ text }));
    s.close();
  });
  assert.equal(readFileSync(side, "utf8"), text);
  cleanup(h);
});

test("error line becomes bad_response with the reason", async () => {
  await withEnv(mode("error"), async () => {
    const s = openSession({ local });
    await assert.rejects(s.synth(req()), (e) => e instanceof ProviderError && e.kind === "bad_response" && e.detail === "voice model missing");
    s.close();
  });
});

test("exit before answering is bad_response with stderr", async () => {
  await withEnv(mode("exit1"), async () => {
    const s = openSession({ local });
    await assert.rejects(s.synth(req()), (e) => e.kind === "bad_response" && /boom from the adapter/.test(e.detail) && e.detail.length <= 100);
    await assert.rejects(s.synth(req()), (e) => e.kind === "bad_response", "a dead program stays dead");
    s.close();
  });
});

test("non-wav output is bad_response", async () => {
  await withEnv(mode("garbage"), async () => {
    const s = openSession({ local });
    await assert.rejects(s.synth(req()), (e) => e.kind === "bad_response" && /WAV/.test(e.detail));
    s.close();
  });
});

test("a program that cannot start is local_setup", async () => {
  const s = openSession({ local: { ...local, command: [join(tmpdir(), "vr-no-such-program-xyz")] } });
  await assert.rejects(s.synth(req()), (e) => e instanceof ProviderError && e.kind === "local_setup");
  s.close();
});

test("hung adapter is killed on abort", async () => {
  const { spawn, children } = watched();
  await withEnv(mode("hang"), async () => {
    const s = openSession({ local, spawn });
    const ac = new AbortController();
    const p = s.synth({ ...req(), signal: ac.signal });
    setTimeout(() => ac.abort(), 300);
    await assert.rejects(p, (e) => e instanceof ProviderError && e.kind === "timeout");
    assert.equal(await goneWithin(children[0].pid, 5000), true, "the program is gone");
    s.close();
  });
});

test("an already aborted signal never reaches the program", async () => {
  await withEnv(mode("ok"), async () => {
    const s = openSession({ local });
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(s.synth({ ...req(), signal: ac.signal }), (e) => e.kind === "timeout");
    s.close();
  });
});

test("no command is local_setup", () => {
  for (const command of [null, undefined, []]) {
    assert.throws(() => openSession({ local: { ...local, command } }), (e) => e instanceof ProviderError && e.kind === "local_setup" && /no command/.test(e.detail));
  }
  assert.throws(() => openSession({ local: undefined }), (e) => e.kind === "local_setup");
});

test("bat and cmd are refused on windows", () => {
  for (const exe of ["C:\\tools\\run.bat", "C:\\tools\\RUN.CMD"]) {
    let spawned = 0;
    assert.throws(
      () => openSession({ local: { ...local, command: [exe, "x"] }, platform: "win32", spawn: () => { spawned++; } }),
      (e) => e instanceof ProviderError && e.kind === "local_setup" && /shell/.test(e.detail),
    );
    assert.equal(spawned, 0, `${exe} was never spawned`);
  }
});

test("close kills a child that does not exit", async () => {
  const { spawn, children } = watched();
  await withEnv(mode("noexit"), async () => {
    const s = openSession({ local, spawn, closeMs: 150 });
    await s.synth(req());
    assert.equal(alive(children[0].pid), true);
    s.close();
    assert.equal(await goneWithin(children[0].pid, 5000), true);
  });
});

test("temporary folders are removed", async () => {
  const count = () => readdirSync(tmpdir()).filter((n) => n.startsWith("voice-recap-local-")).length;
  const before = count();
  await withEnv(mode("ok"), async () => {
    const s = openSession({ local });
    await s.synth(req());
    s.close();
  });
  await withEnv(mode("error"), async () => {
    const s = openSession({ local });
    await assert.rejects(s.synth(req()));
    s.close();
  });
  assert.equal(count(), before);
});

test("the one-shot synth works and listVoices is empty", async () => {
  await withEnv(mode("ok"), async () => {
    assert.equal(isWav(await localCommand.synth({ ...req(), local })), true);
  });
  assert.deepEqual(await localCommand.listVoices({}), []);
});
