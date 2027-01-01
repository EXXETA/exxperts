<!-- guide -->
# When something doesn't work

What you may see when something goes wrong, and what to do. Your rooms, chats and notes are saved on your computer as you go, so closing and reopening exxperts is safe. Only an answer that is being written is cut off.

<!-- not ours: Privacy & Security; Files and Folders; Microphone -->

## What to try first
<!-- ask: help; it's broken; not working; bug; problem; error; reset; fix it; support -->

1. Read the line in the chat to its end and press the button under it, if there is one.
2. Quit exxperts and open it again. Closing the window isn't enough: click its icon by the clock, or at the top of the screen on a Mac, and choose **Quit exxperts**. Windows may hide the icon: press the small arrow (^) by the clock.
3. [Look for an update](install.md#update-the-desktop-app).

If it stays, see [Ask for help](#ask-for-help).

## exxperts doesn't open
<!-- ask: won't start; stuck on starting; app doesn't launch; slow start; exxperts could not start; still starting; nothing happens; frozen -->

The first start after an install or update can take a minute or more. The window then says **Still starting**. Leave it open.

| What you see | What to do |
| --- | --- |
| **exxperts could not start** or **exxperts stopped working** | Press **Restart exxperts**. If it comes back, press **See what's wrong**. It says for each problem how to fix it |
| **exxperts could not check itself** | Install exxperts again over the old one. Your rooms stay |
| It says your data folder can't be found | Connect the drive or start the cloud program it lies in. See [Profiles and the data folder](data-profiles.md) |
| No window at all | Look for its icon by the clock, or at the top of the screen on a Mac, and choose **Open exxperts** |

After a terminal install, the terminal says what is wrong and how to fix it.

On a disk with less than 1 GB free, make room first.

## Another program is in the way
<!-- ask: port 8787; port in use; address already in use; EADDRINUSE; already running on this computer; two copies -->

exxperts uses port 8787 on your computer, and only one program can have it.

- **exxperts is already running on this computer:** a second exxperts is open, mostly from a terminal. Press **Close it and continue**. Browser tabs of the other one need [a new sign-in](#this-browser-isnt-signed-in).
- **Another program is in the way:** close the program that uses the port, then open exxperts again. If you don't know which it is, restart the computer.
- A terminal says exxperts is already running, with the same rooms: it opens the one that runs, or prints a sign-in link for it. Another port doesn't start a second one, since two at once would write over each other's notes and tasks. To stop the one that runs, quit the app or press Ctrl+C in its terminal window. If neither is there any more, use the command the message ends with.
- In a terminal, when another program has the port, choose another one:

```bash
exxperts --port 8788
```

## The page is blank or stuck
<!-- ask: white screen; empty page; page doesn't load; frozen; reload; something went wrong on this page; can't be shown right now -->

Reload the page. In the desktop app, press <kbd>Ctrl+R</kbd>, or <kbd>⌘R</kbd> on a Mac. If that doesn't help, quit exxperts and open it again.

- "This page stopped working": press **Reload**.
- "… can't be shown right now. Nothing is lost.": only this part has a problem. Press **Try again**.

If it happens each time at the same place, [ask for help](#ask-for-help) and say where.

## No connection right now
<!-- ask: connection lost; offline; reconnecting; can't reach exxperts; this room can't be reached yet; server gone; disconnected; why does it say reconnecting -->

The page has lost exxperts itself, not the internet, for example because exxperts was closed. It goes on by itself once exxperts is back.

A room then says "Reconnecting…" over the message box, and after two minutes "No connection". Other pages say "No connection right now". Under an answer that was being written it says "Can't see whether this is still running", because only exxperts itself knows.

If it stays for more than a minute:

1. Open exxperts again, or start `exxperts` in the terminal.
2. Reload the page.
3. In a room, press **Try now**.

What you wrote stays in the message box, also if you close the window. For a message that didn't go out, the chat says so.

Without internet, your rooms still open and you can read everything. Only answers need it, unless your AI runs on your own computer.

## This browser isn't signed in
<!-- ask: browser asks for sign-in; localhost doesn't open; invalid auth token; browser didn't open; sign-in link; how do I log in; password -->

Only browsers you let in can open your rooms. There is no password.

- Desktop app: choose **Open in Browser**. On Windows and Linux it stands in the menu of the icon by the clock, on a Mac in the menu **exxperts** at the top left of the screen.
- Terminal install: open the sign-in link that `exxperts` printed. If your browser didn't open by itself, copy the link from there.

You need this again after you delete the browser's cookies or website data, or when you use another browser. Safari deletes the data itself if you haven't used exxperts in it for about a week. Your rooms and chats stay.

## An answer is wrong
<!-- ask: it told me something wrong; made a mistake; can I trust it; is it always right; false answer; made up; what to do about a wrong answer -->

An AI can be wrong and still sound sure. Say in the chat what is wrong, and the room answers again.

- Ask "Where did you get that?", and open the page or file it names.
- If it has a wrong fact about you, [correct it in Memory](memory.md#correct-something-it-has-wrong).
- For a hard question, press the model's name under the message box. Choose a larger model, or turn the dial toward **Smarter**.

For health, money and law, ask somebody who knows before you act on it.

## The AI doesn't answer
<!-- ask: no reply; no answer; ai not responding; usage limit; quota; signed out; could not be reached; still busy; empty answer; keeps thinking; ai stopped working; nothing happens after sending a message; pressed send and nothing happens -->

If the AI doesn't answer, read the line in the chat and press the button under it. It gets you on: it signs you in again, sends your message once a limit has ended, or goes on with another AI you have. Your message isn't lost.

[When your AI stops answering](provider-setup.md#when-your-ai-stops-answering) explains every line and its button. "Your monthly limit is reached" is a limit [you set yourself](usage.md#my-monthly-limit-is-reached).

If an answer takes very long and there is no line, press **Stop**, then write "go on from where you stopped".

Without any AI you can still open the room, its files and its memory.

## The answer stops in the middle
<!-- ask: answer cut off; answer stopped halfway; continue the answer; unfinished answer; incomplete; the reply hit this model's output limit; repeats the same line; stuck in a loop; the reply only repeated itself; used its entire reply allowance; used all its room for thinking and gave no answer; went round in circles while thinking; lower the reasoning effort -->

Say "go on from where you stopped". An AI can write only so much in one answer. The line under it then says: "The reply hit this model's output limit and may be cut off."

Some AIs lose their way and write the same line again and again. Exxperts then stops the
answer, keeps it up to there, and in a chat asks the AI once more by itself. If that
one goes round in circles too, the line under it says so: ask in smaller steps, or
choose a stronger AI.

For a long text, ask for it in parts.

"The AI used all its room for thinking and gave no answer" means that no room was left for the answer. Ask in smaller steps, or press the AI's name under the message box and choose another one. Where there is a dial, turn it toward **Faster**.

"The AI went round in circles while thinking" is the same with an AI that lost its way. Exxperts asks it once more by itself first. If you asked for a reminder or a task, its card stands below all the same: check it and press **Create**.

## I can't connect my AI
<!-- ask: sign-in fails; ChatGPT login doesn't work; Claude sign-in; no tab opened; sign-in timed out; invalid key; key rejected; address not accepted; connect AI error; OpenRouter -->
<!-- open: settings/ai-setup -->

Start once more in **Settings → AI models**, and finish within a few minutes in the browser tab that opens. If that doesn't help:

- [The ChatGPT sign-in doesn't work](provider-setup.md#the-chatgpt-sign-in-doesnt-work). It takes a Plus or Pro plan.
- [Claude Code is missing, too old or signed out](provider-setup.md#claude-code-is-missing-too-old-or-signed-out). A Claude plan works only through that program.
- [My key isn't accepted](provider-setup.md#my-key-isnt-accepted).
- [An address doesn't connect](gateways.md#it-doesnt-connect), such as your company's or that of an AI on your own computer.

## The chat or a file is too much for the AI
<!-- ask: context too long; too many tokens; can't take this much at once; can't read this chat; message too long; context window; chat can't go on -->

Every AI model can read only so much at once. exxperts shortens a long chat for it by itself, so you mostly notice nothing.

- "Can't take this much at once": ask for fewer pictures or files at a time.
- "Can't read this message at once": shorten the message, or attach the text as a file.
- "Can't read this chat and the room's notes at once": press the model's name under the message box and choose one that can read more.
- "… so this chat can't go on": connect an AI that reads more, or go on in a [new room made from this one](rooms.md).

## I can't add a file
<!-- ask: file too big; 25 MB; upload failed; attachment error; not supported; disk is full; not enough space; can't read file -->

A file can have up to 25 MB. For a bigger one, split it, or let the room [work in the folder](workspace-and-bash.md) where it lies.

- The room can't read it: [Files](files.md) says which types work, and what to do with the others.
- The disk is full: make room on the computer, then try again.

## The disk is full
<!-- ask: no space left; ENOSPC; not saved; message not sent disk full; computer storage full; answer isn't saved yet; make room -->

exxperts keeps everything on your computer, so it can't save on a full disk. It then says that the disk is full and doesn't send your message: the words stay in the chat, with **Try again**. An answer that was being written stays on the screen and is saved by itself once there is room.

Empty the bin or delete large files you no longer need, then press **Try again**.

## The room can't run commands or open its folder
<!-- ask: commands off; protection didn't start; sandbox; permission denied; folder was moved; can't use its folder; bubblewrap; operation not permitted -->
<!-- open: room-settings/may-do -->

Press the room's name at the top, then **What it may do**. The top of the page and the row **Run commands** say what is wrong.

- Protection didn't start: restart exxperts, then the computer. More in [Folders, commands and protection](workspace-and-bash.md).
- This computer can't keep commands away from your other files: Windows 10, Windows on Arm and some other computers have no protection. On Linux, it needs the package bubblewrap: `sudo apt install bubblewrap`. Without the .deb package, Ubuntu 24.04 needs [a profile](workspace-and-bash.md#on-linux) for it too, and on 25.04 and newer it can't start.
- The folder was moved, renamed or deleted: choose it again.
- A Mac refuses a folder: open **Privacy & Security** in the Mac's settings, then **Files and Folders**, and allow exxperts.

The room's own files, chat and web go on without commands.

## This room is open somewhere else
<!-- ask: open in another window; open here; two tabs; phone and computer; room is in use; went on in another window -->

Press **Open here** to go on in this window. Nothing is lost.

You can have a room open in two windows, or on the computer and the phone. Only one of them can hold an answer that is being written, so now and then the other has to wait or take over.

## A scheduled task didn't run
<!-- ask: task failed; task late; missed; reminder didn't come; didn't finish; stopped when exxperts stopped; computer was asleep -->
<!-- open: scheduled -->

Look at the task's line on **Scheduled**. It says what happened, mostly with a button that helps, such as **Sign in** or **Run again**. [Why didn't my task run?](scheduled-tasks.md#why-didnt-my-task-run) explains the lines.

Tasks run only while exxperts is open and the computer is awake. If their room is open on a screen, they start once nobody has written there for a minute. One that was missed can come once exxperts is back.

So that your tasks run without you, [start exxperts with the computer](install.md#start-exxperts-with-the-computer).

## The microphone doesn't work
<!-- ask: can't hear me; no sound from my mic; dictation; not allowed to use your microphone; no words were heard; call; headset -->
<!-- open: settings/voice -->

Read the notice and do what it says. The usual reasons are that exxperts isn't allowed to use your microphone, that none is connected, or that another app has a call open.

You allow it in the computer's privacy settings. On a Mac, that is **Privacy & Security**, then **Microphone**. In a browser, also press the sign beside the address and allow it there.

[It doesn't hear me](voice.md#it-doesnt-hear-me) has every notice, and [Speak on my phone](phone.md#speak-on-my-phone) what a phone needs.

If the download of the voice broke off, press the microphone again. It goes on from there.

## My phone doesn't reach exxperts
<!-- ask: phone won't open; pairing failed; Tailscale; VPN; this phone isn't paired; phone cannot connect; your computer didn't answer; remote access not working -->
<!-- open: settings/remote -->

The computer has to be awake, with exxperts open, and Tailscale has to be on at both ends with the same account. **Settings → Phone access** on the computer says what is missing.

- "Your computer can't be reached": see [No connection](phone.md#no-connection).
- "This phone isn't paired": see [My phone says it isn't paired](phone.md#my-phone-says-it-isnt-paired).
- The code doesn't scan or work: see [The code doesn't work](phone.md#the-code-doesnt-work).

This was tried with a made-up phone, not yet with a real one.

## Mail or another app doesn't connect
<!-- ask: connector error; sign-in expired; Gmail; password not accepted; Slack; reconnect; app password; calendar stopped -->
<!-- open: settings/connectors -->

Open **Settings → Connectors**. The row of the app says what is wrong and mostly has the button that helps, such as **Reconnect** when a sign-in ran out.

If your mail doesn't take the password any more, make a new app password at your mail provider and enter it there. Your usual password often doesn't work.

[Connectors](mcp.md) explains each line, and [Mail, calendar and other everyday apps](everyday-apps.md) the rest.

## The room's browser doesn't open
<!-- ask: needs Chrome or Edge; no browser found; website doesn't load in room; chromium; can't be read in full; browser tab empty -->
<!-- open: room/workspace -->

A room needs Chrome or Edge on your computer for websites. If there is neither, press **Download** in the room's **Browser**. exxperts then gets one for itself, about 200 MB.

If only one website doesn't open, the page itself says why. See [The room's browser](browser.md).

## An update doesn't work
<!-- ask: update failed; couldn't get the update; could not be installed automatically; stuck on updating; couldn't check for updates; old version stays -->

Your old version keeps working, and your rooms are untouched. Press **Try again**.

On a Mac, exxperts can only update itself from **Applications**. If you opened it straight from the downloaded file, quit it, drag it to **Applications** and open it there.

If that doesn't help, press **Open download page**. Quit exxperts, download the new version and install it over the old one. The zip for Windows is always updated [by hand](install.md#use-the-zip-on-windows).

The window also gives the reason. Send that line along if you [ask for help](#ask-for-help).

## The install in the terminal stops
<!-- ask: install.sh fails; install.ps1 error; can't reach github; another install appears to be running; app is locked; falling back to the source install; checksum -->

Read the last lines it wrote, fix that, and run the same line again. It is safe to repeat.

| It says | What to do |
| --- | --- |
| cannot reach https://github.com | Check your internet, or [your company's network](install.md#install-behind-a-company-network) |
| another exxperts install appears to be running | Wait for it. If none is running, delete the folder it names |
| the installed app is locked | Close exxperts and its terminal, then try again |
| The new version doesn't start on this computer | Your exxperts still works as before. [Ask for help](#ask-for-help) with the lines above it |
| falling back to the source install | It builds exxperts instead. Install Git and Node.js if it asks for them |

## My rooms are gone
<!-- ask: empty after update; lost everything; where are my rooms; data missing; deleted by mistake; restore; wrong profile -->
<!-- open: settings/profile -->

They are most likely still on your computer.

1. Look at **Settings → Privacy and data → Profiles**. Each profile has its own rooms, and you may be in another one.
2. Check that the drive or cloud folder with your [data folder](data-profiles.md) is there.
3. An archived room isn't in the list. See [Rooms](rooms.md) for how to bring it back.
4. If you saved a copy, [bring it in](copy-and-move.md).

A room you deleted for good comes back only from a copy.

## One room can't be opened
<!-- ask: this room can't be opened; its files are missing or damaged; broken room; room is damaged; one room doesn't open; repair a room -->

"This room can't be opened: its files are missing or damaged" means that exxperts finds the room, but not everything that belongs to it. Your other rooms aren't affected.

1. If your [data folder](data-profiles.md) is on a drive or in a cloud folder, connect it and wait until everything is there. Then start exxperts again.
2. If you have a copy of your rooms, [bring it in](copy-and-move.md).
3. Otherwise [ask for help](#ask-for-help). Don't delete the room before that: its notes and chat may still be on your computer.

## Ask for help
<!-- ask: contact; support; report a bug; GitHub issue; send logs; copy details; who can help me -->

Write what you did, what you expected and what you saw, at [exxperts on GitHub](https://github.com/EXXETA/exxperts/issues), the website where exxperts is developed. You need a free account there. Everybody can read what you write there, so leave out names, keys and texts from your rooms.

Add your version (at the end of the list in **Settings**), and whether you use a Mac, Windows or Linux. If exxperts doesn't start, press **See what's wrong** and then **Copy**: this gives your versions, your folders and what is wrong, and nothing from your chats. Read it before you send it.

For a hole in the security, follow [Security](../SECURITY.md) instead.
