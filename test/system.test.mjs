import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  synthCommand, listCommand, sapiRate, parseWinVoices, parseSayVoices, parseEspeakVoices,
} from "../skills/voice-recap/scripts/providers/system-cmd.mjs";
import { synth, listVoices, failureDetail } from "../skills/voice-recap/scripts/providers/system.mjs";
import { NoSystemVoiceError } from "../skills/voice-recap/scripts/providers/errors.mjs";
import { pcmToWav } from "../skills/voice-recap/scripts/lib/wav.mjs";

const TEXT = 'Olá "mundo"\n🎉';

test("the Windows command never contains the text: it travels in a file", async () => {
  let seen;
  const wav = pcmToWav(Buffer.alloc(100), 22050);
  const run = async (spec) => {
    seen = spec;
    const { writeFileSync } = await import("node:fs");
    assert.equal(readFileSync(spec.env.VR_TXT, "utf8"), TEXT, "the text file holds the exact text");
    writeFileSync(spec.env.VR_OUT, wav);
  };
  const out = await synth({ text: TEXT, voice: "Microsoft Maria Desktop", speed: 1.5, run, platform: "win32" });
  assert.deepEqual(out, wav);
  const everything = JSON.stringify([seen.cmd, seen.args, seen.env]);
  assert.ok(!everything.includes("mundo"));
  assert.ok(!everything.includes("🎉"));
  assert.equal(seen.env.VR_VOICE, "Microsoft Maria Desktop");
  assert.equal(seen.env.VR_RATE, "5");
  assert.ok(seen.args.includes("-EncodedCommand"));
});

test("macOS and Linux commands read the text from a file too", () => {
  const mac = synthCommand("darwin", { textFile: "/t/in.txt", outFile: "/t/o.wav", voice: "Luciana", speed: 1 });
  assert.equal(mac.cmd, "say");
  assert.ok(mac.args.includes("--data-format=LEI16@22050"));
  assert.ok(mac.args.includes("-f") && mac.args.includes("/t/in.txt"));
  const lin = synthCommand("linux", { textFile: "/t/in.txt", outFile: "/t/o.wav", voice: null, speed: 1, has: (b) => b === "espeak-ng" });
  assert.equal(lin.cmd, "espeak-ng");
  assert.deepEqual(lin.args.slice(-4), ["-w", "/t/o.wav", "-f", "/t/in.txt"]);
  assert.equal(synthCommand("linux", { textFile: "a", outFile: "b", has: () => false }), null);
  assert.equal(listCommand("linux", () => false), null);
});

test("no system voice on Linux raises NoSystemVoiceError", async () => {
  await assert.rejects(synth({ text: "x", run: async () => {}, platform: "linux", has: () => false }), NoSystemVoiceError);
  assert.deepEqual(await listVoices({ platform: "linux", has: () => false }), []);
});

test("sapiRate maps speed to -10..10", () => {
  assert.equal(sapiRate(1), 0);
  assert.equal(sapiRate(2), 10);
  assert.equal(sapiRate(0.5), -10);
  assert.equal(sapiRate(1.2), 2);
});

test("voice list parsers", () => {
  assert.deepEqual(parseWinVoices("Microsoft Maria Desktop|pt-BR\r\nMicrosoft David Desktop|en-US\r\n"), [
    { id: "Microsoft Maria Desktop", name: "Microsoft Maria Desktop", lang: "pt-BR" },
    { id: "Microsoft David Desktop", name: "Microsoft David Desktop", lang: "en-US" },
  ]);
  const say = parseSayVoices("Alex                en_US    # Most people recognize me\nLuciana             pt_BR    # Olá! Meu nome é Luciana.\n");
  assert.deepEqual(say.map((v) => [v.id, v.lang]), [["Alex", "en-US"], ["Luciana", "pt-BR"]]);
  const es = parseEspeakVoices("Pty Language Age/Gender VoiceName          File                 Other Languages\n 5  pt-br          M  portuguese-brazil  roa/pt-BR            (pt 5)\n 5  en-us          M  english-us         en-US\n");
  assert.deepEqual(es.map((v) => [v.id, v.lang]), [["roa/pt-BR", "pt-BR"], ["en-US", "en-US"]], "the File column is the voice id");
});

const ESPEAK_SAMPLE = [
  "Pty Language       Age/Gender VoiceName          File                 Other Languages",
  " 5  af              --/M      Afrikaans          gmw/af",
  " 5  en-029          --/M      English_(Caribbean) gmw/en-029           (en-029 10)(en 2)",
  " 2  en-gb           --/M      English_(Great_Britain) gmw/en           (en 2)",
  " 5  pt-br           --/M      Portuguese_(Brazil) roa/pt-BR            (pt-br 5)(pt 5)",
  " 5  de              --/M      German             gmw/de",
  "",
].join("\n");

test("espeak voices: the id is the File column (roa/pt-BR), the name is readable", () => {
  const list = parseEspeakVoices(ESPEAK_SAMPLE);
  assert.deepEqual(list.map((v) => v.id), ["gmw/af", "gmw/en-029", "gmw/en", "roa/pt-BR", "gmw/de"]);
  assert.deepEqual(list.find((v) => v.id === "roa/pt-BR"), { id: "roa/pt-BR", name: "Portuguese (Brazil)", lang: "pt-BR" });
  assert.equal(list.find((v) => v.id === "gmw/en").lang, "en-GB");
});

test("espeak voices: with no File column the language code is the id", () => {
  const list = parseEspeakVoices("Pty Language Age/Gender VoiceName File Other Languages\n 5  pt-br  --/M  Portuguese_(Brazil)\n");
  assert.deepEqual(list.map((v) => [v.id, v.lang]), [["pt-br", "pt-BR"]]);
});

const decodeScript = (spec) => Buffer.from(spec.args[spec.args.indexOf("-EncodedCommand") + 1], "base64").toString("utf16le");

test("on Windows PowerShell 7 is used when it exists (it sees the newer voices), else Windows PowerShell", () => {
  const files = { textFile: "C:/t/in.txt", outFile: "C:/t/o.wav", voice: "Microsoft Maria", speed: 1 };
  assert.equal(synthCommand("win32", { ...files, has: (b) => b === "pwsh" }).cmd, "pwsh");
  assert.equal(synthCommand("win32", { ...files, has: () => false }).cmd, "powershell");
  assert.equal(synthCommand("win32", files).cmd, "powershell", "no detector given: the safe choice");
  assert.equal(listCommand("win32", (b) => b === "pwsh").cmd, "pwsh");
  assert.equal(listCommand("win32", () => false).cmd, "powershell");
  for (const spec of [synthCommand("win32", { ...files, has: (b) => b === "pwsh" }), listCommand("win32", (b) => b === "pwsh")]) {
    assert.ok(spec.args.includes("-NoProfile") && spec.args.includes("-NonInteractive") && spec.args.includes("-EncodedCommand"));
  }
});

test("on Windows a voice that cannot be selected is an error, not a silent default voice", () => {
  const script = decodeScript(synthCommand("win32", { textFile: "a", outFile: "b", voice: "x", speed: 1 }));
  assert.match(script, /\$ErrorActionPreference\s*=\s*'Stop'/);
});

test("failureDetail keeps the first real line and hides PowerShell's XML wrapper", () => {
  assert.equal(failureDetail("\n  boom happened \nsecond"), "boom happened");
  assert.equal(failureDetail("#< CLIXML\n<Objs>...</Objs>"), "the voice could not be used");
  assert.equal(failureDetail(""), "");
});
