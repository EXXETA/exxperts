// A home whose rooms were made by 0.17, started with this version and ended (kill -9) at a random moment of the first
// start, a few times over, then left to finish. Its notes, chat and settings must come out as they do without any kill.
//
//   npx tsx scripts/fuzz/fuzz-update.ts [seed] [seconds]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { askRoom } from "./fuzz-chats.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer, type FuzzServer } from "./fuzz-home.js";
import { startFuzzModel } from "./fuzz-model.js";
import { seeded } from "./fuzz-random.js";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const ROOMS = 6;

/** The made home with nothing but rooms as 0.17 left them (scripts/fixtures, written by that version's own code). */
function oldHome(made: string, to: string, modelPort: number): string {
	const home = copyFuzzHome(made, to, modelPort), root = path.join(home, ".exxperts", "app", "personalized-agents");
	fs.rmSync(root, { recursive: true, force: true });
	const files = JSON.parse(gunzipSync(fs.readFileSync(new URL("../fixtures/room-from-0.17.0.json.gz", import.meta.url))).toString("utf-8")) as Record<string, string>;
	for (let which = 0; which < ROOMS; which += 1) {
		const id = `boat-house-${which}`;
		for (const [name, text] of Object.entries(files)) {
			fs.mkdirSync(path.dirname(path.join(root, id, name)), { recursive: true });
			fs.writeFileSync(path.join(root, id, name), text.replaceAll("\"boat-house\"", `"${id}"`).replace("Persistent agent id: boat-house", `Persistent agent id: ${id}`));
		}
	}
	return home;
}

/** What a person sees of each room, without times and ids that differ from start to start. */
async function seen(server: FuzzServer): Promise<string[]> {
	return Promise.all(Array.from({ length: ROOMS }, async (_, which) => {
		const at = `/api/persistent-agents/boat-house-${which}`;
		const read = async (route: string) => { const { status, text } = await server.ask("GET", `${at}${route}`); return status === 200 ? JSON.parse(text) as Record<string, any> : { status, text: text.slice(0, 200) } as Record<string, any>; };
		const [notes, runtime, thread, archive, status] = await Promise.all([read("/memory/entries"), read("/runtime"), read("/threads/pi_old_1"), read("/memory/archive"), read("/status")]);
		return JSON.stringify({
			notes: notes.topics?.map((topic: any) => [topic.title, topic.entries.map((entry: any) => [entry.id, entry.text, entry.pinned, entry.status, entry.origin])]) ?? notes,
			archive: archive.entries?.map((entry: any) => entry.text) ?? Object.keys(archive),
			active: runtime.activeThreadId ?? runtime.state?.activeThreadId ?? runtime.runtime?.activeThreadId ?? null,
			chat: (thread.items ?? thread.thread?.items)?.map((item: any) => [item.kind, item.text]) ?? thread,
			name: status.displayName ?? status.name ?? status.exists,
		});
	}));
}

export async function fuzzUpdate(made: string, work: string, seed: string, seconds: number, modelPort: number): Promise<{ homes: number; kills: number; finds: string[]; left: string[] }> {
	const finds: string[] = [], left = new Set<string>();
	const plain = await startFuzzServer(oldHome(made, `${work}-plain`, modelPort));
	await wait(2_500);
	const want = await seen(plain);
	if (process.env.FUZZ_STORY) console.log(want[0]);
	await plain.stop();
	if (!/"chat":\[\[/.test(want[0]!) || !/"notes":\[\[/.test(want[0]!)) finds.push(`the plain update can't be read: ${want[0]!.slice(0, 600)}`);
	const until = Date.now() + seconds * 1_000;
	let homes = 0, kills = 0;
	while (Date.now() < until && finds.length < 6) {
		const random = seeded(`${seed}/update/${homes}`);
		const home = oldHome(made, `${work}-killed`, modelPort);
		homes += 1;
		let server: FuzzServer | undefined;
		const moments: number[] = [];
		for (let times = random.pick([1, 1, 2, 3]); times > 0; times -= 1) {
			// From the app's first look at the home to a few seconds after it is ready.
			const after = 900 + random.int(4_000);
			moments.push(after);
			const starting = server ? server.start() : startFuzzServer(home, { FUZZ_STALL: "off" }).then((one) => { server = one; });
			const ended = starting.catch(() => {});
			await wait(after);
			if (server) await server.kill();
			else for (const pid of serversOf(home)) process.kill(pid, "SIGKILL");
			kills += 1;
			await ended;
		}
		if (server) await server.start(); else server = await startFuzzServer(home, { FUZZ_STALL: "off" });
		await wait(2_500);
		const now = await seen(server);
		for (const [which, one] of now.entries()) if (one !== want[which]) { finds.push(`home ${homes}, ended after ${moments.join(" and ")} ms: boat-house-${which} differs\n   without kills: ${want[which]!.slice(0, 700)}\n   with:          ${one.slice(0, 700)}`); break; }
		const wrong = await askRoom(server, "boat-house-0");
		if (wrong) finds.push(`home ${homes}, ended after ${moments.join(" and ")} ms: the room doesn't answer: ${wrong}`);
		for (const line of server.errors()) if (!/^STALL/.test(line)) finds.push(`home ${homes}: ${line.slice(0, 500)}`);
		for (const file of fs.readdirSync(path.join(home, ".exxperts"), { recursive: true }).map(String)) if (/\.tmp/.test(file)) left.add(file.replace(/\d{5,}/g, "N"));
		await server.stop();
	}
	return { homes, kills, finds, left: [...left] };
}

/** The server processes on this home, from /proc: one that is not ready yet has no handle here. */
function serversOf(home: string): number[] {
	return fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map(Number).filter((pid) => {
		if (pid === process.pid) return false;
		try { return fs.readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(`HOME=${home}`); } catch { return false; }
	});
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
	const [seed = "1", seconds = "45"] = process.argv.slice(2);
	const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
	if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
	const model = await startFuzzModel(seed, 0);
	const { homes, kills, finds, left } = await fuzzUpdate(made, path.join(os.tmpdir(), `exxperts-fuzz-update-${seed}`), seed, Number(seconds), model.port);
	console.log(`seed ${seed}: ${homes} homes from 0.17, ${kills} kills during their first starts`);
	for (const file of left.slice(0, 8)) console.log("left behind", file);
	for (const find of finds) console.log("FIND", find.slice(0, 2_400));
	model.close();
	process.exit(0);
}
