<!-- guide -->
# What works on which computer

Exxperts runs on Macs, on Windows and on Linux, and a phone can open it. Not everything works everywhere. This page lists the differences, and what nobody has tried with the real thing yet.

What isn't in these tables works the same on all of them.

## Can I run exxperts on my computer?
<!-- ask: system requirements; does it run on my mac; windows 10 support; linux; chromebook; intel mac; m1; arm; supported systems; requirements -->

Exxperts runs on Macs, on 64-bit Windows 10 and 11, and on Linux. The desktop app is for Macs with an Apple chip, for Windows and for Linux on Intel and AMD processors. On other computers you install exxperts with one line in the terminal and use it in your browser.

| Computer | Desktop app | With one line in the terminal |
| --- | --- | --- |
| Mac, Apple chip | Yes | Yes |
| Mac, Intel | No | Yes, built on your Mac |
| Windows 10 or 11 | Yes | Yes |
| Windows on an Arm chip | Not tried | Not tried |
| Linux, x64 | Yes, tried on Ubuntu 24.04 and 26.04 inside another computer | Yes |
| Linux, Arm | No | Yes, built on your computer |

Where exxperts is built on your computer, it needs Git and Node.js 20.19 or newer, and the first install takes longer. [Install, update, remove](install.md) has the steps.

On a Mac, the Apple menu, About This Mac, shows the chip.

There is no app for phones, tablets or Chromebooks. A phone or tablet opens the exxperts [that runs on your computer](phone.md).

## What differs between Mac, Windows and Linux?
<!-- ask: feature comparison; missing on windows; missing on linux; mac only; does voice work on windows; platform differences; can linux do this; long jobs on windows -->

Chats, memory, files, jobs, scheduled tasks, web search, connectors and voice work on all three. These parts differ:

| | Mac, Apple chip | Mac, Intel | Windows 11 | Windows 10 | Linux |
| --- | --- | --- | --- | --- | --- |
| Update with one press | Desktop app | No | Desktop app | Desktop app | AppImage only |
| Rooms behind an icon by the clock | Desktop app | No | Desktop app | Desktop app | On most desktops |
| Ask a room from any program | Desktop app | No | Desktop app | Desktop app | On some desktops |
| Commands kept inside the room | Yes | Yes | From version 24H2 | No | New Ubuntu: with the .deb |
| Python comes with it | Desktop app | No | Desktop app | Desktop app | Desktop app |
| A Linux computer for each room | Yes | Yes, untried | No | No | No |
| A long job makes Office and PDF files itself | Yes | Yes | No | No | New Ubuntu: with the .deb |
| **Understands you better** | Yes | No | No | No | No |
| Runs without anybody signed in | No | No | No | No | Yes |

- "Commands kept inside the room" is the [protection](workspace-and-bash.md). Without it, commands start switched off, and each one asks you first.
- [Long jobs](jobs.md#can-a-job-run-commands) run on all of them. Making such files needs commands, and the room must allow them.
- The [Linux computer](linux-computer.md) needs macOS 14.5 or newer. You choose it for each room in **Room settings → What it may do**.
- Where no Python comes with it, rooms use your computer's, if any. Linux then needs [one line more](install.md#install-with-one-line-in-a-terminal) for Word and Excel files.
- On Linux, the icon by the clock needs a desktop that shows such icons. [Rooms in the menu bar](menu-bar.md#does-the-icon-work-on-linux) says which do.
- The zip file for Windows and [the .deb package for Linux](install.md#update-the-deb-package-on-linux) don't update themselves, but tell you about a new version.
- "Runs without anybody signed in" is for [a small computer that stays on](your-own-server.md).

## What does my computer need besides exxperts?
<!-- ask: do i need chrome; which browser; prerequisites; bubblewrap; git; what else to install; dependencies; tailscale; libreoffice -->

Exxperts starts without any other program. Some parts need one:

| For | You need |
| --- | --- |
| The [room's browser](browser.md) | Chrome, Edge or Chromium on the computer |
| [Your phone](phone.md) | Tailscale on the computer and on the phone |
| A Claude plan | Claude Code, up to date |
| [Protection](workspace-and-bash.md) on Linux | bubblewrap |
| Locked keys and sign-ins on Linux | A keyring, `secret-tool` and `dbus-send` |
| A room that turns a Word or PowerPoint file into a PDF | LibreOffice |

Without a browser on the computer, **Download** in a room's **Browser** gets one, about 200 MB.

An AI is the one thing you always need: a plan, a key, or [a model on your own computer](provider-setup.md).

## What can I do on my phone?
<!-- ask: phone features; android; iphone; ipad; mobile app; can i use voice on the phone; what is missing on the phone -->
<!-- open: settings/remote -->

A phone with full access can chat, make rooms, pick a model, search, correct notes, set up scheduled tasks and answer most questions. A phone set to viewing only reads rooms, their chats and their memory, without files and the room's browser.

| On the phone | |
| --- | --- |
| Chat, Memory, files from the chat | Yes |
| Speak to a room | Yes, with a secure address |
| Notifications | Yes, with a secure address. On an iPhone, only from the home screen |
| Watch the room's browser and take over | Yes |
| Without a connection | You can read what is open, and what you write goes out later |

Connecting an AI or an app, giving a room folders or commands, and most settings are done at the computer. [What I can only do on the computer](phone.md#what-i-can-only-do-on-the-computer) has the whole list.

None of this has been tried on a real phone yet, only in a browser that behaves like one. [Exxperts on your phone](phone.md) has the steps.

## What has been tried for real?
<!-- ask: is it tested; how reliable; is it stable; beta; which computers were tested; which ai works best -->

People have used exxperts on a real Mac with an Apple chip and on a real Windows 11 PC. Chats, commands, documents, scheduled tasks, dictating and talking with a room worked on both.

Four ways to connect an AI have answered with a real account: a Claude plan, a ChatGPT plan, an Anthropic key and a company gateway.

Everything else is checked by programs that press the buttons, with stand-ins for the AI, the mail server or the phone. Such a check finds many faults, but not all. The next two answers list what is known only that way.

## Which accounts and devices are untried?
<!-- ask: not tested; experimental; unproven; does gmail really work; is slack tested; was it tested on iphone; known risks -->

Nobody has tried these with a real account or a real device. They may work. Try them with something small first.

Accounts:

- mail, calendar, contacts, Slack, Google, Notion and Linear
- an answer from GitHub Copilot; signing in worked
- Claude Opus 5.6 and Claude Sonnet 5.6
- keys from OpenAI, Google Gemini, Mistral and OpenRouter
- the list of models that an Anthropic or OpenRouter key brings, and a model newer than exxperts
- paying or booking in a real shop

Computers:

- Macs with an Intel chip, and Windows 10
- The desktop app on a computer that runs Linux by itself, and on anything but Ubuntu 24.04 and 26.04. There, inside another computer, these weren't tried: the microphone, calls, and signing in to an AI
- Exxperts as a service on a rented Linux computer or an Arm board
- a very old or slow computer

Phones:

- iPhone, iPad and Android: pairing, the home screen, notifications and speaking
- losing the connection on the way, and getting it back

On Windows 11, these are still untried: phone access, connectors with a sign-in, and sleep.

## Which features are untried?
<!-- ask: not tested features; may not work; new features; experimental parts; limits of testing -->

Nobody has tried these on a real computer in everyday use:

- staying awake for a job, and catching up after the computer slept
- opening a file from **Files** in Word, Excel or PowerPoint on Windows
- changing [a text beside the chat](files.md#change-a-text-yourself) in Safari or Firefox, or using [a web page](files.md#use-a-web-page-in-the-chat) there. Safari and Firefox also miss one of the locks that keep the part that shows Word, Excel and PowerPoint files away from the internet
- [the question about words from your files](workspace-and-bash.md#why-does-it-ask-about-words-from-my-files), on Windows and with a page that tries to get round it
- [moving rooms](copy-and-move.md) between a real Mac and a real Windows PC, and bringing them in with Safari
- **Understands you better** for speech, inside the app. Its download is about 744 MB
- bringing in memory from a fresh export of ChatGPT, Claude or Grok. The checks use exports made by hand
- costs in **Usage**, held against a real bill
- **Get Claude Code** and **Update it** on a Mac or on Windows, which install Anthropic's program with a press
- long calls in a loud place
- [notes from a recording](recordings.md) of a real meeting, or with several voices on Windows. Made-up recordings worked on a Mac, on Windows and on Linux

If one of these fails for you, [Ask for help](troubleshooting.md#ask-for-help) says how to report it.

## What can't exxperts do?
<!-- ask: limits; missing features; not supported; can it do outlook; telegram; whatsapp; other languages; german interface; roadmap -->

Some things aren't possible at the moment, on any computer:

- Buttons and menus are in English only. You can write to a room in any language its AI knows.
- Speech is understood in English, German, French and Spanish.
- Outlook mail and Proton Mail can't be connected as everyday apps.
- You can't write to a room from Telegram or WhatsApp.
- Scheduled tasks can't run commands. Long jobs can't on Windows.
- A computer with its lid closed sleeps, and its rooms with it.
- Two computers don't keep their rooms in step by themselves. [Keep a copy, or move](copy-and-move.md#can-i-use-my-rooms-on-two-computers) names other ways.
- The file with a copy of your rooms has no password.
