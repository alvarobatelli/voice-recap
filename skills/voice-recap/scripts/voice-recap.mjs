#!/usr/bin/env node
// voice-recap: speak a short recap of what a coding agent just did. All the work is in lib/cli.mjs.
import { run } from "./lib/cli.mjs";

await run(process.argv.slice(2));
