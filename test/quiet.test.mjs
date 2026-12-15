import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const QUIET = new URL("../skills/voice-recap/scripts/lib/quiet.mjs", import.meta.url).href;

test("only the Node 18 fetch warning is silenced; other warnings still show", () => {
  const code = `import ${JSON.stringify(QUIET)};
process.emitWarning("The Fetch API is an experimental feature. This feature could change at any time", "ExperimentalWarning");
process.emitWarning("something else is experimental", "ExperimentalWarning");`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", windowsHide: true, timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!/Fetch API/i.test(r.stderr), r.stderr);
  assert.match(r.stderr, /something else is experimental/);
});
