// Every time of day a person reads comes from apps/web-ui/src/clock.ts, so a
// page can't say "5:54 PM" and "17:54" of the same moment. This fails where
// the web app puts a time together itself. A time that is a value, in a field
// or in a stored task, is not one of these: its line is named below.
//
//   node --test scripts/one-clock.test.mjs   (from the repository root)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "apps", "web-ui", "src");

/** Ways to a time of day that go past the one clock. */
const OWN_TIME = /toLocaleTimeString|timeStyle|\bhour12\b|\bhour: "(?:2-digit|numeric)|getHours\(\)[^\n]{0,40}:\$\{|toISOString\(\)\.slice\(11|T\(\\d\{2\}:/;

/** Values: what a field holds, what a task is stored with, what a call sends, and which clock a language has. */
const VALUES = new Set(["clock.ts", "person-locale.ts: return `en-${dayFirst(browser)", "components/scheduled-tasks.ts: export const timeValue", "components/connector-form-card.tsx: return `${at.getFullYear()}-"]);

function* sources(folder) {
	for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
		const file = path.join(folder, entry.name);
		if (entry.isDirectory()) yield* sources(file);
		else if (/\.tsx?$/.test(entry.name)) yield file;
	}
}

test("a time a person reads comes from the one clock", () => {
	const found = [];
	for (const file of sources(root)) {
		const name = path.relative(root, file).split(path.sep).join("/");
		if (VALUES.has(name)) continue;
		for (const [index, line] of fs.readFileSync(file, "utf8").split("\n").entries()) {
			if (OWN_TIME.test(line) && ![...VALUES].some((value) => value.startsWith(`${name}: `) && line.trim().startsWith(value.slice(name.length + 2)))) found.push(`${name}:${index + 1}: ${line.trim().slice(0, 160)}`);
		}
	}
	assert.deepEqual(found, [], "word it with clockTime, clockOf, clockWhen or clockHour from clock.ts");
});
