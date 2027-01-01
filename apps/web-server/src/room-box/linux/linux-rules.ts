import fs from "node:fs";
import path from "node:path";

import { closedForReading, homeFolders, isInside, realPathOf } from "../box-closed.js";
import { type BoxPolicy, CLOSED_TO_WRITES_ASKING_NOTHING, closedAtTop, type FilePolicy, homeLinksTo, isNeverWritable, NEVER_WRITABLE_FILES, NEVER_WRITABLE_FOLDERS, NEVER_WRITABLE_GLOBS } from "../box-rules.js";
import { SYSTEM_FOLDERS } from "./linux-check.js";

/**
 * The Linux box's rules, as what is put into an empty disk: the system's own
 * programs, and the room's places. The Mac's box closes places on the real
 * disk; here nothing a rule doesn't name is there at all, a person's home first.
 */

/** One place in the box. `rw` and `ro` are the real place, `empty` is nothing where something is. `from` is where the real one is, when it isn't at `at`. */
export interface BoxMount {
	at: string;
	kind: "rw" | "ro" | "empty";
	from?: string;
	folder: boolean;
	/** The disk and number of the real place when the rules were made: the box's own start checks it, so a place swapped in between never opens. */
	id: string;
}

export interface LinuxRules {
	mounts: BoxMount[];
	/** Links to make on the way: where, and to what. */
	links: { at: string; to: string }[];
	/** Where the command starts. */
	cwd: string;
	/** What a command may not leave behind: names programs of the person's run things from, and which were there before. */
	names?: { roots: string[]; closed: string[]; endings: string[]; notIn: string[]; had: string[] };
	/** What the command's result says once it ended, whatever it did. */
	said?: string[];
	/** For a file tool's program: what it may open, judged on the open file itself. */
	files?: FileGuard;
}

export interface FileGuard {
	roots: { path: string; write: boolean }[];
	closedToReads: string[];
	closedToWrites: string[];
}

// Of the system's folders beside its programs, the few that programs read. The rest of /var holds services' data.
const ALSO_READ = ["/var/cache/fontconfig", "/var/lib/texmf", "/sys/devices/system/cpu"];

// A folder a command may change is looked through whole, before and after. Past these it is kept read-only: a look at more would hold up each command, and a part not looked at could hold a repository whose hooks the command changes.
const LOOK_FOLDERS = 40_000;
const LOOK_NAMES = 1_000;
// Installed packages carry such names by the hundred, and nobody opens a package as a project.
const NOT_LOOKED_IN = new Set(["node_modules", ".git", ".venv", "venv", "site-packages"]);

function lookAt(place: string): fs.Stats | null {
	try {
		return fs.lstatSync(place);
	} catch {
		return null;
	}
}

const idOf = (stat: fs.Stats): string => `${stat.dev}:${stat.ino}`;

function mount(kind: BoxMount["kind"], at: string, from?: string): BoxMount | null {
	const stat = lookAt(from ?? at);
	return stat && !stat.isSymbolicLink() ? { at, kind, ...(from && from !== at ? { from } : {}), folder: stat.isDirectory(), id: idOf(stat) } : null;
}

/**
 * What is there now, anywhere in a folder a command may change, under a name
 * git and other tools run things from: read-only in the box. One a command
 * makes is renamed when the command ends (linux-box-start.mjs), since no mount can close
 * a name that isn't there. Null for a folder too large to look through.
 */
export function neverWritableIn(root: string): string[] | null {
	const found = new Set(closedAtTop(root).map((name) => path.join(root, name)).filter((place) => lookAt(place) !== null));
	let looked = 0;
	const folders = [root];
	for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
		if ((looked += 1) > LOOK_FOLDERS || found.size > LOOK_NAMES) return null;
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(folder, { withFileTypes: true });
		} catch {
			// What can't be looked through isn't changed either.
			found.add(folder);
			continue;
		}
		for (const entry of entries) {
			const place = path.join(folder, entry.name);
			const name = entry.name.toLowerCase();
			if (isNeverWritable(name)) found.add(place);
			else if (entry.isDirectory() && !NOT_LOOKED_IN.has(name)) folders.push(place);
		}
	}
	return [...found];
}

const TOO_LARGE = (folder: string): string => `Commands can only read ${folder}: it holds too many folders or repositories for the room's protection to look through. Tell the person that a smaller folder inside it can be chosen for the room.`;

let systemMasks: string[] | null = null;

/**
 * What in /etc only some may read: the passwords' file, private keys, the rules
 * of sudo. The box's program would be stopped there by its own rights on most
 * computers, and not where the server runs as root. Looked up once per server.
 */
function closedInEtc(): string[] {
	if (systemMasks) return systemMasks;
	const closed: string[] = [];
	const visit = (folder: string, depth: number) => {
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(folder, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const place = path.join(folder, entry.name);
			const stat = entry.isSymbolicLink() ? null : lookAt(place);
			if (!stat) continue;
			// Read by everyone, and for a folder entered by everyone too.
			const open = stat.isDirectory() ? 0o005 : 0o004;
			if ((stat.mode & open) !== open) closed.push(place);
			else if (stat.isDirectory() && depth > 1) visit(place, depth - 1);
		}
	};
	visit("/etc", 4);
	systemMasks = closed;
	return closed;
}

const present = (mounts: (BoxMount | null)[]): BoxMount[] => mounts.filter((each): each is BoxMount => each !== null);

/** The system's folders, without the parts that aren't for everyone, nor a home or the app's data that sits in one. */
function systemMounts(): BoxMount[] {
	const { always } = closedForReading();
	const folders = SYSTEM_FOLDERS.map(realPathOf);
	const inside = [...always, ...homeFolders()].filter((place) => folders.some((folder) => isInside(place, folder)));
	return present([...ALSO_READ.map((place) => mount("ro", place)), ...[...closedInEtc(), ...inside].map((place) => mount("empty", place))]);
}

/** Closed places inside a folder the room was given: the app's data and keys, whatever holds them. */
function closedInside(roots: readonly string[]): (BoxMount | null)[] {
	return closedForReading().always.filter((place) => roots.some((root) => isInside(place, root) && place !== root)).map((place) => mount("empty", place));
}

/** One mount per place, the shallow ones first, so what a rule opens or closes inside another place comes after it. */
function inOrder(mounts: BoxMount[]): BoxMount[] {
	const last = new Map(mounts.map((each) => [each.at, each]));
	return [...last.values()].sort((a, b) => a.at.split("/").length - b.at.split("/").length || a.at.localeCompare(b.at));
}

/**
 * The rules for one command. `madeUnseen` tells of a name whether a command cut
 * off with the server made it: it counts as made by this one, so it is renamed at the end.
 */
export function linuxCommandRules(policy: BoxPolicy, madeUnseen: (place: string) => boolean = () => false): LinuxRules {
	const { temp, caches, shim, gitTemplate } = policy.places;
	const given = [{ path: policy.folder, access: "write" as const }, ...policy.alsoAllowed];
	const looked = (policy.canChangeFiles ? given.filter((entry) => entry.access === "write") : []).map((entry) => ({ path: entry.path, names: neverWritableIn(entry.path) }));
	const writable = looked.filter((entry) => entry.names !== null).map((entry) => entry.path);
	const inWritable = (place: string) => writable.some((root) => isInside(place, root));
	const read = [...given.map((entry) => entry.path), ...policy.skillFolders, ...(policy.programs ?? [])].map(realPathOf).filter((place) => !inWritable(place));
	const opened = [...writable, ...read];
	const gitSettings = homeFolders().flatMap((home) => [".gitconfig", ".config/git/config", ".config/git/ignore", ".config/git/attributes"].map((name) => path.join(home, name)));
	const had = [...new Set(looked.flatMap((entry) => entry.names ?? []))].filter((place) => !madeUnseen(place));
	const mounts = present([
		...closedInside(opened),
		...gitSettings.map((place) => mount("ro", place, realPathOf(place))),
		...read.map((place) => mount("ro", place)),
		...writable.map((place) => mount("rw", place)),
		...had.map((place) => mount("ro", place)),
		mount("rw", temp), mount("rw", caches), mount("ro", shim), mount("ro", gitTemplate),
	]);
	// The private temp under the name programs write into without asking. Not where the room itself lies below /tmp: the way to it would be made in the temp, so there only $TMPDIR is written.
	const sharedTemp = mounts.some((each) => isInside(each.at, "/tmp")) ? null : mount("rw", "/tmp", temp);
	const all = inOrder([...systemMounts(), ...mounts, ...present([sharedTemp])]);
	const links = homeLinksTo(given.map((entry) => entry.path)).filter((link) => !all.some((each) => isInside(link, each.at))).map((link) => ({ at: link, to: fs.readlinkSync(link) }));
	return { mounts: all, links: all.some((each) => isInside(each.at, "/var/tmp")) ? links : [...links, { at: "/var/tmp", to: "/tmp" }], cwd: policy.folder, names: { roots: writable, closed: [".git", ...NEVER_WRITABLE_FILES, ...NEVER_WRITABLE_FOLDERS], endings: NEVER_WRITABLE_GLOBS.map((glob) => glob.slice(1)), notIn: [...NOT_LOOKED_IN], had }, said: looked.filter((entry) => entry.names === null).map((entry) => TOO_LARGE(entry.path)) };
}

const literal = (text: string): string => text.replace(/[.^$*+?()[\]{}|\\/-]/g, "\\$&");

/** A run of name parts as a pattern: `*` within a part, `**` for any run of parts. */
function runPattern(run: string): string {
	return run.split("/").reduce((source, part) => (part === "**" ? `${source}(\\/[^/]+)*` : `${source}${source ? "\\/" : ""}${part.split("*").map(literal).join("[^/]*")}`), "");
}

/** Names closed at any depth below a root, and all inside them, but for the committed templates of an `.env`. */
function closedBelow(root: string, names: readonly string[]): string[] {
	if (names.length === 0) return [];
	const closed = names.map(runPattern).join("|");
	return [`^${literal(root)}\\/(?!(.*\\/)?\\.env\\.(example|sample|template|dist)$)(.*\\/)?(${closed})(\\/.*)?$`, `^${literal(root)}\\/(.*\\/)?(${closed})\\/.+$`];
}

/** The rules for a file tool's program: the fence's places alone, and names judged on each file it opened. */
export function linuxFileRules(policy: FilePolicy): LinuxRules {
	const roots = policy.roots.map((root) => ({ path: root.path, write: policy.writes && root.access === "write" }));
	const writable = roots.filter((root) => root.write).map((root) => root.path);
	const closedToWrites = writable.flatMap((root) => closedBelow(root, policy.asksNothing ? CLOSED_TO_WRITES_ASKING_NOTHING : [".git", ...NEVER_WRITABLE_FILES, ...NEVER_WRITABLE_FOLDERS, ...NEVER_WRITABLE_GLOBS]));
	const atTop = policy.asksNothing ? [] : writable.flatMap((root) => closedAtTop(root).map((name) => `^${literal(path.join(root, name))}(\\/.*)?$`));
	const mounts = inOrder([
		...systemMounts(),
		...present([
			...closedInside(roots.map((root) => root.path)),
			...policy.program.map((place) => mount("ro", place)),
			...roots.map((root) => mount(root.write ? "rw" : "ro", root.path)),
		]),
	]);
	return { mounts, links: [], cwd: "/", files: { roots, closedToReads: roots.flatMap((root) => closedBelow(root.path, policy.closedBelow)), closedToWrites: [...closedToWrites, ...atTop] } };
}

/** A boxed command's environment here: a home of its own in the room's caches, since programs expect one they can write, with the person's git name and settings still read. */
export function linuxEnvironment(boxed: NodeJS.ProcessEnv, places: BoxPolicy["places"]): NodeJS.ProcessEnv {
	const settings = homeFolders().flatMap((home) => [path.join(home, ".gitconfig"), path.join(home, ".config/git/config")]).find((file) => fs.existsSync(file));
	return {
		...boxed,
		PATH: [places.shim, path.join(places.caches, "python", "bin"), ...(boxed.PATH ?? "").split(":").filter((folder) => folder && folder !== places.shim && !folder.startsWith("/Library/"))].join(":"),
		HOME: path.join(places.caches, "home"),
		TMPDIR: places.temp,
		LANG: boxed.LANG ?? "C.UTF-8",
		...(settings ? { GIT_CONFIG_GLOBAL: settings } : {}),
	};
}
