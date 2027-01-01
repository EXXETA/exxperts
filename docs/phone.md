<!-- guide -->
<!-- not ours: Share; Add to Home Screen; Add to Home screen; Open as Web App; Add; HTTPS Certificates; Enable HTTPS; MagicDNS -->
# exxperts on your phone

Use your rooms from your phone. Your phone opens the exxperts that runs on your
computer, through a private connection made by
[Tailscale](https://tailscale.com). Rooms and files stay on the computer. The
phone keeps what you leave or save on it: words you haven't sent, downloads and
notifications. There is no app from a store and no account with us.

It was tried in a phone-sized browser, not on a real iPhone or Android phone
yet.

![Two phones side by side: the list of your rooms, and the chat of one room.](pictures/phone-rooms-and-room.webp)

## Connect my phone
<!-- ask: pair a phone; set up the phone; QR code; mobile app; iPhone; Android; use exxperts on the go; koppeln; get exxperts on my phone; use on my phone; away from home; phone on mobile data; outside my wifi; on the road -->
<!-- open: settings/remote -->

You need Tailscale on the computer and on the phone, signed in with the same
account. On a company computer, ask first whether Tailscale is allowed.

![The page Phone access in Settings, switched on, with the code to scan and the steps to pair a phone.](pictures/phone-pairing.webp)

1. On the computer, open **Settings → Phone access**. If Tailscale is missing,
   press **Get Tailscale** there and sign in.
2. Switch on **Phone access**. A code appears.
3. Point the phone's camera at the code and open the link.
4. On the computer, choose **Full access** or **Viewing only** and press
   **Approve**. Approve only the phone in your hand.

The phone then opens exxperts by itself. It also works away from home and on mobile data,
as long as Tailscale is on at both ends and the computer is awake with exxperts open.

A code works once and for ten minutes,
and a new one comes by itself. The phone stays paired while you use it. After 30
days without it, pair it again.

## The code doesn't work
<!-- ask: can't scan; QR code fails; this code no longer works; this took too long; not paired; too many tries; pairing fails; camera doesn't read it -->
<!-- open: settings/remote -->

If the phone's camera can't read the code, press **Can't scan it?** under it in
**Settings → Phone access**. Then type the address on the phone, or press **Copy
link** and send it to yourself. Give it to nobody else.

| The phone says | Do this |
| --- | --- |
| "This code no longer works" | Scan the new code on the computer. |
| "This took too long" | Scan again, and press **Approve** on the computer soon after. |
| "Not paired" | Somebody pressed **Decline**. Scan again. |
| "Too many tries" | Wait a little, then scan again. |
| nothing opens at all | Switch Tailscale on, on the phone and on the computer. |

## Use exxperts on another laptop
<!-- ask: second computer; from my laptop; tablet; iPad; open my rooms on another computer; remote access from a PC; from work -->
<!-- open: settings/remote -->

A tablet or another computer connects like a phone. It needs Tailscale with the
same account.

1. On the computer with your rooms, open **Settings → Phone access** and press
   **Can't scan it?**, then **Copy link**.
2. Open the link in the browser of the other device.
3. Press **Approve** on the first computer.

The rooms stay on the first computer, and it has to be awake.

## Put exxperts on my home screen
<!-- ask: install the app; app icon; full screen; add to home screen; PWA; icon on the phone; no address bar -->

On an iPhone or iPad:

1. Open exxperts in the browser and choose **More → This phone**. Press **Add**
   beside **Home Screen**.
2. Tap **Share**, then **Add to Home Screen**. Leave **Open as Web App** on.
3. Open the new app straight away. That signs it in. Its sign-in lasts ten
   minutes, and they begin before you add it.

The app then stays signed in while you use it. After 30 days without it, add it again.

On Android, press **Add** in the same place, or choose **Add to Home screen**
in the menu of the browser.

The computer lists the app under your phone in **Settings → Phone access**, with
the time you added it. If you see one that isn't yours, press **Remove** and pair
your phone again.

## Find my way on the phone
<!-- ask: where is settings on the phone; menu; bottom bar; orange number; where are files on the phone; dark mode on the phone; search on the phone -->

The bar at the bottom of the phone leads everywhere: **Rooms**, **Search**,
**Scheduled** and **More**. The orange number on **Rooms** says how many rooms wait
for your answer. Under **More** you find **Usage**, **This phone**, **Settings**,
**How it works** and the light or dark look.

In a room, **Chat**, **Memory**, **Files** and **Browser** stand at the top. Tap
the room's name for its settings.

Tap a message for its time, **Copy** and what else you can do with it. The newest
answer shows them by itself.

A question from a room stands above the message box, with its buttons.

## What I can only do on the computer
<!-- ask: phone limits; setting missing on the phone; waiting at the computer; can't connect an app from the phone; why can't I change this on my phone; what does full access allow; what can't I do on the phone; approve from phone; delete a room from my phone -->

A phone with full access chats, answers a room's questions, also **Send** for a mail,
sends files and [changes texts](files.md#change-a-text-yourself) from the chat. It creates, changes and archives rooms, brings them back, and creates, changes
and deletes notes, jobs and scheduled tasks.
These are left to the computer:

- connecting an AI, its keys and addresses, and the monthly limit;
- connecting an everyday app, and adding connectors and skills;
- choosing which connectors and skills a room uses;
- deleting a room for good;
- giving a room a folder, turning its commands on, and its protection;
- opening, renaming and deleting the files in a room's folder, and their earlier versions;
- allowing a website for good, and turning a room's browser on;
- the settings for web search, voice, staying awake and your name;
- setting up or changing a task that starts when a file arrives, and making notes from a recording;
- where a room works, copies and profiles;
- which phones are connected, which rooms they show, and whether they get notifications.

If a room asks for one of these, the phone says that the question waits at the
computer. When you allow a website or a connector on the phone, that counts for
this time only. **Open them** on the card of a [long job](jobs.md#a-job-wants-to-open-a-website)
is the exception: that job may then open any public page until it is done.

## Let a phone only look
<!-- ask: viewing only; read-only; restrict the phone; I can't write on my phone; there is no message box on the phone; this phone can only look; full access -->
<!-- open: settings/remote -->

On the computer, open **Settings → Phone access** and choose **Viewing only**
beside the phone. It takes effect at once. The phone then reads your rooms, their
chats and their memory. It can't write to a room, change one or answer its
questions. It gets no files, only their names where the chat says them, and doesn't
show the room's browser. It can still switch its own notifications on and go on your home screen.

If your phone says "This phone can only look", choose **Full access** in the same
place to write again.

## Hide a room from my phone
<!-- ask: room missing on the phone; choose rooms for the phone; private room; I don't see a room on my phone; show only some rooms -->
<!-- open: settings/remote -->

On the computer, open **Settings → Phone access** and press **Choose** beside
**Rooms on your phone**. Switch off each room the phone shouldn't show, then press
**Done**. All rooms are shown until you do. A hidden room doesn't notify your
phone either.

If your phone shows no rooms at all, look there too: when your choice got damaged,
every room is off, and you switch on the ones you want again.

This keeps the phone tidy. It is not a lock: for a phone that must not see your
rooms, press **Remove**.

## Get notified on my phone
<!-- ask: notifications; push; alerts; tell me when it's done; ping me; my phone doesn't notify me; badge; how do I know a room needs me; turn off notifications -->
<!-- open: settings/remote -->

Notifications are off until you switch them on in two places. No real phone was
tried yet.

1. On the computer, open **Settings → Phone access** and switch on
   **Notifications on your phone**. If you see **Notifications and speaking on
   your phone** instead, [set up the secure address](#set-up-the-secure-address)
   first.
2. On an iPhone, [put exxperts on the home screen](#put-exxperts-on-my-home-screen)
   and open it there. Notifications work only in that app.
3. On the phone, open **More → This phone** and switch on **Notifications**.

Your phone then tells you when a room needs your answer, when an answer came while
you were away, when a [reminder](scheduled-tasks.md#get-a-reminder) is due, and when a
job or scheduled task ends. A task that keeps failing is told once. To turn notifications
off, use the same switch.

A reminder waits for you until you press **Done**. **Later** brings a one-time
reminder back at another time.

If the phone says they are not allowed, allow them for exxperts in the phone's own
settings.

## Set up the secure address
<!-- ask: https; the microphone needs a secure address; notifications need one setting; certificate; Tailscale DNS; MagicDNS; set up notifications and speaking -->
<!-- open: settings/remote -->

Phones allow notifications and the microphone only on a secure address (https).
Everything else works without it. We haven't tried it with a real certificate yet.

1. On the computer, open **Settings → Phone access** and press **Set up** beside
   **Notifications and speaking on your phone**.
2. Follow the link to Tailscale. Under **HTTPS Certificates** press **Enable
   HTTPS**. If the page asks for **MagicDNS**, switch that on first.
3. Back in exxperts, press **It's on**.
4. Scan the code again with each phone, because the address is a new one. If
   exxperts is on the home screen, add it again too.

Tailscale then puts the name of your computer in a public list, as every
certificate of this kind does. It asks you before.

## What a notification gives away
<!-- ask: privacy of notifications; lock screen; does Apple see my messages; does Google read it; exxperts has something for you; hide notifications -->

Apple, Google, Mozilla or Microsoft, whoever makes your phone's browser, only
passes on a signal that wakes your phone. The signal is always the same and holds
no room, question or answer. They do learn when it came and from which internet
address.

Your phone then asks your computer what happened, through Tailscale. If it can't
reach it, it only says "exxperts has something for you".

What a notification says can be read on your lock screen. To hide it, use the
notification settings of your phone.

## Speak on my phone
<!-- ask: dictate on the phone; call a room from my phone; voice on the phone; microphone on the phone; talk while driving; your computer isn't set up for talking yet -->
<!-- open: settings/remote -->

Press the microphone to dictate, or the wave to call the room, as on the
computer. It needs full access and two things from the computer, and nobody has
tried it on a real phone yet:

- the [secure address](#set-up-the-secure-address);
- the voice itself: press **Download** beside **Speaking on your phone** in
  **Settings → Phone access** on the computer.

A call ends when you lock the phone or open another app. An answer that was on its
way still comes in the chat. A dictation ends then too and keeps the words. The
screen stays on by itself during a call.

Your voice goes to your own computer and nowhere else. The microphone key on the
phone's keyboard belongs to the maker of the keyboard. [Voice](voice.md) says how
to dictate and talk.

## No connection
<!-- ask: offline; your computer can't be reached; phone doesn't load; waits for the connection; message not sent; try again; it doesn't open; laptop closed; lost connection; phone cannot connect; phone not connecting; phone won't connect -->

Your phone reaches your rooms only while the computer is awake and exxperts and
Tailscale run on it. If the phone says "Your computer can't be reached", check in
this order:

1. Tailscale is on, on the phone.
2. The computer is awake and exxperts is open on it.
3. **Phone access** is switched on in **Settings → Phone access**.

The page opens by itself once the computer is back. **Keep this computer awake** in
the same place stops the computer from falling asleep. It works best plugged in
and with the lid open. For a computer that never sleeps, see
[A computer that stays on](your-own-server.md).

You can go on writing meanwhile. Each message says **Waits for the connection** and
goes by itself later, as long as exxperts stays open on the phone. You can still
change it or take it back. A yes that lets a room do something doesn't wait: press
it again once you are connected.

## My phone says it isn't paired
<!-- ask: this phone isn't paired; this phone was removed; this app isn't signed in yet; signed out; pair again; phone lost access -->
<!-- open: settings/remote -->

| The phone says | Do this |
| --- | --- |
| "This phone isn't paired" | Scan a new code in **Settings → Phone access** on the computer. |
| "This phone was removed" | It was taken off the list there. Scan a new code to use it again. |
| "This app isn't signed in yet" | The app on the home screen was opened too late. Delete it, open exxperts in the browser and add it again. |

Nothing in your rooms is deleted when a phone loses its access.

## The same room on phone and computer
<!-- ask: two screens; this question waits on your phone; answering on your phone; open here; continue on the computer; switch devices; sync -->

Go on where you left off: both screens show the same chat. While an answer runs,
only one of them holds it. The other says so, for example "This question waits on
your phone."

Press **Answer here** or **Open here** to bring it to the screen in front of you.
**Stop** works on both. When the answer has ended, you can write on both again.

## I lost my phone
<!-- ask: stolen phone; remove a phone; unpair; sign out my phone; new phone; somebody has my phone; rename a phone; delete a device -->
<!-- open: settings/remote -->

On the computer, open **Settings → Phone access**, press **Remove** beside the
phone and confirm. It loses its access at once, the app on its home screen too, and
gets no new notifications. Nothing in your rooms is lost.
A message it sent that the room hasn't read yet stays in the chat, not sent.

Removing can't erase what the phone already holds: words you haven't sent,
downloads and notifications. An answer or a job it started may still finish. To end
one, press **Stop** on the computer.

Remove the phone from your Tailscale account as well.

To keep every device out for a while, switch **Phone access** off. Your phones stay
paired and work again when you switch it on.

If you have several phones, the pencil beside each lets you give it a name.

## Is it safe
<!-- ask: security of the phone; can others get in; is it open to the internet; who can see my rooms; is the connection encrypted; Tailscale safe -->

exxperts is not opened to the internet. A device gets in only if it is in your
Tailscale network and you approved it on the computer. The connection is
encrypted from one end to the other. Phone access is off until you switch it on.

Whoever holds your unlocked phone with full access can use your rooms as you
can, except for [what is left to the computer](#what-i-can-only-do-on-the-computer).
If that worries you, choose **Viewing only** for it. The details are in [Security](../SECURITY.md#remote-mode).
