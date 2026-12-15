# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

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
