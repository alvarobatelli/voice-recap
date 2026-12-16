import { test } from "node:test";
import assert from "node:assert/strict";
import { splitText, splitGrowing, PART_CHARS } from "../skills/voice-recap/scripts/lib/split.mjs";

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

test("splitGrowing keeps a short text whole", () => {
  const text = ("Short sentence here. ".repeat(14)).trim();
  assert.ok(text.length <= 300 && text.length > 250);
  assert.deepEqual(splitGrowing(`  ${text}  `), [text]);
  assert.deepEqual(splitGrowing("   "), []);
});

test("splitGrowing grows parts up to the cap", () => {
  const sentence = "w".repeat(58) + "."; // 59 characters, 60 with the space
  const text = Array.from({ length: 100 }, () => sentence).join(" ");
  assert.equal(text.length, 5999);
  const parts = splitGrowing(text);
  assert.ok(parts.length > 4);
  assert.ok(parts[0].length <= 300);
  for (let i = 1; i < parts.length; i++) {
    assert.ok(parts[i].length <= Math.min(1500, Math.floor(300 * 1.25 ** i)), `part ${i}`);
  }
  for (const p of parts) assert.ok(p.length > 0 && p === p.trim());
  assert.deepEqual(parts.join(" ").split(/\s+/), text.split(/\s+/));
});

test("splitGrowing cuts at sentence ends", () => {
  const text = Array.from({ length: 30 }, () => "a".repeat(99) + ".").join(" ");
  const parts = splitGrowing(text);
  assert.ok(parts.length > 2);
  for (const p of parts.slice(0, -1)) assert.ok(p.endsWith("."), p.slice(-5));
});
