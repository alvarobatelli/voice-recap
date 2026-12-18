# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.5.2] - 2026-12-18

### Added

- The automatic recap now also speaks in Orca. Orca runs Claude Code through the SDK, and Claude Code marks those runs as "nobody is attending" (`CLAUDE_CODE_SESSION_ATTENDED=0`) even though a person is looking at the chat, so the automatic recap stayed silent there. The new setting `apps` lists the apps (by the name Claude Code reports in `CLAUDE_CODE_ENTRYPOINT`, lowercase) where someone is watching. It is `["orca"]` from the start, also for a settings file saved before, so nothing needs to be set up.
- `config set apps <name>[,<name>]` changes the list (1 to 40 characters each: lowercase letters, digits, dots, dashes, underscores; up to 10 names), and `config set apps none` turns it off. `config show` prints it.
- Messages for the new setting, in English and Portuguese.

### Notes

- Routines that Orca runs on a schedule come through the same way, so they would speak too. To silence one, set `VOICE_RECAP_DISABLE=1` in its environment (it always wins), or turn the option off with `config set apps none`.
- Nothing changes for other runs: `claude -p` and scripts stay silent, and `VOICE_RECAP_DISABLE=1` still silences everything. The list is read only when Claude Code says nobody is attending, and a settings file that cannot be read never breaks the hook.

## [0.5.1] - 2026-12-15

### Changed

- A local voice starts speaking after the first part of a long text (over 300 characters); the rest is made while it plays. "Stop" stops the whole speech, "repeat" plays what was made.

### Added

- Messages for a speech that stopped at a part, and for repeat during a speech.

### Fixed

- On Linux with Node 24, "stop" (and the check that a speech is still playing) did nothing: Node 24 names its main thread "MainThread" and `ps` reports that name, so the audio process was not recognised. The program name now comes from `/proc/<pid>/exe`.
- On Windows, "stop" could report that nothing was stopped when the audio had been stopped (`taskkill` exits non-zero when a process in the tree has already ended), and could do nothing at all on a slow or busy computer (the 5 s limit for looking up the audio process was too short for a cold PowerShell). A stop now counts when the process is gone, and the lookup waits up to 30 s.

## [0.5.0] - 2026-12-15

### Added

- `local-server`: speak with a voice server that already runs on your computer and follows the OpenAI `audio/speech` protocol, such as Kokoro-FastAPI. No key; the text never leaves the computer. Set the address with `config set local.url` (this computer only) and the model with `config set local.model`.
- `local-command`: speak with a program you already have (for example a Kokoro script). The program is started once per speech and answers one JSON line per part. The command is saved by editing `config.json`, never by `config set`.
- `config detect-local` looks for a voice server at the usual address (127.0.0.1, port 8880) and saves nothing.
- `LOCAL_TTS_API_KEY`: an optional key for local servers that ask for one.

### Changed

- Local voices get a time budget of 15 s plus 100 ms per character of the whole text, up to 300 s (online voices are unchanged). Their parts are made one at a time.
- A voice list is cached per server address.

## [0.4.0] - 2026-12-15

### Added

- `repeat` plays the last request again, with no new synthesis.

### Changed

- Texts of up to 6,000 characters are accepted. They are made in parts at sentence ends and played as one audio, with one voice only. If an online service fails on any part, the whole request is made again with the voice of the computer.
- `stop` works on speeches of up to 20 minutes.

### Fixed

- The automatic recap no longer cuts a speech that played during the request.
- The recap that a hook asks for is spoken with `speak --auto`, which does not mark "something spoke". Before, it could silence the automatic recap of another session running at the same time.

## [0.3.0] - 2026-12-15

### Changed

- Automatic mode is now on by default in the Claude Code plugin: after any task longer than 2 minutes, the agent speaks one recap. Settings files that already saved a mode keep it (no migration), so anyone who chose `on-request` stays on `on-request`.
- To turn it off, say "stop talking by itself" (or run `config set mode on-request`). The setting `auto_after_minutes` (default 2) sets how long a task must run first.
- For scripts and `claude -p` runs, set `VOICE_RECAP_DISABLE=1`. Runs nobody watches are already skipped when Claude Code says so, but the variable is the sure way.
- After speaking a recap that the hook asked for, the one-line chat recap ends with a short note that is not spoken: (Say "stop talking by itself" to turn this off.), in the language of the conversation.

### Fixed

- The cleanup of old start-time files (sessions that never reached the Stop hook, such as a closed window or a crash) no longer follows links and deletes only plain files.

## [0.2.0] - 2026-12-15

### Added

- Spoken recap of a period (experimental): the new `history --from YYYY-MM-DD --to YYYY-MM-DD [--cwd folder] [--lang xx]` command prints a compact digest (what was asked and answered, plus the git commits of the same folder) that the agent turns into a spoken recap of yesterday, last week or the last 7 days. Dates are local days; the agent maps words like "yesterday" to dates (see `SKILL.md`).
- The history part reads Claude Code session history (`CLAUDE_CONFIG_DIR/projects` or `~/.claude/projects`) and works only in Claude Code; the git part works with any agent. With no Claude history the digest says it used git only, and with nothing at all it says nothing was recorded.
- The digest hides keys, tokens and e-mail addresses, stays under about 40 KB (shorter lines, then no answers, then fewer requests for long periods, and it says so), and never prints raw transcript lines.

### Known limits

- The Claude Code session format is internal to Claude Code and can change on any release; if it is not recognized, the digest says so and uses git only. Claude Code keeps history for 30 days.
- A very long session file (hundreds of MB) takes a few seconds to read.

## [0.1.0] - 2026-12-15

### Added

- `speak`, `voices`, `config`, `key`, `test`, `stop` commands (plain Node, no npm packages).
- Seven voice providers: system voice (Windows SAPI, macOS `say`, Linux `espeak-ng`), MiniMax, Google Chirp 3 HD (simple API key or service account), and four experimental ones: Gemini, ElevenLabs, Mistral, xAI.
- Fallback to the system voice, with the reason in one sentence, when a provider fails or has no key.
- Automatic mode for Claude Code: plugin hooks (`UserPromptSubmit`, `Stop`) ask for one spoken recap after tasks longer than a configurable time (`mode`, `auto_after_minutes`). The prompt hook runs with `async: true` so it does not delay the prompt.
- `SKILL.md` that teaches the agent when to speak, how to write the recap, and how to configure everything by chat without a key ever passing through it.
- English and Portuguese (pt-BR) messages and README.
- CI on Windows, macOS and Linux with Node 18, 20, 22 and 24.
- `speak` and `test` accept `--provider` and `--voice` for one recap only (nothing is saved); an unknown provider is refused with the list of providers.
- `key <service> [--lang xx]`: the new `keys.env` has a plain header in the person's language with the link where to get the key, and only the line for the service asked.

### Changed

- Every command refuses an unknown or incomplete option with a clear message (before, it was ignored in silence).
- Messages are written in plain words for non-technical people: what happened and what to tell the agent. The raw commands live in `SKILL.md`, for the agent.

### Known limits

- Experimental providers (Gemini, ElevenLabs, Mistral, xAI) are built from the documentation and tested only without network. Unconfirmed: the Gemini voice id and the ElevenLabs speed range (0.7 to 1.2 is an assumption).
- Automatic mode needs Claude Code 2.1.337 or newer; other agents get the on-request mode only.

### Testing

Tested with real keys: system voice (Windows), MiniMax (pt-BR), Google Chirp 3 HD (pt-BR, service account file)
