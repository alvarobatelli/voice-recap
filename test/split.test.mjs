import { test } from "node:test";
import assert from "node:assert/strict";
import { splitText, PART_CHARS } from "../skills/voice-recap/scripts/lib/split.mjs";

const collapse = (s) => s.replace(/\s+/g, " ").trim();

test("short text is one part", () => {
  assert.deepEqual(splitText("Hello there."), ["Hello there."]);
  assert.equal(PART_CHARS, 1500);
});

test("cuts at the last sentence end before the limit", () => {
  assert.deepEqual(splitText("One two three. Four five six. Seven.", 30), ["One two three. Four five six.", "Seven."]);
});

test("no sentence end: cuts at the last space", () => {
  assert.deepEqual(splitText("aaa bbb ccc ddd", 8), ["aaa bbb", "ccc ddd"]);
});

test("no space at all: hard cut", () => {
  assert.deepEqual(splitText("x".repeat(25), 10).map((p) => p.length), [10, 10, 5]);
});

test("CJK sentence ends", () => {
  assert.deepEqual(splitText("你好世界。今天天气很好！我们走吧？", 8), ["你好世界。", "今天天气很好！", "我们走吧？"]);
});

test("every part fits and nothing is lost", () => {
  const sentences = [];
  let total = 0;
  for (let i = 0; total < 4000; i++) {
    const s = `Sentence ${i} ` + "word ".repeat(3 + (i * 7) % 40).trim() + (i % 3 === 0 ? "!" : ".");
    sentences.push(s);
    total += s.length + 1;
  }
  const text = sentences.join(" ");
  const parts = splitText(text);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(p.length <= 1500 && p.length > 0 && p === p.trim());
  assert.equal(collapse(parts.join(" ")), collapse(text));
});

test("a text with no punctuation at all never makes a part over the limit", () => {
  const url = "https://example.com/" + "a".repeat(4000);
  const parts = splitText(url);
  for (const p of parts) assert.ok(p.length <= 1500);
  assert.equal(parts.join(""), url);
  const line = "word ".repeat(1200).trim();
  for (const p of splitText(line)) assert.ok(p.length <= 1500);
});

test("empty text", () => {
  assert.deepEqual(splitText("   "), []);
  assert.deepEqual(splitText(""), []);
});
