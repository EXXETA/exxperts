// Smoke for the better listening model (apps/web-server/src/voice-better.ts):
// who is offered it, its download with the engine that runs it, and that a
// person is still heard when it breaks off, is too slow or doesn't start.
//
// The engine and the model are stand-ins from a server of this smoke's own;
// how well the real ones hear can only be tried on a Mac with an Apple chip.
// The part that listens needs the usual models on this machine (Settings,
// Voice) and says so when it is skipped.
//
// Run: npm run smokes -- voice-better   (or tsx this file)

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const realModelsRoot = path.join(os.homedir(), ".exxperts", "app", "voice", "models");
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-voice-better-"));
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
// The tar Windows brings, also where Git's stands first: that one takes "C:" for another computer.
if (process.platform === "win32") process.env.PATH = `${path.join(process.env.SystemRoot || "C:\\Windows", "System32")};${process.env.PATH}`;

const { BETTER_LISTENING: better, betterListeningFits } = await import("../src/voice-better.js");
const voice = await import("../src/voice.js");
const { modelsProcess, endModels } = await import("../src/voice-models.js");
const models = path.join(tempHome, ".exxperts", "app", "voice", "models");

const here = { platform: process.platform, arch: process.arch };
const pretend = (platform: string, arch: string) => {
	Object.defineProperty(process, "platform", { value: platform });
	Object.defineProperty(process, "arch", { value: arch });
};
const row = async () => (await voice.voiceSettingsPayload()).models.find((model) => model.id === better.id) as { installed: boolean; bytes: number; trouble?: string | null } | undefined;
const until = async (what: () => boolean, message: string) => {
	for (let i = 0; i < 400; i++) { if (what()) return; await new Promise((resolve) => setTimeout(resolve, 25)); }
	throw new Error(message);
};

try {
	// This system's own speech engine is loaded before the smoke says it runs on another one.
	const { engine } = await voice.voiceSettingsPayload();

	// Pinned: one address, one digest and one size for each file.
	const files = [better, ...better.engine!];
	assert(files.every((file) => /^[0-9a-f]{64}$/.test(file.sha256) && file.bytes > 0), "every file has its digest and size");
	assert(/\/resolve\/[0-9a-f]{40}\//.test(better.url), "the model comes from one revision, not from a branch");
	assert(better.engine!.every((file) => file.url.startsWith(`https://registry.npmjs.org/${file.name}/-/`) && /-\d+\.\d+\.\d+\.tgz$/.test(file.url)), "the engine comes from npm in exact versions");

	// Offered to Macs with an Apple chip alone. Elsewhere its id isn't known, so nothing can fetch it.
	assert(betterListeningFits("darwin", "arm64") && !betterListeningFits("darwin", "x64") && !betterListeningFits("win32", "arm64") && !betterListeningFits("linux", "arm64"), "only an Apple chip fits");
	for (const [platform, arch] of [["darwin", "x64"], ["win32", "x64"], ["linux", "x64"]]) {
		pretend(platform, arch);
		assert(!(await row()) && voice.findVoiceModel(better.id) === null, `${platform} ${arch} isn't offered it`);
	}
	pretend("darwin", "arm64");
	assert((await row())?.installed === false && voice.findVoiceModel(better.id) === better, "a Mac with an Apple chip is");
	assert(better.kind !== "speech-in", "and what fetches the usual listening leaves it alone");

	// The stand-ins. The engine does what the file "how" in the model's folder says.
	const packed = path.join(tempHome, "pack");
	const archives = new Map<string, Buffer>();
	for (const { name } of better.engine!) {
		const at = path.join(packed, "package");
		fs.rmSync(at, { recursive: true, force: true });
		fs.mkdirSync(path.join(at, "dist"), { recursive: true });
		fs.writeFileSync(path.join(at, "package.json"), JSON.stringify({ name, version: "0.0.0", type: "module" }));
		if (name === "transcribe-cpp") fs.writeFileSync(path.join(at, "dist", "index.js"), `
import fs from "node:fs";
import path from "node:path";
let runs = 0;
let busy = false;
export const TranscribeModel = { async load(file, options) {
	const how = () => { try { return fs.readFileSync(path.join(path.dirname(file), "how"), "utf8"); } catch { return ""; } };
	if (options.backend !== "metal") throw new Error("not on the graphics chip");
	if (how() === "no start") throw new Error("no such chip");
	return { dispose() {}, createSession: () => ({ dispose() {}, async run() {
		if (busy) throw new Error("busy");
		busy = true;
		await new Promise((resolve) => setTimeout(resolve, how() === "slow" ? 400 : 5));
		busy = false;
		if (++runs > 2 && how() === "crash") process.exit(1);
		return { text: " heard by the better one " };
	} }) };
} };
`);
		assert(spawnSync("tar", ["-czf", "one.tgz", "package"], { cwd: packed }).status === 0, "the stand-in is packed");
		archives.set(`/${name}`, fs.readFileSync(path.join(packed, "one.tgz")));
	}
	archives.set("/model", crypto.randomBytes(300_000));
	let stuck = false;
	const asked: string[] = [];
	const server = http.createServer((req, res) => {
		asked.push(req.url!);
		const body = archives.get(req.url!)!;
		res.writeHead(200);
		if (stuck && req.url === "/model") res.write(body.subarray(0, 100_000));
		else res.end(body);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const pin = (file: { url: string; sha256: string; bytes: number }, at: string) => {
		const bytes = archives.get(at)!;
		Object.assign(file, { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${at}`, bytes: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex") });
	};
	for (const file of better.engine!) pin(file, `/${file.name}`);
	pin(better, "/model");
	const all = [...archives.values()].reduce((sum, bytes) => sum + bytes.length, 0);
	const settled = (state: { running: boolean }) => until(() => !state.running, "the download ends");

	// Cancelled halfway, nothing of it stays.
	stuck = true;
	const cancelled = voice.startVoiceModelDownload(better);
	await until(() => cancelled.receivedBytes > all - 250_000, "it gets as far as the model");
	voice.stopVoiceModelDownload(better);
	await settled(cancelled);
	assert(cancelled.phase === "idle" && cancelled.message === null && fs.readdirSync(models).length === 0, `cancelled leaves nothing, got ${JSON.stringify([cancelled, fs.readdirSync(models)])}`);
	stuck = false;

	// An engine that isn't the known one is never unpacked, and the model isn't even asked for.
	const right = better.engine![1].sha256;
	better.engine![1].sha256 = "0".repeat(64);
	asked.length = 0;
	const wrong = voice.startVoiceModelDownload(better);
	await settled(wrong);
	assert(wrong.phase === "error" && /checksum/.test(wrong.message ?? "") && !asked.includes("/model") && !voice.isVoiceModelInstalled(better), `another engine is refused, got ${JSON.stringify([wrong, asked])}`);
	assert(fs.readdirSync(models).length === 0, "and gone");
	better.engine![1].sha256 = right;

	const fetched = voice.startVoiceModelDownload(better);
	await settled(fetched);
	const folder = path.join(models, better.dir);
	assert(fetched.phase === "ready" && fetched.receivedBytes === all && voice.isVoiceModelInstalled(better), `it arrives whole, got ${JSON.stringify(fetched)}`);
	assert(better.engine!.every(({ name }) => fs.existsSync(path.join(folder, "engine", "node_modules", ...name.split("/"), "package.json"))), "with its engine, each package where the others look for it");
	assert((await row())?.bytes === all && (await row())?.trouble === null, "and Settings shows it with its whole size");

	// A person speaks, and is heard whatever becomes of it.
	const usual = voice.VOICE_MODELS;
	if (!usual.every((model) => fs.existsSync(path.join(realModelsRoot, model.dir, model.files[0]))) || !engine.available) {
		console.log("voice-better-smoke: listening skipped (the usual models aren't downloaded in Settings, Voice)");
	} else {
		for (const model of usual) fs.symlinkSync(path.join(realModelsRoot, model.dir), path.join(models, model.dir), "junction");
		const { wav } = await voice.synthesizeSpeech("The garden is green in the morning.", { language: "en", speaker: 3 });
		const source = voice.samplesFromPcm16(wav.subarray(44));
		const ratio = wav.readUInt32LE(24) / 16_000;
		const sound = new Float32Array(Math.floor(source.length / ratio) + 48_000);
		for (let i = 0; i < sound.length - 48_000; i++) sound[i] = source[Math.floor(i * ratio)];
		/** Says the sentence into a new microphone and gives what was written down. */
		const say = async (): Promise<string> => {
			const events: { type: string; text?: string }[] = [];
			const listener = await voice.createListener("dictation" as never, (event) => events.push(event as never), (error) => { throw error; });
			for (let at = 0; at < sound.length; at += 640) {
				listener.push(sound.slice(at, at + 640));
				await new Promise((resolve) => setTimeout(resolve, 4));
			}
			await until(() => events.some((event) => /garden|better one/i.test(event.text ?? "")), `the sentence is written down, got ${JSON.stringify(events)}`);
			await new Promise((resolve) => setTimeout(resolve, 400));
			listener.release();
			return events.map((event) => event.text ?? "").filter(Boolean).at(-1)!;
		};
		const how = (what: string) => {
			voice.deleteVoiceModel(better);
			fs.cpSync(kept, folder, { recursive: true });
			fs.writeFileSync(path.join(folder, "how"), what);
		};
		const kept = path.join(tempHome, "kept");
		fs.cpSync(folder, kept, { recursive: true });

		assert(/heard by the better one/i.test(await say()), "where it is, it listens");
		assert((await row())?.trouble === null, "without a word of trouble");

		how("crash");
		assert(/garden is green/i.test(await say()), "when it breaks off, the usual one hears the same sentence");
		assert((await row())?.trouble === "failed", "and Settings says so");
		const after = modelsProcess();
		assert(/garden is green/i.test(await say()) && modelsProcess() === after, "it isn't tried again and again");

		how("slow");
		assert((await row())?.trouble === null, "fetched anew, it gets another chance");
		assert(/garden is green/i.test(await say()) && (await row())?.trouble === "slow", "too slow to keep up, it leaves the listening to the usual one");

		how("no start");
		assert(/garden is green/i.test(await say()) && (await row())?.trouble === "failed", "and so it does where it can't start");

		pretend(here.platform, here.arch);
		if (!betterListeningFits()) assert(/garden is green/i.test(await say()), "a folder brought over from a Mac isn't used elsewhere");
		pretend("darwin", "arm64");
	}

	voice.deleteVoiceModel(better);
	assert(!fs.existsSync(folder) && !(await row())?.installed, "deleted, it is gone");
	server.closeAllConnections();
	await new Promise<void>((resolve) => server.close(() => resolve()));
	console.log("voice-better-smoke OK");
} finally {
	pretend(here.platform, here.arch);
	endModels();
	fs.rmSync(tempHome, { recursive: true, force: true });
}
