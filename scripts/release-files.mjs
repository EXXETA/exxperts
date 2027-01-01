#!/usr/bin/env node
// The files of a release, before it is published. Installed apps read latest.yml (Windows), latest-mac.yml (Mac) and
// latest-linux.yml (the AppImage) from the newest release, and compare the file named there with the checksum in it. A missing or mixed-up file is an update
// that fails for everybody at once, so the whole set is looked at while the release is still a draft.
//
//   gh release download v0.18.0 --repo EXXETA/exxperts --dir release      the draft, as the workflow left it
//   node scripts/release-files.mjs add-mac apps/desktop/dist-app release  puts the signed Mac app's files to it
//   node scripts/release-files.mjs check release                          is all there, and does it fit together?
//   node scripts/release-files.mjs check release --without-linux          the same for a release whose Linux app failed
//
// Nothing is uploaded or published here.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SUMS = "SHA256SUMS.txt";

/** A file's checksum, read in pieces: the largest have 300 MB. */
function hashOf(file, kind, as) {
	const hash = createHash(kind), piece = Buffer.alloc(1 << 20), from = fs.openSync(file, "r");
	try {
		for (let read; (read = fs.readSync(from, piece, 0, piece.length, null)) > 0;) hash.update(piece.subarray(0, read));
	} finally {
		fs.closeSync(from);
	}
	return hash.digest(as);
}

/** What the desktop app's updater takes from a channel file: the version, and each file with its checksum and size. */
export function readChannel(text) {
	const files = [...text.matchAll(/^\s*- url: *(\S+)\s*\n\s+sha512: *(\S+)\s*\n\s+size: *(\d+)/gm)].map(([, name, sha512, size]) => ({ name, sha512, size: Number(size) }));
	return { version: /^version: *(\S+)/m.exec(text)?.[1] ?? null, files };
}

/** What a channel file says of this file, written anew: its checksum and its size as it is now. */
export function nameAgain(channel, file) {
	const text = fs.readFileSync(channel, "utf8"), named = readChannel(text).files.find(({ name }) => name === path.basename(file));
	if (!named) throw new Error(`${channel} doesn't name ${path.basename(file)}.`);
	fs.writeFileSync(channel, text.replace(/^(\s*- url: *(\S+)\s*\n\s+sha512: *)\S+(\s*\n\s+size: *)\d+/gm, (all, before, name, between) => (name === named.name ? `${before}${hashOf(file, "sha512", "base64")}${between}${fs.statSync(file).size}` : all)));
}

export const macFiles = (version) => ({
	made: [`exxperts-desktop-${version}-mac-arm64.dmg`, `exxperts-desktop-${version}-mac-arm64.zip`, `exxperts-desktop-${version}-mac-arm64.zip.blockmap`, "latest-mac.yml"],
	// Without the version, so a link to the newest one stays the same.
	copies: [[`exxperts-desktop-${version}-mac-arm64.dmg`, "exxperts-desktop-mac-arm64.dmg"], [`exxperts-desktop-${version}-mac-arm64.zip`, "exxperts-desktop-mac-arm64.zip"]],
});
export const otherFiles = (version) => ({
	made: [`exxperts-${version}-linux-x64.tar.gz`, `exxperts-${version}-darwin-arm64.tar.gz`, `exxperts-${version}-win-x64.zip`, `exxperts-setup-${version}.exe`, `exxperts-setup-${version}.exe.blockmap`, `exxperts-desktop-${version}-win-x64.zip`, "latest.yml", `exxperts-desktop-${version}-linux-amd64.deb`, `exxperts-desktop-${version}-linux-x86_64.AppImage`, "latest-linux.yml", SUMS],
	copies: [[`exxperts-setup-${version}.exe`, "exxperts-setup-win-x64.exe"], [`exxperts-desktop-${version}-win-x64.zip`, "exxperts-desktop-win-x64.zip"], [`exxperts-desktop-${version}-linux-amd64.deb`, "exxperts-desktop-linux-amd64.deb"], [`exxperts-desktop-${version}-linux-x86_64.AppImage`, "exxperts-desktop-linux-x86_64.AppImage"]],
});

const readSums = (dir) => new Map(fs.readFileSync(path.join(dir, SUMS), "utf8").split("\n").map((line) => /^([0-9a-f]{64}) +\*?(\S+)$/.exec(line.trim())).filter(Boolean).map(([, hash, name]) => [name, hash]));

/** The files only the Linux app needs. When its job failed none of them is there. */
const ofLinuxApp = (name) => name === "latest-linux.yml" || /^exxperts-desktop-.*\.(?:deb|AppImage)$/.test(name);

/** Everything wrong with the release in this folder, one sentence each. */
export function problemsIn(dir, version, { withoutLinux = false } = {}) {
	const problems = [], has = (name) => fs.existsSync(path.join(dir, name));
	const [mac, others] = [macFiles(version), otherFiles(version)], copies = [...mac.copies, ...others.copies];
	for (const name of [...others.made, ...mac.made, ...copies.map(([, copy]) => copy)]) {
		if (withoutLinux && ofLinuxApp(name) ? has(name) : !has(name)) problems.push(has(name) ? `${name} is there, though the release has no Linux app.` : `${name} is missing.`);
	}

	const sums = has(SUMS) ? readSums(dir) : new Map(), found = new Map();
	for (const name of fs.readdirSync(dir).filter((one) => /\.(?:tar\.gz|zip|dmg|exe|deb|AppImage)$/.test(one))) {
		found.set(name, hashOf(path.join(dir, name), "sha256", "hex"));
		if (!sums.has(name)) problems.push(`${SUMS} has no line for ${name}.`);
		else if (sums.get(name) !== found.get(name)) problems.push(`${name} isn't the file that ${SUMS} names.`);
	}
	for (const name of sums.keys()) if (!found.has(name)) problems.push(`${SUMS} names ${name}, which isn't there.`);
	for (const [name, copy] of copies) if (found.has(name) && found.has(copy) && found.get(name) !== found.get(copy)) problems.push(`${copy} isn't a copy of ${name}.`);

	for (const [channel, wanted] of [["latest.yml", `exxperts-setup-${version}.exe`], ["latest-mac.yml", `exxperts-desktop-${version}-mac-arm64.zip`], ["latest-linux.yml", `exxperts-desktop-${version}-linux-x86_64.AppImage`]]) {
		if (!has(channel)) continue;
		const { version: named, files } = readChannel(fs.readFileSync(path.join(dir, channel), "utf8")), file = files.find(({ name }) => name === wanted);
		if (named !== version) problems.push(`${channel} says version ${named}, not ${version}.`);
		if (!file) problems.push(`${channel} doesn't name ${wanted}, so no installed app could update.`);
		// One that belongs to the release and is missing has its sentence above.
		for (const { name } of files) if (!has(name) && !problems.includes(`${name} is missing.`)) problems.push(`${channel} names ${name}, which isn't there.`);
		for (const { name, sha512, size } of files) if (has(name) && (fs.statSync(path.join(dir, name)).size !== size || hashOf(path.join(dir, name), "sha512", "base64") !== sha512)) problems.push(`${name} isn't the file that ${channel} names${name === wanted ? ": they come from two builds, and every update would fail" : ""}.`);
		// Installed as administrator from an unsigned file: the .deb is never to update itself (apps/desktop/src/updater.ts).
		if (files.some(({ name }) => name.endsWith(".deb"))) problems.push(`${channel} names a .deb, which must not update itself.`);
	}
	return problems;
}

/** The signed Mac app's files beside the others, with their lines in the checksums. */
export function addMac(from, dir, version) {
	const { made, copies } = macFiles(version);
	const missing = made.filter((name) => !fs.existsSync(path.join(from, name)));
	if (missing.length > 0) throw new Error(`Not in ${from}: ${missing.join(", ")}`);
	for (const name of made) fs.copyFileSync(path.join(from, name), path.join(dir, name));
	for (const [name, copy] of copies) fs.copyFileSync(path.join(from, name), path.join(dir, copy));
	const sums = readSums(dir);
	for (const name of copies.flat()) sums.set(name, hashOf(path.join(dir, name), "sha256", "hex"));
	fs.writeFileSync(path.join(dir, SUMS), [...sums].map(([name, hash]) => `${hash}  ${name}\n`).join(""));
	return [...made, ...copies.map(([, copy]) => copy), SUMS];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const version = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
	const [what, ...given] = process.argv.slice(2), folders = given.filter((one) => one !== "--without-linux"), withoutLinux = folders.length < given.length;
	if (what === "add-mac" && folders.length === 2) {
		const files = addMac(folders[0], folders[1], version);
		console.log(`Added for ${version}. Next, look at the whole set with "check", then upload these to the draft:\n${files.map((name) => `  ${path.join(folders[1], name)}`).join("\n")}`);
	} else if (what === "check" && folders.length === 1) {
		const problems = problemsIn(folders[0], version, { withoutLinux });
		console.log(problems.length === 0 ? `${version} is complete, and its files fit together.` : `Don't publish ${version} yet:\n${problems.map((each) => `  - ${each}`).join("\n")}`);
		process.exitCode = problems.length === 0 ? 0 : 1;
	} else {
		console.error("Usage: release-files.mjs add-mac <dist-app> <release folder> | check <release folder> [--without-linux]");
		process.exitCode = 2;
	}
}
