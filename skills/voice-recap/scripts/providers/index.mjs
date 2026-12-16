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
import * as localServer from "./local-server.mjs";
import * as localCommand from "./local-command.mjs";

// needsKey === false: works with no key. local === true: runs on this computer, takes cfg.local
// in synth/listVoices and is run one part at a time (see lib/speak.mjs).
export const PROVIDERS = { system, gemini, elevenlabs, mistral, xai, minimax, google, "local-server": localServer, "local-command": localCommand };
