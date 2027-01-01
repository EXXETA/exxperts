// The terminal installer (install.sh) against made-up archives: an update takes
// the old version's place only once the new one has started on this computer,
// away from the person's own data; one that doesn't start leaves the old one
// as it was. install.ps1 tries the new version with the same words, so they
// are held equal here; nothing in it runs without Windows.
// Run: node --test scripts/install-script.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = `${process.platform}-${process.arch}` in { "linux-x64": 1, "darwin-arm64": 1 } ? false : "install.sh has no archive for this computer";

/** The app as far as the installer sees it: it says its version, and a start answers on its port or dies. Each start notes where it ran. */
const app = (starts, notes) => `const fs = require("node:fs"), path = require("node:path");
if (process.argv[2] === "--version") { console.log("exxperts " + require("../package.json").version); process.exit(0); }
fs.appendFileSync(${JSON.stringify(notes)}, JSON.stringify({ version: require("../package.json").version, pid: process.pid, home: process.env.HOME, state: process.env.EXXPERTS_STATE_HOME ?? null, args: process.argv.slice(2) }) + "\\n");
fs.mkdirSync(path.join(process.env.HOME, ".exxperts"), { recursive: true });
fs.writeFileSync(path.join(process.env.HOME, ".exxperts", "started"), "");
if (!${starts}) { console.error("Error: a part is missing\\nhttp://localhost/auth/session?token=made-up-token"); process.exit(1); }
require("node:http").createServer((req, res) => res.writeHead(req.url === "/healthz" ? 200 : 404).end()).listen(Number(process.argv[process.argv.indexOf("--port") + 1]), "127.0.0.1");
`;

const lab = (t) => {
	// A space in every path, as in a person's own folder names.
	const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts installer ")));
	t.after(() => fs.rmSync(work, { recursive: true, force: true }));
	const home = path.join(work, "home"), notes = path.join(work, "starts"), base = path.join(home, ".local/share/exxperts"), tree = path.join(base, "exxperts");
	fs.mkdirSync(path.join(home, ".exxperts"), { recursive: true });
	fs.writeFileSync(path.join(home, ".exxperts", "rooms"), "mine");
	const archive = (version, starts) => {
		const folder = path.join(work, `made-${version}`), top = path.join(folder, "exxperts"), file = path.join(folder, `exxperts-${version}.tar.gz`);
		for (const each of ["app/bin", "vendor/node/bin"]) fs.mkdirSync(path.join(top, each), { recursive: true });
		fs.writeFileSync(path.join(top, "app/package.json"), JSON.stringify({ name: "@exxeta/exxperts-app", version }, null, 2));
		fs.writeFileSync(path.join(top, "app/bin/exxperts.cjs"), app(starts, notes));
		fs.writeFileSync(path.join(top, "vendor/node/bin/node"), `#!/bin/sh\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });
		fs.writeFileSync(path.join(top, "exxperts"), '#!/bin/sh\ndir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexec "$dir/vendor/node/bin/node" "$dir/app/bin/exxperts.cjs" "$@"\n', { mode: 0o755 });
		assert.equal(spawnSync("tar", ["-czf", file, "-C", folder, "exxperts"]).status, 0);
		fs.writeFileSync(path.join(folder, "SHA256SUMS.txt"), `${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}  ${path.basename(file)}\n`);
		return file;
	};
	// A curl that knows one release and nothing else: what it is asked for besides comes from the archive's own folder.
	const curl = path.join(work, "curl"), releases = path.join(work, "releases.json"), latest = path.join(work, "latest");
	fs.mkdirSync(curl);
	fs.writeFileSync(path.join(curl, "curl"), `#!/bin/bash
to=""; last=""; for word in "$@"; do [ "$last" = -o ] && to="$word"; last="$word"; done
case "$last" in
	https://api.github.com/*) cat ${JSON.stringify(releases)} ;;
	*/releases/latest) printf '%s' "$(cat ${JSON.stringify(latest)})" ;;
	https://example.org/v*) at="\${last#https://example.org/v}"; cp ${JSON.stringify(work)}/made-"$at" "$to" ;;
esac
`, { mode: 0o755 });
	const release = (version) => {
		const file = archive(version, true), target = process.platform === "darwin" ? "darwin-arm64" : "linux-x64", name = `exxperts-${version}-${target}.tar.gz`;
		fs.renameSync(file, path.join(path.dirname(file), name));
		const sums = path.join(path.dirname(file), "SHA256SUMS.txt");
		fs.writeFileSync(sums, fs.readFileSync(sums, "utf8").replace(path.basename(file), name));
		fs.writeFileSync(releases, JSON.stringify([{ assets: [{ size: 1, browser_download_url: `https://example.org/v${version}/${name}` }] }], null, 1));
	};
	const install = (file, terminal = false) => {
		// Through standard input, as `curl | bash` runs it. No npm on the path: nothing of this computer's own is looked at.
		const env = { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", SHELL: "/bin/bash", TMPDIR: work, EXXPERTS_NO_MODIFY_PATH: "1", EXXPERTS_INSTALL_METHOD: "archive", EXXPERTS_ARCHIVE_URL: file, EXXPERTS_STATE_HOME: home };
		if (!file) Object.assign(env, { PATH: `${curl}:${env.PATH}`, EXXPERTS_ARCHIVE_URL: "" });
		const ran = terminal
			? spawnSync("script", ["-qec", `cat '${path.join(root, "install.sh")}' | bash`, "/dev/null"], { stdio: ["ignore", "pipe", "pipe"], cwd: work, encoding: "utf8", timeout: 120_000, env: { ...env, TERM: "xterm-256color", LANG: "C.UTF-8" } })
			: spawnSync("bash", { input: fs.readFileSync(path.join(root, "install.sh")), cwd: work, encoding: "utf8", timeout: 120_000, env });
		return { status: ran.status, said: `${ran.stdout}${ran.stderr}` };
	};
	const starts = () => (fs.existsSync(notes) ? fs.readFileSync(notes, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
	const installed = () => spawnSync(path.join(home, ".local/bin/exxperts"), ["--version"], { encoding: "utf8" }).stdout.trim();
	const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
	return { home, base, tree, work, curl, latest, archive, release, install, starts, installed, alive };
};

test("a new version starts once, away from the person's own data, before it takes the old one's place", { skip }, (t) => {
	const { home, base, tree, archive, install, starts, installed, alive } = lab(t);
	const first = install(archive("1.0.0", true));
	assert.equal(first.status, 0, first.said);
	assert.equal(starts().length, 1, first.said);
	fs.writeFileSync(path.join(tree, "app/.env"), "MINE=1");
	const second = install(archive("2.0.0", true));
	assert.equal(second.status, 0, second.said);
	assert.equal(installed(), "exxperts 2.0.0");
	assert.equal(fs.readFileSync(path.join(tree, "app/.env"), "utf8"), "MINE=1");
	assert.deepEqual(starts().map((start) => start.version), ["1.0.0", "2.0.0"]);
	for (const start of starts()) {
		assert.notEqual(start.home, home);
		assert.equal(start.state, null);
		assert.ok(start.args.includes("--no-open"));
		assert.ok(!alive(start.pid), "the tried version still runs");
		assert.ok(!fs.existsSync(start.home), "the tried version's folder is still there");
	}
	assert.deepEqual(fs.readdirSync(path.join(home, ".exxperts")), ["rooms"]);
	assert.deepEqual(fs.readdirSync(base), ["exxperts"]);
});

test("a new version that says its number but doesn't start leaves the old one as it was, and says so", { skip }, (t) => {
	const { base, tree, archive, install, installed } = lab(t);
	assert.equal(install(archive("1.0.0", true)).status, 0);
	fs.writeFileSync(path.join(tree, "app/.env"), "MINE=1");
	const { status, said } = install(archive("2.0.0", false));
	assert.notEqual(status, 0, said);
	assert.match(said, /The new version doesn't start on this computer/);
	assert.match(said, /a part is missing/);
	assert.doesNotMatch(said, /made-up-token/);
	assert.doesNotMatch(said, /source install/);
	assert.equal(installed(), "exxperts 1.0.0");
	assert.equal(fs.readFileSync(path.join(tree, "app/.env"), "utf8"), "MINE=1");
	assert.deepEqual(fs.readdirSync(base), ["exxperts"]);
});

test("settings that can't be copied stay with the old version, which stays as it was", { skip }, (t) => {
	const { base, tree, curl, archive, release, install, installed } = lab(t);
	assert.equal(install(archive("1.0.0", true)).status, 0);
	fs.writeFileSync(path.join(tree, "app/.env"), "MINE=1");
	release("2.0.0");
	fs.writeFileSync(path.join(curl, "cp"), '#!/bin/sh\ncase "$1" in */app/.env) exit 1 ;; esac\nexec /bin/cp "$@"\n', { mode: 0o755 });
	const { status, said } = install();
	assert.notEqual(status, 0, said);
	assert.match(said, /could not be copied\. Your exxperts stays as it was/);
	assert.doesNotMatch(said, /source install/);
	assert.equal(installed(), "exxperts 1.0.0");
	assert.equal(fs.readFileSync(path.join(tree, "app/.env"), "utf8"), "MINE=1");
	assert.deepEqual(fs.readdirSync(base), ["exxperts"]);
});

test("an archive that isn't the one its checksum names is refused, and the old version stays", { skip }, (t) => {
	const { archive, install, installed, starts } = lab(t);
	assert.equal(install(archive("1.0.0", true)).status, 0);
	const changed = archive("2.0.0", true);
	fs.appendFileSync(changed, "x");
	const { status, said } = install(changed);
	assert.notEqual(status, 0, said);
	assert.match(said, /checksum/i);
	assert.equal(installed(), "exxperts 1.0.0");
	assert.deepEqual(starts().map((start) => start.version), ["1.0.0"]);
});

test("a first install that doesn't start leaves nothing behind", { skip }, (t) => {
	const { home, base, archive, install } = lab(t);
	const { status, said } = install(archive("2.0.0", false));
	assert.notEqual(status, 0, said);
	assert.deepEqual(fs.readdirSync(base), []);
	assert.ok(!fs.existsSync(path.join(home, ".local/bin/exxperts")));
});

// What a line looks like in the end: the last thing drawn on it, without its colours.
const drawn = (said) => said.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").split(/\r?\n/).map((line) => line.split("\r").pop().trimEnd()).filter(Boolean);

test("in a terminal every step is one line with a tick, and a failed one says what the app said", { skip: skip || (process.platform !== "linux" && "needs the script command of Linux") }, (t) => {
	const { archive, install, installed, starts, alive } = lab(t);
	const first = install(archive("1.0.0", true), true);
	assert.equal(first.status, 0, first.said);
	const lines = drawn(first.said);
	assert.deepEqual(lines.slice(0, 6), ["  exxperts", "  ✓ Downloaded  0 MB", "  ✓ Checked: it is the released file", "  ✓ Unpacked", "  ✓ It works on this computer", "  ✓ Installed"]);
	assert.ok(lines.includes("  exxperts 1.0.0 is ready."), first.said);
	assert.ok(lines.includes("  The app      ~/.local/share/exxperts/exxperts"), first.said);
	assert.doesNotMatch(first.said, /\[exxperts\]/);
	assert.ok(first.said.lastIndexOf("\x1b[?25h") > first.said.lastIndexOf("\x1b[?25l"), "the terminal's cursor stays hidden");
	assert.ok(drawn(install(archive("2.0.0", true), true).said).includes("  ✓ Updated from 1.0.0"));
	const bad = install(archive("3.0.0", false), true);
	assert.notEqual(bad.status, 0, bad.said);
	const said = drawn(bad.said);
	const at = said.indexOf("  ✗ Starting it once to see that it works here");
	assert.ok(at > 0, bad.said);
	assert.equal(said[at + 1], "    Error: a part is missing");
	assert.match(said.join(" ").replace(/ +/g, " "), /✗ The new version doesn't start on this computer/);
	assert.doesNotMatch(bad.said, /\[exxperts\]|made-up-token/);
	assert.equal(installed(), "exxperts 2.0.0");
	for (const start of starts()) assert.ok(!alive(start.pid), "a tried version still runs");
});

test("a release that was taken back doesn't put an older version over a newer one", { skip }, (t) => {
	const { archive, release, install, starts, installed } = lab(t);
	assert.equal(install(archive("2.0.0", true)).status, 0);
	release("1.10.0");
	const older = install();
	assert.equal(older.status, 0, older.said);
	assert.match(older.said, /You have exxperts 2\.0\.0\. The newest release is 1\.10\.0, which is older\./);
	assert.equal(installed(), "exxperts 2.0.0");
	assert.equal(starts().length, 1, "the older one wasn't even started");
	release("2.0.1");
	const newer = install();
	assert.equal(newer.status, 0, newer.said);
	assert.equal(installed(), "exxperts 2.0.1");
	const named = install(archive("1.9.0", true));
	assert.equal(named.status, 0, named.said);
	assert.equal(installed(), "exxperts 1.9.0", "whoever names an older archive gets it");
});

test("the source install takes the newest release, not what main holds since, and never goes back", { skip }, (t) => {
	const { work, curl, latest } = lab(t);
	const git = (cwd, ...rest) => {
		const ran = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", ...rest], { cwd, encoding: "utf8" });
		assert.equal(ran.status, 0, ran.stderr);
		return ran.stdout.trim();
	};
	const made = path.join(work, "EXXETA", "exxperts"), clone = path.join(work, "clone"), fork = path.join(work, "fork"), forked = path.join(work, "forked");
	fs.mkdirSync(made, { recursive: true });
	git(made, "init", "-q", "-b", "main");
	const commit = (words) => (git(made, "commit", "-q", "--allow-empty", "-m", words), git(made, "rev-parse", "HEAD"));
	const one = commit("1.0.0"); git(made, "tag", "v1.0.0");
	const since = commit("not released yet");
	// The script without its last line, which starts it.
	const lines = fs.readFileSync(path.join(root, "install.sh"), "utf8").trimEnd().split("\n");
	assert.equal(lines.pop(), 'main "$@"');
	const run = (words, dir) => {
		const ran = spawnSync("bash", ["-c", `${lines.join("\n")}\n${words}`, "bash", dir], { cwd: work, encoding: "utf8", env: { HOME: work, PATH: `${curl}:${process.env.PATH}`, TMPDIR: work } });
		assert.equal(ran.status, 0, `${ran.stdout}${ran.stderr}`);
		return ran.stdout.trim();
	};
	const update = (dir) => (run('update_clone "$1"', dir), git(dir, "rev-parse", "HEAD"));
	git(work, "clone", "-q", made, clone);
	fs.writeFileSync(latest, "https://github.com/EXXETA/exxperts/releases/tag/v1.0.0");
	assert.equal(run('release_tag "$1"', clone), "v1.0.0");
	fs.writeFileSync(latest, "https://github.com/EXXETA/exxperts/releases/tag/v1.0.0/--upload-pack=touch");
	assert.equal(run('release_tag "$1"', clone), run('git -C "$1" tag --list --sort=-v:refname | head -n 1', clone), "an address that ends in something else counts as no answer");
	fs.writeFileSync(latest, "https://github.com/EXXETA/exxperts/releases/tag/v1.0.0");
	assert.equal(update(clone), since, "a clone ahead of the release stays where it is");
	git(clone, "reset", "-q", "--hard", one);
	assert.equal(update(clone), one, "work on main isn't handed out");
	const two = commit("2.0.0"); git(made, "tag", "v2.0.0"); commit("not released yet either");
	assert.equal(update(clone), one, "a tag isn't a release");
	fs.writeFileSync(latest, "https://github.com/EXXETA/exxperts/releases/tag/v2.0.0");
	assert.equal(update(clone), two);
	fs.writeFileSync(latest, "https://github.com/EXXETA/exxperts/releases/tag/v1.0.0");
	assert.equal(update(clone), two, "a release that was taken back doesn't take the clone back");
	fs.writeFileSync(latest, "");
	assert.equal(run('release_tag "$1"', clone), "v2.0.0", "without an answer from GitHub, the newest tag");
	git(work, "clone", "-q", "--bare", made, fork);
	git(work, "clone", "-q", fork, forked);
	git(forked, "reset", "-q", "--hard", one);
	assert.equal(update(forked), git(made, "rev-parse", "HEAD"), "a fork is taken as it stands");
});

test("both installers name the steps with the same words", () => {
	for (const file of ["install.sh", "install.ps1"]) {
		const text = fs.readFileSync(path.join(root, file), "utf8");
		for (const words of ["Downloading", "Downloaded", "Checking that it is the released file", "Checked: it is the released file", "Unpacking", "Unpacked", "Starting it once to see that it works here", "It works on this computer", "Putting it in place of the old one", "Installed", "is ready."]) assert.ok(text.includes(words), `${file}: ${words}`);
	}
});

test("both installers try the new version the same way", () => {
	const tryStart = (file, opens, closes) => {
		const text = fs.readFileSync(path.join(root, file), "utf8").replaceAll("\r\n", "\n"), from = text.indexOf(opens);
		assert.ok(from > 0, `${file} tries the new version`);
		return text.slice(from + opens.length, text.indexOf(closes, from + opens.length));
	};
	const words = tryStart("install.sh", "<<'TRY_START'\n", "\nTRY_START\n");
	assert.equal(tryStart("install.ps1", "$script:TryStart = @'\n", "\n'@\n"), words);
	// Windows PowerShell reads a script without a mark at its front in the computer's own code page.
	assert.match(words, /^[\x20-\x7e\n\t]+$/);
});
