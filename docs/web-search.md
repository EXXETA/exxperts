# Web search

There are two ways a room reaches the web, and which one it uses depends on
the model it runs.

## Provider search (Claude and ChatGPT rooms)

Rooms on the **Claude** and **ChatGPT** profiles search through the provider
itself. The model looks things up while it is answering, on the provider's own
infrastructure, and the results arrive as part of its reply. There is nothing
to install and nothing to configure: it is on by default, and it is already
covered by the subscription those profiles use.

**Subscription sign-ins only.** This applies when you signed in to Claude or
ChatGPT, which is what the subscription covers. If you connected Anthropic with
an **API key** instead, provider-side search is billed separately, per
thousand searches, on top of tokens. Turning that on for you by default would
be spending your money on a choice you never made, so an API-key connection
behaves like any other provider: it keeps the built-in search below, and the
switch above does not apply to it.

**Turning it off.** **Settings, General**, under **Web search**, has one switch, *Use the AI's own
search*. Unticking it stops the app asking either provider to
search, and every room falls back to the built-in search below. That doesn't
keep searches inside your network: the built-in search asks public search
engines, and a gateway model you marked for web search still searches through
its gateway. It takes effect from the next message, with no restart, in
rooms that are already open.

`EXXETA_SEARCH_PROVIDER` deliberately has **no** say over provider search. That
variable chooses which local backend runs; reading it as "and no provider
search either" would turn a backend choice into a data-governance decision
nobody made. The switch above is the only thing that governs provider search.

**One room, one web search.** Both providers call their own tool `web_search`,
which is also the name of the app's own tool, and sending both in one request
is ambiguous at best. So when a room searches through its provider, the app's
own `web_search` stands down for that room. `fetch_url` is unaffected either
way: opening a page you handed the room is a different job from finding one.
It asks before it opens an address you didn't give the room, unless it is a
search result, on a site you named or already allowed in that answer, or on a
site listed for the room. In a room on Auto it opens any public address without
asking ([Folders, commands and protection](workspace-and-bash.md#websites)).
A message with an @ in it, such as an e-mail address, names no site.

**Privacy note:** the search runs on the provider's infrastructure, so the
model's search terms are handled by the provider under the same agreement as
the rest of the conversation, and by whichever search engine it uses behind
that. Nothing is routed through a search engine of your choosing, and nothing
about the search is visible to this app. That last point has a consequence
worth stating plainly: the app's outbound-argument scanning inspects what a
room's own tools are asked to send, and a provider-side search never passes
through it, so those search terms are not scanned. The guardrail applies to the
built-in search only. If either of these is not acceptable for your data, turn
the switch off and the built-in search below takes over.

Gateway and custom models are not part of this. A gateway model searches
through its gateway only if you marked it as supporting web search when you
approved it; see [`provider-setup.md`](provider-setup.md). Everything else uses
the built-in search.

## Built-in search (everything else)

Web search is **built in**: with no setup, the `web_search` tool queries
DuckDuckGo directly (its plain HTML endpoint; no API key, no account).
DuckDuckGo rate-limits automated queries, and on some networks it blocks
them outright; when that happens the room shows an honest error naming the
block. Which backend runs is a setting in the app, in **Settings, General**,
under **Web search**. For heavy use, or on a network where DuckDuckGo blocks searches, a
**local SearXNG container** is the reliable path: it aggregates several
engines and is not subject to DuckDuckGo's limits. When SearXNG is chosen it is asked first.
When it doesn't answer within 3 seconds, or answers with an error, that search
goes to DuckDuckGo instead, and searches can keep going there for up to 5
minutes, also when SearXNG answers again;
the chat doesn't say so. Setting `EXXETA_SEARCH_PROVIDER=disabled` turns the
built-in search off. If the app can't read its saved search settings,
provider search is off and the built-in search uses DuckDuckGo, whatever was
chosen in Settings or in that variable, and Settings says so. The variable
doesn't stop provider search, or a gateway model you marked for web search
(above).

**Privacy note:** the search engine gets your search terms: DuckDuckGo, or
the engines your SearXNG asks, and DuckDuckGo when your SearXNG doesn't
answer. What a search finds goes to the room's AI provider with the rest of
the chat. Avoid searching confidential client/internal content.

### Choosing a backend in the app

Under the provider-search switch, **Settings, General**, under **Web search**, shows the built-in
choice and lets you change it: DuckDuckGo (the default, nothing to install),
your own SearXNG (with a field for its address), or off. A change applies to
the **next search**; nothing needs restarting, and rooms already in the middle
of a conversation pick it up too.

This choice covers gateway and custom models, and every room whose model does
not search for itself. With provider search switched off it covers the Claude
and ChatGPT rooms too.

The screen keeps its choice in `~/.exxperts/app/web-search.json`. The
developer script below writes the same file, but leaves an existing backend
choice alone rather than overwriting it (it fills in only what has not been
chosen). If `EXXETA_SEARCH_PROVIDER` is set for the app, that wins over both
for the built-in backend, and the screen says so instead of showing you a
setting that isn't in force.

The rest of this page covers the optional SearXNG setup. The standard way to
turn it on, on any install type, is in the app, in **Settings, General**,
under **Web search**; the setup below walks through it, with the script-level detail for
developers working from a clone.

## Setup (optional SearXNG)

1. **Install a container engine** (one-time, like installing Node; it can't
   be bundled). Get [Docker Desktop](https://www.docker.com/products/docker-desktop/)
   (macOS/Windows/Linux) or, lighter on macOS, [OrbStack](https://orbstack.dev).
   [Colima](https://github.com/abiosoft/colima), Rancher Desktop and, on macOS
   and Windows, [Podman](https://podman.io) work too. Open it so it's running, and set it to **start at login** so search
   keeps working after reboots.
2. **Open Settings, General**, and under **Web search** choose *Your own SearXNG*, and press
   **Start one on this computer**. This starts SearXNG *and* writes the
   config for you (to `~/.exxperts/app/web-search.json`).
   Developers working from a repo clone can call the underlying script
   directly instead: `./scripts/searxng start` (macOS / Linux / Git Bash) or
   `node scripts\searxng.mjs start` (Windows, PowerShell or cmd).

That's it: web search now works in every room. A running app picks the new
config up on its next search, so there is nothing to restart. The same
screen is where you can switch back to DuckDuckGo or turn search off.

## How it works (and keeping it running)

SearXNG runs **inside a container**, and a container only runs while its
engine (OrbStack, Docker Desktop, Colima or Podman) is running. So the rule is simple:

- **Engine running → your SearXNG answers. Engine quit → searches go to
  DuckDuckGo until it is back, and for up to 5 minutes after.**

You do **not** need a terminal open or to keep clicking anything; the engine
is a quiet background/menu-bar app. You just need it alive. To make this
effortless:

- **Turn on "Start at login"** in OrbStack/Docker settings. Then after any
  reboot the engine starts automatically, and our container is set to
  **restart with it** (`--restart unless-stopped`), so search comes back on
  its own, no command needed.
- **Podman** does not bring containers back by itself when it restarts: after
  a reboot, press **Start one on this computer** under **Web search** in Settings, General,
  once more.
- **Colima** only shares your home folder with its containers, so it needs the
  exxperts data in your home folder (the default).
- **Updates come by themselves.** Search sites keep changing their pages, so
  exxperts pins a SearXNG version it has tested and switches on Bing and Yahoo
  next to SearXNG's defaults. When the app starts, uses the search engine it
  set up, and finds it running, it brings it to that version and those
  settings: it downloads the new version first, while the old one keeps
  answering, then swaps them in a few seconds. A stopped engine catches up
  the next time you press **Start one on this computer**. Your settings file
  keeps its secret key; a settings file you wrote yourself (one that lists
  its own engines, or turns SearXNG's defaults off) is left as it is.

If the engine is **not running** (someone quit it, or it isn't set to start
at login), searches go to DuckDuckGo instead, with no error in the chat. The
fix: start the engine again
(on macOS, `open -a OrbStack`, or open Docker Desktop on any platform), then
check **Web search** in **Settings, General**, which shows whether the search engine is
running and offers **Start one on this computer** when it is not. The
desktop app's **Health Check** also checks reachability.

**From a repo clone.** The underlying helper is cross-platform Node:
`./scripts/searxng <start|stop|restart|update|status>` from macOS / Linux / Git Bash,
or `node scripts\searxng.mjs <start|stop|restart|update|status>` from PowerShell,
cmd, or Git Bash on Windows. (Docker Desktop with the WSL2 backend works well
on Windows.)

## Configuration reference

The helper writes `~/.exxperts/app/web-search.json` if no web-search config
exists yet, plus generated SearXNG settings to
`~/.exxperts/app/searxng/settings.yml` (JSON output enabled, because
`web_search` calls `/search?format=json`). Environment variables override the
shared config; see [`operations.md`](operations.md) for `EXXETA_SEARCH_*`.
