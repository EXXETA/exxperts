# How exxperts works

> Read this after the [README](../README.md) to understand what the
> product actually is and how its pieces fit. For contributor setup and
> commands, see the [developer guide](developer.md).

## The product in one paragraph

exxperts is a local-first platform for **persistent AI colleagues**. Rooms
are where you work with them, and they replace traditional chats: a room is
a durable place where you set up the tools, folders, connections, and skills
for your interactions, and the *exxpert* living in it is the colleague you
talk to, with its own identity and durable memory you can see and edit.
You work with it over weeks, not sessions. The core of the product is
not chat; it is the **memory engine**: a room that learns by itself from
the chat, shows each change it makes in the chat, with Undo, forgets on request,
and keeps its notes in a file the agent boots from next time. Chat
orbits the memory engine, not the other way around.

The app runs on your machine, and for each answer your AI provider
receives the chat, the room's memory and whatever the room reads or its
tools bring back. The web
server binds to localhost
only (with an off-by-default remote mode for your own paired devices
over your private tunnel, see `SECURITY.md`), state lives in exxperts' data
folder (`~/.exxperts/`, unless you use another profile or moved it), and every change to memory
shows in the room's History.

## Lineage

The engine inside exxperts is a hard fork of the open-source
[Pi](https://github.com/earendil-works/pi) coding agent (v0.70.5, MIT).
The fork lives in `runtime/` as `@exxeta/exxperts-*` workspace packages
and provides sessions, model providers, tools, and extensions. The
product layer (persistent rooms, the memory engine, the web app) is
built on top in `apps/` and `pi-package/`.

## Surfaces

| Surface | Command | What it is |
| --- | --- | --- |
| Desktop app | open the app | The product: persistent rooms with the full memory lifecycle, in its own window. |
| Web app | `exxperts` | The same app in your browser, for Linux, Intel Macs, or a terminal install on Mac or Windows. |

## Anatomy of a room: the prompt layers

A room's system prompt is assembled from four code-owned layers plus the
user's optional instructions (in `apps/web-server/src/persistent-agent-constitution.ts` and
`persistent-agent-boot.ts`),
ordered deliberately: primacy for identity, recency for runtime state.

| Layer | Content | Ownership | Updates |
| --- | --- | --- | --- |
| **L0**, platform kernel | Identity, privacy, style rules | Code | Auto-ships with every release |
| **L1a**, constitution | Per-agent charter and mode preset, versioned | Scaffolded at creation | Brought up to a new template when the room opens; the old one is kept in `L1a-archive/`, and one not written from the template is left as it is |
| **Instructions** | The user's standing guidance: the global instructions (`~/.exxperts/app/instructions.md`, on in each room unless switched off there), then this room's own (`instructions.md`) | **User-owned, edited directly** | Settings → Instructions and Room settings → General; absent until written |
| **L1b**, durable memory | The agent's long-term memory file | **Visible and editable by the user** | Learned from the chat, each change shown with Undo; edited by the user on the Memory tab |
| **L2**, runtime envelope | Session metadata, workspace grants | Code | Auto-ships; read last |

Instructions are what a person would otherwise repeat at the start of
every conversation: how to answer, what to prefer, what to avoid. They
sit between the constitution and the memory and outrank the
constitution's working-style preset; the kernel's rules and the user's
latest message still come first. Against the room's memory the line is
drawn by kind: where a note disagrees with the instructions about how to
work (language, format, style, when to ask), the instructions apply, and
memory still decides what is true. A room without instructions boots
exactly as it did before the layer existed. An edit reaches every open
web conversation of the room on its next message: the conversation's
frozen boot prompt keeps the text it started with, its thread record
remembers which text that was, and a per-turn section carries the
current text whenever the file differs from that record. Room settings
refuses a text over 8,000 characters, and the layer is counted under the
constitution's share of the boot budget.

The global instructions are the same kind of text, written once in
Settings → Instructions and followed by every room before its own: the
working style a person would otherwise repeat in every room. Each room
has one switch for them, on by default, in its Room settings →
General, under Instructions, where the global text is also shown read-only; a room
switched off follows only its own text. Where the global instructions
and a room's own disagree, the room's own apply, and the prompt says so
in one sentence. Both texts are one layer in the prompt, each with its
own 8,000-character cap, both counted under the constitution's share. A
global edit, a room edit or a flip of the switch reaches every open
web conversation the same way: on its next message, told what changed. Each
data profile carries its own global text.

L1b is the layer that grows. L0, L1a, instructions, and L2 are kept
deliberately lean so a fresh room starts with a small prompt and the
memory budget belongs to actual memory.

## L1b: the memory file

Each room owns one Markdown file (`L1b/current.md`), readable by you. Its
**notes** are grouped by topic, beside the **open items**, the list the
person asked for. Every note carries a hidden line with its id, the days
it was saved and learned, where it came from (the chat, a file, a web
page, an email, a tool, or the person), and whether it is pinned; the
room reads the notes without that line.

Notes that leave memory go to the archive beside the file
(`L1b/archive/entries.md`), each with the reason it left; the room can
read its archive on demand.

## How memory changes

Memory changes in four ways, and every change shows in the room's
History. A note added, changed, moved, pinned or archived has its own
Undo there; a note forgotten in the chat has its Undo on the chat's line,
and a note deleted for good has none. The person-facing walkthrough is [`memory.md`](memory.md).

### Learning from the chat

The room learns by itself (`apps/web-server/src/memory-learn.ts`), behind
its answers: as the person pauses, about five minutes after the last
answer (`memory-pause.ts`); when a long chat reaches the point where what
the model reads is shortened; after three quiet hours; and when the chat
model asks for it because the person asked it to remember something. A
learn reads the chat not yet learned, with secrets masked
(`memory-learn-mask.ts`), in parts, each beside the notes closest to it.
It runs on the conversation's own chat model, in an isolated worker with
no tools, and the model returns a short list of operations against notes
named by id: add, change, mark done, remove (`memory-learn-prompt.ts`).
Code applies them with its own checks: a learn never writes a pinned
note, changes a note the person wrote only on that person's own
messages, refuses a note that still holds a secret, and moves the
lowest-ranked notes to the archive when memory would go over its budget,
never a pinned note, an open item or a note the person wrote or edited.
Notes marked lasting (a rule, a preference, a contact) are among the
last to leave. One save per learn, then one line in the chat saying what
changed, which leads to that learn in History, with Undo for each note
and for the whole learn. A journal of finished parts lets a learn cut
short go on from the next part without paying for a part twice.

### Forgetting in the chat

When the person asks in the chat to forget something, the room deletes
the notes that say it during its answer, with no question first
(`persistent-room-forget-tool.ts`). Code, never the model, decides
whether it may: only in an answer to a message the person typed, asking
for it in that message, never in a scheduled run. The delete takes every
wording the note ever had out of every place the room keeps for memory
(`forget-note.ts`) and leaves one History row with who and when, never
the words. The line under the answer keeps the words for its Undo. The
chat itself keeps the person's messages. The answers and the room's
reads from before the forget are never learned again, and the learn's
call is told to keep nothing the ask named from the person's messages
above it. The other way round holds too: deleting a
message, or the whole conversation, never deletes a note.

### By hand

On the Memory tab the person adds, edits, pins, archives, brings back and
deletes notes; each change is saved at once and shows in History.

### The one-time update of an older room

At the app's first start, a room made before learning existed has its
earlier conversations become the earlier part of its one chat
(`memory-update-pass.ts`), where they stay searchable. Behind the first
answer to the person's message there, on the model that answered
(`memory-summaries-to-notes.ts`), its saved summaries become notes, and
its other notes are rewritten in the same short form, except those the
person added, edited or pinned, and open items. What the
notes leave out of a summary goes to the archive, and the chat line says
so. What the room still read of the chat that was open, and the summary
it had shortened the rest to, are learned too, unless the person moved
the Learning switch first.

### Safety rails

- Learning calls are isolated and **tool-less**: they read text and
  return a list of changes; only code writes memory.
- Every save archives the prior L1b (copy-on-write) and records an event
  with SHA-256 fingerprints, so history is reconstructable.
- With the room's Learning switch off, nothing is learned.

## Models and providers

Each signed-in provider (Claude, ChatGPT Plus/Pro, an OpenAI-compatible
gateway, or another provider added in AI models) brings its approved
models. Every room has a model in **Room settings, General**: new
conversations start on it. A conversation that is already open keeps the
model shown under its message box: that model answers there and makes the
room's notes, and a scheduled task that runs in that conversation uses it
too. A room without its
own model follows the **Default models** in AI models. A conversation keeps the model it started
on until you switch it in the model panel under the message box. A model
too small even for a new chat of the room can't be picked. The model is checked at call time, so a room cannot
silently run on a model that is not approved. Setup is described in
[`provider-setup.md`](provider-setup.md).

## Tools and the workspace

Rooms get tools through a per-room policy rather than a global grant:

- **Workspace**: the room works in a folder you choose and the folders you
  allow. Its Read, List, Find, Search, Write and Edit tools stay in those
  folders, and can read the skills that are on in the room: the folder is
  re-verified against its fingerprint on every use (a swapped or redirected
  folder is refused), common secret and key files stay closed to them, and
  Search runs on ripgrep with a guarded built-in fallback. In a room without
  protection on Auto they reach any file you can reach without asking, key
  files included; exxperts' own data stays closed to them, and they change
  nothing in a folder set to **Can read**. With **Can change files** off, the
  room can only read while its protection is on
  ([`workspace-and-bash.md`](workspace-and-bash.md)).
- **Commands**: on a Mac and on Windows 11, a room's commands run inside its
  protection: they change files only in the room's folders, can't read your
  other files or keys, and reach a website only after your yes, except
  Python's package site, or, on Auto, public websites without it. A new room with a folder starts with commands
  on, running without asking; the chip under the message box (inside it on a
  phone) switches between Ask, Semi and Auto. Only you can turn a room's
  protection off, at the computer. Where protection isn't available, commands
  start off and ask before each one unless you choose otherwise.
- **`fetch_url`**: HTTP fetching with SSRF defenses (private-range and
  redirect protection). It asks before it opens an address you didn't give
  the room, unless it is a search result, on a site you named or already
  allowed in that answer, or on a site listed for the room, or the room is on
  Auto, where it opens any public address.
- **Web search**: built in. Rooms signed in with a Claude or ChatGPT plan
  search through that provider unless you switch that off. Other rooms use the app's own search:
  DuckDuckGo, or your own SearXNG if you choose it (DuckDuckGo stands in when SearXNG doesn't answer),
  or none if you switch it off. A gateway model you marked for web search
  can also search through its gateway. Local SearXNG is the reliable path for heavy use or networks where DuckDuckGo blocks automated queries ([`web-search.md`](web-search.md)).
- **Files**: documents you add in the chat and outputs a room produced, shown
  as cards beside the chat and opened in a sandboxed file viewer; files that earlier visual specialists
  made stay there as ordinary files, marked as made by the room. PDFs
  and Word documents are read through an isolated parser, with page
  counts noted and offset/limit paging like any text file; a scanned
  PDF with no text layer is called out honestly instead of returning
  nothing. The room reads an `.xlsx` added to Files as a table
  (the legacy `.xls` format stays refused).
- **`read_skill`**: rooms read the skills enabled for them through this
  tool; skills are the sanctioned way to give rooms new instructions
  (extensions never load in rooms). The library lists skills from the
  exxperts store and from the cross-tool `~/.agents/skills` directory
  shared with other agent tools (read-only on our side); wherever a
  skill lives, a room only uses it after you enable it there, and an
  edited skill is used as it now is. A skill in `~/.agents/skills` whose
  `SKILL.md` is a link is used only when the link leads to another file
  named `SKILL.md` outside the rooms' folders and their **Also allowed**
  folders; otherwise its page says to replace the link with a copy of that
  file.
  A skill that is on in a room can run its scripts there where the room's
  commands are on, and typing `/` in the message box lists the skills on in
  the room. The room's Skills page turns every switchable skill on or off at
  once with **Enable all** and **Disable all**, acting on the whole list. A
  skill added from a repository's branch or tag can be updated:
  exxperts looks for a new version by itself as you open Settings → Skills
  (at most once an hour) and once a day, and **Check now** looks at once;
  **Update** or **Update all** installs it, scripts included. One added
  before 0.16.1 must be added again first; one fixed to a commit doesn't
  update. The files change at once, so an answer that is running can
  already run the new scripts; rooms where it's on read the new
  version from their next message. **Update automatically**, off until
  you switch it on, does this by itself for a new version a check
  first saw at least 12 hours before, but not for one with hidden
  characters or a skill you changed on this computer.
- **Consult**: a room can ask another room a question via @-mention in
  chat; the consulted room answers read-only from its own memory and
  the newest part of the chat it was asked in, which goes to the
  consulted room's model, even at another provider.
- **MCP**: external MCP connectors ([`mcp.md`](mcp.md)).
- **Schedules**: recurring background prompts with preflight checks
  and run history.

Tool permissions are checked and explained per call, and the folder
fence is enforced: a tool that is supposed to be blocked fails the
session loudly instead of slipping through. On a Mac and on Windows 11,
the operating system holds a room's commands to its folders, the
sites you allowed and Python's package site; what that covers and what it doesn't is in
[`workspace-and-bash.md`](workspace-and-bash.md).

Where your file goes: when you attach a file to a room, it is stored
on your machine under that room's own folder. The room can read it,
and what it reads goes to the room's AI provider with the chat. Files you attach show up in the
room's Files panel, where you can download, rename or delete them.

## Security posture

- The web server binds to `127.0.0.1` only (no LAN exposure; remote
  mode, off by default, additionally serves your own paired devices
  over your private tunnel),
  validates Host/Origin headers against DNS rebinding, and requires a
  client auth token on API and WebSocket requests (see `SECURITY.md`).
- Durable memory has no hidden write path: a learn, a forget and a hand
  edit each write through one save with a fingerprint check, and each
  shows in History. Learning is off while the room's Learning switch is
  off.
- State directories are created with restrictive modes under
  `~/.exxperts/`.
- On a Mac and on Windows 11, a room's commands run inside its
  protection, which only you can turn off, per room, at the computer; if
  it fails, commands don't run
  ([`workspace-and-bash.md`](workspace-and-bash.md)).

## Where state lives

| Path | Purpose |
| --- | --- |
| `~/.exxperts/app/personalized-agents/<id>/` | Each room: L1b memory, archives, event records, threads |
| `~/.exxperts/app/persistent-room-schedules/`, `background-runs/` | Schedules and their run history |
| `~/.exxperts/app/usage.jsonl` | Token/cost usage log |
| `~/.exxperts/app/web-search.json`, `searxng/` | Web-search configuration |
| `~/.exxperts/agent/` | Embedded runtime state: provider auth, model registry |
