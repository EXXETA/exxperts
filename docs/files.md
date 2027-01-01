<!-- guide -->
# Files

Give a room your files, and get back what it makes from them. A room shows
every file under the message or the answer it belongs to, and all of them in
**Files** beside the chat.

## Give a room a file
<!-- ask: upload a document; attach a PDF; add a photo; paste a screenshot; drag and drop; send a file -->
<!-- open: room/files -->

Press the plus in the message box, then **Add files**, and choose one or
more files. You can also:

- paste a screenshot, a picture or a copied file into the message box;
- drag files onto the chat. They join your next message;
- drag files onto **Files** beside the chat, or press **Add** at its bottom, then **Add files**.
  They are only stored there, and you can ask about them whenever you like.

The room gets its own copy, so your file stays as it is. To take one out before
you send, press the ✕ on it.

Each file shows what the room got from it, such as "2 pages" or "text
extracted", or why it can't read it. The room sees the names of its newest
files with every message. What is inside a file goes to the AI company only
when the room reads it.

## How big a file can be
<!-- ask: size limit; maximum file size; file too large; this file is too big; how many files; upload fails -->

A file can have up to 25 MB. There is no limit on how many you add, but large
ones are read in parts:

| File | What the room can read |
| --- | --- |
| Excel (`.xlsx`) | up to 10 MB |
| PDF | the first 200 pages |
| PowerPoint (`.pptx`, `.potx`) | the first 500 slides |
| Any text | the first 2,000,000 characters |

A long file is read bit by bit, and each part uses some of your AI plan. For a
long one, say which chapter or sheet matters. For a file over 25 MB, let the room
[work in the folder](workspace-and-bash.md) it lies in, or split it.

## Which files a room can read
<!-- ask: what file types work; can it read Excel; can it open a zip; does it read scans; HEIC; old Word file; unsupported file -->

A room reads these:

- PDF. A scan without text is shown to the AI as pictures, so it needs an AI
  that sees pictures;
- Word (`.docx`), Excel (`.xlsx`) and PowerPoint (`.pptx`, and templates, `.potx`);
- pictures: PNG, JPEG, GIF and WebP;
- text of any kind, such as `.txt`, `.md`, `.csv`, web pages and code.

Any other file is kept, but the room can't read inside it:

- old Office files (`.doc`, `.xls`, `.ppt`): save them as `.docx`, `.xlsx` or
  `.pptx` and add them again;
- a zip: unzip it and add the files you need;
- iPhone photos in the HEIC format: save them as JPEG first;
- sound and film. In the desktop app you can have [notes from a recording](recordings.md).

What is filled into a PDF form or typed onto a page is read with that page. It doesn't
see pictures and comments in a PDF, comments on slides, or charts, pictures and cell
comments in an Excel file.

## A file with a password, or a damaged one
<!-- ask: password-protected PDF; locked file; PDF with a password; where do I type the password; is the PDF password saved; password-protected Word file; encrypted document; file may be damaged; can't read this file; corrupt file; this file can't be shown here -->

A PDF that asks for a password opens in exxperts: click the file and type the password
where its pages come. You see the pages, and the room can read the PDF too.

The password isn't kept, and it doesn't go to the AI. Don't write it into the chat: that
goes to the AI company. What the PDF says is kept on your computer for the room, without
the password. It goes when you delete the file, or when the room hasn't read it for 30
days. Until then the room doesn't need the password again, and you type it each time you
open the file. A PDF you deleted and put back asks for it again. Of a scan with a password, the room sees the first 40 pages.

A Word, Excel or PowerPoint file with a password doesn't open here. Open it in its own
program with the password, save a copy without one, and give the room the copy.

"The room can't read this file. It may be damaged." means that the file broke on its way
or was never finished. Open it in its own program. If that works, save it under a new
name and add that. If not, get the file once more from where it came from.

## Show a room a picture
<!-- ask: can it see images; photo; screenshot; why can't it see my picture; vision; it says it can't see the image; it forgot my picture -->

Paste or attach the picture and ask about it. Whether the room sees it depends
on the AI model you chose. One that takes no pictures gets only the file's
name, and the room tells you that it can't see it. Press the model's name under the
message box, pick another one and ask again.

Large pictures are made smaller before they go to the AI. One with more than 40 megapixels,
such as a phone's photo at its finest setting, is too large for that: add a smaller copy. For tiny print, take a
screenshot of the part that matters and paste that.

With a gateway or a model on your own computer, you say yourself whether a model
takes pictures: [What each model can do](gateways.md#what-each-model-can-do).

A room can also [make a picture or change one](chat.md#make-or-change-a-picture).

In a long chat with many pictures, the oldest are no longer sent along. The files are
still there. Say "Look at the picture of the kitchen again", and the room opens it once
more.

## Get a file back from a room
<!-- ask: make me a document; create a file; where is the file it made; download; save as; export result -->

Ask for it and say what kind: "Put this in a Word file", "Make a list I can open
in Excel". The file shows under the answer as a small card with its name and size, or
how much changed in it. Click it to open the file beside the chat. **See changes** under
its name shows what changed.

It already lies in the room's folder on your computer. To put a copy somewhere
else, open the file, press ⋯ → **Show in Finder** or **Show in Explorer**, and copy it there.
On Linux, press ⋯ → **Download**.

In **Files**, **Download** is under ⋯ beside the file.

If a room says by name which file it saved and there is none, a line under the answer
tells you so. Press **Make it now** beside it.

## Use a web page in the chat
<!-- ask: html in chat; show html page; live page; interactive page; calculator; little app; make me a tool; chart I can click; page and code; see the html code; page stopped answering; page is too small; only a card for my html file; run it again -->

Ask for a page, such as "Make me a page that splits the bill". It runs right under the
answer, and you can press and type in it there. **Code** shows its text, **Page** the page
again. The two arrows beside it, **Open large**, give it the whole width.

- When the room changes the page, it runs under the newest answer. The answers above keep
  a card, and a click there opens the file as it is now.
- A page that doesn't answer for about ten seconds is closed. **Run it again** starts it
  afresh, without what you typed in it.
- A page that takes drawing tools from the internet waits until you press **Run this page**.
  In Firefox, Safari and on an iPhone, every page does. When the room changes the page, it
  waits for you again.
- Where a page asks before it deletes something, press the same button again to agree.
- A form works when the page itself does something with it, as a list that adds what you type. One
  that would send your words away says that it can't.
- Links to other sites don't open from there. [What a page can
  send](privacy.md#what-can-a-web-page-a-room-made-send) says why.

You see a card in place of the page when an answer made more than two files, and when the page is
over 3 MB or needs other files beside it. On a phone, a page from the room's folder is a card too.
What you type in a page isn't saved: it is gone when you close the chat, and can go when you
scroll far away from it.

## Word, Excel, PowerPoint and PDF files
<!-- ask: make a powerpoint; make me an Excel file; make a Word document; create Word document; make a PDF; make a spreadsheet; build a presentation; convert to PDF; docx; why only markdown -->

A room makes and changes Word, Excel, PowerPoint and PDF files by running
small programs, so [its commands](workspace-and-bash.md) must be on. Without them it
still makes a new Excel file from a table, with sums and other formulas, but without charts.
The words of any other such file it then saves as plain text (`.md`), and tells you so.
On your computer it asks you when it needs them for a file, and one press turns them on. On a phone, or
where you switched them off, it can't ask: turn on **Run commands** in **Room settings → What it
may do** on the computer.

What it needs depends on the computer:

- Desktop app on a Mac with Apple silicon, on 64-bit Windows or on Linux: nothing to
  install. Exxperts downloads its own Python and what it needs for these files
  in the background, with the first answer in a room with commands on.
- Elsewhere: Python 3.10 or newer must be on the computer, with pip. The room can add the
  libraries itself. [On Linux](install.md#install-with-one-line-in-a-terminal), one line installs what is missing.

Every text file ending in `.md` can also become a Word file without that: open
it, then ⋯ → **Download for Word**.

## Slides in your company's template
<!-- ask: company template; corporate design; potx; PowerPoint template; our own slides; brand; add slides to my presentation; use our layouts; change a slide; template master -->

Give the room your company's PowerPoint template (`.potx`), or a presentation that
already looks right (`.pptx`), and say what the slides are for: "Make five slides on the
move to the new office, in our template".

The room makes them with a small program, so [its commands](workspace-and-bash.md) must be
on. If they are off, it asks you or tells you [where to turn them on](workspace-and-bash.md#let-a-room-run-commands).
Your template stays as it is.

It also works on a presentation you have:

- "Add a slide with these figures after slide 4."
- "Make one more like slide 7, for Basel."
- "Take slide 3 out and shorten the text on slide 5."

The earlier version is kept, so you can [go back](#get-an-earlier-version-back).

Good to know:

- Close the presentation in PowerPoint first, or your next save there takes the change
  away again.
- While its page is open, a room whose AI takes pictures looks at the slides it made and mends
  what is cut off or hard to read. Look through them yourself before you send them on.
- An old `.ppt`, or a file with a password, has to be saved as `.pptx` without one first.

## Not saved: a file with this name is there
<!-- ask: not saved; replace it; save as a second file; overwrite; file already exists; two versions -->

The room wanted to save a new file, and one with that name is already in the
folder. A room has to say that it means to replace a file, so nothing was
written and your file stays as it was. Under the answer, press one of these.
Each sends the room a short message in your name:

- **Replace it**: the new file takes its place. The old one can be
  [brought back](#get-an-earlier-version-back) for 30 days.
- **Save as a second file**: both stay, the new one under another name.

## Find a file again
<!-- ask: where are my files; list of files; files panel; sidebar; missing file; see all attachments; Other folders; New files go here -->
<!-- open: room/files -->

Open **Files** beside the chat. It has up to four parts, each with the newest first:

- **From the chat**: what you added, what came from a mail, and what the room
  made for you there. When there are many, a line such as **Show 12 more** brings the
  rest.
- The [folder the room works in](workspace-and-bash.md#where-a-room-works), by its name, or
  **Room folder** until you choose one. New files go there. To
  [work in another](workspace-and-bash.md#switch-between-folders), press its name under the message box. To show a file on your computer,
  press ⋯ beside it.
- **Room folder**, once you chose a folder: what the room made before lies there.
- Deleted files: what you or the room [deleted from these folders](#delete-a-file) in the
  last 30 days.

Files lists only the folder the room works in. The others it may use stand in the menu
under the message box: move the tick to one and its files show here.

Press a folder to look into it. The arrow beside its name leads back out.

What changed last is on top, folders and files in one list. For the alphabet, press the
three lines beside the folder's name and choose **Name A→Z**. **Newest first** goes back.
A folder's date changes when something directly in it is added, renamed or removed.

Secret files, such as passwords and keys, aren't listed. A folder shows its newest
2,000 files and folders.

On a phone, only the files from the chat are there. The folders show at the
computer.

## Ask without knowing where it stands
<!-- ask: search in my files; find something in a PDF; which file says; I don't know the word; other words; another language; search my folder; it doesn't find it -->

Ask in your own words, in your own language. The room looks through the files of the
chat and through its folders for the places that say it, also in PDF, Word,
PowerPoint and Excel files. "How long before I must cancel?" finds the notice
period, and a German question finds an Italian contract.

The files are searched on your computer, as they are at that moment. Only the places
found go to the room's AI: press **Looked through the files** in the chat to see them.

- The first search in a large folder can take several rounds, as each document is
  read once. The room says when some are still to be read. Ask it to go on.
- Scans and pictures have no words to search. The room finds them by their names.
- Too large to search in a folder are texts over 2 MB and documents over 25 MB.
- Secret files are [left out](workspace-and-bash.md#which-files-stay-closed).

If it doesn't find something, name the file or say another word that may stand there.

So that it needn't read a folder's documents again each time, exxperts keeps their text
with the room, up to 100 MB. It goes when the file changes or is gone at the next
search, when you take the folder away from the room, and with the room.

## Look at a file beside the chat
<!-- ask: open file; preview; viewer; zoom; full screen; search in PDF; too big to show; speaker notes; hidden slide; wrong font; looks different from PowerPoint; copy cells; only part of this file is shown -->

Click a file, under an answer or in **Files**. PDF, Word, Excel, PowerPoint,
pictures, web pages, text and tables open beside the chat. When the room changes the
file, the view follows.

![An Excel file with the costs of a kitchen, open beside the chat of its room.](pictures/files-spreadsheet.webp)

You can zoom, make the panel larger with **Maximize panel**, and in a PDF search
with the magnifying glass at the bottom left. More is under ⋯, such as **Open in a new tab**.

You can [change a text](#change-a-text-yourself) there yourself. For other kinds, [tell the
room what to change, or open the file in its own
program](#change-a-word-excel-powerpoint-or-pdf-file).

Word and PowerPoint files are shown in their own fonts when your computer has them.
A PowerPoint file can also bring its fonts along. In PowerPoint this is **Embed fonts in
the file**, in the options for saving. For a font that is in neither place you see a
similar one, and lines can then break elsewhere. Text along a curve is shown straight.

- A long table (`.csv`) says how many rows and columns it has. It shows all rows and the
  first 500 columns.
- In an Excel file, drag over cells and press <kbd>Ctrl+C</kbd> (<kbd>⌘C</kbd> on a Mac)
  to copy them.
- Under a slide you see its speaker notes, and whether it is hidden.
- "Only part of this file is shown" means that the file is very large. Open it in its own
  program to see the rest.
- A web page opens at once in the desktop app and in a current Chrome or Edge. In another browser
  you press **Run this page** first: there a page made to trick you could send what's in it to
  someone. Run it only if you trust it. [What such a page can
  send](privacy.md#what-can-a-web-page-a-room-made-send) says more.
- A zip shows the names of what is in it.
- A text over 1,000,000 characters doesn't show.
- For other kinds it says "This kind of file can't be shown here." Open it in its own
  program, or press **Download it** for a file from the chat.

## Change a text yourself
<!-- ask: edit a document; can I edit it here; write in a file; correct a typo myself; editor; save my changes; Markdown; bold; add a table; both changed the file -->
<!-- open: room/files -->

Open a file ending in `.md` or `.txt` beside the chat, press **Edit** and write. An `.md`
file stays formatted while you write, with bold, lists, links and tables in the line above.
A `.txt` file has only its letters. [All other
kinds](#change-a-word-excel-powerpoint-or-pdf-file) you change another way.

The file changes only when you save it: press the disk at the top, or
<kbd>Ctrl+S</kbd> (<kbd>⌘S</kbd> on a Mac). Press **Done** or <kbd>Esc</kbd> when you have
finished. If something isn't saved then, exxperts asks first.

The room sees the file as you saved it last, and a line at the message box says when you have
changes it can't see. It is told with your next message that the file has changed, and reads it
again before it answers from it.

- If the room or another program changes the file while you write, both changes go
  together. If both changed the same lines, it asks: **Keep mine** or **Take the other**.
  The other text stays among the [earlier versions](#get-an-earlier-version-back). If it
  can't be kept there, nothing is written until you say so.
- If the window closes or the computer stops before you saved, what you wrote comes back when
  you press **Edit** again, in the same browser and for 30 days. If the browser has no room to
  keep it, it says so.
- If your text can't be saved, it says **Not saved yet, trying again** or **Not saved**.
- A room writes over a text you changed here only once it has read it as it is now.
- What you didn't touch stays as it was, to the letter.
- There is no **Edit** on a file in a folder the room may only read, on a text over 400,000
  characters, or on a phone that may only look. On a phone you change files from the chat.

## Change a Word, Excel, PowerPoint or PDF file
<!-- ask: edit a Word document; can I edit a Word document here; edit docx; edit an Excel file; edit xlsx; change a cell; edit a PowerPoint file; change a slide; edit pptx; fill in a PDF form; write on a PDF; sign a PDF; edit csv; edit html; edit json; there is no Edit button; track changes -->
<!-- open: room/files -->

Beside the chat you only look at these files, and at tables, web pages and code. To change one:

- Tell the room what to change: "Put the new price into the offer" or "Make slide 3
  shorter". You see [what it changed](#see-and-undo-all-a-room-changed), and can undo it.
- Or [open the file in its own program](#open-a-file-in-word-excel-or-its-own-program) and
  change it there. The room sees what you change in its folder.

## See where in a file an answer stands
<!-- ask: which page; page number; source; citation; why no page; where does it say that; prove it; check the answer; jump to the passage; quote; reference; no page shown; which page did you get that from; where did you get that from -->

Behind a sentence that rests on a file, the answer names its place in small grey words:
"page 4" in a PDF, "slide 2", "row 3" of a table, a cell in Excel, or the heading it
stands under. Press it, and the file opens beside the chat at that place, with the
passage marked.

Exxperts finds the place itself. It holds the figures, dates, names and words of each
sentence against the files the chat has read, on your computer and without an AI, so it
costs nothing. It names a place only where they stand together, and nowhere else alike.
Still read the passage: whether the AI understood it is another matter.

No place shows:

- when the figures aren't in the file: a sum the AI worked out, or a number it got wrong;
- when the same stands in several places of your files;
- when the answer says it in words quite different from the file's, or in another
  language without a figure or a name;
- for a scan or a picture, which have no words to look for. A page the AI names there is
  only what it believes it saw;
- for web pages (`.html`), and for a file that the room read with a program of its own.

Then ask "Where does it say that?".

If the file changed since, its place is looked up again. When the passage is gone, the
file opens and says so.

On a phone, a place in a file of the room's folder can be read but not pressed.

## Open a file in Word, Excel or its own program
<!-- ask: open in Word; open in Excel; show in Finder; show in Explorer; open with; edit the file myself -->
<!-- open: room/files -->

Open the file beside the chat and press **Open in Word**, **Open in Excel** or
**Open** above it. In **Files**, the same is under ⋯ beside the file, or with a
right-click. This is for a Mac and for Windows, at the computer. It was tried with Word,
Excel and PowerPoint on a Mac. On Linux, press **Download** for a copy, or open the room's
folder in your file manager.

- A file in the room's folder opens itself. What you change there, the room
  sees. **Show in Finder** or **Show in Explorer** shows where it lies.
- A file you added in the chat opens as a copy. Save the copy and add it again
  if the room should see your changes. A text you can [change beside the
  chat](#change-a-text-yourself) instead.

Web pages, scripts and Office files with macros aren't opened this way, since
they can run something on your computer. Look at them beside the chat instead.

## Spreadsheets and their totals
<!-- ask: formulas; wrong total; numbers empty; Excel shows zero; calculate; sum; charts missing -->

When a room makes or changes an Excel file, exxperts works out its formulas on
your computer, tells the room the results and saves them in the file. So the
numbers in the answer are the ones in the file, not guessed by the AI.

A table in plain text (`.csv`) that a room reads is added up the same way: what
each column of amounts comes to, and how much of it belongs to each name. If the
room then saves a table with other numbers, exxperts tells it which are wrong.

It does this for files up to 10 MB. If a formula can't be worked out here, or
could come out differently in Excel, the room is told and gets no numbers from that file. Open it in Excel or Numbers,
which calculate by themselves.

Charts in an Excel file show beside the chat too, drawn from the numbers in the sheet.
A few can't be drawn, such as one with thousands of values or with its numbers in
another file. A line then says "This chart can't be shown here." The room itself can't
see the charts in a file, only the numbers.

Whether Excel and Numbers show the saved results without calculating again
hasn't been tried with the real programs.

## Rename a file
<!-- ask: change file name; wrong name; rename attachment; call it something else -->
<!-- open: room/files -->

In **Files**, press ⋯ beside the file, then **Rename**. Write the name and press
<kbd>Enter</kbd>. You can also ask the room: "Rename offer.docx to offer-2.docx".

If you rename a file from the chat and the name is taken, it gets a number.

A file in the room's folder, or in another folder the room may change, gets its new name
on your computer too, and keeps its [earlier versions](#get-an-earlier-version-back).
That works at the computer, not on a phone.

## Move a file to another room
<!-- ask: move to another room; share a file between rooms; copy a file to another room; wrong room; use the same file in two rooms -->
<!-- open: room/files -->

In **Files**, press ⋯ beside a file from the chat, then **Move to another room…**.
Choose the room and press **Move**. The file then stands in that room's **Files**, and
its AI can read it when you ask about it.

Tick **Keep a copy in this room** if both rooms should have it. The button then says
**Copy**. After either one you can press **Undo** for a short while. If the file was
changed in the meantime, in one room or the other, it stays in both.

What this room already read of the file stays in its chat and memory.

A file in the room's folder has no such entry. Move it on your computer, or attach it
in the other room.

## See and undo all a room changed
<!-- ask: what did the room change; which files changed; undo everything; undo all; see all changes; list of changes; what changed; take back the last answer; diff; compare files -->

When an answer changes several files, or deletes, moves or renames one, a line under it says
so, such as **Changed 3 files, made 2 and deleted 1**. Press it at the computer. The list opens beside the chat,
with what changed in each file.

- **Undo** takes back one file, **Undo all** the whole answer. **Redo** brings a change
  again.
- Moved and renamed files go back to their old place, deleted ones return, and new ones
  go to the [deleted files](#delete-a-file).
- Press a file's name to open it, and **Back to what changed** to return.

If you or another program changed a file since, nothing of that is lost. Where the two
changes stand in different lines, **Undo** keeps yours. Where they don't, the file stays
as it is and the list asks you.

[Long jobs](jobs.md) and scheduled tasks have the same line. On a phone it opens the
names only: you see the changes and undo them at the computer.

A picture, a film or a program has no lines to compare, so the list only says that it
changed. It can be undone all the same. If someone else saves a file while a command
runs, the list counts that as the room's change.

## Delete a file
<!-- ask: remove a file; delete an attachment; get rid of a document; undo delete; recover a deleted file; the room deleted my file; the AI deleted my files; deleted folder; put back; free up space -->
<!-- open: room/files -->

In **Files**, press ⋯ beside the file, then **Delete**. No question comes, but you can
press **Undo**. What happens after that depends on where the file lies:

| The file | After you delete it |
| --- | --- |
| From the chat | Gone for good in less than a minute. If you added it yourself, your own file stays |
| In the room's folder, or another one the room may change | Kept for 30 days |

What a room deletes in these folders is kept for 30 days too, also by a command, at any
size, and with hidden files and whole folders.

If exxperts or the computer stops while a command runs, look there too: files the
command had written over by then lie among the deleted ones, as they were before.

To get one back, look at the foot of the folders in **Files**: open the line that says
how many files are deleted, and press **Put back**. **Delete for good** there ends the 30
days, and its earlier versions go too. You delete and put back files of a folder at the
computer only.

Until then a deleted file still takes its space on the disk. If a room deletes large
files to make space, press **Delete for good** as well. If the disk is nearly full, what a
room deleted more than a day ago can go sooner, the oldest first.

Not kept:

- what you or another program delete outside exxperts;
- folders a program fills again by itself, such as `node_modules`;
- a file that a cloud drive keeps only online. Look in that drive's own bin.

If a command could delete or write over something exxperts
can't keep, the room asks you before it runs, also a room on **Auto**. The
question names the files. This happens for files outside the room's folders, for very
large ones on another disk, and where the command doesn't say which place it means.
On [**Full access**](workspace-and-bash.md#auto-semi-and-asks), the command runs without
that question.

What the room already read of a file stays in the conversation, and a note about it
stays in its [memory](memory.md). Deleting a conversation keeps its files.

## Get an earlier version back
<!-- ask: version history; undo a change; restore old file; it overwrote my file; previous version; backup -->

Open the file beside the chat. If the room or you changed it there, **See changes** stands
under its name. Press that to see each change.
**Undo this change** takes back the newest, **Go back to before this** an older one. You
can undo that again too.

Exxperts keeps the version from before each time a room changes a file in its folder or
in another folder it may change, by a command as well, also one that failed or that you
stopped. It does the same when [you change a text beside the chat](#change-a-text-yourself),
in a file from the chat too: what you save in one go is one version. You find them for
30 days:

- up to 100 versions of a file and 1 GB for a room. Past that the oldest of the room's
  own go first;
- a file over 10 MB has no list of versions, but the list under the answer can still
  [undo the change](#see-and-undo-all-a-room-changed);
- not for a file you only changed in another program, or one you moved outside exxperts.

One kind of change may have no way back: a command writes into an old file without naming
it, in a folder with very many or very large files. It can happen on Windows, on most Linux
computers, and on a USB stick or another drive that can't make instant copies. The list then
says that it can't be undone.

## Where the files lie on my computer
<!-- ask: folder location; where are my files saved; where did my letter go; where are attachments stored; path; Exxperts rooms; .exxperts rooms; kept in exxperts; disk -->

A room's files are saved on your computer:

- What a room makes: in the [folder you chose for it](workspace-and-bash.md#let-a-room-work-in-a-folder-i-have).
  As long as you chose none, in `.exxperts rooms` in your home folder, with a folder for each
  room. It is hidden, and lies beside your data if you moved it before you made the room.
- What you added in the chat: in the app's own data, in
  `.exxperts/app/personalized-agents`, sorted by room. To use such a file
  elsewhere, take **Download** in **Files**, not that folder.

If you use several [profiles](data-profiles.md), each keeps its own app data.

Deleting a room deletes what you added in its chat, what it kept in exxperts, its earlier
versions and its deleted files. [A folder you chose](rooms.md#delete-a-room-for-good) stays
as it is.
