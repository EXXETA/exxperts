# Operations

> For whoever runs exxperts from a terminal, on a server of their own or in a
> container, or looks for a file it keeps. Working on the code is in the
> [developer guide](developer.md).

## The command

`exxperts` starts the server and opens the page. It stays in the terminal until `Ctrl+C`.

| Command | What it does |
| --- | --- |
| `exxperts` | Start on port 8787 and open the browser |
| `exxperts --port 9000` | Another port |
| `exxperts --no-open` | Don't open a browser. The sign-in link is printed either way |
| `exxperts --container` | For a Linux container with a published port, see [below](#in-a-container) |
| `exxperts setup chromium` | Download a browser of about 200 MB for your rooms, for a computer without Chrome or Edge |
| `exxperts service install` | Linux with systemd: run always, as your own user. Also `status`, `link` and `remove` |
| `exxperts pair` | Connect a phone from the terminal |
| `exxperts --version` | The version |

`exxperts --help`, `exxperts service --help` and `exxperts pair --help` list the rest.

A computer that stays on is described in [your own server](your-own-server.md), phones in
[phone access](phone.md).

## What listens where

| Port | Who | Reachable from |
| --- | --- | --- |
| 8787 | The server: page, `/api/*`, `/ws`, `/healthz` | This computer only |
| 8787, on the Tailscale address | The same, while **Phone access** is on | Your paired devices |
| 5173 | Vite, in development only | This computer |
| 8888 | Your own SearXNG, if you start one | This computer |

There is no setting that opens the server to a network, and a proxy in front of it is
refused. [`SECURITY.md`](../SECURITY.md) says why.

## Is it running?

```bash
curl -fsS http://127.0.0.1:8787/healthz
```

It needs no sign-in. While the server is stopping it answers 503.

`Ctrl+C` or `SIGTERM` stops it in order: running answers get about two seconds, then they
are ended and kept as far as they came. A second signal ends it at once.

If the port is taken, `exxperts` says so and by whom, and offers another start with
`--port`. To find the program yourself:

| System | See it | End it |
| --- | --- | --- |
| Mac, Linux | `lsof -ti tcp:8787 -sTCP:LISTEN` | `kill <number>` |
| Windows (PowerShell) | `Get-NetTCPConnection -LocalPort 8787 -State Listen` | `Stop-Process -Id <OwningProcess>` |

## In a container

- Inside a Linux container start it with `exxperts --container` and publish the port to your
  own computer only: `-p 127.0.0.1:8787:8787`, the same number on both sides. With
  `--network=host` it needs no option.
- Put the data on a volume and say where it is:

  ```yaml
  services:
    exxperts:
      environment:
        EXXPERTS_DATA_DIR: /data/exxperts
      volumes:
        - ./exxperts-data:/data/exxperts
  ```

  The folder is made if it is missing. If it can't be used, exxperts says why and doesn't start.
- Connect an AI with an API key, a gateway or a sign-in that gives you a code to type
  (GitHub Copilot). The ChatGPT plan's sign-in and a connector's sign-in in the browser
  can't come back into the container. A Claude plan needs Claude Code installed and signed
  in inside it.
- Containers often don't let bubblewrap start. Rooms' commands then run without protection,
  and start off.

What is safe and what isn't is in [`SECURITY.md`](../SECURITY.md#supported-deployments).

## Environment variables

Set them in your shell or in a file named `.env`: in the root of a clone, or in `app/.env` of a
terminal install, where updates keep it. Three are needed before the file is read, so they
count only from outside it. A service takes `EXXPERTS_DATA_DIR` along from the shell in which
you install it. Its other variables go into `.env`.

| Variable | What it does | Note |
| --- | --- | --- |
| `PORT` | The port, if `--port` isn't given | Not in `.env` |
| `EXXPERTS_DATA_DIR` | Where all data lies, as a whole path. Turns off the move in Settings | Not in `.env` |
| `EXXPERTS_AUTH_TOKEN` | A sign-in token you choose, instead of the one the server makes | |
| `LOG_LEVEL` | `warn` as installed, `info` in development. `debug` says most | |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | A key without the app. Better: **Settings → AI models** | |
| `EXXETA_SEARCH_PROVIDER` | `duckduckgo`, `searxng` or `disabled`, wins over **Settings → AI models → Web search** | |
| `EXXETA_SEARCH_BASE_URL` | The address of your SearXNG | |
| `EXXETA_FETCH_URL_DISABLED` | `1` turns the web reader off | |
| `EXXETA_FETCH_URL_ALLOWLIST` | The only sites the web reader opens, with commas | |
| `EXXETA_FETCH_URL_ALLOW_PRIVATE` | `1` lets it open addresses on your own network | Less safe |
| `EXXETA_FETCH_URL_BROWSER` | `off`: read pages without a browser | |
| `EXXPERTS_ROOM_BROWSER` | `off`: no room has a browser. `own`: only the one exxperts downloaded, never your Chrome or Edge | |
| `EXXPERTS_OWN_FOLDERS` | `off`: new rooms get no folder of their own | |
| `EXXPERTS_LINUX_BOX` | `off`: no protection on Linux, even with bubblewrap | Less safe |
| `EXXPERTS_KEY_STORE` | `off`: no key or sign-in is locked, and passwords of mail and calendar go into a file. A start with it puts locked AI and connector keys back into plain files. Do that before you go back to a version older than 0.18 | Less safe |
| `EXXPERTS_SKILLS_FEATURED_SOURCES` | Other repositories behind **Browse featured** in Skills, as JSON | |
| `EXXPERTS_GATEWAY_REFRESH_ENABLED` | `false`: don't read the models and prices of your gateways and keys anew each day | |
| `EXXPERTS_CLAUDE_CODE`, `EXXPERTS_COPILOT_PROGRAM` | Where Claude Code or GitHub's Copilot program lies, if the app should use another one | |
| `EXXETA_SKIP_BROWSER_INSTALL` | `1`: `npm install` downloads no browser | Not in `.env` |

For the desktop app, `EXXPERTS_DESKTOP_PORT` sets the port. `./scripts/searxng --help` lists the
variables for a SearXNG of your own.

**Behind a company's proxy.** The server sends what goes to your AIs through the proxy of your
computer's network settings, on a Mac and on Windows, or through `HTTPS_PROXY`, `HTTP_PROXY` or `ALL_PROXY` where
one is set, except for the addresses in `NO_PROXY`. Claude Code and GitHub's Copilot program get
only the variables, not the proxy of the network settings. Pages that rooms read and the room's browser
don't go through it yet. The download of the app's own Python reads `HTTPS_PROXY`, `HTTP_PROXY`,
`ALL_PROXY`, `NO_PROXY`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, `UV_PYTHON_INSTALL_MIRROR`,
`UV_DEFAULT_INDEX` and `UV_INDEX`.

`EXXPERTS_STATE_HOME`, `EXXETA_HOME` and others you find in the code are set by the launcher.
Don't set them yourself.

## Which programs it starts

| Program | When |
| --- | --- |
| Commands of a room, in the system's sandbox | When the room runs one |
| Chrome, Edge or Chromium | When a room opens a page |
| The voice models, in a process of their own | At the first dictation or call |
| Programs for mail and calendar, and connectors | When a room with them opens |
| Claude Code | With a Claude plan |
| GitHub's Copilot program | With a Copilot plan |
| `caffeinate`, or the same on Windows and Linux | While a room works, so the computer stays awake |
| The Linux computer of a room | On a Mac, for rooms you gave one |

They end with the server.

## What it does by itself

| What | When | Whom it asks |
| --- | --- | --- |
| Learning from a chat | Five minutes after an answer, or thirty after a short exchange | The AI chosen to take the notes, else the room's own. With a Claude plan or an Anthropic key, a smaller Claude model |
| Tasks, watched pages, mail that starts a room | At their time | What the task needs |
| Models and prices of your gateways | A few seconds after the start, then daily | The gateway |
| New versions of skills from a repository | A few minutes after the start, then daily | The repository's host |
| A new version of the desktop app | At the start, then every six hours | GitHub |
| A newer version of your own SearXNG, if you started one | At the start, when an update of exxperts brings one | Docker Hub |
| The app's own Python, desktop app only | The first answer in a room with commands on | `releases.astral.sh` or GitHub, then PyPI |

A terminal install doesn't look for updates of itself. Run the install line again.

### What an install or a check downloads

| What | When | From where |
| --- | --- | --- |
| npm packages, and `xlsx` from `cdn.sheetjs.com` | An install built from source | The npm registry, `cdn.sheetjs.com` |
| Chromium for the checks | An install built from source, unless `EXXETA_SKIP_BROWSER_INSTALL=1` is set | Playwright's download site |
| ripgrep, to search in files | The first search in a room's folder, if the computer has none. The desktop app brings it | GitHub |
| The program of a Copilot plan | The first sign-in | The npm registry |
| SearXNG | Only if you start your own search | Docker Hub |

When exxperts can't start, or an install from source fails, it checks the install by
itself. In the desktop app that is **See what's wrong**, in a clone
`node scripts/check-install.mjs`. The check downloads nothing. It asks
`https://example.com` to see whether the network works, `cdn.sheetjs.com` if `xlsx` is
missing, and your own SearXNG if one is set.

Requests to OpenRouter carry the name exxperts and the address `https://exxeta.com/exxperts`.

[Privacy](privacy.md) has the whole list of what leaves the computer.

## Files

`~/.exxperts` is the standard profile. Other profiles are `~/.exxperts-<name>/.exxperts/`, with
the same files in it. Another place for all of them is set in **Settings → Privacy and data → Profiles** or with
`EXXPERTS_DATA_DIR` ([Profiles](data-profiles.md)).

Files a person may care about, under `~/.exxperts/app/`:

| Path | What it is |
| --- | --- |
| `personalized-agents/<id>/` | One room: notes, chats, files, settings ([what is in it](how-exxperts-works.md#a-room-is-a-folder)) |
| `persistent-room-schedules/` | Tasks |
| `background-runs/` | What tasks did |
| `instructions.md`, `your-name.json` | Global instructions, your name |
| `room-looks.json`, `room-order.json`, `room-pictures/` | Doors, their order and pictures |
| `ask-your-rooms/`, `ask-your-rooms-model.json` | What you asked all rooms, and the model that answers |
| `usage.jsonl` | One line for each time an AI was asked: tokens and cost |
| `spending-limit.json`, `spending-limit-copy.json` | Monthly limits, and a copy that is used when the first can't be read. While neither can be read, nothing that costs money runs |
| `artifacts/` | Pages and drawings from older versions |
| `sign-ins-keys.json` | Where in the computer's key store the key to `auth.json`, `mcp.json` and `mcp-oauth/` is, not the key itself. On Windows it holds the key, locked by Windows |
| `browser-sign-ins-key.json` | Where in the computer's key store the key to the rooms' website sign-ins is, not the key itself. On Windows it holds the key, locked by Windows. Without it a new key is made |

Settings, under `~/.exxperts/app/`:

| Path | What it is |
| --- | --- |
| `persistent-agent-ai-profile.json` | Default models |
| `built-in-ai-profile-preferences.json`, `custom-ai-profiles.json` | Approved models, for built-in and added providers |
| `openai-compatible-gateways.json`, `openai-compatible-ai-profile.json` | Gateways |
| `web-search.json`, `searxng/settings.yml` | Web search, and the settings of your own SearXNG |
| `voice.json` | Voice, speed, language, the key for dictating |
| `keep-awake.json` | Staying awake |
| `skill-versions/` | Earlier versions of your skills, and what you wrote in one and haven't saved yet |
| `content-policy.json` | Words the app holds back, if somebody set any |
| `remote-mode.json`, `remote-devices.json`, `remote-room-exposure.json`, `remote-tls/` | Phone access: on or off, devices, hidden rooms, certificate |
| `phone-notices.json` | Notifications: phones and what they were told |

Can be deleted while the app is closed. It is made or downloaded again:

| Path | What it is |
| --- | --- |
| `auth-token` | The sign-in token. Deleting it signs every browser on this computer out |
| `server-code/` | Prepared code, so that the next start is quicker |
| `usage-sums.json`, `usage-reconciled.json` | Sums of the usage log |
| `voice/models/` | Voice models. The optional better one is only downloaded in Settings |
| `python/` | The app's own Python |
| `copy-coming-in/` | A copy of rooms that is being brought in |
| `last-copy.json`, `whats-new.json`, `time-away.json`, `skill-updates.json` | When something last happened |
| `stream-traces/` | Only with `EXXETA_STREAM_TRACE=1` |

`linux-computer/` holds the rooms' Linux computers with everything installed in them. Remove it
by letting those rooms work on your Mac again, under **What it may do** in their room settings.

`remote-auth-audit.jsonl` is the log of phone access: pairings, refused sign-ins, removals, without
keys.

Under `~/.exxperts/agent/`:

| Path | What it is |
| --- | --- |
| `auth.json` | **Sign-ins and API keys**, locked |
| `mcp.json`, `mcp-tool-choices.json` | Connectors with their keys, which are locked, and what each tool may do without asking |
| `models.json` | Models added by hand |
| `accepted-efforts.json` | Which thinking levels a gateway's models take, kept for 30 days. You can delete it |
| `mcp-oauth/` | **Sign-ins of connectors**, locked |
| `skills/` | Skills you added |
| `copilot/` | GitHub's program and its sign-in |
| `plan-use.json` | How much of a Claude or Copilot plan is used, as the company last said it. Can be deleted |

Outside the data folder:

| Path | What it is |
| --- | --- |
| `~/.exxperts rooms/<name>/` | Where a room works until the person chooses a folder. If the data was moved, newer rooms have theirs beside it |
| `~/.agents/skills/` | Skills shared with other programs, only read |
| `~/.config/mcp/mcp.json` | Connectors shared with other programs, only read |
| `~/.exxperts.home.json` | Where the data lies, if it was moved |
| `~/.exxperts.box/` | Windows only: folders for protected commands, made again when missing |
| `~/.exxperts.deleting-…` | What is left of a deleted profile, if deleting it was cut short. Delete it by hand |
| `~/.exxperts/app/run/active-profile.json` | Which profile is loaded, always in the standard one |

## Logs

| How it runs | Where its lines are |
| --- | --- |
| `exxperts` | In the terminal |
| As a service | `journalctl --user -u exxperts` |
| Desktop app | Kept in memory. If the server can't start or stops, the window that says so shows the last lines |
| `npm run dev` | `.exxperts-cache/web-server.log`, `.exxperts-cache/web-ui.log` |

Tokens and pairing codes are left out of the lines. As installed, only warnings and errors are
logged.

## Backup

**Settings → Privacy and data → Copy and move** saves the rooms in one file, without sign-ins
([Keep a copy, or move to another computer](copy-and-move.md)). For everything, close the
app and copy the data folder and `~/.exxperts rooms/`. If the data was moved, there may be
another `.exxperts rooms` beside it: copy that too. Your sign-ins are in the copy, but locked:
the key to them stays in the computer's key store. On Linux without a key store, or as a service,
they aren't locked: keep that copy safe.

## Profiles, moving and restarts

Switching the profile and moving the data need the server to stop. It ends with exit code 75,
and what started it acts on that and starts it again: the `exxperts` command or the desktop
app. A server started in another way, `npm run dev` too, refuses the switch with 409.

- Which profile is loaded is read from `run/active-profile.json` at each start.
- A move copies first and deletes the old files after that. It runs between two starts, and one
  that was cut short is tried once more. Folders that are links are refused, and the rooms' Linux
  computers are left out.
- If the folder can't be reached, exxperts doesn't start and says so. It never starts empty in
  its place.
- `HOME` stays what it is. Only `EXXPERTS_STATE_HOME`, set by the launcher, points at the
  profile.

The code is [`bin/lib/state-profiles.cjs`](../bin/lib/state-profiles.cjs).
