// fuzz-kills.ts on a disk of its own that fills up in the middle of the saves, then has room again: with the app running
// on, or ended and started again.
//
//   sudo npx tsx scripts/fuzz/fuzz-full-disk.ts [seed] [seconds]     Linux only: it needs to mount a small disk
//
// On top of what fuzz-kills counts: a server that ends on a full disk, or tells the person about it in the program's words.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { copyFuzzHome, makeFuzzHome, startFuzzServer } from "./fuzz-home.js";
import { fuzzKills, type Disk } from "./fuzz-kills.js";
import { startFuzzModel } from "./fuzz-model.js";

const [seed = "1", seconds = "50"] = process.argv.slice(2);
const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
const mount = path.join(os.tmpdir(), `exxperts-fuzz-disk-${seed}`);
fs.mkdirSync(mount, { recursive: true });
execFileSync("mount", ["-t", "tmpfs", "-o", "size=160m", "tmpfs", mount]);
const filler = path.join(mount, "filler");
const disk: Disk = {
	fill: (leave) => {
		const space = fs.statfsSync(mount);
		const file = fs.openSync(filler, "a");
		try { for (let left = space.bavail * space.bsize - leave; left > 0; left -= 1_048_576) fs.writeSync(file, Buffer.alloc(Math.min(left, 1_048_576), 1)); } catch { /* full */ } finally { fs.closeSync(file); }
	},
	free: () => fs.rmSync(filler, { force: true }),
};
let failed = false;
try {
	const model = await startFuzzModel(seed, 0.1);
	const server = await startFuzzServer(copyFuzzHome(made, path.join(mount, "home"), model.port));
	const { kills, did, finds } = await fuzzKills(server, model, seed, Number(seconds), disk);
	console.log(`seed ${seed}: ${kills} rounds on a disk that filled up`, JSON.stringify(did));
	for (const find of finds) console.log("FIND", find.slice(0, 1_800));
	console.log("--- error lines");
	for (const line of new Set(server.errors().map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").replace(/\d{6,}/g, "N").slice(0, 500)))) console.log(line);
	failed = finds.length > 0;
	fs.writeFileSync(path.join(os.tmpdir(), `exxperts-fuzz-full-disk-${seed}.log`), server.log());
	await server.stop();
	model.close();
} finally {
	disk.free();
	if (failed) fs.cpSync(path.join(mount, "home"), `${mount}-home`, { recursive: true, force: true });
	execFileSync("umount", ["-l", mount]);
	fs.rmdirSync(mount);
}
process.exit(0);
