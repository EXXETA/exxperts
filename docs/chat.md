<!-- guide -->
# The chat

How to write to a room, what its buttons do, and what you can do with its
answers.

## Write to a room
<!-- ask: send a message; new line; press enter; ask a question; start chatting; message box; long text; what do I write first; empty room; catch me up -->

To write to a room, type in the box at the bottom and press <kbd>Enter</kbd>.
<kbd>Shift+Enter</kbd> starts a new line. A message can be long, such as a whole mail
you paste.

A room without messages shows up to four cards to start with:

- **Work with a folder** lets you choose a folder for the room.
- **Catch me up** asks at once what the room knows and what is still open. It
  comes once the room has notes.
- Something still to do is mostly sent when you press it. The other cards only fill the
  box, so you can change the words first.

## Does it check my spelling?
<!-- ask: spell check; spelling mistakes; typos; autocorrect; grammar; correct my text; proofread -->

Not in the message box: no word is marked there. A room mostly understands you
with typing mistakes too.

To have a text checked, paste it and say: "Correct the spelling and change nothing
else." Read names, numbers and addresses yourself afterwards.

## What are the buttons around the message box?
<!-- ask: icons in the chat; paperclip; wave button; microphone; what does this button do; plus button -->

| Button | What it does |
| --- | --- |
| The plus | [Adds files](#add-a-file-or-a-picture) to your message, and switches [Learning](memory.md#stop-a-room-from-taking-notes) on or off |
| **Dictate** | [Writes down](voice.md) what you say |
| **Call this room** | [Talks with the room](voice.md), while the box is empty |
| **Send** | Sends your words |
| **Stop** | Ends the answer, while the box is empty |

Where an answer ends by asking whether the room should do something, press **Yes**
under it, or write what you want instead.

Type <kbd>/</kbd> to pick a [skill](skills.md) or a
[saved prompt](#save-a-prompt-i-use-often), or <kbd>@</kbd> to
[ask another room](#ask-another-room-from-here).

## What stands under the message box
<!-- ask: model button; where is the model; the folder's name; which folder; auto semi asks; Works by itself; Asks first; change the model or the folder -->

| | |
| --- | --- |
| The folder's name, at the left | [Where this room works](workspace-and-bash.md#where-a-room-works). Press it to [work in another](workspace-and-bash.md#switch-between-folders) or add one |
| The model's name | The [AI that answers](provider-setup.md), and how hard it thinks |
| **Asks**, **Semi**, **Auto** or **Full access** | [When it asks you](workspace-and-bash.md#auto-semi-and-asks) |

At the computer, all three are there. On a phone there is only the model.

## Save a prompt I use often
<!-- ask: saved prompts; prompt library; reuse a message; template; fill in the blanks; placeholder; variable; text snippet; shortcut for a text; I write the same thing every week; edit a saved prompt; delete a saved prompt -->

1. Type <kbd>/</kbd> at the very start of the message box and choose **Save a
   prompt…** at the end of the list. It starts with the message you sent last. Change
   it as you like.
2. Give it a name, or leave that empty, and press **Save**.

To use it, type <kbd>/</kbd> and its first letters, then <kbd>Enter</kbd>. Its words
go into the box. Nothing is sent until you send it, so you can still change them.

For what is different each time, write a blank in braces, such as `Write an offer to
{client} for {what we do}`. When you use the prompt, the first blank is marked: type
over it, then press <kbd>Tab</kbd> for the next one.

Saved prompts are the same in every room. To change or delete one, choose **Save or
edit prompts…** in the same list. They stay on your computer and are part of
[a copy of your rooms](copy-and-move.md). An AI sees one only when you send it.

## Add a file or a picture
<!-- ask: attach a PDF; upload; send a photo; drag a file; paste a screenshot; attachment; file too big; how many files -->
<!-- open: room/files -->

Press the plus in the message box, then **Add files**. Or drag the file onto the chat, or paste it with
<kbd>Ctrl+V</kbd> (<kbd>⌘V</kbd> on a Mac). You can add several, of any kind, up
to 25 MB each.

In the desktop app, **From my screen** in the same list takes what you point at,
such as a table or a message: see [the menu bar](menu-bar.md#from-my-screen).

The file goes to the room's AI only once you send the message. It is then in the
room's **Files** and the room can use it later too. A cross on the file takes it
out again before you send. [Files](files.md) says which kinds a room can read.

You needn't wait for a large file: send at once, and the message goes by itself
as soon as the file is in. Until then it stands in the message box with **Don't
send** above it.

## Make or change a picture
<!-- ask: generate an image; create an image; draw something; make a logo; photo editing; edit my photo; remove the background; image generation; no AI can make pictures; which AI makes images; what does a picture cost; get the old picture back; earlier picture -->

Say what you want to see: "Make a wide picture for the invitation, a lake with a small
sailing boat." To change one, attach it or name it: "Same picture, but at night." The
picture stands in the chat and in **Files**. A change is a new file, and the first one
stays as it was: open the changed one, and **Earlier picture** at the top leads back to it.

Not every AI can. A room uses the AI it answers with where that one makes pictures, else
another one you connected:

| Connected | Makes pictures | One costs about |
| --- | --- | --- |
| OpenAI key | Yes. OpenAI may ask you to verify your organization first | $0.04, a large one $0.11 |
| Google key | Yes, once billing is on there | $0.03, a large one $0.05 |
| OpenRouter key | Yes, with credit there | $0.03, a large one $0.05 |
| [An address](gateways.md), such as your company's | If it offers a model for it | What it charges |
| ChatGPT plan, Claude, GitHub Copilot | No | |

Before the first picture the room asks. The question shows the words that go out, who
gets them and what it costs. After **Allow for this room** it asks no more, and **Room
settings → What it may do** has the way back. The place where a photo was taken is
removed before it goes out.

If the company refuses a picture because of its rules, the room says so. It also says so when the AI at your company's address can't make pictures after all.

## Write while the room is still answering
<!-- ask: queue; interrupt; add something; queued message; too long to queue; send now; I forgot something; correct the room while it works -->

Type and press <kbd>Enter</kbd>. Your message waits as **Queued**, and the room
takes it in after its current step or when the answer is done.

**Send now**, or <kbd>Ctrl+Enter</kbd> (<kbd>⌘↵</kbd> on a Mac), stops the answer
and sends your message at once. A waiting message also has **Edit** and
**Remove**. A message with a file waits in the message box instead, and goes by
itself once the answer is done. **Don't send** takes that back.

"Too long to queue" means that the message has over 100,000 characters, or that
very many wait already. Wait for the answer, or add the text as a file.

## Stop an answer
<!-- ask: cancel; abort; make it stop; stop button; stop the answer while it is writing; it takes too long; esc; answer stopped halfway; continue; go on; finish the answer; it broke off; try again after stop -->

Press **Stop**, or <kbd>Esc</kbd> in the message box. What the room had already
written or done stays. Stop doesn't undo a file it changed or a mail it sent.

The room knows how far it came. Say "go on from where you stopped" and it does. The
same helps when an answer broke off by itself.

**Try again** under a stopped answer sends your message once more. What the answer had
already written stays above it. To replace it instead,
[edit your message](#change-what-i-just-asked).

A message that was still waiting stays in the chat as **Not sent yet**. It goes only
when you send it. You can also change or remove it there.

## Reply to one message
<!-- ask: quote a message; quote an answer; answer to a part of an answer; refer to an earlier message; reply to a sentence; mark words; highlight text and ask; ask about a paragraph in a document; ask about part of a file; what does this sentence mean -->

Rest the mouse on an answer or on a message of yours and press **Reply**, the arrow
next to **Copy**. On your newest message it is under **⋯**. On a phone, tap the message first. To reply to a part, mark the words
in the message and press **Reply** beside them.

An answer can come in several messages. Each has its own **Copy** and **Reply**, for that
message alone. To copy them all, press **⋯** and then **Copy whole answer**.

What you reply to then stands above your words in the message box. Write and send as
always: the room knows what "this" means, also when it is from long ago. You can reply
to up to five things at once. **×** takes one off.

In the chat your message shows what it replies to. Press it to go back there.

To ask about words in a file, open it beside the chat, mark them there and press
**Reply** beside them. It works in Word, PDF, Markdown and text files, not in tables,
slides or web pages.

Only the first page or so of a long answer goes along. For the rest, mark the part you
mean. A quote is never taken for your own words, so it gives no permission. If you ask
another room, it doesn't see the quote.

## Ask something on the side
<!-- ask: side chat; side question; ask without interrupting; quick question about the chat; ask while it answers; question that doesn't stay in the chat; explain a word; not in the chat; off the record question; second small chat -->

Mark words in the chat and press **Ask on the side**, or rest the mouse on an answer and
press **⋯** beside it. On a phone, tap the answer. Then press **Ask on the side**. A small
chat opens beside this one, also while the room is still answering.

It knows what was said in the chat, the newest part of a very long one, and what the
room has noted. What you ask there isn't added to the chat or the room's notes, and the
room doesn't get it with your next messages. It can't open files, search the web or do
anything: ask for that in the chat.

If an answer helps, press **Bring into the chat**. It then stands above your message box
with the beginning of your question, at most 200 characters of it, and both go along with
your next message. Nothing is sent before you send it, and **×** takes it off again.

**×** closes the side chat, and what was said in it is gone. Memory, Files or a file only
opens over it: close that, and it is there again. Another room puts it away until you come
back; reloading the page clears it too.

The answers come from the room's AI and count in [Usage](usage.md).

## Change what I just asked
<!-- ask: edit a message; correct a typo; rephrase; ask again; regenerate; another answer -->

Rest the mouse on your newest message and press **Edit**, the pencil. On a phone, tap the
message first. Change the words and send them. The new answer takes the place of the old one.

What the room did for the old answer, such as a changed file, isn't undone; a
line says so. Older messages and messages with files can't be edited: write
a new one. For another answer to the same question, change a word and send it.

## Delete a message
<!-- ask: remove a message; delete an answer; take back; erase part of the chat; private; unsend -->

Rest the mouse on your message, press **⋯** and then **Delete**. On a phone, tap the message
first. The message and its answer go for good.

What the room had already noted from them stays in its
[memory](memory.md) until you delete the note there. A message that asked
another room can't be deleted by itself.

## See what the room did for an answer
<!-- ask: steps; sources; which websites; which files; thinking; what is it doing; reasoning; activity; log; proof; thought for -->

Rest the mouse on the answer, press **⋯** and then **What it did**. On a phone, tap the
answer first. A list opens under the answer with each step: files, websites, commands,
searches. Press a step to see what it read, ran or got back, and press again to close it.
The cross closes the list. What the room sent or changed for you, and anything that failed
or that you didn't allow, has a line of its own in the chat. An answer for which the room
looked nothing up has no **What it did**.

While the room works, one line in the chat says what it is doing now. **Thinking** means the
AI is working out what to do. Some AIs give their thoughts headings: then the line
says the newest one, such as "Comparing the three prices". Press it to
read along, where the AI company shares its thoughts.

## What does the line over an answer mean?
<!-- ask: sent but not as you wrote; no file was saved; nothing was set up; said before it was done; the last step wasn't allowed; no website was opened; it says done but it isn't; made it up; false claim -->

A line over an answer that warns you comes from exxperts, not from the AI. The
answer may say more than what happened. Believe the line.

| It says | What to do |
| --- | --- |
| "Sent, but not as you wrote" | The website got something else, and the line says what. It went out even where the answer says that it did not. Correct it with the website |
| "Sent twice" | A wrong one went out first, then the right one. The line says what the first one had. Have it cancelled if it still stands |
| "The last step wasn't allowed, so it didn't happen" | You said no, and nothing was done |
| "No website was opened for this answer" | The room didn't look at the page you named. Say "open the page" |
| "No website was opened, so this isn't done" | The answer is wrong: nothing was sent. **Try again** beside it sends your message once more, or use the page yourself |
| "Nothing was sent to the site, so this isn't done" | The page may be filled in, but nothing went out. **Try again** beside it sends your message once more, or press the button on the page yourself |
| "Not saved: …" | This file was never made, whatever the answer says. **Make it now** has the room make it |
| "Nothing was set up for this answer" | There was no reminder or task yet. Look for the card further down |
| "The room didn't set this up. Use the card below" | There is no reminder or task yet, whatever the answer says. The card holds what you asked for: press **Create** |
| "Said before anything was set up" | The room spoke too soon and then did fill it in. Press the line to read what it said, and use the card below |
| "The room's first answer" | The room was asked to look at its answer again, and the one below stands in its place. Press the line to read the first one |
| "Said before it was done", or before a file was saved | The room wrote this before the step. Read the answer below it |

## Why does it say that nothing was sent or changed?
<!-- ask: it says the mail was sent but it wasn't; it says it booked a table but there is no booking; nothing was sent for this answer; no calendar was changed; no file was changed; no picture was made; nothing is running; stopped before it was done; said it would get back to me; false promise -->

An AI can say that it sent a mail or moved a meeting when it did nothing of the
kind. exxperts knows which steps ran. Where none of them did what the answer says,
it sends the room back once, so most of the time you only see the answer put
right. If the room says so again, a line stands over the answer.
The room's memory doesn't keep it as done either.

| It says | What to do |
| --- | --- |
| "Nothing was sent for this answer" | No mail or message went out, whatever the answer says. See whether the app it needs is connected under **Connectors**, then press **Try again** |
| "Nothing was booked, bought or paid for this answer" | There is no table, ticket or payment. Let the room open the shop's or restaurant's own page, or do it yourself |
| "No calendar was changed for this answer", or no file, reminder or picture | The answer speaks of something that wasn't done. **Try again** beside it sends your message once more |
| "Nothing is running for this answer" | The room said it goes on working, and it doesn't. Ask it to start a long job |
| "No calendar or mailbox was opened for this answer" | What it says of your appointments or mails isn't from there |
| "Stopped before it was done" | The answer ends with what the room was about to do. Press **Try again** |

## Why does a room ask me first?
<!-- ask: permission; allow; approve; question from the room; confirm; not now; allow this time; allow for this room; waiting for your OK; consent; why do you ask me every time; take back a permission -->

A room stops and asks before it uses another folder, and before it sends, pays, books or
deletes something on a website or in your apps. A room on **Asks** also asks before
each command and each new website, and one on **Semi** before each new website. One on **Auto**,
as most new rooms are, [doesn't](workspace-and-bash.md#auto-semi-and-asks). On some websites
that [can fail](browser.md#does-it-ask-before-it-pays-or-books). The question stands above the
message box.

![A room asks above the message box whether it may run a command, and shows the command, the folder and the buttons Not now and Run once.](pictures/chat-question.webp)

| Answer | It means |
| --- | --- |
| **Not now** | No. The room goes on without it |
| **Allow this time** | Yes, for now. The question says how far it reaches |
| **Allow for this room** | Yes, and it won't ask again for this site or folder |

Paying, deleting, publishing and sending a mail have no lasting yes: each one has a
question of its own. [When it asks about a
website](browser.md#when-does-it-ask-before-it-opens-a-website) has its own section.

If you begin a message after you saw the question, sending it counts as no, and the
room answers your message. A written "yes" or "send it" doesn't count: press the button.
A message you had already begun waits, and the question stays open.

To take back a lasting yes:

- for a website: **Room settings → What it may do**, under **Websites you allowed**;
- for a folder: press the [folder's name under the message box](workspace-and-bash.md#switch-between-folders), then ⋯ beside it;
- for small things in the browser: **Browser**, then **Sites and sign-ins** in the ⋯ menu;
- for a connector: **Settings → Connectors**.

## What happens to a question when I close exxperts?
<!-- ask: not done yet; closed the app while it asked; restart; missed a question; ask me again; question gone -->

If you close exxperts while a room asks you something, that step isn't done. The room
then says **Not done yet, needs your OK** with what it wanted to do. Open the
room and have it ask again. An old question can't be answered with yes, because things
may have changed.

## Ask another room from here
<!-- ask: mention; at sign; use what another room knows; rooms talk to each other; share between rooms; consult; ask two rooms; cross-room -->

Type <kbd>@</kbd> at the start of your message and pick a room. Then write your
question and send it. The other room answers from its memory. It uses no
files or websites, and its memory isn't changed.

The answer joins this chat with your next message. The other room answers with
its own model, so your question and the newest part of this chat go to that
room's AI company. **Stop** ends it. To ask once more, send the question again. If the
other room took too long, **Ask again** under its line does that for you.

## Ask several rooms and compare their answers
<!-- ask: round table; compare rooms; second opinion; several rooms at once; side by side; where do they disagree; vote; panel -->

Type <kbd>@</kbd> at the start of your message and pick up to six rooms, one
after the other. Each answers from its own memory. Then a short comparison says
where **They agree**, where **They disagree** and what **Only one room says**.
Nobody has tried yet how good the comparison is with a real AI.

Each room costs one answer, and the comparison costs one more. **Skip** goes on
without a slow room. Press a room's name to read its own words.
[Asking all rooms](ask-your-rooms.md) can do the same with **An answer from each room**.

## Open the panel beside the chat
<!-- ask: side panel; right side; where is memory; where are my files; where is the browser; computer tab; close the panel; hide the right side; make the panel wider; panel too narrow; drag the edge -->
<!-- open: room/memory -->

The button at the top right opens the panel and closes it. <kbd>Ctrl+Shift+B</kbd>
(<kbd>⌘⇧B</kbd> on a Mac) does the same. The three words on top choose what it shows:

- **Memory**: what the room [knows](memory.md).
- **Files**: [its files](files.md).
- **Browser**: the [websites](browser.md) it opens, while it uses them or you do.

It opens where you had it last. For the room's
[settings](settings.md#open-a-rooms-settings), press its door and name on top of the
chat. Drag the edge between the chat and the panel to make it wider or narrower:
exxperts keeps the width. An open file also has **Maximize panel**. On a phone each part
fills the screen.

## See older messages
<!-- ask: history; earlier messages; scroll up; old chat; previous conversation; where is my chat; messages disappeared; chat is empty -->

Scroll up. After **Clear screen**, press **Earlier messages** at the top of the
chat. To find a certain message, press <kbd>Ctrl+K</kbd> (<kbd>⌘K</kbd> on a Mac)
and type a word from it: see [Search](finder.md).

If you had pressed **Delete conversation**, the messages are gone for good.

## Does a chat get too long?
<!-- ask: context limit; start a new chat; the room forgot; context window; long conversation; slow; token limit; compact; why was my chat shortened -->

No, you can go on in the same room for months. When a chat gets long, the AI
reads a summary of the older part and the newest part whole. The older part stays
on the screen, you can search it, and the room can look things up in it.

The summary is written once, not at every message. A small model of the same company
writes it if you have one, else the chat's own. If no AI can, for example because your
account is at its limit, exxperts keeps the start and end of your messages itself. That
costs nothing, but holds less than an AI's summary.

What you asked the room to forget is left out of the summary.

With **Learning** off, a long chat is shortened too. The room then has only the summary of
the older part: it can't look up the exact words from there, because what you say while
**Learning** is off is never searched by the room. The chat tells you once, when that begins.
You still see everything, so paste a text again when its exact words matter.

If a room has a detail wrong, tell it again, or put it in its
[memory](memory.md).

## Start with an empty screen
<!-- ask: clear the chat; new chat; tidy up; clear screen; hide messages; start over; fresh start -->

Press the room's name at the top of the chat, then **Archive or delete**, and
**Clear** at **Clear screen**. Your messages are only out of view: the room still knows them, and **Earlier messages** shows them
until you leave the room.

For a new subject, [make a new room](rooms.md). To have the messages gone,
[delete the chat](#delete-the-whole-chat).

## Delete the whole chat
<!-- ask: delete this chat; delete a chat; delete conversation; erase history; reset a room; delete all messages; wipe; forget everything; delete this chat but keep what you know -->
<!-- open: room-settings/general -->

To delete a chat, press the room's name at the top of it, then **Archive or delete**,
and **Delete** at **Delete conversation**.
All messages of the room go for good, with the record of mails and events it sent.
Things that still waited for your yes go too.

The room's notes and files stay. Notes can be
[deleted in Memory](memory.md), and [the whole
room](rooms.md#delete-a-room-for-good) in **Room settings**.

## Copy an answer
<!-- ask: copy to Word; paste into a mail; copy text; share an answer; get it out; copy a table to Excel -->

Rest the mouse on the answer and press **Copy**. Pasted into a mail or Word, it
keeps its headings, lists and tables. Pictures, charts and diagrams aren't
copied; each has its own **Copy image**.

A table has **Copy table**, which pastes into Excel, Word and Google Docs in
cells. Code has **Copy code**.

## Save a picture from the chat
<!-- ask: download image; copy a picture; make a picture bigger; enlarge a picture; right-click a picture -->

Rest the mouse on the picture. **Copy image** copies it for a mail or Word. The arrow
beside it, **Download**, saves it on your computer. Click the picture to see it large
beside the chat.

This is for pictures from your files and those the room made. A chart or a diagram
has only **Copy image**.

## Get an answer as a Word file
<!-- ask: export to Word; docx; PDF; download; save as document; Excel file; save the answer -->

Ask the room: "Put this into a Word file." It works for PDF and Excel too, and
the file then stands under the answer and in **Files**.

A plain Excel table works at once. For the others the room's commands must be
on. On Windows 10 they are off at first: see
[Word, Excel, PowerPoint and PDF files](files.md#word-excel-powerpoint-and-pdf-files).
Without them, a report or a text file still has **Download for Word** when it is open.

## Print or save the whole chat
<!-- ask: print the chat; print the conversation; print an answer; on paper; printer; export the chat; save the chat as PDF; download the chat -->

exxperts has no button to print a chat or to export it as a file.

- For one answer, press **Copy** beside it, paste it into Word and print it there.
- For more, ask the room: "Put what we decided into a Word file." Expect a summary,
  not every word.
- In a browser you can press <kbd>Ctrl+P</kbd> (<kbd>⌘P</kbd> on a Mac). Nobody has
  checked how a chat looks on paper, so look at the preview first.

To keep all chats safe, [save a copy of your rooms](copy-and-move.md). That file is for
exxperts, not for reading.

## Tables, charts and diagrams
<!-- ask: chart; graph; pie chart; flow chart; make it bigger; zoom; see the numbers; picture of a chart; mermaid; maths; math formula; equation; latex -->

Ask for one: "Show this as a chart." A room can draw bar, line and pie charts and
diagrams such as a flow chart.

- A bar chart with a few bars has the number on each. **Table** beside a chart shows
  all its numbers, and **Chart** goes back.
- **Copy image** copies a chart or a diagram as a picture.
- **Open expanded diagram** makes a diagram large. There you can zoom, and
  **Fit** shows all of it.

Formulas show as in a maths book. For a chart inside an Excel or Word file, ask for the
file.

## Where does a link in an answer open?
<!-- ask: click a link; open a link in an answer; is this link safe; open this link; mail address in an answer -->

A link in an answer opens in your own browser, not in the room's. A mail address opens
your mail program. Rest the mouse on a link to see where it leads. A link to a file
the room made or has opens that file beside the chat.

The room doesn't see the page you open this way. If it should work there, say "Open this
page", and it uses [its own browser](browser.md).

A link inside a file beside the chat asks "Open this link?" first and shows the
address. If you don't know the address, don't open it.

## Use a room on two screens at once
<!-- ask: two windows; second computer; open on my phone; open in another window; open here; synchronise; same room twice; answer here -->

You can have a room open on your computer and your phone. Each shows what the
other is doing. This was tried with a made-up phone, not yet with a real one.

- While the room answers on one screen, the other shows the answer too. What you
  write there waits and goes out by itself.
- If the room waits for a yes on the other screen, **Answer here** brings the
  question over.
- If a screen says **This room is now open in another window.**, press
  **Open here** to go on there.

Nothing you wrote on either screen is lost.

## I left without sending. Where are my words?
<!-- ask: draft; unsent message; lost my text; my message is gone; not sent; did it send; try again -->

They are still in the room's message box, and the list of rooms says
Unsent message. On your own computer they are there for 30 days, also after you closed the
window or exxperts. If you had begun a message to the same room in two windows and closed
both, the two stand in the box one under the other. Files you had added to them are not: add those again.

They are kept in the browser or app where you typed them, not on your other
devices.

A message that was sent but didn't get through says **Not sent**, also one you sent just
before you closed the window: open the room again to see it. The line under it
says why and offers what helps, such as **Try again**: see [When your AI stops
answering](provider-setup.md#when-your-ai-stops-answering). On a phone without a
connection it says **Waits for the connection** and goes out by itself.
