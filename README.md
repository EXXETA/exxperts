<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web-ui/public/brand/exxperts-logo-negative.png">
    <img src="apps/web-ui/public/brand/exxperts-logo.png" alt="exxperts" width="180">
  </picture>
</p>

<p align="center">A free, open-source desktop app for getting work done with AI</p>

<p align="center">
  <a href="https://github.com/EXXETA/exxperts/releases/latest"><img src="https://img.shields.io/github/v/release/EXXETA/exxperts?color=EBFF59" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-8CA5FF" alt="License: Apache 2.0"></a>
</p>

<h1 align="center">An AI that learns as you&nbsp;work.<br>You see everything it&nbsp;learns.</h1>

<p align="center">
  A room learns from your chat by itself. Each time it does, a line in the chat says what it kept, and you can undo it. Correct it by saying so, make it forget by asking, and read every note, with where it came from, in the room's Memory tab.
</p>

<p align="center">
  <b>The memory is a file on your computer, and it works with the AI you already have.</b>
</p>

<p align="center">
  <a href="https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-mac-arm64.dmg"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/readme/download-mac-dark.png"><img src=".github/readme/download-mac-light.png" alt="Download for Mac (Apple silicon)" width="260"></picture></a>
  <a href="https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-setup-win-x64.exe"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/readme/download-windows-dark.png"><img src=".github/readme/download-windows-light.png" alt="Download for Windows (64-bit installer)" width="260"></picture></a>
</p>

<p align="center"><sub>Also as a <a href="https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-win-x64.zip">portable Windows .zip</a> · <a href="#install">Linux, Intel Mac and the terminal</a> · <a href="https://github.com/EXXETA/exxperts/releases/latest">All downloads</a></sub></p>

<!-- Picture owed: a room's chat with an answer and under it the line "Saved to memory: ...", beside the Memory tab's History showing that change with Undo. -->
<p align="center">
  <picture>
    <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset=".github/readme/hero-phone-dark.webp">
    <source media="(max-width: 600px)" srcset=".github/readme/hero-phone-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/hero-dark.webp">
    <img src=".github/readme/hero-light.webp" alt="The Weekly report room's memory draft, marked not saved: A week comparing the new reporting tool. Under What to keep: Adopting the new reporting tool for the weekly report, and The report goes out on Fridays at 10:00. Below are Save to memory, Edit and Discard." width="760">
  </picture>
</p>

<p align="center">The memory is a plain file on your computer. Each answer sends the conversation and the room's memory to the AI you choose, as any AI app does.</p>

<p align="center"><sub>One room per project or topic · Sign in with ChatGPT, Claude or GitHub Copilot, or use an API key or your company's gateway</sub></p>

## AI can read your chats, not your mind

An AI learns from what you type: what comes up often, what you asked last, what you spent an hour on. It can't see the meeting where you changed your mind. Say you spend a week asking about a new reporting tool because you are deciding whether to adopt it. Then, in a meeting, you decide against it.

In exxperts you see what the room learned when it learns it. Under one of its answers, a line says "Saved to memory: Evaluating the new reporting tool for the weekly report." After the meeting you write "We decided against the new reporting tool." The next line says "Changed in memory: Decided against the new reporting tool for the weekly report." Had it got something wrong, press the line, and **Undo** takes it back.

<!-- Clip owed: the reporting-tool story above: "Saved to memory: Evaluating the new reporting tool ...", then "We decided against the new reporting tool.", then "Changed in memory: Decided against ...", then a new day's "How do I send this week's report?" answered from the changed note. -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/remember-dark.webp">
    <img src=".github/readme/remember-light.webp" alt="A 21-second clip in the Weekly report room. After a question about the new reporting tool, press Remember. The draft keeps the line Adopting the new reporting tool for the weekly report. Press Edit, change that line to Decided against the new reporting tool, and save. In a new conversation, How do I send this week's report? gets: As before, from the spreadsheet: you decided against the new reporting tool. It goes out on Friday at 10:00." width="860">
  </picture>
</p>

## How it works

1. **Work in a room.** Ask, write and research as you would in any AI chat.
2. **It learns as you go.** A few minutes after an answer, the room keeps what you will need again as short notes by topic, and a line in the chat says what it saved. Press it to see the change, with **Undo**.
3. **It answers from what it knows.** The room starts from its notes, and looks up earlier chats when it needs to.

To correct a fact, say the new one. To make the room forget something, ask; the note is deleted at once, and the line under the answer has Undo. The **Learning** switch under the message box turns learning off: then nothing new is learned, and the room still uses its notes.

## Quick answers

- **Is it free?** Yes, and it needs no account with us. You pay only your AI provider, if it charges you.
- **Which AI does it use?** The one you already have. Sign in with a ChatGPT Plus or Pro plan, a Claude Pro or Max plan, or GitHub Copilot (GitHub's plan, not Microsoft 365 Copilot). Or use an API key, a code you create on the provider's website and pay for by use: Claude, OpenAI, Gemini, Mistral and OpenRouter work. Or connect your company's gateway. [All the ways in](#bring-your-own-ai).
- **Do I have to check what it learns?** No. Each change is one quiet line in the chat: look when you want, and press it for **Undo** when it got something wrong.
- **Memory or chat history: what is kept?** Both, on your computer. The chat stays, to read and search. The memory is the short notes the room learned from it. Asking the room to forget something deletes the note, not your messages. **Delete conversation** in the room's menu deletes the chat for good; the notes stay until you forget or delete them.
- **How is it different from memory in ChatGPT or Claude?** Like them, a room learns from the chat by itself, you can ask it to forget something, and each project keeps its own memory. What exxperts adds: every change has Undo right where it shows in the chat; every note says where it came from; the memory is a file on your computer; and it works with whichever AI you use.
- **Does one project's memory reach another?** Only when you ask. Each room has its own memory. Mention another room with @ and the answer comes from that room's memory.
- **Can I use it with confidential work?** Yes, with an AI provider your company allows for that data. Your messages and the room's memory go to that provider, under its terms for the way you connect, including whether it may train on them. What changes: you see each change the room makes to its memory and can undo it, it is stored on your computer, each project can have a room of its own, and nothing goes to us. [Where your data goes](#where-your-data-goes).
- **Who makes it?** [Exxeta](https://exxeta.com/en/exxperts). The people behind it are named [at the end of this page](#license-and-credits).

## One room per project or topic

<!-- Picture owed: Rooms as this version shows them. -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/rooms-dark.webp">
    <img src=".github/readme/rooms-light.webp" alt="Rooms, with six rooms: Contract review, Customer interviews, Japan trip, Product launch, Thesis on urban heat and Weekly report. Each shows when its memory was last saved, how many conversations are still to memorize, and its model and way in: a Claude API key, a ChatGPT plan, a Claude sign-in, a company gateway or GitHub Copilot." width="860">
  </picture>
</p>

A room is an assistant for one thing you keep coming back to: a project, a product, a course you teach, a thesis, a trip. It has its own instructions, memory, folder and choice of AI model, and its memory holds only what it learned in that room, what you added, and what you chose to bring when you made it from another room. It is a personal app: rooms are not shared with a team.

## Memory you can check

<!-- Picture owed: the Memory tab with notes by topic and their "From the chat, ..." lines, or History with Undo on each change. -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/history-dark.webp">
    <img src=".github/readme/history-light.webp" alt="One sorting's change to the Launch plan topic, from a room's History: the beta date 10 November struck through above 17 November, the code freeze moved from 30 October to 6 November with the line 'the newer date decides', and two added notes." width="860">
  </picture>
</p>

- **A line in the chat.** Every time the room learns or forgets, a line under the answer says what changed. Press it for **Undo**.
- **Where each note came from.** The Memory tab shows every note by topic, with a line such as "From the chat, 24 Nov" or "Per supplier-note.md, 3 Dec".
- **History.** Every change to a room's memory, newest first. A note added, changed, moved, pinned or archived has its own **Undo**; a note you asked the room to forget has it on its line in the chat; a note deleted for good can't come back.
- **Edit by hand.** Add, edit, pin or archive any note. A pinned note stays in view, and the room never changes it. An archived note can be brought back or deleted for good.
- **Secrets left out.** Passwords, keys, card and account numbers the room recognises are removed before it learns. The **Learning** switch turns learning off.

<details>
<summary><b>For developers: the memory is a Markdown file</b></summary>

A room's memory lives in one file, `~/.exxperts/app/personalized-agents/<room>/L1b/current.md`, and any editor can open it. Its notes are read with every message, within the room's memory size; the archive and earlier chats are searched only when a question needs them. Two notes, with their hidden lines shortened:

```markdown
### Launch plan

<!-- e: id=m-0002 kind=fact saved=2026-12-03 learned=2026-12-03 origin=chat -->
- Alex owns the Harbor beta launch, end to end; Sam leads engineering for the beta.

<!-- e: id=m-0004 kind=fact saved=2026-12-03 learned=2026-12-03 origin=chat -->
- Everyone on the waitlist gets in on the same day, so nobody hears about it second-hand.
```

Compared with a `CLAUDE.md` or rules file you keep by hand, a room writes it by itself from the chat and shows each change in the chat, with Undo. It does not feed Claude Code or Cursor; they can only read the file like any other. How the pieces fit: [How exxperts works](docs/how-exxperts-works.md) and [Memory](docs/memory.md).

</details>

## What a room can do

- **Search the web** through your AI plan's own search, DuckDuckGo, or a search engine you run yourself, and read the pages it finds.
- **Work in a folder you choose.** Its file tools stay in that folder and the folders you allow, except in a room without protection on Auto. On a Mac and on Windows 11 its commands do too, held there by the computer itself, and they reach a website only after you say yes, except Python's package site, unless you put the room on Auto, where public websites need no yes. There a new room's commands start on, running without asking. [Folders, commands and protection](docs/workspace-and-bash.md).
- **Draw charts, diagrams and formulas** right in its answer, and write files such as notes, tables and web pages into a folder you choose.
- **Use your tools.** Connect GitHub, Notion, Linear, Atlassian and more, or any MCP server, and switch each one on per room.
- **Learn skills.** Import skills from GitHub, including Anthropic's, update them when new versions come, and switch each one on per room.
- **Run on a schedule.** Daily, weekly or one-time prompts, while the app is running.

<details>
<summary>And three more</summary>

- **Ask your rooms** answers one question from the memory of all your rooms, or the ones you pick, and names the room each fact came from.
- **Phone access** opens your rooms on your own phone, over a private network you set up yourself. It is off until you turn it on. On a company computer, leave it off unless your IT team allows it.
- **Usage** shows how much you used your rooms, when, and what it cost, measured on your computer.

</details>

## Bring your own AI

| Way in | What you need |
|---|---|
| **ChatGPT** | A ChatGPT Plus or Pro plan. Sign in from the app. |
| **Claude** | A Claude Pro or Max plan. Sign in from the app. |
| **GitHub Copilot** | A Copilot plan. Sign in from the app. Its models include Claude where your plan has them. |
| **API key** | A key for Claude, OpenAI, Google Gemini, Mistral or OpenRouter. One OpenRouter key reaches the models of many other providers. |
| **Your gateway** | Any OpenAI-compatible address, such as a company LiteLLM or vLLM gateway. The app loads its models for you. |

Each room picks its own model in **Room settings, General**, under **Model**: it answers, and it makes the room's notes. You can change the model between answers, even in the middle of a conversation, and the room keeps its memory. When an answer fails, the room says why in plain words, and **Try again** picks up where it stopped. [Provider setup](docs/provider-setup.md).

Local model servers such as Ollama or LM Studio offer the same kind of address as a gateway, but we have not tested them with exxperts yet.

## Where your data goes

**Stored on your computer:** your rooms, their memory and conversations, the files they make, and your sign-ins, in `~/.exxperts` in your home folder. You can move that folder, for example into a synced folder, in **Settings, Profiles**. exxperts has no account, no server of its own, no analytics and no crash reports. Nothing goes to us.

**Sent out, only to do the work:**

- **To the AI provider you chose:** the conversation, the room's instructions and memory, and the files it reads. This happens with every answer, and when the room learns from the chat: then it sends the part of the chat it has not learned yet, with the secrets it recognises removed, and the notes closest to it. Once, when an older room is updated, its saved summaries, its notes and what the room still read of the chat that was open go too. With Learning off, nothing is sent for learning.
- **To a search engine and the sites it finds:** search terms go to your AI plan's own search, DuckDuckGo or a search engine you run, and the room opens the pages it needs. Search is on at first. To turn it off, go to **Settings, General**, and under **Web search** choose **Off** and switch off **Use the AI's own search**; a gateway model still searches while web search is ticked for it in **Settings, AI models**. Rooms can still open links you give them, search results, pages on sites you named or already allowed in that answer, and the sites listed for the room, and ask before opening any other address, unless the room is on Auto, where they open any public address.
- **To sites you allow for a room, to Python's package site (`pypi.org` and `files.pythonhosted.org`) from its commands, and from a room on Auto to any public website:** whatever its commands and its web reader send there, which can be anything they can read, such as the files in the room's folders. Where protection is off or not available, and for a command run outside the room, commands can reach any site.
- **To a connector's server:** when you add a connector, sign in to it or open **Settings, Connectors**, and when a room that has it switched on opens or uses it.
- **To GitHub:** the desktop app checks for a new version at launch and every six hours. An update downloads only when you choose **Install and restart**.

<details>
<summary><b>For IT and security teams</b></summary>

- **Local only.** The app's server listens only on this computer (127.0.0.1) and every request needs a sign-in token. Phone access, off by default, adds the person's own paired devices over a private tunnel they set up themselves. It is meant for a personal computer; on a company computer, company policy decides. [SECURITY.md](SECURITY.md) has the threat model.
- **Sign-ins and keys.** AI sign-ins and API keys are kept in `~/.exxperts/agent/auth.json`, connector sign-ins in `~/.exxperts/agent/mcp-oauth/`, and connector tokens in `~/.exxperts/agent/mcp.json`; none are in the system keychain. On Mac and Linux only the person's account can read `auth.json` (file mode 600); on Windows it has the user folder's permissions.
- **Memory.** A room learns from its chat by itself, on the room's own model, and shows each change in the chat. The **Learning** switch under the message box turns learning off per room.
- **Off by default:** remote access. Connectors and skills are switched on per room.
- **Files.** The room's file tools work only in the room's folder and the folders the person allows, and refuse a built-in list of secret files and folders, such as `.env` files, keys, `.ssh`, cloud logins and shell startup files, and the app's own data, except in a room without protection on Auto: there they read any file the person can reach, key files included, and change it while **Can change files** is on, but not in a folder set to **Can read**; the app's own data and the connector settings file `~/.config/mcp/mcp.json` stay closed to them, and a `.mcp.json` file can be read but not changed. The file tools can also read the skills that are on in the room.
- **Commands.** On a Mac, and on Windows 11 where Windows makes its sandbox available (x64, build 26100 or later; on build 26200, 26200.9278 or later), a room's commands run inside the operating system's sandbox: they change files only in the room's folders, can't read the person's other files or keys, and reach a website only after the person's yes, except Python's package site (`pypi.org` and `files.pythonhosted.org`), unless the person puts the room on Auto, where public websites need no yes and sites on the person's own network stay closed. The app calls this the room's protection. A new room with a folder starts with commands on, running without asking, inside it. Only the person can turn protection off for a room, at the computer, after a confirm; then each command asks first. Where protection isn't available, such as on Linux or Windows 10, commands start off; once turned on, each one asks first. In a room without protection, the person can choose Auto, after a confirm; the room then asks nothing: it runs commands, opens public websites and uses its connectors' tools, a tool set to Ask first included; only a tool set to Blocked doesn't run. [What it doesn't cover](docs/workspace-and-bash.md#what-protection-doesnt-cover).
- **Every other connection**, besides the list above:
  - Each saved gateway is asked for its model list and prices at start, once a day, and when a model is not found.
  - Sign-ins are refreshed with Anthropic, OpenAI or GitHub as needed. GitHub also serves Copilot's model list, the skills someone browses or imports, and ripgrep when a terminal install has none (the desktop app ships its own).
  - The repositories of skills someone added are asked for new versions when **Settings, Skills** opens (at most once an hour), and, with the person's git sign-in where needed, a few minutes after each start and once a day.
  - **Health Check** tests whether cdn.sheetjs.com can be reached when a source install lacks spreadsheet support, and reach the person's own search engine if one is set.
  - The desktop app's own Python, on a Mac with Apple silicon and on 64-bit Windows, comes from `releases.astral.sh` (GitHub if that fails), and its libraries from Python's package site. It is set up with the first answer in a room with commands on, once for each data profile, and again after an update that changes it. [Behind a company firewall](docs/workspace-and-bash.md#the-apps-own-python-behind-a-company-firewall).
  - Docker Hub, only if the local search engine is set up. A terminal install that builds from source downloads its npm packages and a headless Chromium.
  - Pages the person opens in a browser load their own resources.
  - Requests to OpenRouter name exxperts as the app.
- **Signed releases.** The Mac app is signed by Exxeta AG and notarized by Apple. The Windows installer is signed by Exxeta AG. Every release lists SHA-256 checksums and three software bills of materials. The terminal installers check the checksum before unpacking; if it does not match, they do not use that file and build from the GitHub source instead. A vulnerability scan runs every week.
- **Updates** never install by themselves. The desktop app checks GitHub for a new version and shows a notice; the download starts only when the person chooses **Install and restart**, and is checked against the SHA-512 in the release's update file. The portable Windows .zip has no **Install and restart**: its notice opens the download page.
- **Not there yet:** central policy management, a list of allowed providers, a managed install package, and a switch for the update check. Settings are per person.
- **Security reports** go privately to the addresses in [SECURITY.md](SECURITY.md).

</details>

## Install

**The app.** Download it for [Mac with Apple silicon](https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-mac-arm64.dmg) or [Windows 64-bit](https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-setup-win-x64.exe) (also as a [portable .zip](https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-win-x64.zip)). The Mac app is signed by Exxeta AG and notarized by Apple, and the Windows installer is signed by Exxeta AG; if Windows shows a SmartScreen notice for a new release, **More info** names that publisher. Then:

1. Open **Settings, AI models** and sign in. With a ChatGPT Plus or Pro plan or a Claude Pro or Max plan, that is all you need: no API key, no terminal. For Copilot, an API key or a gateway, choose **Add provider**.
2. In Rooms, create a room and give it a name.
3. Talk to it. It learns as you go, and a line in the chat shows each note it saves.

**The terminal**, for Linux and Intel Macs, or to run the app in your browser on Mac or Windows:

```bash
# macOS and Linux
curl -fsSL https://raw.githubusercontent.com/EXXETA/exxperts/main/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/EXXETA/exxperts/main/install.ps1 | iex
```

Then run `exxperts` and the app opens in your browser. Run the same line again to update.

If it misbehaves, `exxperts doctor` checks the terminal install and prints the fix.

<details>
<summary>Requirements and other systems</summary>

- Ready-made builds for macOS on Apple silicon, Windows x64 and Linux x64. On other systems the same line builds from source, which needs Git and Node.js 20.6 or newer.
- The app and the terminal install share the same rooms and memory in `~/.exxperts`, and one of them runs at a time.
- On Windows 11, protected commands in rooms need nothing else. Commands without protection, and commands run outside the room, use Git Bash where Git for Windows is installed and Windows PowerShell otherwise. The [Quickstart](docs/quickstart.md) has the Windows notes and the steps by hand.

</details>

## Measured

- **Tests.** GitHub runs the smoke tests on Linux, macOS and Windows for every pull request and every change to main; those that need a browser are skipped there.

## Docs and help

- **Start:** [Quickstart](docs/quickstart.md) · [Connect your AI](docs/provider-setup.md) · [How exxperts works](docs/how-exxperts-works.md)
- **Use:** [Memory](docs/memory.md) · [Folders, commands and protection](docs/workspace-and-bash.md) · [Connectors](docs/mcp.md) · [Web search](docs/web-search.md) · [Usage](docs/usage.md)
- **Trust:** [Security](SECURITY.md) · [What's new](CHANGELOG.md) · [All docs](docs/README.md)

Stuck? Run **Health Check** in the desktop app, or `exxperts doctor` on a terminal install, and open an [issue](https://github.com/EXXETA/exxperts/issues) with what it says.

## Contributing

Bug reports and ideas are welcome in [Issues](https://github.com/EXXETA/exxperts/issues). Before a larger change, open an issue so we can agree on it first. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup and the checks. Please report security issues privately, as [SECURITY.md](SECURITY.md) describes.

If exxperts is useful to you, a star helps others find it. To hear about new versions, choose **Watch**, then **Custom**, then **Releases**.

## License and credits

[Apache 2.0](LICENSE), free for personal and commercial use. exxperts is designed and built by **Borja Odriozola Schick** ([@borcho23](https://github.com/borcho23)) and **Fernando Pastor Alonso** ([@ferpastoralonso](https://github.com/ferpastoralonso)) at [Exxeta](https://exxeta.com). Its engine, the part that talks to the AI models and runs each answer's steps, is our modified copy of [Pi](https://github.com/earendil-works/pi) by Mario Zechner (MIT). It is bundled under `runtime/`, with Pi's license in [`runtime/LICENSE`](runtime/LICENSE) and the version our copy started from in [`runtime/NOTICE.md`](runtime/NOTICE.md). Connector logos come from [Simple Icons](https://simpleicons.org) (CC0) and belong to their owners.
