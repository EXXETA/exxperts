# How exxperts works

> The architecture, for whoever reads or changes the code. What the app does for
> the person using it is in the [guide](README.md). Commands and how-tos are in the
> [developer guide](developer.md).

exxperts is one person's app on one computer. A small web server keeps
everything in files and talks to the AI providers, and a web page shows it. The
desktop app is a window around the same two parts.

Paths below start at the root of the repository. A module named without a folder
is in [`apps/web-server/src/`](../apps/web-server/src). `<state>` is the data
folder, `~/.exxperts` unless it was moved or another profile is loaded.

## The parts

```text
exxperts (terminal)  or  the desktop app
   starts, watches and restarts
        |
   the server, on 127.0.0.1:8787
        |-- HTTP and WebSocket --> the page, in a window, a browser or on a paired phone
        |-- sessions in the same process --> the AI provider of each room
        |-- children: commands in their box, the browser, voice, connectors
        |
   files in <state>
```

| Part | Where | What it is |
| --- | --- | --- |
| Launcher | [`bin/`](../bin) | `exxperts`. Picks the profile, starts the server, starts it again after a profile switch or a move of the data |
| Desktop app | [`apps/desktop/`](../apps/desktop) | Electron window and tray around the same server |
| Server | [`apps/web-server/`](../apps/web-server) | Fastify, TypeScript. Rooms, memory, tools, jobs, tasks, phone access |
| Page | [`apps/web-ui/`](../apps/web-ui) | React, built with Vite, served by the server |
| Extensions | [`pi-package/`](../pi-package) | Web search, web reader, connectors, schedules and policies, loaded into sessions |
| Runtime | [`runtime/`](../runtime) | Sessions, providers, the tool loop |

The runtime is a hard fork of [Pi](https://github.com/earendil-works/pi) v0.70.5
(MIT), kept as the workspace packages `@exxeta/exxperts-ai`, `-core`, `-tui` and
`-runtime`. The server uses it as a library. Nothing calls out to a program named
Pi.

[`index.ts`](../apps/web-server/src/index.ts) is the start of the server. It
imports the route modules in a fixed order, runs the updates of older data,
listens, and then starts its loops: learning in quiet times, tasks, watched pages,
mail that starts a room, jobs that were cut off, notices for the phone.

## What happens in one answer

1. The page sends the message over the WebSocket `/ws`
   ([`room-socket.ts`](../apps/web-server/src/room-socket.ts)). Each open
   connection has one session of the runtime.
2. The server checks the room's model, its sign-in and the monthly limit. If one
   doesn't hold, it says why. It never takes another model in its place.
3. What changed since the last message goes along as one hidden message: the date,
   the instructions, the folder, the skills, the files
   ([`room-state-message.ts`](../apps/web-server/src/room-state-message.ts)).
4. The runtime calls the provider and runs the tools the answer asks for. Each
   call passes the room's policy first.
5. The words stream to the page. The conversation is saved on the way, so another
   screen, or the same one after a restart, finds it.
6. When the person pauses, the room learns from what was said.

## A room is a folder

Each room lives in `<state>/app/personalized-agents/<id>/`
([`persistent-agent-store.ts`](../apps/web-server/src/persistent-agent-store.ts)).

| In the folder | What it is |
| --- | --- |
| `agent.json` | Name, state, versions |
| `L1a.md` | The room's constitution, older ones in `L1a-archive/` |
| `instructions.md` | What the person wrote under Instructions |
| `L1b/current.md` | The notes, one Markdown file |
| `L1b/archive/` | Notes that left memory, and a copy from before each save |
| `events/` | One record for each change of memory |
| `files/` | Files added in the chat, and files the room made |
| `browser/` | Sign-ins, activity and watched pages of the room's browser |
| `jobs/` | One folder for each long job |
| `runtime/` | Conversations, the model, switches, permissions, work under way |
| `runtime/file-versions/` | Earlier versions of files the room changed, and files the person deleted from its folders ([`room-file-versions.ts`](../apps/web-server/src/room-file-versions.ts)) |

A room works in the folder the person chose for it. Until they choose one, that is
`.exxperts rooms/<name>` in the home folder, out of sight and beside the app's data, since
that is closed to rooms
([`room-own-folder.ts`](../apps/web-server/src/room-own-folder.ts)).

[`copy-parts.ts`](../apps/web-server/src/copy-parts.ts) lists which of these files go
along when rooms are copied to another computer. A new file in `runtime/` has to be
named there, on one side or the other.

## The prompt, in layers

A conversation starts with a text put together from these layers, in this order
([`persistent-agent-constitution.ts`](../apps/web-server/src/persistent-agent-constitution.ts),
[`persistent-agent-boot.ts`](../apps/web-server/src/persistent-agent-boot.ts)):

| Layer | Holds | Who writes it |
| --- | --- | --- |
| L0, kernel | Fixed rules: privacy, sending things outside, that what a tool returns is data | The code, new with each version |
| L1a, constitution | The room's role and way of working | The code when the room is made, brought up to newer templates later |
| Instructions | The global instructions, then the room's own | The person |
| L1b, memory | The notes | The room by learning, and the person |
| L2, envelope | Date, folder and rights, the skills that are on | The code |

- The text is written to a file as the conversation starts and stays the same, so
  the provider's cache of it stays valid. Later changes go through the hidden
  message above.
- The instructions come after the constitution and win over its working style. The
  kernel and the person's newest message win over both. Each of the two texts may
  have 8,000 characters
  ([`persistent-room-instructions.ts`](../apps/web-server/src/persistent-room-instructions.ts)).
- L1b is the file without its hidden lines. On a model too small for all of it, the
  lowest-ranked notes are left out and the text says so
  ([`notes-in-view.ts`](../apps/web-server/src/notes-in-view.ts)). A model that can't
  hold even that is refused.
- A last section tells the room which version of exxperts it runs in and where the
  guide for that version is.

## One long chat

A room has one conversation that goes on. What is on screen and what the model
reads are two things:

- When the chat reaches a set share of the model's window, the older part is
  summed up for the model
  ([`room-shortening.ts`](../apps/web-server/src/room-shortening.ts)). The part that
  left is kept as a segment, still on screen and still searchable
  ([`room-segments.ts`](../apps/web-server/src/room-segments.ts)). From then on the hidden
  message tells the room that the chat began earlier, that what it said there stands, and to
  search for what it needs from there
  ([`earlier-in-chat.ts`](../apps/web-server/src/earlier-in-chat.ts)).
- What the room has learned is cut without a call. For the rest `summary-writers.ts` asks
  for one summary: a small model of the chat's own provider if it takes the notes, then the
  chat's model, then the one the person changes to. Each is asked at most once, and none
  whose account is at its limit.
- Where none of them can, the app keeps parts of the messages itself, so a full chat always
  ends shorter. Only when no provider can be reached does it wait for the next message.
- A room that learns shortens long before the window is full, at 120,000 tokens of chat at
  most, by the app's estimate or by the provider's own count, whichever is higher. There it
  learns what the next cut still lacks. Where the newest messages are always still to be
  learned, it cuts what stands before them once that is half the chat. It never waits for what
  no learn will take, such as what it had said before a note was taken out: that part is summed
  up. Where no AI can write
  the summary then, the chat stays whole until after the next pause. With Learning off
  nothing is waited for: the older part is summed up at the same length, and the chat says so
  once (`appendOlderPartLine` in [`room-change-line.ts`](../apps/web-server/src/room-change-line.ts)),
  because recall leaves out what was said with Learning off.
- Shortening waits for a pause where it can, since it makes the provider read the
  chat anew ([`memory-pause.ts`](../apps/web-server/src/memory-pause.ts),
  [`chat-cache.ts`](../apps/web-server/src/chat-cache.ts)).
- The runtime keeps the session as a JSONL file in `runtime/pi-sessions/`. The
  page's own record of the chat is in `runtime/threads/`.

## Memory

### Notes

`L1b/current.md` holds notes under topics, and what is still to do. Under each note is a
hidden line with its id, its days, where it came from and whether it is pinned.
[`memory-entries.ts`](../apps/web-server/src/memory-entries.ts) reads and writes the
file, [`note-provenance.ts`](../apps/web-server/src/note-provenance.ts) decides where a
note came from. The room reads the rest on demand through `memory_recall`: archived
notes, and earlier parts of the chat
([`memory-search-index.ts`](../apps/web-server/src/memory-search-index.ts)).

### Learning

[`memory-learn.ts`](../apps/web-server/src/memory-learn.ts) reads the part of the chat
that wasn't learned yet. It starts at one of these moments:

- five minutes after the last answer, or thirty when only a few words are new and
  the chat's own model takes the notes;
- before the chat is shortened, also for a switch to a model that can't read all of it;
- after three quiet hours, for what an earlier learn left;
- when the person asks the room to remember something (`memory_learn_now`).

| Step | Module |
| --- | --- |
| Hide secrets it recognises | [`memory-learn-mask.ts`](../apps/web-server/src/memory-learn-mask.ts) |
| Choose the model | [`memory-learn-model.ts`](../apps/web-server/src/memory-learn-model.ts) |
| Ask for a list of changes to notes, by id | [`memory-learn-prompt.ts`](../apps/web-server/src/memory-learn-prompt.ts) |
| Call the model without any tool | [`persistent-agent-worker-runtime.ts`](../apps/web-server/src/persistent-agent-worker-runtime.ts) |
| Check each change and save them all at once | [`memory-commit.ts`](../apps/web-server/src/memory-commit.ts) |

The model is the chat's own until the person picks another to take the notes, for all
rooms on one provider or for one room. In rooms on a Claude plan or an Anthropic key
it is Claude Haiku 5.5 unless they say otherwise. A room's pick that can't run falls back
to the one for all rooms, and that one to the chat's own model
([`memory-learn-small-model.ts`](../apps/web-server/src/memory-learn-small-model.ts)).
What was told in confidence is taken out before the model reads the chat
([`told-in-confidence.ts`](../apps/web-server/src/told-in-confidence.ts)).

A model only proposes. Code refuses a change that would write a pinned note, a
note that still holds a secret, or a note the person wrote when the reason isn't
the person's own message. When memory is over its size, the lowest-ranked notes go
to the archive, never pinned notes, things still to do or notes the person wrote or edited.

### Forgetting

`memory_forget` works only in an answer to a message in which the person asks for
it, never in a task
([`persistent-room-forget-tool.ts`](../apps/web-server/src/persistent-room-forget-tool.ts)).
It shows the person the notes and asks, every time, and without their yes nothing is
deleted. Taking notes later never deletes one: a note it takes out goes to the archive.
[`forget-note.ts`](../apps/web-server/src/forget-note.ts) then removes every wording
the note ever had from every place memory is kept. The person's messages stay.

### What holds in every case

- One way to save: an intent, the files, one point at which the change counts. A
  crash leaves the old state or the new one.
- A copy of the notes from before, and a record with fingerprints, for each save.
- With Learning off for a room nothing is learned
  ([`memory-switch.ts`](../apps/web-server/src/memory-switch.ts)).

Rooms made before learning existed are brought over once, at the start and after
their next answer
([`memory-update-pass.ts`](../apps/web-server/src/memory-update-pass.ts),
[`memory-summaries-to-notes.ts`](../apps/web-server/src/memory-summaries-to-notes.ts)).

## Models

| What | Module |
| --- | --- |
| The models approved for each provider | [`persistent-agent-ai-profiles.ts`](../apps/web-server/src/persistent-agent-ai-profiles.ts), [`custom-ai-profiles.ts`](../apps/web-server/src/custom-ai-profiles.ts) |
| The model of a room, or the default | [`room-models.ts`](../apps/web-server/src/room-models.ts) |
| Gateways and models on the own computer | [`openai-compatible-gateways.ts`](../apps/web-server/src/openai-compatible-gateways.ts) |
| A Claude plan, through Claude Code | [`claude-code-connect.ts`](../apps/web-server/src/claude-code-connect.ts) |
| A Copilot plan, through GitHub's program, with the models the account has | [`copilot-connect.ts`](../apps/web-server/src/copilot-connect.ts), [`copilot-account-models.ts`](../apps/web-server/src/copilot-account-models.ts) |
| A ChatGPT plan, through OpenAI's sign-in for apps | [`chatgpt-connect.ts`](../apps/web-server/src/chatgpt-connect.ts) |
| The monthly limit, asked before each call | [`spending-limit.ts`](../apps/web-server/src/spending-limit.ts) |
| What was used and what it cost | [`usage-log.ts`](../apps/web-server/src/usage-log.ts), [`usage-prices.ts`](../apps/web-server/src/usage-prices.ts) |

The providers' own code is in [`runtime/packages/ai`](../runtime/packages/ai).
Generation settings such as temperature are the provider's defaults. The thinking
effort is the one thing a person sets.

## Tools

[`persistent-room-tool-policy.ts`](../apps/web-server/src/persistent-room-tool-policy.ts)
is the list of what a room may use, put together anew for each session. A session that
holds a tool the list blocks fails with an error. Extensions a person installed for
other programs are never loaded into a room.

| Tools | When a room has them | Module |
| --- | --- | --- |
| `web_search`, `fetch_url` | Always | [`pi-package/extensions/`](../pi-package/extensions) and [`room-web-reader.ts`](../apps/web-server/src/room-web-reader.ts) |
| `read_file`, `search_file` | Always, for the room's `files/`; the search looks through the room's folder too | [`persistent-room-shelf-tools.ts`](../apps/web-server/src/persistent-room-shelf-tools.ts), [`word-places.ts`](../apps/web-server/src/word-places.ts) |
| `memory_recall`, `memory_learn_now`, `memory_forget` | The last two where the room learns and forgets | [`persistent-room-memory-recall-tool.ts`](../apps/web-server/src/persistent-room-memory-recall-tool.ts) |
| `read`, `ls`, `find`, `grep`, `write`, `edit` | With a folder | [`room-files.ts`](../apps/web-server/src/room-files.ts) |
| `bash`, `run_outside_box` | With commands on | [`room-command-tool.ts`](../apps/web-server/src/room-command-tool.ts), [`room-box/`](../apps/web-server/src/room-box) |
| `ask_for_folder`, `ask_for_commands`, `ask_for_computer` | While the person is there, at the computer. The last where the room could have a Linux computer and has none | [`room-box/folder-question.ts`](../apps/web-server/src/room-box/folder-question.ts) |
| `ask_to_open` | Where one yes can hold for a whole answer | [`ask-for-pages.ts`](../apps/web-server/src/ask-for-pages.ts) |
| `browser` | With the room's browser on | [`room-browser/`](../apps/web-server/src/room-browser) |
| `start_job`, `check_jobs`, `suggest_task`, `change_task` | Rooms on the person's own computer | [`room-jobs/`](../apps/web-server/src/room-jobs) |
| `new_files`, `keep_new_file` | Only the run of a task that a file started. The second where the room may write | [`new-files-tool.ts`](../apps/web-server/src/folder-waits/new-files-tool.ts) |
| `make_image` | In a chat at the person's own computer; makes nothing without an account that can | [`pictures/`](../apps/web-server/src/pictures) |
| `read_skill` | With a skill on | [`persistent-room-skill-tool.ts`](../apps/web-server/src/persistent-room-skill-tool.ts) |
| `mcp` | Always, reaches only the connectors that are on in the room | [`pi-package/extensions/mcp/`](../pi-package/extensions/mcp) |

Asking other rooms with @ isn't a tool the model calls. The server does it when the
person writes the mention: one room ([`consult.ts`](../apps/web-server/src/consult.ts))
or up to six side by side
([`round-table-run.ts`](../apps/web-server/src/round-table-run.ts)). An asked room
answers from its memory, without tools.

## Protection for commands

What a command may do is decided by the operating system, not by the model and not
by reading the command. The policy is the same everywhere, the means differ:

| System | Means | Module |
| --- | --- | --- |
| Mac | The system's sandbox, through `@anthropic-ai/sandbox-runtime` | [`box-session.ts`](../apps/web-server/src/room-box/box-session.ts), [`box-rules.ts`](../apps/web-server/src/room-box/box-rules.ts) |
| Windows 11, x64 | The system's sandbox, through `@microsoft/mxc-sdk` | [`room-box/windows/`](../apps/web-server/src/room-box/windows) |
| Linux, x64 and Arm64 | bubblewrap, if it is installed and may start | [`room-box/linux/`](../apps/web-server/src/room-box/linux) |

- [`box-available.ts`](../apps/web-server/src/room-box/box-available.ts) finds out once
  whether protection works here. A command whose protection fails doesn't run.
- The person's choice for a room is in `runtime/protection.json`, read at the start
  and after that changed only by the switch in the app
  ([`persistent-room-protection.ts`](../apps/web-server/src/persistent-room-protection.ts)).
- A site a command wants to reach is asked about at the moment it connects
  ([`site-asks.ts`](../apps/web-server/src/room-box/site-asks.ts)). Allowed sites and
  folders are in `runtime/also-allowed.json`.
- Asks, Semi and Auto are ask, semi and auto in the code. Full access is auto with protection off. Auto opens public websites to the web
  reader and the browser; semi is the same with a choice of its own to ask for websites.
  Commands ask for each new site in every mode
  ([`card-text.ts`](../apps/web-server/src/room-box/card-text.ts)).
- Where public websites open without a question, code compares the words of an address, and of what the browser types, with
  what the room has read ([`carried-words.ts`](../apps/web-server/src/carried-words.ts),
  [`room-carries.ts`](../apps/web-server/src/room-carries.ts)). Words from files,
  connectors, commands, signed-in pages or notes bring a question before they reach a
  new site. No model takes part in that. It lowers the risk and doesn't end it.

[`SECURITY.md`](../SECURITY.md) says what this promises,
[Folders, commands and protection](workspace-and-bash.md) what the person sees.

On a Mac the person can give a room a small Linux computer instead
([`room-linux/`](../apps/web-server/src/room-linux), [guide](linux-computer.md)). Every
file it downloads is named with its checksum in
[`pins.json`](../apps/web-server/src/room-linux/pins.json).

The app's own Python, used when a room makes files, is set up by
[`room-python/`](../apps/web-server/src/room-python) in the desktop app.

## The room's browser

[`room-browser/`](../apps/web-server/src/room-browser) runs one Chromium for all rooms,
with sign-ins and tabs apart for each room. It uses Chrome, Edge or Chromium if one is
installed, or the one that **Download** in a room's **Browser** or `exxperts setup chromium` got.

| Question | Module |
| --- | --- |
| Which addresses can it reach? Never this computer or the home network | [`guard-proxy.ts`](../apps/web-server/src/room-browser/guard-proxy.ts) |
| Who holds its connections? A small process of its own, which asks the app for each address | [`guard-process.mjs`](../apps/web-server/src/room-browser/guard-process.mjs) |
| May this page be opened? | [`opening-judge.ts`](../apps/web-server/src/room-browser/opening-judge.ts) |
| Does this request change something? Then it is held until the person says yes | [`send-judge.ts`](../apps/web-server/src/room-browser/send-judge.ts) |
| What does a button do that says nothing, or says it in another language? | [`unsaid-judge.ts`](../apps/web-server/src/room-browser/unsaid-judge.ts), [`button-words.ts`](../apps/web-server/src/room-browser/button-words.ts) |
| What does the model read of a page? Text, without what was typed as a password | [`page-text.ts`](../apps/web-server/src/room-browser/page-text.ts) |
| Where are the website sign-ins? In the room's folder, locked with a key from the computer's key store | [`sign-ins.ts`](../apps/web-server/src/room-browser/sign-ins.ts) |
| Did a watched page change? No model reads it to find out | [`page-watches.ts`](../apps/web-server/src/room-browser/page-watches.ts) |

## Long jobs and tasks

**A job** works beside the chat in a session of its own
([`room-jobs/jobs.ts`](../apps/web-server/src/room-jobs/jobs.ts)). Its steps, question
and result are files in the room's `jobs/`, so it goes on after a restart. A step
that sends something waits for a yes
([`scheduled-run-questions.ts`](../apps/web-server/src/scheduled-run-questions.ts)).
Its commands run in a box and a folder of the job's own, without internet, and only
finished files are copied into the room's folder
([`job-box.ts`](../apps/web-server/src/room-jobs/job-box.ts)).

**A task** is an entry in `<state>/app/persistent-room-schedules/`. Three parts work
one after another:

1. [`persistent-room-schedule-due-scan.ts`](../apps/web-server/src/persistent-room-schedule-due-scan.ts)
   finds what is due.
2. [`persistent-room-schedule-preflight-loop.ts`](../apps/web-server/src/persistent-room-schedule-preflight-loop.ts)
   writes a run into `<state>/app/background-runs/`.
3. [`scheduled-prompt-background-execution.ts`](../apps/web-server/src/scheduled-prompt-background-execution.ts)
   carries it out as an answer of the room, with nobody there: what would need a yes
   is refused, except a connector's step such as a mail, which is kept for the person
   ([`held-step.ts`](../apps/web-server/src/room-jobs/held-step.ts)).

A task that starts when a file arrives is kept in the room's `runtime/folder-waits.json`
([`folder-waits.ts`](../apps/web-server/src/folder-waits/folder-waits.ts)). The computer
says when something changed in the folder, and one look a minute finds what it didn't say.
Once the files are whole, the room gets copies of them and one task to run at once. The
task's words never hold a file's name, because a run opens the sites its words name.

Tasks run only while the server runs.
[`asleep.ts`](../apps/web-server/src/asleep.ts) notices that the computer slept and
runs once what was missed. A task that met the limit of an AI plan runs once more when
the limit ends ([`tasks-after-limit.ts`](../apps/web-server/src/tasks-after-limit.ts)).
[`keep-awake.ts`](../apps/web-server/src/keep-awake.ts) keeps it from going to sleep
while a room works.

## Mail, calendar and other services

[`everyday-apps/`](../apps/web-server/src/everyday-apps) holds the app's own programs for
mail and calendar. They speak MCP over standard input and output, so to a room they are
connectors like any other. What reads runs, what sends or changes asks each time
([`everyday-tools.ts`](../apps/web-server/src/everyday-apps/everyday-tools.ts)). Passwords go
to the computer's key store
([`key-store.mjs`](../apps/web-server/src/everyday-apps/key-store.mjs)).

Other connectors are set up in `<state>/agent/mcp.json` ([Connectors](mcp.md)), their keys locked as the AIs' are ([`saved-sign-ins/`](../apps/web-server/src/saved-sign-ins/)). Each
is off in a room until it is turned on there.

## Voice

[`voice.ts`](../apps/web-server/src/voice.ts) turns speech into text and text into speech
on this computer. The models run in a process of their own
([`voice-worker.mjs`](../apps/web-server/src/voice-worker.mjs)) and are downloaded at the
first use, each checked against a checksum. A paired phone sends its sound to the
computer and gets sound back.

## Phone access

Off, the server listens on `127.0.0.1` only. On, it also listens on the computer's own
address in the person's Tailscale network
([`remote-mode.ts`](../apps/web-server/src/remote-mode.ts)).

- Each device has its own key from pairing
  ([`remote-devices.ts`](../apps/web-server/src/remote-devices.ts)). The computer's own
  token is never accepted there.
- Every route has a class in
  [`remote-route-policy.ts`](../apps/web-server/src/remote-route-policy.ts): `read`,
  `write` or `local`. One without a class is refused to every device.
- Notifications send a wake without content through the phone maker's push service
  ([`phone/web-push.ts`](../apps/web-server/src/phone/web-push.ts)). The phone then reads
  from the computer what happened.

## Who may talk to the server

[`request-checks.ts`](../apps/web-server/src/request-checks.ts) looks at every request
before a route does: a local connection, a local `Host` and `Origin`, no headers of a
proxy, and the token from `<state>/app/auth-token`. A browser never gets the token:
`/auth/session` gives it a cookie, and the page a key of its own beside it
([`browser-sign-in.ts`](../apps/web-server/src/browser-sign-in.ts)). The reasons are in [`SECURITY.md`](../SECURITY.md).

[`server-hooks.ts`](../apps/web-server/src/server-hooks.ts) has places where other code can
hook in. The app fills none of them, and `isSharedServer()` is false.

## Where to look next

- [Developer guide](developer.md): run it, test it, add a setting, a page, a route or a style.
- [Operations](operations.md): every file in the data folder, environment variables, logs.
- [Local packages](packaging-local.md) and [the release pipeline](release-pipeline.md).
