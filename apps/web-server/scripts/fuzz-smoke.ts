// A short run of the random checks in scripts/fuzz/: odd and simultaneous requests, chats with an AI that breaks off or
// sends nonsense, damaged uploads, damaged saved files, a server killed while it saves, and rooms from 0.17 killed during
// their update. The server must stay up, lose nothing it confirmed and mix nothing between rooms.
//
//   npx tsx scripts/fuzz-smoke.ts [seed] [times]
//
// The seed is always the same unless one is given, so a build is tried the same way as the one before it. `times` makes
// each part that much longer: `fuzz-smoke.ts 7 5` is a good run before a release. Each part also runs by itself, see there.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fuzzChats } from "./fuzz/fuzz-chats.js";
import { fuzzFiles, makeUsedHome } from "./fuzz/fuzz-files.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer, type FuzzServer } from "./fuzz/fuzz-home.js";
import { fuzzKills } from "./fuzz/fuzz-kills.js";
import { startFuzzModel, type FuzzModel } from "./fuzz/fuzz-model.js";
import { changedByRestart, fuzzRequests } from "./fuzz/fuzz-requests.js";
import { fuzzUpdate } from "./fuzz/fuzz-update.js";
import { fuzzUploads } from "./fuzz/fuzz-uploads.js";

if (process.platform === "win32") {
	console.log("fuzz smoke skipped: it ends servers and reads their folders the way Linux and macOS do");
	process.exit(0);
}

const [seed = "build", times = "1"] = process.argv.slice(2);
const long = (seconds: number) => seconds * Number(times);
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-fuzz-")));
const made = path.join(work, "made"), used = path.join(work, "used");
// The watcher for a server that stands still is for a person who looks at the run: on a busy machine it would cry wolf.
process.env.FUZZ_STALL = "off";
const finds: string[] = [];

/** Odd bodies that no page sends and that only get a clumsy answer. */
const CLUMSY = /Cannot convert object to primitive value|Cannot use 'in' operator|provider must be a string/;

const on = async (name: string, share: number, run: (server: FuzzServer, model: FuzzModel) => Promise<string>): Promise<void> => {
	const model = await startFuzzModel(seed, share);
	const server = await startFuzzServer(copyFuzzHome(made, path.join(work, name), model.port));
	try {
		console.log(`  ${name}: ${await run(server, model)}`);
		if (!server.alive()) finds.push(`${name}: the server ended\n${server.log().slice(-2_000)}`);
	} finally {
		await server.stop();
		model.close();
	}
};
const found = (part: string, all: string[]) => finds.push(...all.map((one) => `${part}: ${one}`));

try {
	await makeFuzzHome(made);
	await makeUsedHome(made, used);
	await Promise.all([
		(async () => {
			await on("requests", 0.7, async (server) => {
				const { sent, finds: all } = await fuzzRequests(server, seed, long(10));
				// A slow answer is no find here, and 503 is a room that says its AI can't be reached.
				found("requests", all.filter(({ what, answer }) => !/^no answer|503$/.test(what) && !CLUMSY.test(answer)).map((one) => `${one.route}: ${one.what}\n   sent ${one.sent}\n   got  ${one.answer}`));
				if (server.alive()) found("requests", await changedByRestart(server));
				return `${sent} requests`;
			});
			await on("uploads", 0, async (server) => { const run = await fuzzUploads(server, seed, long(8)); found("uploads", run.finds); return `${run.files} files`; });
		})(),
		(async () => {
			await on("chats", 0.7, async (server, model) => { const run = await fuzzChats(server, model, seed, long(12)); found("chats", run.finds); return `${run.turns} turns`; });
			await on("kills", 0.3, async (server, model) => { const run = await fuzzKills(server, model, seed, long(12)); found("kills", run.finds); return `${run.kills} kills while saving`; });
		})(),
		(async () => {
			const files = await fuzzFiles(used, path.join(work, "files"), seed, long(12));
			// A damaged file says so in its own room, some of them clumsily. What must never come of one: an app that doesn't
			// open, a room that is gone, or harm to a room whose own files are whole.
			found("saved files", files.finds.filter((one) => /DOES NOT START|server ended|no longer listed|nobody touched/.test(one) && !/: instructions of a room/.test(one)));
			console.log(`  saved files: ${files.damaged} damaged over ${files.starts} starts`);
			// It finds a server that is not ready yet in /proc.
			if (process.platform !== "linux") return;
			const model = await startFuzzModel(seed, 0);
			const update = await fuzzUpdate(made, path.join(work, "update"), seed, long(8), model.port);
			model.close();
			found("update from 0.17", update.finds);
			console.log(`  update from 0.17: ${update.homes} homes, ${update.kills} kills during their first starts`);
		})(),
	]);
	assert.equal(finds.length, 0, `seed ${seed} found ${finds.length}:\n${finds.map((one) => `- ${one.slice(0, 2_000)}`).join("\n")}`);
	console.log(`fuzz smoke: PASS (seed ${seed})`);
} finally {
	fs.rmSync(work, { recursive: true, force: true });
}
process.exit(0);
