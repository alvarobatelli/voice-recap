import { test } from "node:test";
import assert from "node:assert/strict";
import { pcmToWav, isWav, joinWavs, readWav, wavDurationMs, fromHex, fromBase64 } from "../skills/voice-recap/scripts/lib/wav.mjs";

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

const pcmOf = (n, fill) => Buffer.alloc(n, fill);
const dataOf = (w) => w.subarray(44);

test("joinWavs: one buffer comes back unchanged", () => {
  const w = pcmToWav(pcmOf(480, 1), 24000);
  assert.equal(joinWavs([w]), w);
});

test("joinWavs: two WAVs of the same format become one", () => {
  const a = pcmToWav(pcmOf(480, 1), 24000), b = pcmToWav(pcmOf(960, 2), 24000);
  const out = joinWavs([a, b]);
  assert.equal(isWav(out), true);
  assert.equal(out.readUInt32LE(24), 24000);
  assert.equal(out.readUInt32LE(40), 1440);
  assert.equal(out.readUInt32LE(4), out.length - 8);
  assert.equal(out.length, 44 + 1440);
  assert.deepEqual(dataOf(out), Buffer.concat([pcmOf(480, 1), pcmOf(960, 2)]));
});

test("joinWavs: different formats give null", () => {
  assert.equal(joinWavs([pcmToWav(pcmOf(480), 24000), pcmToWav(pcmOf(480), 22050)]), null);
});

// A WAV built by hand from chunks, to put a LIST chunk (odd size, so padded) before the data.
function chunky(pcm, rate) {
  const std = pcmToWav(Buffer.alloc(0), rate);
  const fmt = std.subarray(12, 36);
  const list = Buffer.concat([Buffer.from("LIST"), Buffer.from([5, 0, 0, 0]), Buffer.from("abcde"), Buffer.from([0])]);
  const dataHead = Buffer.alloc(8);
  dataHead.write("data", 0, "ascii");
  dataHead.writeUInt32LE(pcm.length, 4);
  const body = Buffer.concat([Buffer.from("WAVE"), fmt, list, dataHead, pcm]);
  const head = Buffer.alloc(8);
  head.write("RIFF", 0, "ascii");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

test("joinWavs: a LIST chunk before data is skipped", () => {
  const out = joinWavs([chunky(pcmOf(480, 3), 24000), pcmToWav(pcmOf(480, 4), 24000)]);
  assert.equal(out.length, 44 + 960);
  assert.deepEqual(dataOf(out), Buffer.concat([pcmOf(480, 3), pcmOf(480, 4)]));
});

test("joinWavs: a declared data size larger than the file uses the real bytes", () => {
  const a = pcmToWav(pcmOf(480, 1), 24000);
  a.writeUInt32LE(0x7ffff000, 40);
  a.writeUInt32LE(0xffffffff, 4);
  const out = joinWavs([a, pcmToWav(pcmOf(480, 2), 24000)]);
  assert.equal(out.readUInt32LE(40), 960);
  assert.deepEqual(dataOf(out), Buffer.concat([pcmOf(480, 1), pcmOf(480, 2)]));
});

test("joinWavs: garbage gives null", () => {
  assert.equal(joinWavs([Buffer.from("not a wav"), pcmToWav(pcmOf(480), 24000)]), null);
  assert.equal(joinWavs([pcmToWav(pcmOf(480), 24000), Buffer.from("not a wav")]), null);
  assert.equal(joinWavs([]), null);
});

test("fromHex and fromBase64", () => {
  assert.deepEqual([...fromHex("0001")], [0, 1]);
  assert.deepEqual([...fromHex("FF0a")], [255, 10]);
  assert.throws(() => fromHex("zz"));
  assert.throws(() => fromHex("abc"));
  assert.deepEqual([...fromBase64("AAE=")], [0, 1]);
});

test("wavDurationMs reads the length from the header", () => {
  assert.equal(wavDurationMs(pcmToWav(Buffer.alloc(48000), 24000)), 1000);
  assert.equal(wavDurationMs(pcmToWav(Buffer.alloc(24000), 24000)), 500);
  assert.equal(wavDurationMs(Buffer.from("not audio")), 0);
  assert.equal(readWav(Buffer.from("not audio")), null);
  assert.equal(readWav(pcmToWav(Buffer.alloc(480), 24000)).data.length, 480);
});
