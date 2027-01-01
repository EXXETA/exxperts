// This repository is public, or a copy of it is: what stands here is read by
// everybody. This fails when a file holds what belongs to somebody's own
// computer, account or work: a key, a mail address of a real person, a home
// folder with somebody's name, a link to a work session, a server of a company,
// or another product of ours by its name.
//
// It knows no private word and names none. It goes by shapes, and by short
// lists of what may stand here: made-up names, addresses kept for examples, our
// own packages. A failure shows the place and the kind, never the text, so that
// a log doesn't repeat what it found.
//
// For something made up that fails, use an address under example.org or
// .example, and one of the names in HOME_FOLDERS. Lengthen a list only for what
// everybody may read.
//
//   node --test scripts/private-traces.test.mjs   (from the repository root)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SELF = "scripts/private-traces.test.mjs";

/** What may stand at the top. A new file or folder there is a decision: it goes public with the rest. */
const TOP = new Set([".env.example", ".gitattributes", ".github", ".gitignore", ".npmrc", "AGENTS.md", "CHANGELOG.md", "CITATION.cff", "CLAUDE.md", "CONTRIBUTING.md", "LICENSE", "NOTICE", "README.md", "SECURITY.md", "apps", "bin", "docs", "install.ps1", "install.sh", "osv-scanner.toml", "package-lock.json", "package.json", "pi-package", "runtime", "scripts"]);

/** Somebody's own notes for or from an AI that works on the code, and files that hold keys. The two at the top are everybody's: the rules, and the line that points to them. */
const NOT_A_FILE_OF_OURS = /(?:^|\/)(?:\.claude|\.codex|\.cursor|planning)\/|\/(?:AGENTS|CLAUDE)\.md$|(?:^|\/)(?:CLAUDE\.local|MEMORY)\.md$|(?:^|\/)\.env(?:\.(?!example$)[^/]*)?$|\.(?:pem|p12|pfx|key|mobileprovision|bundle|patch)$/;

/** The engine's own files as they came, other makers' licences, whose copyright lines have to stay whole, and lock files. */
const AS_IT_CAME = /^runtime\/|^scripts\/licences\/inside-[\w-]+\.txt$|(?:^|\/)package-lock\.json$/;
const DOCUMENTS = /^(?:[^/]+\.md$|docs\/)/;


/** What may follow the app's name as "exxperts-…" or "exxperts Capital": packages, programs and features everybody can see. */
const AFTER_THE_NAME = new Set(["ai", "app", "core", "data", "dev", "do", "fresh", "home", "inspired", "runtime", "searxng", "server", "signing", "snapshot", "try", "tui", "web", "window", "work", "Absorb", "Checkpoint", "Community", "Helper", "Memorize", "Remember", "Review"]);
/** Owners in an address of the code on GitHub: ours, and one that is made up. */
const OWNERS = new Set(["exxeta", "someone", "user", "team"]);
/** Whose home folder a path may show. */
const HOME_FOLDERS = new Set(["a", "alexandra.example", "ana", "analop", "anna", "bo", "example", "j", "linuxbrew", "localappdata", "me", "name", "office", "public", "robin", "sam", "someone", "x", "you"]);
/** Domains kept for examples, where no real person can have an address. */
const EXAMPLE_DOMAIN = /(?:^|\.)(?:example(?:\.(?:com|net|org))?|test|invalid|localhost)$/i;
/** Written like an address, and nobody's: hosts with a user before them, and what a field shows as an example. */
const NOBODYS = new Set(["git@github.com", "me@github.com", "pw@github.com", "x-access-token@github.com", "name@gmail.com", "office@school.org", "tom@corner.shop", "jo.berger@mill-lane.co.uk", "user@web.push.apple.com", "8790@evil.com"]);
/** Tests that hold a key made for them, or teach the app what a key looks like. */
const MADE_UP_KEYS = new Set(["apps/web-server/scripts/remote-tls-smoke.ts", "pi-package/extensions/content-policy/content-policy-values.test.ts"]);

const KEY = /\b(?:sk-[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{40,}|glpat-[\w-]{16,}|xox[abeoprs]-[\w-]{20,}|AKIA[A-Z0-9]{16}|AIza[\w-]{35}|tskey-[\w-]{16,}|eyJ[\w-]{16,}\.eyJ[\w-]{16,}\.[\w-]{16,})|-----BEGIN [A-Z ]*PRIVATE KEY-----(?:\\[rn]|\s)*[A-Za-z0-9+/]{40}/g;
/** Random letters and numbers, as in a real key: no run of the alphabet or the keyboard, no word that says it is made up. */
const looksReal = (key) => !/abcdef|a1b2c3|q1w2e3|012345|123456|synthetic|sentinel|sample|example|fixture|fake|made-up|earlier|xxxx|0000/i.test(key);

/** One line: what in it belongs to somebody, by kind. `document` is a page people read as our word, where a phrase may go on in the `next` line. */
function tracesIn(line, { file = "", document = DOCUMENTS.test(file), ours = !AS_IT_CAME.test(file), next = "" } = {}) {
	const found = new Set();
	if (!MADE_UP_KEYS.has(file)) for (const [key] of line.matchAll(KEY)) if (looksReal(key)) found.add("a key");
	if (/\bclaude\.ai\/(?:code|chat|share|artifact|project)\/[\w-]{8,}|\b(?:chatgpt|chat\.openai)\.com\/(?:c|g|share)\/[\w-]{8,}|\b(?:session|cmsg|chan|user)_0[A-Za-z0-9]{16,}\b/.test(line)) found.add("a link to a work session");
	if (/\/mnt\/(?:project-files|user-data)\b/.test(line)) found.add("a folder of a work session");
	if (/\b[\w-]+\.exxeta\.(?!exxperts\b)[a-z]{2,}\b|(?<![\w.])exxeta\.(?!com\b|json\b)[a-z]{2,}\b/i.test(line)) found.add("a server of the company");
	if (!ours) return [...found];
	for (const [, folder] of line.matchAll(/(?:\/Users\/|\/home\/|[\\/]Users\\+)([A-Za-z][\w.-]*)/g)) if (!HOME_FOLDERS.has(folder.replace(/\.$/, "").toLowerCase())) found.add("somebody's home folder");
	for (const [mail, domain] of line.matchAll(/[\w.%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})\b/g)) if (!EXAMPLE_DOMAIN.test(domain) && !/^[23]x\./.test(domain) && !NOBODYS.has(mail)) found.add("a mail address");
	for (const [, owner] of line.matchAll(/github(?:usercontent)?\.com[/:]([\w.-]+)\/exxperts/gi)) if (!OWNERS.has(owner.toLowerCase())) found.add("a copy of the code that isn't the public one");
	for (const [, hyphened, second] of line.matchAll(/\b[Ee]xxperts(?:-([a-z]+)(?=[\s,;:)*`]|\.(?:\s|$)|$)| ([A-Z][a-z]+)\b)/g)) if (!AFTER_THE_NAME.has(hyphened ?? second)) found.add("a product that isn't this one");
	if (document && /\bshared\s+(?:server|room)\b|\bteam\s+room\b/i.test(/\b(?:shared|team)\s*$/i.test(line) ? `${line} ${next.trim()}` : line)) found.add("an edition that isn't this one");
	if (document && /\beditions?\b/i.test(line.replace("exxperts Community Edition", ""))) found.add("an edition that isn't this one");
	if (/\b[Bb]uilds? \d\d[a-z]?\b(?!\.)/.test(line)) found.add("a number of a build nobody else has");
	return [...found];
}

/** What a picture carries besides itself, such as the place and the camera, or who drew it with what. */
function carriesMore(bytes) {
	const kinds = [];
	if (bytes.subarray(0, 4).toString("latin1") === "RIFF") {
		for (let at = 12; at + 8 <= bytes.length; ) {
			kinds.push(bytes.toString("latin1", at, at + 4));
			const size = bytes.readUInt32LE(at + 4);
			at += 8 + size + (size % 2);
		}
	} else if (bytes.readUInt32BE(0) === 0x89504e47) {
		for (let at = 8; at + 8 <= bytes.length; at += 12 + bytes.readUInt32BE(at)) kinds.push(bytes.toString("latin1", at + 4, at + 8));
	} else if (bytes.readUInt16BE(0) === 0xffd8) return bytes.includes("Exif\0") || bytes.includes("ns.adobe.com");
	return kinds.some((kind) => ["EXIF", "XMP ", "eXIf", "tEXt", "zTXt", "iTXt"].includes(kind));
}

function allFiles() {
	try {
		return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).split("\0").filter(Boolean);
	} catch {
		return undefined;
	}
}

test("nothing of somebody's own stands in a file", (t) => {
	const files = allFiles();
	if (!files) return t.skip("not a git checkout");
	const places = [];
	for (const file of files) {
		const full = path.join(root, file);
		// A deleted file is still listed until it is committed.
		if (!fs.lstatSync(full, { throwIfNoEntry: false })?.isFile()) continue;
		if (!TOP.has(file.split("/")[0])) places.push(`${file}: new at the top (TOP in ${SELF})`);
		if (NOT_A_FILE_OF_OURS.test(file)) places.push(`${file}: a file that stays with its owner`);
		if (file === SELF) continue;
		for (const kind of tracesIn(file, { file, document: false })) places.push(`${file}: ${kind} in its name`);
		let bytes = fs.readFileSync(full);
		if (/\.(?:png|jpe?g|webp)$/i.test(file)) {
			if (!AS_IT_CAME.test(file) && carriesMore(bytes)) places.push(`${file}: a picture with notes inside about how it was made`);
			continue;
		}
		if (file.endsWith(".gz")) bytes = gunzipSync(bytes);
		if (bytes.subarray(0, 8000).includes(0)) continue;
		const lines = bytes.toString("utf8").split("\n");
		for (const [i, line] of lines.entries()) {
			for (const kind of tracesIn(line, { file, next: lines[i + 1] })) places.push(`${file}:${i + 1}: ${kind}`);
		}
	}
	assert.deepEqual(places, [], `take it out before it goes public; what may stand is at the top of ${SELF}`);
});

test("each kind is seen, and what may stand passes", () => {
	const random = "q7Zt2LmW9xRb4KcV8nHs1YpD6fJg3TaE";
	const document = { file: "docs/some-page.md" };
	for (const [line, kind, where] of [
		[`const key = "sk-ant-api03-${random}";`, "a key"],
		[`token: ghp_${random}`, "a key"],
		["-----BEGIN " + "PRIVATE KEY-----\\n" + random + random, "a key"],
		[`// see https://claude.ai/code/${"session"}_01${random}`, "a link to a work session"],
		[`// ${"cmsg"}_01${random}`, "a link to a work session"],
		["// from /mnt/project-files" + "/notes.md", "a folder of a work session"],
		["https://git.exxeta" + ".internal/group/repo", "a server of the company"],
		["cd /Users/first.last" + "/code", "somebody's home folder"],
		["C:\\Users\\flast" + "\\code", "somebody's home folder"],
		["write to first.last@somewhere" + ".ch", "a mail address"],
		["https://github.com/an-owner" + "/exxperts/issues", "a copy of the code that isn't the public one"],
		["// waits for exxperts-other" + ".", "a product that isn't this one"],
		["Not in Exxperts Other" + ".", "a product that isn't this one"],
		["On a shared server" + ", an admin does this.", "an edition that isn't this one", document],
		["No reminder on a shared", "an edition that isn't this one", { ...document, next: "server is ticked off." }],
		["In the other edition" + " it is missing.", "an edition that isn't this one", document],
		["// Until build 12" + " it stood elsewhere.", "a number of a build nobody else has"],
	]) assert.deepEqual(tracesIn(line, where), [kind], line);
	for (const line of [
		'key: "sk-ant-api03-synthetic-first-of-two"', "mail anna.becker@example.org", "/Users/robin/Documents", "https://github.com/EXXETA/exxperts/releases", "`@exxeta/exxperts-ai`, exxperts-web and exxperts Community Edition",
		"Windows 11, build 26100 or later", "https://exxeta.com/exxperts", "com.exxeta.exxperts",
	]) assert.deepEqual(tracesIn(line, document), [], line);
	assert.deepEqual(tracesIn("// Off on a shared server.", { file: "apps/web-server/src/index.ts" }), [], "the code may ask whether it runs on one");
});
