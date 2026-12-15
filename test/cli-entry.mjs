// The command line for the tests: same program, but the system voice is a fake silent one and
// nothing is played. Production code carries no test switches; the fakes are handed in here.
// VR_TEST_PLAYER=none pretends that the computer has no sound player.
import { run } from "../skills/voice-recap/scripts/lib/cli.mjs";
import { NoPlayerError } from "../skills/voice-recap/scripts/lib/play.mjs";
import { PROVIDERS } from "../skills/voice-recap/scripts/providers/index.mjs";
import * as fakeSystem from "./fake-provider.mjs";

// `node --test` also loads every file in test/ as a test, with no arguments: do nothing then.
if (process.env.NODE_TEST_CONTEXT && process.argv.length < 3) process.exit(0);

const play = process.env.VR_TEST_PLAYER === "none"
  ? async () => { throw new NoPlayerError(); }
  : async () => ({ pid: 0 });

await run(process.argv.slice(2), { providers: { ...PROVIDERS, system: fakeSystem }, play });
