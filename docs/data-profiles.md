# Data profiles

A profile is everything this computer's exxperts holds: rooms, agents,
conversation history, usage, memory, provider setup. Only one profile is
loaded at a time. Profiles exist so one machine can carry more than one such
world: your private setup, and next to it a curated demo for a customer
meeting or a conference talk, each with its own rooms and its own history,
neither ever touching the other.

## The standard profile

The standard profile **is** `~/.exxperts`. It has no name, switching
profiles never renames or moves it, and it cannot be deleted: the
delete route cannot even address it. Backup jobs, sync scripts, and anything
else pointed at `~/.exxperts` keep working unchanged while another
profile is loaded, until you move the data folder
([below](#where-exxperts-keeps-its-data)).

## Additional profiles

Every directory named `~/.exxperts-<name>` is a profile. That includes ones
created in the app, ones made by hand, and raw copies (`cp -r ~/.exxperts
~/.exxperts-snapshot`). A profile is self-contained: its state lives in a
`.exxperts` tree nested inside it (`~/.exxperts-<name>/.exxperts/{app,agent}`),
and whatever shape a directory arrives in is normalized into that layout the
first time it is loaded. Deleting a profile takes it off the list at once and
deletes its folder in the background. If exxperts stops before that is done, or the folder can't be deleted, a
hidden folder named `.exxperts.deleting-…` stays in the data folder, with that
profile's rooms and sign-ins in it; you can delete it yourself.

Which profile is loaded is a pointer, not a directory move:
`~/.exxperts/app/run/active-profile.json` names the active profile (absent =
standard). When a non-standard profile is loaded, the server is started with
its state pointed at the profile directory, so every room, agent, setting and
token it reads or writes lands inside the profile.

## Using it

**Settings → Profiles** shows the loaded profile, a *New profile*
button, and, once other profiles exist, the list of profiles on this computer.

- **Create** makes an empty profile. Loading it for the first time is a fresh
  start: no rooms, no usage, new memory, provider setup from scratch.
- **Switch** asks once ("Switch to …?", and what happens), then
  restarts the server and signs the open page back in by itself. In the
  browser the tab reloads into the new profile within a few seconds, and the
  desktop app reloads its window without restarting. Running work stops;
  nothing in either profile is lost.
- **Delete**, in the **···** menu beside a profile, asks once. It is for a
  profile you are not working in. The standard profile has no delete button
  at all.

Switching needs a supervisor that can restart the server: the `exxperts`
launcher, the desktop app, or the repo's dev harness (`./scripts/exxperts-web`);
all three do this on their own. A bare server started any other way refuses
the switch with an explanation instead of exiting into nothing.

## Good to know

- Each profile has its own sign-in token. While another profile is loaded it
  doesn't work; switching back makes it work again. The app signs the open
  page back in by itself.
- A profile is a second set of rooms, not a second computer. What it
  relocates is the exxperts data and nothing else: your home folder stays
  your home folder, so the skills folder other tools share with exxperts
  (`~/.agents/skills`) and the shared connector config
  (`~/.config/mcp/mcp.json`) still count, and the headless browser downloaded
  by `exxperts setup chromium` is there without a second ~150 MB download per
  profile. A command run outside the room, and a room's commands without
  protection, read your normal dotfiles (git, ssh, gcloud); protected commands
  can't read them, apart from git's settings files on a Mac
  ([Folders, commands and protection](workspace-and-bash.md)).
- Room workspaces granted inside a profile cannot reach the standard
  profile's state: the real `~/.exxperts` stays a forbidden workspace root
  even while a profile is loaded.

## Where exxperts keeps its data

All profiles live together in one folder, the exxperts data folder. By
default that is your home folder: the standard tree at `~/.exxperts`,
profiles at `~/.exxperts-<name>`. **Settings → Profiles** shows the current
folder under the list of profiles, as **Data folder**, and it can be moved.

**Moving it**: click *Move*, choose (or create) a folder in the picker; when
no picker is available, type the path instead. Before anything happens,
a question names what moves and where: every profile
(`.exxperts` and each `.exxperts-<name>`) moves into the chosen folder. Then
exxperts restarts and the open page signs itself back in. *Cancel* cancels
and nothing changes. The actual move happens between server runs, while
nothing has the data open: everything is copied into the new folder first,
and the originals are removed after that. Back up the data folder before you
move it: if a move stops partway, the next start can try it again, and what
you changed in between can be lost. A move cut short can leave an unused copy
behind, in the old folder or the new one.

**A folder that already holds exxperts data** (say a cloud-synced folder
your other computer already moved its data into) is used *as is*: the
confirmation says so, nothing is moved or merged, and whatever this computer
had loaded stays behind, untouched, in the old folder. That is the way to
share one setup across machines: move the data into the synced folder on the
first computer, then point the second computer at the same folder. One
machine at a time: the app is not built for two computers running against
the same tree simultaneously.

The chosen folder is remembered in `~/.exxperts.home.json`, and that small file
always stays in your home folder; it is how exxperts finds the data again.
Everything else in this guide works unchanged wherever the data lives:
creating, switching, and deleting profiles all happen inside the current
data folder, and the standard `.exxperts` tree remains undeletable.

One thing a move cannot do for you: anything **you** pointed at the old
location (backup jobs, sync scripts, a git autosync of `~/.exxperts`)
keeps pointing there and needs repointing to the new folder by hand. If the folder is unreachable
at startup (a disconnected drive, a paused sync client), exxperts refuses to
start and says so. Reconnect the
folder, or delete `~/.exxperts.home.json` to start over from your home
folder. If exxperts ever opens without your rooms, check **Data folder**:
they may be in another folder.

**Pinning it for operators: `EXXPERTS_DATA_DIR`.** Containers and managed
setups can pin the data folder with an environment variable instead; while
it is set, the in-app move is disabled and Settings shows where the location
comes from. The directory is created automatically; an unusable path refuses
startup with the reason; a relative path resolves against the launch
directory (use absolute paths in production). Honored by every way of
running exxperts: `exxperts`, the desktop app, and the dev harness.

```yaml
services:
  exxperts:
    environment:
      EXXPERTS_DATA_DIR: /data/exxperts
    volumes:
      - ./exxperts-data:/data/exxperts
```

**Backups**: everything lives under the one folder; back it up or restore
it as a whole.

Same as loaded profiles: what moves is the exxperts data. Your home folder is
untouched, so sessions keep seeing your normal dotfiles, your shared skills
folder, your connector config and your downloaded browser. The one thing that
changes is where exxperts keeps its own state.
