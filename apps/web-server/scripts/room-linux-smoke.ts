// The rooms' Linux computer, without starting one (room-linux-machine-smoke
// does, where a computer can): its parts come in whole or not at all, from a
// second place when the first fails, and a stopped download goes on; the memory
// disk made from them holds what the archive held; a room's folders are shared
// only when nothing in them must be kept from its commands; what a Mac is told
// has no network in it; only the app's page at the computer may turn it on; and
// the rooms' disks go with the last room that has one, never on a guess.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.realpathSync(os.homedir());
if (!path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`room linux smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- room-linux-smoke`);
	process.exit(1);
}
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);
delete process.env.EXXPERTS_LINUX_COMPUTER;

const { archiveFiles, fetchParts, firstDisk, PartsError, partsFor, sizeOf } = await import("../src/room-linux/linux-parts.js");
const { vfkitArgs } = await import("../src/room-linux/machine-starters.js");
const { dropRoomLinux, linuxPlaces } = await import("../src/room-linux/room-linux.js");
const { linuxComputerFor, linuxComputerOffered, roomDisksFolder, takeRoomLinux } = await import("../src/room-linux/linux-store.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";
// A paired device, as the tunnel's check marks one.
app.addHook("onRequest", async (req) => {
	if (req.headers["x-smoke-device"]) (req as { exxRemoteDevice?: unknown }).exxRemoteDevice = { id: "smoke-device", capability: "full" };
});
const row = (text: string) => console.log(`✓ ${text}`);
const never = new AbortController().signal;

// ── The list of parts ──
for (const arch of ["arm64", "x64"]) {
	const parts = partsFor(arch, true);
	assert.deepEqual([...new Set(parts.map((part) => part.kind))].sort(), ["kernel", "package", "starter", "system"]);
	for (const part of parts) {
		assert.match(part.sha256, /^[0-9a-f]{64}$/);
		assert.match(part.name, /^[\w.+~%-]+$/, "a part's name is a file's name in one folder");
		for (const url of part.urls) assert.ok(/^https:\/\/(github\.com|cdimage\.ubuntu\.com|archive\.ubuntu\.com|ports\.ubuntu\.com|security\.ubuntu\.com|snapshot\.ubuntu\.com)\//.test(url), url);
	}
	assert.ok(sizeOf(parts) < 125e6, `${arch} downloads ${sizeOf(parts)}`);
}
row("every part comes from the people who make it, over https, with its size and checksum, below 125 MB in all");

// ── The download ──
const whole = Buffer.from("the start of a larger file, then the part, then the rest");
const from = whole.indexOf("the part");
const good = Buffer.alloc(300_000, "exxperts");
const asked: string[] = [];
let hold: (() => void) | null = null;
const place = http.createServer((req, res) => {
	asked.push(req.url ?? "");
	const range = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? "");
	if (req.url === "/range") return range ? res.writeHead(206).end(whole.subarray(Number(range[1]), Number(range[2]) + 1)) : res.writeHead(400).end();
	if (req.url === "/no-range") return res.end(whole);
	if (req.url === "/good") return res.end(good);
	if (req.url === "/other") return res.end(Buffer.alloc(good.length, "somebody"));
	if (req.url === "/slow") {
		res.write(good.subarray(0, 1000));
		hold?.();
		return;
	}
	return res.writeHead(403).end("no");
});
await new Promise<void>((resolve) => place.listen(0, "127.0.0.1", resolve));
const at = (name: string) => `http://127.0.0.1:${(place.address() as AddressInfo).port}/${name}`;
const part = (name: string, urls: string[], bytes: Buffer, start?: number) => ({ name, kind: "package", urls: urls.map(at), ...(start === undefined ? {} : { from: start }), bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
const piece = Buffer.from("the part");
const folder = path.join(home, "parts");
let have = 0;
await fetchParts([part("a", ["range"], piece, from), part("b", ["no-range"], piece, from), part("c", ["refused", "good"], good)], folder, (now) => { have = now; }, never);
assert.equal(fs.readFileSync(path.join(folder, "a"), "utf8"), "the part");
assert.equal(fs.readFileSync(path.join(folder, "b"), "utf8"), "the part");
assert.ok(fs.readFileSync(path.join(folder, "c")).equals(good));
assert.equal(have, 2 * piece.length + good.length);
row("a piece of a larger file, and a second place where the first refuses");

const missOf = (urls: string[]) => fetchParts([part("d", urls, good)], folder, (now) => { have = now; }, never).then(() => "came in", (error) => (error instanceof PartsError ? error.why : String(error)));
assert.equal(await missOf(["other"]), "checksum");
assert.equal(await missOf(["refused"]), "blocked");
assert.equal(have, 0, "what didn't count is taken back");
assert.deepEqual(fs.readdirSync(folder).sort(), ["a", "b", "c"], "a file that isn't the one it should be was kept");
row("a file that isn't the one it should be, and a refusal, leave nothing behind and say which it was");

const stop = new AbortController();
const held = new Promise<void>((resolve) => { hold = resolve; });
const stopped = fetchParts([part("a", ["range"], piece, from), part("e", ["slow"], good)], folder, () => {}, stop.signal).then(() => "came in", () => "stopped");
await held;
stop.abort();
assert.equal(await stopped, "stopped");
asked.length = 0;
fs.writeFileSync(path.join(folder, "a"), "the pXrt");
await fetchParts([part("a", ["range"], piece, from), part("c", ["good"], good)], folder, () => {}, never);
assert.deepEqual(asked, ["/range"], "only what isn't there whole is fetched again");
place.closeAllConnections();
place.close();
row("stopped, it stops at once, and goes on later with what it has, each file checked again");

// ── The memory disk ──
if (process.platform !== "win32") {
	const tree = path.join(home, "tree");
	const deep = `usr/${"a long name ".repeat(12).trim()}`;
	fs.mkdirSync(path.join(tree, deep), { recursive: true });
	fs.writeFileSync(path.join(tree, deep, "ünder"), "far down");
	fs.writeFileSync(path.join(tree, "usr/tool"), "one program", { mode: 0o755 });
	fs.linkSync(path.join(tree, "usr/tool"), path.join(tree, "usr/its other name"));
	fs.symlinkSync("usr/tool", path.join(tree, "short"));
	const tar = path.join(home, "tree.tar");
	execFileSync("tar", ["-cf", tar, "-C", tree, "."], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
	const files = [...archiveFiles(fs.readFileSync(tar))];
	assert.equal(files.find((file) => file.name === `${deep}/ünder`)?.data.toString(), "far down");
	assert.equal(files.find((file) => file.name === "short")?.to, "usr/tool");
	const disk = firstDisk(zlib.gzipSync(fs.readFileSync(tar)), [{ name: "exxperts/packages/one.deb", mode: 0o644, data: Buffer.from("deb") }]);
	// Read back by its rules: a head of 110 letters, a name, the data, each to four bytes.
	const read: { name: string; inode: number; mode: number; data: string }[] = [];
	for (let spot = 0; ; ) {
		const field = (index: number) => Number.parseInt(disk.toString("latin1", spot + 6 + index * 8, spot + 14 + index * 8), 16);
		assert.equal(disk.toString("latin1", spot, spot + 6), "070701");
		const [inode, mode, size, nameSize] = [field(0), field(1), field(6), field(11)];
		const name = disk.toString("utf8", spot + 110, spot + 110 + nameSize - 1);
		const start = Math.ceil((spot + 110 + nameSize) / 4) * 4;
		if (name === "TRAILER!!!") break;
		read.push({ name, inode, mode, data: disk.toString("utf8", start, start + size) });
		spot = Math.ceil((start + size) / 4) * 4;
	}
	const named = (name: string) => read.find((file) => file.name === name) ?? assert.fail(`${name} is missing`);
	assert.equal(named(`${deep}/ünder`).data, "far down");
	assert.equal(named("usr/tool").inode, named("usr/its other name").inode);
	assert.equal([named("usr/tool").data, named("usr/its other name").data].join(""), "one program");
	assert.equal(named("usr/tool").mode & 0o777, 0o755);
	assert.equal(named("short").data, "usr/tool");
	assert.ok(read.indexOf(named("exxperts/packages")) < read.indexOf(named("exxperts/packages/one.deb")));
	row("the memory disk holds what the archive held: long names, links, and one file under two names once");
}

// ── What a room's commands get of this computer ──
const roomFolder = path.join(home, ".exxperts rooms", "Taxes");
const other = path.join(home, "Pictures");
for (const dir of [roomFolder, other]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(roomFolder, "notes.txt"), "notes");
const reach = { folder: roomFolder, canChangeFiles: true, alsoAllowed: [{ path: other, access: "read" as const }], skillFolders: [] };
const placesFor = (change: Partial<typeof reach>) => linuxPlaces("taxes", { ...reach, ...change });
const cannot = (change: Partial<typeof reach>): string => {
	const places = placesFor(change);
	return "cannot" in places ? places.cannot : assert.fail(`it was opened: ${JSON.stringify(places)}`);
};
const usual = placesFor({});
assert.ok("places" in usual);
assert.deepEqual(usual.places.shares, [roomFolder]);
assert.deepEqual(usual.places.given?.places.map((each) => each.at), [other]);
const reading = placesFor({ canChangeFiles: false });
assert.ok("places" in reading);
assert.deepEqual(reading.places.shares, []);
assert.deepEqual(reading.places.given?.places.map((each) => each.at), [roomFolder, other]);
row("the folder it may change is shared as it is, and what it may only read is copied");

assert.match(cannot({ folder: home }), /keys or the app's own data/);
const comma = path.join(home, ".exxperts rooms", "Taxes, 2026");
fs.mkdirSync(comma);
assert.match(cannot({ folder: comma }), /comma or a quote/);
fs.mkdirSync(path.join(roomFolder, "site", ".git"), { recursive: true });
assert.match(cannot({}), /holds a project/);
fs.rmSync(path.join(roomFolder, "site"), { recursive: true });
row("a folder that holds keys, a project's own files or a name that can't be shared keeps to the room's usual protection");

// ── What a Mac is told ──
// Its places are a Mac's own, which Windows writes with other slashes.
if (process.platform !== "win32") {
	const told = vfkitArgs({ kernel: "/k", disk: "/d", memoryMb: 1024, processors: 2, shares: [{ tag: "s0", folder: "/Users/robin/.exxperts rooms/Taxes & more" }], sockets: "/tmp/x", console: "/c", starter: "/vfkit" });
	assert.ok(!told.some((word) => word.includes("virtio-net")), "no network card");
	assert.deepEqual(told.filter((word) => word.startsWith("virtio-vsock")), ["virtio-vsock,port=1024,socketURL=/tmp/x/commands.sock,listen", "virtio-vsock,port=1025,socketURL=/tmp/x/sites.sock,listen"]);
	assert.ok(told.includes("virtio-fs,sharedDir=/Users/robin/.exxperts rooms/Taxes & more,mountTag=s0"));
	assert.ok(told.includes("unix:///tmp/x/control.sock"), "its control is no port others on this computer reach");
	row("a Mac starts it with no network card, two ways out that this app answers, and its control on a private socket");
}

// ── What a command can use up of this computer ──
if (process.platform !== "win32") {
	const { CONNECTIONS_LIMIT, openBoxProxy } = await import("../src/room-box/box-proxy.js");
	const listen = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exx-")), "s");
	const door = await openBoxProxy({ listen, ask: async () => ({ allow: false, reason: "no" }), refused: () => {} });
	const held = Array.from({ length: CONNECTIONS_LIMIT + 60 }, () => net.connect(listen).on("error", () => {}));
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.equal(held.filter((socket) => !socket.destroyed && !socket.closed && socket.readyState === "open").length, CONNECTIONS_LIMIT);
	await door.close();
	row("the way out to websites holds no more connections than it should, however many a command opens");
}

// ── A carrier that never says that a side has closed ──
if (process.platform !== "win32") {
	const { openToldDoor, WEBSITES_AT_ONCE } = await import("../src/room-linux/told-closes.js");
	const sockets = fs.mkdtempSync(path.join(os.tmpdir(), "exx-"));
	const [listen, to] = ["l", "t"].map((name) => path.join(sockets, name));
	const heard: string[] = [];
	// Says back what it hears; "bye" ends it, "cut" breaks it off.
	const site = net.createServer({ allowHalfOpen: true }, (socket) => {
		socket.on("error", () => {});
		socket.on("data", (chunk) => {
			if (chunk.toString() === "cut") return void socket.destroy();
			socket.write(chunk);
			if (chunk.toString() === "bye") socket.end();
		});
		socket.on("end", () => { heard.push("no more"); socket.end("last words"); });
		socket.on("close", () => heard.push("closed"));
	});
	await new Promise<void>((resolve) => site.listen(to, resolve));
	const door = await openToldDoor(listen, to);
	const say = (kind: string, data: Buffer | string = "") => {
		const bytes = Buffer.from(data);
		const head = Buffer.alloc(5);
		head.write(kind);
		head.writeUInt32BE(bytes.length, 1);
		return Buffer.concat([head, bytes]);
	};
	/** What comes back by its letters, and all data, until the end is said. */
	const visit = (...pieces: Buffer[]) => new Promise<{ letters: string; data: string; ms: number }>((resolve, reject) => {
		const began = Date.now();
		let held = Buffer.alloc(0);
		const socket = net.connect(listen, () => { for (const each of pieces) socket.write(each); });
		socket.on("error", reject);
		socket.on("data", (chunk) => {
			held = Buffer.concat([held, chunk]);
			let letters = "";
			let data = "";
			for (let spot = 0; spot + 5 <= held.length; ) {
				const size = held.readUInt32BE(spot + 1);
				const letter = String.fromCharCode(held[spot]);
				if (letters.at(-1) !== letter) letters += letter;
				data += held.toString("latin1", spot + 5, spot + 5 + size);
				spot += 5 + size;
			}
			if (letters.endsWith("c")) {
				socket.destroy();
				resolve({ letters, data, ms: Date.now() - began });
			}
		});
		setTimeout(() => reject(new Error(`no end was said to ${pieces.map(String)}`)), 4_000).unref();
	});
	const asked = await visit(say("d", "hel"), say("d", "lo").subarray(0, 3), say("d", "lo").subarray(3), say("e"));
	assert.deepEqual([asked.letters, asked.data], ["dec", "hellolast words"]);
	assert.equal((await visit(say("d", "bye"))).data, "bye");
	assert.equal((await visit(say("d", "cut"))).data, "");
	const large = "x".repeat(60_000);
	assert.equal((await visit(...Array.from({ length: 50 }, () => say("d", large)), say("e"))).data.length, 50 * large.length + "last words".length);
	assert.equal((await visit(say("z", "?"))).letters, "c");
	assert.equal((await visit(Buffer.from([100, 255, 255, 255, 255]))).letters, "c");
	heard.length = 0;
	const goes = net.connect(listen);
	goes.write(Buffer.concat([say("d", "a"), say("c")]));
	await new Promise((resolve) => setTimeout(resolve, 200));
	assert.ok(heard.includes("closed"), "the site isn't told that its client has gone");
	goes.destroy();
	const many = Array.from({ length: WEBSITES_AT_ONCE + 40 }, () => net.connect(listen).on("error", () => {}));
	await new Promise((resolve) => setTimeout(resolve, 300));
	assert.equal(many.filter((socket) => socket.readyState === "open").length, WEBSITES_AT_ONCE);
	await new Promise((resolve) => setTimeout(resolve, 5_200));
	assert.equal(many.filter((socket) => socket.readyState === "open").length, 0, "one that says nothing is kept");
	door.close();
	site.close();
	row("each end of a website's connection is said, both ways, and one that says nothing is let go");
}

// ── The route ──
await import("../src/room-computer-routes.js");
const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
const { persistentAgentRootPath } = await import("../src/persistent-room-workspace-policy.js");
const roomId = String(createPersistentAgentFromScaffoldInput({ displayName: "Taxes", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId);
const SAID = { "x-exxperts-local-action": "folder-files", [AUTH_HEADER_NAME]: AUTH_TOKEN };
const ask = async (headers: Record<string, string>, body: object, room = roomId) => {
	const answer = await app.inject({ method: "POST", url: `/api/persistent-agents/${room}/computer/linux`, headers, payload: body, remoteAddress: "127.0.0.1" });
	return { status: answer.statusCode, code: answer.json().code };
};
for (const [who, headers] of Object.entries({
	"a paired phone": { ...SAID, "x-smoke-device": "1" },
	"a page elsewhere": { ...SAID, origin: "https://example.com" },
	"a page that doesn't say so": { [AUTH_HEADER_NAME]: AUTH_TOKEN },
})) for (const what of ["own", "back"]) assert.equal((await ask(headers, { do: what })).status, 403, `${who}, ${what}`);
assert.equal((await ask(SAID, { do: "constructor" })).status, 400);
assert.equal((await ask(SAID, { do: "own" }, "no-such-room")).status, 404);
if (process.platform === "linux") {
	assert.deepEqual(await ask(SAID, { do: "own" }), { status: 409, code: "linux_unavailable" });
	assert.ok(!fs.existsSync(path.join(home, ".exxperts", "app", "linux-computer")), "something was fetched");
}
assert.equal(linuxComputerFor(roomId), null);
row("only the app's page at the computer gives a room one, and where it isn't offered nothing is fetched");

// ── One room's computer turned off, while another room's choice can't be read ──
if (process.platform === "linux") process.env.EXXPERTS_LINUX_COMPUTER = "qemu";
if (linuxComputerOffered()) {
	const other = createPersistentAgentFromScaffoldInput({ displayName: "Other room", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
	const choice = path.join(persistentAgentRootPath(other), "runtime", "linux-computer.json"), shared = path.join(roomDisksFolder(), "..", "choice.json");
	const disk = path.join(roomDisksFolder(), other, "disk");
	const turnOff = () => {
		fs.mkdirSync(path.join(roomDisksFolder(), roomId), { recursive: true });
		takeRoomLinux(roomId);
		dropRoomLinux(roomId);
		assert.ok(!fs.existsSync(path.join(roomDisksFolder(), roomId)), "its own disk goes");
	};
	fs.mkdirSync(path.dirname(disk), { recursive: true });
	fs.writeFileSync(disk, "what the other room installed");
	for (const file of [choice, shared]) {
		for (const [how, spoil] of Object.entries({ "can't be read": () => fs.mkdirSync(file), "is damaged": () => fs.writeFileSync(file, '{"on":') })) {
			fs.rmSync(file, { recursive: true, force: true });
			spoil();
			turnOff();
			assert.ok(fs.existsSync(disk), `the other room's disk stays where ${path.basename(file)} ${how}`);
		}
		fs.rmSync(file, { recursive: true, force: true });
	}
	fs.writeFileSync(choice, '{"on":true}');
	turnOff();
	assert.ok(fs.existsSync(disk), "and where the other room has one");
	// Not to be had at one look and there again at the next one.
	const read = fs.readFileSync;
	let refused = 0;
	for (let at = 1; at <= 3; at += 1) {
		let looks = 0;
		fs.readFileSync = ((file: fs.PathOrFileDescriptor, ...rest: [any]) => {
			if (file === choice && (looks += 1) === at) { refused += 1; throw Object.assign(new Error("EMFILE: too many open files, open"), { code: "EMFILE" }); }
			return read(file, ...rest);
		}) as typeof fs.readFileSync;
		try { turnOff(); } finally { fs.readFileSync = read; }
		assert.ok(fs.existsSync(disk), `the other room's disk stays where look ${at} at its choice fails`);
	}
	assert.ok(refused > 0, "a look was refused");
	fs.writeFileSync(choice, '{"on":false}');
	turnOff();
	assert.ok(!fs.existsSync(path.dirname(roomDisksFolder())), "with the last room all of it goes");
	row("one room's computer turned off leaves the other rooms' disks, also while their choice can't be read");
} else console.log("SKIPPED: one room's computer turned off (this computer can't have one)");

await app.close();
console.log("room linux smoke passed");
process.exit(0);
