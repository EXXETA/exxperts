<!-- guide -->
# Long jobs

Some work takes longer than an answer, such as comparing twenty offers or
thorough research. A room can do that as a job beside your chat,
and you go on writing meanwhile. The same room does the work, with the same AI and what
it knows, in a second conversation of its own. Its card says **Background job**.

## Give a room a long job
<!-- ask: background job; subagent; is this a subagent; second agent; run in the background; do research for me; deep research; big report; work on this while I do something else; start a job; why did you start a job without asking; job started by itself; job I didn't ask for; which AI does a job use; job model choice; cheaper model for a job -->
<!-- open: scheduled -->

Tell a room what you want in its chat: "Compare these five venues in the
background and tell me which fits". For research you call deep or thorough, a
room may make a job by itself, and says so. Any other report it writes in the chat. A job
that looks things up on the web [shows you its
plan first](#read-the-plan-before-it-starts). Any other starts at once. **Stop** on the job's
line ends it.

You can also start one without the chat:

1. Open **Scheduled** and press **New task**.
2. Write what to do and choose the room.
3. Under **When**, choose **Now**.
4. Press **Start task**.

A job uses the AI the room has when it starts, and keeps it to the end. For a cheaper
one, change the model under the message box before you ask. A job often uses
much more than an answer, and counts towards [your usage and your monthly
limit](usage.md).

## Read the plan before it starts
<!-- ask: plan of a research job; change the plan; start it; start without a plan; how much will it cost; spending limit for a job; budget for one job; time limit; it stopped at its limit; go on; not started; show the plan; plan is gone; stop a job at 2 dollars; stop at a sum -->

A job that looks things up on the web waits with its plan above the message box: the questions it
answers, where it looks, about how long it takes, and where it stops. Nothing has run yet.

- **Start** begins it. This is also your yes to [the public pages it
  finds](#a-job-wants-to-open-a-website).
- **Change** turns the questions and the places into fields. There you can also have it ask you
  before it opens pages. Or say in the chat what should be different: you then get a new plan.
- **Not now** puts it aside. Its line in the chat keeps **Show the plan**.

You can also tell the room to start it, once the plan is there. The room can't start it before you
wrote or said something after it.

**Stops at** is the most the job may use. If you pay for your AI by use, that is a sum, such as $2.
With a plan such as ChatGPT or Claude it is time at work, such as 30 minutes. Time in which it waits
for you doesn't count. Click it to choose another.

A job ends a little before its limit, so that it can still write down what it has found by then. The
report says so, and a button there lets it go on with as much again. A change you ask for later gets as much again
too. If the AI writes no report, you get its notes and the pages it read.

To skip the plan, say so: "Start right away". Such a job has no limit of its own. Neither has one you
start on **Scheduled**, which never shows a plan.

## See how far a job is
<!-- ask: is it still working; progress; where did my job go; how long will it take; status of the report; running jobs; show my jobs; is anything still running; what are you doing for me right now; job stuck; job hangs; job not finishing -->

Each job has a line above the message box of its room: what it does now, which step
that is, such as "3 of 4", and **Stop**. Click the line to see the steps. The list of
rooms shows which one works on a job, asks you something or has a report you haven't read.

![A job's line above the message box, opened: two steps are done, one is being worked on and one is still to come, with Stop beside them.](pictures/jobs-line.webp)

**Scheduled** doesn't list jobs, only [tasks with a time](scheduled-tasks.md).

You can also ask in the chat: "How far is it?" A job doesn't say how long it will
still take. If it doesn't move on, it mostly waits: for your answer, for its turn, or
because the computer slept.

## Change what a job does while it works
<!-- ask: I forgot something; add to the job; wrong instructions; tell the job; correct it -->

Tell the room: "Leave out the second venue" or "Add the parking costs to the
report". The room passes it on to the job, and the job's line shows what you
added.

If the job is asking you something at that moment, its question stays open. The
job reads your change together with your answer.

## Answer a job's question
<!-- ask: job waits for me; waits for your answer; needs your input; what does it want; my answer went to the wrong place -->

A job asks when only you can decide. In its room, the question stands above the
message box.

- Pick one of its answers, or press **Something else** and write your own.
- If you just write in the message box, your words go to the room. **Send as your
  answer** above the box gives them to the job.
- A job waits for days if need be. Other jobs go on.
- You can answer on your phone too. If the question was already answered on
  another screen, your words are kept, and you choose **Send it anyway** or
  **Throw it away**.

A question takes no press in its first second, so you can't answer it by
accident.

## A job wants to open a website
<!-- ask: open a page on; open the public pages it finds; allow this time; does it browse without asking; ask me first; I said no by mistake; not now -->

With **Start** on [its plan](#read-the-plan-before-it-starts) you let a job open the public pages
it finds. One that had no plan, or that you let the room start, asks once: **Open the public pages
it finds, for this job?** Mostly it asks right at its start and goes on meanwhile with what it can
do without your answer. A job you started on **Scheduled** asks at its first page and waits for you.

- **Open them**: the job reads any public page until it is done.
- **Ask me first**: the job shows you the addresses it needs and waits for your
  yes. Pages that you named and those its search found open without a question.

In a room on [**Auto**](workspace-and-bash.md#auto-semi-and-asks), the job doesn't ask for
public pages at all.

Whatever you chose, it asks before words from your files, mail or notes go to a new
website or [into a web search](web-search.md#why-does-it-ask-before-a-search). An AI that
[searches by itself](web-search.md#what-changes-once-a-chat-has-read-something-private) is held to
this once the job has read a file or a mail.

To take back **Open them** or what **Start** allowed, open the job's line and press **Ask me first**. The job
also asks again after exxperts was restarted, after you changed the room's settings,
and when you ask for a change of a finished report.

Some websites let only people in. The job leaves such a page out and gives you
the link, so that you can open it yourself.

## See what a job searched for
<!-- ask: which searches did it make; web searches of a job; what did it send to duckduckgo; list of searches; what did the job look for -->

Press the line under the finished report that counts them, such as "12 web searches". It lists every
search word for word, and which search service got it. exxperts writes this list, not
the AI. A very long job shows only its newest searches.

ChatGPT and some gateways search by themselves until the job has read something private.
exxperts [can't ask before such a search](web-search.md#what-changes-once-a-chat-has-read-something-private),
and the list holds what that company names.

## Allow or refuse the pages a job names
<!-- ask: whole list of addresses; allow for this room; not now; open it after all; I refused a website -->

If you chose **Ask me first** when a long job asked for its pages, it shows the whole
addresses of those it needs, in one question. A page it needs later gets a question of
its own.

| Button | What it does |
| --- | --- |
| **Allow this time** | Opens these websites until this job is done |
| **Allow for this room** | Opens them for this room from now on, for its commands too. Only on the computer that exxperts runs on |
| **Not now** | Leaves them out. The job goes on without them |

The report then says what you didn't allow. **Open it after all**, or **Open them after
all**, takes your no back, and the job adds what it finds there.

## Read the report
<!-- ask: where is my report; job finished; find the result; ready; open the report; job done; steps not ticked; a step was left out; not confirmed; sources of a report -->

The report comes into the room's chat when the job is done, also if you started
the job on **Scheduled**. The list of rooms then says **Report ready**.

If you scrolled up or are in a call, a line above the message box says that the
report is ready, and **Show** takes you to it. **Open** shows the report beside
the chat, with more space.

Sources show as the name of the page and its website. Click one to open the page. **Copy**
and **Save to Files** keep the whole addresses.

The line that counts the steps, such as "4 steps, 1 left out", opens them. A tick means that the
AI said the step was done. **Left out** means that it said it wasn't. If the line says "not confirmed", the AI didn't
say, so look for that part in the report.

A report stays in the room's chat until you delete it. To find an old one, press the
magnifier at the top left and type a word from it. It stands under **Reports and files**.

## Get an Excel, Word, PowerPoint or PDF file from a job
<!-- ask: can a job make a file; where is my excel file; presentation from a report; spreadsheet from a job; as a pdf; costs 2.xlsx; before your change -->

Ask for the file when you give the job: "Compare these tents in the background and
give me an Excel file".

- A new Excel file: a job makes it by itself in every room that may change files in a
  folder, on Windows too. Its formulas are worked out. One that would reach a website or
  another file is refused.
- A Word, PowerPoint or PDF file, a chart, or a change to an Excel file you have: a job makes it
  on a Mac or on Linux, in a room where [jobs can run commands](#can-a-job-run-commands).
  Elsewhere [the room makes it afterwards](#the-card-says-that-a-file-isnt-made-yet).

The finished file stands over the report. Click it to open it. It is a new file in
the room's folder. Files with the same name stay: the new one is then called "Costs
2.xlsx". After **Ask for a change** the new file stands first, and the older one stays
as **Before your change**.

Nobody watched while the file was made, so look it over before you use it.

A text file that a job writes into the room's folder, such as `report.md`, stands over the
report too, marked **New** or **Changed**. Click it to open it. The report below it is then
what the job says of the file, so **Save to Files** and **Open** aren't there.

If a line says that a file couldn't be put into the room's folder, the job still has it. Make
room on the disk or connect the drive, then press **Ask for a change** and ask for the file.

## The card says that a file isn't made yet
<!-- ask: excel file not made yet; make the excel file; job made no file; windows job file; where is my powerpoint -->

**PowerPoint file not made yet**, or the same with another kind of file, means that the job
wrote what goes into the file, but couldn't make it. Except for a new Excel file, jobs
can't on Windows, and only in [some rooms](#can-a-job-run-commands) on a Mac or on Linux.

Press **Make the PowerPoint file** over the report in the room's chat. The room then
makes it there from the report, as an answer that costs what an answer costs.

A Word file needs no AI: **Make the Word file** downloads the report as one.

Only **File not made yet** means that the report speaks of a file as made, and there is
none. The job was told so once already. Press **Make the file** to have the room make it.

If the button isn't there, ask in the chat: "Put this report into an Excel file".

## The card says that nothing was sent or booked
<!-- ask: job says the mail was sent but it wasn't; job said it booked; nothing was sent; no calendar was changed; nothing was booked, bought or paid; the report is wrong -->

**Nothing was sent**, **No calendar was changed** or **Nothing was booked, bought or paid** in
place of **Done** means that the report says so, but no step of the job did it. The job
was told so once already. Ask the room in its chat to do it, or do it yourself.

## Can a job run commands?
<!-- ask: is it safe; programs in the background; what can a job change; can a job change my files; python in a job; internet for commands -->

Yes, on a Mac or on Linux. On Windows a job runs no commands. The room must also:

- have its commands switched on;
- be set to [**Auto** or **Semi**](workspace-and-bash.md#auto-semi-and-asks), not to **Asks**;
- have [protection](workspace-and-bash.md);
- be allowed to change files in its folder.

Nobody watches a job, so its commands may do less than those in the chat:

- They work in a folder of the job's own, which is gone once the job is done.
- They can read the room's folder, but change nothing in it. Only finished files are
  copied there.
- They have no internet.
- What they started ends with the job, also when you press **Stop**.

This is about commands. Without them, a job can still write and change text files in the
room's folder, if the room may change files. See [Get an earlier version
back](files.md#get-an-earlier-version-back).

On a Mac, the system treats a finished file like one from the internet and asks before
it opens a program in it.

## Get the report out
<!-- ask: save the report; export; download as word; copy the report; send it to someone; report as a document -->

Under the report, press **Copy** or **Save to Files**. A saved report is a text
file in the room's [Files](files.md).

For a Word file, press **Open**, then **⋯**, then **Download for Word**.
For other kinds, see [Get an Excel, Word, PowerPoint or PDF file from a
job](#get-an-excel-word-powerpoint-or-pdf-file-from-a-job).

## Change a finished report
<!-- ask: make it shorter; redo the report; edit the report; new version; what changed; report is wrong -->

Press **Ask for a change** under the report and write what should be different.
The old report stays until the new one is there.

**What changed** then shows the new and the removed lines. If nothing changed,
the report says so. Try it in other words.

## Stop a job, or go on with it
<!-- ask: cancel a job; abort; end the job; continue; resume; delete a job -->

To cancel a job, press **Stop** on its line. What is done so far is kept, and **Carry on**
goes on from there. If the job was asking you something, it asks again.

To remove a job, open it in its room's chat and press **Delete**. A finished one has
**Delete report** under **⋯**, on its line and beside the open report. Deleting the
room's conversation or the room deletes its jobs too. If you delete only your message that started a job, the job stays.

## A job didn't finish
<!-- ask: job failed; error; try again; something went wrong; it stopped by itself; job cost limit; how much can a job spend -->

Open the job in its room's chat. The list of rooms says **Didn't finish** there. The job says why it stopped and
what helps. Often the AI didn't answer. What is done so far is kept, and **Try again**
goes on from there.

A job also stops when your [monthly limit](usage.md) is reached, at the next answer it
would need. Raise the limit, then press **Try again**. A
research job also has [a limit of its own](#read-the-plan-before-it-starts).

If you take a room's folder away or change what it may do with files, a job at
work starts its current step again with what is left. It may ask you once more. What you
allow it on top, such as commands, it uses from its next turn on: when you answer its question, ask
for a change to its report, or start another job.

For trouble with the AI itself, see [When something doesn't
work](troubleshooting.md).

## Can I close the laptop or exxperts?
<!-- ask: work while I'm away; keep working while I am away; close the lid; sleep; shut down; does it keep running; overnight; turn off the computer; Mac asleep while a job runs; laptop closed during a job -->
<!-- open: settings/awake -->

You can, but a long job rests until both are back. Rooms work while you are away only if
exxperts is open and the computer is awake. Afterwards a job goes on by itself from where
it was, and says so. A question that was open is still there.

While a room works, exxperts [keeps the computer
awake](settings.md#keep-the-computer-awake-while-a-room-works), with the screen dark.
That hasn't been tried on a real laptop yet. Closing the lid still puts it to sleep.
On battery it may go to sleep too: the room then says so under the job, with **Stay awake on
battery**. To have work go on all the same, put exxperts [on a small computer that stays on](your-own-server.md). For work at a set time, make a [scheduled
task](scheduled-tasks.md).

If exxperts was cut off while a job sent or booked something, check in your mail
or on the website whether it went through. Exxperts can't always tell.

## Why does my job wait to start?
<!-- ask: queue; how many jobs at once; several jobs at once; starts when another job is done; too many jobs; parallel -->

Three jobs of one room can work at a time, and six in all. The rest say **Starts
when another job is done** and begin by themselves. A job that waits for your
answer takes no place.

A room can have twelve unfinished jobs. After that, finish or delete one first.

## What can't a job do?
<!-- ask: limits; can a job use the browser; fill in a form; job doesn't know what I said; does it use skills -->

A job can't use the room's browser or skills. For those, ask in the chat. It has the
room's notes, folder and Files, web search and [connectors](mcp.md), and [in some
rooms commands](#can-a-job-run-commands).

- It knows what the room passed on to it, not your whole chat. Put what matters
  into your message.
- It can write and change text files in the room's folder, if the room may.
- It never sends a mail or changes something in your mail, calendar or other [everyday
  apps](everyday-apps.md) without your yes.
- For work at a set time, make a [scheduled task](scheduled-tasks.md).
