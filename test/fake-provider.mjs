// A fake system voice for tests: a short silent WAV, two fake voices. No side effects on import.
import { pcmToWav } from "../skills/voice-recap/scripts/lib/wav.mjs";

export const id = "system";
export const experimental = false;
export const supports = { speed: true, style: false };

export async function synth() {
  return pcmToWav(Buffer.alloc(4800), 24000);
}

export async function listVoices() {
  return [
    { id: "fake-en", name: "Fake English", lang: "en-US" },
    { id: "fake-pt", name: "Fake Portuguese", lang: "pt-BR" },
  ];
}
