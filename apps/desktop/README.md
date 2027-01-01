# exxperts desktop app

The Electron app around the local exxperts server. It starts the same server as the
`exxperts` command, signs its window in with the server's token, and keeps the server running
from the menu bar or tray. Closing the window hides it. Only Quit stops the server.

## Commands

Run `npm install` here once. The app isn't a workspace of the repository, so the root install
doesn't cover it. The server comes from the checkout, so build that first (`npm run build` in the
root).

| Command | What it does |
| --- | --- |
| `npm run dev` | Builds the shell and starts it with data of its own in `~/.exxperts.desktop-scratch` |
| `npm run dev -- --real-state` | The same with your real `~/.exxperts` |
| `npm run typecheck` | Types only |
| `npm run smoke` | Starts the app on port 8790, checks the window, takes a picture, quits |
| `npm run smoke:rooms-menu` | The icon's menu and the small window for a question, with made-up rooms and a scripted AI |
| `npm run smoke:first-load` | A start whose page goes elsewhere by itself, and one whose page never comes |
| `npm run smoke:quit` | What stands on the screen while the app quits |
| `npm run smoke:download-told` | A copy of the rooms, saved, cancelled, and left with the save window open |
| `npm run smoke:update` | The same with a made-up update on offer |
| `npm run smoke:frame-guard` | What a locked frame can reach from the window |
| `npm run smoke:room-window` | The app's menus, and a room in a window of its own |
| `npm run smoke:appearance` | Light and dark: the window buttons and the system's menus follow the choice in Settings, in every window |
| `npm run smoke:permission-guard` | What the page, and a locked frame in it, may ask of the computer |
| `npm run smoke:time-left` | The words for the time an update still takes |
| `npm run package` | Builds the app you can hand out, unsigned, into `dist-app/` |
| `npm run smoke:packaged` | Starts that packed app, on a Mac or on Linux. `EXXPERTS_PACKAGED_APP` names another copy, such as an installed one |

The app uses port 8787. `EXXPERTS_DESKTOP_PORT` gives it another.

The smokes read a local list of updates and don't ask GitHub. The unit tests run from the root:

```bash
node --test --import tsx apps/desktop/scripts/*.test.mjs
```

## Packing

`npm run package` puts a release archive into the app as its server. For the computer you are on it
builds the archive first. For Windows on a Mac or Linux, give it one:
`npm run package -- --target win-x64 --archive <file>`. Targets are `darwin-arm64`,
`win-x64` and `linux-x64`.

`--sign-mac` and `--sign-windows` sign it. They need keys that only a release has, see
[the release pipeline](../../docs/release-pipeline.md).

A Mac shows no notifications from an app that isn't signed. In a build of your own the dot at the
menu bar icon tells you that something is ready.

## On Linux

It is the same app, packed twice: a `.deb` for Ubuntu, Debian and Mint, and an AppImage for the rest.
What only Linux needs is in [`src/linux.ts`](src/linux.ts).

- Ubuntu 23.10 and newer let a program lock its pages in only if a profile allows it. The `.deb`
  installs one, and what the app starts has it too, so the rooms' protection (bubblewrap) works there
  without more. An AppImage can't, and its starter would then switch the sandbox off without a word,
  so the app refuses to start like that and says what to do.
- An AppImage writes its own entry in the list of programs, and points it at the new file after an
  update. "Open at login" is a file in `~/.config/autostart` for both.
- Only the AppImage updates itself, from `latest-linux.yml`, which names nothing else. It isn't signed: the
  download is compared with the checksum in that file, which comes over HTTPS.
- The `.deb` says that a new version is there and opens the download page. Installing it by itself would run
  `dpkg` as administrator on an unsigned file in the person's cache folder, which any of their programs
  could swap. That needs a package source of our own with a signing key first.
- Electron says that a key for every program was taken even where the desktop can't do it (Wayland
  without the portal GlobalShortcuts), so the app asks the desktop itself and hides the setting.

To try an update: `node scripts/serve-update-feed.mjs --dir <folder with a newer build>`, then start the
packed app with `EXXPERTS_DESKTOP_UPDATE_FEED` set to the address it prints.

## Its own windows

The start window, the text windows and the update window share one frame,
[`src/shell-page.ts`](src/shell-page.ts): the app's colours, font and doors, in light and dark. The
doors are drawn once by `scripts/draw-doors.mts` and kept in [`src/doors.ts`](src/doors.ts). They
are sandboxed pages without a preload, and their content policy lets them load nothing.
[`src/shell-window.ts`](src/shell-window.ts) answers their buttons. A colour changed in
`apps/web-ui/src/styles/01-base.css` or `60-calm.css` changes there too. `scripts/shell-page.test.mjs` says when it
did not.

The icon's menu ([`src/rooms-menu.ts`](src/rooms-menu.ts)) asks the main window's page for the
rooms and their doors each time it opens; that page is
[`shell-hooks.ts`](../web-ui/src/desktop/shell-hooks.ts). The small window
([`src/ask-window.ts`](src/ask-window.ts)) is the page `ask.html`, then the app itself with one
room's chat. Both windows have a preload, [`src/preload.ts`](src/preload.ts): a few named calls,
answered only for the app's own page in those two windows (`answerThePage` in `src/main.ts`). Don't
make them `exxperts://` links, which any page can open. What a person can do with it is in
[Rooms in the menu bar](../../docs/menu-bar.md).

## What it asks on the internet by itself

The app asks GitHub (`api.github.com`, the latest release of this repository) for the newest
version number when it starts and every six hours while it is open. The request carries no
account and no usage data. A newer version only shows a notice. Nothing is downloaded or
installed until you choose it. There is no setting to turn the check off. **Check for Updates**
and **See what's wrong**, in the window after a stop, ask the same when you use them.

What the server inside asks by itself is in [Operations](../../docs/operations.md#what-it-does-by-itself).
