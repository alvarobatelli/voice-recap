# Claude Code session history format (measured)

Measured on 15 Dec 2026 with Claude Code 2.1.337 on Windows 10 (Git Bash), over transcripts written by Claude Code 2.1.319 to 2.1.337, by reading the official docs and scanning real transcripts with Node scripts that count fields and sizes. Nothing below quotes conversation content. "doc" means the official page says it; "measured" means seen in the local files; "undocumented, measured on Claude Code 2.1.337" means the docs are silent.

**Read this first: the entry format is officially internal.** Doc (`sessions.md#where-transcripts-are-stored`): "The entry format is internal to Claude Code and changes between versions, so scripts that parse these files directly can break on any release." Everything in sections 3 to 5 is therefore a contract with the installed version, not with Anthropic. The `history` command must treat every field except the ones in section 5 as optional, tolerate unknown `type` values, and fail to "no history available", never to an error that reaches the agent.

Sources:
- Sessions: https://code.claude.com/docs/en/sessions.md (sections `#where-transcripts-are-stored`, `#name-the-project-directory-yourself`, `#where-the-session-picker-looks`)
- Application data and retention: https://code.claude.com/docs/en/claude-directory.md (sections `#application-data`, `#cleaned-up-automatically`)
- Agent SDK tip on the folder name: https://code.claude.com/docs/en/agent-sdk/sessions.md (section "Resume by ID")

## The short answers

1. **Root folder**: `$CLAUDE_CONFIG_DIR/projects` when `CLAUDE_CONFIG_DIR` is set, else `<home>/.claude/projects` (on Windows `%USERPROFILE%\.claude\projects`). Doc: `claude-directory.md#directory-locations` ("set the `CLAUDE_CONFIG_DIR` environment variable" to move "personal settings, session history, plugins") and `agent-sdk/sessions.md` ("If you set the `CLAUDE_CONFIG_DIR` environment variable, look under `$CLAUDE_CONFIG_DIR/projects/` instead"). Measured here only for the unset case (the variable was unset on this machine); the set case is doc only. Exception, doc: with `CLAUDE_CODE_PROJECT_DIR_NAME` (needs `CLAUDE_CONFIG_DIR` too, 1 to 64 letters, digits, `-`, `_`) the folder name is chosen by the host, so it cannot be derived from the cwd.
2. **Folder name**: the cwd the session was started in, with every non-alphanumeric character replaced by `-`; at more than 200 characters the name is cut to 200 and a hash is appended. Doc says exactly this (`sessions.md#where-transcripts-are-stored`). Details measured in section 2.
3. **Do not find sessions by folder name alone.** Use the folder name to pick candidate folders (case-insensitive prefix match), then confirm with the `cwd` field of the first entry that has one. Reasons in section 2.
4. **One file per session**: `<root>/<project-folder>/<session-id>.jsonl`, one JSON object per line, UTF-8, `\n` separated, appended while the session runs. Sub-agent transcripts live in `<session-id>/subagents/` (doc and measured), tool outputs spilled to disk in `<session-id>/tool-results/`. Retention: 30 days by default (`cleanupPeriodDays`, doc; measured: oldest file on this machine was 30 days old).
5. **The person's own request** is a `type:"user"` entry with `origin.kind === "human"`, not `isMeta`, not `isCompactSummary`, not `isSidechain`, and no `tool_result` block. Exact rule and its check in section 4.
6. **Timestamps are ISO 8601 UTC** with milliseconds and a trailing `Z`, **but file order is not time order**. Filter each entry by its own `timestamp`; never stop reading a file early; group a prompt with its answer by file order, not by sorting on time (section 3).

## 1. What lives under a project folder

Measured (names only, ids replaced):

```
<root>/projects/<project-folder>/
  <session-id>.jsonl                          the transcript (doc)
  <session-id>/subagents/agent-<agent-id>.jsonl         sub-agent transcript (doc: "same format as the session transcript")
  <session-id>/subagents/agent-<agent-id>.meta.json    undocumented, measured
  <session-id>/tool-results/<file>            large tool outputs (doc)
  memory/                                     auto memory, not history (doc)
```

Not every session has a `<session-id>/` folder, and some folders outlive their transcript: one folder had 41 `.jsonl` files and 46 session folders (9 of them with no transcript next to them). 538 sub-agent transcripts (plus 538 `.meta.json`) belonged to just 3 sessions in that folder.

Doc also lists `<session>.orphaned-<timestamp>-<suffix>.jsonl` and `<session>.jsonl.superseded-<timestamp>` ("a previous transcript ... set aside ... doesn't appear in the session picker"). Not seen on this machine (all 41 top-level `.jsonl` names were `<uuid>.jsonl`), but a scan should accept only names that match `^<uuid>\.jsonl$` exactly.

## 2. Folder name from the cwd

Rule (doc, confirmed by probes): take the absolute working directory the session was **started** in, replace every character that is not `A-Z a-z 0-9` with `-`. `:` and `\` are two characters, so `C:\` becomes `C--`. Not tested: characters outside the Basic Multilingual Plane (emoji), where it is unknown whether one or two dashes result.

Measured with real `claude -p "ok" --model haiku` runs started in throw-away folders (`<scratch>` is a temp folder), and with folders that already exist:

| Started in (cwd) | Project folder name |
|---|---|
| `C:\Users\<user>\<name>` | `C--Users-<user>-<name>` (drive `C`, `:` and `\` become `--`) |
| `<scratch>\my proj` (space) | `<scratch-encoded>-my-proj` |
| `<scratch>\dot.name.v2` (dots) | `<scratch-encoded>-dot-name-v2` |
| `<scratch>\under_score-and-dash` | `<scratch-encoded>-under-score-and-dash` (`_` also becomes `-`) |
| `<scratch>\sub\inner dir` (subfolder) | `<scratch-encoded>-sub-inner-dir` (a subfolder is a different project folder, no nesting) |
| `<scratch>\ação ç é` (accents) | `<scratch-encoded>-a--o----` (each of `ç ã ç é` and each space is one `-`; accented letters are not alphanumeric for this rule) |
| `<scratch>\` plus a 130-character name | first 200 characters of the encoded path, then `-`, then 6 lowercase alphanumeric characters (207 characters in total; a single probe, so the hash length is one sample) |
| `<drive>:\<root>\.claude\worktrees\<name>` (git worktree) | `<drive>--<root>--claude-worktrees-<name>` (`\.` becomes `--`) |
| `<drive>:\<root>\.<tool>\roles\<id>` (a folder another tool creates per agent role) | `<drive>--<root>--<tool>-roles-<id>` |

Facts that follow, and what to do about them:

- **Collisions.** `\` and `-` and `.` and space all give `-`, so `<drive>:\a\b` and `<drive>:\a-b` share one folder name (follows from the rule; not observed as a real collision here). Confirm with `cwd`.
- **One project root, several folders.** The same project on this machine has its own folder, one folder per git worktree, and one folder per tool that starts sessions in a subfolder (4 folders for one root, 102 transcripts). A session started in a subfolder is **not** in the root's folder. List `projects/` and keep every name that starts with the encoded root (compare case-insensitively), then verify each file.
- **Drive letter case is whatever the launcher passed.** Measured: a folder named `f--<project>` while the entries inside carry `cwd` `F:\<project>`. Compare names case-insensitively.
- **Long names.** Above 200 encoded characters the name ends in `-<hash>` (6 characters here). Do not try to reproduce the hash (the doc does not give the algorithm); match the first 200 characters of the encoded root as a prefix.
- **The folder is fixed at launch; `cwd` is not.** `cwd` inside entries follows the shell: 4 of 97 files (three folders scanned) had more than one distinct `cwd` (the shell moved into a subfolder such as `<root>\<subfolder>\<x>`). The doc also says `/cd` relocates a session to the new directory's project storage. Use the **first** `cwd` of the file and accept it when it equals the project root or starts with `root + "\"` (case-insensitive, normalize `/` to `\`).
- **`cwd` format.** Top-level `cwd` is the native Windows path with the drive letter (`F:\...`), JSON-escaped (`F:\\...` in the raw line), UTF-8 with accents intact. A POSIX-style `/f/...` form appears inside some nested fields (hook inputs); only read the top-level key. It sits in the first 3 to 7 lines of a file (earlier lines are metadata entries without `cwd`), so reading the first 16 KB is enough to confirm a file's project.
- **Automated runs share the folder.** `claude -p` runs (`entrypoint: "sdk-cli"`, doc: sessions from `-p` and the Agent SDK are left out of the session picker) are stored in the same folder as interactive ones. In the project-root folder on this machine all 51 transcripts of the last 30 days were `-p` runs with zero human prompts; the human work was in a role subfolder. A project-wide history must therefore scan every folder, not just the exact-name one.

Probe cleanup: the six probe folders and their project entries were deleted after the check.

## 3. Entry format

One JSON object per line. Sample: one role folder, 41 sessions, last 30 days, 177,305 timestamped entries.

### Envelope and `type` values

Conversation entries (`user`, `assistant`, `system`, `attachment`) share this envelope (measured): `parentUuid`, `isSidechain` (boolean), `type`, `uuid`, `timestamp`, `userType` (`"external"`), `entrypoint` (`"cli"` interactive, `"sdk-cli"` for `claude -p`/SDK), `cwd`, `sessionId`, `version` (the Claude Code version that wrote the line), `gitBranch`, usually `slug`.

`type` values, with counts from that sample:

| `type` | n | Has `timestamp` | Notes |
|---|---|---|---|
| `attachment` | 112,202 | yes | Everything the harness injects: see section 4 |
| `assistant` | 26,935 | yes | Model output, one content block per line |
| `data-flow-records` | 26,838 | no | Internal bookkeeping, ignore |
| `user` | 12,426 | yes | Prompts, tool results, injected notes |
| `system` | 12,237 | yes | `subtype`: `stop_hook_summary`, `turn_duration`, `informational`, `compact_boundary`, `agents_killed`, `local_command` |
| `last-prompt` | 7,315 | no | `{lastPrompt, leafUuid, sessionId}`; `lastPrompt` is cut at 201 characters; present near the end of every file |
| `session-owner`, `atis-latch`, `mode`, `permission-mode`, `agent-name`, `ai-title` | 3k to 7k each | no | Session metadata. `ai-title.aiTitle` is a short generated title (24 to 46 characters) |
| `api-request`, `api-request-route`, `api-request-blob`, `api-request-shape` | 6,598 / 6,590 / 5,231 / 201 | partly | Copies of requests sent to the model; the biggest lines (up to 1.1 MB). Ignore |
| `queue-operation` | 6,516 | yes | `operation` is `enqueue`, `dequeue` or `remove`; `enqueue` carries a **copy** of a prompt typed while the agent was busy. Ignore (the real entry follows as `user`) |
| `file-history-snapshot`, `file-history-delta` | 1,544 / 190 | partly | Checkpoint data |
| `cost-state` | 151 | no | Last lines of 38 of 41 files: `totalCostUSD`, `totalDuration`, `startTime`, `modelUsage`, ... |
| `tools-used`, `derived-from`, `data-flow-incomplete` | 204 / 65 / 14 | no | Misc. |
| `agent-setting` (51-file folder), `fork-context-ref` (sub-agent files) | - | - | Seen only in other files |

No `type:"summary"` entry appeared in these files (older versions wrote one; not measured here). Unknown types must be skipped, not fatal.

### `timestamp`

- Format: `YYYY-MM-DDTHH:MM:SS.mmmZ`, always UTC (177,305 of 177,305 values have this exact shape). The machine is at UTC-03:00, so a local day maps to a UTC range that starts at 03:00Z.
- 15 metadata types have no `timestamp` at all. `sentAtMs` (epoch milliseconds) exists on some `user` entries.
- **File order is not time order.** In one 470 MB session, 2,009 of 3,136 human prompts have an earlier timestamp than a prompt that precedes them in the file (largest jump back: 4,527 minutes), and 4,912 of 7,397 assistant text entries do too. Cause not determined. What was checked: no `uuid` appears twice in a file or across the 41 files (0 repeats in 164,123 entries that have a `uuid`, so entries are not rewritten copies and no de-duplication is needed); `parentUuid` always points to a line earlier in the file (0 exceptions, 1 parent missing), so **file order is causal order** even where timestamps jump back; 10 `compact_boundary` entries carry a `preservedSegment` key (compaction is one candidate cause, not proven). Consequences: (a) filter every entry by its own `timestamp`; (b) never stop reading at the first entry past `--to`; (c) keep a prompt and its answer together by **file order** (see section 4), because sorting by time scrambles them (sorting by time paired only 179 of 618 prompts with an answer, file order paired 609 of 618).
- File `mtime` is never earlier than the newest timestamp in the file (measured on 41 files: `mtime - max(timestamp)` between 0.3 s and 10.4 h), so skipping a file whose `mtime` is before the window start is safe. The live session's file is touched constantly, so "files touched on day D" over-selects long-lived sessions.
- Lines can be cut: 2 to 3 lines per large live file failed `JSON.parse` (a partial last line being written, or a damaged line). Wrap each parse in `try/catch` and continue.

### Content shapes

`user.message` is `{role:"user", content}` where `content` is either a **string** (5,806 entries) or an **array** of blocks. `assistant.message` is `{id, model, role, content:[...], stop_reason, usage, ...}` with `content` always an array.

Blocks seen (key sets):

| Where | Block `type` | Keys |
|---|---|---|
| assistant | `thinking` | `type, thinking, signature` |
| assistant | `text` | `type, text` |
| assistant | `tool_use` | `type, id, name, input, caller` |
| assistant | `server_tool_use`, `advisor_tool_result` | `id, name, input` / `tool_use_id, content` |
| user | `text` | `type, text` |
| user | `image` | `type, source:{type:"base64", media_type, data}` (large) |
| user | `tool_result` | `type, tool_use_id, content, is_error?`; `content` is a string (2,101) or an array of `text`, `image` or `tool_reference` blocks |

- **Tool results are `type:"user"` entries** whose `content` array holds `tool_result` blocks (5,690 of 12,426 user entries), plus top-level `toolUseResult` (object or string), `sourceToolAssistantUUID` and `permissionDecision`. They are not prompts.
- **One API response is split over several assistant lines**: same `message.id`, one line per block (`thinking`, then `text`, then `tool_use`), each repeating the same `stop_reason`. Counts of lines per `message.id`: 1 (1,231), 2 (864), 3 (1,470), 4 (1,066), 5 (517), 6 or more (1,417).
- `stop_reason` values on assistant lines: `tool_use` (the model continues after a tool), `end_turn` (7,653 lines, the answer that ends a turn), `stop_sequence` (67). A `text` block with `stop_reason: "tool_use"` is interim narration; with `end_turn` it is the final answer.
- Compaction: a `system` entry `subtype:"compact_boundary"` with `compactMetadata` (`trigger`, `preTokens`, `postTokens`, `durationMs`, ...) and `logicalParentUuid`, followed by a `user` entry with `isCompactSummary:true` and `isVisibleInTranscriptOnly:true` whose text begins "This session is being continued from a previous conversation". 77 boundaries and 37 summaries in the sample. Not a prompt.
- Sub-agents: files under `<session-id>/subagents/` have `isSidechain:true` on every conversation entry (61,842 of the 67,983 lines in a 150-file sample; the rest are metadata lines without the field), `agentId`, and `sessionId` equal to the parent session. The first `user` line is the prompt the **parent agent** wrote for the sub-agent (no `origin` field), not a human. `agent-<id>.meta.json` keys: `agentType, isBuiltIn, description, toolUseId, spawnDepth, requestShape, requestNonInteractive, model?, pickedEffortModel?, finished?, stoppedByUser?, worktreePath?, worktreeBranch?` (undocumented). The main transcript never has `isSidechain:true` (0 of the 163,800 entries that carry the field). The result of a sub-agent reaches the main file as a `tool_result`. **A history summary should not read `subagents/` at all** (79 sub-agent files, 381 MB, in the 7-day window below).

## 4. What is the person's real request

In Claude Code 2.1.3xx the harness no longer puts CLAUDE.md, memory, git status or hook output inside the prompt entry. It writes them as separate `attachment` entries:

| Thing | Where it is (measured) |
|---|---|
| CLAUDE.md and instruction files (`Contents of ...`) | `attachment` with `attachment.type: "instructions"` (322) |
| Git status block (branch, status, recent commits, git user) | `attachment` `session_context` (119). It contains personal data (git user, paths) |
| `<system-reminder>` blocks | In 29 attachment kinds (e.g. `hook_additional_context` 5,986, `hook_success` 1,660, `deferred_tools_delta`, `skill_listing`, `date`, `environment`), in 188 `isMeta` user entries, in 37 compaction summaries and in `-p` prompts. **0 in human prompts** |
| "Hook additional context" | `attachment` `hook_additional_context` (5,986) and `hook_success` (50,361) |
| Queued prompt copies | `attachment` `queued_command` (942) and `queue-operation enqueue` (3,264): duplicates, skip |
| Task notifications (`<task-notification>`) | `user` entries with `origin.kind:"task-notification"` (771), plus copies in attachments |

Classification of the 6,736 non-tool-result `user` entries in the 30-day sample (one role folder). The distinguishing fields are `origin.kind`, `promptSource` (`typed`, `queued`, `system`, `sdk`), `turnOrigin` (`human`, `peer`, `task_notification`, `sdk`, `auto_continuation`) and `isMeta`:

| What it is | n | `origin.kind` | `isMeta` | Include? |
|---|---|---|---|---|
| Typed in the terminal (`promptSource:"typed"`; 17 contain `<pasted_content>`) | 2,740 | `human` | no | **yes** |
| Typed while the agent was busy (`promptSource:"queued"`; 2 with pasted content) | 359 | `human` | no | **yes** |
| Slash command typed by the person (`<command-message>`, `<command-name>`, `<command-args>`) | 37 | `human` | no | yes, as `/name args` |
| Message from another agent (`origin` has `from`, `body`, `handback...`) | 1,644 | `peer` | yes | no |
| Task notification | 771 | `task-notification` | no | no |
| Injected notes with no `origin`: `[Image: source: <path>]` (401), skill body "Base directory for this skill..." (108), usage-limit notes (22), others | 538 | none | yes | no |
| `!` shell lines (`<bash-input>`, `<bash-stdout>`, `<bash-stderr>`) | 236 | none | no | no (a person typed them, but they are commands, not requests) |
| Slash command without `origin` (tag order `command-name`, `command-message`) | 34 | none | no | no (half of all slash commands; cause unknown, see below) |
| `<local-command-caveat>` / `<local-command-stdout>` | 41 / 27 | none | yes / no | no |
| Meta entries that carry a `<system-reminder>` | 188 | none | yes | no |
| Short harness replies with no `origin` (for example `Tool loaded.`) | 34 | none | no | no |
| `claude -p` / SDK prompt (`promptSource:"sdk"`, `entrypoint:"sdk-cli"`) | 36 | none | no | no (decide per product; they are scripted, not typed) |
| Compaction summary | 37 | none | no (`isCompactSummary`) | no |
| `auto_continuation` | 14 | `auto-continuation` | yes | no |

**Rule** (all conditions):

```
e.type === "user"
&& e.isSidechain !== true
&& e.isMeta !== true
&& e.isCompactSummary !== true
&& e.isVisibleInTranscriptOnly !== true
&& e.origin?.kind === "human"
&& no block of type "tool_result" in e.message.content
```

Text of the request: `content` if it is a string, otherwise the `text` blocks joined by `\n` (ignore `image` blocks, they hold base64). Then:

1. If the text has `<command-name>X</command-name>`, the request is `X` plus the content of `<command-args>` if any.
2. Replace `<pasted_content id="...">...</pasted_content>` by `[pasted N chars]` (21 occurrences in the 30-day sample; the pasted body can be huge).
3. Remove any `<system-reminder>...</system-reminder>` block (defence in depth: absent from human prompts in 2.1.3xx, expected in older versions).
4. Trim; drop the entry if it is empty.
5. Keep `[Image #N]` placeholders as they are (they are in the person's own text).

Check on a sample (the role folder, window 8 to 14 Dec 2026, one 470 MB session): the rule leaves **618** requests; **0** of them contain a leftover XML-like tag, 20 start with `/` (slash commands), 0 are empty, 169 (27%) are 12 characters or shorter (short acknowledgements), mean length **76 characters** (61 for 14 Dec alone). The 16 that start with `[` are `[Image #N] ...` placeholders typed by the person.

If `origin` is absent (older Claude Code, not measured here), the closest fallback is `promptSource === "typed" || promptSource === "queued"` or `turnOrigin === "human"`, then the same exclusions. Untested; the `history` command should report "format not recognized" rather than guess when a file has user entries but none with `origin` or `promptSource`.

**Answer of the assistant for a turn.** Walk the file in order; a request starts a turn; keep the last `text` block of the last `assistant` entry whose `message.stop_reason` is `end_turn` before the next request (fall back to the last `text` block of any assistant line in the turn). With this, 609 of 618 requests (98.5%) get a final text. Mean final text length 1,215 characters (1,343 on 14 Dec).

That is coverage, not correctness, so the pairing was also checked against the `parentUuid` chain (all 41 files of the 30-day sample, 3,142 requests): for 3,097 requests that have a final `end_turn` text, the final entry descends from the request's `uuid` in 2,970 cases (95.9%); the other 128 (4.1%, spread evenly over typed and queued prompts, 45 requests have no final text at all) were not investigated and are plausibly several prompts folded into one turn or a chain cut by compaction. Treat the pairing as "the answer shown next to the request", good enough for a spoken summary, not as an audit trail.

Open question: 34 slash-command entries have no `origin` and a different tag order from the 37 that do. They are probably commands run by something other than a keystroke (a skill or the harness); unverified, and they are excluded by the rule above.

## 5. Size and time on this machine

Setup: Node v24.22.3, `readline` over `fs.createReadStream` (1 MiB chunks), warm disk cache, machine under other load (timings vary by ±50% between runs), time zone UTC-03:00. A file is read only if its `mtime` is on or after the start of the window; every entry is then filtered by `timestamp`; lines are parsed only if they contain `"type":"user"` or `"type":"assistant"`. "Project A" is one project root: its own folder, its worktree folders and its role folders (4 folders, 102 transcripts; the measuring script took the exact name plus every name starting with the root and `--`, i.e. subfolders whose own name starts with a dot; a plain subfolder such as `<root>\web` would be `<root>-web` with one dash, and none existed here, so the numbers hold, but the rule in section 8 uses the plain prefix and then confirms by `cwd`). "Project B" is one role folder under it (41 transcripts). Sub-agent files are counted but not read.

| | 1 day (14 Dec 2026) | 7 days (8 to 14 Dec) |
|---|---|---|
| Project A: transcripts with `mtime` in window | 1 file, 469.9 MB | 12 files, 482.7 MB |
| Project A: sub-agent files in window (not read) | 12 files, 30.7 MB | 79 files, 380.6 MB |
| Project A: all transcripts in folders | 102 files, 933 MB | same |
| Project B: transcripts with `mtime` in window | 1 file, 470.0 MB | 10 files, 480.7 MB |
| Project B: all transcripts in folder | 41 files, 853.6 MB | same |
| Read time, project A (3 runs) | 3.6 s, 3.6 s, 3.6 s | 4.6 s, 5.2 s, 4.8 s |
| Read time, project B (3 runs) | 3.6 s, 3.9 s, 5.5 s | 3.3 s, 4.5 s, 5.1 s |
| Real requests in window | 37 | 618 |
| Turns with a final assistant text | 35 | 609 |
| Mean request length / mean final text | 61 / 1,343 chars | 76 / 1,215 chars |
| Output, request <= 300 chars + final <= 300 chars | **13.9 KB** (50.8 KB uncut) | **242 KB** (813 KB uncut) |
| Output, request <= 300 chars only | 3.0 KB | 55 KB |
| Output, request <= 200 + final <= 200 | 10.3 KB | 180 KB |
| Output, request <= 150 + final <= 150 | 8.5 KB | 146 KB |

(Output = one compact JSON object per turn with a time, the request and the final text, one per line, UTF-8.)

Why A and B give the same numbers: all human prompts in the window sit in one session file under the role folder. The other 11 files in project A are `claude -p` runs with no human prompt.

Where the time goes (the single 470 MB, 142,242-line session file; max line 1.1 MB):

| Step | Time |
|---|---|
| `readline` only, no parsing | 1.8 s |
| plus `includes` prefilter and `JSON.parse` of the 15% of lines that match (21.5k lines) | 2.8 s |
| `JSON.parse` of every line | 3.6 s |

So the cost is about 130 to 260 MB/s and is proportional to the size of the touched files, not to the number of prompts. A multi-day window still reads the whole of any long-lived session file, because `mtime` only says "touched since", and timestamps are not ordered, so there is no early exit.

Consequences for the command:

- 1 day fits an agent context (about 14 KB, roughly 3,500 tokens). 7 days at 300/300 does not (242 KB, roughly 60,000 tokens): cap the number of turns, cap the characters per turn (the final text dominates: 187 of the 242 KB), or return one line per day plus the last N turns.
- The cost is dominated by size on disk. If a time budget matters, read the most recent files first and print partial results with a note. A tail shortcut exists but is weak: `last-prompt` (the last request, cut at 201 characters) is in the last 256 KB of 41 of 41 files, `ai-title` only in 5 of 41, and neither carries a `timestamp`.
- Do not hold a whole file in memory (470 MB here); stream it.

## 6. Codex and Gemini CLI (existence and stability only)

Measured on this machine (Codex CLI 0.76.0, Gemini CLI 0.18.4 installed), structure only:

| Tool | Where | Format | Stable? |
|---|---|---|---|
| Codex | `<home>/.codex/sessions/YYYY/MM/DD/rollout-<timestamp>-<uuid>.jsonl` (84 files, Sep 2025 to Jan 2026) | JSONL. First line `type:"session_meta"` with `payload` keys `id, timestamp, cwd, originator, cli_version, instructions, source, model_provider`; later lines `{timestamp, type, payload}` with `type` in `event_msg`, `response_item`, `turn_context` | Looks stable: same envelope across all the sampled files; project is the `cwd` in the first line, not in the path; date folders allow cheap date filtering |
| Gemini | `<home>/.gemini/tmp/<project-id>/chats/session-<timestamp>-<id8>.json` (older) or `.jsonl` (newer); also `logs.json`, `.project_root` in the project folder | Older: one whole JSON document `{sessionId, projectHash, startTime, lastUpdated, messages:[{id, timestamp, type:"user"/"gemini", content, thoughts, tokens, model}]}`. Newer: JSONL of `{"$set": {...}}` patch records with a header line `{kind, lastUpdated, projectHash, sessionId, startTime}` | **Not stable**: the container changed from `.json` to `.jsonl` patches, and `<project-id>` is a 64-character hex hash in 39 folders and a readable slug in 3 newer ones. Needs one reader per generation |

Neither page was checked against official docs; this section is only "where it lives and whether the shape moves".

## 7. Documented versus measured

| Fact | Status |
|---|---|
| `projects/<project>/<session-id>.jsonl`, JSONL | doc |
| `CLAUDE_CONFIG_DIR/projects` when set | doc (not measured with the variable set) |
| Folder name = cwd with non-alphanumerics to `-`; over 200 characters, cut to 200 plus a hash | doc, and measured (207-character name = 200 + `-` + 6 characters) |
| Accented letters and `_` and `.` become `-`; subfolders and worktrees are separate folders; drive case is preserved from launch | measured |
| `CLAUDE_CODE_PROJECT_DIR_NAME` overrides the folder name | doc |
| `subagents/` holds sub-agent transcripts in the same format; retention 30 days (`cleanupPeriodDays`) | doc, and measured |
| `-p` and SDK sessions are stored too | doc ("left out of the session picker"), and measured (`entrypoint:"sdk-cli"`) |
| Entry format is internal and may change on any release | doc |
| Entry `type` list, envelope fields, `timestamp` format, `origin`/`promptSource`/`turnOrigin`, `isMeta`, `isCompactSummary`, attachments, split assistant lines, `stop_reason`, `agent-<id>.meta.json`, non-monotonic order, `last-prompt`, sizes and timings | undocumented, measured on Claude Code 2.1.337 (files written by 2.1.319 to 2.1.337) |
| Codex and Gemini locations and shapes | measured only |

## 8. Implications for `history --from YYYY-MM-DD --to YYYY-MM-DD`

- Interpret the dates in the machine's local time zone and convert to a UTC range before comparing with `timestamp` (UTC).
- Find candidates: list `<root>/projects`, keep folders whose name (case-insensitive) starts with the encoded current directory (cut to 200 characters), skip `.orphaned-` and `.superseded-` names, skip files whose `mtime` is before `--from`, read the first 16 KB of each remaining file to get its first `cwd`, keep it if it equals the project root or sits under it.
- Read each kept file line by line; for lines that contain `"type":"user"` or `"type":"assistant"`, `JSON.parse` inside `try/catch`; apply the rule in section 4; filter the request by its own `timestamp`; attach the following final assistant text by file order; ignore everything else, including `subagents/`.
- Expect one huge file to dominate the time (about 4 s for 470 MB); stream, never load.
- Emit the compact lines (time, request <= N characters, final text <= M characters) and cap the total; say how many turns were cut.
- Everything here is tied to the installed version: print the `version` of the newest entry read, and when a file has user entries but none carries `origin`, say the format is not recognized.
- Privacy: transcripts hold file contents, command output and any secret that passed through a tool (doc: "Anything that passes through a tool is written to a transcript on disk"); `session_context` attachments hold the git user and paths. The command must print only the extracted requests and final texts, never raw lines, and the final text of the assistant can quote secrets: consider truncating more than the requests.
