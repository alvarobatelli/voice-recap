// Registry of voice providers. Each module follows the same contract:
//   id, experimental, supports = {speed, style},
//   synth({text, voice, lang, speed, style, key, keyName, fetch, signal}) -> WAV Buffer
//   listVoices({lang, key, keyName, fetch, signal}) -> [{id, name, lang}]
import * as system from "./system.mjs";
import * as gemini from "./gemini.mjs";
import * as elevenlabs from "./elevenlabs.mjs";
import * as mistral from "./mistral.mjs";
import * as xai from "./xai.mjs";
import * as minimax from "./minimax.mjs";
import * as google from "./google.mjs";

export const PROVIDERS = { system, gemini, elevenlabs, mistral, xai, minimax, google };
