# Operations

> Audience: whoever runs, deploys, or troubleshoots this. Keep it nearby.

## Prerequisites

- Node.js 20.6+ (we test on 22).
- A model provider configured; see [`provider-setup.md`](provider-setup.md)
  for the providers (Claude, ChatGPT Plus/Pro, OpenAI-compatible gateway).
  API keys via `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` in `.env` or shell
  also work.

## One-time setup

```bash
cd /path/to/exxperts
npm install
npm run build

cp .env.example .env
# edit .env if needed (API keys)
```

`node scripts/doctor.mjs` checks a fresh environment end to end.

## Running

The `./scripts/...` launchers below are bash scripts (macOS/Linux/Git Bash). On Windows PowerShell/cmd, use the shell-independent equivalents: `node scripts\exxeta-web.mjs` (dev web), `node bin\exxperts-web.cjs` (web app).

### Web (server + UI together)

```bash
./scripts/exxperts-web
```

Compatibility: `./scripts/exxeta-web` still works today as the older repo/dev alias, but current docs should prefer `./scripts/exxperts-web`.

Behind the scenes:
- Kills any stale processes on `:8787` and `:5173`.
- Starts the web server in the background, logs to
  `.exxperts-cache/web-server.log`.
- Starts Vite in the background, logs to `.exxperts-cache/web-ui.log`.
- Waits for both to respond, opens `http://localhost:5173` in the
  browser.
- Trapped on `Ctrl+C` to stop both cleanly.

The web server binds to `127.0.0.1` only, validates Host/Origin
headers, and requires a client auth token on API and WebSocket
requests (see `SECURITY.md`); it is not reachable from the LAN by design.
The one exception is the off-by-default remote mode (Settings, Phone access),
which additionally serves the user's own enrolled devices over their
private tunnel; `SECURITY.md` has its threat model.
Inside a Linux container with a published port, start it with
`exxperts --container`; `SECURITY.md` says how to publish the port and why
only to your own computer. There, connect a provider with an API key, a
gateway or GitHub Copilot's sign-in by code: the Claude and ChatGPT plan
sign-ins, and a connector's sign-in in the browser, wait for a callback that
never reaches the container.

Keep the `EXXETA_*` environment variable names; they remain the current compatibility/internal names for these controls.

## API usage and model settings

exxperts does **not** call OpenAI / Anthropic directly for normal chat turns.
The web server hands the conversation to the
underlying runtime, which owns provider auth, model transport,
streaming, usage accounting, and default generation parameters.

Where API calls happen:

| Path | What calls APIs |
|---|---|
| Web room chat | `apps/web-server/src/room-socket.ts` creates a runtime agent session; the runtime calls the selected LLM provider. |
| Learning from the chat | Each learn, and the one-time update of a room made before learning existed, runs isolated, tool-less worker calls (`apps/web-server/src/persistent-agent-worker-runtime.ts`) on the conversation's own chat model. |
| Scheduled room runs | Background schedule execution runs room turns headlessly. |

Each room has one model in **Room settings, General**: it answers, runs the
room's scheduled tasks and makes its notes. A room without its own model
follows the **Default models** in AI models
(`apps/web-server/src/room-models.ts`). A model that cannot run (its
provider signed out, or the model no longer approved) is never replaced by
another model: the room refuses with the reason until the provider is signed
in again or another model is picked, and learning waits, with the Learning
switch reading **Learning paused**. The approved models per provider
come from `apps/web-server/src/persistent-agent-ai-profiles.ts`. See
[`provider-setup.md`](provider-setup.md#which-model-a-room-uses).

Temperature is **not configured in exxperts today**. Generation behaviour
comes from the runtime/provider defaults for the selected model.

## Environment variables

All of these can go in `.env` (auto-loaded) or your shell.

| Variable | Default | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | (none) | Set if not using subscription auth. |
| `OPENAI_API_KEY` | (none) | Same. |
| `EXXETA_SEARCH_PROVIDER` | (unset = the choice in Settings, General, Web search; DuckDuckGo if none) | Overrides the web search choice in Settings: `searxng` for your SearXNG (DuckDuckGo stands in when it doesn't answer), `disabled` to turn the built-in search off. While the saved search settings can't be read it is ignored, and DuckDuckGo is used. It doesn't stop a Claude or ChatGPT plan's own search, or a gateway model marked for web search; see [`web-search.md`](web-search.md). |
| `EXXETA_SEARCH_BASE_URL` | (none) | The address of your SearXNG, for example `http://127.0.0.1:8888`; it overrides the address saved in Settings. Start a local instance with `./scripts/searxng start`. |
| `PORT` | `8787` | Web server port. |

## Local SearXNG

Web search needs no setup: the built-in DuckDuckGo backend is used by default, but DuckDuckGo rate-limits automated queries and blocks them on some networks. SearXNG via Docker is the reliable upgrade for heavier use or blocked networks (aggregates several engines, no DuckDuckGo limits). To set it up, start Docker and run:

```bash
./scripts/searxng start        # macOS / Linux / Git Bash
node scripts\searxng.mjs start # Windows (PowerShell or cmd)
```

The helper writes `~/.exxperts/app/web-search.json` if no web-search config exists yet. Equivalent `.env` overrides are:

```bash
EXXETA_SEARCH_PROVIDER=searxng
EXXETA_SEARCH_BASE_URL=http://127.0.0.1:8888
```

The helper writes generated SearXNG settings to `~/.exxperts/app/searxng/settings.yml` with SearXNG JSON output enabled because `web_search` calls `/search?format=json`. Full reference: [`web-search.md`](web-search.md).

## Ports

| Port | Service |
|---|---|
| `5173` | Vite dev server (web UI). |
| `8787` | Fastify web server. Exposes `/healthz`, `/api/*`, `/ws`. Loopback only (plus the machine's own tailnet address while remote mode is enabled; with `exxperts --container` the command also passes connections on from the container's own address). |

## Logs

| File | What |
|---|---|
| `.exxperts-cache/web-server.log` | Fastify pino logs, request/response, extension probes. |
| `.exxperts-cache/web-ui.log` | Vite output. |

## Data profiles

Full user guide: [data-profiles.md](data-profiles.md). Operational summary:

The standard profile is `~/.exxperts`: it has no name, cannot be deleted,
and moves only when the whole data folder moves (below). Additional profiles (demos, talks) are self-contained
directories at `~/.exxperts-<name>`, each with its own `.exxperts` state tree
nested inside; every `~/.exxperts-<name>` directory counts as a profile,
including hand-made ones and raw copies (`cp -r ~/.exxperts
~/.exxperts-snapshot`), which are normalized into the nested layout on first
load. Which profile is loaded is recorded in
`~/.exxperts/app/run/active-profile.json`; the supervisor (the `exxperts`
launcher, the desktop shell, or the dev harness) reads it on every server
start and, for a non-standard profile, starts the server with
`EXXPERTS_STATE_HOME` pointed at the profile directory. That one variable
names the folder holding the `.exxperts` tree and is the whole indirection:
`HOME` is never touched, so the Playwright browser cache, `~/.agents/skills`,
`~/.config/mcp/mcp.json`, the OrbStack/Docker binaries and the git/ssh/gcloud
dotfiles a room's tools read all keep resolving against the login home.
Switching happens in
Settings → Profiles: the server updates the pointer and exits with code 75,
the supervisor restarts it, and the open page signs itself into the new
session. A server started without one of these supervisors refuses to
switch (the route answers 409) instead of exiting into nothing.

The whole state family (standard tree plus profiles) lives in one data
folder, default the login home. Settings → Profiles moves it: the server
records a move intent and exits with code 75; the supervisor executes the
move between legs (`performPendingHomeMove`) and writes the new location to
`~/.exxperts.home.json`. The move is copy-first: sources are deleted only
after every copy landed, so an interruption leaves a complete copy and the
next start finishes the job. A target that already holds exxperts data is
adopted as-is (nothing moved or merged). A pointer naming an unreachable
folder refuses startup with the reason instead of silently starting empty.
A move sets the same `EXXPERTS_STATE_HOME` and likewise leaves `HOME` alone:
what moves is the exxperts data, not the home.
`EXXPERTS_DATA_DIR` pins the folder for containers/automation and disables
the in-app move; the directory is created on first use, an unusable path
refuses startup, and relative paths resolve against the launch cwd, so use
absolute paths in production. Both mechanisms are honored by all launchers,
the desktop app, and the dev harness. `EXXPERTS_DATA_DIR` is the operator
knob; `EXXPERTS_STATE_HOME` is internal plumbing the launchers set from it and
is not a supported way to configure an install. Use cases and examples:
[data-profiles.md](data-profiles.md#where-exxperts-keeps-its-data).
Smokes: `node scripts/run-smokes.mjs state-home-move` and `node scripts/run-smokes.mjs data-dir`
(from the repo root).

## Storage layout

| Path | What | Persists across reinstalls? |
|---|---|---|
| `~/.exxperts/app/personalized-agents/<id>/` | Persistent rooms: L1b memory, archives, event records, threads, per-room settings (the room's model in `runtime/models.json`) | yes |
| `~/.exxperts/app/persistent-room-schedules/` | Room schedule definitions | yes |
| `~/.exxperts/app/background-runs/` | Scheduled-run history | yes |
| `~/.exxperts/app/persistent-agent-ai-profile.json` | The Default models (Conversation and Memory) | yes |
| `~/.exxperts/app/openai-compatible-gateways.json` | Saved OpenAI-compatible gateways (name, base URL, approved models with image support and context window, plus the per-model prices and caching capability detection read), when configured | yes |
| `~/.exxperts/app/openai-compatible-ai-profile.json` | First gateway's profile policy | yes |
| `~/.exxperts/app/usage.jsonl` | The usage log: one line per turn with tokens and cost; gateway turns are booked at the gateway's published price, a turn from before a price was on file is estimated at today's rate and marked "About", and a turn nobody can price shows "No price" | yes |
| `~/.exxperts/app/usage-reconciled.json` | Which session files the usage log was last matched against, so a start reads only the ones that changed; safe to delete, the next start then reads them all | yes |
| `~/.exxperts/app/usage-sums.json` | The Usage page's sums of the usage log, made again from it when missing; safe to delete | yes |
| `~/.exxperts/agent/skills/` | Skills you added | yes |
| `~/.exxperts/app/artifacts/` | Approved artifacts (created on first use) | yes |
| `~/.exxperts/app/kb-vaults.json` | Knowledge-vault config (created on first use) | yes |
| `~/.exxperts/app/content-policy.json` | Content policy config | yes |
| `~/.exxperts/app/web-search.json` | Web-search provider config | yes |
| `~/.exxperts/app/searxng/settings.yml` | Generated local SearXNG settings | yes |
| `~/.exxperts/agent/mcp.json` | MCP server config (also `~/.config/mcp/mcp.json`) | yes |
| `~/.exxperts/agent/` | Embedded runtime provider/auth/model/session state | yes |
| `~/.exxperts/app/run/active-profile.json` | Pointer to the loaded data profile (Settings → Profiles; absent = the standard `~/.exxperts`) | no (transient) |
| `~/.exxperts-<name>/` | Additional data profiles, each a self-contained `.exxperts` tree; they and the standard `~/.exxperts` move together when the data folder moves | yes |
| `.exxperts-cache/*.log` | Dev process logs | no (gitignored) |

## Troubleshooting

### Port already in use

```bash
lsof -ti:8787 | xargs kill -9
lsof -ti:5173 | xargs kill -9
```

`scripts/exxperts-web` does this automatically on start. `scripts/exxeta-web` remains an older compatibility alias.

### Browser shows blank page

Check `.exxperts-cache/web-ui.log` for a Vite compile error. Usually a
bad import path. Run `cd apps/web-ui && npm run build` to surface it.

### A room refuses to answer or learn

A conversation runs on the model it started on, and a new one on the model in
Room settings, General; the notes are made on the same model. If that
model's provider is signed out or the model is no longer approved, the room
says which, and no other model runs in its place; sign in again, or pick
another model in Room settings, General (and switch the open conversation
too, under the message box). See [`provider-setup.md`](provider-setup.md#which-model-a-room-uses).

## Health checks

```bash
curl -fsS http://localhost:8787/healthz
```

## Stopping everything

```bash
lsof -ti:8787 -ti:5173 | xargs kill -9 2>/dev/null
```

Or kill the launcher PID printed by `scripts/exxperts-web`.

## Backups

What's worth backing up:

- `~/.exxperts/app/`: product/app state, meaning persistent rooms (memory, archives, event records), conversations, schedules, usage, KB/MCP/search config.
- `~/.exxperts/agent/`: embedded runtime provider/auth/model/session state, including local provider credentials where applicable.
- The repo (use git).
- `.env`: secrets (don't commit).

Not worth backing up: `.exxperts-cache/` (dev logs), `node_modules/`.
