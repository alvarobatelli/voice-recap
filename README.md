# voice-recap

![voice-recap: your coding agent tells you out loud what it just did](docs/banner.jpg)

[Português (Brasil)](README.pt-BR.md)

<a href="https://www.claudeai.directory/launches/voice-recap" target="_blank" rel="noopener"><img src="https://www.claudeai.directory/badge/voice-recap" alt="voice-recap - Listed on Claude AI Directory" width="220" height="54" /></a>

**Your coding agent tells you out loud when the job is done. Go grab a coffee.**

Long tasks keep you glued to the screen. You check the terminal every few minutes, or you walk away and come back to find it stopped long ago, waiting for you.

With voice-recap you hear it from across the room: whether it worked, what changed and what comes next.

> "Done. The login bug is fixed and the tests pass. I did not touch the signup page. Next step: review the change and merge it."

## How it works

1. **Install it** in Claude Code (two lines, right below).
2. **Give your agent a long task** and walk away.
3. **Listen.** When a task takes longer than 2 minutes, your agent speaks a short recap the moment it finishes. Short tasks stay quiet.

Prefer it quiet unless you ask? Say "stop talking by itself". Want it back? Say "turn on automatic".

It uses your computer's own voice: free, no account, nothing to set up. Want a natural voice that is still free? Use **Kokoro**, a voice that runs on your own computer (see "Free natural voice: Kokoro" below). Online voices with a key are optional.

In Codex, Gemini CLI and other agents it speaks when you ask ("read me the summary"). Speaking by itself after long tasks needs the Claude Code plugin.

## Install

You need [Node.js](https://nodejs.org) 18 or newer (a free program, install it once). Then type these two lines in the chat of Claude Code, one at a time, pressing Enter after each (they are for the chat itself, not for a terminal window):

```
/plugin marketplace add alvarobatelli/voice-recap
/plugin install voice-recap@voice-recap
```

When it says it is installed, close Claude Code and open it again (restart it). Done.

Using another coding agent (Codex, Gemini CLI and others)? In a terminal, run `npx skills add alvarobatelli/voice-recap -g` instead (this installer needs Node.js 22.20 or newer). More ways to install are in "For technical people" at the end.

## How to use it

You just talk to your agent. Say things like:

| You say | What happens |
|---|---|
| "Stop talking by itself." | Turns the automatic recap off. From then on it speaks only when you ask. |
| "Turn on automatic." | Turns it back on. |
| "Talk also in apps like Orca." / "Stop talking in Orca." | Orca is on from the start. This turns the automatic recap on or off for apps like it (see "Automatic recap" below). |
| "Only after tasks longer than 10 minutes." | Changes the time (2 minutes out of the box). |
| "Read me the summary." / "Give me a voice recap." | It speaks a short recap of what it did, any time. It starts with the result. |
| "Give me a voice recap of yesterday." / "Read me last week's summary." | It speaks a recap of that period (see "Recap of yesterday or last week" below). |
| "I want the MiniMax voice." | It guides you through adding your key (steps below), then uses that voice. |
| "Which voices are there in Portuguese?" | It lists a few and you pick one. |
| "Talk a bit faster." | Changes the speed. |
| "Stop." | Silences the audio that is playing. |
| "Say the recap again." | Plays the last audio again, without making it a second time. |
| "Back to the normal voice." | Goes back to the voice of your computer. |

## Recap of yesterday or last week (experimental)

Ask for audio about a past period: "give me a voice recap of yesterday", "read me last week's summary", "recap of the last 7 days". Your agent looks at what you did with it in that period, and at the changes saved in the project (git), and tells you out loud. It always starts by saying which days it is talking about.

- The part about your conversations works only in **Claude Code**. In another agent (Codex, Gemini CLI and others) you still get the part about saved changes, as long as the project uses git.
- If nothing was recorded for that period, it says so; it does not make things up.
- A question in text, like "what did we do yesterday?", is answered in text. Audio only comes when you ask for audio.
- It only looks at the project folder you are in, and Claude Code keeps its history for 30 days.

## Free natural voice: Kokoro (recommended)

Your computer's voice works, but it can sound robotic. Kokoro is the free way to a natural voice: an open voice model (Apache license) that runs on your own computer.

- **Free for good:** no account, no key, no monthly limit.
- **Private:** the text never leaves your computer, and it works offline.
- **Natural, in 9 languages:** English (US and UK), Spanish, French, Italian, Portuguese (Brazil), Hindi, Japanese and Chinese. [Listen to samples](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/SAMPLES.md).
- **The trade-off:** it uses your computer's power. On a laptop without a graphics card, a short recap takes about 15 to 20 seconds to be ready.

**Already have Kokoro?** Tell your agent: **"use my Kokoro"**. It finds it and plays a test.

**Don't have it yet?** Pick one of the two ways below. Your agent can run these steps for you: just ask "install Kokoro for me".

**Option A: with Docker (one command).** If you have [Docker](https://www.docker.com/), this starts Kokoro as a small server on your computer (use the `-gpu` image with `--gpus all` if you have an Nvidia card):

```bash
docker run -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest
```

Then tell your agent: **"use my Kokoro"**. It looks for the server by itself, switches to it, asks which voice you like (for example `pf_dora` in Portuguese) and plays a test. Any local server that follows OpenAI's voice API works the same way; the default address is `http://127.0.0.1:8880/v1`.

**Option B: with Python (no Docker).**

1. Install the package: `pip install -U kokoro-onnx`
2. Download the two model files (about 350 MB together) into one folder: [`kokoro-v1.0.onnx`](https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/kokoro-v1.0.onnx) and [`voices-v1.0.bin`](https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/voices-v1.0.bin).
3. Save this small adapter as `kokoro_adapter.py` in the same folder:

   ```python
   """voice-recap adapter for the kokoro-onnx package.

   Usage: python kokoro_adapter.py <model.onnx> <voices.bin>
   Reads one JSON request per line on stdin, writes a WAV file, answers "ok".
   """
   import json
   import sys
   import wave

   import numpy as np
   from kokoro_onnx import Kokoro

   kokoro = Kokoro(sys.argv[1], sys.argv[2])  # loaded once


   def say(text):
       sys.stdout.write(text + "\n")
       sys.stdout.flush()


   for raw in sys.stdin.buffer:
       try:
           req = json.loads(raw.decode("utf-8"))
           samples, rate = kokoro.create(
               req["text"],
               voice=req.get("voice") or "af_heart",
               speed=float(req.get("speed") or 1.0),
               lang=(req.get("lang") or "en-us").lower(),
           )
           pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2")
           with wave.open(req["out"], "wb") as wav:
               wav.setnchannels(1)
               wav.setsampwidth(2)
               wav.setframerate(rate)
               wav.writeframes(pcm.tobytes())
           say("ok")
       except Exception as exc:
           say("error: " + str(exc).replace("\n", " ")[:300])
   ```

4. Tell your agent: **"use my Kokoro with the adapter"**. It shows you the exact command and waits for your yes before saving it in `config.json` (the `.voice-recap` folder in your user folder), like this:

   ```json
   {
     "provider": "local-command",
     "local": {
       "command": ["/path/to/python", "/path/to/kokoro_adapter.py", "/path/to/model.onnx", "/path/to/voices.bin"]
     }
   }
   ```

Use the full path of `python` itself (`python.exe` on Windows). `.bat` and `.cmd` files are refused on Windows. Then pick a voice, for example "use the voice pf_dora".

### Other local voices

**Another voice (Piper, your own tool)?** Any program works if it follows three rules. voice-recap starts it once per speech (a long text starts it a second time, for the rest) and, for each part of the text, writes one line of JSON to its standard input: `{"text": "...", "out": "/path/file.wav", "voice": "...", "lang": "pt-BR", "speed": 1.0}`. The program writes a WAV file at `out` and prints one line: `ok` (or `error: <reason>`). When its input closes, it exits.

**Server with a key.** If your local server asks for a key, put it in `LOCAL_TTS_API_KEY` (same way as the other keys: file `keys.env` or an environment variable). Most local servers do not need one.

**Long texts (0.5.1).** With a local voice, a long text starts speaking after its first part is ready (about 15 to 45 seconds on a laptop without a graphics card), and the rest is made while it plays. There can be a short pause between parts when the computer makes the voice slower than it speaks, and with a program (not a server) a few seconds more after the first part, because the program starts again for the rest. Two speeches at the same time share the same local voice, so the second one can fall back to the computer voice. To go back, say "use the Google voice again" (or any other provider).

## Use a nicer voice (add a key)

Prefer free? Kokoro (above) gives you a natural voice with no key at all. A key is for online voice services.

A "key" is like a password that lets voice-recap use a voice service with your account. The agent does all the work except pasting the key:

1. Tell your agent: "I want to use MiniMax" (or Google, ElevenLabs and so on).
2. A small file opens by itself (Notepad on Windows, TextEdit on a Mac).
3. Paste your key right after the `=` sign.
4. Save with Ctrl+S (Cmd+S on a Mac) and close the file.
5. Tell your agent: "done". It picks a voice and plays a test.

**Never paste a key into the chat.** The chat history is stored and sent to your AI provider. If it happens, create a new key and replace the old one.

Where to get a key:

- MiniMax: <https://platform.minimax.io/user-center/basic-information/interface-key>
- Google: <https://console.cloud.google.com/apis/credentials> (create an API key, and turn on the Cloud Text-to-Speech API)
- Gemini: <https://aistudio.google.com/apikey>
- ElevenLabs: <https://elevenlabs.io/app/api/api-keys>
- Mistral: <https://console.mistral.ai/api-keys>
- xAI: <https://console.x.ai/team/default/api-keys>

If a service fails (no credit, no internet, a wrong key), voice-recap speaks with the voice of your computer instead and tells you why.

## Automatic recap (Claude Code only)

It is on from the start. When a task takes longer than 2 minutes, your agent speaks one recap as soon as it finishes; shorter tasks are left alone. Change the time by saying "only after tasks longer than 10 minutes", or turn it off with "stop talking by itself". It needs the Claude Code plugin install above, and it stays quiet in runs nobody is watching (see "For technical people").

**Orca and similar apps.** Some apps, like Orca, run Claude Code inside themselves and Claude Code tells the plugin "nobody is watching", even though you are looking at the chat. So voice-recap also talks in Orca, and it is on from the start: you do not have to set anything. To turn it off, say "stop talking in Orca" (your agent runs `config set apps none`); to turn it back on, say "talk also in apps like Orca" (`config set apps orca`). Heads up: routines that Orca runs on a schedule come through the same way, so they would talk too. To silence one routine, set `VOICE_RECAP_DISABLE=1` in that routine's environment, or turn the option off as above.

If you use a paid voice, each automatic recap is charged like any other recap. Upgrading from an earlier version and you once changed a setting? Your saved choice stays: say "turn on automatic" to get the automatic recap.

## Which voices are there

| Voice service | Status | Free plan | Notes |
|---|---|---|---|
| computer voice (default) | tested on Windows | free, no key | Quality depends on the voices installed on your computer. |
| Kokoro and other local voices | tested with Kokoro | free for good, no key | **Recommended free natural voice.** Runs on your computer, works offline, the text never leaves it. See "Free natural voice: Kokoro". |
| MiniMax | tested | no | Paid, around US$0.03 to 0.05 per recap. |
| Google (Chirp 3 HD) | tested | large, around 2,000 recaps a month | Needs a Google Cloud account with billing. |
| Gemini | experimental | yes, renews | On the free plan Google may use your text to improve its products. Accepts a style hint. |
| ElevenLabs | experimental | small, about 20 to 40 recaps a month | Best audio quality. |
| Mistral | experimental | no | The cheapest paid option, under US$0.01 per recap. |
| xAI | experimental | not confirmed | Inexpensive. |

Prices and free plans change: check each service's page. **Experimental** means it was built from the service's documentation and tested without internet, but not yet with a real key; if it fails, voice-recap falls back to your computer's voice.

**Privacy.** With any service other than your computer's voice or a local voice, the recap text is sent to that service. The skill tells the agent to leave out names, e-mails, document numbers and secrets. Every recap is also saved as an audio file on your own computer, in the folder `.voice-recap/recaps` inside your user folder; the last 20 are kept, so what your agent said stays on your disk. To delete them, delete that `recaps` folder. To keep fewer, tell your agent: "keep only 1 recording".

## If something does not work

- **I hear nothing on Linux.** Ask your agent to install a voice and a sound player (`espeak-ng` and one of `paplay`, `aplay`, `ffplay`).
- **"node: command not found".** Install Node.js 18 or newer from nodejs.org.
- **A voice service fails.** Ask your agent: "check my voice service". You will hear the computer voice meanwhile.
- **No voice in my language.** On Windows add one in Settings, Time & Language, Speech (Manage voices). Those newer voices are only used if PowerShell 7 is installed (free, <https://aka.ms/powershell>); voice-recap uses it by itself when it is there.

## For technical people

**Install from a terminal.** The same two steps as in the chat, one command per line (run them one after the other):

```bash
claude plugin marketplace add alvarobatelli/voice-recap
claude plugin install voice-recap@voice-recap
```

Then start a new Claude Code session (or run `/reload-plugins` in an open one).

**Other install options.** `npx skills add alvarobatelli/voice-recap` (without `-g` it installs into the current project; the `skills` installer asks for Node 22.20 or newer, voice-recap itself runs on Node 18). Or copy the folder `skills/voice-recap` into your agent's skills folder by hand. Only the Claude Code plugin brings the automatic mode, because it relies on the plugin's hooks (a `UserPromptSubmit` hook records when your request started, an asynchronous one; a `Stop` hook asks the agent for the recap once).

**Keys as environment variables.** Instead of the `keys.env` file you can set `GEMINI_API_KEY`, `ELEVENLABS_API_KEY`, `MINIMAX_API_KEY`, `GOOGLE_API_KEY` (or `GOOGLE_APPLICATION_CREDENTIALS`, the path of a service account JSON file), `MISTRAL_API_KEY` or `XAI_API_KEY`. The key file wins: a variable is used only when `keys.env` has no value for that service (for Google, no value for either of its two names). `config show` says where each key comes from: "configured (key file)" or "configured (environment)". The file lives in `~/.voice-recap/keys.env` (on Mac and Linux voice-recap keeps the folder private, mode 700, and the file at mode 600). You can paste the key right after the `=` or alone on the line below an empty `NAME=`; a ` # note` after the key on the same line is ignored.

**Automatic mode and non-interactive runs.** The `Stop` hook would also ask for a recap in `claude -p` and other runs where nobody is watching. voice-recap skips those: it does nothing when Claude Code sets `CLAUDE_CODE_SESSION_ATTENDED=0` (observed on Claude Code 2.1.337; this variable is not in the official docs, and `stdin.isTTY` cannot tell the cases apart, because it is not a terminal in any hook). The sure way for scripts: set `VOICE_RECAP_DISABLE=1` and both hooks exit silently, whatever Claude Code does. The automatic mode is on by default, so set it in any script that runs `claude -p` with the plugin installed. One exception, for apps that run Claude Code through the SDK with a person watching the chat (Orca runs with `CLAUDE_CODE_ENTRYPOINT=orca`, seen in its session files, and still gets `CLAUDE_CODE_SESSION_ATTENDED=0`): when that variable is `0`, the hooks still work if the entrypoint (lowercase) is in the `apps` setting, which is `["orca"]` from the start. `VOICE_RECAP_DISABLE=1` always wins. The setting is read only when the variable is `0`, and a settings file that cannot be read never breaks a hook.

**Codex.** In its default sandbox Codex keeps writes inside the project and has no network, so the first run may ask for approval to write `~/.voice-recap` and online voices cannot connect (the computer voice needs neither). Approve the write, or point `VOICE_RECAP_HOME` to a folder inside the project, and for online voices turn the network on in `~/.codex/config.toml`: `[sandbox_workspace_write]` with `network_access = true` (see Codex "Agent approvals and security").

**Windows voices.** Windows PowerShell 5.1 (the one that comes with Windows) only sees the older "Desktop" voices; PowerShell 7 (`pwsh`) also sees the newer ones from Settings > Time & Language > Speech. voice-recap uses `pwsh` when it finds it and falls back to `powershell`. A saved newer voice does not work without `pwsh`: voice-recap then speaks with the default voice and says so.

**Commands.** `node skills/voice-recap/scripts/voice-recap.mjs <command>`:

| Command | What it does |
|---|---|
| `speak [--lang xx] [--provider p] [--voice v]` | reads the text from standard input and speaks it; `--provider` and `--voice` apply to this recap only |
| `voices [--provider p] [--lang xx]` | lists voices |
| `config show` / `config set <field> <value>` | shows or changes the settings (keys show only as configured or missing) |
| `key <provider> [--lang xx]` | opens `keys.env` in your editor |
| `test [--provider p] [--lang xx]` | speaks a test phrase |
| `stop` | stops the audio |
| `history --from YYYY-MM-DD --to YYYY-MM-DD [--cwd folder] [--lang xx]` | prints a digest of a period for the agent to turn into a spoken recap (experimental) |

Unknown options are refused with a message, never ignored.

**Period recap (experimental).** `history` prints a plain-text digest: the person's real requests (first 300 characters) with the last answer of each turn, grouped by local day, then the git commits of the same folder (up to 50, `git log` with an argument list, no shell). Both dates are local days, inclusive; the command never parses words like "yesterday", the agent maps them to dates (`SKILL.md`). The Claude Code part reads `$CLAUDE_CONFIG_DIR/projects` or `~/.claude/projects` (`VOICE_RECAP_HISTORY_DIR` points at another projects folder, which the tests use), picks the folders of the working directory and its subfolders, streams each transcript line by line and never prints a raw line: sub-agent transcripts, tool calls and results, injected reminders and non-human entries are dropped, and key-shaped strings and e-mail addresses become `***`. The output is capped at about 40 KB; long periods get shorter lines, then no answers, then fewer requests, and the digest says so. The session format is internal to Claude Code and can change on any release: if it is not recognized the digest says so and uses git only (details in [docs/history-format.md](docs/history-format.md)). Reading one very large session file takes a few seconds.

**Settings** (`~/.voice-recap/config.json`; set `VOICE_RECAP_HOME` to use another folder):

| Field | Default | Meaning |
|---|---|---|
| `mode` | `auto` | `auto` (speaks by itself after long tasks, Claude Code plugin only) or `on-request` |
| `auto_after_minutes` | `2` | in `auto` mode, speak when a task took at least this many minutes (0 to 1440) |
| `apps` | `["orca"]` | apps where the automatic recap speaks even though Claude Code says nobody is watching (names as in `CLAUDE_CODE_ENTRYPOINT`, lowercase, up to 10); `config set apps none` turns it off |
| `provider` | `system` | `system`, `gemini`, `elevenlabs`, `minimax`, `google`, `mistral`, `xai` |
| `voices` | `{}` | one voice per provider and language, for example `voices.elevenlabs.pt-BR` |
| `language` | `auto` | `auto` follows the conversation; or a code like `pt-BR` |
| `speed` | `1.0` | 0.5 to 2.0; each provider clamps it to its own range |
| `style` | empty | free text, used only by providers that support it |
| `keep_audio` | `20` | how many recent recordings to keep in `recaps/` |

**Unconfirmed details.** The Gemini voice id and the ElevenLabs speed range (0.7 to 1.2 is an assumption) are not confirmed against a live key.

**Tests and CI.** `node --test` (no packages to install, no network). GitHub Actions runs it on Windows and Linux with Node 18, 20, 22 and 24 on every push and pull request. The macOS check (Node 22) runs only when started by hand. Node 18 prints a "fetch is experimental" warning on its own; voice-recap silences that one line.

## Works great with tell-me-out-loud

[tell-me-out-loud](https://github.com/alvarobatelli/tell-me-out-loud) is the sister project: ask your agent to read anything out loud, like a news briefing with the source and date of every story, a research result or a long answer. The two share the same voice settings, so if you set up one, the other is ready.

## Support

voice-recap is free and always will be. If it gave you a coffee break, you can buy me a coffee:

[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?logo=buymeacoffee&logoColor=000)](https://buymeacoffee.com/alvarobatelli)

## License

MIT. See [LICENSE](LICENSE).
