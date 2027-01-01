# Testing

> For whoever changes the code. How to run the app from a clone is in the
> [developer guide](developer.md).

## What runs when

| When | What | How long |
| --- | --- | --- |
| While you work | `npm run check`, and the smokes [near your change](#which-checks-are-near) | Minutes |
| Before a pull request | `npm run build`, then `npm test` | Five to ten minutes |
| For each pull request | GitHub: `npm run check` on Linux, the small set on three systems | About twenty minutes |
| Before a release | All checks | Hours |

`npm run check` runs five things, as many side by side as the computer's memory allows. It needs the
internet. Alone:

| Command | What it checks |
| --- | --- |
| `npm run test:scripts` | Packaging scripts, words that must not be in the repository, commits that name people and not programs |
| `npx tsc --noEmit -p apps/web-ui/tsconfig.json` | Types of the page |
| `npm run typecheck:scripts` | Types of the server and its smokes |
| `cd apps/desktop && npm run typecheck` | Types of the desktop app. `npm run check` installs its packages the first time |
| `npm run check:unused` | Files, functions and types nothing uses |

The runtime has tests of its own: `cd runtime && npm test`. Run them when you change something there, as GitHub
doesn't. They ask no real AI, unless you set `EXXPERTS_LIVE_TESTS=1`, which costs money.

GitHub runs the build and the small set for each pull request and each push to main, on Linux,
macOS and Windows ([`ci.yml`](../.github/workflows/ci.yml)). `npm run check` and the smokes that
open a page run on Linux only.

**All checks** ([`full.yml`](../.github/workflows/full.yml)) runs every smoke and the ways to
install. Start it by hand before a release, or for some smokes on one system to see whether a
mend holds there.

## Which checks are near

`npm run smokes -- <words>` takes the smokes with one of the words in their name. Look inside the checks for
the label or the route you change too, not only at their names.

| You change | Where | Checks |
| --- | --- | --- |
| Words or a row in Settings | `settings-overlay.tsx` in [`components/`](../apps/web-ui/src/components), [`words/`](../apps/web-ui/src/words) | `works-while-away-ui`, and `node --test scripts/words.test.mjs scripts/guide.test.mjs` |
| The list of rooms | `rooms-sidebar.tsx` and `landing.tsx` in `components/`, `kept-scroll.ts` | `sidebar-rooms-ui busy-room-ui phone-away-ui` |
| Leaving and opening a room, Back and Forward | `goHome` and `applyRouteRef` in `App.tsx`, `app-route.ts` | `history-navigation room-change room-send-place chat-goes-on` |
| A style | [`styles/`](../apps/web-ui/src/styles) | `app-menus-ui phone-app-ui task-answer-place-ui`, then look at it yourself |
| A chat, or a message on its way | `room-socket.ts` in [the server](../apps/web-server/src) | `message-during two-windows-one-chat reconnect-mid torn-chat` |
| What a room learns or forgets | `memory-*.ts` and `forget-*.ts` there | `memory-learn memory-undo forget-own-words forgotten-stays-out` |
| When a task runs, or the date it shows | `room-schedule-routes.ts` there, [`schedule-prompt/`](../pi-package/extensions/schedule-prompt), `scheduled-tasks.ts` in `components/` | `scheduled-monthly scheduled-task-hours scheduled-calendar-ui` |
| What a room may do, or asks first | `persistent-room-tool-policy.ts` and `room-box/` there | `asks-first room-command-modes room-box-page` |
| Mail and calendar | `everyday-apps/` there | `mail-card-yes mail-before-yes sending-rule` |
| Connectors | `mcp-*.ts` and `connector-*.ts` there | `connector-page connector-secrets connector-choice` |
| Files of a room | `room-file*.ts` there, `file-edit/` in `components/` | `file-edit room-file-versions room-files-fence` |
| The phone | `remote-*.ts` there | `remote-guard remote-enroll phone-app-ui` |

## The smokes

A smoke is a script that starts the real server, often with a real browser and a stand-in
for the AI, and checks what comes out. They are `apps/web-server/scripts/*-smoke.ts`, close to a
thousand of them.

```bash
npm run smokes -- --list voice      # the names, runs none
npm run smokes -- voice             # those with "voice" in the name
npm test                            # the small set: once through what people rely on, five to ten minutes
npm run smokes                      # all of them
npm run smokes -- --jobs 1          # one after another
npm run smokes -- --group 2/4       # the second of four parts
```

- Run `npm run build` first. Smokes use the built page and runtime.
- Each has a home folder of its own and free ports, so your rooms aren't touched.
- The small set is [`small-set.txt`](../scripts/small-set.txt). Each change runs it on GitHub. A
  check that was red twice though the app was right leaves it.
- A run of twenty or more packs the server into one file first, as the app ships, and starts
  that: three times quicker than from source. `--source` starts the source.
- Half the processor's cores run one each, six at most. A smoke may take ten minutes, then it
  is stopped.
- A failed one leaves its whole output in `exxperts-smoke-failures` in the system's temporary
  folder. When a wait ran out, a picture and the words of each open page are beside it.
- **What is skipped wasn't checked, so it turns the run red.** The last lines say what was missing:
  the browser from `npm ci`, `bubblewrap` on Linux, or a user who isn't root, since root is
  refused no file. What a system can't have stands with its reason in
  [`known-skips.txt`](../scripts/known-skips.txt). On macOS and Windows a run only names what
  it skipped.
- A new Linux machine needs `sudo apt-get install bubblewrap ripgrep`, and Ubuntu 23.10 or newer also
  `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` until its next start. Clone and run as
  the same ordinary user.
- Protection on Linux and the rooms' own folders are off in smokes that don't ask for them.
- A promise that fails with nobody waiting for it ends a smoke's server, so the smoke fails. In
  the app it is written to the log and the app goes on (`stray-failures.ts`).

`fuzz-smoke.ts` and `fuzz-screens-ui-smoke.ts` use the app at random: odd requests, an AI that
breaks off, damaged files, a server that is killed while it saves, quick changes between rooms.
They draw from a seed and take the same one each time. Before a release, and after a change to
how rooms are saved, give them another seed and more time, in `apps/web-server`:

```bash
npx tsx scripts/fuzz-smoke.ts 7 5             # seed 7, five times as long
npx tsx scripts/fuzz-screens-ui-smoke.ts 7 90 # seed 7, 90 seconds
npx tsx scripts/fuzz/fuzz-kills.ts 7 60       # one part alone
```

## Before you write one

A check is worth its time if it goes red for a fault a person would mind: lost words, a wrong date, sum or
cost, a send nobody agreed to, one room's things in another, an update that breaks, a screen that can't be
used. First see it red on the code without your change. Then:

- Look for the check of that area and add a row. A new file starts a server of its own and costs every run.
- Test the rule by itself where you can. Start the server only for what needs it, and a browser only for
  what is seen or pressed.
- Don't test wording, colours, constants or what a stand-in was told to say.
- What it can't check on this computer it says in one line that begins with `SKIPPED:`. Silence counts as
  checked.

## Checks that stay green

A check that is red now and then has a cause, and often it is the app's. Run it six times at once, note
every request with its time, then hold the one that comes late, so that it is red every time. Usual causes:

| Cause | Instead |
| --- | --- |
| A wait of so many seconds | Wait for what the person sees, or for the request |
| Waiting for the network to be quiet | The app always asks something. Open it with `openAppHome` from `smoke-open-app.ts` |
| A step that comes and goes between two looks | Hold the made-up AI's next answer until the step was seen |
| Typing or pressing at a program's speed | 50 to 90 ms a key |
| "No other request came" | Count the one kind you mean. A server that has just started asks for its models |
| Files sorted by time, written one after another | Set their times |
| Waiting for something to run out | Move the clock |
| The made-up AI reads the last message | The app puts the room's state after the person's words. Read past it |

## What fools people

- **An old page.** Smokes read `apps/web-ui/dist`. Build after each change of the page.
- **A smoke started without the runner.** `run-smokes.mjs` sets a home, a key store and more. Start one alone
  with `npm run smokes -- <its name>`.
- **Root.** Root may read every file, so whatever checks a refusal is left out. The run says so and is red.
- **A computer without IPv6.** The phone is played on `::1`. Without it those smokes fail.
- **A made-up AI that answers at once.** It hides faults. Let it write in pieces, with pauses.
- **More than three smokes with a page at once on four cores.** Slowness looks like a fault then.
- **Closing browser and server together.** Chromium writes what a page keeps up to a minute late.

## With a real AI

[`memory-bench`](../apps/web-server/scripts/memory-bench/README.md) asks a real one and costs money. It is
started by hand, with a limit, and never by GitHub. Run it before and after a change to what a room is told.
