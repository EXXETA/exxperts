<!-- guide -->
# Privacy

Your rooms live on your computer. What you write goes to the AI you connected, because it writes the answers. This page says what else leaves the computer, when, and to whom.

The exxperts you install is for one person.

## What stays on my computer?
<!-- ask: is my data private; can other people see my rooms; who can read my rooms; is it local; is my data in the cloud; where is my data stored; does exxperts upload my files; offline; gdpr; dsgvo -->
<!-- open: settings/privacy -->

Your data stays on your computer. Your rooms are files there: chats, notes, files, scheduled tasks, sign-ins and usage numbers. There is no exxperts account, and we keep no copy. Nobody else can come into your rooms from outside, only a phone or a computer that you connected yourself.

What you write does go to [the company of your AI](#what-does-the-ai-company-get-and-when), because it writes the answers.

Your voice stays too. Exxperts turns speech into text on your computer and doesn't keep the recording. The text then goes to the AI like a message you typed. [Notes from a recording](recordings.md) work the same way.

Three things follow from this:

- Nobody can get your rooms back for you if the computer is lost. [Keep a copy](copy-and-move.md).
- Whoever can use your account on the computer can open your rooms.
- Your phone shows what is on your computer. It gets there [over your own private connection](phone.md).

**Settings → Privacy and data** has the short version of this page.

## What does the AI company get, and when?
<!-- ask: does the AI provider see my files; is my data sent anywhere; who can read what I type; what is sent to openai; what does claude see; does the ai read my files; are my notes sent; who reads my chats; what leaves my computer -->

For each answer, the company behind the room's AI gets the chat, the room's instructions, its notes, and the files and pages the room reads for you. A small text file you attach (up to 4 KB) goes along with the message it came with. Any other file the room doesn't open isn't sent.

The AI also gets something at these moments:

| When | What it gets |
| --- | --- |
| A room learns from the chat | The new part of the chat and its notes, without the secrets exxperts recognises. If you chose another company's AI to take the notes, it goes there |
| A new room needs a name | Your first message |
| You [ask all rooms](ask-your-rooms.md) | Notes of your rooms and what is still to do there |
| You ask about [something on your screen](menu-bar.md#what-does-exxperts-see-on-my-screen) | The words or the picture you were shown |
| You ask another room with `@` | The latest part of the chat, for the AI of that other room. Its answer comes back to this room's AI |
| A room from an older version of exxperts is updated, once, at your first message with **Learning** on | Its saved summaries, its notes, and the part of the chat it could still read |
| You have [notes made from a recording](recordings.md) | The words that were said, not the sound |
| A long chat is shortened | The older part of the chat, to a smaller model of the same company or to the chat's own. If you just changed to another AI, it can go there |

A room with another AI sends to that other company. If you ask several rooms at once, none of them gets another's answer. If a chat must stay with one company, don't ask rooms there that use a different one.

With **Learning** off, nothing is sent for learning. The chat still goes to the AI for its answers. What the company keeps, and for how long, is set by its own rules.

## Does the AI know my name?
<!-- ask: how does it know my name; signed with my real name; email address in the answer; what does claude code send; does it know who I am; my account; username -->

A room knows what you told it: the name it should call you by, what stands in its notes, and what you write. If you use exxperts under a name you don't want in a mail, tell the room which one to sign with.

Two things can still carry a name:

- A file or folder the room reads. The path of a folder on your computer often holds your user name.
- A Claude plan. Claude Code would add your account's email address to what Claude reads. exxperts has it left out. If your company switched off plugins in Claude Code, the address goes along, and the room is told not to use it.

The company of your AI knows your account in any case, because you signed in there.

## Which AI may learn from what I write?
<!-- ask: training; do they train on my data; opt out; is my chat used to train ai; which ai is most private; does chatgpt learn from me -->

It depends on the company and on how you pay it. Exxperts can't see or change that setting: you change it in your account there. These are the companies' own rules, and they change, so open the page before you rely on it.

| You use | May it learn from your words? |
| --- | --- |
| Claude plan | Only while you allow it in [your Claude settings](https://claude.ai/settings/data-privacy-controls) ([rules](https://code.claude.com/docs/en/data-usage)) |
| Anthropic key | No, unless you agreed to it |
| ChatGPT plan | Yes, until you [turn it off](https://help.openai.com/en/articles/7730893-data-controls-in-chatgpt). Business plans: no |
| OpenAI key | No, unless you agreed to it ([rules](https://help.openai.com/en/articles/5722486-how-your-data-is-used-to-improve-model-performance)) |
| GitHub Copilot, own plan | Yes, until you turn it off at GitHub ([rules](https://github.com/orgs/community/discussions/188488)) |
| GitHub Copilot, company plan | No |
| Gemini key without billing | Yes, and people may read it. Not in the EEA, Switzerland and the UK ([rules](https://ai.google.dev/gemini-api/terms)) |
| Gemini key with billing | No |
| Mistral key | It can, until you turn it off ([rules](https://help.mistral.ai/en/articles/347617-do-you-use-my-user-data-to-train-your-artificial-intelligence-models)) |
| OpenRouter key | Depends on the model, free ones above all ([your settings](https://openrouter.ai/settings/privacy)) |
| Your company's gateway | Ask your company |
| A model on your own computer | No, nothing is sent |

OpenAI doesn't say whether a ChatGPT plan counts differently when you use it through another app. Assume it doesn't.

## Is it safe to write about my health or my bank?
<!-- ask: safe to enter bank details; health information; medical; doctor; bank account; card number; what should I never write -->

What you write goes to the AI company as you wrote it. So:

- Never write passwords, PINs, bank or card numbers. The room doesn't need them. On a website, you type them into the page yourself.
- A room [notes your health only when you ask](memory.md#does-it-note-my-health-religion-or-politics). The AI that answers reads it all the same.
- For health or money matters, look first at [which AI may learn from it](#which-ai-may-learn-from-what-i-write). Don't use the free start for them.
- Turn **Learning** off in that room if none of it should become a note.

[A model on your own computer](gateways.md#use-an-ai-on-my-own-computer) sends the chat to no company.

## Can the makers of exxperts see anything?
<!-- ask: telemetry; tracking; analytics; does exxeta see my chats; spyware; do you collect data; crash reports -->
<!-- open: settings/privacy -->

No. Exxperts sends its makers no chats, no usage numbers and no crash reports. There is no account and no tracking.

The one trace is a download. The app, its updates and some of its parts come from GitHub, and GitHub sees the internet address of whoever downloads.

If you report a fault, you choose what goes into the report. Look through a log or a picture before you send it, because names from your rooms can be in it.

## Could somebody break in from outside?
<!-- ask: can someone hack it; hacker; break in; virus; is exxperts secure; open to the internet -->

exxperts isn't open to the internet: only this computer can reach it. [Phone access](phone.md) is off until you switch it on, and then only devices you paired get in.

The likelier dangers are nearer:

- Somebody uses your account on this computer. Give it a password, and lock the screen.
- A web page or a mail tries to mislead the AI. See [what a room can do without asking](#what-can-a-room-do-without-asking-me).
- A program that you or a room started. exxperts doesn't look for viruses.

## What does exxperts contact by itself?
<!-- ask: background connections; phone home; which servers; network; block internet; urls -->

Exxperts asks a few places without a press from you. None of them gets anything from your rooms.

| What for | When | Where |
| --- | --- | --- |
| New version of the app | Desktop app only: at the start and every six hours | `api.github.com` |
| Word lists for the spelling check | Desktop app on Windows and Linux only: when the list for your language is missing | Google's `redirector.gvt1.com`, sometimes another address of `gvt1.com` |
| New versions of skills you got from a website | A few minutes after the start and once a day, and when you open **Settings → Skills** | The site each one came from |
| The models of a key (Anthropic, OpenRouter), Copilot or a gateway | After the start, daily, when you connect it or open its models, and when one is missing | That company |
| How much of your Copilot plan is used | While you look at **Usage**, every ten minutes at most | GitHub |
| Your ChatGPT or Copilot sign-in, renewed | When it runs out | OpenAI or GitHub |
| Whether your connectors work | When you add one, sign in, or open **Settings → Connectors**, and sometimes when a room that has it opens | The connector's own server |
| A browser for your rooms, about 200 MB | When you press **Download** in a room's **Browser**, and then once a week at most while rooms use that browser | Google's `googlechromelabs.github.io` and `storage.googleapis.com` |
| Python, for work with files | Desktop app only: at the first answer of a room that may run commands, and after an update that changes it | `releases.astral.sh`, `pypi.org`, `files.pythonhosted.org`, sometimes `github.com` |
| A newer version of your own search, if you set one up | After the start | Docker Hub |

If a room is waiting for a mail, exxperts asks your mail provider every five minutes. It does so only when you set that up.

## Do updates download by themselves?
<!-- ask: automatic updates; auto update; update without asking; background download; turn updates off -->

Not those of the app: they download only when you press **Install and restart**. The Windows zip opens the download page instead. A skill updates itself only if you turned that on for it. Claude Code comes from Anthropic's `claude.ai`, only when you press **Get Claude Code** or **Update it**.

What an install from the terminal downloads is in [Running exxperts](operations.md#what-an-install-or-a-check-downloads).

## Which addresses must a firewall allow?
<!-- ask: domains to allow in the firewall; allow through a firewall; allowlist; whitelist; company network blocks it; proxy for the app -->

On a network that allows only listed sites, exxperts needs these:

| For | Addresses |
| --- | --- |
| Answers | Those of the AI you connect. The company names them |
| Web search | Those of your AI. `html.duckduckgo.com` too, for an AI without a search of its own |
| Updates of the app | `api.github.com`, `github.com`, `release-assets.githubusercontent.com` |
| Python, for work with files | `releases.astral.sh`, `pypi.org`, `files.pythonhosted.org` |

Websites, connectors and voice files need their own, see [What goes out when I use something?](#what-goes-out-when-i-use-something)

Your AI and web searches go through your company's proxy where one is set. The web pages a room opens don't yet, so exxperts must reach those directly. [Use exxperts behind a company proxy or firewall](install.md#use-exxperts-behind-a-company-proxy-or-firewall) says more.

## What goes out when I use something?
<!-- ask: what is sent to the internet; what does exxperts send; does voice go to the cloud; what does web search send; what does a connector see; duckduckgo; push notifications privacy; who gets my search words -->

When you use one of these, exxperts sends something to the internet, to the place you would expect.

| You use | Who gets what |
| --- | --- |
| Web search | Your search words: the company of the room's AI, or DuckDuckGo where that has no search or doesn't answer. Or [the search you chose](web-search.md#who-sees-what-i-search-for) |
| [Making a picture](chat.md#make-or-change-a-picture) | Its words and the pictures to change: the company the question names |
| Your own search, started from Settings | Docker Hub, to download the search program |
| A website | The site gets the address asked for and what the room types there |
| An everyday app or connector | Its provider gets what the room asks for or sends |
| Voice, the first time | GitHub, to download the voice files. The Mac extra **Understands you better** comes from Hugging Face and npm |
| Notifications on your phone | The phone's maker gets a wake-up without names or words |
| Phone access | Tailscale, your own program, connects the devices. A secure address puts your computer's name in a public list |
| Looking for skills | The site they come from, mostly GitHub |
| The Linux computer on a Mac | GitHub and Ubuntu, for the download and for programs a room installs |
| GitHub Copilot, the first time | npm, to download GitHub's own program |
| An OpenRouter key | OpenRouter also learns that the request comes from exxperts |
| A web page a room made or you added | Drawing and style tools come from a few public sites. [More about such pages](#what-can-a-web-page-a-room-made-send) |

A connector can come with a program of its own. Exxperts downloads it from npm or PyPI, and its maker decides whom it contacts. Add only [connectors](mcp.md) you trust.

## What can a web page a room made send?
<!-- ask: what does run this page mean; run this page; is it safe to open an html file; html page a room made; can a page leak my data; web page I added; cdn; why do I have to press run this page -->

This is about a web page that a room made for you, or that you added as a file.

- A page that runs [under an answer](files.md#use-a-web-page-in-the-chat) by itself can't reach the internet at all, nor the app, your chats or your files.
- When you press **Run this page** or open the file, it may load drawing and style tools from a few public sites, such as `cdn.jsdelivr.net`. They see which address it asks for, and a page made to trick you can put words from the page in it.
- In Firefox and Safari, in an older Chrome or Edge, and on an iPhone, such a page could send its words to anyone. So there it runs only when you press **Run this page**.
- Before you press it, the browser may still contact an address written in the page. A page made to trick you can hide a few words in that address.

If you don't trust a page, don't open it.

## What does a room ask me before it does it?
<!-- ask: what does it never do without my yes; can it buy things; will it send emails by itself; is it safe; permission; can the ai go rogue; approve -->

A room asks you before it does any of these, also when you let it work by itself:

- pay, book, order, publish, delete or send a message on a website
- send a mail, or change or delete something in your mail, calendar, Slack, Google, Notion or Linear
- use a folder you didn't give it, as long as the room's protection is on

On some websites that [can fail](browser.md#does-it-ask-before-it-pays-or-books), so stay with it when money is involved.

A room never types a password, a code or a card number. It asks you to type it in [its browser](browser.md), and the AI doesn't get to read what you typed.

A yes to such a question counts only when you press it. Saying "yes" in a call isn't enough. When nobody is there to answer, as in a scheduled task at night, what would need your yes isn't done. A mail or a change in your calendar is kept for you, to send or refuse later.

## What can a room do without asking me?
<!-- ask: risks; what could go wrong; prompt injection; can a website steal my data; unprotected; worst case; auto mode -->
<!-- open: room-settings/may-do -->

A room does these by itself:

- reads, changes and [deletes files](#can-a-room-delete-or-change-my-files) in the folder it works in, and runs commands there if they are protected
- takes notes while **Learning** is on
- searches the web, and looks things up in the mail and calendar you switched on for it
- starts a [long job](jobs.md), and sets a reminder when you named one day and one time

Words can leave without a question:

- A search can carry words that you wrote, and so can an address on a site you allowed. A room [asks before a search](web-search.md#why-does-it-ask-before-a-search) tells something from your files or mail, or a name from its notes, but can miss some. ChatGPT and some gateways search inside their answers, and can carry a word from the notes without a question.
- A room on **Auto** [opens every public website](workspace-and-bash.md#let-a-room-open-websites-without-asking). So does a long job after **Open them**, or after **Start** on its plan, until it is done. Both still ask before words from your files, mail or notes go to a new site or into a search, but can miss some. On **Semi** or **Asks**, a room asks before each new website.
- A command can send what it reads to a site you allowed, and to Python's package site.
- A connector tool you set to **Always allow** doesn't ask again.

**Settings → Privacy and data → What rooms may do** shows [how each of your rooms stands](settings.md#see-what-each-room-may-do).

The least careful setting is [**Full access**](workspace-and-bash.md#auto-semi-and-asks). It runs commands on your whole computer, can send what it reads anywhere, and asks almost nothing. Only you can turn protection off, at the computer. [Folders, commands and protection](workspace-and-bash.md) explains both.

A web page or a mail can hold text written to mislead an AI. For work with private files, leave the website questions on and read them before you say yes.

## Can a room delete or change my files?
<!-- ask: can it delete my files; can it change files on my computer; can it break something; will it overwrite my documents -->
<!-- open: room-settings/may-do -->

Yes, in the folder it works in and in others you gave it, and mostly without asking. Your other files stay closed to it while the room's protection is on.

- To let a room only read your folder, open **Room settings → What it may do**, press **Change files** and choose **No**.
- For a file the room changed, exxperts keeps [earlier versions](files.md#get-an-earlier-version-back), and a file it deletes can be [put back](files.md#delete-a-file) for 30 days.
- Without protection, a command can reach and delete everything you can. The room then asks before each one, unless you chose **Auto**.

Keep a backup of what matters, and give a room a copy rather than the only original.

## Where are my chats and files stored?
<!-- ask: where are my chats stored; where are my files; data folder; where is the exxperts folder; .exxperts; path; find my chats on disk; storage location; backup folder -->

On your computer, in your home folder. That is the folder with your name, such as `/Users/you` or `C:\Users\you`. `~` stands for it.

| Place | What is in it |
| --- | --- |
| `~/.exxperts` | Chats, notes, files you added to a chat, earlier versions of files, settings, usage numbers, sign-ins |
| `~/.exxperts rooms` | Files your rooms made while you had chosen no folder for them, one folder for each room |

Both folders are hidden. On a Mac, press <kbd>⌘⇧.</kbd> in the Finder to see them. You don't need to: **Files** beside a room's chat shows its files.

A folder you chose for a room stays where it is, and what the room makes lies there. [Profiles](data-profiles.md) have a folder of their own each. If you moved the data to another drive, `.exxperts` is there, and `.exxperts rooms` for rooms made since lies beside it.

You can read everything there. Don't change files by hand while exxperts is running.

## Is anything encrypted?
<!-- ask: login for the web page; is there a password or login; encryption; are my chats encrypted; end to end; password protect a room; lock the app; stolen laptop; https -->

Your [keys and sign-ins](#where-are-my-passwords-and-sign-ins-kept) are. Your chats, notes and files on the computer aren't encrypted by exxperts. There is no password for exxperts itself or for a room. Only browsers you let in can open it. Turn on your computer's own disk encryption: FileVault on a Mac, BitLocker or device encryption on Windows. Then a stolen computer gives nothing away while it is locked or off.

What travels is encrypted. Exxperts talks to the AI companies over https, and to your phone through Tailscale's encrypted connection. An address you typed in yourself that starts with `http://` isn't encrypted.

The AI company can read what it gets. It has to, to answer.

## Where are my passwords and sign-ins kept?
<!-- ask: api key stored; is my key safe; keychain; credentials; mail password; token; auth.json; secrets -->

Passwords and sign-ins stay on your computer, in your own home folder. They are locked with a key that lies in your computer's own key store: the Keychain on a Mac, its counterpart on Windows and Linux. So a backup, or a cloud folder you moved the data to, holds nothing that can be read or used elsewhere.

| What | Where |
| --- | --- |
| Sign-ins and keys for AI | A file in `~/.exxperts/agent`, locked |
| Claude plan | With Claude Code, not with exxperts |
| GitHub Copilot | With GitHub's own program, in the computer's key store. In a plain file only if you said yes to that |
| Mail and calendar passwords, the sign-in with Google | The computer's key store, if it has one. The app's page in **Settings → Connectors** says which |
| Slack, Notion, Linear and all other connectors, also their keys | Files in `~/.exxperts/agent`, locked |
| Websites you signed in to in a room | The room's own browser files, locked |

A Linux computer without a key store, or with exxperts [as a service](your-own-server.md), can't lock them. There they lie in files only your account can read. The same goes for keys you wrote into a file of another program, such as `~/.config/mcp/mcp.json`.

A key goes only to the company it belongs to. A room's protected commands can't read any of this. The lock protects a copy, a backup or a lost drive. It doesn't stop a harmful program that runs under your own account.

## My saved sign-ins can't be opened
<!-- ask: Your saved sign-ins can't be opened right now; your saved sign-ins are locked; Saved key can't be opened on this computer right now; Keychain is locked; keyring is locked; unlock keychain; signed out after a password change; saved key can't be opened on this computer -->

Then your computer's key store is locked or doesn't answer exxperts, so it can't get the key to your sign-ins. Nothing is lost.

- On a Mac, open the Keychain Access app, choose login on the left and unlock it with your Mac's password.
- On Linux, unlock your keyring, for example in the app Passwords and Keys.
- On Windows, sign out of Windows and in again.

Then press **Try again**, in the chat or beside the AI in **Settings → AI models**. You don't need to start exxperts again.

If it still can't be opened, such as on a work computer whose rules forbid it, press **Replace key** or **Sign in again** beside the AI in **Settings → AI models**. It works at once.

If the key store was reset, such as after a forgotten Mac password, its key is gone. exxperts then asks you to sign in to your AI and your connectors again. A connector that needs a key says so on its page in **Settings → Connectors**: press **Change key** there, or remove it and add it again. Your chats and notes aren't touched.

To see and end a room's website sign-ins, open **Sites and sign-ins** in the menu of its browser.

The link that opens exxperts in your browser works like a password. Don't send it to anyone.

## I typed a password into the chat. What now?
<!-- ask: leaked secret; pasted an api key; delete a message; sent something private by mistake; remove from history; credit card in chat -->

Change that password. It went to the AI company with your message, and deleting the message here doesn't take it back there.

Then clean up on your side:

1. Ask the room "forget the password I just wrote", or delete the message.
2. Look in the room's **Memory** to see whether it became a note.
3. If you saved a copy of your rooms since, delete it and save a new one.

Exxperts leaves out passwords, keys and card numbers it recognises when a room learns. It can miss one that looks like an ordinary word. The chat itself keeps what you wrote.

## How do I send as little as possible?
<!-- ask: most private setup; confidential; sensitive data; work with client data; private mode; local model; ollama; turn off internet -->

Connect an AI that fits what you write. A model on your own computer sends nothing to an AI company, and your company's gateway keeps it with your company. [Connect your AI](provider-setup.md) has the steps.

- Turn **Learning** off in a room for anything that shouldn't become a note.
- Choose **Off** in **Settings → AI models → Web search**.
- Give a room only the folders and connectors it needs.
- Keep private and work rooms apart with [profiles](data-profiles.md).

A local model alone doesn't keep a room offline. Websites, search and connectors still go out when the room uses them.

## How do I delete a chat, a note or a room?
<!-- ask: erase history; right to be forgotten; delete my messages; delete private things -->
<!-- open: room/memory -->

Each has its own way, and none can be undone unless the app offers **Undo**.

- A note: ask the room to forget it, or delete it in **Memory**. [Memory](memory.md) says how far that reaches.
- All messages of a room: open **Room settings → Archive or delete** and press **Delete** at **Delete conversation**. Notes and files stay.
- A file: delete it in **Files**. One from a room's folder is kept for 30 more days, unless you press **Delete for good**. Earlier versions of files a room changed are kept as long. [Files](files.md#delete-a-file) has more.
- A room: [Delete a room for good](rooms.md#delete-a-room-for-good) says how, and what stays. Folders you chose are never touched.
- An AI: sign out or remove its key in **Settings → AI models**.
- An app or connector: remove it in **Settings → Connectors**. Its password goes too.

Its numbers in [Usage](usage.md) and the copies you saved also stay when a room is deleted.

What an AI company already received is deleted in your account there, by its rules.

## How do I delete everything?
<!-- ask: uninstall completely; wipe; remove all data; factory reset; start over; leave no trace; sell my computer -->

Removing the app leaves your rooms where they are. To delete them too, go in this order:

1. In each [profile](data-profiles.md), open **Settings → Connectors** and remove your connectors, so that their passwords leave the computer's key store. If the page says that one may still be there, unlock the key store and delete the entry it names, on a Mac in the Keychain Access app.
2. In **Settings → Phone access**, turn it off.
3. Quit exxperts, and remove the app as described in [Remove exxperts](install.md#remove-exxperts).
4. In your home folder, delete `.exxperts`, every folder that starts with `.exxperts-`, and the file `.exxperts.home.json`. On Windows, also delete `.exxperts.box`. On Linux, type `chmod -R u+w ~/.exxperts` in a terminal first, or a part of it can't be deleted. If you moved the data, delete it there too.
5. Messages you typed and never sent lie elsewhere. Delete the app's own folder, usually `~/Library/Application Support/exxperts` on a Mac and `%APPDATA%\exxperts` on Windows. If you used exxperts in a browser, delete that browser's data for `localhost`.
6. If you set up your own search, remove the container `exxperts-searxng` in Docker Desktop or OrbStack.
7. In your home folder, delete `.exxperts rooms`, once you have downloaded what you need from **Files**. If you moved the data, there may be another one beside it.
8. Delete copies you saved. Their names start with "Exxperts copy".

The folder `~/.agents/skills` can hold skills that other programs use as well, so check before you delete it.

Last, delete your chats and keys at the AI company, and take back the access you gave exxperts at Google, Slack, Notion, Linear or GitHub.
