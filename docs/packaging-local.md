# Local npm packaging

Thin local package path for validation. This is not a final native installer.

Use this document for detailed tarball checks. For day-to-day feature work, use the repo development loop in [`developer.md`](developer.md); rebuild/repack/reinstall only when validating installed-product behaviour.

## Installed product loop vs repo development loop

- **Installed product loop:** `npm run build` → `npm pack` → `npm exec --package <tarball> -- exxperts` or `npm install -g <tarball>` → `exxperts`, which starts the app and opens it in the browser.
- **Repo development loop:** clone → `npm install` → `npm run build` → `./scripts/exxperts-web`.
- Provider and gateway setup happens in the app, under **Settings, AI models**, on both loops.
- Package commands validate user launch, bin resolution, packaged assets, and package-root paths.
- Older `./scripts/exxeta-web` and `./scripts/exxeta` repo scripts remain compatibility aliases, but current docs should prefer the explicit Exxperts commands.

## Build and pack

```bash
npm install
npm run build
npm pack
```

This creates a tarball like:

```bash
exxeta-exxperts-app-<version>.tgz
```

## Preferred local run: npm exec

Use `npm exec` when you want to test the tarball once without installing commands globally or changing your `PATH`:

```bash
# The app (use the file name `npm pack` printed)
npm exec --package ./exxeta-exxperts-app-<version>.tgz -- exxperts

# Help check
npm exec --package ./exxeta-exxperts-app-<version>.tgz -- exxperts --help
```

## Optional global install

Use global install when you want to validate the real installed user command from any shell:

```bash
npm install -g ./exxeta-exxperts-app-<version>.tgz
which exxperts
exxperts       # starts the app and opens it in the browser
```

If macOS returns `EACCES`, do not use `sudo` for this local product install. Configure a user-level npm prefix:

```bash
mkdir -p ~/.npm-global
npm config set prefix ~/.npm-global
echo 'export PATH="$HOME/.npm-global/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
npm install -g ./exxeta-exxperts-app-<version>.tgz
```

For bash, write the PATH line to `~/.bashrc` or `~/.bash_profile` instead.

Already ran the install with `sudo`? Undo it first, or the next update fails with new permission errors (root-owned files in the global folder, the npm cache, and your clone):

```bash
sudo npm uninstall -g @exxeta/exxperts-app
sudo chown -R $(whoami) ~/.npm
sudo chown -R $(whoami) .    # run inside your exxperts clone
```

Then apply the user-level prefix steps above and reinstall.

Uninstall later:

```bash
npm uninstall -g @exxeta/exxperts-app
```

## What the package does

- exposes a single npm bin: `exxperts`
- `exxperts` starts the local Fastify server, serves `apps/web-ui/dist`, and opens the browser unless `--no-open` is set
- the removed terminal commands print that they were removed and exit 1
- sets `EXXETA_HOME` to the installed package root for bundled agents, skills, extensions, themes, runtime assets, and static web UI files
- creates first-run user dirs as needed under `~/.exxperts/app`, including `~/.exxperts/app/agents` and `~/.exxperts/app/skills`
- keeps user-created agents, skills, memory, usage, conversations, MCP config, policy config, and artifacts under `~/.exxperts/app`

Static web assets are served from the packaged Vite dist:

- `/assets/*`: JS/CSS bundles
- `/brand/*`: logo files
- `/fonts/*`: local font files copied from `apps/web-ui/public`

## Bin collision guard

The product package owns the public `exxperts` bin. The embedded runtime package must expose only `exxperts-runtime`; otherwise `npm exec --package <tarball> -- exxperts ...` can resolve the embedded runtime package instead of the product launcher/router.

## Validation checklist

```bash
npm run build
npm pack --dry-run --json
npm pack
npm exec --package ./exxeta-exxperts-app-<version>.tgz -- exxperts --help
npm exec --package ./exxeta-exxperts-app-<version>.tgz -- exxperts --no-open --port 8790
```

`exxperts --help` lists the options. `--port` picks another port, for a port conflict; `--no-open` starts without opening a browser, for scripted web checks and asset validation. Every start prints a sign-in link to the terminal; open it once to sign a browser in. For normal launches, use `exxperts`.

While the web server is running, check assets. Asset routes require the client auth token (see `SECURITY.md`), so send it as a header; without it every check returns HTTP 401 by design:

```bash
AUTH="X-Exxperts-Auth: $(cat ~/.exxperts/app/auth-token)"
curl -I -H "$AUTH" http://localhost:8790/
curl -I -H "$AUTH" http://localhost:8790/brand/exxperts-logo.png
curl -I -H "$AUTH" http://localhost:8790/fonts/Sen-Regular.ttf
curl -I -H "$AUTH" http://localhost:8790/fonts/BandeinsStrange-Bold.otf
```

Expected: HTTP 200 with `text/html`, `image/png`, `font/ttf`, and `font/otf` content types respectively.

## Current scope

Implemented for local npm tarball smoke testing only:

- cross-platform Node launchers for macOS/Windows/Linux browser opening
- package-root path resolution via `EXXETA_HOME`
- packaged static web UI serving, including logo and fonts
- the single installed command, `exxperts`, which starts the app and opens it in the browser

Not included in this local tarball flow: Electron, Docker, native installers, DMG/MSI, notarisation, icons, auto-update, or publishing automation. Those exist elsewhere: the signed desktop app with its installers and update check lives in `apps/desktop`, and publishing in the [release pipeline](release-pipeline.md).

## Prebuilt release archives (phase 0)

`scripts/bundle-release.mjs` produces a self-contained per-OS archive so end users need neither Node nor npm to run exxperts. It builds and packs the repo, unpacks the tarball into a temporary folder and installs it from the repo's `package-lock.json` with `npm ci --omit=dev`. The build then fails unless every third-party npm package in the tree is a non-dev lockfile entry (`scripts/payload-lock-check.mjs`), so the release scan reads each one and `sbom-app.cdx.json` lists it. It replays the postinstall, then stages and compresses:

```
exxperts/
  exxperts          POSIX launcher shim (exxperts.cmd on Windows)
  app/              the installed package tree, prod deps included, no symlinks
  vendor/node/      pinned Node runtime (bin/node plus LICENSE; node.exe on Windows)
  vendor/document-tools/  the document packages, one built file each, with their licences
```

The shim runs `vendor/node/bin/node app/bin/exxperts.cjs`, and because the launcher chain spawns all children via its own `process.execPath`, everything downstream, the web server included, uses the vendored Node. The Node version is pinned in `scripts/release-node-version.json` together with the per-target sha256 of the nodejs.org archive (checked weekly by `scripts/check-node-currency.mjs`), and the download is verified against that pinned hash.

Deliberately not bundled: Chromium (a per-user cache download, fetched later with `exxperts setup chromium`; artifact preview degrades gracefully without it) and git (a soft dependency: a public GitHub repository's skills arrive as GitHub's zip, so git is needed to import from a private repository, another host or an SSH address, and when GitHub's zip can't be used). The `.env` file is read from `app/.env` inside the unpacked archive, so the settings in that file travel with the install location, not the archive.

Targets must be built on a matching host (native deps like esbuild install only the host platform's binary): `win-x64`, `darwin-arm64`, `linux-x64`.

Build and smoke locally:

```bash
node scripts/bundle-release.mjs --target darwin-arm64 --out dist-release
node scripts/smoke-release-archive.mjs dist-release/exxperts-<version>-darwin-arm64.tar.gz
```

The smoke unpacks the archive to a temp dir and runs it with a sanitized environment (system-dirs-only PATH, temp HOME) to prove no system Node, npm or git is needed: it asserts `exxperts --version`, boots the web server with `--no-open` on a free port, asserts HTTP on `/healthz` and `/`, and tears the process tree down.

## Known blockers before final packaging

- The npm tarball still runs the TypeScript server sources through `tsx`. The release archives do not: `scripts/bundle-release.mjs` builds `apps/web-server/dist/server.mjs` in the archive, and the launcher runs that file (`bin/lib/server-entry.cjs`).
- Local workspace runtime packages are consumed via `file:` dependencies; npm registry publishing needs either published `@exxeta/exxperts-*` packages or a bundling step that vendors them cleanly.
- Font redistribution/licensing must be confirmed before external delivery.
