// The disk doesn't give a saved file for a moment, now and then, while notes, files, tasks, rooms, skills, settings and
// messages are saved and every address is asked: whoever saves a file it couldn't read saves it without the rest.
//
//   npx tsx scripts/fuzz/fuzz-unread.ts [seed] [seconds]     FUZZ_UNREAD_SHARE=0.03: how often
//
// What counts as a find: a file written in the two seconds after a read of it failed, with no good read between.
// What the other checks say meanwhile isn't told: with a disk like this one, a refusal is right.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { copyFuzzHome, makeFuzzHome, startFuzzServer } from "./fuzz-home.js";
import { fuzzKills } from "./fuzz-kills.js";
import { startFuzzModel } from "./fuzz-model.js";
import { fuzzRequests } from "./fuzz-requests.js";

const [seed = "1", seconds = "60"] = process.argv.slice(2);
const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
const model = await startFuzzModel(seed, 0.1);
const server = await startFuzzServer(copyFuzzHome(made, path.join(os.tmpdir(), `exxperts-fuzz-unread-${seed}`), model.port), {
	NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${pathToFileURL(path.join(import.meta.dirname, "fuzz-unread-preload.mjs")).href}`.trim(),
	...(process.env.FUZZ_UNREAD_SHARE ? { FUZZ_UNREAD_SHARE: process.env.FUZZ_UNREAD_SHARE } : {}),
});
const said: string[] = [];
const run = async (what: () => Promise<unknown>) => { try { await what(); } catch (error) { said.push(String(error).slice(0, 300)); } };
await run(() => fuzzRequests(server, seed, Number(seconds) / 2));
// The app runs on: nothing is ended here.
const kill = server.kill, start = server.start;
server.kill = async () => {};
server.start = async () => { if (!server.alive()) await start(); };
for (const until = Date.now() + Number(seconds) * 500; Date.now() < until && server.alive();) await run(() => fuzzKills(server, model, `${seed}/${until - Date.now()}`, 5));
server.kill = kill;
const lines = server.log().split("\n"), finds = lines.filter((line) => line.startsWith("UNREAD {")).map((line) => JSON.parse(line.slice(7)) as { file: string; was: number; is: number; read: string[]; written: string[]; before: string; after: string });
console.log(`seed ${seed}: ${lines.filter((line) => line.startsWith("UNREAD-COUNT")).at(-1)?.slice(13)} reads failed`, server.alive() ? "" : "THE SERVER ENDED", ...said);
for (const { file, was, is, read, written, before, after } of finds) console.log(`FIND ${file}: ${was} letters became ${is}\n   not read by ${read.join(" < ")}\n   written by  ${written.join(" < ")}\n   before ${before.replace(/\s+/g, " ")}\n   after  ${after.replace(/\s+/g, " ")}`);
await server.stop();
model.close();
process.exit(0);
