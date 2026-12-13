# Exxperts documentation

This is the canonical index for documentation in this repository. Treat this page as the active docs surface.

## Start here

- [Quickstart](quickstart.md): install, connect your AI, first room, first memory; plus backup/move and uninstall. All platforms.
- [How Exxperts works](how-exxperts-works.md): what the product is and how the pieces fit; the right orientation read.
- [Memory](memory.md): how a room learns by itself from the chat, the line in the chat with Undo, correcting and forgetting, deleting from the chat, the Memory tab, Learning off, memory size, and where memory is stored and sent.
- [Folders, commands and protection](workspace-and-bash.md): the room's folder and its file tools, commands and the chip's Ask, Semi and Auto, the protection that holds commands on a Mac and on Windows 11, turning it off, and what it doesn't cover.
- [Provider setup](provider-setup.md): connecting a provider (in-app sign-in for Claude and ChatGPT Plus/Pro, the OpenAI-compatible gateway path), and which model a room uses.
- [Web search](web-search.md): built-in DuckDuckGo backend and its limits; SearXNG setup for heavy use or blocked networks, keeping it running, and configuration reference.
- [Data profiles](data-profiles.md): running more than one complete state world on one machine (private setup vs. curated demo), switching between them, what the standard `.exxperts` tree guarantees, and moving the whole data folder from Settings (cloud-synced folder across computers, Docker volume via `EXXPERTS_DATA_DIR`).
- [Usage](usage.md): how much you used your rooms and when, what paid use costs, where gateway prices come from, and the spreadsheet.
- [Security](../SECURITY.md): threat model, what a room's commands can reach, supported deployments, release integrity, and vulnerability reporting.
- [MCP client support](mcp.md): MCP connectors: transports, config locations, and the Connectors page.

## Current command and storage truth

Preferred commands today:

| Context | Command |
| --- | --- |
| Desktop app | none: open the app; it runs its own server and window |
| Repo/dev web app | `./scripts/exxperts-web` |
| Installed app (terminal install) | `exxperts`: starts the app and opens it in your browser |

Current storage roots:

| Root | Purpose |
| --- | --- |
| `~/.exxperts/app/` | Product/app state: persistent rooms, conversations, feature config, usage, artifacts, and related app data. |
| `~/.exxperts/agent/` | Embedded runtime provider/auth/model/session state. |
| `~/.exxperts-<name>/` | Additional [data profiles](data-profiles.md), each a self-contained `.exxperts` tree; the standard `~/.exxperts` never moves. |

If another active doc conflicts with this table, treat this table as the newer source until that doc is refreshed. Archived docs may intentionally contain stale commands, storage roots, provider assumptions, or links.

## Developer and packaging docs

- [Developer guide](developer.md): primary developer guide with current command and storage-root guidance.
- [Operations](operations.md): support/troubleshooting notes with current repo/dev command and storage-root guidance.
- [Local npm packaging](packaging-local.md): package and tarball validation.
- [Release pipeline](release-pipeline.md): cutting tagged releases with prebuilt per-OS archives, the vendored Node pin, and the currency check.
- [Architecture](architecture.md): small landing placeholder pointing at the current guides.
- [L1a constitution upgrade](l1a-constitution-upgrade.md): how to upgrade existing rooms to a newer constitution template after pulling an update.

A current public extension/developer-extension guide does not exist yet. Historical extension notes were archived and should not be treated as current launcher, storage, or provider guidance.
