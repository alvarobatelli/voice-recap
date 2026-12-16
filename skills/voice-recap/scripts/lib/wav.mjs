// WAV helpers: every provider's audio ends up as a WAV buffer.

export function pcmToWav(pcm, sampleRate, channels = 1, bits = 16) {
  const blockAlign = (channels * bits) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bits, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export function isWav(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 12
    && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE";
}

// Reads the `fmt ` and `data` chunks of a WAV. Other chunks (LIST, fact...) are skipped. A
// declared size larger than the file (a WAV streamed to stdout) is cut to the bytes that exist.
export function readWav(buf) {
  if (!isWav(buf)) return null;
  let fmt = null;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const start = offset + 8;
    const len = Math.min(size, buf.length - start);
    if (id === "fmt ") fmt = buf.subarray(start, start + len);
    else if (id === "data") {
      if (!fmt || fmt.length < 16) return null;
      const align = Math.max(1, fmt.readUInt16LE(12));
      return { fmt, data: buf.subarray(start, start + len - (len % align)) };
    }
    if (size > buf.length - start) return null; // a chunk that runs past the end, with no data before it
    offset = start + size + (size & 1); // chunks are padded to an even size
  }
  return null;
}

// How long a WAV plays, in milliseconds, or 0 when its header cannot be read.
export function wavDurationMs(buf) {
  const w = readWav(buf);
  const byteRate = w ? w.fmt.readUInt32LE(8) : 0;
  return byteRate > 0 ? Math.round((w.data.length / byteRate) * 1000) : 0;
}

const chunk = (id, body) => {
  const head = Buffer.alloc(8);
  head.write(id, 0, "ascii");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body, Buffer.alloc(body.length & 1)]);
};

// One WAV from several of the same format. A single buffer comes back as it is. Anything
// unreadable, or a different format between parts, gives null.
export function joinWavs(bufs) {
  if (!Array.isArray(bufs) || bufs.length === 0) return null;
  if (bufs.length === 1) return bufs[0];
  const parsed = [];
  for (const b of bufs) {
    const w = readWav(b);
    if (!w || !w.fmt.equals(parsed[0]?.fmt ?? w.fmt)) return null;
    parsed.push(w);
  }
  const body = Buffer.concat([Buffer.from("WAVE", "ascii"), chunk("fmt ", parsed[0].fmt), chunk("data", Buffer.concat(parsed.map((w) => w.data)))]);
  const head = Buffer.alloc(8);
  head.write("RIFF", 0, "ascii");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

export function fromHex(s) {
  const clean = String(s).trim();
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) throw new Error("invalid hex audio");
  return Buffer.from(clean, "hex");
}

export function fromBase64(s) {
  return Buffer.from(String(s), "base64");
}
