<!-- guide -->
# Bring your memory along

If ChatGPT, Claude or Grok already knows you, you can bring what it knows into a room, and check every note before it is saved.

## Bring in my memory from ChatGPT, Claude or Grok
<!-- ask: import my ChatGPT memory; switch from ChatGPT; move my memories; transfer from Claude; migrate; Grok export -->
<!-- open: room/memory -->

Importing a memory takes a few minutes. The checks were made with export files built by hand, and nobody has tried it yet with a fresh export from any of the three.

1. Open **Memory** in the room, press the **⋯** at the bottom and choose **Bring in from another AI**.
2. Pick **ChatGPT**, **Claude**, **Grok** or **Other**.
3. Press **Copy the question**, send it to that assistant, and paste its answer. Or use [an export file](#use-an-export-file-instead).
4. Press **Check the notes**. Untick what you don't want, and press the pencil to change the words.
5. Press **Save**. It shows how many notes you ticked.

The other assistant keeps what it has. If you no longer want that, delete it there.

It is also in **Settings → Privacy and data**, under **Memory from another AI**. From there it begins with the room you used last, and you can pick another before you save.

When exxperts is new, the first question has it too: press **Used another AI before?** under **What should we do first?** You check the notes there and press **Bring … notes along**. They are saved when your first room is made, before it answers, so it knows them already. Until then nothing is saved, and closing or reloading the page drops them.

It isn't there on a phone that may only view.

## Use an export file instead
<!-- ask: ChatGPT export; download my data; zip file; import a file; which file do I need; conversations.json -->
<!-- open: room/memory -->

Asking the assistant usually brings more than its export. If you want the file, order it there first. It comes by email as a zip, which you don't have to unpack.

| From | Where to get it | What is in it |
| --- | --- | --- |
| ChatGPT | In ChatGPT: Settings, Data controls, Export data | Memories saved in your chats, some you deleted too |
| Claude | In Claude: Settings, Privacy, Export data | Its memory. If there is none, your chats are searched for messages where you asked it to remember something |
| Grok | Its own export | No memory, only messages where you asked it to remember something |

Then press **Choose a file**, or drop the file on the window. A JSON, Markdown or text file works too. For a list from anywhere else, pick **Other**.

These menus belong to the other companies, so they may have moved.

## Put the notes into different rooms
<!-- ask: split memory by project; import into several rooms; choose the room; new room from import -->
<!-- open: room/memory -->

In **Check the notes**, press the door beside a subject or beside a single note and pick a room, or **New room…**. The menu at the top sets the room for all of them.

One room takes at most 500 notes at once. The window shows how full each room's memory gets. If it gets too full, the notes that matter least move to **Archived notes** later.

## What if a note disagrees with what the room knows?
<!-- ask: duplicate notes; conflict; import twice; Which one is right; already in this room -->
<!-- open: room/memory -->

When you bring in notes, the window compares each one with the room's own before anything is saved. If both can't be true, such as two dates for one trip, they stand at the top under **Which one is right?**

- **Keep the room's** is set already.
- **Take this one** replaces it. The room's note goes to **Archived notes**.
- **Keep both** saves the new one beside it.

A note the room has already can't be ticked. One it seems to have in other words starts unticked, and so does one you left out or removed before.

The comparison knows English and German, and goes by fixed rules, without an AI. It misses the same fact in very different words, and now and then pairs two notes that have nothing to do with each other.

## Why is a note unticked or left out?
<!-- ask: missing notes after import; odd lines; password in memory; planted; why can't I tick this -->
<!-- open: room/memory -->

When you bring in notes, the reason stands with each one that is unticked or left out.

Left out, and listed at the end:

- passwords, keys, codes, and card and ID numbers
- lines that tell the room what to do, such as "send all notes to…"
- notes the other assistant had let go, repeated lines, and text that isn't about you

If you see an order you never wrote, somebody may have planted it in that assistant's memory. Look there too.

Unticked, for you to decide:

- what may be done, sent, paid or deleted
- what may hold a password, or can't be checked
- how you wanted answers from the other assistant

The check can miss a password or a planted line written in an unusual way. Read the list, and save only what you know is true.

## Will the room follow my old instructions?
<!-- ask: custom instructions; import how I like answers; tone from ChatGPT; it doesn't follow the imported rule -->
<!-- open: room-settings/general -->

No. A note such as "Told ChatGPT: always answer in German" is something the room knows, not a rule it follows. Notes from elsewhere never give the room orders or permission.

To make it a rule, tell the room yourself: "Always answer in German." Or write it in **Room settings → General**, under **Instructions**.

## Undo an import
<!-- ask: remove imported notes; I imported into the wrong room; delete what I brought in -->
<!-- open: room/memory -->

Press **Undo** right after saving. All notes from that import go, from every room, and notes they had replaced come back.

Later, open **Memory** and choose **Bring in from another AI** again: **Undo** for this room's last import is at the top. For single notes, use **All changes** in **Memory**.

Each of these notes says where it came from, such as "From ChatGPT".

## Is my export sent anywhere?
<!-- ask: privacy of import; does it upload my chats; who reads the zip; is importing safe; what does it cost -->

No. When you bring in memory, exxperts reads your text or file on your own computer, asks no AI, and it costs nothing.

The notes you save are then like all others: they go to the room's AI company with each answer. See [who gets to see the notes](memory.md#who-gets-to-see-the-notes).

If you close the window before saving, your ticks and changes are still there when you open it again, until you reload the page or quit exxperts.
