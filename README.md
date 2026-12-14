<p align="center">
  <picture>
    <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset=".github/readme/banner-phone-dark.webp">
    <source media="(max-width: 700px)" srcset=".github/readme/banner-phone-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/banner-dark.webp">
    <img src=".github/readme/banner-light.webp" alt="exxperts. Rooms that know your work. On your computer. With the AI you choose. Open lilac doors frame the wordmark." width="830">
  </picture>
</p>

<p align="center"><b>Check a draft, chart sales or write a report.</b><br>A room is your project’s AI assistant. See and undo what it learns as you chat.</p>

<p align="center">
  <a href="https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-mac-arm64.dmg"><picture><source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset=".github/readme/button-mac-phone-dark.png"><source media="(max-width: 700px)" srcset=".github/readme/button-mac-phone-light.png"><source media="(prefers-color-scheme: dark)" srcset=".github/readme/button-mac-dark.png"><img src=".github/readme/button-mac-light.png" alt="Download for Mac" width="48%"></picture></a>
  <a href="https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-setup-win-x64.exe"><picture><source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset=".github/readme/button-windows-phone-dark.png"><source media="(max-width: 700px)" srcset=".github/readme/button-windows-phone-light.png"><source media="(prefers-color-scheme: dark)" srcset=".github/readme/button-windows-dark.png"><img src=".github/readme/button-windows-light.png" alt="Download for Windows" width="48%"></picture></a>
</p>

<p align="center"><sub>Mac (Apple silicon) · Windows (64-bit) · <a href="#install">Linux and Intel Mac</a><br>Free and open source · No account with us · ChatGPT Plus/Pro, Claude Pro/Max, GitHub Copilot or an API key</sub></p>

<p align="center">Your notes live in a file on your computer.<br>For each answer, your AI provider receives the chat, the room’s memory and the files it reads.</p>

<p align="center"><a href="#see-what-the-room-learned">Memory</a> · <a href="#bring-your-own-ai">AI&nbsp;plans</a> · <a href="#where-your-words-go">Data</a> · <a href="#install">Install</a> · <a href="#questions-people-ask">FAQ</a> · <a href="#help-build-exxperts">Build</a></p>

<p align="center">
  <picture>
    <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset=".github/readme/rooms-phone-dark.webp">
    <source media="(max-width: 700px)" srcset=".github/readme/rooms-phone-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/rooms-dark.webp">
    <img src=".github/readme/rooms-light.webp" alt="All rooms shows Weekly report and Product launch with the time each was last used." width="830">
  </picture>
</p>

## One room per project

Keep your weekly reports in one room and your launch plans in another. Each has its own notes, instructions, folder and AI model. Rooms are personal. You don’t share them with a team.

**Work with files.** Open Word, PDF, Excel and PowerPoint files beside the chat. Ask the room to search the web, draw a chart or save a table.

**Ask another room.** Mention it with @ to get an answer from its memory. The newest part of this chat goes to its AI, even at another provider.

## See what the room learned

You mention when the report is due, and the room saves a note.

<p align="center">
  <picture>
    <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset=".github/readme/history-phone-dark.webp">
    <source media="(max-width: 700px)" srcset=".github/readme/history-phone-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/history-dark.webp">
    <img src=".github/readme/history-light.webp" alt="In the Weekly report room you say the report goes to the board on Fridays at 10:00. An arrow leads from Saved to memory to the same note in History, with Undo." width="830">
  </picture>
</p>

<p align="center"><b>Press the line under the answer to open History. Choose Undo there.</b></p>

A few minutes after an answer, the room saves short notes and shows what changed. It uses those notes in later answers and looks up earlier chats as needed.

- **Check a note.** See where it came from and edit it in the Memory tab.
- **Correct a fact.** With Learning on, tell the room what changed.
- **Pause learning.** Turn off Learning under the message box. The room still uses the notes it has.
- **Forget a note.** Ask in chat, even with Learning off. The room deletes the note and keeps the chat.

<details>
<summary><b>Open the memory file</b></summary>
<br>

A room's memory lives in one file, `~/.exxperts/app/personalized-agents/<room>/L1b/current.md`, and any editor can open it. The room reads its notes with each message, up to its memory limit. It searches archived notes and earlier chats only when it needs them.

[How exxperts works](docs/how-exxperts-works.md) and [Memory](docs/memory.md).

</details>

## Put work on a schedule

**Draft the report every Friday at nine.** Tasks can run once, daily or weekly while the app is running.

<p align="center">
  <picture>
    <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset=".github/readme/scheduled-phone-dark.webp">
    <source media="(max-width: 700px)" srcset=".github/readme/scheduled-phone-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/scheduled-dark.webp">
    <img src=".github/readme/scheduled-light.webp" alt="The calendar shows beta sign-ups at 08:30, a reading list on Thursday and the weekly report on Friday at 09:00." width="830">
  </picture>
</p>

For daily sign-ups, try **Only tell me when there’s something new**. Each task has its own Learning switch.

## Bring your own AI

**Switch models and keep your notes.** Choose a model in **Room settings, General**, even in the middle of a chat.

**Sign in** with ChatGPT Plus or Pro, Claude Pro or Max, or GitHub Copilot. A free ChatGPT account, a Gemini subscription and Microsoft 365 Copilot don’t work here. For Gemini, use an API key.

**Learning uses the room’s model** and counts toward your plan’s limits. With an API key, you pay by use.<br> [Provider setup](docs/provider-setup.md) · [Memory](docs/memory.md)

<details>
<summary><b>Supported plans and API keys</b></summary>
<br>

| Way in | What you need |
|---|---|
| **ChatGPT** | A ChatGPT Plus or Pro plan. Sign in from the app. |
| **Claude** | A Claude Pro or Max plan. Sign in from the app. |
| **GitHub Copilot** | A Copilot plan. Sign in from the app. Its models include Claude where your plan has them. |
| **API key** | A key for Claude, OpenAI, Google Gemini, Mistral or OpenRouter. One OpenRouter key reaches the models of many other providers. |

</details>

## Where your words go

<p align="center">
  <picture>
    <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset=".github/readme/data-phone-dark.webp">
    <source media="(max-width: 700px)" srcset=".github/readme/data-phone-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/data-dark.webp">
    <img src=".github/readme/data-light.webp" alt="Your computer stores rooms, chats, notes, files the rooms make and sign-ins in ~/.exxperts. For each answer the provider gets the chat, room instructions and memory, and files the room reads. For learning it gets the part of the chat the room hasn’t learned yet and the most relevant notes." width="830">
  </picture>
</p>

The room removes secrets it recognises before it learns. It can miss some, so keep secrets out of the chat. With Learning off, nothing is sent for learning.

**Exxeta receives none of your chat or notes.** exxperts has no account, no server of its own, no analytics and no crash reports.

<details>
<summary><b>Other connections and upgrades</b></summary>
<br>

- **Other rooms.** When you mention a room with @, its provider gets the newest part of your chat. Its answer joins this chat and goes to this room’s provider.
- **Upgrades.** Each older room updates its memory once, at your first message with Learning on. Its AI receives the saved summaries, the notes and the part of the open chat the room could still read.
- **Web search.** Your search terms go to your AI plan’s search service, DuckDuckGo or a search engine you run. The room opens the pages it needs. Search is on at first. [Web search](docs/web-search.md) says how to turn it off.
- **Commands and the web reader** can send anything they can read, including files in the room’s folders. They can reach sites you allow, Python’s package site (`pypi.org` and `files.pythonhosted.org`) and, on Auto, any public site. Commands can reach any site without protection or when run outside the room.
- **Connectors.** The app contacts a connector’s server when you add it, sign in or open **Settings, Connectors**. A room with that connector on also contacts it when the room opens or uses it.
- **App updates.** The desktop app checks GitHub at launch and every six hours. An update downloads only when you choose **Install and restart**. The portable Windows app offers the download page instead.

**Sign-ins, models and skills**

- Sign-ins are refreshed with Anthropic, OpenAI or GitHub as needed. GitHub also provides Copilot’s model list and the skills you browse or import.
- If you add a custom model server, the app checks its models and prices at startup, once a day and when it can’t find a model. Requests to OpenRouter name exxperts as the app.
- The app checks for updates to your skills a few minutes after each start and once a day. Opening **Settings, Skills** also triggers a check, at most once an hour.

**Setup and diagnostics**

- The desktop app gets Python from `releases.astral.sh` or, if that fails, GitHub. It gets libraries from Python’s package site. This happens with the first answer in a room with commands on for each profile, and again after an update that changes Python.
- **Health Check** tests whether cdn.sheetjs.com can be reached when a source install lacks spreadsheet support, and reaches your own search engine if one is set.
- Docker Hub is reached only if the local search engine is set up. A terminal install gets ripgrep from GitHub when it has none, and one that builds from source downloads its npm packages and a headless Chromium. Pages you open in a browser load their own resources.

[SECURITY.md](SECURITY.md)

</details>

## You set the limits

Connect GitHub, Notion, Linear, Atlassian or another service. Choose which rooms can use each connector.

<p align="center">
  <picture>
    <source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset=".github/readme/tools-phone-dark.webp">
    <source media="(max-width: 700px)" srcset=".github/readme/tools-phone-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/tools-dark.webp">
    <img src=".github/readme/tools-light.webp" alt="Update deal and Send email are set to Ask first. Delete contact is set to Blocked." width="730">
  </picture>
</p>

<p align="center"><b>Choose Always allow, Ask first or Blocked.</b></p>

Your choice applies in every room that uses the connector. A tool set to **Ask first** still asks unless you use **Auto** with protection off. Then only **Blocked** stops it.

If your instructions say what to send and where, a room can send it without asking again. Scheduled tasks can do this too, even while you’re away. The same tool settings apply.

**Skills** give a room instructions, templates or scripts to use. Import them from GitHub and enable them per room.

### Commands and websites

A room with a folder can run commands on your computer. **Keep a backup.** Commands can delete whole folders.

- **Mac and supported Windows 11 computers.** Commands start on and run without asking. Protection limits file changes to the room’s folders. New websites need your approval, except for Python’s package site. On Auto, public websites need no approval.
- **Linux, Windows 10 and other computers without protection.** Commands start off. If you turn them on, each asks first. A command you approve can reach any site.

**Phone access** is off until you turn it on, and updates never install by themselves.

<details>
<summary><b>How Ask, Semi and Auto work</b></summary>
<br>

With protection on, use the menu under the message box to choose how often the room asks. Python’s package site never needs approval.

- **Ask** asks before each command and each new website.
- **Semi** runs commands without asking and asks before a new website.
- **Auto** runs commands and reaches public websites without asking.

You can turn off protection for a room only at the computer, after confirming. Each command then asks first and can reach any site if approved. Without protection you can also choose **Auto** after confirming. The room then runs commands and uses tools without asking, even tools set to **Ask first**. Only **Blocked** stops a tool. File tools can then reach any file you can, keys included. Only the app’s own data stays closed to them.

You can also connect any MCP server, a service that gives a room tools to use.

[Folders, commands and protection](docs/workspace-and-bash.md) · [Connectors](docs/mcp.md)

</details>

<a name="install"></a>

## Get exxperts

<p align="center">
  <a href="https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-mac-arm64.dmg"><picture><source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset=".github/readme/button-mac-phone-dark.png"><source media="(max-width: 700px)" srcset=".github/readme/button-mac-phone-light.png"><source media="(prefers-color-scheme: dark)" srcset=".github/readme/button-mac-dark.png"><img src=".github/readme/button-mac-light.png" alt="Download for Mac" width="48%"></picture></a>
  <a href="https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-setup-win-x64.exe"><picture><source media="(max-width: 700px) and (prefers-color-scheme: dark)" srcset=".github/readme/button-windows-phone-dark.png"><source media="(max-width: 700px)" srcset=".github/readme/button-windows-phone-light.png"><source media="(prefers-color-scheme: dark)" srcset=".github/readme/button-windows-dark.png"><img src=".github/readme/button-windows-light.png" alt="Download for Windows" width="48%"></picture></a>
</p>

<p align="center"><sub>Mac (Apple silicon) · Windows (64-bit)<br><a href="https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-win-x64.zip">Portable Windows .zip</a> · <a href="https://github.com/EXXETA/exxperts/releases/latest">All downloads</a></sub></p>

The Mac app is signed by Exxeta AG and notarized by Apple. The Windows installer is signed by Exxeta AG.

**1. Connect your AI.** Open **Settings, AI models**. Sign in with ChatGPT Plus or Pro, or Claude Pro or Max. For GitHub Copilot or an API key, choose **Add&nbsp;provider** and approve the models you want to use.

**2. Make a room.** In **All rooms**, choose **New room** and give it a name.

**3. Try it.** With **Learning** on, tell the room *“I prefer concise summaries.”* Give it a few minutes. If it saves that preference, press the line under the answer to see the note in **History**.

Stuck? Run **Health Check** in the desktop app, or `exxperts doctor` on a terminal install.

<details>
<summary><b>Linux, Intel Mac or the terminal</b></summary>
<br>

Use the terminal on Linux and Intel Macs, or to run the app in your browser on Mac or Windows.

```bash
# macOS and Linux
curl -fsSL https://raw.githubusercontent.com/EXXETA/exxperts/main/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/EXXETA/exxperts/main/install.ps1 | iex
```

Then run `exxperts` and the app opens in your browser. Run the same line again to update. If it misbehaves, `exxperts doctor` checks the terminal install and prints the fix.

Ready-made builds for macOS on Apple silicon, Windows x64 and Linux x64. On other systems the same line builds from source, which needs Git and Node.js 20.6 or newer. The app and the terminal install share the same rooms and memory in `~/.exxperts`, and one of them runs at a time. The [Quickstart](docs/quickstart.md) has the Windows notes and the steps by hand, and [CONTRIBUTING.md](CONTRIBUTING.md) the setup for working on the code.

</details>

## Questions people ask

<details>
<summary><b>How does it differ from my AI app?</b></summary>
<br>

Each project has its own room. It learns from the chat by itself. You can ask it to forget a note.

- Use your existing AI plan or an API key. The room keeps its memory when you change models.
- Each change it makes to its memory shows as a line in the chat, and History has **Undo**.
- The memory is a file on your computer that any text editor can open.

</details>

<details>
<summary><b>What does it cost?</b></summary>
<br>

exxperts is free, and it needs no account with us. You pay only your AI provider, if it charges you. Learning counts toward your ChatGPT, Claude or GitHub Copilot plan’s limits. With an API key, you pay by use. Each older room updates once, at your first message with Learning on. The more it had saved, the more that costs. The **Usage** page shows what your rooms used, when, and what it cost, measured on your computer.

</details>

<details>
<summary><b>If I delete a chat, does the room forget?</b></summary>
<br>

No. **Delete conversation** removes the chat for good. Notes the room learned from it stay in **Memory** until you delete them or ask the room to forget them.

</details>

<details>
<summary><b>Can I use it with confidential work?</b></summary>
<br>

Yes, with an AI provider your company allows for that data. Your provider’s terms for the way you connect determine how it can use your chat and the room’s memory, including whether it can train on them. If you mention another room with @, the newest part of your chat also goes to that room’s provider.

</details>

<details>
<summary><b>Can it get things wrong?</b></summary>
<br>

Yes. Its answers and what it learns come from the room's AI model, so they are that model's judgement. When the room learns something wrong, press the line under the answer and choose **Undo** in History.

Passwords, keys, card and account numbers it recognises are removed before it learns, but a secret written another way may not be found, so keep secrets out of the chat.

</details>

<details>
<summary><b>Does it work without the internet?</b></summary>
<br>

You need a connection to your AI provider for answers. We haven’t tested local model servers such as Ollama or LM Studio with exxperts yet.

</details>

<details>
<summary><b>Can I use it on my phone?</b></summary>
<br>

**Phone access** opens your rooms on your own phone, over a private network you set up yourself. It is off until you turn it on. On a company computer, leave it off unless your IT team allows it.

</details>

## Help build exxperts

- **A bug or an idea?** Open an [issue](https://github.com/EXXETA/exxperts/issues). Before a larger change, open one first so we can agree on it.
- **Working on the code?** [CONTRIBUTING.md](CONTRIBUTING.md) has the setup and the checks.
- **A security issue?** Please report it privately, as [SECURITY.md](SECURITY.md) describes.

<details>
<summary><b>Run from source</b></summary>
<br>

Install Node.js 20.6 or newer and npm. On Windows, apply the Git settings in the [Quickstart’s Windows notes](docs/quickstart.md#windows-notes) first.

```bash
git clone https://github.com/EXXETA/exxperts.git
cd exxperts
npm install
npm run build
./scripts/exxperts-web     # dev web app (server + UI)
```

Run `npm run smokes` before you open a pull request. GitHub runs the tests on Linux, macOS and Windows for every pull request and every change to `main`. It skips tests that need a browser. [Contributing](CONTRIBUTING.md) covers the full review process.

</details>

[All docs](docs/README.md) · [What's new](CHANGELOG.md) · [Security](SECURITY.md)

<sub>[Apache 2.0](LICENSE), free for personal and commercial use · Made at [Exxeta](https://exxeta.com/en/exxperts) · Its engine is our modified copy of [Pi](https://github.com/earendil-works/pi) (MIT), bundled under `runtime/` with [Pi's license](runtime/LICENSE) · Connector logos come from [Simple Icons](https://simpleicons.org) (CC0) and belong to their owners</sub>
