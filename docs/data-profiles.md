<!-- guide -->
# Profiles and the data folder

A profile is a second, empty exxperts on the same computer, with its own rooms. The data folder is where exxperts keeps all of them. Most people need neither: one profile in the usual place is enough.

Both are in **Settings → Privacy and data → Profiles**, at the computer only.

## When do I need a second profile?
<!-- ask: separate work and private; two accounts; second user; demo; multiple workspaces; keep things apart; test setup -->
<!-- open: settings/profile -->

Use a second profile when two parts of your life must not mix, such as work and private, or your own rooms and a demo you show to others. If you only want separate topics, make separate [rooms](rooms.md).

Each profile has its own rooms, notes, instructions, sign-ins, connectors, usage numbers and paired phones. A room in one profile can't see or ask a room in another.

Only one profile is open at a time. Scheduled tasks of the others wait until you switch.

A profile is no lock. Whoever uses your account on the computer can open every profile. For two people, make two accounts on the computer.

## How do I make a new profile?
<!-- ask: add profile; create profile; second exxperts; fresh start; empty exxperts -->
<!-- open: settings/profile -->

1. Open **Settings → Privacy and data → Profiles** and choose **New profile**.
2. Type a name and press **Create**.
3. Press **Switch** beside it.

The new profile starts empty, as on the first day. You connect your AI there again.

The profile you had is called **Standard profile** and stays as it is.

## How do I switch between profiles?
<!-- ask: change profile; go back to my rooms; my rooms are gone; wrong profile; log into other profile -->
<!-- open: settings/profile -->

Open **Settings → Privacy and data → Profiles**, press **Switch** beside the one you want, and confirm. Exxperts loads again with the rooms of that profile. The profile you are in has the words **In use**.

An answer or a job that is running stops when you switch. Let it finish first. A [temporary chat](rooms.md#start-a-chat-that-is-deleted-afterwards) is deleted with its files, as when you close exxperts.

If your rooms seem to be gone, look here first. You may be in another profile.

A phone is paired with one profile. While another one is open, that phone can't get in.

## How do I delete a profile?
<!-- ask: remove profile; get rid of profile; clean up profiles -->
<!-- open: settings/profile -->

1. Switch to another profile.
2. In **Settings → Privacy and data → Profiles**, open the **···** menu beside the one you want to delete and choose **Delete**.
3. Confirm with **Delete profile**.

Its rooms, notes, chats and sign-ins are deleted for good. So are the passwords of its mail and calendar, and the key to its sign-ins, unless another profile uses the same ones. The files its rooms kept in exxperts go too. Folders you chose for them stay.

The standard profile can't be deleted. You can delete [everything](privacy.md#how-do-i-delete-everything) by hand.

## What do all profiles share?
<!-- ask: skills in every profile; shared connectors; same files; does a profile hide my files; profile separation -->

Profiles share your computer. They keep rooms apart, not your files.

- Rooms of every profile can get the same folders of yours, if you allow it.
- Skills in `~/.agents/skills` and connectors in `~/.config/mcp/mcp.json` count in every profile, since other programs use these places too.
- What rooms keep in exxperts lies side by side in `.exxperts rooms`, a hidden folder in your home folder, with a folder for each room.
- On Windows, what rooms' commands download lies in `.exxperts.box` in your home folder, with a folder for each room.
- Your browser, Git and other programs are the same for all.

## Where is my data folder, and can I move it?
<!-- ask: change storage location; move to another drive; d drive; disk full; external drive; change path; data directory -->
<!-- open: settings/profile -->

Yes. Exxperts keeps its data in your home folder, and you can move it to another folder or drive.

1. [Save a copy](copy-and-move.md) of your rooms first.
2. Open **Settings → Privacy and data → Profiles**. The row **Data folder** names the folder now in use.
3. Press **Move** and choose the new folder.
4. Read which profiles go there, and press **Move and reload**.

All profiles move together. Exxperts copies everything first and only then removes the old place. Don't switch the computer off meanwhile.

These don't move:

- What your rooms made without a folder of yours stays in `.exxperts rooms` in your home folder, and they go on working there. New rooms keep theirs in the new place, in another `.exxperts rooms`.
- The rooms' [Linux computers](linux-computer.md) on a Mac, with what was installed in them. Rooms that had one download it again after the move.
- `.exxperts.box` on Windows. It holds nothing of yours, only what rooms' commands downloaded.

If you have a backup program for the old folder, point it at the new one. If **Move** isn't offered, whoever set up exxperts has fixed the place.

## Can two computers use the same data?
<!-- ask: sync folder; dropbox; icloud; onedrive; google drive folder; nas; network drive; share between laptop and desktop -->
<!-- open: settings/profile -->

Yes, one after the other, through a folder your cloud service keeps in step. Never have exxperts open on both at once: they would write over each other's chats and notes.

1. On the first computer, move the data into the synced folder, as in [moving the data folder](#where-is-my-data-folder-and-can-i-move-it).
2. Wait until the folder has reached the second computer.
3. There, press **Move** and choose the same folder. Exxperts asks **Use the data in this folder?** Press **Use it and reload**.

Do this only with a folder of your own. Connectors and sign-ins in a data folder can start programs on your computer, so one from somebody else can harm it.

What the second computer had before stays in its old folder. It isn't mixed in. Before you change computers, quit exxperts and wait until the cloud service is done.

Know two things first. The files that rooms made before the move stay on the first computer; only chats and notes come along. And you sign in to your AI and your connectors once on each computer: the sign-ins in the folder are [locked](privacy.md#where-are-my-passwords-and-sign-ins-kept) for the computer they were made on, so your cloud service can't read them either.

To use one set of rooms from two devices at the same time, [open them from the other one](phone.md) instead.

## Exxperts can't find my data folder
<!-- ask: won't start; folder not reachable; external drive missing; drive disconnected; data folder missing; starts empty -->

Exxperts doesn't start when the data folder is on a drive that isn't there. It says which folder it looks for.

1. Connect the drive, or start your cloud program and wait until the folder is there again.
2. Start exxperts again. A move you had begun then goes on by itself.

If the folder is gone for good, delete the file `.exxperts.home.json` in your home folder. Exxperts then starts empty in the usual place, and you can [bring in a copy](copy-and-move.md).

If exxperts starts but your rooms are missing, look at **Settings → Privacy and data → Profiles**. You may be in another profile, or **Data folder** may name another folder.

## Exxperts asks which profile I want to open
<!-- ask: which profile do you want to open; can't tell which profile was open; profile note damaged; wrong profile opened; profile folder missing -->

Exxperts notes which profile is open. If that note is damaged, or the profile's folder is gone, the app asks you instead of guessing, and nothing runs until you choose. Nothing is lost.

If you start exxperts from a terminal, it stops and says what to do.
