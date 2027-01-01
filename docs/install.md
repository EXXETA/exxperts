<!-- guide -->
# Install, update, remove

Get exxperts onto your computer, keep it up to date, and take it off again. Your rooms lie in a folder of their own, so an update or a new install never touches them.

<!-- not ours: Install; Properties; More info; Run anyway; Extract All; Installed apps; Applications; Edit environment variables for your account -->

## Which download is right for my computer?
<!-- ask: download; where do I get it; system requirements; does it run on; Linux; Intel Mac; Windows on Arm; Chromebook; iPad; is exxperts free -->

| Your computer | What to take |
| --- | --- |
| Mac with an Apple chip (M1 or newer) | [The app for the Mac](https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-mac-arm64.dmg) |
| Windows PC, 64-bit | [The installer for Windows](https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-setup-win-x64.exe) |
| Windows PC where you can't install programs | [The zip for Windows](https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-win-x64.zip) |
| Ubuntu, Debian or Mint, 64-bit | [The .deb package](https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-linux-amd64.deb) |
| Another Linux, 64-bit | [The AppImage](https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-linux-x86_64.AppImage) |
| Linux with an Arm chip | [One line in a terminal](#install-with-one-line-in-a-terminal). It builds exxperts on your computer |
| Mac with an Intel chip | The same line. It builds exxperts on your Mac, which takes longer and needs [more](#install-with-one-line-in-a-terminal) |

There is no app for Intel Macs and for Linux on Arm chips, so there exxperts opens in your browser. It isn't made to run on a phone or tablet, but you can [open your rooms from one](phone.md).

Keep at least 3 GB free. exxperts itself is free. The AI it uses may [cost something](provider-setup.md).

## Install on a Mac
<!-- ask: dmg; how to install on Mac; drag to Applications; MacBook; macOS; can't be opened; unidentified developer -->

You need a Mac with an Apple chip.

1. Download [the app for the Mac](https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-mac-arm64.dmg) and open the file.
2. Drag exxperts into **Applications**.
3. Open it from there.

The app is signed by Exxeta AG and checked by Apple. If your Mac says it can't be opened, download it again from the link above.

What to do on the first screen is in [Quickstart](quickstart.md).

## Install on Windows
<!-- ask: exe; setup; how to install on Windows; Windows 10; Windows 11; admin rights; SmartScreen; Windows protected your PC; unknown publisher; Windows warns when installing; is the installer safe -->

You need a 64-bit PC with an Intel or AMD processor.

1. Download [the installer](https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-setup-win-x64.exe) and open it.
2. It installs exxperts for you, not for others who use this PC, and opens it.

You don't need administrator rights or any other program.

The installer is signed by Exxeta AG. If Windows says that it protected your PC, first make sure that the file came from the link above. Then press **More info** and **Run anyway**. If another publisher than Exxeta AG stands there, delete the file.

To make Word or PDF files, a room runs small programs, called commands. On an up-to-date Windows 11, [protection](workspace-and-bash.md#on-windows) keeps them in the room's folders. On Windows 10 nothing does, so commands are off until you turn them on.

## Use the zip on Windows
<!-- ask: portable; without installing; USB stick; no admin rights; company laptop; unzip -->

The zip runs without installing, but it can't update itself.

1. Download [the zip](https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-win-x64.zip) and unpack it: right-click it and choose **Extract All**. It takes about 800 MB.
2. Open `exxperts.exe` in the unpacked folder.

Your rooms aren't in that folder. They lie in your home folder on this computer, so they don't travel with a USB stick.

To update, quit exxperts, unpack the new zip and delete the old folder.

## Install on Linux
<!-- ask: Linux app; deb; AppImage; Ubuntu; Debian; Linux Mint; Fedora; Arch; openSUSE; sudo apt install; double-click does nothing; This file can't run safely on your computer; Flatpak; Snap; rpm -->

This is a first version of the app for Linux. You need a 64-bit computer with an Intel or AMD processor. It was tried on whole Ubuntu 24.04 and 26.04 systems with their desktop, but inside another computer, not yet on one of their own. The microphone, calls and signing in to an AI weren't tried there.

On Ubuntu, Debian and Mint, take the package:

1. Download [the .deb package](https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-linux-amd64.deb).
2. Open a terminal in the folder of the download and type `sudo apt install ./exxperts-desktop-linux-amd64.deb`. On many systems you can also open the file and press **Install**.
3. Open exxperts from the list of your programs.

On another Linux, take [the AppImage](https://github.com/EXXETA/exxperts/releases/latest/download/exxperts-desktop-linux-x86_64.AppImage). It is one file and installs nothing:

1. Put it where it can stay, for example in a folder for programs.
2. Right-click it, open **Properties** and allow it to run as a program. In a terminal, that is `chmod +x` and the name of the file.
3. Open it. From then on exxperts also stands in the list of your programs.

If it says **This file can't run safely on your computer**, your system doesn't let an AppImage keep web pages and files away from the rest of the computer. Ubuntu 24.04 and newer are such systems: take the .deb package there. On another Linux, whoever looks after the computer has to allow "user namespaces" first.

So that rooms can run commands safely, install [bubblewrap](workspace-and-bash.md#on-linux) too. The .deb package mostly brings it along, with the profile Ubuntu asks for.

For Word, Excel, PowerPoint and PDF files there is nothing to install. The app downloads its own Python in the background, about 100 MB, with the first answer in a room with commands on. This was tried on Ubuntu, Debian and Fedora in containers.

## Install with one line in a terminal
<!-- ask: command line; curl; PowerShell; install.sh; install.ps1; npm; Linux install; Ubuntu; Intel Mac; build from source -->

If you installed the app, skip this. It is the way for Intel Macs, for Linux on Arm chips, and for anyone who wants the command `exxperts`. It opens your rooms in your browser.

On Linux or a Mac:

```bash
curl -fsSL https://raw.githubusercontent.com/EXXETA/exxperts/main/install.sh | bash
```

On Windows, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/EXXETA/exxperts/main/install.ps1 | iex
```

Then open a new terminal and type:

```bash
exxperts
```

On a Mac with an Apple chip, and on Windows or Linux with an Intel or AMD processor, you need nothing else. On any other computer, exxperts is built from its source. That needs Git, Node.js 20.19 or newer with npm, and about 3 GB of space.

On Linux, rooms need [bubblewrap](workspace-and-bash.md#on-linux) to run commands safely, and on Ubuntu 24.04 a profile for it. On Ubuntu 25.04 and newer it can't start this way, so a room's commands start off: take the .deb package there. No Python comes with this way, so for good Word, Excel and PowerPoint files, install what rooms need. On Ubuntu, type `sudo apt install python3-pip python3-docx python3-openpyxl`. What is still missing, for example for slides, a room can then add itself.

Leave the terminal open while you use exxperts. To stop it, press <kbd>Ctrl+C</kbd> there.

## Does exxperts go on when I close the window?
<!-- ask: runs in the background; quit; close; how to stop it; tray icon; menu bar; still running; exit; turn it off -->

Yes. In the desktop app, closing the window only hides it. Jobs and scheduled tasks go on, and the icon stays at the top of the screen on a Mac, or by the clock on Windows.

- Open it again: click the icon and choose **Open exxperts**, or open the app as usual. On Windows the icon may be hidden: press the small arrow (^) by the clock.
- End it: choose **Quit exxperts** there. Nothing runs until you open it again, and your phone can't reach it.

If you started exxperts in a terminal, closing the browser tab changes nothing. Closing the terminal ends it.

## Open exxperts in my browser
<!-- ask: use in Chrome; open exxperts in chrome; Safari; Firefox; browser instead of app; localhost; 127.0.0.1; sign-in link; second window -->

In the desktop app on Windows or Linux, click the icon by the clock and choose **Open in Browser**. On a Mac, it stands in the menu **exxperts** at the top left of the screen. That also signs the browser in. Typing the address yourself isn't enough the first time.

After a terminal install, `exxperts` opens your browser by itself. If it doesn't, open the sign-in link it prints there. Don't pass that link on: whoever opens it on this computer gets into your rooms.

## Start exxperts with the computer
<!-- ask: autostart; when I turn on my computer; launch at login; open at login; start with windows; open at startup; start automatically; boot -->

exxperts can start without a window when you sign in to your computer, so that scheduled tasks run. In the desktop app, open **Settings → General** and turn on **Open at login** on a Mac or on Linux, or **Start with Windows**.

After a terminal install on Linux, type `exxperts service install`. [On a small computer that stays on](your-own-server.md) has the rest.

## Update the desktop app
<!-- ask: new version; upgrade; how do I update; check for updates; latest version; automatic update; update exxperts; update to a new version -->

To update exxperts to a new version, wait for its offer and choose **Install and restart**. It downloads, closes and opens again by itself, which can take a few minutes on Windows. Your rooms stay as they are. After the update from 0.17, a Claude plan asks you to [sign in once more](provider-setup.md#claude-asks-me-to-sign-in-again-after-an-update). If a room is still working, the offer says so: its answer is cut off, a long job goes on afterwards.

exxperts looks for a new version at every start and every six hours. It never installs one without asking, and it can't be told to stop looking.

- When there is one, **Update** stands beside **Settings** at the bottom left. Press it to see the offer.
- **Later** puts it off until exxperts starts again. **Update** also stays in **Settings → General**, under **Updates**.
- To look now, press **Check now** in **Settings → General**. **Check for Updates…** does the same: on Windows and Linux it stands in the menu of the icon by the clock, on a Mac in the menu **exxperts** at the top left of the screen.

An answer that is being written when exxperts closes is cut off, so let your rooms finish first. If you use the [zip](#use-the-zip-on-windows), you only get a link to the download. The [.deb package](#update-the-deb-package-on-linux) doesn't update itself either. The AppImage does. An install from the terminal is [updated another way](#update-a-terminal-install): run the install line again.

If an update fails, see [When something doesn't work](troubleshooting.md).

## Update the .deb package on Linux
<!-- ask: update on Ubuntu; new version Debian; Linux Mint; apt upgrade; why doesn't it update itself; deb update; exxperts is available Linux -->

On Ubuntu, Debian and Mint, exxperts tells you when a new version is there, but you install it yourself:

1. Press **Open download page** and get the file that ends in `.deb`.
2. Quit exxperts from the icon by the clock.
3. Install the file [like the first time](#install-on-linux), and open exxperts again.

Your rooms, conversations and settings stay as they are. `apt upgrade` doesn't bring new versions of exxperts. The AppImage updates itself, like the app on a Mac.

## Update a terminal install
<!-- ask: upgrade from terminal; new version Linux; exxperts --version; update command; run install again -->

A terminal install doesn't tell you about new versions. Stop exxperts and run [the line you installed it with](#install-with-one-line-in-a-terminal) once more. It gets the newest version and starts it once to try it, away from your rooms. If the new one doesn't start, the old one stays. Your rooms stay as they are.

## See which version I have
<!-- ask: which version do I have; version number; exxperts --version; am I up to date -->

Press **Settings** at the foot of the sidebar. The version of exxperts stands at the end of its list. After a terminal install, you can also type `exxperts --version`.

## Go back to an older version
<!-- ask: downgrade; previous version; roll back an update; undo an update; old release; the new version is bad -->

exxperts has no button for this. You can quit it and install an older version from [its releases on GitHub](https://github.com/EXXETA/exxperts/releases). We tried it from 0.18.0 back to 0.17.1, with made-up rooms on Linux: chats, notes, tasks and files were all there, and they were again after the next update.

In 0.17.1 you sign in to your AIs and connectors once more, because it can't read the keys that 0.18 locked. A room whose folder exxperts made for it shows no folder there. The files stay on your disk.

Even so, [save a copy of your rooms](copy-and-move.md) before an update that worries you. If something is broken after an update, [ask for help](troubleshooting.md#ask-for-help) too.

## Can I have the app and the terminal install?
<!-- ask: both installs; two versions; same rooms; switch from terminal to app; already running on this computer -->

Yes. Both use the same rooms, notes and sign-ins, but only one can run at a time. If the other one is running, the app says **exxperts is already running on this computer** and offers **Close it and continue**. A terminal opens the one that runs, with a new sign-in link.

Each has its own version, so update both. Rooms changed by a newer version may not suit an older one.

## Use exxperts behind a company proxy or firewall
<!-- ask: company proxy; HTTPS_PROXY; firewall; company certificate; self-signed certificate; TLS inspection; corporate laptop; no answer in the office -->

exxperts uses the proxy that is set in the network settings of your Mac or Windows computer, so mostly there is nothing to do. This hasn't been tried in a real company network yet. On Linux, or to use another one, set `HTTPS_PROXY` to its address before you start exxperts ([how to set it](workspace-and-bash.md#the-apps-own-python-behind-a-company-firewall)). A proxy that asks for a name and a password, or one found through a setup script (a "PAC file"), isn't supported yet.

Your AI and web searches go through the proxy. With a Claude plan or GitHub Copilot, set `HTTPS_PROXY` as well: they run as programs of their own, and exxperts doesn't hand them the computer's proxy. Web pages a room opens don't go through it yet, so where only the proxy leads to the internet, ask your IT to let this computer reach them directly. Machines nearby, such as an AI on your office's own computer, are never sent through the proxy.

If your company checks traffic with a certificate of its own, exxperts trusts it as soon as the computer does. If an AI still can't be reached, see [The certificate isn't trusted](gateways.md#the-certificate-isnt-trusted).

## Install behind a company network
<!-- ask: can't reach github.com; the installer is blocked; proxy for the install; certificate error while installing; antivirus locks files -->

The installer needs `github.com`. If your company sends traffic through a proxy or checks it, ask your IT for the proxy's address and its certificate.

For the line in the terminal:

- A proxy: set `HTTPS_PROXY` to its address before you run the line.
- A certificate of the company, for your IT: on Windows it belongs in the computer's certificate store. On a Mac or Linux, set `CURL_CA_BUNDLE` to its file for the download, and `NODE_EXTRA_CA_CERTS` if exxperts is built from source.
- An antivirus that locks files: close exxperts and try again. If it stays, ask for an exception for exxperts.

For the time after the install, see [Use exxperts behind a company proxy or firewall](#use-exxperts-behind-a-company-proxy-or-firewall).

## The terminal install on Windows doesn't work
<!-- ask: running scripts is disabled; execution policy; PowerShell error; exxperts not recognized; command not found; Git for Windows -->

This is only for exxperts installed from PowerShell. If you use the app, you don't need it.

- "exxperts" isn't known: open a new terminal. The old one doesn't know the command yet.
- "Running scripts is disabled on this system": this comes only when exxperts was built from source. Type `exxperts.cmd` instead, or allow scripts for your user:

```powershell
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
```

- Git for Windows isn't needed. If you have it, commands without protection run in its Git Bash, otherwise in PowerShell. You need it for [skills from a repository](skills.md) that isn't public on GitHub.

## Remove exxperts
<!-- ask: uninstall; delete the app; get rid of exxperts; deinstall; remove from Mac; remove from Windows; npm uninstall -->

Removing the app keeps your rooms, so you can install it again later. To delete them as well, first read [How do I delete everything?](privacy.md#how-do-i-delete-everything)

First switch off [starting with the computer](#start-exxperts-with-the-computer), and choose **Quit exxperts** in the menu of its icon. Then:

- Mac: move exxperts from **Applications** to the bin.
- Windows: in Windows' settings, open **Installed apps** and uninstall exxperts. With the zip, delete the unpacked folder. The folder `.exxperts.box` in your home folder (`C:\Users\` and your name) can go too: it holds what rooms' commands downloaded, nothing of yours.
- Linux: with the package, type `sudo apt remove exxperts`. With the AppImage, delete the file. Its line in the list of your programs is the file `com.exxeta.exxperts.desktop` in `~/.local/share/applications`, and can go too.

For a terminal install, stop exxperts first.

- Linux or Mac: type the lines below. The first is only for Linux, if exxperts started with the computer.

```bash
exxperts service remove
rm -rf ~/.local/share/exxperts ~/.local/bin/exxperts
```

- Windows: delete the folder `%LOCALAPPDATA%\Programs\exxperts`. Then open **Edit environment variables for your account** and take the line with that folder out of Path.

If exxperts was built from source, type `npm uninstall -g @exxeta/exxperts-app` and delete the folder `exxperts` in your home folder.
