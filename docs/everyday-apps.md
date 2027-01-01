<!-- guide -->
<!-- not ours: Integrate calendar; Secret address in iCal format; Save; Install to your workspace; Shared calendars; Publish a calendar; Publish; Agents; Model Context Protocol; OAuth & Permissions -->
# Mail, calendar and other everyday apps

A room can look into your mail, calendar, Slack, Google, Notion and Linear,
and write there after your yes. All of this was tried with made-up accounts only,
not yet with real ones.

## Connect my mail, calendar or another app
<!-- ask: link my account; add gmail; connect mail; integrate; give the room access to my email; how do I start; set up email -->
<!-- open: settings/connectors -->

The easiest way is to ask a room for something that needs the app, such as "What
do I need to answer today?". The room writes a link, such as **Connect mail**.
Press it and follow the window. The app is then on in that room.

You can also press **Connect** beside the app in **Settings → Connectors**. Once
one is connected, the others stand behind **More apps** there.

You connect an app once, on the computer that exxperts runs on. A phone can't
connect one, but rooms can use it from there afterwards.

For other services, such as GitHub, see [Connectors](mcp.md).

## Which services work?
<!-- ask: connect outlook mail; outlook mail; supported mail providers; does it work with outlook; exchange; hotmail; proton; gmail; yahoo; nextcloud; own domain -->

This is what exxperts is made for. Real accounts haven't been tried yet.

| App | Service | Rooms can |
| --- | --- | --- |
| Mail | Gmail, iCloud, Fastmail, Yahoo, GMX, WEB.DE, Infomaniak, others with IMAP and SMTP | Read and write |
| Mail | Outlook, Hotmail, Microsoft 365, Proton | Not possible |
| Calendar | Google, with its private link | Only read |
| Calendar | iCloud, Fastmail, others with CalDAV | Read and write |
| Calendar | Any private calendar link, also from Outlook | Only read |
| Slack | One workspace | Read and write |
| Google | Gmail, Calendar, Drive, Docs and Sheets, with one sign-in | Read and write |
| Notion, Linear | One workspace | Read and write |

Microsoft doesn't let apps open mail with a password any more, and exxperts can't
sign in there yet. Proton opens mail only to its own apps. You can open Outlook
on the web in [the room's browser](browser.md) instead.

## Connect my mail
<!-- ask: app password; gmail password; imap; smtp; connect icloud mail; gmx; web.de; mail server settings; own domain; two-factor -->
<!-- open: settings/connectors -->

Most services make a password of its own for exxperts, so you never give your
usual one. For Gmail you can also [connect Google](#connect-google), with your calendar
and files. No real mail account has been tried yet.

1. Press **Connect** beside **Mail** in **Settings → Connectors**.
2. Type your mail address and press **Continue**.
3. Follow the steps in the window. They open the page where your service makes the
   password.
4. Copy the password into the window.
5. Choose what rooms may do and how far back they may read. Press **Connect**.

| Service | Before you start |
| --- | --- |
| Gmail | Switch on 2-Step Verification. Work and school accounts may not allow it |
| iCloud | You make an app-specific password on Apple's page |
| Fastmail | Let the app password cover mail, calendars and contacts |
| Yahoo | Not every account offers app passwords |
| GMX, WEB.DE | Allow POP3 and IMAP in the mail settings |
| Infomaniak | Use the password of the address, not of your account |

GMX and WEB.DE take your usual password. With two-factor sign-in on, they need an
app password.

With an address of your own domain, exxperts looks up who runs its mail. If that is
a service it doesn't know, the window shows you the server's name before you type your
password. If it finds nobody, the window asks for the server names. They stand on your
provider's help page.

## Connect my calendar
<!-- ask: google calendar; ical link; ics; webcal; caldav; nextcloud calendar; apple calendar; secret address; private link; add my calendar -->
<!-- open: settings/connectors -->

Press **Connect** beside **Calendar** in **Settings → Connectors** and choose your
service. No real calendar has been tried yet.

- For **Google Calendar**, open its settings in a browser on your computer. Choose
  your calendar on the left, then **Integrate calendar**. Copy the **Secret
  address in iCal format** into the window. Rooms can only read this calendar. To let them add and change events,
  [connect Google](#connect-google).
- For **iCloud Calendar** and **Fastmail**, make an app password as for mail. If
  you connect that mail first, the window offers the calendar with one press.
- **Another calendar link** takes a link that ends in .ics or starts with webcal.
  Rooms can only read it.
- **Another calendar account** is for Nextcloud, Infomaniak and others. Your
  provider calls its address the CalDAV address.

Whoever has a private calendar link can read the calendar. Keep it to yourself.

## Connect my Outlook calendar
<!-- ask: microsoft 365 calendar; exchange calendar; hotmail calendar; add an event to outlook; publish calendar; outlook ics link; teams meetings -->
<!-- open: settings/connectors -->

Rooms can read an Outlook calendar through a private link. This hasn't been tried with a
real Outlook account yet. Outlook mail can't be connected.

1. Open the calendar in Outlook on the web, then its settings and **Shared calendars**.
2. Under **Publish a calendar**, choose the calendar and how much of it can be seen, and
   press **Publish**. A company may have switched this off.
3. Copy the ICS link.
4. In **Settings → Connectors**, press **Connect** beside **Calendar**, choose **Another
   calendar link** and paste it.

For a new event the room fills in a card. **Open in Outlook** shows the event there, and
you press **Save**. If it repeats, set that in Outlook yourself.

Whoever has the link can read the calendar. Keep it to yourself.

## Connect Slack
<!-- ask: slack token; slack app; xoxp; slack admin; slack workspace; slack bot; oauth token -->
<!-- open: settings/connectors -->

Slack lets in only an app of your own workspace, so you make one. This has not
been tried with a real workspace yet. It takes about three minutes, and an admin
may have to agree.

1. Press **Connect** beside **Slack** in **Settings → Connectors**.
2. Press **Open Slack**, choose your workspace and create the app. Its rights are
   filled in.
3. In the app's menu, open **Agents** and switch on **Model Context Protocol**.
4. Open **OAuth & Permissions** and press **Install to your workspace**.
5. Copy the **User OAuth Token** into the window and press **Connect**.

The token starts with xoxp. The room sees the channels and messages that you can
see, and writes under your name.

## Connect Google
<!-- ask: gmail; google calendar; google docs; google sheets; google drive; drive folder; google client id; client secret; drive for desktop; access my drive files; one sign-in for google; google workspace -->
<!-- open: settings/connectors -->

One sign-in connects Gmail, Google Calendar, Drive, Docs and Sheets. Google lets in
only an app that you make yourself and that only your account can use, so the first
time takes a few minutes. This has not been tried with a real account yet.

1. Press **Connect** beside **Google** in **Settings → Connectors**.
2. Press **Open Google** and sign in with the account rooms should use. Leave what is
   filled in, agree and press **Continue**. If it asks for a project, make a new one.
3. Copy the client ID and the client secret into the window. Google shows the secret
   only once.
4. Choose what rooms may use, and whether they may only read.
5. Press **Sign in with Google** and tick every box on Google's page.

With a work or school account, its admin may have closed this.

Before a room sends a mail to somebody, shares a file or moves one to the trash, you see
the question here first. Then Google asks you once more itself. If you choose **Always
allow** there, Google stops asking for a while. Exxperts still asks every time.

From a [scheduled task](scheduled-tasks.md) Google can't ask you, so such a step stops
there, unless you chose **Always allow** before.

If you only want your files, you need no sign-in with Google Drive for desktop: they are a
folder on your computer. Give the room that folder in **Room settings → What it may
do**. See [Folders, commands and protection](workspace-and-bash.md).

Google Drive, or Gmail with an app password, that you connected before goes on working.
If you connect Google too, switch the old one off in the rooms, so that they don't have
everything twice.

## Connect Notion or Linear
<!-- ask: notion workspace; linear issues; sign in with notion; notion database; tickets -->
<!-- open: settings/connectors -->

Press **Connect** beside **Notion** in **Settings → Connectors**. **Linear** stands
under **More apps**. Then press **Sign in with Notion** or **Sign in with Linear**.
No real account has been tried yet.

The service's own page opens in your browser. Choose the workspace and allow
exxperts. If you closed that page too early, press **Connect** again.

Rooms see the pages, issues and projects that you can see there.

## Let another room use an app
<!-- ask: turn on mail in another room; room says it has no mail; share my calendar with all rooms; which rooms can read my mail; turn it off in a room -->
<!-- open: room-settings/connectors -->

An app you connected is off in every other room. To switch it on or off, click the
name of the room at the top, open **Room settings → Connectors** and use the
switch.

The app's page in **Settings → Connectors** lists the rooms that use it.

You can connect two accounts of one kind, such as work and private mail. In
**Settings → Connectors**, press **More apps** and choose **Another mail account**
or **Another calendar** at the end of the page, then choose in each room which one it uses.

## What does a room ask before it does something?
<!-- ask: will it send without asking; permission; does it delete my mail; is it safe; approve; send automatically; always allow; why does it ask before sending an email; why asked before sending; asks every time -->

A room looks things up without asking, and asks you every time before it changes
or sends anything in your mail, calendar or another everyday app. There is no way to
switch this off. A sent mail can't be taken back, and a mail you got may hold text meant to
mislead an AI.

![A mail waits for a yes: the question shows who gets it, the subject, the whole text and the mail it answers, with the buttons Not now and Send.](pictures/everyday-apps-mail.webp)

| App | Without asking | Asks each time |
| --- | --- | --- |
| Mail | Search and read, open attachments, find an address | Send, save a draft, invite, answer an invitation, move, mark, label |
| Calendar | Look at events, guests and free time | Add, change or remove an event, invite, answer an invitation |
| Google, Slack, Notion, Linear | Search and read | Everything else |

This holds in every room, also in one on **Auto**. The question shows
exactly what will go out and to whom. Its button says what it does, such as
**Send** or **Move to trash**.

Slack, Google, Notion and Linear ask in the same way if you added them by web
address, by hand or from another app, even where you chose **Always allow** for a tool
before. What you set to **Blocked** stays blocked.

If you want rooms only to look, choose **Only read** when you connect mail, a
calendar account or Google.

## Change what rooms may do, or how far back they read
<!-- ask: only read; read, and act when I say yes; room can't send mail; older mails; last year; everything; it can't find an old mail; read only; which emails can a room read; reads all my emails; does it read every mail -->
<!-- open: settings/connectors -->

For mail, calendar and Google accounts, open the app's page in **Settings → Connectors**
and choose under **Rooms may**:

- **Only read**: rooms can look, and change nothing.
- **Read, and act when I say yes**: rooms can also write, after your yes each time.

For mail, **How far back** sets how old a mail may be that rooms read: **Last
month**, **Last year** or **Everything**. Within that time, a room can read every mail of
the account, but it looks in the trash, spam and drafts only if you name them. If a room
can't find an old mail, look here first.

For Google, the first change to **Read, and act when I say yes** opens Google's sign-in
once more, since Google has to allow it too. **Rooms may use** sets whether they reach your
mail, your calendar and your files. A calendar connected by a link can only be read.

## Find out what I need to answer
<!-- ask: summarise my inbox; unread mail; important mails; catch up on email; search mail; read my emails; what did Tom write -->

Ask a room with your mail: "What do I need to answer today?". It lists the mails
where somebody waits for you, without newsletters and automatic mail.

Other things you can ask:

- "What did Tom write about the garden house?"
- "Read me the whole conversation with the bank."
- "What does the offer in his mail cost?"

A mail that a room reads stays unread for you. The room can't see what is written
only in the names of attached files.

## Write or answer a mail
<!-- ask: send an email; reply; compose; mail someone; draft an answer; cc; email Mia; change the text before sending; email signature; my signature is missing; sign off; undo a sent mail -->

Say it in the chat: "Write to Tom that Friday works". The room writes the mail and
shows it to you whole, with the address it goes to and the mail it answers.

- **Send** sends it. It can't be taken back.
- **Change** lets you write in the subject and the text. A reply keeps its subject.
  To change who gets it, tell the room.
- **Not now** sends nothing.

If you write a message instead, that is a no as well. The room reads it and shows
you the mail again. Typing "yes" sends nothing either: press the button.

What you wrote into the mail yourself is kept if you say no. **Ask me again**
brings it back. A sent mail is in your Sent folder.

If you wrote to the same person while the mail waited, the question shows you that
first.

The signature from your mail program isn't added. Write yours into **Room settings →
General**, under **Instructions**: "End my mails with ...".

## What do the lines on a mail warn me of?
<!-- ask: not to the one who wrote; you wrote before; never to this address; wrong recipient; wrong address; got that mail; check who gets it; warning before sending -->

The lines over a mail that waits for your yes help you see that it goes to the right
person. Read them before you press **Send**. No real mail account has been tried yet.

| It says | It means |
| --- | --- |
| **You wrote before** | When you last wrote to this address, and the name there. "Never" means that no mail to it was found among those you sent |
| **Not to the one who wrote** | Your answer goes to somebody else than the person who wrote to you |
| **Not to, but got that mail** | These people got the mail you answer, and won't get your answer |

If something is wrong, press **Not now** and tell the room who should get it.

## Find somebody's address or phone number
<!-- ask: contacts; address book; phone number; birthday; who is; wrong Tom; google contacts; it doesn't know my contacts -->

Say only the name: "Write to Mia that Saturday works". The room looks for her in
your address book and in your mails. The address stands in the question before
the mail goes out. Check it there.

With iCloud, Fastmail, GMX and WEB.DE the room can read your address book. It can
then also answer "What is Mia's phone number?" or "When is her birthday?". This
has not been tried with real accounts yet.

With Gmail and all other services, the room knows only the people from your
mails.

Rooms can't change your contacts.

## Drafts
<!-- ask: save a draft; finish my draft; send my draft; don't send yet; edit draft -->

Ask for "a draft to Tom", and after your yes it is in the Drafts folder of your
mail. Nothing is sent.

"Finish my draft to Tom" changes one that is there, and "Send it" sends it. The
old version goes to the trash. A room can't change a draft with pictures in its
text. Finish that one in your mail program.

## Attachments
<!-- ask: open attachment; send a file by email; attach a pdf; invoice in a mail; forward a file; file too big; save attachment -->

Ask what a file in a mail says: "What does Tom's offer cost?". The room opens the
file and answers. The file is then in the room's [Files](files.md).

To send files, name them: "Send Tom the plan". The question lists each file, and a
click shows it. The cross beside a file leaves it out.

- A room sends only files from the folder it works in and its Files.
- A mail takes up to 20 files and 25 MB in all. Your mail service may allow less.
- If a file changes before you press **Send**, nothing goes out, and the room says
  so.
- A room doesn't send files that hold passwords or keys.

## Tidy up my inbox
<!-- ask: labels; folders; archive mail; mark as read; delete emails; sort mail; clean inbox; move to trash; unsubscribe -->

Say what you want: "Archive the newsletters from this week" or "Label it Garden
house". The room shows the mails and asks first.

It can archive, mark as read or not read, move to a folder and move to the trash.
Nothing is deleted for good. Up to 50 mails go at once.

Labels work only with Gmail. With other services, the room uses folders. It can
make a new label or folder.

## See what is on, or when I am free
<!-- ask: my appointments; what's on today; free time; find a slot; next meeting; agenda; busy; schedule this week -->

Ask a room with your calendar: "What is on today?", "When am I free for two hours
next week?" or "When did I last see the dentist?".

It looks into all calendars of that account. For free time it looks between 9:00
and 18:00, unless you name other hours.

## Add or change an event
<!-- ask: put it in my calendar; new appointment; move my meeting; repeat every week; google calendar can't add; delete event; recurring event; multiple calendars; which calendar; wrong time; time zone; an hour off -->

Say it: "Put the dentist on Thursday at eleven in my calendar". What happens then
depends on the calendar.

- If rooms may change it, the room shows the event and asks. **Add** adds it.
- If they can only read it, as with a private link from Google or Outlook, the room fills in a card. **Open in
  Google Calendar** or **Open in Outlook** shows the event there, and you press **Save**.
  For other calendars you download a file and open it.

If something else is on at that time, the question says so. For an event that repeats it
looks at the dates of the next three months. For an event of whole days it doesn't look.

If you have several calendars, say which one: "in my Work calendar". The question names
the calendar before you press **Add**. Times count in the time zone of the computer
exxperts runs on, also when you write from your phone abroad.

Events can repeat: "Yoga every Tuesday until June". How an event repeats can't be
changed later. Remove it and add it anew.

A room can also move, change and remove events, where it may change the calendar.
An event that somebody else invited you to can only be answered.

## Invite people
<!-- ask: send an invitation; add guests; meeting invite; who is coming; call off a meeting; cancel; rsvp; invite by mail -->

Say who and when: "Invite Tom and Mia to lunch on Friday at 12". The question names
everybody who gets the invitation. **Send invitation** sends it, and it can't be
taken back.

- With an iCloud, Fastmail or similar calendar account, the event is added and
  the calendar service mails your guests.
- With a private calendar link, or only with mail, the room sends the invitation as a mail.
  It isn't added to your own calendar. Ask for that too. Such an event can't
  repeat.

Ask "Who comes to the lunch?" to hear the answers. "Move it by half an hour" and
"Call off the lunch" tell all guests, after your yes.

If your calendar service doesn't send invitations, the room says so and does
nothing.

## Answer an invitation
<!-- ask: accept a meeting; decline; say maybe; open invitations; rsvp; I can't come -->

Ask "Which invitations are still open?" and then say "Say yes to Tom's". The room
asks first. After your yes, whoever invited you is told. You can give another
answer later.

It works with a calendar account, or with your mail alone. By mail you can add
words: "and tell him I'll bring the cake". Your own calendar doesn't get the event
then. Ask the room to add it.

If you answered an invitation in another app, the mail may still count as open.

## Use my apps in a scheduled task
<!-- ask: mail every morning; daily calendar; automatic reply; when a mail comes; task can't use my mail; let the room use mail -->
<!-- open: scheduled -->

A task can read your apps in a room where they are on: "Every weekday at 8, tell me
what is on and what I need to answer". If the room can't use the app, the task's
window says so and offers a button that lets it.

A mail that a task writes [waits for your
yes](scheduled-tasks.md#a-task-wants-to-send-or-change-something). A room can also
[react when a certain mail comes](scheduled-tasks.md#have-a-room-react-to-a-mail).

## See what my rooms sent and changed
<!-- ask: history; what did it send; log of mails; did the mail go out; what your rooms did; proof -->
<!-- open: settings/connectors -->

Open the app's page in **Settings → Connectors** and look under **What your rooms
did**. Each line opens to the whole mail or event, with the room and the time.

The list comes from your rooms' chats. If you delete a conversation, its lines go
too. Every mail is still in your mail's Sent folder.

## My account doesn't connect or stopped working
<!-- ask: password refused; couldn't reach your mail; wrong password; login failed; new password; new link; server didn't answer; sign-in expired -->
<!-- open: settings/connectors -->

Open the app's page in **Settings → Connectors**. **Check connection** says what is
wrong.

| What it is | What to do |
| --- | --- |
| The password is refused | Use the app password, not your usual one. Press **New password** |
| The service keeps programs out | Allow IMAP in the service's own settings |
| A calendar link no longer opens | Copy the link again and press **New link** |
| A server doesn't answer | Check the internet first. For servers you typed yourself, press **Change** beside **Servers** |
| Google signed you out | Press **Sign in again** |
| Notion, Linear or a separate Google Drive signed you out | Press **Reconnect** |

A new password keeps all your choices and rooms.

If your mail works but a room can't use it, look whether it is on in [that
room](#let-another-room-use-an-app).

## Disconnect an app
<!-- ask: remove my mail; delete account; revoke access; unlink; stop reading my mail; log out -->
<!-- open: settings/connectors -->

Open the app's page in **Settings → Connectors** and press **Remove** at the end.
Every room stops using it. Exxperts deletes the password or sign-in from this
computer. Your mails, events and pages stay as they are.

Then delete the app password, the private link or the app on the service's own
page too, so that nobody can use it again.

What rooms already read stays in their chats and notes. To remove that, see
[Privacy](privacy.md).

To stop only one room, [switch the app off there](#let-another-room-use-an-app).

## Who gets to see what a room reads?
<!-- ask: privacy; does the AI company read my mail; is my password safe; where is my password; confidential mails; gdpr -->
<!-- open: settings/privacy -->

What a room reads in your mail or another app goes to the company behind that
room's AI, as everything in the chat does. If the AI runs on your computer, it
stays there. The window names the company when you connect an app from a room.

The AI never gets your password. Exxperts keeps it on your computer. See [Where
are my passwords and sign-ins
kept?](privacy.md#where-are-my-passwords-and-sign-ins-kept)

Other people write your mails and events, and one may hold text that is meant to
mislead an AI. That is why nothing goes out without your yes. Read the question
before you press.
