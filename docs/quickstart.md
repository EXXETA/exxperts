# Quickstart

Get Exxperts running, connect your AI, and see a room learn its first note.

Exxperts is a local-first platform for persistent AI colleagues. Each room houses an exxpert - an agent with durable memory you can see and edit: everything it remembers lives in plain files on your machine, every change to it shows in the chat with Undo, and the memory belongs to the room, not to any model vendor.

## Ways to use exxperts

Three doors into the same product, all sharing the same local data under `~/.exxperts` (rooms, memory, provider logins), one local server at a time:

- **Desktop app** (macOS Apple Silicon, Windows x64): signed builds, download links in [the README](../README.md#install). The app is self-contained and always runs its own version, and it uses the same data as a terminal install.
- **Terminal install**: the one-line command below; gives you the `exxperts` command, which opens the app in your browser.
- **Repo clone**: for contributors; the by-hand steps are [below](#1-install-and-run), the full guide is [CONTRIBUTING.md](../CONTRIBUTING.md).

If you take the app door, skip to [step 2](#2-connect-your-ai) once it opens.

## What you need

- macOS, Windows, or Linux with a terminal, and about 1 GB of free disk space (updates briefly peak at about 1.4 GB while the new version is unpacked next to the old one). On macOS with Apple Silicon, Windows x64, and Linux x64, the one-line install below needs nothing else preinstalled; other platforms automatically build from source, which needs the git and Node.js from the next bullet.
- Only for the build-from-source fallback: [git](https://git-scm.com) (on Windows, Git for Windows) and Node.js 20.6+ with npm (check with `node --version`; if missing, install the LTS from [nodejs.org](https://nodejs.org)). Building from source takes about 3 GB of disk.
- An AI subscription: **Claude** (Pro/Max), **ChatGPT Plus/Pro** or **GitHub Copilot**; or an API key for Claude, OpenAI, Google Gemini, Mistral or OpenRouter; or an OpenAI-compatible gateway if you or your org run one.

## 1. Install and run

One command installs everything: it downloads a prebuilt archive for your platform (no Node.js, npm, or Git needed) and installs the `exxperts` command. Prebuilt archives exist for macOS on Apple Silicon, Windows x64, and Linux x64; on any other platform, or when the download fails, the same command automatically falls back to building from source (that path needs git and Node.js 20.6+ and clones the repo into `~/exxperts`). Re-run it anytime to update. The archives and their checksums are published on [GitHub Releases](https://github.com/EXXETA/exxperts/releases); [release-pipeline.md](release-pipeline.md) describes how they are built.

macOS / Linux:

```bash
curl -fsSL https://raw.githubusercontent.com/EXXETA/exxperts/main/install.sh | bash
```

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/EXXETA/exxperts/main/install.ps1 | iex
```

Then start the web app:

```bash
exxperts
```

**Windows note:** if PowerShell refuses to run `exxperts` afterwards ("running scripts is disabled on this system"), that is PowerShell's default script policy, not a broken install. Either run it from cmd.exe or Git Bash, or allow npm-installed commands for your user once and open a new terminal:

```powershell
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
```

Prefer to do it by hand? The same commands work on every platform (on Windows, apply the two Git settings from [Windows notes](#windows-notes) below before cloning; the one-line installer does that for you):

```bash
git clone https://github.com/EXXETA/exxperts.git
cd exxperts
npm install
npm run install:global   # builds, packs, and installs the exxperts command
exxperts
```

The web app starts on `http://127.0.0.1:8787` and opens in your browser (if it doesn't, open the URL the command prints). The app runs locally: the server only listens on your machine (unless you later opt in to remote mode, which serves your own paired devices over your private tunnel; see `SECURITY.md`). For each answer, your AI provider receives the chat, the room's memory and whatever the room reads or its tools bring back.

If `install:global` fails with `ENOTEMPTY`, an older exxperts install is in the way: run `npm uninstall -g @exxeta/exxperts-app`, delete the leftover directory the error names if it survives, and retry. (The tarball it mentions is named after the npm package `@exxeta/exxperts-app`; Exxeta is the company behind exxperts.)

If it fails with `EACCES` on macOS/Linux, use a user-level npm prefix instead of `sudo`:

```bash
mkdir -p ~/.npm-global
npm config set prefix ~/.npm-global
echo 'export PATH="$HOME/.npm-global/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
```

Prefer running straight from the clone without installing the command? `npm run build`, then `./scripts/exxperts-web` (macOS/Linux/Git Bash) or `node bin\exxperts-web.cjs` (Windows).

**Updating later**: re-run the one-line install command. On the platforms with prebuilt archives it performs an archive install even when you previously built from source: it migrates you to the archive install, carries `app/.env` over, and uninstalls the old npm-based global command (the clone stays in place); set `EXXPERTS_INSTALL_METHOD=source` to stay on a source install instead. Archive installs update in place and keep the install's `app/.env`; your rooms, memory, and provider logins in `~/.exxperts` are never touched by installs or updates. Updating a source install by hand: from the repo folder, `git pull`, `npm install`, `npm run install:global`. Confirm with `exxperts --version`. If anything misbehaves, the desktop app's **Health Check** checks your install and the optional layers and prints the fix; on a terminal install, `exxperts doctor` runs the same check, and contributors working from a clone can run it with `npm run doctor`.

### Windows notes

Windows is supported for the desktop app and the web app; the desktop app and the one-line installer need nothing preinstalled on Windows x64. On Windows 11 (x64, build 26100 or later; on build 26200, 26200.9278 or later), a room's protected commands run in Windows PowerShell and need nothing else ([Folders, commands and protection](workspace-and-bash.md#on-windows)). Commands without protection run in Git Bash where Git for Windows (or another bash) is installed, and otherwise in Windows PowerShell. The requirements below matter only for installing from source (by hand or via the installer's fallback):

1. **Git for Windows ≥ 2.40** (https://gitforwindows.org), needed for the source install path. Where it is installed, room commands without protection run through its `bash.exe`, which is discovered automatically from your Git installation, whether machine-wide (`C:\Program Files\Git`) or per-user (`%LOCALAPPDATA%\Programs\Git`, the no-admin install), or on `PATH`; without it or another bash (WSL's doesn't count), they run in Windows PowerShell.
2. **Node.js 20.6+ (LTS recommended) and npm** (https://nodejs.org), needed for the source install path only; the prebuilt archive bundles its own Node runtime.

One-time Git settings before cloning (long paths matter because `node_modules` trees exceed the 260-character `MAX_PATH`); clone into a folder your user owns (for example under `%USERPROFILE%`), never into `C:\` or `C:\Program Files`:

```powershell
git config --global core.longpaths true
git config --global core.autocrlf false   # the repo's .gitattributes manages line endings
```

Developing from a clone without a global install? Use the shell-independent forms: `node bin\exxperts-web.cjs` and `node scripts\exxeta-web.mjs` (dev web app with server + Vite UI). The bash launchers in `scripts/` also work from Git Bash.

## 2. Connect your AI

Open **AI models** in the web app.

- **Claude or ChatGPT Plus/Pro:** click **Sign in** on the provider's row. The provider's login opens in a new browser tab; complete it there and the page updates by itself. Your sign-in is saved unencrypted in a file on this computer, in exxperts' data folder (`~/.exxperts/agent/auth.json`, unless you use another profile or moved that folder), and exxperts uses it to sign in to that provider.
- **OpenAI-compatible gateway (or any other provider):** on the same page, choose **Add provider**. For a gateway, choose **Add gateway**, give it a name, enter its base URL and API key, load its models and approve the ones your rooms may use. Details: [Provider setup](provider-setup.md).

Signing in is enough: the provider's models join the model pickers, and the **Default models** on the same page start on the first provider you sign in to. Each room can pick its own model later in **Room settings, General**. If a room's model's provider is signed out later, the room waits until you sign in again or choose another model.

## 3. Create your first room

In Rooms, create a room. A room is a persistent colleague: it keeps its own memory, workspace, and conversation threads.

Try this:

1. Chat normally: ask it to help with something real.
2. Tell it something worth keeping: *"I prefer concise summaries."*
3. Paste a screenshot straight into the message box with Cmd+V (Ctrl+V on Windows): it stages as an attachment, exactly as if you had added it through Files.
4. Paste formatted text from another app with Cmd+V (Ctrl+V on Windows): its headings, lists, bold words and links land in the message box as markdown you can edit; plain text pastes exactly as before.
5. Pause for a few minutes. The room learns from the chat by itself, and a line under its answer says what it saved, such as "Saved to memory: Prefers concise summaries." Press the line to see the note on the Memory tab, with **Undo** to take it back.

Each change the room makes shows as a line in the chat, with **Undo**. To correct a fact, say the new one; to make the room forget something, ask it in the chat. **Files and Memory**, at the top of the room, then **Memory**, shows every note, where it came from, and its History. The **Learning** switch under the message box turns learning off. The full story: [Memory](memory.md).

The app's Settings open with Cmd+, (Ctrl+, on Windows), and a room's settings with Cmd+Shift+, or the gear in the room.

### Order your rooms

With two or more rooms, All rooms shows a sort button at the top right. Choose **Last used** (the room where a message was last sent comes first, through whichever door, scheduled runs included; until a room is used after this update, its most recent conversation stands in; rooms never used follow, by name), **Name A→Z**, **Name Z→A**, or **Custom**. Custom opens arrange mode the first time, on the order you see; once an arrangement is saved, you drag a room to change it, and on a touch screen **Arrange…** in the button's menu reopens arrange mode. In arrange mode, drag each room into place or use the arrows on its card (on a touch screen, hold a room to drag it; with the keyboard, the arrow keys move the focused room, Home and End to the ends), then press **Done**. Escape leaves the order as it was; leaving All rooms keeps your new order. The order is saved with your rooms, not in the browser, so the desktop app, the web app and your phone all show the same one; a phone paired read-only sees it and cannot change it. Archived rooms stay in their own order, the newest archived first.

## 4. Give the room a workspace (optional)

In **Room settings, Files and folders**, choose the room's folder. Its file tools work in that folder and the folders you allow, and can read the skills that are on in the room; in a room without protection on Auto they reach any file you can reach, apart from exxperts' own data. Turn off **Can change files** and, while protection is on, the room can only read. On a Mac and on supported Windows 11 computers, the room's commands start on, running without asking, inside its protection: they can't change your files outside the room's folders or reach a website you haven't allowed, apart from Python's package site. The chip under the message box switches between Ask, Semi and Auto; on Auto they also reach public websites without asking. They can still delete whole folders inside it, so keep work you care about in git or a backup. Elsewhere commands start off. Details: [Folders, commands and protection](workspace-and-bash.md).

macOS note: if the workspace is in a protected folder (Documents, Desktop, Downloads, iCloud Drive), macOS may block directory listing for the terminal that launched Exxperts. Check from that same terminal:

```bash
ls ~/Documents | head
```

If that fails with `Operation not permitted`, grant your terminal access in System Settings → Privacy & Security → Files and Folders, or choose a non-protected folder.

## Where your data lives

| Path | Purpose |
| --- | --- |
| `~/.exxperts/app/` | Product state: rooms (memory, events, threads), schedules, usage, artifacts, feature config. |
| `~/.exxperts/agent/` | Runtime state: provider credentials, model config. |

These paths are for the standard profile in your home folder. With another profile or a moved data folder, the same folders sit inside that profile's folder; **Settings → Profiles** shows where, under **Data folder**.

Each room is a folder under `~/.exxperts/app/personalized-agents/<room-id>/`: its constitution, durable memory and archive, full event history with content fingerprints, and saved threads, all in plain files you can read.

## Back up and move your rooms

Backing a room up or moving it to another machine is a copy of its folder; its scheduled tasks are kept outside that folder and don't come along:

1. Quit the app, so the room is not learning or saving while you copy.
2. Copy the room's folder, `~/.exxperts/app/personalized-agents/<room-id>/`, to the same path on the other machine (or archive it: `tar -czf my-room.tgz -C ~/.exxperts/app/personalized-agents <room-id>`).
3. On the other machine, install Exxperts and sign in to the **same provider**: the room's models and its open conversation's model come from it. Without it, pick another model in **Room settings, General** and switch the open conversation too.
4. The room's folder settings come along with it: its folder, its extra folders, what it may do there, its commands setting and whether protection is on. Where the same folders exist on the other machine, the room can use them right away, so check **Room settings, Files and folders** there first. The section warns when the saved folder isn't found on this machine.

The room appears in Rooms automatically; no import step. Copying the whole data folder backs up everything, credentials included: by default `~/.exxperts/` and, beside it, `~/.exxperts-<name>/` for each other profile. Treat that copy as sensitive.

## Uninstall

Desktop app: quit it from the tray, then delete the app (macOS: drag it out of Applications; Windows: uninstall from Settings, or just delete the portable folder). Terminal install: stop the server with `Ctrl-C`; if you installed the package globally, `npm uninstall -g @exxeta/exxperts-app`. Your rooms and credentials stay in exxperts' data folder (by default `~/.exxperts/`, and `~/.exxperts-<name>/` for each other profile; **Settings → Profiles** shows where). Delete those only if you want to erase your rooms and sign-ins; after a move, check the folder it moved from too.

## Going further

- [How Exxperts works](how-exxperts-works.md): the architecture of rooms, prompt layers, and how memory changes.
- [Memory](memory.md): how a room learns, how to correct and forget, and where memory is stored and sent.
- [Provider setup](provider-setup.md): all provider paths in detail, and which model a room uses.
- [MCP client support](mcp.md): connect MCP tool servers.
- [Web search](web-search.md): built in, no setup. Rooms signed in with a Claude or ChatGPT plan search through that provider unless you switch that off. Other rooms use the app's own search: DuckDuckGo, or your own SearXNG if you choose it (DuckDuckGo stands in when SearXNG doesn't answer), or none if you switch it off. A gateway model you marked for web search can also search through its gateway. SearXNG is the reliable path for heavy use or networks where DuckDuckGo blocks automated queries.
