// Shared test helpers. No side effects on import.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const KEY_VARS = [
  "GEMINI_API_KEY", "ELEVENLABS_API_KEY", "MINIMAX_API_KEY", "GOOGLE_API_KEY",
  "GOOGLE_APPLICATION_CREDENTIALS", "MISTRAL_API_KEY", "XAI_API_KEY",
];

// Every provider key variable set to undefined, for use with withEnv.
export const NO_KEYS = Object.fromEntries(KEY_VARS.map((k) => [k, undefined]));

// A temp folder whose name has a space and an accent, on purpose.
export function tmpHome(label = "home") {
  return mkdtempSync(join(tmpdir(), `vr ${label} João-`));
}

export function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true });
}

// process.env without any provider key, plus VOICE_RECAP_HOME and extras.
export function cleanEnv(home, extra = {}) {
  const env = { ...process.env };
  for (const k of KEY_VARS) delete env[k];
  delete env.VOICE_RECAP_TEST_PROVIDER;
  delete env.VOICE_RECAP_DISABLE;
  delete env.CLAUDE_CODE_SESSION_ATTENDED;
  return { ...env, VOICE_RECAP_HOME: home, ...extra };
}

// Run fn with env vars set, then restore them.
export function withEnv(vars, fn) {
  const old = {};
  for (const k of Object.keys(vars)) old[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  const restore = () => {
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  };
  let out;
  try { out = fn(); } catch (e) { restore(); throw e; }
  if (out && typeof out.then === "function") return out.finally(restore);
  restore();
  return out;
}
