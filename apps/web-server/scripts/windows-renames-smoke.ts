// A save by rename waits while another program holds the file on Windows, goes
// through where the server itself reads it, and fails at once for any other reason.
// Cut off at any step of that way, the next start gives the file its name back.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs, { renameSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renameOver } from "../../../runtime/packages/coding-agent/src/core/safe-write.js";
import { finishMoves, patientRename } from "../src/windows-renames.js";

const renameByName = fs.renameSync;
const EPERM = () => Object.assign(new Error("EPERM"), { code: "EPERM" });

// This file again as an app that ends right after the step it is told: node … cut <step> <new file> <kept file>.
if (process.argv[2] === "cut") {
	const [, , , last, next, kept] = process.argv;
	let step = 0;
	patientRename((from, to) => {
		if (from === next && to === kept) throw EPERM();
		if (step++ < Number(last)) renameByName(from, to);
		if (step >= Number(last)) process.kill(process.pid, "SIGKILL");
	})(next!, kept!);
}

let calls = 0;
const failing = (times: number, code: string) => {
	calls = 0;
	return patientRename(() => { if (++calls <= times) throw Object.assign(new Error(code), { code }); });
};
failing(2, "EPERM")("a", "b");
assert.equal(calls, 3, "a file held for a moment is saved");
assert.throws(() => failing(99, "EBUSY")("a", "b"), /EBUSY/, "one that stays held fails in the end");
assert.equal(calls, 6);
assert.throws(() => failing(99, "ENOENT")("a", "b"), /ENOENT/);
assert.equal(calls, 1, "a missing file is no reason to wait");

// A store's save through renameOver, which waits by itself where the rename doesn't: twice its patience, not eight times.
/** On any computer as on Windows, where alone renameOver waits; `rename` is what the server uses there. */
const asOnWindows = (rename: typeof fs.renameSync, from: string, to: string): void => {
	const platform = Object.getOwnPropertyDescriptor(process, "platform")!, own = fs.renameSync;
	try {
		Object.defineProperty(process, "platform", { ...platform, value: "win32" });
		fs.renameSync = rename;
		renameOver(from, to);
	} finally {
		fs.renameSync = own;
		Object.defineProperty(process, "platform", platform);
	}
};
assert.throws(() => asOnWindows(failing(999, "EBUSY"), "a", "b"), /EBUSY/);
assert.equal(calls, 12, "a file that stays held stops the server for two waits only");

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-renames-"));
const state = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-renames-home-"));
process.env.EXXPERTS_STATE_HOME = state;
const notes = path.join(state, ".exxperts", "app", "moves");
try {
	const kept = path.join(folder, "settings.json"), next = path.join(folder, "settings.json.tmp");
	fs.writeFileSync(kept, "old");
	fs.writeFileSync(next, "new");
	// Another program with the file open, as a virus scanner has it.
	const holder = spawn(process.execPath, ["-e", "const fs = require('fs'); fs.openSync(process.argv[1], 'r'); fs.writeFileSync(process.argv[1] + '.held', ''); setTimeout(() => process.exit(), 150);", kept], { stdio: "ignore" });
	while (!fs.existsSync(`${kept}.held`)) await new Promise((resolve) => setTimeout(resolve, 5));
	renameSync(next, kept);
	assert.equal(fs.readFileSync(kept, "utf8"), "new", "the save lands, through an import by name too");
	if (holder.exitCode === null) await new Promise((resolve) => holder.once("exit", resolve));

	// The server itself reads the file: the wait stops that read too, so only the way with the old one aside ends.
	const heldOver = (from: fs.PathLike, to: fs.PathLike) => {
		if (to === kept && fs.existsSync(kept)) throw EPERM();
		renameByName(from, to);
	};
	fs.writeFileSync(next, "newer");
	const reader = fs.openSync(kept, "r");
	patientRename(heldOver)(next, kept);
	assert.equal(fs.readFileSync(kept, "utf8"), "newer", "a file the server itself reads is saved");
	assert.equal(fs.readFileSync(reader, "utf8"), "new", "and the read under way ends with what it began");
	fs.closeSync(reader);
	if (process.platform === "win32") {
		fs.writeFileSync(next, "newest");
		const open = fs.openSync(kept, "r");
		renameSync(next, kept);
		fs.closeSync(open);
		assert.equal(fs.readFileSync(kept, "utf8"), "newest", "on Windows itself too");
	} else fs.writeFileSync(kept, "newest");
	// What is new, held for 0.4 s as a virus scanner holds it: there is no old one to set aside.
	for (const [what, make, from, to] of [
		["a first save", (at: string) => fs.writeFileSync(at, "first"), "first.tmp", "first.json"],
		["a new folder", (at: string) => fs.mkdirSync(at), "room.making", "room"],
	] as const) {
		make(path.join(folder, from));
		const heldUntil = Date.now() + 400;
		asOnWindows(patientRename((a, b) => { if (Date.now() < heldUntil) throw EPERM(); renameByName(a, b); }), path.join(folder, from), path.join(folder, to));
		assert.deepEqual([from, to].map((name) => fs.existsSync(path.join(folder, name))), [false, true], `${what} held for 0.4 s lands`);
		fs.rmSync(path.join(folder, to), { recursive: true });
	}
	const readOnly = path.join(folder, "read-only.json");
	fs.writeFileSync(readOnly, "stays", { mode: 0o444 });
	fs.writeFileSync(next, "other");
	assert.throws(() => patientRename((from, to) => { if (to === readOnly) throw EPERM(); renameByName(from, to); })(next, readOnly), /EPERM/, "a file that may not be written stays");
	// Windows refuses `refused` renames in turn, each named by where it leads, and lets the others through.
	const isKept = (words: string) => assert.deepEqual([fs.readFileSync(kept, "utf8"), fs.readdirSync(folder).filter((name) => !name.endsWith(".held")).sort()], [words, ["read-only.json", "settings.json", "settings.json.tmp"]], "one file under its name, the new one where it was, and nothing left beside them");
	const seen: string[] = [];
	const step = (from: fs.PathLike, to: fs.PathLike) => { const name = (at: fs.PathLike) => (at === kept ? "kept" : at === next ? "next" : String(at).split(".").at(-1)!); return `${name(from)} to ${name(to)}`; };
	const under = (refuses: (step: string, times: number) => boolean) => {
		const times = new Map<string, number>();
		seen.length = 0;
		return patientRename((from, to) => {
			const now = step(from, to);
			times.set(now, (times.get(now) ?? 0) + 1);
			seen.push(now);
			if (refuses(now, times.get(now)!)) throw EPERM();
			renameByName(from, to);
		});
	};
	assert.throws(() => under((now) => now.startsWith("next to"))(next, kept), /EPERM/);
	assert(!seen.includes("kept to aside"), "a new file that can't be moved at all: the old one never leaves its name");
	isKept("newest");
	assert.throws(() => under((now, times) => now === "next to kept" || now === "new to kept" || (now === "aside to kept" && times === 1))(next, kept), /EPERM/);
	assert.equal(seen.filter((now) => now === "aside to kept").length, 2, "the way back is tried again too");
	isKept("newest");
	assert.throws(() => under((now) => now.endsWith("to kept"))(next, kept), /EPERM/);
	isKept("newest");
	under((now) => now === "next to kept")(next, kept);
	assert.equal(fs.readFileSync(kept, "utf8"), "other", "and with only the old one in the way, the new one is in its place");
	assert.deepEqual(fs.readdirSync(notes), [], "no note of a move that ended stays");

	// Cut off after each step. The new file was written whole before the first.
	const cut = path.join(folder, "cut");
	const lying = () => fs.readdirSync(cut).sort();
	const cutAfter = (step: number) => {
		fs.rmSync(cut, { recursive: true, force: true });
		fs.mkdirSync(cut);
		fs.writeFileSync(path.join(cut, "notes.json"), "old");
		fs.writeFileSync(path.join(cut, "notes.json.tmp"), "new");
		spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), fileURLToPath(import.meta.url), "cut", String(step), path.join(cut, "notes.json.tmp"), path.join(cut, "notes.json")], { stdio: "ignore" });
		assert.equal(fs.readdirSync(notes).length, 1, `cut off after step ${step}, a note says what was going on`);
	};
	for (const [step, there, words] of [[1, true, "old"], [2, false, "new"], [3, true, "new"]] as const) {
		cutAfter(step);
		assert.equal(fs.existsSync(path.join(cut, "notes.json")), there);
		finishMoves();
		assert.deepEqual([lying(), fs.readFileSync(path.join(cut, "notes.json"), "utf8"), fs.readdirSync(notes)], [["notes.json"], words, []], `cut off after step ${step}, the next start leaves one whole file`);
	}
	cutAfter(2);
	fs.rmSync(path.join(cut, lying().find((name) => name.endsWith(".new"))!));
	finishMoves();
	assert.deepEqual([lying(), fs.readFileSync(path.join(cut, "notes.json"), "utf8")], [["notes.json"], "old"], "without the new words, the old ones are back");
	cutAfter(2);
	finishMoves(() => { throw EPERM(); });
	assert.equal(fs.readFileSync(path.join(cut, "notes.json"), "utf8"), "new", "held by another program at the start, they are copied to their name");
	cutAfter(2);
	fs.renameSync(cut, `${cut}-away`);
	finishMoves();
	fs.renameSync(`${cut}-away`, cut);
	finishMoves();
	assert.deepEqual([lying(), fs.readdirSync(notes)], [["notes.json"], []], "on a drive that was away, a later start does it");
	cutAfter(2);
	fs.writeFileSync(path.join(cut, "notes.json"), "begun anew");
	finishMoves();
	assert.deepEqual([lying().length, fs.readdirSync(notes).length], [3, 1], "a file begun anew at the name takes neither the new words nor the old ones away");
	fs.rmSync(path.join(cut, "notes.json"));
	finishMoves();
	assert.deepEqual([lying(), fs.readFileSync(path.join(cut, "notes.json"), "utf8"), fs.readdirSync(notes)], [["notes.json"], "new", []], "and without it they are back");
	fs.writeFileSync(path.join(notes, `${process.pid}-1.json`), '{"to":');
	finishMoves();
	assert.deepEqual(fs.readdirSync(notes), [], "a note that was cut off itself goes");
} finally {
	fs.rmSync(folder, { recursive: true, force: true });
	fs.rmSync(state, { recursive: true, force: true });
}
console.log("windows-renames-smoke: OK");
