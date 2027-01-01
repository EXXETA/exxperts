import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { fileProgram } from "../box-files.js";
import type { SiteAnswer, SiteAsk } from "../box-process.js";
import { type BoxProxy, openBoxProxy } from "../box-proxy.js";
import { boxStartArgs, KEEP_OWN_PROFILE, linuxBox, systemArgs } from "./linux-check.js";
import type { LinuxRules } from "./linux-rules.js";

// Beside this file, in the tree and beside the bundle alike.
const INSIDE = path.join(fileURLToPath(new URL(".", import.meta.url)), "linux-box-start.mjs");
/** Where the box holds its own pieces: the request, the way out and the programs that start the command. */
const OWN = "/run/exxperts";

/**
 * What a command may take of the computer, set by the shell that starts its box:
 * so many programs at once, so much memory for each, and the first to end when
 * memory runs out, before the person's own programs and this server. Each is
 * for that shell and what it starts, and a computer that refuses one goes on without it.
 */
const PROGRAMS_AT_ONCE = 4_096;
const limits = (): string => `ulimit -u ${PROGRAMS_AT_ONCE} 2>/dev/null; ulimit -d ${Math.floor((os.totalmem() * 0.75) / 1024)} 2>/dev/null; echo 1000 2>/dev/null >/proc/self/oom_score_adj;`;

/** One word for the shell that starts the box: our paths only. */
const shellWord = (word: string): string => `'${word.replaceAll("'", "'\\''")}'`;

/** The first program in every box, with this server's Node to run it: by real path, each file by itself. */
function startProgram(): { node: string; files: string[] } {
	const [node, , ...libraries] = fileProgram().files;
	return { node, files: [node, ...libraries] };
}

/**
 * One turn's box on Linux: its proxy, and the requests its commands start with.
 * It answers what the Mac's small process does (box-process.ts), so the room's
 * box (box-session.ts) is one for both. The proxy can live in the server: every
 * box has a network of its own with nothing on it, and this one door.
 */
export class LinuxBoxProcess {
	private ended = false;

	private constructor(private readonly folder: string, private readonly folderFd: number, private readonly proxy: BoxProxy) {}

	get alive(): boolean {
		return !this.ended;
	}

	/**
	 * `requests` is a folder no command can open. `publicOnly` holds names to
	 * public addresses, as on Auto. `onRefused` hears what the proxy itself
	 * refused; what `onAsk` refused, its caller knows.
	 */
	static async start(requests: string, publicOnly: boolean, onAsk: (ask: SiteAsk) => Promise<SiteAnswer>, onRefused: (site: SiteAsk, reason: string) => void): Promise<LinuxBoxProcess> {
		fs.mkdirSync(requests, { recursive: true, mode: 0o700 });
		const folderFd = fs.openSync(requests, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
		const told = new Set<string>();
		const key = (site: SiteAsk, reason: string) => `${site.host}:${site.port} ${reason}`;
		try {
			const proxy = await openBoxProxy({
				// Named through the open folder: a socket's name has room for a hundred characters, and a home's path may be longer.
				listen: `/proc/self/fd/${folderFd}/proxy`,
				ask: async (site) => {
					const answer = await onAsk(site);
					if (!answer.allow) told.add(key(site, answer.reason));
					return answer.allow && publicOnly ? { allow: true, publicOnly: true } : answer;
				},
				refused: (site, reason) => {
					if (!told.delete(key(site, reason))) onRefused(site, reason);
				},
			});
			return new LinuxBoxProcess(requests, folderFd, proxy);
		} catch (error) {
			fs.closeSync(folderFd);
			fs.rmSync(requests, { recursive: true, force: true });
			throw error;
		}
	}

	async request<T>(op: string, payload: Record<string, unknown>): Promise<T> {
		if (this.ended) throw new Error("the box has ended");
		if (op === "wrap") return { wrapped: this.wrap(String(payload.command), (payload.filesystem as { linux: LinuxRules }).linux) } as T;
		if (op === "closeNetwork") await this.proxy.close();
		return {} as T;
	}

	/** The shell's text that starts one command in a box of its own. The rules go by a file, so another program's list of what runs here doesn't show them. */
	private wrap(command: string, rules: LinuxRules): string {
		const box = linuxBox();
		if (box.state !== "on") throw new Error(`no box on this computer: ${box.detail}`);
		const { node, files } = startProgram();
		const name = randomBytes(8).toString("hex");
		const place = (end: string) => path.join(this.folder, `${name}.${end}`);
		const program = rules.files ? fileProgram().files[1] : null;
		fs.writeFileSync(place("json"), JSON.stringify({ command, ...rules, ...(program ? { program } : {}) }), { mode: 0o600 });
		const args = [...boxStartArgs(), ...systemArgs()];
		const emptied: string[] = [];
		for (const { at, kind, from = at, folder } of rules.mounts) {
			if (kind !== "empty") args.push(kind === "rw" ? "--bind" : "--ro-bind", from, at);
			else if (folder) {
				args.push("--tmpfs", at);
				emptied.push(at);
			} else args.push("--ro-bind", "/dev/null", at);
		}
		for (const { at, to } of rules.links) args.push("--symlink", to, at);
		for (const file of files) args.push("--ro-bind", file, file);
		args.push("--ro-bind", INSIDE, `${OWN}/linux-box-start.mjs`);
		if (program) args.push("--ro-bind", program, program);
		else args.push("--ro-bind", box.seccomp, `${OWN}/seccomp`, "--ro-bind-try", path.join(this.folder, "proxy"), `${OWN}/proxy`);
		// Last: what isn't the room's can't be written, so a file saved in the wrong place fails there and then, and isn't lost with the box.
		for (const at of [...emptied, "/"]) args.push("--remount-ro", at);
		args.push("--chdir", rules.cwd);
		fs.writeFileSync(place("args"), args.join("\0") + "\0", { mode: 0o600 });
		return `( ${limits()} ${KEEP_OWN_PROFILE} exec ${shellWord(box.bwrap)} --args 3 -- ${shellWord(node)} ${OWN}/linux-box-start.mjs 3<${shellWord(place("args"))} 4<${shellWord(place("json"))} )`;
	}

	/** Ends the way out and forgets the requests. */
	async stop(): Promise<void> {
		if (this.ended) return;
		this.ended = true;
		await this.proxy.close();
		fs.closeSync(this.folderFd);
		fs.rmSync(this.folder, { recursive: true, force: true });
	}
}
