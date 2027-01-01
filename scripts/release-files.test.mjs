// The set of files a release needs, looked at before anybody is offered it.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { addMac, macFiles, nameAgain, otherFiles, problemsIn } from "./release-files.mjs";

const V = "1.2.3";
const sum = (file, kind, as) => createHash(kind).update(fs.readFileSync(file)).digest(as);
const channel = (dir, name, version = V) => `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${sum(path.join(dir, name), "sha512", "base64")}\n    size: ${fs.statSync(path.join(dir, name)).size}\npath: ${name}\nsha512: x\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`;

/** A release as the workflow leaves it, and a Mac build beside it. */
function made(t) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-release-files-")), dir = path.join(root, "release"), mac = path.join(root, "dist-app");
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	for (const each of [dir, mac]) fs.mkdirSync(each);
	const put = (folder, name, text = name) => fs.writeFileSync(path.join(folder, name), text);
	const assets = [`exxperts-${V}-linux-x64.tar.gz`, `exxperts-${V}-darwin-arm64.tar.gz`, `exxperts-${V}-win-x64.zip`, `exxperts-setup-${V}.exe`, `exxperts-desktop-${V}-win-x64.zip`, `exxperts-desktop-${V}-linux-amd64.deb`, `exxperts-desktop-${V}-linux-x86_64.AppImage`];
	const links = [["exxperts-setup-win-x64.exe", assets[3]], ["exxperts-desktop-win-x64.zip", assets[4]], ["exxperts-desktop-linux-amd64.deb", assets[5]], ["exxperts-desktop-linux-x86_64.AppImage", assets[6]]];
	for (const name of assets) put(dir, name);
	for (const [link, name] of links) put(dir, link, name);
	put(dir, `exxperts-setup-${V}.exe.blockmap`);
	put(dir, "latest.yml", channel(dir, `exxperts-setup-${V}.exe`));
	put(dir, "latest-linux.yml", channel(dir, assets[6]));
	put(dir, "SHA256SUMS.txt", [...assets, ...links.map(([link]) => link)].map((name) => `${sum(path.join(dir, name), "sha256", "hex")}  ${name}\n`).join(""));
	for (const name of macFiles(V).made.slice(0, 3)) put(mac, name);
	put(mac, "latest-mac.yml", channel(mac, `exxperts-desktop-${V}-mac-arm64.zip`));
	return { dir, mac, put };
}

test("without the Mac's files it isn't complete, and with them it is, also when they are added twice", (t) => {
	const { dir, mac } = made(t);
	assert.ok(problemsIn(dir, V).includes("latest-mac.yml is missing."));
	addMac(mac, dir, V);
	assert.deepEqual(problemsIn(dir, V), []);
	addMac(mac, dir, V);
	assert.deepEqual(problemsIn(dir, V), []);
});

test("a file from another build, a wrong version and a changed file are found", (t) => {
	const { dir, mac, put } = made(t);
	addMac(mac, dir, V);
	put(dir, `exxperts-desktop-${V}-mac-arm64.zip`, "another build");
	const problems = problemsIn(dir, V).join("\n");
	assert.match(problems, /mac-arm64\.zip isn't the file that SHA256SUMS\.txt names/);
	assert.match(problems, /mac-arm64\.zip isn't the file that latest-mac\.yml names: they come from two builds/);
	assert.match(problems, /exxperts-desktop-mac-arm64\.zip isn't a copy of/);
	addMac(mac, dir, V);
	put(dir, "latest.yml", channel(dir, `exxperts-setup-${V}.exe`, "1.2.2"));
	assert.deepEqual(problemsIn(dir, V), ["latest.yml says version 1.2.2, not 1.2.3."]);
	fs.rmSync(path.join(mac, "latest-mac.yml"));
	assert.throws(() => addMac(mac, dir, V), /Not in .*latest-mac\.yml/);
});

test("the .dmg that got Apple's ticket is named anew, and nothing else in the file changes", (t) => {
	const { dir, mac, put } = made(t), dmg = `exxperts-desktop-${V}-mac-arm64.dmg`, file = path.join(mac, "latest-mac.yml"), zip = fs.readFileSync(file, "utf8");
	const both = (size) => zip.replace("path:", `  - url: ${dmg}\n    sha512: ${sum(path.join(mac, dmg), "sha512", "base64")}\n    size: ${size}\npath:`);
	fs.writeFileSync(file, both(dmg.length));
	put(mac, dmg, "with Apple's ticket");
	addMac(mac, dir, V);
	assert.deepEqual(problemsIn(dir, V), [`${dmg} isn't the file that latest-mac.yml names.`]);
	nameAgain(file, path.join(mac, dmg));
	assert.equal(fs.readFileSync(file, "utf8"), both("with Apple's ticket".length));
	addMac(mac, dir, V);
	assert.deepEqual(problemsIn(dir, V), []);
	assert.throws(() => nameAgain(file, path.join(mac, "other.dmg")), /doesn't name other\.dmg/);
});

test("a file that only an update's list names, as one of an older version, is found missing", (t) => {
	const { dir, mac } = made(t), old = "exxperts-desktop-1.2.2-mac-arm64.dmg", list = path.join(dir, "latest-mac.yml");
	addMac(mac, dir, V);
	fs.writeFileSync(list, fs.readFileSync(list, "utf8").replace("path:", `  - url: ${old}\n    sha512: x\n    size: 1\npath:`));
	assert.deepEqual(problemsIn(dir, V), [`latest-mac.yml names ${old}, which isn't there.`]);
});

test("without the Linux app it isn't complete, and nothing offers the .deb an update of its own", (t) => {
	const { dir, mac, put } = made(t);
	addMac(mac, dir, V);
	const deb = `exxperts-desktop-${V}-linux-amd64.deb`;
	put(dir, "latest-linux.yml", fs.readFileSync(path.join(dir, "latest-linux.yml"), "utf8").replace("path:", `  - url: ${deb}\n    sha512: ${sum(path.join(dir, deb), "sha512", "base64")}\n    size: ${deb.length}\npath:`));
	assert.deepEqual(problemsIn(dir, V), ["latest-linux.yml names a .deb, which must not update itself."]);
	fs.rmSync(path.join(dir, "latest-linux.yml"));
	fs.rmSync(path.join(dir, deb));
	const problems = problemsIn(dir, V);
	for (const said of ["latest-linux.yml is missing.", `${deb} is missing.`]) assert.ok(problems.includes(said), said);
});

test("a release whose Linux app failed is complete without it, but only when that is said, and never by half", (t) => {
	const { dir, mac } = made(t);
	addMac(mac, dir, V);
	const linux = fs.readdirSync(dir).filter((name) => name === "latest-linux.yml" || /\.(?:deb|AppImage)$/.test(name));
	assert.equal(linux.length, 5);
	const sums = path.join(dir, "SHA256SUMS.txt");
	for (const name of linux) {
		assert.notDeepEqual(problemsIn(dir, V, { withoutLinux: true }), [], `${name} is still there`);
		fs.rmSync(path.join(dir, name));
		fs.writeFileSync(sums, fs.readFileSync(sums, "utf8").split("\n").filter((line) => !line.endsWith(` ${name}`)).join("\n"));
	}
	assert.deepEqual(problemsIn(dir, V, { withoutLinux: true }), []);
	assert.equal(problemsIn(dir, V).length, 5);
});

test("the release waits for the Linux app but goes on when it failed, and the lists of what is inside with it", () => {
	const { jobs } = parse(fs.readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8"));
	assert.ok(jobs.publish.needs.includes("desktop-app-linux"));
	// Without a status of its own in the condition GitHub skips a job as soon as one it needs, or one further up, failed.
	for (const [name, needed] of [["publish", ["bare-machine-smoke", "desktop-app-mac", "desktop-app-windows"]], ["sbom", ["publish"]], ["sbom-attach", ["sbom"]]]) {
		assert.match(jobs[name].if, /!cancelled\(\) &&/, name);
		for (const job of needed) assert.ok(jobs[name].if.includes(`needs.${job}.result == 'success'`), `${name} needs ${job}`);
		assert.ok(jobs[name].if.includes("github.event_name == 'push'") && jobs[name].if.includes("github.ref_type == 'tag'"), `${name}, only for a tag`);
	}
	assert.doesNotMatch(jobs.publish.if, /linux/);
});

test("the workflow puts up every file the check wants, but the Mac's", () => {
	const { jobs } = parse(fs.readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8"));
	const steps = jobs.publish.steps, last = steps.at(-1).run, aliases = steps.find(({ name }) => name === "Add stable-alias app downloads").run;
	for (const job of ["bare-machine-smoke", "desktop-app-mac", "desktop-app-windows", "desktop-app-linux"]) assert.ok(jobs.publish.needs.includes(job), job);
	const globs = [...last.slice(last.indexOf("gh release create")).matchAll(/dist-release\/(\S+)/g)].map(([, glob]) => new RegExp(`^${glob.replaceAll(".", "\\.").replaceAll("*", ".*")}$`));
	const { made, copies } = otherFiles(V);
	for (const name of [...made, ...copies.map(([, copy]) => copy)]) assert.ok(globs.some((glob) => glob.test(name)), `${name} is uploaded`);
	for (const [name, copy] of copies) assert.ok(aliases.includes(`cp "${name.replace(V, "$version")}" ${copy}`), `${copy} is made`);
});

test("the workflow makes a draft, so nobody is offered a release without its Mac files", () => {
	const workflow = fs.readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
	assert.match(workflow, /gh release create "\$GITHUB_REF_NAME" \\\n\s+--draft \\/);
});

test("a job that can write to the release runs no package from npm, and what is fetched by name is one exact version", () => {
	const folder = new URL("../.github/workflows/", import.meta.url);
	let writers = 0;
	for (const file of fs.readdirSync(folder)) {
		const workflow = parse(fs.readFileSync(new URL(file, folder), "utf8"));
		for (const [name, job] of Object.entries(workflow.jobs)) {
			const runs = (job.steps ?? []).map((step) => step.run ?? "").join("\n");
			for (const [, spec] of runs.matchAll(/\bnpx (?:--yes|-y) (\S+)/g)) assert.match(spec, /.@\d+\.\d+\.\d+$/, `${file}, ${name}`);
			// A name from outside goes into a script as a variable, never as part of its text.
			assert.doesNotMatch(runs, /\$\{\{\s*github\.(?:ref|head_ref|event)/, `${file}, ${name}`);
			if ((job.permissions ?? workflow.permissions)?.contents !== "write") continue;
			writers++;
			assert.doesNotMatch(runs, /^\s*(?:npm|npx)\b|&& *(?:npm|npx) /m, `${file}, ${name}`);
		}
	}
	assert.ok(writers >= 2, "the jobs that write were looked at");
});
