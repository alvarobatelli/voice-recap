#!/usr/bin/env node
// Entry for the Claude Code hooks: hook.mjs prompt|stop. It loads only what the hooks need
// (fast start) and never fails: whatever happens, exit 0.
try {
  const { runHook } = await import("./lib/hook.mjs");
  await runHook(process.argv[2]);
} catch { /* silent on purpose */ }
process.exitCode = 0;
