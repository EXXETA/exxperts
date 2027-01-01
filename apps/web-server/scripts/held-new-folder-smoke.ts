// The first message a conversation holds makes the folder of held messages,
// and the write must end whatever name the system gives that folder: Node 24
// on Windows answers a folder made with \\?\ in front of its path, and a walk
// up to it went on for ever, with the whole server.
//
//  named      the folder's name given with \\?\ in front, on any system.
//  as-is      the name as this system and this Node give it.
//
// Each runs in a process of its own, ended after 30 seconds: a walk that never
// ends can't be timed from inside.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [row, root] = process.argv.slice(2);
if (row && root) {
	if (row === "named") {
		const real = fs.mkdirSync;
		fs.mkdirSync = ((...args: Parameters<typeof fs.mkdirSync>) => {
			const made = real(...args);
			return typeof made === "string" ? `\\\\?\\${made.replace(/^\\\\\?\\/, "")}` : made;
		}) as typeof fs.mkdirSync;
	}
	const { holdMessages, readHeldMessages } = await import("../src/held-messages-store.js");
	holdMessages("held-room", "c_held_0001", [{ id: "m-1", text: "Wait for me.", memoryOff: false }], root);
	assert.deepEqual(readHeldMessages("held-room", "c_held_0001", root).map((message) => message.text), ["Wait for me."]);
	process.exit(0);
}

let failures = 0;
for (const name of ["named", "as-is"]) {
	const temp = fs.mkdtempSync(path.join(os.tmpdir(), "held-new-folder-"));
	try {
		fs.mkdirSync(path.join(temp, "held-room"));
		const run = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), name, temp], { encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL", env: { ...process.env, HOME: temp, USERPROFILE: temp } });
		const ok = run.status === 0;
		console.log(`${ok ? "ok  " : "FAIL"} ${name}: the first held message is written and read back${ok ? "" : ` (${run.error?.message ?? run.stderr.slice(-600)})`}`);
		if (!ok) failures += 1;
	} finally {
		fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
	}
}
if (failures > 0) {
	console.error(`held-new-folder-smoke FAILED: ${failures}`);
	process.exit(1);
}
console.log("held-new-folder-smoke OK");
