# Release pipeline

> For whoever cuts a release. The workflow is
> [`.github/workflows/release.yml`](../.github/workflows/release.yml), on GitHub Actions.

## Cut a release

1. Set the version in the root `package.json` and in `CHANGELOG.md`, where it takes the place of `## Unreleased`.
   After an update, exxperts shows the first sentence of each line of the release, up to the first
   `###` heading in it. So a large release begins with about ten lines that matter to everybody,
   and what a person has to know after the update. All the others stand under
   `### All changes in <version>`.
2. Try the workflow without publishing: start **Release** by hand on GitHub. It does
   everything but publishing, on a tag too. In a private copy of the repository this shows
   nobody the code. The Windows app isn't signed there, so do it here once more after that.
3. Once **CI** is green on main, start **All checks** by hand there, for every system and without
   words, and push a tag on that commit: `v<version>` for a release,
   `v<version>-<suffix>` for a prerelease, such as `v0.17.0-rc.1`. A tag on a commit that isn't on
   main stops the workflow, and so does any tag in a private repository.
4. The workflow makes a **draft**, which nobody is offered, once **All checks** is green on that
   very commit. If it isn't yet, `all-checks-green` fails: wait for it, then choose "Re-run failed
   jobs". Add [the signed Mac app](#the-mac-app) to the draft.
5. Do [the checks by hand](#checks-by-hand), and [try the update](#try-the-update) with the files
   of the draft.
6. [Publish it](#publish-and-take-back).

**A prerelease reaches people.** The install lines take the newest release that has an archive
for the computer, prereleases included. The download links in the README and the desktop
app's update check take the newest one that isn't a prerelease.

To run a tag again, delete its draft first.

## What the workflow does

| Step | What it does |
| --- | --- |
| `node-currency` | Fails if the pinned Node.js misses a security release |
| `tag-version-guard` | Fails if the tag doesn't fit `package.json`, isn't on main or was pushed to a private repository |
| `dependency-scan` | Fails if a lockfile names a package with a known vulnerability (OSV) |
| `build` | One [archive](packaging-local.md#the-archive) for each system, on that system |
| `bare-machine-smoke` | Runs each archive on a computer without Node.js, after comparing its checksum |
| `desktop-app-windows` | The Windows app from the archive, signed: installer and `.zip`. Unsigned in a private copy |
| `desktop-app-mac` | The Mac app from the archive, unsigned. Only to see that it builds and starts |
| `desktop-app-linux` | The Linux app from the archive, unsigned: `.deb` and AppImage. Both are started once. When it fails, the release is made without it |
| `all-checks-green` | Fails unless **All checks** is green on the tag's commit. A person who has read what is red and lets it go sets the repository's variable `CHECKS_READ_BY_HAND` to that commit |
| `publish` | Compares all checksums again and makes the GitHub release, as a draft |
| `sbom` | Adds four lists of what is inside (CycloneDX) |

On the release are:

- the three archives and the two Windows files, with `SHA256SUMS.txt`;
- the Windows files again without the version in their name, `exxperts-setup-win-x64.exe` and
  `exxperts-desktop-win-x64.zip`, so a link to the newest one stays the same;
- the Linux app, `.deb` and `.AppImage`, each also without the version in its name;
- `latest.yml` with a `.blockmap`, and `latest-linux.yml`, which the desktop app reads to update
  itself. `latest-linux.yml` names only the AppImage: the `.deb` isn't signed and never installs
  its own update;
- four CycloneDX SBOMs: `sbom-app.cdx.json`, `sbom-runtime.cdx.json`, `sbom-desktop.cdx.json`, `sbom-document-tools.cdx.json`.

The source maps of the servers stay with the workflow run for 90 days.

Signing the Windows app uses Azure Trusted Signing and the environment `production-signing`. No
key is in the repository.

## The Mac app

The Mac app that people get is signed and notarised on a Mac, not by the workflow:

```bash
cd apps/desktop
npm run package -- --sign-mac
```

It needs the certificate in the keychain and `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` and the key
file in the environment (`APPLE_API_KEY`). The script stops if a signature or the notarisation
isn't valid.

Add these to the release, all from the same build:

- the `.dmg` and the `.zip`, and a copy of each without the version in its name
  (`exxperts-desktop-mac-arm64.dmg`, `.zip`);
- `latest-mac.yml` and the `.blockmap` of the `.zip`;
- a line in `SHA256SUMS.txt` for each of the four files.

A script puts them together and compares the whole release with what the installed apps read:

```bash
gh release download v<version> --repo EXXETA/exxperts --dir release
node scripts/release-files.mjs add-mac apps/desktop/dist-app release
node scripts/release-files.mjs check release
gh release upload v<version> --repo EXXETA/exxperts --clobber release/*mac-arm64* release/latest-mac.yml release/SHA256SUMS.txt
```

Never add the one from the workflow. It isn't signed.

## When the Linux app fails

Look before the tag: start the workflow by hand on the commit you want to tag. It does everything
but `publish`. If `desktop-app-linux` is red there, mend it first, as the README and the guide lead to
the Linux app's files.

If it is red only at the tag, the release is made all the same: the draft lies there without Linux, and
its notes leave it out. Press "Re-run failed jobs" once. If that doesn't help, delete the draft and the
tag, mend it and tag again. Only when the release can't wait, publish it as it is. Check it with
`node scripts/release-files.mjs check release --without-linux`. Then the links and buttons for Linux
lead nowhere until the next version.

## Checks by hand

Open a room on each system, add a PNG and a scanned PDF, and let the room read both. If it says
"image rendering is unavailable on this system", the program that draws pages is missing or
broken.

Write down which systems were tried on a real computer and which weren't.

Three packages bring a program for each system. npm installs only the one of the computer it
runs on, and says nothing if it is missing:

| Package | For | Without it |
| --- | --- | --- |
| `@napi-rs/canvas` | Pictures of PDF pages, reading images | The room can't read either. The archive's smoke looks for it |
| `@mariozechner/clipboard` | The clipboard | Copying does less |
| `esbuild` | Running from source | A clone doesn't start. An archive isn't affected |

`@napi-rs/canvas` has to stay in `optionalDependencies` of the root `package.json`. The installed
package doesn't read the one in `apps/web-server`.

## The install lines

`install.sh` and `install.ps1` look for the newest release with an archive for this computer,
compare it with `SHA256SUMS.txt`, unpack it, start it once in an empty folder and then put it in place.

| System | Where it goes | Command |
| --- | --- | --- |
| Mac, Linux | `~/.local/share/exxperts` | `~/.local/bin/exxperts` |
| Windows | `%LOCALAPPDATA%\Programs\exxperts` | in `bin` there, added to `Path` |

The same line updates it. `app/.env` is kept, and the data folder isn't touched. Without an
archive for the computer, or if the download fails, the line makes a clone and builds it.

| Variable | What it does |
| --- | --- |
| `EXXPERTS_INSTALL_METHOD` | `archive`: fail instead of building. `source`: always build |
| `EXXPERTS_DIR` | Where the clone goes. Setting it means `source`, and with `archive` it is an error |
| `EXXPERTS_REPO` | Another address to clone from |
| `EXXPERTS_ARCHIVE_URL` | An archive to install, as an address or a file |
| `EXXPERTS_SUMS_URL` | Its `SHA256SUMS.txt`. Only counts with the line above |
| `EXXPERTS_NO_MODIFY_PATH` | `1`: leave the shell's settings alone (Mac and Linux) |

**All checks** ([`full.yml`](../.github/workflows/full.yml)), started by hand before a release,
installs from a fresh archive on Linux and Windows, and once more over it.

## Try the update

Installed apps ask GitHub for the newest release at the start and every six hours. There is no
update for a few people first: once a release is published, everybody is offered it. So the
update is tried with the files of the draft, on a Mac and on Windows:

```bash
node apps/desktop/scripts/serve-update-feed.mjs --dir <folder with the draft's files>
```

Then start the newest public version with `EXXPERTS_DESKTOP_UPDATE_FEED=http://127.0.0.1:8060/`
and choose **Check for Updates…**, then **Install and restart**. Keep one system's files in each
folder: the script takes the version from the first channel file it finds.

## Publish and take back

```bash
gh release edit v<version> --repo EXXETA/exxperts --draft=false --latest
```

If something is badly wrong afterwards, make it a draft again. Then nobody else is offered it, and
the install lines go back to the version before:

```bash
gh release edit v<version> --repo EXXETA/exxperts --draft=true
```

Marking it as a prerelease isn't enough, because the install lines take those too. An app never
goes back to an older version by itself. Who has updated already gets the mend with the next
higher version, so publish that one soon, and never the same version twice.

## The pinned Node.js

Archives and the desktop app bring their own Node.js. Version and checksums are in
[`scripts/release-node-version.json`](../scripts/release-node-version.json).

```bash
node scripts/bundle-release.mjs --print-node-version
node scripts/check-node-currency.mjs     # asks nodejs.org
```

The second runs each week and before each release. It fails if a newer version of the same line
is a security release or the pinned one doesn't exist, and warns about other newer ones.

To change it:

1. Set the version.
2. Take the three checksums from `https://nodejs.org/dist/v<version>/SHASUMS256.txt`: the
   `win-x64.zip`, the `darwin-arm64.tar.gz` and the `linux-x64.tar.xz`. The file is signed as
   `SHASUMS256.txt.asc`.
3. Cut a release. People only get the new Node.js that way.
