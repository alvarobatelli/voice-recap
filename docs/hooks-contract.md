# Claude Code hooks contract (verified)

Verified on 14 Dec 2026 with Claude Code 2.1.337 on Windows 10 (hooks run through Git Bash), by reading the official docs and running real `claude -p` sessions. Everything below marked "observed" was seen in a real run; "doc" is quoted or paraphrased from the official pages.

Sources:
- Hooks reference: https://code.claude.com/docs/en/hooks.md (sections `#common-input-fields`, `#userpromptsubmit`, `#stop`, `#decision-control`, `#reference-scripts-by-path`)
- Create a plugin / load locally: https://code.claude.com/docs/en/plugins/create.md (sections "Plugin layout", "Develop without a marketplace")
- Plugin overview: https://code.claude.com/docs/en/plugins/overview.md

## The five answers

1. **Session field** is `session_id` (string, a UUID in real runs), present in the input of both `UserPromptSubmit` and `Stop`. Doc: `#common-input-fields`. Observed in both events. The input also carries `transcript_path`, `cwd`, `prompt_id`, `permission_mode`, `hook_event_name`.
2. **"Already continued by a stop hook" field** is `stop_hook_active` (boolean) in the `Stop` input. Observed: `false` on the first stop, `true` on the stop that follows a hook-forced continuation. Doc: `#stop`.
3. **Output that blocks stopping and hands a reason to the agent**: write JSON to stdout and exit 0:
   `{"decision":"block","reason":"<text Claude receives>"}`. `reason` is required when blocking. Doc: `#stop` ("Stop decision control"). Alternative (doc, `#exit-code-2-behavior-per-event`): exit code 2 with the reason on stderr. Do not emit `"continue": false`, that ends the turn instead of continuing it. Observed: the agent answered `SPIKE-OK` after the block.
4. **Plugin hooks**: yes, `hooks/hooks.json` at the plugin root is loaded (observed: plugin hooks fired). Top-level `"hooks"` key, same shape as `hooks` in a settings file (doc: "Plugin layout"). The plugin folder variable is `${CLAUDE_PLUGIN_ROOT}` (doc: `#reference-scripts-by-path`); observed: it is also exported as the environment variable `CLAUDE_PLUGIN_ROOT` to the hook process and it is an absolute path with forward slashes on Windows. `${CLAUDE_PLUGIN_DATA}` is a persistent data directory that survives plugin updates (doc). Quote it in the command (`"${CLAUDE_PLUGIN_ROOT}/..."`) so paths with spaces work.
5. **Load a local plugin for testing**: `claude --plugin-dir <plugin-root>` (the folder that contains `.claude-plugin/plugin.json`; repeatable; also accepts a `.zip`). `CLAUDE_CODE_PLUGIN_DIRS` (absolute paths) does the same when no flag can be added. No marketplace needed. Validate first with `claude plugin validate <path>`. Doc: "Develop without a marketplace".

**plugin hooks: YES.** Plan B (`auto on` / `auto off` writing to `~/.claude/settings.json`) is not needed for Claude Code >= 2.1.337. The manifest is `.claude-plugin/plugin.json` with only `name` required; `hooks/` must sit at the plugin root, not inside `.claude-plugin/`.

## Exact JSON

`UserPromptSubmit` input (observed, one line per event on stdin, paths shortened):

```json
{
  "session_id": "67385510-53f4-4ae1-a839-ea542efafd93",
  "transcript_path": "<home>\\.claude\\projects\\<project-slug>\\67385510-53f4-4ae1-a839-ea542efafd93.jsonl",
  "cwd": "<scratch>\\hook-spike",
  "prompt_id": "263f510b-73e7-493d-92ef-3c6216a5e632",
  "permission_mode": "default",
  "hook_event_name": "UserPromptSubmit",
  "prompt": "reply with the word hi"
}
```

`Stop` input, first stop (observed):

```json
{
  "session_id": "67385510-53f4-4ae1-a839-ea542efafd93",
  "transcript_path": "<home>\\.claude\\projects\\<project-slug>\\67385510-53f4-4ae1-a839-ea542efafd93.jsonl",
  "cwd": "<scratch>\\hook-spike",
  "prompt_id": "263f510b-73e7-493d-92ef-3c6216a5e632",
  "permission_mode": "default",
  "effort": { "level": "medium" },
  "hook_event_name": "Stop",
  "stop_hook_active": false,
  "last_assistant_message": "hi",
  "background_tasks": [],
  "session_crons": []
}
```

`Stop` input, second stop (after the forced continuation): identical except `"stop_hook_active": true` and `"last_assistant_message": "SPIKE-OK"`. `prompt_id` and `session_id` are the same on both stops.

Blocking output (stdout, exit 0):

```json
{ "decision": "block", "reason": "Say exactly: SPIKE-OK" }
```

Surprises worth designing around:
- `session_id` is stable across both stops, so a per-session start-time file keyed by `session_id` works; `prompt_id` also identifies one user prompt.
- Docs mention `session_title` on `UserPromptSubmit` only when the session has a custom title, and `effort` only on some events: treat every field except `session_id`, `hook_event_name` and `stop_hook_active` as optional.
- `stop_hook_active` is `true` for every later stop in the same forced chain, so "if true, exit 0 without output" is the loop guard.
- `claude -p` with no piped stdin prints `Warning: no stdin data received in 3s`; redirect `< /dev/null` in scripted runs.

## Hook configuration used in the spike

Project settings (`.claude/settings.json`), run 1:

```json
{
  "hooks": {
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "SPIKE_TAG=proj node \"$CLAUDE_PROJECT_DIR/spike-hook.mjs\" prompt" }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "SPIKE_TAG=proj node \"$CLAUDE_PROJECT_DIR/spike-hook.mjs\" stop" }] }]
  }
}
```

Plugin (`.claude-plugin/plugin.json` = `{"name":"spike-plugin","description":"hook contract spike","version":"0.0.1"}`, plus `hooks/hooks.json`), run 2:

```json
{
  "hooks": {
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "SPIKE_TAG=plug node \"${CLAUDE_PLUGIN_ROOT}/scripts/spike-hook.mjs\" prompt" }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "SPIKE_TAG=plug node \"${CLAUDE_PLUGIN_ROOT}/scripts/spike-hook.mjs\" stop" }] }]
  }
}
```

The hook script (Node, no packages) logged each stdin JSON to a file; on `stop` it wrote the block JSON once (when `stop_hook_active !== true` and a flag file was absent) and otherwise printed nothing and exited 0.

## Real runs

To keep the user's own hooks and plugins out of the test, both runs used `--setting-sources project --strict-mcp-config` (`--setting-sources` and `--plugin-dir` both exist in `claude --help`).

Run 1, project hooks:

```
$ cd <scratch>/hook-spike
$ claude -p "reply with the word hi" --model haiku --setting-sources project --strict-mcp-config
SPIKE-OK
```

Log: one `UserPromptSubmit` event; two `Stop` events, the first with `stop_hook_active: false` and `last_assistant_message: "hi"`, the second with `stop_hook_active: true` and `last_assistant_message: "SPIKE-OK"`. `CLAUDE_PLUGIN_ROOT` was not set in the hook environment.

Run 2, same hooks inside a local plugin, from a different working folder with no project settings:

```
$ claude plugin validate <scratch>/hook-spike/plug
✔ Validation passed with warnings
$ cd <scratch>/hook-spike/proj-plugin
$ claude -p "reply with the word hi" --model haiku --setting-sources project --strict-mcp-config --plugin-dir <scratch>/hook-spike/plug < /dev/null
SPIKE-OK
```

Log: identical sequence (one prompt event, two stop events, `stop_hook_active` false then true) and `CLAUDE_PLUGIN_ROOT` in the hook environment was `<scratch>/hook-spike/plug` (absolute, forward slashes).

## Implications for the voice-recap plugin

- Ship `hooks/hooks.json` in the plugin with `UserPromptSubmit` and `Stop` calling `node "${CLAUDE_PLUGIN_ROOT}/skills/voice-recap/scripts/hook.mjs" prompt|stop` (`hook.mjs` is a thin entry that only runs the hook code, `voice-recap.mjs hook <kind>` does the same).
- `hook stop` flow: read stdin JSON; if `stop_hook_active === true`, clean up the start time and exit 0 with no output; otherwise if auto mode is on and elapsed > threshold, print `{"decision":"block","reason":"..."}` and exit 0. Any parse or config error must exit 0 with no output (a hook must never break the session).
- Key the start-time file by `session_id`.

## Runs nobody is watching (`claude -p`)

The `Stop` hook fires in `claude -p` too, and a "block" there makes the run continue for nothing. What was measured with a real `claude -p` on Claude Code 2.1.337 (haiku, `--plugin-dir`, `--setting-sources project`, `--strict-mcp-config`, stdin `/dev/null`, a fake provider):

- The hook payload has no field that tells interactive from non-interactive (no `session_type`, no entrypoint); `permission_mode` is there but says nothing about who is watching.
- `process.stdin.isTTY` inside the hook was never `true` in the three flows measured, so it cannot tell them apart.
- The environment of the hook has `CLAUDE_CODE_SESSION_ATTENDED=0` in `claude -p`. The value `1` was seen only in the environment of an interactive session's own shell, not in a hook of an interactive session, and the variable is not in the official docs. `CLAUDE_CODE_ENTRYPOINT=sdk-cli` was not used: the desktop app and editor extensions can also run through the SDK while someone is watching.

Decision: both hooks do nothing when `CLAUDE_CODE_SESSION_ATTENDED` is `0`, and also when `VOICE_RECAP_DISABLE=1`, which is the documented, guaranteed way for scripts that run `claude -p` (the variable above is only observed behavior of one version).

## Apps that run Claude Code through the SDK with a person watching (Orca)

Orca runs Claude Code through the SDK with `CLAUDE_CODE_ENTRYPOINT=orca` (its session transcripts record `"entrypoint":"orca"`). Its hooks get `CLAUDE_CODE_SESSION_ATTENDED=0` although a person is looking at the chat, so the rule above kept the automatic recap silent there; the other hooks of the person run normally in Orca. The setting `apps` (a list of lowercase entrypoint names, `["orca"]` by default, up to 10 names of 1 to 40 characters from `a-z 0-9 . _ -`) says which entrypoints count as attended. Decision, in this order:

1. `VOICE_RECAP_DISABLE=1`: silent, always.
2. `CLAUDE_CODE_SESSION_ATTENDED` is not `0`: the hooks work, and the setting is not read.
3. It is `0`: the hooks work only if `CLAUDE_CODE_ENTRYPOINT` (lowercased) is in `apps`; otherwise silent (`claude -p`, `sdk-cli`, `sdk-ts` and scripts).

The settings file is read only in case 3; a file that is missing, broken or unreadable gives the default list and never breaks the hook (the 5 s failsafe stays). `config set apps none` saves an empty list, which brings back the old rule for everyone. Routines that such an app runs on a schedule take the same path, so they speak too; `VOICE_RECAP_DISABLE=1` in the routine's environment silences one.

## When something already spoke

`speak` writes `spoke.json` (`{"at": <ms>}`) in the settings folder each time audio really started. The `stop` hook does not ask for a recap if `spoke.json` says something spoke after the request began, so a long speech that is still playing is never cut. The recap that the hook itself asks for is spoken with `speak --auto`, which plays the same way but does not write `spoke.json`: the owner may run several sessions at once, and one session's automatic recap must not silence the others.
