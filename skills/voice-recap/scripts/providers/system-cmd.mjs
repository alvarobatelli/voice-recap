// Pure helpers for the system voice: build commands, parse voice lists.
// The text to speak is NEVER part of a command line: it goes in a file.

// "Stop": a voice that is not installed must fail loudly, not speak with another voice.
const WIN_SYNTH = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Speech",
  "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
  "if ($env:VR_VOICE) { $s.SelectVoice($env:VR_VOICE) }",
  "$s.Rate = [int]$env:VR_RATE",
  "$s.SetOutputToWaveFile($env:VR_OUT)",
  "$t = [IO.File]::ReadAllText($env:VR_TXT, [Text.Encoding]::UTF8)",
  "$s.Speak($t)",
  "$s.Dispose()",
].join("\n");

const WIN_LIST = [
  "[Console]::OutputEncoding = [Text.Encoding]::UTF8",
  "Add-Type -AssemblyName System.Speech",
  "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
  "$s.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name + '|' + $_.VoiceInfo.Culture.Name }",
].join("\n");

const encode = (script) => Buffer.from(script, "utf16le").toString("base64");
const psArgs = (script) => ["-NoProfile", "-NonInteractive", "-EncodedCommand", encode(script)];

// PowerShell 7 ("pwsh") sees the newer voices of Windows (Settings > Speech); the Windows
// PowerShell 5.1 that ships with Windows only sees the older "Desktop" ones. Use 7 when present.
export const powershell = (has = () => false) => (has("pwsh") ? "pwsh" : "powershell");

// speed 1.0 = normal. SAPI rate goes from -10 to 10.
export function sapiRate(speed) {
  const r = speed >= 1 ? (speed - 1) * 10 : (speed - 1) * 20;
  return Math.max(-10, Math.min(10, Math.round(r)));
}

const wpm = (speed) => Math.max(80, Math.min(450, Math.round(175 * speed)));

export function synthCommand(platform, { textFile, outFile, voice, speed = 1, has = () => false }) {
  if (platform === "win32") {
    return {
      cmd: powershell(has), args: psArgs(WIN_SYNTH),
      env: { VR_TXT: textFile, VR_OUT: outFile, VR_VOICE: voice ?? "", VR_RATE: String(sapiRate(speed)) },
    };
  }
  if (platform === "darwin") {
    const args = voice ? ["-v", voice] : [];
    return { cmd: "say", args: [...args, "-r", String(wpm(speed)), "-o", outFile, "--data-format=LEI16@22050", "-f", textFile] };
  }
  const bin = has("espeak-ng") ? "espeak-ng" : has("espeak") ? "espeak" : null;
  if (!bin) return null;
  const args = voice ? ["-v", voice] : [];
  return { cmd: bin, args: [...args, "-s", String(wpm(speed)), "-w", outFile, "-f", textFile] };
}

export function listCommand(platform, has = () => false) {
  if (platform === "win32") return { cmd: powershell(has), args: psArgs(WIN_LIST) };
  if (platform === "darwin") return { cmd: "say", args: ["-v", "?"] };
  const bin = has("espeak-ng") ? "espeak-ng" : has("espeak") ? "espeak" : null;
  return bin ? { cmd: bin, args: ["--voices"] } : null;
}

const normLang = (s) => s.replace(/_/g, "-").replace(/^([a-z]{2,3})-([a-z]{2})$/i, (m, a, b) => `${a.toLowerCase()}-${b.toUpperCase()}`);

// "Microsoft Maria Desktop|pt-BR"
export function parseWinVoices(out) {
  return out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.includes("|")).map((l) => {
    const [name, lang] = l.split("|");
    return { id: name, name, lang: normLang(lang || "") };
  });
}

// "Luciana            pt_BR    # Olá! Meu nome é Luciana."
export function parseSayVoices(out) {
  const res = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /^(.+?)\s{2,}([A-Za-z]{2,3}[_-][A-Za-z0-9]{2,4})\s+#/.exec(line.trim());
    if (m) res.push({ id: m[1].trim(), name: m[1].trim(), lang: normLang(m[2]) });
  }
  return res;
}

// " 5  pt-br   --/M  Portuguese_(Brazil)  roa/pt-BR  (pt-br 5)": Pty, Language, Age/Gender,
// VoiceName, File, Other. The File ("roa/pt-BR") is what `espeak-ng -v` takes, and it has no
// underscores; the VoiceName has them, so it is only shown. Without a File the language code is used.
export function parseEspeakVoices(out) {
  const res = [];
  for (const line of out.split(/\r?\n/).slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 4 || !/^\d+$/.test(f[0])) continue;
    const file = f[4] && !f[4].startsWith("(") ? f[4] : null;
    res.push({ id: file ?? f[1], name: f[3].replace(/_/g, " "), lang: normLang(f[1]) });
  }
  return res;
}

export function parseVoices(platform, out) {
  if (platform === "win32") return parseWinVoices(out);
  if (platform === "darwin") return parseSayVoices(out);
  return parseEspeakVoices(out);
}
