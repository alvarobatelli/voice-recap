import { test } from "node:test";
import assert from "node:assert/strict";
import { pcmToWav, isWav, fromHex, fromBase64 } from "../skills/voice-recap/scripts/lib/wav.mjs";

test("pcmToWav builds a 44-byte PCM header", () => {
  const wav = pcmToWav(Buffer.alloc(4800), 24000);
  assert.equal(wav.length, 44 + 4800);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(28), 48000);
  assert.equal(wav.readUInt32LE(40), 4800);
  assert.equal(wav.readUInt32LE(4), 36 + 4800);
});

test("isWav", () => {
  assert.equal(isWav(pcmToWav(Buffer.alloc(10), 24000)), true);
  assert.equal(isWav(Buffer.from("ID3")), false);
  assert.equal(isWav("not a buffer"), false);
});

test("fromHex and fromBase64", () => {
  assert.deepEqual([...fromHex("0001")], [0, 1]);
  assert.deepEqual([...fromHex("FF0a")], [255, 10]);
  assert.throws(() => fromHex("zz"));
  assert.throws(() => fromHex("abc"));
  assert.deepEqual([...fromBase64("AAE=")], [0, 1]);
});
