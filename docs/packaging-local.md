# Local packages

> How to try exxperts the way a person installs it, from your own checkout. There are three
> forms. Everyday work needs none of them, see the [developer guide](developer.md).

| Form | Made with | Needs on the computer | Server runs from |
| --- | --- | --- | --- |
| npm package | `npm run install:global` | Node.js 20.19 or newer, npm | TypeScript source |
| Archive | `scripts/bundle-release.mjs` | Nothing | One built file |
| Desktop app | `npm run package` in `apps/desktop` | Nothing | The archive inside it |

exxperts isn't on the npm registry. The package is always made from a checkout.

## The npm package

```bash
npm install
npm run install:global     # builds, packs, removes the old one, installs
exxperts --version
```

It replaces the `exxperts` you installed from npm before, and uses your real data. To try it
beside your own rooms, start it with a folder and a port of its own:

```bash
EXXPERTS_DATA_DIR=/tmp/exxperts-try exxperts --port 8790
```

Take it off again with `npm uninstall -g @exxeta/exxperts-app`. Rooms and files stay.

### Only the package file

```bash
npm run build
npm pack --dry-run     # what would be in it
npm pack               # makes exxeta-exxperts-app-<version>.tgz
```

Prefer `npm run install:global` to `npm install -g` with that file. npm 11.14 and newer hold back
install scripts and one download from outside the registry unless they are told otherwise,
and the script tells them.

`npm exec --package ./exxeta-exxperts-app-<version>.tgz -- exxperts --help` runs the file without
installing it. The same limit of newer npm versions holds.

### If npm may not write

On Mac and Linux the last step can fail with `EACCES`. Don't use `sudo`: it leaves files of the
administrator in your clone. Give npm a folder of your own once:

```bash
mkdir -p ~/.npm-global
npm config set prefix ~/.npm-global
echo 'export PATH="$HOME/.npm-global/bin:$PATH"' >> ~/.zshrc     # bash: ~/.bashrc
source ~/.zshrc
npm run install:global
```

If you already used `sudo`, undo it first:

```bash
sudo npm uninstall -g @exxeta/exxperts-app
sudo chown -R "$(whoami)" ~/.npm
sudo chown -R "$(whoami)" .     # inside your clone
```

### What to check

| Check | How | Expected |
| --- | --- | --- |
| The command | `exxperts --version` | The version in `package.json` |
| The install | `node scripts/check-install.mjs` | No line marked with ✗ |
| The page | Open the sign-in link | The page, with logo and fonts |
| A file of the page | See below | 200, `image/png` |

```bash
TOKEN=$(cat /tmp/exxperts-try/.exxperts/app/auth-token)
curl -I -H "X-Exxperts-Auth: $TOKEN" http://localhost:8790/brand/exxperts-logo.png
```

Without the token the answer is 401.

### What the package holds

The list is `files` in the root [`package.json`](../package.json). Two things break easily:

- A module of `apps/web-ui/src` that the server imports has to be named there.
- The package has one command, `exxperts`. The runtime inside calls its own
  `exxperts-runtime`. If it were named `exxperts` too, `npm exec` could start the wrong one.

## The archive

An archive holds exxperts and its own Node.js, so nothing else has to be installed.

```bash
node scripts/bundle-release.mjs --target linux-x64 --out dist-release
node scripts/smoke-release-archive.mjs dist-release/exxperts-<version>-linux-x64.tar.gz
```

Targets are `darwin-arm64`, `linux-x64` and `win-x64` (a `.zip`). Each is built on its own
system, since some packages bring a program for that system only.

```text
exxperts/
  exxperts                 starts it (exxperts.cmd on Windows)
  app/                     the installed package, with a built server
  vendor/node/             Node.js, the pinned version
  vendor/document-tools/   what rooms use to make Word, Excel and PowerPoint files
```

What the script does:

1. Builds and packs the repository.
2. Installs the package with `npm ci` from `package-lock.json`, without development packages.
3. Fails if a package is in the tree that the lockfile doesn't name
   ([`payload-lock-check.mjs`](../scripts/payload-lock-check.mjs)).
4. Builds the server into one file. Its source map goes to `<out>/maps/`, not into the archive.
5. Downloads Node.js and compares it with the checksum in
   [`release-node-version.json`](../scripts/release-node-version.json).
6. Writes the archive and its `.sha256`.

The second command unpacks the archive into a temporary folder and runs it with an empty home
and hardly any `PATH`: version, install check, document packages, server and page.

Not in the archive, and downloaded or used if they are there:

- Chromium, with **Download** in a room's **Browser** tab or `exxperts setup chromium`.
- git, needed only for skills from places other than public GitHub repositories.

## The desktop app

It takes an archive as its server. [`apps/desktop/README.md`](../apps/desktop/README.md) has the
commands. How all of it is built for a release is in [the release pipeline](release-pipeline.md).
