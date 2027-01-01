/**
 * Files from outside that hold a program or a plugin, unpacked into a folder of exxperts' own: read as files only, nothing
 * of them run. A package waits in a folder beside where it will stay until the person has said yes to what the page
 * shows of it, then moves over whole; one nobody said yes to is gone after an hour, at the next start or when another is opened.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { stateHome } from "../../../pi-package/product-state-paths.js";
import { looksLikeZip, writeZipEntryWithin } from "./skills-library.js";

/** A connector's program can bring a runtime's worth of libraries with it. */
export const PACKAGE_LIMITS = { upload: 200 * 1024 * 1024, bytes: 800 * 1024 * 1024, files: 40_000 } as const;
const KEPT_WAITING_MS = 60 * 60_000;

export class PackageError extends Error {
	constructor(message: string, readonly statusCode = 400) {
		super(message);
	}
}

export const PACKAGE_LINES = {
	empty: "This file is empty.",
	notZip: "This file can't be read. It may not have downloaded completely.",
	unsafe: "This file wasn't opened: it holds a file that would land outside its own folder.",
	tooBig: "This file is too big to add.",
	gone: "This took too long, so the file was put away. Open it again.",
} as const;

/** The packages' folders, each kind's in its own: `~/.exxperts/app/<kind>/<id>`. */
export type PackageKind = "connector-programs" | "plugins";
export const packagesDir = (kind: PackageKind): string => path.join(stateHome(), ".exxperts", "app", kind);
const WAITING = ".waiting-";

interface Waiting<T> { kind: PackageKind; dir: string; about: T; at: number }
const waiting = new Map<string, Waiting<unknown>>();

const removeDir = (dir: string): void => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });

/** What an earlier run of the app left waiting, and what has waited too long in this one. */
export function clearWaiting(kind: PackageKind): void {
	for (const [token, one] of waiting) if (Date.now() - one.at > KEPT_WAITING_MS) dropWaiting(token);
	let names: string[] = [];
	try {
		names = fs.readdirSync(packagesDir(kind));
	} catch {
		return;
	}
	const known = new Set([...waiting.values()].map(({ dir }) => dir));
	for (const name of names.filter((one) => one.startsWith(WAITING))) {
		const dir = path.join(packagesDir(kind), name);
		try {
			if (!known.has(dir) && Date.now() - fs.statSync(dir).mtimeMs > KEPT_WAITING_MS) removeDir(dir);
		} catch {
			// Another look takes it.
		}
	}
}

/** A new folder to unpack into. */
export function waitingDir(kind: PackageKind): string {
	clearWaiting(kind);
	fs.mkdirSync(packagesDir(kind), { recursive: true, mode: 0o700 });
	return fs.mkdtempSync(path.join(packagesDir(kind), WAITING));
}

export function keepWaiting<T>(kind: PackageKind, dir: string, about: T): string {
	const token = randomBytes(18).toString("base64url");
	waiting.set(token, { kind, dir, about, at: Date.now() });
	return token;
}

export function waitingPackage<T>(kind: PackageKind, token: unknown): { dir: string; about: T } {
	const one = typeof token === "string" ? waiting.get(token) : undefined;
	if (!one || one.kind !== kind || !fs.existsSync(one.dir)) throw new PackageError(PACKAGE_LINES.gone, 410);
	return one as Waiting<T>;
}

export function dropWaiting(token: string): void {
	const one = waiting.get(token);
	waiting.delete(token);
	if (one) removeDir(one.dir);
}

/** The package moves to where it stays, under a name made from its own; the folder's path. */
export function settlePackage(token: string, name: string): string {
	const one = waiting.get(token);
	if (!one) throw new PackageError(PACKAGE_LINES.gone, 410);
	const id = `${name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "package"}-${randomBytes(4).toString("hex")}`;
	const dir = path.join(packagesDir(one.kind), id);
	fs.renameSync(one.dir, dir);
	waiting.delete(token);
	return dir;
}

/** The folder of `kind` that `file` lies in, when it lies in one: what an added package's own paths begin with. */
export function packageDirOf(kind: PackageKind, file: string): string | null {
	const relative = path.relative(packagesDir(kind), file);
	const id = relative.split(path.sep)[0] ?? "";
	return !id || id === ".." || id === "." || id.startsWith(WAITING) || path.isAbsolute(relative) ? null : path.join(packagesDir(kind), id);
}

export function removePackageDir(kind: PackageKind, dir: string): void {
	if (packageDirOf(kind, dir) === dir) removeDir(dir);
}

/** A path inside a package, as a real one below `root`; null when it would lead out, or no disk should hold it by that name. */
export function insidePackage(root: string, relative: string): string | null {
	const parts = relative.replace(/^\.\//, "").split("/").filter((part) => part !== "");
	// A colon names a second stream of a file on Windows; control characters and signs that hide could make a name read as another.
	if (parts.length === 0 || relative.startsWith("/") || parts.some((part) => part === ".." || part === "." || /[\\:\p{Cc}\p{Cf}]/u.test(part))) return null;
	return path.join(root, ...parts);
}

/** Unpacks a zip into `dir`. A link in it is left out: it could lead anywhere, and none is needed to run what it holds. */
export async function unpackZip(buffer: Buffer, dir: string, limits: { bytes: number; files: number } = PACKAGE_LIMITS): Promise<void> {
	if (buffer.length === 0) throw new PackageError(PACKAGE_LINES.empty);
	if (!looksLikeZip(buffer)) throw new PackageError(PACKAGE_LINES.notZip);
	let zip: JSZip;
	try {
		zip = await JSZip.loadAsync(buffer);
	} catch {
		throw new PackageError(PACKAGE_LINES.notZip);
	}
	const entries = Object.values(zip.files).filter((entry) => !entry.dir && ((Number(entry.unixPermissions) || 0) & 0o170000) !== 0o120000);
	if (entries.length > limits.files) throw new PackageError(PACKAGE_LINES.tooBig, 413);
	let left = limits.bytes;
	for (const entry of entries) {
		// JSZip has already taken a `..` out of the name it gives; what the zip really said is beside it.
		const said = (entry as unknown as { unsafeOriginalName?: string }).unsafeOriginalName ?? entry.name;
		const to = insidePackage(dir, said);
		if (to === null) throw new PackageError(PACKAGE_LINES.unsafe);
		fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
		let written: Awaited<ReturnType<typeof writeZipEntryWithin>>;
		try {
			written = await writeZipEntryWithin(entry, to, left);
		} catch (error) {
			// Two names that are one on this disk.
			if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
			if ((error as NodeJS.ErrnoException).code) throw error;
			throw new PackageError(PACKAGE_LINES.notZip);
		}
		if (written === null) throw new PackageError(PACKAGE_LINES.tooBig, 413);
		left -= written.bytes;
		if ((Number(entry.unixPermissions) || 0) & 0o111) fs.chmodSync(to, 0o700);
	}
}
