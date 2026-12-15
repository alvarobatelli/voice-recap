// Runs the audio player and waits for it. Started detached by play(); not a CLI.
// Usage: node play-runner.mjs <wav path>
import { spawn } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { playerCommand, playingFile } from "./play.mjs";
import { hasBin } from "./which.mjs";

const wav = process.argv[2];
const spec = wav ? playerCommand(process.platform, wav, hasBin) : null;
if (!spec) process.exit(2);

function forgetMe() {
  try {
    if (JSON.parse(readFileSync(playingFile(), "utf8")).pid === process.pid) rmSync(playingFile(), { force: true });
  } catch { /* nothing to clean */ }
}

const child = spawn(spec.cmd, spec.args, {
  stdio: "ignore", windowsHide: true, env: { ...process.env, ...(spec.env ?? {}) },
});
child.on("error", () => { forgetMe(); process.exit(3); });
child.on("exit", (code) => { forgetMe(); process.exit(code ?? 0); });
