// Commits are written by people (AGENTS.md). This fails
// when a commit names a program as its author, its committer or a co-author,
// or closes with a line that a coding tool added: what made it, or a link to a
// work session.
//
// It looks at commits written since SINCE and leaves older ones alone, as their
// history stays as it is. Without git, or in a copy that has no history, there
// is nothing to look at.
//
//   node --test scripts/commit-authors.test.mjs   (from the repository root)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SINCE = Date.parse("2026-12-25T11:00:00Z") / 1000;

/** A program where a person belongs: by its address, or by a name that is nothing but the program's. Claude Dupont is a person. */
const ADDRESS = /@(?:anthropic|openai)\.com\b|\[bot\]/i;
const NAME = /^\s*(?:claude|codex|copilot|cursor|devin|gemini|chatgpt)(?:\s+(?:code|agent|cli|coding)\b[^<]*)?\s*(?:<|$)/i;
const isProgram = (who) => ADDRESS.test(who) || NAME.test(who) || /\bAI\b/.test(who);

/** What is wrong with a commit's people and closing lines, in a few words each. */
export function namesAProgram({ author, committer, body }) {
	const wrong = [];
	if (isProgram(author)) wrong.push("a program is its author");
	if (isProgram(committer)) wrong.push("a program is its committer");
	for (const line of body.split("\n")) {
		const by = /^\s*(?:co-authored|signed-off|assisted|generated|made|written)-by:\s*(.*)$/i.exec(line);
		if (by && isProgram(by[1])) wrong.push("a program is named in a closing line");
		else if (/^\s*[\w-]*session[\w-]*:\s*https?:/i.test(line) || /^\s*https?:\S*\/session_\w+\s*$/i.test(line)) wrong.push("a link to a work session");
		else if (/^\W*(?:generated|created|made|written) (?:with|by) \[/i.test(line)) wrong.push("a line that says which tool made it");
	}
	return wrong;
}

/** Newest first, as git gives them: when, which, who and the message. */
function commits() {
	try {
		const out = execFileSync("git", ["log", "--no-show-signature", "--format=%at%x1f%h%x1f%an <%ae>%x1f%cn <%ce>%x1f%B%x1e"], { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
		return out.split("\x1e").map((one) => one.trimStart().split("\x1f")).filter((one) => one.length === 5)
			.map(([at, id, author, committer, body]) => ({ at: Number(at), id, author, committer, body }));
	} catch {
		return [];
	}
}

test("new commits name people, not programs", () => {
	const bad = commits().filter((commit) => commit.at >= SINCE)
		.flatMap((commit) => namesAProgram(commit).map((what) => `${commit.id}: ${what}`));
	assert.deepEqual(bad, [], "write the commit again under your own name and without these lines");
});

test("a program's name is found in each place, and people's names aren't", () => {
	const person = "Mara Winter <mara@example.org>";
	const fine = { author: person, committer: "GitHub <web@example.org>", body: `Rooms open faster\n\nSigned-off-by: ${person}\nCo-authored-by: Claude Dupont <claude@example.org>` };
	assert.deepEqual(namesAProgram(fine), []);
	const program = "Copilot <copilot@example.org>";
	assert.equal(namesAProgram({ ...fine, author: program }).length, 1);
	assert.equal(namesAProgram({ ...fine, committer: program }).length, 1);
	for (const line of [`Co-Authored-By: ${program}`, "Signed-off-by: Some AI <some@example.org>", "Co-authored-by: Claude Code <code@example.org>", "Work-Session: https://example.org/s/1", "Generated with [a tool](https://example.org)"])
		assert.equal(namesAProgram({ ...fine, body: `Rooms open faster\n\n${line}` }).length, 1, line);
});
