// The command line for the tests: same program, but the system voice is a fake silent one and
// nothing is played. Production code carries no test switches; the fakes are handed in here.
// VR_TEST_PLAYER=none pretends that the computer has no sound player.
// VR_TEST_STREAM=1 adds a fake local voice, a sound player that exists and a runner that is only
// recorded (pid 7, a node program started at time 1000), so a long text "starts speaking".
import { run } from "../skills/voice-recap/scripts/lib/cli.mjs";
import { NoPlayerError } from "../skills/voice-recap/scripts/lib/play.mjs";
import { PROVIDERS } from "../skills/voice-recap/scripts/providers/index.mjs";
import { pcmToWav } from "../skills/voice-recap/scripts/lib/wav.mjs";
import * as fakeSystem from "./fake-provider.mjs";

// `node --test` also loads every file in test/ as a test, with no arguments: do nothing then.
if (process.env.NODE_TEST_CONTEXT && process.argv.length < 3) process.exit(0);

const play = process.env.VR_TEST_PLAYER === "none"
  ? async () => { throw new NoPlayerError(); }
  : async () => ({ pid: 0 });

const fakeLocal = {
  id: "local-server", needsKey: false, local: true, supports: { speed: true, style: false },
  synth: async () => pcmToWav(Buffer.alloc(4800), 24000), listVoices: async () => [],
};
const streaming = process.env.VR_TEST_STREAM === "1";
// Without VR_TEST_STREAM nothing here ever starts a real runner: a local voice takes the 0.5.0 path.
const fakes = streaming ? {
  canPlay: () => true,
  stop: () => {},
  startStream: () => ({ pid: 7, started: 1000 }),
  inspect: (pid) => (pid === 7 ? { name: "node", startedAt: 1000 } : null),
} : { canPlay: () => false };

await run(process.argv.slice(2), { providers: { ...PROVIDERS, system: fakeSystem, ...(streaming ? { "local-server": fakeLocal } : {}) }, play, ...fakes });
