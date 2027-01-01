<!-- guide -->
# Keep a copy, or move to another computer

You can save all your rooms in one file, and bring them into exxperts on another computer. The computers don't have to be of the same kind. So far, nobody has tried it between a real Mac and a real Windows PC.

Saving and bringing in work only at the computer, not on your phone.

## How do I save a copy of my rooms?
<!-- ask: backup; back up my data; back up all my rooms; export; save everything; download my data; safety copy; archive my chats -->
<!-- open: settings/copy -->

Back up your data by saving a copy of your rooms, so you can get them back. exxperts never makes a backup by itself, so do it about once a week.

1. Open **Settings → Privacy and data → Copy and move**.
2. Beside **Save a copy**, press **Save**.
3. In the desktop app, choose where to put the file. In a browser, see that it is with your downloads.

The file is called "Exxperts copy", with the day and the ending `.exxperts`. Wait until the page says that it is saved, or in a browser that it is made, before you close exxperts.

Put the file on another drive or in a place you trust. A copy on the same computer doesn't help when the computer is lost.

Each copy holds all your rooms, so you can delete older ones.

## How do I bring my rooms to a new computer?
<!-- ask: move exxperts to a new computer; restore from a backup; import a backup; transfer; migrate; switch from mac to windows; new laptop; get my rooms back; open .exxperts file -->
<!-- open: settings/copy -->

1. On the old computer, [save a copy](#how-do-i-save-a-copy-of-my-rooms).
2. Take the file to the new computer, on a USB stick for example.
3. [Install exxperts](install.md) there. It must be the same version or a newer one.
4. On the first page, press **Bring rooms from another computer** at the bottom. Later it is in **Settings → Privacy and data → Copy and move**, under **Bring in a copy → Choose a file**.
5. Untick the rooms you don't want, and press the button that brings them in.
6. Connect your AI and turn on the scheduled tasks you want. The page lists them.

The old computer keeps its rooms. From then on, the two don't know of each other, so work on one of them only.

Bring in only copies you saved yourself. A copy from somebody else can hold notes and instructions that steer your rooms.

## What do I set up again on the new computer?
<!-- ask: signed out after moving; missing connectors after restore; schedules off; settings lost; after the move -->

Sign-ins and permissions don't travel, so each room starts careful again. Set up what you use:

- your AI, in **Settings → AI models**
- your apps and connectors, in **Settings → Connectors**
- skills, in **Settings → Skills**
- websites, in the browser of each room
- folders outside the room's own, commands and other permissions, in **Room settings**
- scheduled tasks, which come in switched off
- tasks that start when a file or a mail comes: make them again
- your phone, in **Settings → Phone access**

Turn the scheduled tasks off on the old computer. Otherwise both computers do them.

## What is in the copy, and what isn't?
<!-- ask: does the backup include; are passwords in the backup; are files included; connectors in backup; how big -->

The copy holds what your rooms know and made. It leaves out what would let somebody sign in as you.

| In the copy | Not in the copy |
| --- | --- |
| Chats and notes | Sign-ins, keys and passwords |
| Files from the chats, and what rooms kept in exxperts | Folders you chose yourself |
| Scheduled tasks that run at a time you set | What each room may do, and tasks that start when a file or a mail comes |
| Doors, archived rooms, questions you asked all rooms | Connectors and skills |
| Your name, the instructions for all rooms, and your saved prompts | Usage numbers |

It also leaves out deleted files, earlier versions of files, and messages that weren't sent yet. From what a room kept, files that hold keys stay behind, such as `.env`, and folders a program makes again, such as `node_modules`.

A room or a file that is damaged, or has a name no other computer takes, stays out too, so that the rest can always be brought in. The page names it.

A folder you chose yourself stays yours to copy. The **Copy and move** page shows how many rooms and how much space it will be.

## Can somebody else read the copy?
<!-- ask: is the backup encrypted; password on the backup; is it safe to put it in the cloud; share a copy -->

Yes. The file has no password, and whoever has it can read your chats, your notes and any password you typed into a chat. Keep it on an encrypted drive, or put a password on it with a program of your own.

What you delete or have a room forget later stays in copies you saved before. Delete those copies too.

## Can I give one room to somebody else?
<!-- ask: export one room; save only one room; send a copy to a friend; give a room to a colleague; send a room as a file -->

No. You can't save only one room: a copy always holds all your rooms, with their chats and notes. So don't give the file to somebody who should see one of them.

Give them what they need from the room instead: the files in its folder, or a summary. Say: "Write what we know about this into a Word file for a colleague." Read it before you pass it on.

## How do I get one room back?
<!-- ask: restore a single room; undelete a room; duplicate room; finance (2) -->
<!-- open: settings/copy -->

Bring in a copy and tick only that room. Your other rooms stay as they are.

A room that is still on this computer has the tag **Here already** and isn't ticked. If you tick it, it comes in beside the first one, with a 2 behind its name. Nothing is mixed or replaced, so you can compare the two and delete the one you don't want.

The row **For all rooms** brings in your name, the instructions for all rooms, your saved prompts and your questions to all rooms. It comes in only where you have none yet.

## How do I copy everything, sign-ins too?
<!-- ask: full backup; clone; disk image; copy the data folder; time machine; copy settings and connectors; same computer after reinstall -->

Copy the folders yourself. This is for the same computer. On another one, you sign in to your AI and your connectors again.

1. Quit exxperts. In the desktop app, choose **Quit exxperts** in its menu; closing the window leaves it running.
2. Copy `.exxperts`, every folder that starts with `.exxperts-`, and `.exxperts rooms` from your home folder. They are hidden.
3. If you moved the data, copy it from there too: **Settings → Privacy and data → Profiles** names the folder. The folders of rooms made after the move lie beside it, in another `.exxperts rooms`. Copy the hidden file `.exxperts.home.json` from your home folder too: it says where the data is.
4. Leave out `linux-computer` inside `.exxperts/app`. It is large and gets downloaded again.

To bring it back, put the folders in the same places before you start exxperts. Your sign-ins are in the copy, but [locked](privacy.md#where-are-my-passwords-and-sign-ins-kept), and the key to them stays in the computer's key store. On Linux without a key store they aren't locked, so keep that copy safe. On the same computer they open again. On another one, or after the computer was set up anew, you sign in to your AI, connectors and websites again and type your mail password again.

A backup program that copies your whole home folder does this too, except data you moved out of it. A copy made while exxperts is running can catch a file half written.

## Can I use my rooms on two computers?
<!-- ask: sync; synchronise; work laptop and home pc; same rooms on both; share between computers; cloud sync -->

Exxperts doesn't keep two computers in step. These ways work instead:

- Keep the rooms on one computer and open them from the other. A laptop connects the same way as [your phone](phone.md).
- Let exxperts run on [a small computer that stays on](your-own-server.md), and reach it from everywhere.
- Keep the data in a synced folder and [use one computer at a time](data-profiles.md#can-two-computers-use-the-same-data).

## The copy can't be saved or brought in
<!-- ask: backup failed; this isn't a copy of exxperts; damaged; not enough space; newer version; stuck; import error -->
<!-- open: settings/copy -->

Exxperts checks the file before it brings anything in, so your rooms stay as they were.

| It says | Do this |
| --- | --- |
| This isn't a copy of exxperts | Choose the file that ends in `.exxperts` |
| This copy isn't whole | Copy the file over again. If that doesn't help, save a new one |
| This copy is damaged | Save a new one, or try an older copy |
| Saved by a newer exxperts | Update exxperts on this computer first |
| There isn't enough space | Free some space on this computer |
| Something can't be read right now | No copy was made. Try again in a moment |
| The copy couldn't be finished | Delete the half file and save again |

A room that is still forgetting something can hold up a copy for a moment. Try again a little later.
