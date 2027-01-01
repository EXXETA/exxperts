<!-- guide -->
# A small computer of its own for a room

An extra for Macs. A room works on your Mac, kept away from your other files. Give it
a small Linux computer of its own, and its commands run in there instead. It can then
install almost any program, and nothing of it lands on your Mac. For most rooms working
on your Mac is enough: Excel lists, charts and documents need nothing more.

## Give a room its own computer
<!-- ask: work in a computer of your own, so nothing happens to mine; a PC of its own for a room; what is the Linux computer; where does the room work; is it a separate computer; does it need Docker; virtual machine; VM; Ubuntu; run Linux on my Mac; container; install anything; no such row; give this room a small computer of its own; what does this question mean -->
<!-- open: room-settings/may-do -->

1. Press the room's name at the top of its chat, then **What it may do**. The row
   **Where it works** says where the room works now.
2. Press that row. The window marks where it works now and says what the small
   computer is for. Press **Give it its own computer**.

The first time, exxperts downloads 102 MB (87 MB on an Intel Mac) and sets it up in a
minute or two. While it does, it needs about 1.5 GB of free space, and the room goes on
working on your Mac. Other rooms can have one after that without a download. Each room
is chosen for itself, and a new room works on your Mac.

You don't have to think of it first. When a job needs a program that your Mac doesn't
have, the room asks: "Give this room a small computer of its own?" It says what for.
After your yes it fetches the computer, says how far it is, and goes on with the job by
itself. **Not now** changes nothing, and the room does the job another way if it can. If
you press **Stop** meanwhile, only the answer ends and the download goes on. To stop that
too, press the room's name, then **What it may do**, and **Stop** beside **Getting its
own small computer**.

It needs a Mac with macOS 14.5 or newer, and no Docker or other program. It hasn't been
tried on a real Intel Mac yet. Where that row is missing, your computer can't have
it: an older Mac system, Windows or Linux. Rooms there use the protection of the
computer itself. You choose it at the computer, not on a phone.

## What a room can do with it
<!-- ask: apt install; install software; root; ffmpeg; LibreOffice; what is different; is it slower; memory -->

A room can install programs with Ubuntu's own installer. Ask for what you want:
"Install ffmpeg and turn this film into an MP3". What it installs stays for that
room, and no other room sees it.

- The room's folder is the same on both sides. What a command makes there is on
  your Mac at once.
- The system is Ubuntu 26.04, with Python ready.
- It starts with the first command, in less than a second, and goes off a minute after
  the room has answered. At most three run at once.
- While it is on it holds memory: about 350 MB, and 650 MB after a large spreadsheet. It
  never takes more than 1 GB, 2 GB if your Mac has 16 GB, or 4 GB from 32 GB on.

Files, the two modes and the browser work as before. The browser stays on your Mac.

## What it can reach on my Mac
<!-- ask: Linux computer internet access; does the Linux computer go online; can it see my files; isolation; home network -->

Commands can do anything inside the room's Linux computer. Of your Mac they reach
only:

- the folders the room may change;
- copies of what it may only read: other folders you allowed, files from the
  chat, and the room's skills. A folder with more than 5,000 files or 500 MB isn't
  copied, and the room says so;
- websites, with the same questions as before. Ubuntu's and Python's package
  sites need no yes.

They can't reach your Mac's own services or other devices in your home by
address. They get no keys, names or settings from your Mac.

Some names make other programs on your Mac start things, such as `.git` or
`.vscode`. If a command leaves one in a shared folder, it is renamed to end in
`.blocked`, and the room says so.

## Why does this room not use it
<!-- ask: runs on this computer; not in its Linux computer; git folder; project; comma in the name; too large -->

Some rooms can't have one, or keep running commands on your Mac inside the usual
protection. **Where it works** says why:

- its folder holds a project with a `.git` folder or similar;
- its folder holds keys or exxperts' own data;
- its folder has a comma or a quote in its name or path, or holds a huge number of
  folders;
- it may only read its folder, and that has more than 5,000 files or 500 MB.

Give the room a folder without these: [Let a room work in a folder I
have](workspace-and-bash.md#let-a-room-work-in-a-folder-i-have).

A room whose [protection is off](workspace-and-bash.md#turn-protection-off) never uses it.
Its commands run on your Mac with all your rights.

The commands of a [long job](jobs.md#can-a-job-run-commands) don't use it either. They
run on your Mac inside the usual protection, without internet.

## The Linux computer doesn't start
<!-- ask: couldn't start; Linux computer didn't start; download failed; not enough space; stuck; went off; try again -->
<!-- open: room-settings/may-do -->

- If the download stops, **Where it works**, in **Room settings → What it may do**, says what is
  wrong: no internet, a blocked download, or too little free space. Mend that and press
  **Try again**. It goes on where it stopped.
- In a room, "Commands can't run because this room's Linux computer didn't
  start." means: ask again. If it stays, let the room [work on your Mac
  again](#let-the-room-work-on-my-mac-again).

It hasn't been tried much with a Mac that sleeps while a command runs. If the
room says its Linux computer went off, ask it to run the command again.

## Let the room work on my Mac again
<!-- ask: remove; uninstall; delete Linux computer; turn off the Linux computer; disk space; how big is it; reset; start fresh; free the space -->
<!-- open: room-settings/may-do -->

Open **Room settings → What it may do**, press **Where it works** and
confirm with **Work on your Mac**. Its small computer goes, with the programs it
installed there. Its files stay in its folder. If you give it one again later, it starts
fresh.

The first one takes about 400 MB, and each room takes what it installs besides. When the
last room goes back to your Mac, or is deleted, the download goes too.

## Backup, cloud and moving
<!-- ask: Time Machine; iCloud; Dropbox; move my data; backup too large; new computer -->

A copy of your rooms, or moving the data folder, leaves the Linux computers out. After
a move, rooms that had one download it again by themselves, and install what they need
anew. A room that you bring in from a copy works on your computer until you choose.

Don't use it while exxperts' data lies in a folder that syncs to a cloud: every
room's disk would be sent there. In your own backups, leave out the folder
`linux-computer` in exxperts' data.

## Get a newer version
<!-- ask: update Linux; Ubuntu update; newer Linux computer -->
<!-- open: room-settings/may-do -->

An update of exxperts can come with a newer one. It is downloaded the next time you give
a room its own computer. Rooms that have one keep theirs, with what they installed.

## Where it comes from
<!-- ask: who makes it; is the download safe; license; open source; vfkit; checksum; firewall -->
<!-- not ours: vfkit -->

The rooms' Linux computer is put together from the makers' own downloads, not from a
server of exxperts. Exxperts checks every file and refuses one that isn't exactly the
expected one.

| Part | Made by | Comes from |
| --- | --- | --- |
| vfkit, which starts it (Apache 2.0) | Red Hat | github.com |
| Linux kernel (GPL 2.0) | Cloud Hypervisor | github.com |
| Ubuntu Base 26.04 | Canonical | cdimage.ubuntu.com |
| 59 packages, such as Python | Ubuntu | Ubuntu's archives |
