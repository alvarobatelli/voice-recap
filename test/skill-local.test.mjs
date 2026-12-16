import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const SKILL = read("../skills/voice-recap/SKILL.md");

test("skill names the local voice journey", () => {
  for (const word of ["detect-local", "local-command", "local-server", "600000"]) assert.ok(SKILL.includes(word), word);
  for (const phrase of ["use my Kokoro", "use my local voice", "usa o meu Kokoro", "usa a minha voz local"]) {
    assert.ok(SKILL.includes(phrase), phrase);
    const description = /^description: (.*)$/m.exec(SKILL)[1];
    assert.ok(description.includes(phrase), `${phrase} is in the description, where the skill is chosen`);
  }
  assert.match(SKILL, /config detect-local/);
  assert.match(SKILL, /clear yes/i, "the exact command is shown and a clear yes is asked before editing config.json");
});

test("skill keeps the settings path to config.json by hand, never config set", () => {
  assert.match(SKILL, /never through `config set`/);
});

test("skill has no drive path and no em or en dash", () => {
  // A drive path is one letter then : and a slash. "https://" must not count.
  assert.doesNotMatch(SKILL, /(^|[^A-Za-z])[A-Za-z]:[\\/]/m);
  assert.doesNotMatch(SKILL, /[–—]/);
});

test("version 0.5.0 in package.json, plugin.json and the changelog", () => {
  assert.equal(JSON.parse(read("../package.json")).version, "0.5.0");
  assert.equal(JSON.parse(read("../.claude-plugin/plugin.json")).version, "0.5.0");
  const log = read("../CHANGELOG.md");
  assert.match(log, /^## \[0\.5\.0\] - 2026-12-15$/m);
  assert.ok(log.indexOf("## [0.5.0]") < log.indexOf("## [0.4.0]"));
  assert.doesNotMatch(log, /[–—]/);
  const section = log.slice(log.indexOf("## [0.5.0]"), log.indexOf("## [0.4.0]"));
  for (const word of ["local-server", "local-command", "detect-local", "LOCAL_TTS_API_KEY", "300 s"]) assert.ok(section.includes(word), word);
});
