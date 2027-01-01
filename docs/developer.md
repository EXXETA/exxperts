# Developer guide

> For whoever changes the code of exxperts from a clone. How the parts fit together
> is in [How exxperts works](how-exxperts-works.md), and how a change gets into
> `main` is in [`CONTRIBUTING.md`](../CONTRIBUTING.md).

## Set up and run

For development you need Node.js 24 with npm. The app itself runs from 20.19. On Windows, clone with
`git clone -c core.longpaths=true -c core.autocrlf=false` into a folder your user owns.

```bash
git clone https://github.com/EXXETA/exxperts.git
cd exxperts
npm ci
npm run dev
```

The first start builds once, about a minute. Then the page opens at `http://localhost:5173`,
signed in. `Ctrl+C` stops it. Good to know:

- **Your real rooms aren't touched.** It keeps rooms of its own in `.exxperts-cache/data`, so you
  connect an AI there once. Another folder: `EXXPERTS_DEV_DATA_DIR=/tmp/try npm run dev`.
- It uses the ports 8787 and 5173. If your own exxperts has one of them, quit it first.
- Some things belong to your computer, so your real exxperts uses them too: the skills in
  `~/.agents/skills`, the connectors in `~/.config/mcp/mcp.json` and the sign-in of Claude Code.
  A connector from that file that you delete here is gone everywhere.
- `npm run dev -- --no-open` opens no browser and prints a link instead. It signs you in once,
  within ten minutes.
- The logs are `.exxperts-cache/web-server.log` and `.exxperts-cache/web-ui.log`.
- `npm ci` also downloads a browser of about 150 MB, which only the checks use.
  `EXXETA_SKIP_BROWSER_INSTALL=1` leaves it out.

### The way of a change

| Step | How |
| --- | --- |
| See it | `npm run dev` |
| Build the page and the runtime | `npm run build`, about a minute |
| Types, the repository's rules, unused code | `npm run check`, two to three minutes. It needs the internet |
| The checks near it | `npm run smokes -- <a word of their names>`. [Which are near](testing.md#which-checks-are-near) |
| What people rely on most | `npm test`, five to ten minutes. GitHub runs it for each pull request |

### After a change

| Changed | What to do |
| --- | --- |
| `apps/web-ui/src` | Nothing, Vite shows it at once |
| `apps/web-server/src`, `pi-package` | Nothing, the server starts again by itself |
| `runtime/packages/*/src` | `cd runtime && npm run build`, then start again |
| The page as smokes and `exxperts` see it | `npm run build`, since both read `apps/web-ui/dist` |

An `exxperts` installed on your computer never runs your branch. To try the branch as
a person gets it, make a package: [Local packages](packaging-local.md).

`node scripts/check-install.mjs` checks the install and what is optional.

## The repository

| Folder | What is in it |
| --- | --- |
| [`apps/web-server/`](../apps/web-server) | The server. Tests that start it are in `scripts/` there |
| [`apps/web-ui/`](../apps/web-ui) | The page: React and Vite |
| [`apps/desktop/`](../apps/desktop) | The desktop app. Not an npm workspace, it has its own lockfile and [README](../apps/desktop/README.md) |
| [`apps/document-tools/`](../apps/document-tools) | The packages with which rooms make Word, Excel and PowerPoint files |
| [`pi-package/`](../pi-package) | Extensions for sessions, and the paths of the data folder |
| [`runtime/`](../runtime) | The fork of Pi, with tests of its own (`cd runtime && npm test`) |
| [`bin/`](../bin) | The `exxperts` command. `bin/lib/` is shared with the desktop app |
| [`scripts/`](../scripts) | Development, packaging, checks |
| [`docs/`](.) | The guide, and these pages |

Names that say `exxeta` or `EXXETA_` are older and still in use, some of them by people's
own settings. Keep them.

### Where new things go

| You add | Put it |
| --- | --- |
| A part of a screen | Into a file of its own in [`components/`](../apps/web-ui/src/components), in the folder of its area if there is one. `App.tsx` only gets a line that shows it |
| A call to the server | Into the area's `*-api.ts` in [`apps/web-ui/src`](../apps/web-ui/src) |
| A route | Into the area's `*-routes.ts` in [`apps/web-server/src`](../apps/web-server/src), and its class into `remote-route-policy.ts` |
| A tool of a room | Into a `*-tool.ts` or `*-tools.ts` there, and its right into `persistent-room-tool-policy.ts` |
| Something both the server and the page need | Into a small module of the server without Node code |
| A check | Into the one that covers the area already. Else `<area>-<what it guards>-smoke.ts`, with `-ui` if it opens a page |
| A reason somebody has to know | Into the name, else into a check, else on a page here |

## Conventions worth knowing

- Paths in the data folder come from
  [`product-state-paths.ts`](../pi-package/product-state-paths.ts), never from the home
  folder directly. Profiles and `EXXPERTS_DATA_DIR` depend on it.
- State files are written with `writeFileAtomic` from the runtime, so a crash leaves the
  old file or the new one.
- Anything the server keeps in memory is named in
  [`restart-holders-list.ts`](../apps/web-server/scripts/restart-holders-list.ts) with what
  a restart does to it. `restart-holders-smoke.ts` finds what is missing.
- What a room may use is decided in
  [`persistent-room-tool-policy.ts`](../apps/web-server/src/persistent-room-tool-policy.ts),
  what a phone may do in
  [`remote-route-policy.ts`](../apps/web-server/src/remote-route-policy.ts). A change there
  is a change of the promises in [`SECURITY.md`](../SECURITY.md).
- The page imports small modules of the server that have no Node code in them, and the
  server a few of the page. The latter are listed under `files` in the root
  [`package.json`](../package.json), or the package lacks them.

## Add a route

1. Put it into the `*-routes.ts` it belongs to, or make a new one. A module registers its
   routes while it loads, so import it in
   [`index.ts`](../apps/web-server/src/index.ts). The order there is the order of the routes.
2. Give it a class in
   [`remote-route-policy.ts`](../apps/web-server/src/remote-route-policy.ts): `read` for any
   paired device, `write` for one with full access, `local` for the computer only. Without
   a class every device is refused, and `remote-capability-smoke.ts` fails.
3. On the page call it through `apiFetch` in [`api.ts`](../apps/web-ui/src/api.ts).

## Add a setting

**Where it is kept.** For all rooms: a file of its own in `<state>/app/`, such as
[`keep-awake.ts`](../apps/web-server/src/keep-awake.ts) has. For one room: a file in the
room's `runtime/`, such as
[`memory-switch.ts`](../apps/web-server/src/memory-switch.ts) has. A room's file is also named in
[`copy-parts.ts`](../apps/web-server/src/copy-parts.ts): does it go along to another
computer or stay? `copy-rooms-smoke.ts` checks the list. A file that is missing or can't be
read means the safe choice.

**Its routes.** Usually a `GET` that is `read` and a `PUT` that is `local`.

**Its row.** Rows are a `settings-row` with a label, one line under it and the control.
[`keep-awake.tsx`](../apps/web-ui/src/components/keep-awake.tsx) is a short example. The row goes
into the page it belongs to:

| Window | Pages | Where |
| --- | --- | --- |
| Settings | The `sections` of `SettingsOverlay` | [`App.tsx`](../apps/web-ui/src/App.tsx) |
| Room settings | `PANES`, and one `Room…Section.tsx` for each part | [`RoomSettingsModal.tsx`](../apps/web-ui/src/components/RoomSettingsModal.tsx) |

**Its words in the guide.** The page that explains it, and
[`settings.md`](settings.md).

## Add a page

**A page in Settings.** Add its id to `SettingsSection` and give it an icon in `ICONS`, both in
[`settings-overlay.tsx`](../apps/web-ui/src/components/settings-overlay.tsx). `GENERAL` there puts it
as a part on the page General, `UNDER` behind a row of another page. Then add it to
`sections` in `App.tsx`, with a `PaneHeader` on top. Leave it out where it can't work: on a
phone, on a system without it.

**A page in Room settings.** Add it to `SettingsPane` and `PANES` in `RoomSettingsModal.tsx`.

**A screen of its own.** Add it to `AppRoute`, `PAGE_ADDRESS` and `PAGE_BY_NAME` in
[`app-route.ts`](../apps/web-ui/src/app-route.ts), then show it in `App.tsx`. The address is
in the hash, so Back, Forward and a reload work.

## Add an AI model

For a model of a provider the app already knows:

1. `npm run generate-models --workspace @exxeta/exxperts-ai` reads the providers' lists anew. With
   `-- --keep-committed=<provider>,<provider>` at the end, the rows of those providers stay.
2. Look at the new rows in
   [`models.generated.ts`](../runtime/packages/ai/src/models.generated.ts). Don't write one by
   hand.
3. For a ChatGPT or Claude plan or an Anthropic key, approve it in
   [`persistent-agent-ai-profiles.ts`](../apps/web-server/src/persistent-agent-ai-profiles.ts).
   The first in a list is the default. Rooms keep the ids they started with, so never rename one.
4. Give it its name on screen in [`ai-models.ts`](../apps/web-server/src/ai-models.ts).
5. `npm run build`, then `npm run smokes -- model`, then one answer with a real account.

## Add or change a style

- [`styles.css`](../apps/web-ui/src/styles.css) only lists the files in
  [`styles/`](../apps/web-ui/src/styles), in the order in which they win over each other. A rule
  goes into the file of its area. A new file needs a line in the list at its place in name
  order.
- Colours are variables in
  [`01-base.css`](../apps/web-ui/src/styles/01-base.css), once for dark and once for light. Use
  them and write no colour of your own.
- A colour changed there, or the ground and the cards in
  [`60-calm.css`](../apps/web-ui/src/styles/60-calm.css), also changes in
  [`shell-page.ts`](../apps/desktop/src/shell-page.ts), for the windows the desktop app draws.
  `node --test --import tsx apps/desktop/scripts/shell-page.test.mjs` says when it doesn't.
- Look at the result in light and dark, at the width of a phone and with the keyboard.
- What moves, comes late or opens: [The page](the-page.md).

## Words on the screen

The English words stand in the code where they are used, and those used in more than one
place have a module:

| Words | Where |
| --- | --- |
| Memory, Room settings, All changes | [`memory-surface-copy.ts`](../apps/web-ui/src/memory-surface-copy.ts) |
| Commands, folders, websites, protection | [`room-box/card-text.ts`](../apps/web-server/src/room-box/card-text.ts) |
| Why an answer failed | [`turn-failure-line.ts`](../apps/web-ui/src/turn-failure-line.ts) |
| Mail and calendar | [`everyday-apps/card-words.ts`](../apps/web-server/src/everyday-apps/card-words.ts), [`service-words.ts`](../apps/web-server/src/everyday-apps/service-words.ts) |
| Other parts | Files ending in `-words.ts` or `-copy.ts` |
| The desktop app | [`apps/desktop/src/`](../apps/desktop/src) |
| The terminal | [`bin/`](../bin), [`scripts/check-install.mjs`](../scripts/check-install.mjs) |
| What a room is told about itself | [`persistent-agent-constitution.ts`](../apps/web-server/src/persistent-agent-constitution.ts) |

Write a label as one plain string in the code. The guide's check reads the sources and
doesn't find a label put together from pieces.

### The other languages

The page can speak English, German, French, Spanish and Italian. This is being built: the
translations are there, but most screens still say their texts in plain English. Nobody sees
a choice yet. To try it, run `localStorage["exxperts.languages"] = "try"` in the browser's
console and reload; **Language** then stands in Settings, General.

The English text is the key. [`words.ts`](../apps/web-ui/src/words.ts) has the functions:

| Write | For |
| --- | --- |
| `t("Your name")`, `t("Uses your AI up to {n} times a day.", { n })` | A text of this file |
| `plural(count, "{n} room\|{n} rooms")` | A text with a count, one whole sentence each |
| `tAs("Put back", "done")` | A text whose English means two things. Its translation is kept as `Put back [done]` |
| `withParts("Press {key} now", { key: <b>K</b> })` | A sentence with an element inside it ([`words-with-parts.tsx`](../apps/web-ui/src/words-with-parts.tsx)) |
| `listOf(names)` | Names in a row, with the language's own "and" |
| `said(line)` | A line that comes ready in English, from the server or a shared module. Say it where it is drawn, never where it is kept or compared |
| `asItCame(words)` | The English of a said line, for code that has to know which one it is |

The other languages stand in [`words/`](../apps/web-ui/src/words), one file per area, each
text with its four translations below the English one. A page loads only the language it
speaks. German says "du", French "vous", Spanish "tú", Italian "tu".

- Translate what a person sees. What an AI reads, what is kept in a file and what the
  server sends stays English.
- Write whole sentences. Pieces put together in English order are wrong in other languages.
- Days, times and numbers go through [`clock.ts`](../apps/web-ui/src/clock.ts) and
  [`person-locale.ts`](../apps/web-ui/src/person-locale.ts).
- Other languages need up to half as much room again. `languages-ui-smoke.ts` finds words
  that are cut or push a line apart, on a computer and on a phone.

```bash
node --test scripts/words.test.mjs
```

It fails when a text has no translation, a translation loses a value, a translation is no
longer used, or a file that uses `t()` still shows a text without it. The last two wait until
every screen is moved. A text that nobody reads gets `// not shown` at the end of its line.

The other screens are moved by a script, which can run again after others have worked on them:

```bash
node scripts/move-words.mjs                       # what it would do, and what needs a person
node scripts/move-words.mjs --write usage         # does it, in files with "usage" in their path
node scripts/move-words.mjs --left .exxperts-cache/missing.json   # the texts that have no translation yet
```

## The guide and its check

Pages in `docs/` whose first line is `<!-- guide -->` are for people who use the app, and
for the rooms that are asked about it. [Writing the guide](writing-the-guide.md) has the rules.

```bash
node --test scripts/guide.test.mjs
```

It fails when a button named on a page is no longer on any screen, a link leads nowhere, or
a command or environment variable in `docs/` doesn't exist. A change a person can see
changes its page in the same pull request.

## Checks

What runs when, how to write a check that stays green, and what fools people:
[Testing](testing.md).

## Looking inside

| To see | Do |
| --- | --- |
| What the server does | `LOG_LEVEL=debug` |
| The prompt a room got | `runtime/pi-sessions/<id>.boot-prompt.txt` in the room's folder |
| How large each part of the prompt is | Start with `EXXETA_PROMPT_DIAGNOSTICS=1`, then `GET /api/persistent-agents/<id>/prompt-diagnostics` with the token |
| The order and timing of an answer's pieces | Start with `EXXETA_STREAM_TRACE=1`, then `npx tsx scripts/replay-stream-trace.ts <file>` |

To try the rooms' Linux computer without a Mac, start with `EXXPERTS_LINUX_COMPUTER=qemu` on
Linux. It needs `virtiofsd` and `qemu-system-x86` (or `qemu-system-arm`).
`npm run smokes -- room-linux` checks it. Its parts move to newer versions with
[`linux-computer-pins.mjs`](../scripts/linux-computer-pins.mjs).

The prompt holds the room's notes. Don't put it into an issue.
