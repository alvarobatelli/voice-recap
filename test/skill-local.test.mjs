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

test("skill, readmes and contract explain the apps setting (Orca on from the start) and the no-player rule", () => {
  for (const word of ["config set apps orca", "config set apps none", "VOICE_RECAP_DISABLE=1", "Start-Process", "Invoke-Item", "xdg-open"]) assert.ok(SKILL.includes(word), word);
  for (const file of ["../README.md", "../README.pt-BR.md"]) {
    const text = read(file);
    for (const word of ["config set apps none", "config set apps orca", "VOICE_RECAP_DISABLE=1", "CLAUDE_CODE_ENTRYPOINT"]) assert.ok(text.includes(word), `${file}: ${word}`);
    assert.doesNotMatch(text, /[–—]/, file);
  }
  const contract = read("../docs/hooks-contract.md");
  for (const word of ["Orca", "apps", "CLAUDE_CODE_ENTRYPOINT"]) assert.ok(contract.includes(word), word);
});

test("skill keeps the settings path to config.json by hand, never config set", () => {
  assert.match(SKILL, /never through `config set`/);
});

test("skill has no drive path and no em or en dash", () => {
  // A drive path is one letter then : and a slash. "https://" must not count.
  assert.doesNotMatch(SKILL, /(^|[^A-Za-z])[A-Za-z]:[\\/]/m);
  assert.doesNotMatch(SKILL, /[–—]/);
});

test("version 0.5.2 in package.json, plugin.json and the changelog, 0.5.1 and 0.5.0 notes kept", () => {
  assert.equal(JSON.parse(read("../package.json")).version, "0.5.2");
  assert.equal(JSON.parse(read("../.claude-plugin/plugin.json")).version, "0.5.2");
  const log = read("../CHANGELOG.md");
  assert.match(log, /^## \[0\.5\.2\] - 2026-12-18$/m);
  assert.match(log, /^## \[0\.5\.1\] - 2026-12-15$/m);
  assert.match(log, /^## \[0\.5\.0\] - 2026-12-15$/m);
  assert.ok(log.indexOf("## [0.5.2]") < log.indexOf("## [0.5.1]"));
  assert.ok(log.indexOf("## [0.5.1]") < log.indexOf("## [0.5.0]"));
  assert.ok(log.indexOf("## [0.5.0]") < log.indexOf("## [0.4.0]"));
  const latest = log.slice(log.indexOf("## [0.5.2]"), log.indexOf("## [0.5.1]"));
  for (const word of ["Orca", "apps", "config set apps none", "VOICE_RECAP_DISABLE=1"]) assert.ok(latest.includes(word), word);
  const newest = log.slice(log.indexOf("## [0.5.1]"), log.indexOf("## [0.5.0]"));
  for (const word of ["300 characters", "Stop", "repeat"]) assert.ok(newest.includes(word), word);
  assert.doesNotMatch(log, /[–—]/);
  const section = log.slice(log.indexOf("## [0.5.0]"), log.indexOf("## [0.4.0]"));
  for (const word of ["local-server", "local-command", "detect-local", "LOCAL_TTS_API_KEY", "300 s"]) assert.ok(section.includes(word), word);
});

test("skill and readmes explain that a long local text starts speaking early", () => {
  for (const phrase of ["Started speaking", "Still speaking", "stopped at part"]) assert.ok(SKILL.includes(phrase), phrase);
  assert.ok(SKILL.includes("600000"), "the 10 minute limit for a local voice stays");
  assert.ok(SKILL.includes("timeout: 180000"), "the 3 minute limit stays");
  for (const [file, gone, now] of [["../README.md", "Known limit (0.5.0)", "Long texts (0.5.1)"], ["../README.pt-BR.md", "Limite conhecido (0.5.0)", "Textos longos (0.5.1)"]]) {
    const text = read(file);
    assert.ok(!text.includes(gone), `${file} no longer says it starts only at the end`);
    assert.ok(text.includes(now), file);
    assert.doesNotMatch(text, /[–—]/, file);
  }
});
