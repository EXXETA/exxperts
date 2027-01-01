// A room asks by itself for a small computer of its own when a job needs a program it can't have here, in the running app with
// a scripted model: Not now changes nothing, a yes fetches it while the step says how far it is, a download that fails says why
// and is tried again without a second question, Stop ends the wait, and where another room has one there is nothing to wait for.
//
// EXXPERTS_LINUX_SMOKE_STORE=<folder> takes a finished computer from there (room-linux-machine-smoke.ts keeps one), and the
// last room really works in it. ASK_FOR_COMPUTER_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type BrowserContextOptions, chromium } from "playwright";

import { longJobsModel } from "./long-jobs-model.js";
import { openAppHome } from "./smoke-open-app.js";
import { keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

delete process.env.EXXPERTS_LINUX_BOX;
process.env.EXXPERTS_OWN_FOLDERS = "on";
// The runner's no-flush preload takes only a home in the temp folder, and says so by ending the process.
if (process.env.NODE_OPTIONS) process.env.NODE_OPTIONS = process.env.NODE_OPTIONS.replace(/\s*--import=\S*smoke-no-flush-preload\S*/, "");
const linux = process.platform === "linux";
if (linux) process.env.EXXPERTS_LINUX_COMPUTER = "qemu";
if (!fs.existsSync(chromium.executablePath())) {
	console.log("ask for computer ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
// Not below /tmp on Linux: a room's folder there is one no room may use.
const tempHome = path.join(fs.mkdtempSync(path.join(linux ? "/var/tmp" : os.tmpdir(), "exxperts-ask-for-computer-ui-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const { linuxComputerOffered } = await import("../src/room-linux/linux-store.js");
const { PARTS_ID } = await import("../src/room-linux/linux-parts.js");
const { roomBoxHoldsFiles } = await import("../src/room-box/box-available.js");
if (!linuxComputerOffered() || !roomBoxHoldsFiles()) {
	console.log("  skip every row (needs macOS 14.5, or Linux with bubblewrap)");
	process.exit(0);
}
const { productAppStatePath } = await import("../../../pi-package/product-state-paths.js");
const store = productAppStatePath("linux-computer");
const kept = process.env.EXXPERTS_LINUX_SMOKE_STORE;
const real = kept !== undefined && fs.existsSync(kept);

const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ASK_FOR_COMPUTER_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const REASON = "I need a program that makes films smaller, and can't install one here";
const ask = { calls: [{ name: "ask_for_computer", arguments: { reason: REASON } }] };
const bash = (command: string) => ({ calls: [{ name: "bash", arguments: { command } }] });
const heard = new Map<string, string[]>();
const ANSWERS: Record<string, string> = {
	"Make the film": "I couldn't make the film smaller: that needs a program I don't have here.",
	"Try once more": "The room's own computer couldn't be fetched, so the film is as it was.",
	"And now": "Never said, as this answer is stopped.",
	"Shrink the clip": "Your clip is ready to mail: clip-small.mp4.",
};
const model = longJobsModel({
	chat: async ({ told, results }) => {
		const words = Object.keys(ANSWERS).find((each) => told.includes(each));
		if (!words) return { words: "Hello." };
		heard.set(words, results);
		// As a real AI went about it: it runs the program, wants it run outside, and only then asks for a place to install it.
		if (words === "Make the film" && results.length === 0) return bash("filmshrink film.mov");
		if (words === "Make the film" && results.length === 1) return { calls: [{ name: "run_outside_box", arguments: { command: "filmshrink film.mov", reason: "to try your computer's filmshrink" } }] };
		if (words === "Make the film" && results.length === 2) return ask;
		if (words === "Make the film" && results.length === 3) return bash("command -v filmshrink");
		if (words !== "Make the film" && results.length === 0) return ask;
		if (words === "Shrink the clip" && results.length === 1 && real) return bash("cat /etc/os-release && id -un && echo made there > clip-small.txt && pwd");
		return { words: ANSWERS[words]! };
	},
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const room = (displayName: string) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const [harbour, office] = [room("Harbour"), room("Office")];
const choiceOf = (roomId: string): boolean | null => {
	try {
		return (JSON.parse(fs.readFileSync(path.join(agentsRoot, roomId, "runtime", "linux-computer.json"), "utf8")) as { on: boolean }).on;
	} catch {
		return null;
	}
};

const parts = path.join(tempHome, "parts-say");
const partsSay = (word: "slow" | "refuse") => fs.writeFileSync(parts, word);
partsSay("slow");
const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const held = new URL("./linux-parts-held-preload.mjs", import.meta.url).href;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_OWN_FOLDERS: "on", EXXPERTS_SMOKE_PARTS: parts, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${held}`.trim() }) });
const output: string[] = [];
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
const browser = await chromium.launch();
const LOOKS: Array<[name: string, options: BrowserContextOptions]> = [
	["desktop-dark", { viewport: { width: 1440, height: 900 }, colorScheme: "dark" }],
	["phone-light", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "light" }],
	["phone-dark", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "dark" }],
];

try {
	const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "light" })).newPage();
	page.setDefaultTimeout(20_000);
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	const box = page.locator(".composer-box textarea").last(), question = page.locator(".ask-panel"), work = page.locator(".wk-card").last();
	/** The page as it stands, in this window made small and dark by turns: another window would take the room over. */
	const shot = async (name: string) => {
		if (!shots) return;
		await page.screenshot({ path: path.join(shots, `${name}-desktop-light.png`) });
		for (const [look, options] of LOOKS) {
			await page.setViewportSize(options.viewport!);
			await page.emulateMedia({ colorScheme: options.colorScheme });
			await page.waitForTimeout(600);
			await page.screenshot({ path: path.join(shots, `${name}-${look}.png`) });
		}
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.emulateMedia({ colorScheme: "light" });
		await page.waitForTimeout(400);
	};
	const say = async (words: string) => { await box.fill(words); await waitUntil(async () => { await box.press("Enter"); await page.waitForTimeout(150); return await box.inputValue() === ""; }, "the message box takes the words"); };
	/** The line under a yes, which stays in sight while the steps are folded. */
	const after = page.locator(".box-room-after").last();
	const title = "Give this room a small computer of its own?";
	const enter = async (roomId: string) => { await page.goto(`${baseUrl}/#/room/${roomId}`); await box.waitFor(); };
	await openAppHome(page, baseUrl);
	await enter(harbour);

	// ── Not now ──
	await say("Make the film smaller so I can mail it.");
	await question.getByText(title).waitFor({ timeout: 40_000 });
	await question.getByText(REASON).waitFor();
	assert.match(await question.innerText(), /only for this room\. The room's files stay in its folder, and of your other files it still sees only what you allowed\. Downloads \d+ MB/);
	assert.equal(choiceOf(harbour), null, "nothing is chosen before the yes");
	await page.waitForTimeout(1_200);
	await shot("1-asks");
	await question.getByRole("button", { name: "Not now" }).click();
	await page.getByRole("main").getByText("I couldn't make the film smaller").waitFor();
	assert.equal(choiceOf(harbour), null);
	assert.ok(!fs.existsSync(store), "nothing is fetched");
	const told = heard.get("Make the film")!;
	assert.match(told[0]!, /filmshrink: command not found[\s\S]*filmshrink isn't on this computer, inside this room's protection or outside it\. If the job needs it and pip can't bring it, call ask_for_computer now/);
	assert.match(told[1]!, /^Nothing ran and nobody was asked: filmshrink isn't on this computer, so it can't run outside the room either\. If the job needs it .* call ask_for_computer now/);
	assert.match(told[2]!, /^The person said Not now to a computer of its own/);
	assert.match(told[3]!, /filmshrink isn't on this computer.*The person said Not now to a small computer for this room/);
	assert.doesNotMatch(told[3]!, /may have refused a place/, "a silent look for a program isn't told as a refused place");
	assert.match(await work.innerText(), /You didn't allow a computer of its own/);
	await shot("2-not-now");
	row("a command that misses a program says where it can be had, nobody is asked to run it outside, and after Not now it isn't pressed again");
	row("the room asks with its reason, what it gets and the size of the download, and Not now changes nothing");

	// ── A yes, and a download that fails ──
	await say("Try once more to make it smaller.");
	await question.getByText(title).waitFor({ timeout: 40_000 });
	await page.waitForTimeout(1_200);
	await question.getByRole("button", { name: "Give it its own computer" }).click();
	const far = work.getByText(/^Downloaded \d+ of \d+ MB\.$/);
	await far.waitFor();
	const first = await far.innerText();
	await waitUntil(async () => await far.innerText() !== first, "the step says how far it is now");
	assert.equal(await question.count(), 0);
	assert.equal(choiceOf(harbour), true);
	await shot("3-getting");
	partsSay("refuse");
	await page.getByRole("main").getByText("couldn't be fetched, so the film is as it was").waitFor({ timeout: 40_000 });
	assert.match(heard.get("Try once more")![0]!, /^The person said yes, but the room's own computer couldn't be made ready: The download was refused/);
	await after.getByText("The download was refused, perhaps by this network. Try another network.").waitFor();
	await shot("4-failed");
	await after.locator(".learned-line-head").click();
	const place = page.locator(".room-rights");
	await place.getByRole("button", { name: "Try again" }).waitFor();
	await shot("5-failed-workspace");
	row("a yes fetches it while the step says how far it is, and a refused download says so there, to the room, and in what it may do, where it can be tried again");
	await page.keyboard.press("Escape");
	await place.waitFor({ state: "detached" });

	// ── Asked again, it goes on without a second question, and Stop ends the wait ──
	partsSay("slow");
	await say("And now?");
	await far.waitFor({ timeout: 40_000 });
	assert.equal(await question.count(), 0, "the person chose it already");
	// The answer's own Stop: the one in what it may do ends the download.
	await page.locator(".stop-btn").click();
	await after.getByText("Its own computer is still being made ready.").waitFor();
	await after.locator(".learned-line-head").click();
	await place.getByText("Getting its own small computer").waitFor();
	await shot("6-stopped");
	await place.getByRole("button", { name: "Stop" }).click();
	await place.getByRole("button", { name: /^Where it works: On your / }).waitFor();
	await waitUntil(() => !fs.existsSync(store), "with the last room that wanted one, what was fetched goes");
	assert.equal(choiceOf(harbour), false);
	await page.keyboard.press("Escape");
	await place.waitFor({ state: "detached" });
	row("one that was chosen but failed is fetched again without a second question; Stop ends the wait, and the one in what it may do the download");

	// ── Another room has one: nothing to wait for ──
	if (real) assert.equal(spawnSync("cp", process.platform === "darwin" ? ["-Rpc", kept!, store] : ["-a", "--sparse=always", kept!, store]).status, 0);
	else {
		fs.mkdirSync(path.join(store, `made-${PARTS_ID}`), { recursive: true });
		for (const name of ["disk", "kernel", "vfkit"]) fs.writeFileSync(path.join(store, `made-${PARTS_ID}`, name), "");
	}
	fs.writeFileSync(path.join(store, "choice.json"), JSON.stringify({ on: false, made: PARTS_ID }));
	await enter(office);
	await say("Shrink the clip so I can mail it.");
	await question.getByText(/Nothing to download: another room has one already\./).waitFor({ timeout: 40_000 });
	await page.waitForTimeout(1_200);
	await question.getByRole("button", { name: "Give it its own computer" }).click();
	await page.getByRole("main").getByText("Your clip is ready to mail").waitFor({ timeout: 90_000 });
	assert.match(heard.get("Shrink the clip")![0]!, /^The person gave this room a small Linux computer of its own, and it is ready\. Commands run there now/);
	await after.getByText("This room has a small computer of its own now.").waitFor();
	if (real) {
		assert.match(heard.get("Shrink the clip")![1]!, /Ubuntu 26\.04[\s\S]*\nroot\n/);
		assert.equal(fs.readFileSync(path.join(tempHome, ".exxperts rooms", "Office", "clip-small.txt"), "utf8"), "made there\n", "and its file is in the room's own folder");
	}
	await after.locator(".learned-line-head").click();
	await place.getByText("Its own computer", { exact: true }).waitFor();
	await shot("7-has-one");
	await page.reload();
	await page.getByRole("main").getByText("Your clip is ready to mail").waitFor();
	await after.getByText("This room has a small computer of its own now.").waitFor();
	assert.equal(choiceOf(harbour), false, "the other room stays as it was");
	row(`where another room has one there is nothing to download, and the room goes on at once${real ? ", its next command as root in Ubuntu, its file in the room's folder" : ""}`);

	// ── It has one: it isn't offered the question any more ──
	await say("Hello again.");
	await page.getByRole("main").getByText("Hello.", { exact: true }).last().waitFor();
	assert.deepEqual(broken, []);
	console.log("ask for computer ui smoke passed");
} catch (error) {
	console.error(output.join("").split("\n").filter((line) => !/"level":30/.test(line)).join("\n").slice(-3000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	(model.server as { closeAllConnections?: () => void }).closeAllConnections?.();
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
