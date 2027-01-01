<!-- guide -->
# Folders, commands and protection

A room does its work on your own computer, not in a cloud. It has one folder there, in
which it reads and writes files and runs commands: small programs that do a job, such as
making a PDF. Protection locks these commands into the room's folder, where the
computer allows it. On a Mac, a room can instead run them in [a small computer of its
own](linux-computer.md).

## What can a room reach on my computer
<!-- ask: can it see all my files; can a room see my whole home directory; whole computer; what does it have access to; permissions; security; sandbox -->
<!-- open: room-settings/may-do -->

A room reaches the folder it works in and the folders you add. Your other files stay
closed until you say yes to a folder. It opens public websites by itself, unless you
set it to [**Semi** or **Asks**](#auto-semi-and-asks).

This holds for its commands only where protection works: on a Mac, on most
Windows 11 PCs, and on Linux with [one extra package](#on-linux). Elsewhere, commands could
reach all your files, so they start switched off.

| | With protection | Without protection |
| --- | --- | --- |
| Commands in a new room | on | off |
| Your files outside its folders | closed | open to commands |
| New websites | the room opens public ones, its commands ask first | open to commands |
| [How it starts](#auto-semi-and-asks) | **Auto** | no commands, then **Asks** or **Full access** |

What protection can't do is under [What protection doesn't
cover](#what-protection-doesnt-cover).

## See and change what a room may do
<!-- ask: change what a room may do; set permissions for this room; what it may do; what this room is allowed; change permissions; permissions of a room; access to files, commands and the web; what does by itself mean; asks first or by itself; auto semi asks; where are the switches -->
<!-- open: room-settings/may-do -->

Press the room's name at the top of its chat, then **What it may do**. Each row ends in
how it stands, such as **Yes**, **Asks** or **No**. Press a row to change it: the choices say what
they mean.

![The page What it may do in a room's settings: change files, run commands, open websites and reach all your files, each with a yes, asks or no at its end.](pictures/workspace-room-settings.webp)

| Row | What you choose |
| --- | --- |
| **Change files** | whether it may change the files in its folders, or only read them |
| **Run commands** | [**Asks**, **Semi**, **Auto** or **Full access**](#auto-semi-and-asks), or [not at all](#let-a-room-run-commands) |
| **Open websites** | [goes with **Run commands**](#let-a-room-open-websites-without-asking) while they are on |
| **Private details in web searches** | [by itself, or after your yes](web-search.md#why-does-it-ask-before-a-search) |
| **Make pictures** | [by itself, or after your yes](chat.md#make-or-change-a-picture), once an AI you connected can |
| **Reach all your files** | whether [protection](#what-protection-keeps-a-command-from) keeps its commands away from them |
| **Where it works** | on a Mac: on your Mac, or in [a small computer of its own](linux-computer.md) |

Whatever you choose, it asks before it pays, books, publishes or sends mail. On some
websites that [can fail](browser.md#does-it-ask-before-it-pays-or-books).

A change counts at once. You make it at the computer, and while the room answers you can
only take things away. The choice for **Run commands** also stands [under the message
box](chat.md#what-stands-under-the-message-box), and so do [the room's
folders](#switch-between-folders). **Websites you
allowed** lists the sites you said yes to. Press one and choose **Stop allowing** to take it back.

## Where a room works
<!-- ask: where does the room save; the room's folder; Exxperts rooms; kept in exxperts; workspace; default folder; no folder; own folder -->
<!-- open: room/files -->

A room works in one place, and its name stands under the message box, at the left. What the
room makes lies there, and **Files** beside the chat lists it under the same name.

- **Until you choose a folder**, it says **Room folder**. The room makes files
  without any setup, and you open, download or delete them in **Files**. They lie on your
  computer, [out of sight](files.md#where-the-files-lie-on-my-computer).
- Once you choose a folder of yours, it says that folder's name. New files go there, where
  every program finds them.

A room from version 0.17 or earlier keeps the folder it had. If it had none, its commands
stay off: it asks you once a job needs them, or you turn them on under **What it may do**.

## Let a room work in a folder I have
<!-- ask: use my own folder; open a project; work on my documents; choose a folder; add a folder; where are the files it made before -->
<!-- open: room/files -->

There are three ways, all at the computer:

- In a room without messages, press **Work with a folder**.
- Under the message box, press **Room folder**, then **Choose a folder…**.
- Write it in the chat: "Work in my folder Garden." When the room asks, press **Choose
  folder**, pick it in your computer's own window, then press **Work here**. **Only this time**
  opens the folder for this one answer. For a folder in Desktop, Documents or Downloads, both
  buttons can stand there at once. The first time, **Work here** still opens that window.

The room can then read, change and delete the files in it. What it made before stays in the
**Room folder**, which **Files** lists too, and the room can still read it.

When a room changes or deletes a file there, you can take that back for 30 days: [See and
undo all a room changed](files.md#see-and-undo-all-a-room-changed). It asks first where
that isn't possible. Still, keep a backup of a folder that matters.

## Switch between folders
<!-- ask: change folder; switch folder; second folder; other folders; more folders; read only folder; allow changes; also allowed; which folders can it use; stop using a folder; remove access; what does +2 mean; tick; Work here; Work and change here; After this answer; Not found; back to the room folder -->
<!-- open: room/files -->

Press the folder's name under the message box. The menu shows every folder the room can use.
The tick is where it works, and beside each folder stands what the room may do there:
**Read and change** or **Only read**.

- Work in another one: press it. The tick moves there, **Files** shows its files, and new
  files go there. No file moves, and the folder it leaves is **Only read** from then on,
  unless you had set it to **Read and change** before.
- Add one: press **Choose another folder…**. The room works there at once.
- Change what it may do there, or stop: press ⋯ beside a folder. **Read and change** lets
  the room change files there and work on where it is. **Only read** keeps the room from
  changing it, but not on [**Full access**](#auto-semi-and-asks). **Stop using this folder**
  takes it off the list, with **Undo**. Your files stay.
- Go back to the room's own folder: press **Room folder**.

A small number beside the name, such as "Garden +2", says how many more folders the room can
use. Point at it to read their names. Two folders with the same name show where they lie, such
as "Trips (Documents)" and "Trips (Archive)".

Some rows say something else:

- **Work and change here**: you let the room only read this folder so far. A press lets it
  change files there while the tick stands on it.
- **After this answer**: the room is still answering. It goes on where it began, and works in
  the new folder from its next answer.
- **Not found**: the folder was moved, renamed or deleted, or its drive isn't connected.

In a room from version 0.17, folders that said **Read and change** keep that.

## Use a folder in OneDrive, iCloud or Dropbox
<!-- ask: onedrive folder; icloud drive folder; google drive folder on my computer; dropbox folder; cloud folder; synced folder for a room; sharepoint -->
<!-- open: room-settings/may-do -->

Yes, if the cloud's own program keeps the folder on this computer. Choose it
[like any other](#let-a-room-work-in-a-folder-i-have).

- What the room changes or deletes there changes in the cloud too, also for everyone
  you share the folder with. To let it only read, set
  **Change files** to **No** in **Room settings → What it may do**.
- If a file that is only in the cloud doesn't open, set the folder to stay on this
  computer in the cloud's program.
- On Windows, a room that asks for a folder in OneDrive can't offer **Allow this
  time**. You pick the folder yourself.

Without such a program, a room can reach Google Drive as an
[everyday app](everyday-apps.md#connect-google).

## When a room asks for another folder
<!-- ask: this room needs access to another folder; allow another folder; share a folder with a room; allow this time; allow for this room -->
<!-- open: room/files -->

When a job needs files from elsewhere, the room asks: "This room needs access to another
folder." You answer with one of these:

- **Allow this time**: until this answer ends.
- **Allow for this room**: it stands in [the menu under the message box](#switch-between-folders),
  where you can take it back.
- **Choose another folder** or **Choose folder**: you pick it yourself.
- **Not now**: no.

For a single file, your yes opens the whole folder it lies in. The question says
so.

For a folder it may only read so far, it asks: "This room wants to change files in
Kitchen." **Allow changes** gives it that folder to change, until you set it back to
**Only read** in the menu under the message box. Setting it to **Read and change** in that
menu while the question stands is a yes too. So is choosing the folder there, and the room
then works in it.

## Why can't I choose this folder
<!-- ask: no room can use that folder; home folder not allowed; whole disk; Library; folder refused; can't pick Documents -->

Some folders are closed to every room, since a mistake there could harm more
than your files. The app says which reason it is:

- your whole home folder or a disk, as it holds such places. Choose a folder
  inside it;
- places where keys, passwords or exxperts' own data lie;
- places other programs run from or keep their settings in, such as Library on a
  Mac;
- the computer's shared temporary folder.

On a Mac, the system may also block Documents, Desktop, Downloads or iCloud
Drive for exxperts. Allow it in the Mac's System Settings, under
Privacy & Security, Files and Folders.

## Which files stay closed
<!-- ask: passwords; .env; ssh keys; secret files; can it read my keys; API key in a file -->

A room's file tools don't open the usual key files, even inside its folder, and
its searches leave them out:

- `.env` files, also one called `prod.env`;
- private keys, key stores and password safes, such as `.pem`, `.p12` and `.kdbx` files;
- `credentials.json`, `client_secret.json`, `token.json`, `.pgpass`, `.htpasswd` and `.netrc`;
- the folder `.ssh`, and the sign-ins of cloud programs.

They go by a file's name. A password in a file called anything else, such as
`passwords.txt`, opens like every other file. They don't open exxperts' own data
either, except the skills that are on in the room.

Two exceptions matter:

- A command can read a secret file that lies in the room's folder or in a
  folder you allowed. Keep such files out of there.
- In a room on **Full access**, the file tools open key files too.

Files called `.mcp.json` hold connector settings. A room can read them in its
folders, and never changes them with its file tools.

## Let a room run commands
<!-- ask: turn on commands; terminal; bash; shell; run code; run a script; commands are off; install a program -->
<!-- open: room-settings/may-do -->

Open **Room settings → What it may do**, press **Run commands** and choose
[**Auto**, **Semi** or **Asks**](#auto-semi-and-asks). **No** turns them off. The room needs them for every file it makes for you:
Word, Excel, PowerPoint, PDFs, charts and whatever else a job needs. Where protection
works, it runs them by itself from the start. You never have to write a command: say what you want,
and the room picks one.

A room with commands off can ask: "Allow this room to run commands?" Without
protection, its button is **Turn on anyway**, since commands could then reach,
change or delete any of your files.

Where the room may change files, commands can also change and delete them in its folders. A command stops after ten minutes, unless the AI gave it
more time. With **Stop** you end the answer and its commands at once.

If the computer has no protection, commands work only while **Change files** stands on
**Yes**.

## Asks, Semi, Auto and Full access
<!-- ask: Auto, Semi and Asks; full access; the red word under the message box; let it do everything; Works by itself; Asks first; asks first or works by itself; works without asking; why does it ask me so much; approval mode; auto mode; semi mode; stop asking me; too many questions; run without asking; ask before every command; permission mode; the word under the message box -->
<!-- open: room-settings/may-do -->
<a id="asks-first-or-works-by-itself"></a>
<a id="auto-semi-and-asks"></a>
A room runs commands: small programs, for example to make a PDF. Under the message box, at the
right, stands when it asks you. Press the word to change it:

![The choice under a room's message box: Asks, Semi, Auto and, in red, Full access, each with one line, then What it may do.](pictures/workspace-how-much-it-asks.webp)

| | |
| --- | --- |
| **Asks** | Asks before commands and new websites |
| **Semi** | Asks before new websites |
| **Auto** | Works by itself in its folders, asks before mail and payments |
| **Full access** | Can change, delete or send any file without asking |

In all four, the room changes files in the folders it may change without asking. Set **Change
files** to **No** if it should only read them.

**Full access** stands in red, also under the message box. It is **Auto** with
[protection turned off](#turn-protection-off), and exxperts asks you first. A command can then do
anything you can on your computer, also pay or send without asking. Any other choice turns
protection on again and keeps the room to its folders.

The same choice is in **Room settings → What it may do**, at **Run commands**. You make it at
the computer, while the room isn't answering, and it counts from the next command on. New rooms
start on **Auto** where [protection](#what-protection-keeps-a-command-from) works, unless you
[chose **Asks** for them](settings.md#see-what-each-room-may-do).

What **Semi** and **Auto** still ask before:

- reaching a folder or file outside the room's folders;
- a command that wants to reach a new website. Python's package site is open, for installing
  libraries;
- every change in your mail, calendar, Slack, Google, Notion or Linear;
- paying, booking, sending, deleting or publishing in its browser, but
  that [can fail](browser.md#does-it-ask-before-it-pays-or-books).

On **Full access**, only the last two of these ask. Other connectors run without asking.

Where your computer [can't protect a room](#protection-isnt-available), there are only
**Asks** and **Full access**. New rooms run no commands there until you turn them on.

## What a room asks before it does something
<!-- ask: approve; run this command; what does this question mean; not now; allow; permission popup; yes doesn't work -->

Before a room does something on your computer that it may not do by itself, a question
opens over the message box, and the room waits. Read it, then press a button. **Not
now** is always the no.

| The question | What a yes does |
| --- | --- |
| "Run this command?" | runs this one command, once |
| "This room needs access to another folder." | opens that folder |
| "This room wants to change files in …" | lets the room change files in that folder |
| "Allow this room to run commands?" | turns commands on |
| "Give this room a small computer of its own?" | gives it a [small Linux computer](linux-computer.md), where it can install programs |
| "A command wants to reach …" | lets commands send and fetch there |
| "Open a page on …?" | opens a page the AI chose |
| "Tell … from your files?" | opens an address with [words of yours](#why-does-it-ask-about-words-from-my-files) in it |
| "Run outside this room?" | runs one command with all your rights |

- Most questions can be [answered with the
  keyboard](keyboard.md#answer-a-rooms-question-with-the-keyboard). Turning commands on,
  giving the room its own computer and running outside the room need a click.
- Writing "yes" does nothing. Any other message you begin after you saw the question
  means no, and the room reads it instead. One you had already begun waits.

## Websites
<!-- ask: allow a website; block internet; does it go online; a command wants to reach; pip install blocked; remove an allowed site; send my data -->
<!-- open: room-settings/may-do -->

In a room with protection, a command reaches a website only after your yes, whatever
else you switched on. The question warns you: "Anything commands can read in this room
could be sent there." **Allow this time** holds for this answer. **Allow for this
room** puts the site under **Websites you allowed** in **Room settings → What it may do**, where you
can take it back.

Python's package site (`pypi.org` and `files.pythonhosted.org`) needs no yes.

For a page that the room itself opens, not a command, it asks only when the AI chose
the address: [When does it ask before it opens a
website?](browser.md#when-does-it-ask-before-it-opens-a-website) A page that sends the
room on to another site asks again. One answer can ask for at most eight sites.

## What protection keeps a command from
<!-- ask: what can't a command do; restrictions; blocked; localhost; background program; environment variables; operation not permitted; access is denied -->

With protection on, a command can't:

- change or read your files outside the room's folder and the folders you
  allowed, nor exxperts' own data. In a folder marked **Only read** it changes
  nothing;
- reach a website you haven't allowed. A device on your own network is asked
  about like a website. Your own computer (`localhost`) and addresses that are
  only numbers are never reached;
- go on after the answer. What it left running is stopped;
- see exxperts' own sign-in, or keys that your computer keeps in environment
  variables.

It can read the installed programs, the system's own folders, the files you added
in the chat and the skills that are on in the room, without changing them. What
differs by system is under [Mac](#on-a-mac), [Windows](#on-windows) and
[Linux](#on-linux).

If a job fails because of this, the room asks you for the folder or the site it
needs. You can also say "Try it another way".

## Let a room open websites without asking
<!-- ask: stop asking for websites; Asks before commands; websites alone; allow all websites; open public websites without asking; trust the room; free internet -->
<!-- open: room-settings/may-do -->

A room on [**Auto**](#auto-semi-and-asks) opens public websites without a question. On **Semi**
or **Asks**, it asks before each new one.

While the room runs commands, **Open websites** in **Room settings → What it may do** says
**Same as Run commands**. With commands off, press it and choose **Yes** or **Asks**. A room from
before may stand on **Asks before commands**: it opens websites by itself and asks before each
command. There the row has its own choice too, until you choose **Auto**, **Semi** or **Asks**.

Where it opens them by itself, the room opens any public website, types there and sends small things
without a question. It still asks:

- before it [pays, books, deletes or publishes](browser.md#does-it-ask-before-it-pays-or-books), though that can fail;
- before a command reaches a new website;
- before [words from your files, mail or notes](#why-does-it-ask-about-words-from-my-files)
  go to a new website, or a file is put on a page there.

The last one can miss some words. So anything the room can read or remembers
could still be sent to a website, also while a scheduled task runs. A page with
hidden orders could try exactly that. Choose **Semi** or **Asks** in rooms with private files.

The choice counts at once. A question about a website that is open right now is then
answered with yes, for this time, if the room wouldn't ask it any more.

A room never opens a page on your own network this way. One that
[you allow by its name](browser.md#open-my-companys-intranet) opens in the room's browser
alone. Without protection, a room on **Auto** doesn't ask about your words either.

## Why does it ask about words from my files
<!-- ask: this tells; tell this site my words; why does it ask so much; the room wrote into this address; why does it still ask; private words; words from my mail; data leak; does it send my data to websites -->
<!-- open: room-settings/may-do -->

An address can carry words to a website, and so can what a room types on a page. In a
room that [opens websites without asking](#let-a-room-open-websites-without-asking),
exxperts looks at those words first. It asks when they come from your files, your
connected apps, a command, a page you are signed in to, a long text you pasted, another
room's answer, or the room's notes. The question names the words and where they are from: "Tell
hotel.example “Beatrice” from your files?" In the address, those words stand out.

Once the room has read such things in the chat, it can't open an address on a new site
that it made up from other words, with rows of signs, or with a number in place of the
site's name. It doesn't ask you about that: it looks for the page with a search or a link
instead. A few words from a web search's answer, such as a product's name, pass. It
does ask before it types such words on a page, and before it puts a file on one.

It doesn't ask about an address you wrote, a search result, a link as it stands on a
page, a site you named or allowed, dates, or up to four everyday words such as "tent"
and "person", though they stand in your files too. A place or a person made of everyday
words, such as Green Lake Road, does ask.

This compares words, so it can miss some, and a page made to get your words can still
find a way: a place written as map coordinates, which
link a room picks, a short text in code, or a single name that is also an everyday
word, such as Brown. In a scheduled task, nobody can say yes, so such an address isn't opened.

[A web search](web-search.md#why-does-it-ask-before-a-search) gets the same question, in every room.

## Run outside this room
<!-- ask: git push; run outside; all your rights; SSH; LibreOffice; command needs more access; sudo -->

Some jobs can't work inside the protection, such as `git push`, or LibreOffice
on a Mac. The room first tries inside, then asks "Run outside this room?" and
shows the whole command with the AI's reason.

**Run once** runs it one time with all your rights: it can read, change and
delete anything you can. Press it only if you understand the command. If you
don't, press **Not now** and ask the room to explain it or to find another way.

Every run needs its own yes, by a click at the computer. A phone can't give it. A
command longer than 8,000 characters is refused, since nobody reads that much.

## See what a room is doing
<!-- ask: workspace tab; computer tab; which commands ran; log; history of commands; what did it do; stop a command; output -->
<!-- open: room-settings/may-do -->

While a room works, its chat says what it does, and **Stop** is in the message box.

Afterwards, rest the mouse on the answer, press ⋯ and then **What it did**. It shows [each
step](chat.md#see-what-the-room-did-for-an-answer): every command, whether it worked and what
it printed. The websites a room opened are in its
[Browser](browser.md#see-what-a-room-did-in-its-browser).

## From your phone, and when nobody is there
<!-- ask: leave while it works; close the app; does it wait for me; approve from phone; overnight; waiting at the computer -->

A room goes on when you leave it, as long as exxperts runs. If it needs a yes, the
question waits until you are back. Nothing is allowed without you. A room on **Auto** or
**Semi** keeps running commands.

An answer nobody watches ends after ten minutes without progress, or after an
hour. Time spent waiting for your yes doesn't count.

On a paired phone with full access:

- You can answer a room's questions, also "Run this command?" and **Send** for a mail.
  A site you allow there is open for that answer only.
- Questions about folders, turning commands on and "Run outside this room?" wait. The
  phone says "Waiting at the computer."
- The room's folder, **Auto**, **Semi** and **Asks**, and the settings on this page [can't be
  changed](phone.md#what-i-can-only-do-on-the-computer).

[Scheduled tasks](scheduled-tasks.md) never run commands. A mail or another step with a
connector that needs your yes is kept for you under **Waiting for you**. Anything else that
needs your yes is left out.

## Turn protection off
<!-- ask: disable sandbox; full access to my computer; remove restrictions; give it all my files; protection switch; turn protection on again -->
<!-- open: room-settings/may-do -->

Only do this in a room you trust with everything you can open. Open **Room
settings → What it may do**, press **Reach all your files**, choose **Yes** and
confirm with **Turn off**. Or choose [**Full access**](#auto-semi-and-asks), which does the same and
lets the room work by itself. It works only at
the computer, while the room isn't answering. A room can't do it itself.

From then on in this room:

- Commands can read, change and delete any of your files, use the internet, and
  even change exxperts' settings for other rooms. **Only read** no longer holds them back.
- The room starts again with **Asks**, so you see each command.
- On **Full access**, it doesn't ask before commands, websites or other connectors, not even for
  tools set to ask. It changes files in **Only read** folders too. What it deletes or writes
  over there or outside its folders can't be brought back. Mail, calendar, Slack, Google,
  Notion and Linear still ask before every change, and the browser before it pays, books,
  sends or deletes, though that can fail.
- Its file tools then open all your files. A blocked connector tool stays blocked.

Choose **No** in the same row, and protection is back at
once, with **Asks**, **Semi** or **Auto** as the room had it before.

## Protection isn't available
<!-- ask: not available on this computer; not available for this folder; network drive as the room's folder; shared folder; NAS; Windows 10; why are commands off; no sandbox; old PC -->
<!-- open: room-settings/may-do -->

**Room settings → What it may do** says why:

- "This computer can't protect your other files.": Windows 10, Windows Server, a PC with an
  Arm processor, an older Windows 11, Linux without bubblewrap, or Ubuntu 25.04 and newer
  without the .deb package.
  Some Windows 11 PCs haven't got the needed part from Microsoft yet.
- "With this folder, your other files can't be protected.": on Windows, the folder lies on a network
  drive. Choose one on this computer.
- "Checking what this computer can do": wait a moment.

You can use the room as before: chat, files, web and connectors work. Only
commands start off. If you turn them on, they can reach, change or delete any of
your files, so keep the room on **Asks**.

## On a Mac
<!-- ask: macOS; Mac sandbox; Homebrew; git on Mac; iCloud; LibreOffice on Mac -->

Protection works on every Mac exxperts runs on, with nothing to install. A
command can use the installed programs and read the system's own folders. Beyond
the folders closed on every computer, it can't:

- read other people's folders, other disks, network homes, Homebrew's data, the
  shared temporary folder, local mail, or `/Library/Application Support`, unless
  you allowed the folder;
- change `.git` folders or the settings of other tools (such as `.vscode`,
  `.bashrc`, `.npmrc`) inside the room's folders. So `git commit`, `git clone`
  and `git init` ask to run outside the room;
- start LibreOffice.

It can read your git settings, which hold your name and mail address.

To let a room install almost any program without touching your Mac, there is
[a small computer of its own](linux-computer.md).

## On Windows
<!-- ask: Windows 11; PowerShell; Git Bash; Windows version; sandbox on PC; build number; WSL -->

Protection needs Windows 11 on a PC with an Intel or AMD processor, build 26100
or newer (on build 26200, at least 26200.9278). It has worked on one real Windows 11
PC and hasn't been tried much beyond that. Commands run in Windows PowerShell 5.1, and you don't need Git.

It holds commands to the room's folders, but less tightly than on a Mac:

- A command can look up any web address's name, and could hide a little data in
  that.
- It can change `.git` folders and the settings of other tools in the room's
  folders.
- A program it starts can show a window that looks like a Windows sign-in, and may
  see your screen and the keys you press. It can't type for you or read what you
  copied.
- It sees the names of files and folders above the room's folder, not what is in
  them.
- Exxperts itself, not Windows, keeps the room's file tools in its folders.

The folder `.exxperts.box` in your home folder is part of this. It keeps what protected
commands need from one answer to the next, such as Python packages, in one folder for
each room. Nothing of yours is in it. A room's part goes when you delete the room.

If you have no Python, the 64-bit one from python.org is found once you install it.
Commands without protection, or outside the room, run in Git Bash if
[Git for Windows](https://gitforwindows.org) is installed, otherwise in
PowerShell.

## On Linux
<!-- ask: bubblewrap; bwrap; apparmor; Ubuntu; Fedora; protection on Linux; sudo apt install; blocked file name -->

Protection needs the package bubblewrap, on an x64 or Arm64 computer. Install it,
then restart exxperts:

- Debian and Ubuntu: `sudo apt install bubblewrap`
- Fedora: `sudo dnf install bubblewrap`

**What it may do** says so if the system doesn't let bubblewrap start. In
containers it often can't be allowed. Ubuntu needs an AppArmor profile, and the
[.deb package](install.md#install-on-linux) brings it along. This was tried on 24.04 and 26.04,
not on 25.04 and 25.10. With the version for the terminal:

- 24.04: an administrator types the two lines below, then you restart exxperts.
- 25.04 and newer: the system's own rule stops bubblewrap, also with the two lines, and a
  room's commands start off.

The two lines let every program on the computer start bubblewrap, not only exxperts, which loosens a
protection Ubuntu has on purpose. The .deb package allows it for exxperts alone, so take that
where you can.

```bash
printf 'abi <abi/4.0>,\ninclude <tunables/global>\n\nprofile bwrap /usr/bin/bwrap flags=(unconfined) {\n  userns,\n}\n' | sudo tee /etc/apparmor.d/bwrap
sudo systemctl reload apparmor
```

To take it back, delete `/etc/apparmor.d/bwrap` and restart the computer. Do that before you
move to a newer Ubuntu, which has a rule of its own for bubblewrap.

With protection, a command sees only the system's programs, the room's folders, a temporary
folder, and your git settings with your name and mail address. Good to know:

- `.git` folders and other tools' settings that are already there can't be
  changed. If a command makes one, it is renamed to end in `.blocked-` and a few
  letters, and the room is told. Installed packages aren't looked through.
- A folder with more than 40,000 folders in it, or more than 1,000 such names,
  can only be read. Choose a smaller one.
- What a command starts ends with it. LibreOffice works, without its window.
- A command can start 4,096 programs, each with three quarters of the memory.

## Commands can't run because protection didn't start
<!-- ask: protection didn't start; commands and files can't be used; sandbox error; commands broken; restart your computer -->

Exxperts tests the protection before the first command after each start. If the
test fails, no command runs. It never goes on without protection by itself.

- "Commands can't run because this room's protection didn't start.": restart
  exxperts. If it stays, look for an update.
- "Commands and files can't be used because this room's protection didn't
  start.": this comes on a Mac. Restart the computer.

If neither helps, see [When something doesn't work](troubleshooting.md). Turn
protection off only if you accept what that means.

## What protection doesn't cover
<!-- ask: limits of the sandbox; risks; can data leak; prompt injection; is it really safe; what can go wrong; security limits -->

Protection keeps a command in the room's folders and off new websites. It can't
help with these:

- What lies in the room's folders. A command reads every file there, keys and
  `.env` files too. It could send that to a site you allowed, to Python's
  package site.
- What the room sends itself. If it opens websites without asking, [words of
  yours](#why-does-it-ask-about-words-from-my-files) can still slip through.
- Lost files. What a command deletes or changes in the room's folders is [mostly kept for 30
  days](files.md#see-and-undo-all-a-room-changed), but not always. Keep a backup.
- Files it leaves behind. A file made by a command can hold anything. Take
  care before you open or run it.
- Git in a subfolder, on a Mac or on Linux. A command can still make one kind of
  repository there (a bare one, without a `.git` folder). If you or a tool run
  git in it later, that could start a program the command left.
- Commands you run outside the room, and connectors. They have your rights. A
  room that can change a connector's own folder can change what it runs.
- Settings changed from outside. If such a command or connector turns
  protection off in exxperts' data, that counts from the next start. Others, such
  as whether a room asks first, can count at once.
- What you allowed. It stays open until you remove it.
- The AI company. What a room reads goes there, like the rest of the chat.

Each system has limits of its own: [Mac](#on-a-mac), [Windows](#on-windows),
[Linux](#on-linux).

## The app's own Python, behind a company firewall
<!-- ask: proxy; company network; download blocked; Python download; mirror; certificate; allowlist; corporate firewall -->

This is for whoever runs the network, and only about Python. For everything else, see
[Which addresses must a firewall allow?](privacy.md#which-addresses-must-a-firewall-allow).

On a Mac with Apple silicon, on 64-bit Windows and on Linux, the desktop app downloads its own
Python and libraries, once for each data profile and again after updates that change
them. A network that allows only listed sites needs:

- `releases.astral.sh` for Python. If that fails, the app tries `github.com` and
  the site it hands the download to, now `release-assets.githubusercontent.com`;
- `pypi.org` and `files.pythonhosted.org` for the libraries.

For a mirror or proxy, set these before the app starts:

| Variable | What for |
| --- | --- |
| `UV_PYTHON_INSTALL_MIRROR` | a copy of `https://github.com/astral-sh/python-build-standalone/releases/download` |
| `UV_DEFAULT_INDEX`, `UV_INDEX` | your package index, or one more |
| `HTTPS_PROXY` | your proxy |
| `SSL_CERT_FILE` | your certificates; then only those count |

On Windows, set them as user or system variables. On a Mac, use `launchctl
setenv`, which lasts until you log out. Every file is checked, so a changed one
is refused.

Your AI and web searches [use the proxy
too](install.md#use-exxperts-behind-a-company-proxy-or-firewall). Web pages a room opens don't
yet.

## Rooms from an earlier version
<!-- ask: Full access; Bounded workspace; mode names changed; Works without asking; Asks before commands; Asks before new websites; Asks first; Works by itself; after the update -->

The names changed. Your rooms keep what you had chosen:

| Before | Now |
| --- | --- |
| Asks before commands | **Asks** |
| Asks before new websites, as the room began | **Auto**, which opens public websites too |
| Asks before new websites, chosen by you | **Semi** |
| Works without asking | **Auto** |

- To have a room on **Auto** ask before each new website again, choose **Semi** under the message
  box.
- Every room now asks before its commands reach a new website, and before [words from your
  files, mail or notes](#why-does-it-ask-about-words-from-my-files) go to one.
- Its folder, what it may do with the files there and the folders you allowed stay as they
  were.
- Where protection isn't available, a room set to run commands without asking still
  doesn't ask before them.
- A room without a folder gets one when you open it. Its commands, and those of Bounded
  workspace rooms, stay off until you turn them on. Full access
  and Bounded workspace no longer exist as a choice.
