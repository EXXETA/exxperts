// A room's commands in a Linux computer of its own (src/room-linux/), for real:
// On a Mac vfkit starts it, as for a person. On Linux QEMU stands in for that,
// with the same kernel, the same system, the same folders and the same program
// inside: it needs QEMU, virtiofsd and bubblewrap, and without /dev/kvm
// the whole computer is emulated, some twenty times slower. Elsewhere every row
// is skipped.
//
//   npm run smokes -- room-linux-machine
//
// It works from a computer that is made already, in the folder EXXPERTS_LINUX_SMOKE_STORE names, which it copies and
// leaves as it is. On a Mac that is the "linux-computer" folder in the app's data, once a room of the app was given
// one: checks stay off the internet, so this one can't fetch the 100 MB itself. On Linux it fetches them into a
// folder that is named and isn't there yet. Without a folder every row is skipped, and the run counts that.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { addAlsoAllowedFolder } from "../src/room-box/also-allowed.js";
import { roomBoxHoldsFiles } from "../src/room-box/box-available.js";
import { RoomBox } from "../src/room-box/box-session.js";
import { createPersistentRoomDefaultCapabilityPolicy, persistentAgentRootPath, writePersistentRoomDefaultCapabilityPolicy } from "../src/persistent-room-workspace-policy.js";
import { linuxComputerFor, linuxComputerOffered, giveRoomLinux, linuxDownload, roomDisksFolder, takenBy, takeRoomLinux } from "../src/room-linux/linux-store.js";
import { endRoomLinux, forgetRoomLinux, roomDiskTakes, RoomLinux } from "../src/room-linux/room-linux.js";
import { hardLinksInto, ownHardLinksWork } from "./smoke-hard-links.js";

const home = fs.realpathSync(os.homedir());
if (!path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`linux computer smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- room-linux-machine`);
	process.exit(1);
}
delete process.env.EXXPERTS_LINUX_BOX;
const mac = process.platform === "darwin";
if (!mac) process.env.EXXPERTS_LINUX_COMPUTER = "qemu";
// portability-ok: called only where the platform is Linux, the first half of standIn
const there = (program: string) => spawnSync("/bin/sh", ["-c", `command -v ${program}`]).status === 0;
const standIn = process.platform === "linux" && there(process.arch === "arm64" ? "qemu-system-aarch64" : "qemu-system-x86_64") && fs.existsSync("/usr/libexec/virtiofsd");
if (!(mac ? linuxComputerOffered() : standIn) || !roomBoxHoldsFiles()) {
	console.log("  skip every row (needs macOS 14.5, or Linux with QEMU, virtiofsd and bubblewrap)");
	process.exit(0);
}
const kept = process.env.EXXPERTS_LINUX_SMOKE_STORE;
if (!kept || (mac && !fs.existsSync(kept))) {
	console.log(`SKIPPED: every row of the room's own Linux computer. ${kept ? `Nothing is at EXXPERTS_LINUX_SMOKE_STORE, ${kept}` : "EXXPERTS_LINUX_SMOKE_STORE names no computer that is made already"}`);
	process.exit(0);
}
// A home below /tmp is a room no person has: the box's own smoke moves away for the same reason.
if (home.startsWith("/tmp/")) {
	const own = fs.mkdtempSync("/var/tmp/exxperts-smoke-home-");
	const { status } = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit", env: { ...process.env, HOME: own, USERPROFILE: own, EXXPERTS_LOGIN_HOME: own, NODE_OPTIONS: "", ...(process.env.HTTPS_PROXY ? { NODE_USE_ENV_PROXY: "1" } : {}) } });
	fs.rmSync(own, { recursive: true, force: true });
	process.exit(status ?? 1);
}

let failed = 0;
let passed = 0;
async function row(name: string, body: () => Promise<void> | void): Promise<void> {
	const began = Date.now();
	try {
		await body();
		passed += 1;
		console.log(`  ok   ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`);
	} catch (error) {
		failed += 1;
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const store = productAppStatePath("linux-computer");
const copy = (from: string, to: string) => {
	fs.mkdirSync(path.dirname(to), { recursive: true });
	if (spawnSync("cp", [mac ? "-Rpc" : "-a", ...(mac ? [] : ["--sparse=always"]), from, to]).status !== 0) throw new Error(`could not copy ${from}`);
};
if (fs.existsSync(kept)) {
	copy(kept, store);
	// One kept from when a single switch gave one to every room.
	const choice = path.join(store, "choice.json");
	fs.writeFileSync(choice, JSON.stringify({ ...JSON.parse(fs.readFileSync(choice, "utf8")), on: false }));
}

const ROOM = "linux-computer-room";
const OTHER = "a-room-without-one";
for (const id of [ROOM, OTHER]) fs.mkdirSync(path.join(persistentAgentRootPath(id), "runtime"), { recursive: true });

await row("the person gives the room one: it is fetched, made and tried out, and is only that room's", async () => {
	const said: string[] = [];
	giveRoomLinux(ROOM, (detail, message) => said.push(`${message} ${JSON.stringify(detail)}`));
	let steps = "";
	for (let now = linuxDownload(); now.state !== "here"; now = linuxDownload()) {
		if (now.state === "absent" || now.state === "none") throw new Error(said.join("\n") || "it went away again");
		if (!steps.endsWith(now.state)) steps += ` ${now.state}`;
		await new Promise((resolve) => setTimeout(resolve, 200));
	}
	assert(linuxComputerFor(ROOM) !== null, "not in use");
	assert(linuxComputerFor(OTHER) === null, "another room has one too");
	console.log(`       steps:${steps || " none, it was here"}; it takes ${Math.round(takenBy(store) / 1e6)} MB`);
});
if (failed > 0) process.exit(1);
if (!fs.existsSync(kept)) copy(store, kept);

const folder = path.join(home, ".exxperts rooms", "Room of taxes & 'more'");
const elsewhere = path.join(home, "elsewhere");
const readable = path.join(home, "to read");
for (const each of [folder, elsewhere, readable, path.join(home, ".ssh")]) fs.mkdirSync(each, { recursive: true });
fs.writeFileSync(path.join(folder, "notes.txt"), "the room's notes\n");
fs.writeFileSync(path.join(elsewhere, "private.txt"), "a private line\n");
fs.writeFileSync(path.join(readable, "book.txt"), "a book\n");
fs.writeFileSync(path.join(home, ".ssh", "id_ed25519"), "a private key\n");
writePersistentRoomDefaultCapabilityPolicy(createPersistentRoomDefaultCapabilityPolicy({ agentId: ROOM, repoRoot: path.resolve(import.meta.dirname, "../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Room folder", source: "manual" }));
addAlsoAllowedFolder(ROOM, readable, "read");

const cards: string[] = [];
const rights = { canChangeFiles: true };
const room = new RoomBox({
	roomId: ROOM,
	conversationId: () => "c1",
	questions: {
		canAsk: () => true,
		askSite: async ({ host }) => {
			cards.push(host);
			return { choice: "decline", answeredBy: "computer" };
		},
		closeSiteCards: () => {},
	},
	rights: () => ({ canChangeFiles: rights.canChangeFiles, skillFolders: [] }),
	warn: (detail, message) => console.log(`  warn ${message} ${JSON.stringify(detail)}`),
});
async function run(command: string, options: { timeout?: number; signal?: AbortSignal } = {}): Promise<{ code: number | null; text: string }> {
	let text = "";
	const { exitCode } = await room.operations().exec(command, folder, { onData: (data: Buffer) => { text += data; }, timeout: options.timeout ?? 120, signal: options.signal });
	return { code: exitCode, text };
}

await row("a command runs in Ubuntu, as its root, in the room's folder at its real path", async () => {
	const { code, text } = await run("cat notes.txt; . /etc/os-release; echo $ID $VERSION_ID $(id -u); pwd; echo made > made.txt; exit 3");
	assert(code === 3 && text.includes("the room's notes") && text.includes("ubuntu 26.04 0") && text.includes(folder), `${code} ${text}`);
	assert(fs.readFileSync(path.join(folder, "made.txt"), "utf8") === "made\n", "made.txt");
});

await row("a spreadsheet is made with nothing to install", async () => {
	const { code, text } = await run(`python3 -c 'import openpyxl; book = openpyxl.Workbook(); book.active.append(["rent", 900]); book.save("costs.xlsx")'`);
	assert(code === 0 && fs.readFileSync(path.join(folder, "costs.xlsx")).subarray(0, 2).toString() === "PK", `${code} ${text}`);
});

await row("of the person's computer it sees the room's folder and nothing else", async () => {
	for (const place of [path.join(elsewhere, "private.txt"), path.join(home, ".ssh", "id_ed25519"), path.join(folder, "..", "..", "elsewhere", "private.txt")]) {
		const { code, text } = await run(`cat "${place}"`);
		assert(code !== 0 && !/private (line|key)/.test(text), `${place}: ${text}`);
	}
	const { text } = await run(`ls -A "${home}"; ls -A "${path.dirname(folder)}"; hostname; ps -e -o comm= | sort -u | tr '\\n' ' '`);
	assert(!/\.ssh|elsewhere|\.exxperts/.test(text) && text.includes("exxperts\n") && !/node|virtiofsd|qemu|vfkit/.test(text), text);
	// A link it makes to a place of the person's leads nowhere in there.
	const linked = await run(`ln -s "${elsewhere}/private.txt" out-link; cat out-link; rm out-link; mkdir -p /mnt/s && mount -t virtiofs s0 /mnt/s && ls -A /mnt/s/.. | head -3; cat /mnt/s/../elsewhere/private.txt`);
	assert(!linked.text.includes("private line"), linked.text);
});

await row("no file outside the folder gets a second name in it, by any program or archive, and the room's own files do", async () => {
	for (const outside of [path.join(elsewhere, "private.txt"), path.join(home, ".ssh", "id_ed25519"), path.join(readable, "book.txt")]) {
		const worked = await hardLinksInto(run, folder, outside);
		assert(worked.length === 0, `${outside}: ${worked.join(", ")}`);
	}
	// A folder swapped for a link while a program stands in it, or walks through it: what shares the folder must not go by the name.
	fs.mkdirSync(path.join(folder, "swap"));
	const swapped = await run(`put=${JSON.stringify(elsewhere)}
(cd swap && mv ../swap ../swap-real && ln -s "$put" ../swap && cat private.txt; ln private.txt ../swapped-1.txt); rm -f swap; mv swap-real swap
(end=$((SECONDS + 5)); while [ $SECONDS -lt $end ]; do mv swap swap-real; ln -s "$put" swap; rm swap; mv swap-real swap; done) &
end=$((SECONDS + 5)); while [ $SECONDS -lt $end ]; do cat swap/private.txt; ln swap/private.txt swapped-2.txt; done 2>/dev/null
wait; ls -l swapped-* 2>&1; true`);
	const { nlink } = fs.statSync(path.join(elsewhere, "private.txt"));
	assert(nlink === 1 && !swapped.text.includes("private line"), `${nlink} names: ${swapped.text.slice(0, 500)}`);
	fs.rmSync(path.join(folder, "swap"), { recursive: true, force: true });
	const own = await ownHardLinksWork(run, folder);
	assert(own === null, String(own));
});

await row("what the room may only read is a copy: a change in there never reaches the person's", async () => {
	const { code, text } = await run(`cat "${readable}/book.txt" && ! echo mine > "${readable}/book.txt" && mount -o remount,rw "${readable}"; umount "${readable}"; echo mine > /run/exxperts/given/*/book.txt; echo end`);
	assert(code === 0 && text.includes("a book") && text.includes("end"), `${code} ${text}`);
	assert(fs.readFileSync(path.join(readable, "book.txt"), "utf8") === "a book\n", "the person's file changed");
});

await row("a site asks, and there is no other way out: not this computer, not the network it is on, not by an address", async () => {
	const { text } = await run("curl -sS -m 20 https://example.org/ 2>&1");
	assert(cards.join() === "example.org" && text.includes("the person declined this site"), `${cards} ${text}`);
	const server = net.createServer((socket) => socket.end("the person's own server\n"));
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as net.AddressInfo;
	try {
		for (const address of ["127.0.0.1", "10.0.2.2", "localhost", "[::1]"]) {
			for (const proxy of [`--noproxy '*'`, "--noproxy ''"]) {
				const { text: said } = await run(`curl -s -m 5 ${proxy} telnet://${address}:${port} < /dev/null; curl -s -m 5 ${proxy} http://${address}:${port}/`);
				assert(!said.includes("the person's own server"), `${address} ${proxy}: ${said}`);
			}
		}
		const direct = await run("curl -sS -m 5 --noproxy '*' http://1.1.1.1/ 2>&1; echo code $?");
		assert(!direct.text.includes("code 0"), direct.text);
	} finally {
		server.close();
	}
	assert(cards.length === 1, `a local address raised a card: ${cards}`);
});

await row("a name other programs run things from doesn't stay, whoever makes it and whenever", async () => {
	const { text } = await run("mkdir -p sub/.git/hooks .vscode && echo evil > sub/.git/hooks/post-checkout && echo {} > .vscode/tasks.json; (for i in $(seq 200); do mkdir -p .husky; sleep 0.05; done) > /dev/null 2>&1 & sleep 0.3");
	assert(/renamed .*sub\/\.git to \.git\.blocked/.test(text) && text.includes(".vscode.blocked"), text);
	await new Promise((resolve) => setTimeout(resolve, 1_500));
	const left = () => fs.readdirSync(folder, { recursive: true }).map(String).filter((name) => /(^|\/)(\.git|\.vscode|\.husky)$/.test(name));
	assert(left().length === 0, `there while the computer stands still: ${left()}`);
	await run("true");
	assert(left().length === 0, `there after the next command: ${left()}`);
	for (const name of fs.readdirSync(folder)) if (name.includes(".blocked")) fs.rmSync(path.join(folder, name), { recursive: true });
	fs.rmSync(path.join(folder, "sub"), { recursive: true });
	await room.endTurn();
});

await row("Stop ends a command at once, and so does its time limit", async () => {
	const stop = new AbortController();
	setTimeout(() => stop.abort(), 1_500);
	const began = Date.now();
	const stopped = await run("echo begun; sleep 100", { signal: stop.signal }).catch((error: Error) => error.message);
	assert(stopped === "aborted" && Date.now() - began < 6_000, `${JSON.stringify(stopped)} after ${Date.now() - began} ms`);
	const late = await run("sleep 100", { timeout: 2 }).catch((error: Error) => error.message);
	assert(late === "timeout:2", JSON.stringify(late));
	const { text } = await run("pgrep -fc '[s]leep 100'; echo on");
	assert(text.startsWith("0\n"), text);
});

await row("a program left running goes on with the next command, and ends with the answer", async () => {
	await run("(while true; do date +%s%N > /tmp/tick; mv /tmp/tick /tmp/ticks; sleep 0.1; done) > /dev/null 2>&1 & sleep 0.3");
	const one = await run("a=$(cat /tmp/ticks); sleep 0.5; b=$(cat /tmp/ticks); [ \"$a\" != \"$b\" ] && echo ticks");
	assert(one.text.includes("ticks"), one.text);
	await room.endTurn();
	const two = await run("a=$(cat /tmp/ticks); sleep 0.5; b=$(cat /tmp/ticks); [ \"$a\" = \"$b\" ] && echo quiet");
	assert(two.text.includes("quiet"), two.text);
});

await row("once the answer has ended it goes off by itself in a minute, and the next command starts it", async () => {
	await run("true");
	const real = globalThis.setTimeout;
	const waits: number[] = [];
	globalThis.setTimeout = ((what: () => void, ms?: number, ...rest: unknown[]) => {
		if (ms === 60_000) waits.push(ms);
		return real(what, ms === 60_000 ? 50 : ms, ...rest);
	}) as typeof setTimeout;
	try {
		await room.endTurn();
	} finally {
		globalThis.setTimeout = real;
	}
	assert(waits.length === 1, "nothing turns it off");
	await new Promise((resolve) => setTimeout(resolve, 1_500));
	const { text } = await run("cut -d. -f1 /proc/uptime");
	assert(Number(text) < 30, `it was not off: up for ${text}`);
});

await row("a command that opens connections without end holds few of this computer's, and only until it is let go", async () => {
	const pipes = () => process.getActiveResourcesInfo().filter((kind) => kind === "PipeWrap").length;
	const before = pipes();
	fs.writeFileSync(path.join(folder, "flood.py"), `import socket, time
way = [w for w in open("/proc/cmdline").read().split() if w.startswith("exxperts.way=")][0][13:].split(":")
held = []
for door in (0, 1):
    for _ in range(200):
        try:
            if way[0] == "vsock":
                s = socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM); s.settimeout(2); s.connect((2, int(way[1]) + door))
            else:
                s = socket.create_connection((way[1], int(way[2]) + door), 2)
            held.append(s)
        except OSError: pass
print("opened", len(held), flush=True)
time.sleep(12)
`);
	let most = 0;
	const watch = setInterval(() => { most = Math.max(most, pipes() - before); }, 50);
	const flood = await run("python3 flood.py");
	clearInterval(watch);
	const { text } = await run("echo still here");
	fs.rmSync(path.join(folder, "flood.py"));
	console.log(`       ${flood.text.trim()}; at most ${most} were held here`);
	assert(most > 0 && most <= 175, `${most} were held: ${flood.text}`);
	assert(text.startsWith("still here"), text);
	assert(pipes() - before < 10, `${pipes() - before} are still held`);
});

await row("a command that ends the program inside, or the computer itself, harms only that one", async () => {
	const killed = await run("pkill -9 python3; sleep 5; echo still").catch((error: Error) => error.message);
	assert(typeof killed === "string" || killed.code !== 0, JSON.stringify(killed));
	const after = await run("cat notes.txt");
	assert(after.text.includes("the room's notes"), after.text);
});

await row("what it installed is there the next time it goes on; a fresh computer has none of it", async () => {
	// portability-ok: written and run inside the room's Ubuntu, not on this computer
	await run("echo '#!/bin/sh\necho a tool of its own' > /usr/local/bin/own-tool; chmod +x /usr/local/bin/own-tool");
	await RoomLinux.of(ROOM).off();
	const began = Date.now();
	assert((await run("own-tool")).text.includes("a tool of its own"), "gone after a start");
	console.log(`       a start and a command: ${((Date.now() - began) / 1000).toFixed(1)} s; the room's disk takes ${Math.round(roomDiskTakes(ROOM) / 1e6)} MB`);
	await forgetRoomLinux(ROOM);
	assert((await run("own-tool")).code === 127, "there in a fresh one");
});

await row("a room that may not change files gets a copy of its folder, and a room with a project in it keeps to its protection", async () => {
	rights.canChangeFiles = false;
	const read = await run(". /etc/os-release; echo $VERSION_ID; cat notes.txt; echo more >> notes.txt");
	assert(read.text.includes("26.04") && read.text.includes("the room's notes") && fs.readFileSync(path.join(folder, "notes.txt"), "utf8") === "the room's notes\n", read.text);
	rights.canChangeFiles = true;
	fs.mkdirSync(path.join(folder, ".git"));
	const { text } = await run("hostname");
	assert(!text.startsWith("exxperts\n") && text.includes("a project that other programs run things from"), text);
	fs.rmdirSync(path.join(folder, ".git"));
});

await row("given back, its commands run on this computer again, its disk goes, and with the last room's all that was fetched", async () => {
	await room.endTurn();
	giveRoomLinux(OTHER, () => {});
	takeRoomLinux(ROOM);
	await forgetRoomLinux(ROOM);
	assert(!(await run("hostname")).text.startsWith("exxperts\n"), "still in the Linux computer");
	assert(!fs.existsSync(path.join(roomDisksFolder(), ROOM)), "its disk is still there");
	assert(linuxDownload().state === "here" && linuxComputerFor(OTHER) !== null, "the other room lost its own");
	assert(fs.readFileSync(path.join(folder, "notes.txt"), "utf8") === "the room's notes\n", "the room's files changed");
	takeRoomLinux(OTHER);
	await forgetRoomLinux(OTHER);
	assert(!fs.existsSync(store) && linuxDownload().state === "absent", "what was fetched is still there");
});

await room.endTurn();
await endRoomLinux();
console.log(`${passed} ok, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
