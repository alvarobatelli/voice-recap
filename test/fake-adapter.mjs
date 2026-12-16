// A stand-in for the program a person points local-command at. It follows the adapter contract:
// one JSON line in ({text, out, voice, lang, speed}), one line out ("ok" or "error: <reason>"),
// and it ends when stdin closes. The behavior comes from FAKE_ADAPTER_MODE:
//   ok         writes a short WAV (and prints a noise line first, which must be ignored)
//   hang       never answers
//   error      answers "error: voice model missing"
//   exit1      writes to stderr and exits with code 1 before answering
//   garbage    writes bytes that are not a WAV and answers ok
//   echo-utf8  like ok, and also writes the text it received to the file FAKE_ADAPTER_SIDE
//   noexit     like ok, but does not end when stdin closes
//   hang-pid   on its first request: writes its own pid to FAKE_ADAPTER_SIDE, starts a program that
//              is not node (a sleeper) and writes ITS pid to FAKE_ADAPTER_SIDE + ".sleeper", then never answers
// `node --test` also loads every file in test/ as a test, with no mode set: do nothing then.
import { spawn } from "node:child_process";
import { writeFileSync, appendFileSync } from "node:fs";
import { pcmToWav } from "../skills/voice-recap/scripts/lib/wav.mjs";

if (process.env.FAKE_ADAPTER_MODE) {
  const mode = process.env.FAKE_ADAPTER_MODE;
  let buf = "";
  process.stdin.setEncoding("utf8");

  const answer = (line) => {
    const req = JSON.parse(line);
    switch (mode) {
      case "hang": return;
      case "hang-pid": {
        writeFileSync(process.env.FAKE_ADAPTER_SIDE, String(process.pid));
        const win = process.platform === "win32";
        const sleeper = spawn(win ? "powershell" : "sleep", win ? ["-NoProfile", "-NonInteractive", "-Command", "Start-Sleep 120"] : ["120"], { stdio: "ignore", windowsHide: true });
        sleeper.on("error", () => {});
        if (sleeper.pid) writeFileSync(process.env.FAKE_ADAPTER_SIDE + ".sleeper", String(sleeper.pid));
        return;
      }
      case "error": return process.stdout.write("error: voice model missing\n");
      case "exit1":
        process.stderr.write("boom from the adapter\n");
        return process.exit(1);
      case "garbage":
        writeFileSync(req.out, Buffer.from("this is not audio"));
        return process.stdout.write("ok\n");
      default:
        if (mode === "echo-utf8") writeFileSync(process.env.FAKE_ADAPTER_SIDE, req.text, "utf8");
        if (process.env.FAKE_ADAPTER_LOG) appendFileSync(process.env.FAKE_ADAPTER_LOG, `${process.pid}\n`);
        writeFileSync(req.out, pcmToWav(Buffer.alloc(4800), 24000));
        process.stdout.write("loading, please wait\nok\n");
    }
  };

  process.stdin.on("data", (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (line.trim()) answer(line);
    }
  });
  process.stdin.on("end", () => { if (mode !== "noexit" && mode !== "hang" && mode !== "hang-pid") process.exit(0); });
  if (mode === "hang" || mode === "noexit" || mode === "hang-pid") setInterval(() => {}, 1000);
}
