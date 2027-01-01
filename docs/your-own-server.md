<!-- guide -->
# On a small computer that stays on

exxperts works only while its computer is awake. If yours is a laptop you close
in the evening, you can run exxperts on a Linux computer that stays on: a small
one at home, or a server you rent. Scheduled tasks and jobs then go on at night,
and you open your rooms from your phone and your laptop.

You need to type some commands in a terminal. The commands were tried on a Linux
computer in our tests, not yet on a rented server or a Raspberry Pi.

It is for you alone, [not for several people](#can-several-people-use-one-exxperts).

## Can several people use one exxperts?
<!-- ask: several people on one server; team; office; colleagues; multi-user; one install for everybody; user accounts; server for the whole team -->

No. The exxperts you download is for one person. It has no user accounts, and
whoever gets in can open every room and file. Install it for each person, on their
own computer or in their own account on it.

## Do I need a computer that stays on?
<!-- ask: run at night; laptop closed; always on; 24/7; server; Raspberry Pi; NAS; home server; VPS; do I need a server -->

Only if work has to go on while your own computer is off. Otherwise a normal
computer that doesn't fall asleep is enough: switch on **Keep this computer
awake** under **Settings → Phone access**, or see
[Scheduled tasks](scheduled-tasks.md).

The rooms on the second computer are not the rooms on your laptop. They don't
sync. To take yours along, see [Keep a copy, or move](copy-and-move.md).

## What I need for it
<!-- ask: requirements; which Linux; how much memory; Ubuntu; Debian; systemd; ARM; root user; Hetzner; which server should I rent -->

You need three things for a computer that stays on:

- A 64-bit Linux with systemd, such as Ubuntu or Debian, about 2 GB of memory and
  3 GB of free space.
- A user of your own on it. exxperts doesn't run as root this way, because a room's
  commands would then run as root too.
- [Tailscale](https://tailscale.com) on that computer, on your phone and on your
  laptop, with the same account.

An ARM computer, such as a Raspberry Pi, is untried. There the installer builds
exxperts from its source, which takes long and needs Git and Node.js 20.19 or
newer.

If you have only root on a rented server, make a user first. Take a name of your
own instead of `me`:

```bash
adduser me
loginctl enable-linger me
su - me
```

## Install it so that it keeps running
<!-- ask: install on a server; exxperts service install; start with the computer; autostart on Linux; systemd service; run in the background on Linux; headless -->

To keep exxperts running on a Linux computer that stays on, open a terminal there
as your own user:

1. Install exxperts:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/EXXETA/exxperts/main/install.sh | bash
   ```

2. Let it run for good:

   ```bash
   exxperts service install
   ```

exxperts starts now, starts again with the computer, and comes back after a
crash. The first start can take a minute. If a step needs an administrator, the
command prints the line to type.

So that your rooms can [run commands](workspace-and-bash.md) safely on Linux,
also install the package bubblewrap, then start exxperts anew with
`systemctl --user restart exxperts`. On Ubuntu and Debian the package comes with
`sudo apt install bubblewrap`. Ubuntu 24.04 needs
[a profile](workspace-and-bash.md#on-linux) for it too, and on 25.04 and newer it can't
start so far.

Then [choose your AI](#choose-my-ai-on-it) and
[connect your phone](#connect-my-phone-and-laptop-to-it).

## Choose my AI on it
<!-- ask: sign in to the AI on the server; open settings on the server; exxperts service link; ssh tunnel; no screen; API key on the server; port 1455 -->

Your AI is chosen on that computer itself, never from a phone. Without a screen
you open its page through your own SSH connection:

1. On the Linux computer, type `exxperts service link`. It prints a line and a
   link.
2. Type the line in a terminal on your laptop and leave it running.
3. Open the link in the laptop's browser and
   [connect your AI](provider-setup.md).

Whoever has the link can do everything on that exxperts. Show it to nobody.

For a ChatGPT plan, add `-L 1455:localhost:1455` to the line, because the sign-in
comes back on that port. This is untried. A Claude plan needs Claude Code
installed and signed in on the Linux computer. An API key, or an address with its
key, needs nothing more.

Take the same way later for everything else that is
[only done at the computer](phone.md), such as adding a connector.

## Connect my phone and laptop to it
<!-- ask: exxperts pair; pair from the terminal; open my rooms from the laptop; phone with a server; QR code in the terminal -->

On the Linux computer, sign in to Tailscale with `sudo tailscale up`. Then type:

```bash
exxperts pair
```

1. The first time it asks whether to switch Phone access on. Type `y`.
2. It shows a code. Scan it with the phone, or open the address below it in your
   laptop's browser.
3. It names the device that asks. Type `1` for full access, `2` for viewing only,
   `3` to say no.

Do this once for each device. From then on you need no terminal for your daily
work. What a phone can do is in [exxperts on your phone](phone.md).

## See if it runs, update it, remove it
<!-- ask: exxperts service status; update the server; restart; logs; uninstall the service; stop it; backup of the server -->

Type these on the Linux computer:

| To | Type |
| --- | --- |
| see whether it runs | `exxperts service status` |
| read what it said last | `journalctl --user -u exxperts -n 50` |
| start it anew | `systemctl --user restart exxperts` |
| update | the install line again, then the line above |
| stop it for good | `exxperts service remove` |

Your rooms and files stay when you remove the service. Save
[a copy of your rooms](copy-and-move.md) somewhere else from time to time, and keep
the Linux system up to date.

## It doesn't start
<!-- ask: service failed; port in use; stops when I sign out; no systemd; server doesn't work; two exxperts -->

If exxperts doesn't start on your Linux computer or server, type
`exxperts service status` there. It says what is wrong.

| What happens | Do this |
| --- | --- |
| It stops when you sign out | Type the `sudo loginctl enable-linger` line it prints. |
| "Something already answers on port" | Stop the exxperts you started by hand with <kbd>Ctrl+C</kbd>. If another program answers there, take another port, as below. |
| The link opens the exxperts of your laptop | Both use the same port. Take another one, as below. |
| Your phone can't reach it | Check Tailscale on both, then see [exxperts on your phone](phone.md). |

To take another port, type `exxperts service install --port 8790`.

## Is it safe on a rented server?
<!-- ask: security; open to the internet; firewall; reverse proxy; domain; nginx; can the hoster read my rooms; public address -->

exxperts is not opened to the internet there. It answers only programs on the same
computer, and devices you paired in your own Tailscale network.

Keep it like that: don't open its port, don't put a web server or a public tunnel
in front of it, and don't share it with others.

Whoever rents you the server can read what is on it, your rooms and keys too. If
that is not all right, take a computer at home. [Security](../SECURITY.md) has the
details.
