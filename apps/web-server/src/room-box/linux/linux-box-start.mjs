// The first program in a Linux box (linux-process.ts). It checks that every place
// in the box is the one the server meant, opens the box's one way out, and starts
// the room's command with no way to a Unix socket. For a file tool it runs the
// file program itself, and judges each file on the open file, as the Mac does.
//
// Node's built-ins only.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const OWN = "/run/exxperts";
const PROXY_PORT = 3128;
// The shell's own code for a command that could not be started.
const NOT_STARTED = 126;
// Where the request comes in, open and with no name in the box: it lists places of this computer the command has no use for.
const REQUEST = 4;

const request = JSON.parse(fs.readFileSync(REQUEST, "utf8"));
fs.closeSync(REQUEST);

function give(up) {
	process.stderr.write(`${up}\n`);
	process.exit(NOT_STARTED);
}

/** Another command of the room can change its folder while this box is put together: a link put where a place was would open what it leads to. */
for (const { at, kind, id } of request.mounts) {
	let is = "gone";
	try {
		const stat = fs.lstatSync(at);
		is = `${stat.dev}:${stat.ino}`;
	} catch {
		// Not there: never what was meant.
	}
	if (kind === "empty" ? is === id : is !== id) give("The room's folder changed while this was starting, so it did not run. Run it again.");
}

if (request.files) await runFileProgram(request.files, request.program);
else await runCommand(request.command);

async function runCommand(command) {
	const way = net.createServer((client) => {
		const out = net.connect(`${OWN}/proxy`);
		for (const [one, other] of [[client, out], [out, client]]) {
			one.on("error", () => other.destroy());
			one.on("close", () => other.destroy());
			one.pipe(other);
		}
	});
	await new Promise((resolve, reject) => {
		way.once("error", reject);
		way.listen(PROXY_PORT, "127.0.0.1", resolve);
	});
	const proxy = `http://127.0.0.1:${PROXY_PORT}`;
	// A server the command starts itself is reached directly: it is in the same box, and this computer's own are not.
	const local = "localhost,127.0.0.1,::1";
	const env = { ...process.env, http_proxy: proxy, https_proxy: proxy, HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, all_proxy: proxy, NO_PROXY: local, no_proxy: local };
	const child = spawn(`${OWN}/seccomp`, ["/bin/bash", "-c", command], { stdio: "inherit", env });
	child.on("error", () => give("The room's protection could not start this command."));
	// The box ends with this program, and whatever the command left running with it.
	child.on("exit", async (code, signal) => {
		if (request.names?.roots.length > 0) {
			await endTheRest();
			setAside(request.names);
		}
		for (const line of request.said ?? []) process.stderr.write(`${line}\n`);
		process.exit(code ?? 128 + (os.constants.signals[signal] ?? 0));
	});
}

/** Ends what the command left running, so nothing makes a name again behind the look. This program and the box's own first one stay. */
async function endTheRest() {
	const others = () => fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name) && name !== "1" && Number(name) !== process.pid);
	for (let tries = 0; tries < 200 && others().length > 0; tries += 1) {
		try {
			process.kill(-1, "SIGKILL");
		} catch {
			// Nobody left to end.
		}
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

/** Runs one step in a folder the command may have closed to its owner, opened for that step alone. */
function opened(folder, step) {
	try {
		return step();
	} catch (error) {
		if (error.code !== "EACCES" && error.code !== "EPERM") throw error;
		const { mode } = fs.statSync(folder);
		fs.chmodSync(folder, mode | 0o700);
		try {
			return step();
		} finally {
			fs.chmodSync(folder, mode & 0o7777);
		}
	}
}

/**
 * Renames what the command made under a name the person's own programs run
 * things from, as a repository's hooks or an editor's tasks: nothing is lost,
 * and nothing runs from it. Done in the box, where a link leads nowhere else.
 */
function setAside({ roots, closed, endings, notIn, had }) {
	const before = new Set(had);
	const aside = (place) => {
		const plain = `${place}.blocked`;
		// A free name at once, however many such names a command put in the way.
		const name = fs.lstatSync(plain, { throwIfNoEntry: false }) ? `${plain}-${randomBytes(4).toString("hex")}` : plain;
		try {
			opened(path.dirname(place), () => fs.renameSync(place, name));
			process.stderr.write(`The room's protection renamed ${place} to ${path.basename(name)}: other programs on this computer run things from that name.\n`);
		} catch (error) {
			// One that was there before, in a folder the command renamed: still held read-only, and unchanged.
			if (error.code === "EBUSY") return;
			process.stderr.write(`${place} could not be renamed. Tell the person: other programs on this computer run things from that name.\n`);
		}
	};
	for (const root of roots) {
		// A folder is a repository by itself once it holds git's HEAD.
		const head = path.join(root, "HEAD");
		if (!before.has(head) && fs.existsSync(path.join(root, "objects")) && fs.lstatSync(head, { throwIfNoEntry: false })) aside(head);
		const folders = [root];
		for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
			let entries;
			try {
				entries = opened(folder, () => fs.readdirSync(folder, { withFileTypes: true }));
			} catch {
				process.stderr.write(`${folder} could not be looked through. Tell the person: other programs on this computer may run things from it.\n`);
				continue;
			}
			for (const entry of entries) {
				const place = path.join(folder, entry.name);
				if (before.has(place)) continue;
				// On a disk that ignores case, git opens `.GIT` as `.git`.
				const name = entry.name.toLowerCase();
				if (closed.includes(name) || endings.some((ending) => name.endsWith(ending))) aside(place);
				else if (entry.isDirectory() && !notIn.includes(name)) folders.push(place);
			}
		}
	}
}

/**
 * Runs the file program with the file calls it makes judged here: once before
 * a file could be made, on its folder's real path, and once on the open file,
 * whose real path nothing can change under it.
 */
async function runFileProgram({ roots, closedToReads, closedToWrites }, program) {
	const patterns = (list) => list.map((source) => new RegExp(source, "i"));
	const [unread, unwritten] = [patterns(closedToReads), patterns(closedToWrites)];
	const under = (place, root) => place === root || place.startsWith(root.endsWith("/") ? root : `${root}/`);
	const refuse = () => Object.assign(new Error("closed"), { code: "EPERM" });
	const judge = (place, writes) => {
		const open = roots.some((root) => under(place, root.path) && (!writes || root.write));
		if (!open || unread.some((each) => each.test(place)) || (writes && unwritten.some((each) => each.test(place)))) throw refuse();
	};
	const { openSync, readdirSync, mkdirSync, closeSync, readlinkSync, realpathSync } = fs;
	const { O_WRONLY, O_RDWR, O_CREAT, O_RDONLY, O_DIRECTORY } = fs.constants;
	const judged = (fd, writes) => {
		try {
			judge(readlinkSync(`/proc/self/fd/${fd}`), writes);
			return fd;
		} catch (error) {
			closeSync(fd);
			throw error;
		}
	};
	const realFolder = (folder) => {
		try {
			return realpathSync(folder);
		} catch (error) {
			if (error.code !== "ENOENT" || folder === "/") throw error;
			return path.join(realFolder(path.dirname(folder)), path.basename(folder));
		}
	};
	fs.openSync = (target, flags, mode) => {
		// Node's own loader opens the program by its address; the program opens by path alone.
		if (typeof target !== "string") return openSync(target, flags, mode);
		const writes = (flags & (O_WRONLY | O_RDWR | O_CREAT)) !== 0;
		judge(path.join(realFolder(path.dirname(target)), path.basename(target)), writes);
		return judged(openSync(target, flags, mode), writes);
	};
	fs.readdirSync = (folder, options) => {
		const fd = judged(openSync(folder, O_RDONLY | O_DIRECTORY), false);
		try {
			return readdirSync(`/proc/self/fd/${fd}`, options);
		} finally {
			closeSync(fd);
		}
	};
	fs.mkdirSync = (folder, options) => {
		judge(realFolder(folder), true);
		return mkdirSync(folder, options);
	};
	await import(pathToFileURL(program).href);
}
