<!-- guide -->
# What exxperts does

Exxperts is an AI assistant that runs on your own computer. You talk to it in rooms, one for each subject. A room remembers what matters, and shows you what it remembers.

## What can exxperts do?
<!-- ask: what can you do; what are you good for; features; capabilities; how can you help me; what is exxperts; overview; what is this app; do I need to know programming; is it hard to use; for beginners; not technical -->
![The room Kitchen renovation: the list of rooms on the left, the chat with a table of costs in the middle, and what the room remembers on the right.](pictures/memory-changed-note.webp)

You write to a room in plain words, or [talk to it](voice.md), and it does the work. You don't need to know anything about programming. A room can:

- answer, explain, write and plan, and [remember what matters](memory.md) for next time
- [look things up on the web](web-search.md), and [use websites](browser.md), up to filling in a form
- read and make [files](files.md), such as Word, Excel, PowerPoint and PDF, and work in [a folder of yours](workspace-and-bash.md)
- [read and answer your mail, and keep your calendar](everyday-apps.md)
- do [long jobs](jobs.md) beside the chat, and [tasks at a set time](scheduled-tasks.md)
- [make a picture or change one of yours](chat.md#make-or-change-a-picture), if an AI you connected can, and draw charts and diagrams
- be reached [from your phone](phone.md)

It asks you before it pays, books, deletes or publishes something on a website, and before it sends or changes anything in your mail, your calendar and the other [everyday apps](everyday-apps.md). On some websites that [can fail](browser.md#does-it-ask-before-it-pays-or-books), so stay with it when money is involved. For smaller things and other connectors, [you choose](workspace-and-bash.md#auto-semi-and-asks).

Exxperts has no AI of its own. You [connect one](provider-setup.md): a plan you have, a key, or a free one. Mail, calendar and the phone have not been tried with real accounts and devices yet, so they may not work at the first try. [What works on which computer](what-works-where.md) lists what is untried.

## What can't exxperts do yet?
<!-- ask: limits; limitations; what is missing; what can you not do; not possible; not supported; weaknesses; can you make phone calls; can you generate images -->

- It works only while your computer is on and awake. For work around the clock, put it [on a second computer that is never switched off](your-own-server.md).
- It can't answer without an AI, and it is only as good as the AI you connect.
- It can be wrong. Check what matters, above all sums, dates and prices. A sum that an answer writes out, such as
  "3 × 120 = 360", is worked out again by the app, and a wrong one is put right in the chat. So is a wrong weekday beside a
  date. It can't check an amount that only stands in words.
- It has no app for the phone. The phone [opens the exxperts on your computer](phone.md).
- It has no way to [work in one room together](#can-i-share-a-room-with-somebody). It is for one person.
- Its buttons are in English only. You can write to it in any language your AI knows.
- When a website wants you to prove that you are a person, you do that yourself. You also type your passwords yourself.

[What works on which computer](what-works-where.md#what-cant-exxperts-do) lists the rest, such as Outlook and Telegram, and what nobody has tried for real yet.

## Can I share a room with somebody?
<!-- ask: share a room; share a chat; give a room to a colleague; invite somebody to a room; work together in one room; collaborate; can two people work in one room; use a room as a team -->

No. Nobody can be invited into a room, and you can't give one away as a file. The exxperts you download [is for one person](your-own-server.md#can-several-people-use-one-exxperts).

You can share what the room made: press **Copy** beside an answer, or send a file from **Files**.

Don't share a [copy of your rooms](copy-and-move.md) for this. It always holds all your rooms, with their chats and notes.

## Who made exxperts, and is it open source?
<!-- ask: who made exxperts; who is behind exxperts; which company; Exxeta; is it open source; license; source code; may I use it at work -->

The company behind exxperts is Exxeta AG, which made it. exxperts is open source, under the Apache License 2.0: you may use it for free, privately and at work, and read, change and pass on its code. It comes without a warranty.

The code is on [GitHub](https://github.com/EXXETA/exxperts). Its engine is a changed copy of Pi by Mario Zechner, which is open source too (MIT License).

The AI you connect belongs to its own company and has its own terms. It isn't part of exxperts.

## What makes it different from a chat on a website?
<!-- ask: why use exxperts; difference to a normal chatbot; advantage; why not just use the website; what is special -->

- A room for each subject: what you say about your taxes doesn't turn up in the plan for a birthday.
- A memory you can see: each note stands in **Memory** beside the chat. You can change it, delete it or press **Undo**.
- Your computer: rooms, files and notes lie there, not with us. What the AI needs for an answer [goes to its company](privacy.md).
- Your choice of AI: each room can have its own, and you can change it in the middle of a chat.

## Which words does exxperts use?
<!-- ask: glossary; terms; what does room mean; what is a note; what is an open item; still to do; what is a skill; what is a connector; vocabulary; definitions; what does plan mean -->

| Word | What it is |
| --- | --- |
| Room | A place for one subject, with its own chat, files and memory. [Rooms](rooms.md) |
| Memory | The notes a room has made, yours to change. [Memory](memory.md) |
| Still to do | What you want to get done, in **Memory** and on **All rooms** |
| Job | Longer work beside the chat. [Long jobs](jobs.md) |
| Scheduled task | Work at a set time, or a reminder. [Scheduled tasks](scheduled-tasks.md) |
| Browser | A part of the panel beside the chat: the websites the room opens, in a browser of its own. [The room's browser](browser.md) |
| Skill | Instructions for one kind of work, which you add. [Skills](skills.md) |
| Connector | The link to another app or service. [Connectors](mcp.md) |
| Provider | The AI company your AI comes from. [Connect your AI](provider-setup.md) |
| Plan | What you pay an AI company each month, such as ChatGPT Plus |
| API key | A long row of letters and numbers from an AI company, billed by use |
| Model | One of the AIs a company offers. Large ones think better, small ones are quicker |
| Profile | A second set of rooms, notes and sign-ins, kept apart. [Profiles](data-profiles.md) |

## What is new in this version?
<!-- ask: what's new; release notes; changelog; latest features; what changed; recent updates; new version -->

What is new stands in a window called **What's new**. exxperts shows it once after an update to a new version. **Read the full notes** in it leads to [the list of all changes](https://github.com/EXXETA/exxperts/blob/main/CHANGELOG.md).

To open it again, press **Settings**, **How it works**, then **What's new**. A room can read the list of all changes for you: give it the address and ask what changed.

[See which version I have](install.md#see-which-version-i-have) says where your version stands.
