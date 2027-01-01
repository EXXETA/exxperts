// A room's website sign-ins over a key store that comes and goes: locked, unlocked, silent, without the key, none at all,
// with the app started again in between, or ended before the browser closed. The clock is played.
//
//   npx tsx scripts/fuzz/fuzz-sign-ins.ts [seed] [seconds]
//
// What counts as a find: a sign-in gone that nobody signed out of, one that is back after its sign-out, an older one in
// place of a newer, a sign-in readable on the disk once it was locked, and an error thrown.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";
import { seeded } from "./fuzz-random.js";

const [seed = "1", seconds = "20"] = process.argv.slice(2);
const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-fuzz-sign-ins-"));
process.env.HOME = process.env.USERPROFILE = home;
delete process.env.EXXPERTS_KEY_STORE;
const rooms = process.env.EXXETA_PERSISTENT_AGENTS_ROOT = path.join(home, "rooms");
process.once("exit", () => fs.rmSync(home, { recursive: true, force: true }));
const { keepSignIns, lockOlderSignIns, playKeyStore, readSignIns, signInsClosed } = await import("../../src/room-browser/sign-ins.js");
const { playedKeyStore } = await import("../played-key-store.js");
console.warn = () => {};
const now = Date.now.bind(Date), clock = performance.now.bind(performance), began = clock();
mock.timers.enable({ apis: ["setTimeout", "Date"], now: now() });

const finds: string[] = [];
const SITES = ["corner.example", "market.example", "post.example", "shop.co.uk"];
let rounds = 0, steps = 0;
for (; clock() - began < Number(seconds) * 1_000 && finds.length < 6; rounds++) {
	const random = seeded(`${seed}/${rounds}`), room = `room-${rounds}`, story: string[] = [];
	const file = path.join(rooms, room, "browser", "sign-ins.json");
	fs.rmSync(rooms, { recursive: true, force: true });
	fs.rmSync(path.join(home, ".exxperts"), { recursive: true, force: true });
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const store = playedKeyStore();
	let there = random.chance(0.85), wasLocked = false;
	store.odd = () => (there ? undefined : { code: 1, out: "" });
	playKeyStore(store.options);
	/** What each site may read as: the values that are right, "" for signed out. */
	const right = new Map(SITES.map((site) => [site, new Set([""])]));
	let browser: { state: Map<string, string>; meanwhile?: Set<string> } | null = null;
	let value = 0;
	const cookies = (state: ReadonlyMap<string, string>) => ({ cookies: [...state].map(([site, kept]) => ({ name: "session", domain: site, path: "/", value: kept, expires: -1 })), origins: [...state].map(([site, kept]) => ({ origin: `https://${site}`, localStorage: [{ name: "who", value: kept }] })) });
	const valuesOf = (kept: unknown): Map<string, string> => new Map(((kept as { cookies?: Array<{ domain: string; value: string }> })?.cookies ?? []).map((cookie) => [cookie.domain, cookie.value]));
	const say = (words: string) => { finds.push(`round ${rounds}: ${words}\n   ${story.join(" > ")}`); };
	const keep = async () => {
		if (!browser) return;
		await keepSignIns(room, cookies(browser.state) as never, browser.meanwhile);
		const closed = signInsClosed(room);
		if (browser.meanwhile && !closed) {
			// Put together with what lay there: the browser goes on without the rest, which stands in the file.
			for (const site of browser.meanwhile) right.set(site, new Set([browser.state.get(site) ?? ""]));
		} else if (browser.meanwhile) for (const site of browser.meanwhile) right.set(site, new Set(["", browser.state.get(site) ?? ""]));
		// Without its key a file is neither written open nor over: what is new then costs a sign-in, and the tab says so.
		else for (const site of SITES) right.set(site, new Set([browser.state.get(site) ?? "", ...(closed ? [""] : [])]));
	};
	try {
		for (let left = 6 + random.int(26); left > 0; left--) {
			steps++;
			const what = random.pick(["open", "open", "sign in", "sign in", "sign out", "keep", "close", "close", "crash", "start again", "key store", "key store", "lock", "later", "key gone", "older ones"]);
			if (what === "open" && !browser) {
				const kept = await readSignIns(room);
				story.push(`opens (${kept === "closed" ? "closed" : [...valuesOf(kept)].map((each) => each.join("=")).join(" ") || "nothing"})`);
				if (kept !== "closed") for (const site of SITES) {
					const found = valuesOf(kept).get(site) ?? "";
					if (!right.get(site)!.has(found)) say(`${site} reads "${found}", not ${[...right.get(site)!].map((each) => `"${each}"`).join(" or ")}`);
					right.set(site, new Set([found]));
				}
				browser = { state: kept === "closed" ? new Map() : valuesOf(kept), ...(kept === "closed" ? { meanwhile: new Set<string>() } : {}) };
			} else if ((what === "sign in" || what === "sign out") && browser) {
				const site = random.pick(SITES);
				if (what === "sign in") browser.state.set(site, `s${++value}`); else browser.state.delete(site);
				browser.meanwhile?.add(site);
				story.push(`${what} ${site}${what === "sign in" ? ` s${value}` : ""}`);
			} else if (what === "keep" && browser) { story.push("keeps"); await keep(); }
			else if (what === "close" && browser) { story.push("closes"); await keep(); browser = null; }
			else if (what === "crash") { story.push("ended"); browser = null; playKeyStore(store.options); store.locked = false; }
			else if (what === "start again" && !browser) { story.push("starts again"); playKeyStore(store.options); }
			else if (what === "key store") { there = !there; story.push(there ? "key store there" : "key store silent"); }
			else if (what === "lock") { store.locked = !store.locked; story.push(store.locked ? "locked" : "unlocked"); }
			else if (what === "later") { mock.timers.tick(61_000); story.push("a minute later"); }
			else if (what === "older ones") { story.push("locks older ones"); await lockOlderSignIns((id) => id === room && browser !== null); }
			else if (what === "key gone" && random.chance(0.15)) {
				// Its files open at no time again: what they held is signed out.
				story.push("the key is gone");
				store.kept.clear();
				for (const site of SITES) right.get(site)!.add("");
				if (browser) browser.meanwhile = undefined;
				playKeyStore(store.options);
				browser = null;
			}
			const disk = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
			if (disk.includes("\"locked\"")) wasLocked = true;
			else if (wasLocked && disk) say("the sign-ins lie open on the disk after they were locked");
		}
	} catch (error) { say(`thrown: ${(error as Error).stack}`); }
}
console.log(`seed ${seed}: ${rounds} rooms, ${steps} steps, ${finds.length} finds`);
for (const each of finds) console.log("FIND", each.slice(0, 1_800));
process.exit(finds.length ? 1 : 0);
