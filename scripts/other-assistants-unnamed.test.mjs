// The repository says what exxperts does on its own terms: it names and
// compares with no other assistant (AGENTS.md). This fails when such a
// name stands in our own files again. The names are kept as digests, so that
// the check doesn't name them either. A failure shows the place and the line.
//
// A name a person needs is not one of these: an AI provider, a connector, or
// where a memory is brought in from.
//
// To add one, put the digest printed here in LEFT_OUT, with the name in small
// letters and without spaces or hyphens. A name that is also an ordinary word
// is given as it is written, with its capital: small, it stays allowed.
//   node -p 'crypto.createHash("sha256").update(process.argv[1]).digest("hex").slice(0, 16)' <name>
//
//   node --test scripts/other-assistants-unnamed.test.mjs   (from the repository root)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const LEFT_OUT = new Set([
	"22564f29b8930ff5",
	"3359a5ac4540e940",
	"550e6a79f818180d",
	"55569917dab57c4e",
	"636396f02b6571e4",
	"6cb784e0f985cba2",
	"7cdbc9084feb6ac0",
	"8a8ad6859c99b8dc",
	"956176df8ba67c84",
	"96a4bc2602655473",
	"a2e7fe243a0d4ae1",
]);

/** Not ours to word: the engine's own files as they came, and lock files. */
const NOT_OURS = /^runtime\/|(?:^|\/)package-lock\.json$/;

const known = new Map();
function leftOut(word) {
	let found = known.get(word);
	if (found === undefined) {
		found = LEFT_OUT.has(createHash("sha256").update(word).digest("hex").slice(0, 16));
		known.set(word, found);
	}
	return found;
}

/** Whether a line holds such a name: as one word, or as two with a space, a hyphen or an underscore between. */
function namesOne(line) {
	const words = [...line.matchAll(/[\p{L}\p{N}]+/gu)];
	return words.some(({ 0: word, index }, i) => {
		if (leftOut(word) || leftOut(word.toLowerCase())) return true;
		const next = words[i + 1];
		return next !== undefined && next.index === index + word.length + 1 && /[\s_-]/.test(line[next.index - 1]) && leftOut((word + next[0]).toLowerCase());
	});
}

function ourFiles() {
	try {
		return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] })
			.split("\0").filter((file) => file && !NOT_OURS.test(file));
	} catch {
		return undefined;
	}
}

test("no other assistant is named in our own files", (t) => {
	const files = ourFiles();
	if (!files) return t.skip("not a git checkout");
	const places = [];
	for (const file of files) {
		if (namesOne(file)) places.push(`${file}: its name`);
		const full = path.join(root, file);
		// A deleted file is still listed until it is committed, and a link's target has its own entry.
		if (!fs.lstatSync(full, { throwIfNoEntry: false })?.isFile()) continue;
		const bytes = fs.readFileSync(full);
		if (bytes.subarray(0, 8000).includes(0)) continue;
		for (const [i, line] of bytes.toString("utf8").split("\n").entries()) {
			if (namesOne(line)) places.push(`${file}:${i + 1}: ${line.trim().slice(0, 160)}`);
		}
	}
	assert.deepEqual(places, [], "say what exxperts does, without naming another assistant (AGENTS.md)");
});
