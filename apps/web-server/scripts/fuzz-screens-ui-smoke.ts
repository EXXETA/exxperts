// A short random use of the app's screens in two windows, one as narrow as a phone (scripts/fuzz/fuzz-screens.ts): quick
// changes between rooms, Back, reload, odd words, broken files, a lost and a slow network, an AI that misbehaves. No error in
// the page, no empty or frozen page, no words of one room in another, and every room usable afterwards.
//
//   npx tsx scripts/fuzz-screens-ui-smoke.ts [seed] [seconds]
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { copyFuzzHome, makeFuzzHome, startFuzzServer } from "./fuzz/fuzz-home.js";
import { startFuzzModel } from "./fuzz/fuzz-model.js";
import { fuzzScreens } from "./fuzz/fuzz-screens.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("fuzz screens ui smoke skipped (Chromium not installed)");
	process.exit(0);
}

const [seed = "build", seconds = "30"] = process.argv.slice(2);
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-fuzz-screens-")));
const made = path.join(work, "made");
// See fuzz-smoke.ts.
process.env.FUZZ_STALL = "off";
await makeFuzzHome(made);
const model = await startFuzzModel(seed, 0.5);
const server = await startFuzzServer(copyFuzzHome(made, path.join(work, "home"), model.port));
try {
	const { did, finds } = await fuzzScreens(server, model, seed, Number(seconds));
	// How fast a page answers is for the checks that measure it alone.
	const real = finds.filter((one) => !/the page answers only after/.test(one));
	if (!server.alive()) real.push(`the server ended\n${server.log().slice(-2_000)}`);
	assert.equal(real.length, 0, `seed ${seed} found ${real.length}:\n${real.map((one) => `- ${one.slice(0, 2_000)}`).join("\n")}`);
	console.log(`fuzz screens ui smoke: PASS (seed ${seed}, ${Object.values(did).reduce((sum, one) => sum + one, 0)} steps)`);
} finally {
	await server.stop();
	model.close();
	fs.rmSync(work, { recursive: true, force: true });
}
process.exit(0);
