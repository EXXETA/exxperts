import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

import pins from "./pins.json" with { type: "json" };

/**
 * The parts the rooms' Linux computer is made from, fetched from the people who
 * make them (scripts/linux-computer-pins.mjs lists them, docs/linux-computer.md
 * tells the person). Each has its size and SHA-256 here, and nothing that
 * doesn't match is ever opened.
 */

export interface Part {
	name: string;
	/** What it is for: the program that starts the computer on a Mac, its kernel, its system, or a package on top. */
	kind: string;
	/** The same file at each place, tried in order. */
	urls: string[];
	/** Where the part starts, when it is a piece of a larger file. */
	from?: number;
	bytes: number;
	sha256: string;
}

/** One more with each change of guest/first-setup.sh that a computer made earlier should have too. */
const SETUP = 1;

/** A change of any part, or of what is done with them, is a new computer. */
export const PARTS_ID = createHash("sha256").update(JSON.stringify([SETUP, pins])).digest("hex").slice(0, 12);

/** This computer's parts. A Linux computer starts it by a program it has already (machine-starters.ts). */
export function partsFor(arch: string = process.arch, mac: boolean = process.platform === "darwin"): Part[] {
	const parts = (pins.parts as Record<string, Part[] | undefined>)[arch] ?? [];
	return parts.filter((part) => mac || part.kind !== "starter");
}

export const sizeOf = (parts: readonly Part[]): number => parts.reduce((sum, part) => sum + part.bytes, 0);

export type PartsMiss = "offline" | "blocked" | "checksum";

export class PartsError extends Error {
	constructor(readonly why: PartsMiss, detail: string) {
		super(detail);
	}
}

const AT_ONCE = 6;
const TRIES = 3;
/** A server that sends nothing for this long is left for the next try. */
const SILENT_MS = 30_000;

/** One try at one place: the part's bytes, however the server cuts them up. */
async function fetchOnce(part: Part, url: string, onBytes: (count: number) => void, stop: AbortSignal): Promise<Buffer> {
	const silent = new AbortController();
	const signal = AbortSignal.any([stop, silent.signal]);
	let timer = setTimeout(() => silent.abort(), SILENT_MS);
	const { from } = part;
	try {
		const headers = from === undefined ? undefined : { range: `bytes=${from}-${from + part.bytes - 1}` };
		const answer = await fetch(url, { headers, signal });
		if (!answer.ok || !answer.body) throw new PartsError("blocked", `${new URL(url).host} answered ${answer.status} for ${part.name}`);
		// A server that takes no notice of the range sends the file from its start.
		let skip = from !== undefined && answer.status === 200 ? from : 0;
		const pieces: Buffer[] = [];
		let size = 0;
		for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) {
			clearTimeout(timer);
			timer = setTimeout(() => silent.abort(), SILENT_MS);
			const piece = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength).subarray(skip);
			skip = Math.max(0, skip - chunk.byteLength);
			const wanted = piece.subarray(0, part.bytes - size);
			pieces.push(wanted);
			size += wanted.length;
			onBytes(wanted.length);
			if (size === part.bytes) break;
		}
		const bytes = Buffer.concat(pieces);
		if (createHash("sha256").update(bytes).digest("hex") !== part.sha256) throw new PartsError("checksum", `${part.name} from ${new URL(url).host} is not the file it should be`);
		return bytes;
	} finally {
		clearTimeout(timer);
	}
}

/** Whether the file on disk is the part, whole: a stopped download goes on with what it has. */
function there(file: string, part: Part): boolean {
	try {
		return fs.statSync(file).size === part.bytes && createHash("sha256").update(fs.readFileSync(file)).digest("hex") === part.sha256;
	} catch {
		return false;
	}
}

async function fetchPart(part: Part, folder: string, onBytes: (count: number) => void, stop: AbortSignal): Promise<void> {
	const file = path.join(folder, part.name);
	if (there(file, part)) return onBytes(part.bytes);
	let last: Error = new PartsError("offline", part.name);
	for (let attempt = 0; attempt < TRIES; attempt += 1) {
		for (const url of part.urls) {
			stop.throwIfAborted();
			let counted = 0;
			try {
				const bytes = await fetchOnce(part, url, (count) => { counted += count; onBytes(count); }, stop);
				fs.writeFileSync(`${file}.new`, bytes, { mode: 0o600 });
				fs.renameSync(`${file}.new`, file);
				return;
			} catch (error) {
				onBytes(-counted);
				stop.throwIfAborted();
				if ((error as NodeJS.ErrnoException).code === "ENOSPC") throw error;
				last = error instanceof PartsError ? error : new PartsError("offline", `${new URL(url).host}: ${(error as { cause?: Error }).cause?.message ?? (error as Error).message}`);
			}
		}
		await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
	}
	throw last;
}

/** Fetches every part into `folder`, a few at a time. `onBytes` hears how many have come in all. */
export async function fetchParts(parts: readonly Part[], folder: string, onBytes: (have: number) => void, stop: AbortSignal): Promise<void> {
	fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
	let have = 0;
	const left = [...parts].sort((one, other) => other.bytes - one.bytes);
	// The first failure ends the others too: their try can't be of use any more.
	const failed = new AbortController();
	const signal = AbortSignal.any([stop, failed.signal]);
	const take = async () => {
		for (let part = left.shift(); part; part = left.shift()) await fetchPart(part, folder, (count) => onBytes((have += count)), signal);
	};
	const takers = Array.from({ length: AT_ONCE }, () => take().catch((error) => {
		failed.abort(error);
		throw error;
	}));
	const results = await Promise.allSettled(takers);
	stop.throwIfAborted();
	if (failed.signal.aborted) throw failed.signal.reason;
	const broken = results.find((result) => result.status === "rejected");
	if (broken) throw broken.reason;
}

/** One file of an archive. */
export interface ArchiveFile {
	name: string;
	mode: number;
	/** `link` leads to `to`; `same` is a second name of the file `to`. */
	type: "file" | "folder" | "link" | "same" | "other";
	to: string;
	data: Buffer;
}

const text = (bytes: Buffer): string => {
	const end = bytes.indexOf(0);
	return bytes.toString("utf8", 0, end < 0 ? bytes.length : end);
};
const number = (bytes: Buffer): number => Number.parseInt(text(bytes).trim() || "0", 8);
const TYPES: Record<string, ArchiveFile["type"]> = { "0": "file", "\0": "file", "5": "folder", "2": "link", "1": "same" };

/** The files of a tar archive, in its order. Long names come as records before the file they name. */
export function* archiveFiles(tar: Buffer): Generator<ArchiveFile> {
	let long: { path?: string; linkpath?: string } = {};
	for (let at = 0; at + 512 <= tar.length && tar[at] !== 0; ) {
		const head = tar.subarray(at, at + 512);
		const size = number(head.subarray(124, 136));
		const data = tar.subarray(at + 512, at + 512 + size);
		at += 512 + Math.ceil(size / 512) * 512;
		const type = String.fromCharCode(head[156]);
		if (type === "x") {
			for (const [, key, value] of data.toString("utf8").matchAll(/\d+ (path|linkpath)=([^\n]*)\n/g)) long[key as "path" | "linkpath"] = value;
			continue;
		}
		if (type === "L" || type === "K") {
			long[type === "L" ? "path" : "linkpath"] = text(data);
			continue;
		}
		if (type === "g") continue;
		const prefix = head.toString("latin1", 257, 262) === "ustar" ? text(head.subarray(345, 500)) : "";
		const name = long.path ?? `${prefix ? `${prefix}/` : ""}${text(head.subarray(0, 100))}`;
		yield { name: name.replace(/^\.?\/+/, "").replace(/\/+$/, ""), mode: number(head.subarray(100, 108)), type: TYPES[type] ?? "other", to: long.linkpath ?? text(head.subarray(157, 257)), data };
		long = {};
	}
}

/**
 * The first start's memory disk, as the kernel reads it: the system's archive
 * with `more` beside it. Everything in it belongs to root, as in the archive.
 */
export function firstDisk(system: Buffer, more: readonly { name: string; mode: number; data: Buffer }[]): Buffer {
	const pieces: Buffer[] = [];
	let last = 0;
	const add = (name: string, mode: number, data: Buffer, inode = (last += 1)) => {
		const named = Buffer.from(`${name}\0`);
		// Every one says that it has two names: a second name comes with its file's number and no data, and Ubuntu gives one program a hundred.
		const fields = [inode, mode, 0, 0, 2, 0, data.length, 0, 0, 0, 0, named.length, 0];
		const head = Buffer.concat([Buffer.from(`070701${fields.map((field) => field.toString(16).padStart(8, "0")).join("")}`), named]);
		pieces.push(head, Buffer.alloc((4 - (head.length % 4)) % 4), data, Buffer.alloc((4 - (data.length % 4)) % 4));
	};
	const files = new Map<string, { inode: number; mode: number }>();
	for (const file of archiveFiles(zlib.gunzipSync(system))) {
		const same = file.type === "same" ? files.get(file.to.replace(/^\.?\/+/, "")) : undefined;
		if (file.type === "folder") add(file.name || ".", 0o040000 | file.mode, Buffer.alloc(0));
		else if (file.type === "link") add(file.name, 0o120777, Buffer.from(file.to));
		else if (same) add(file.name, 0o100000 | same.mode, Buffer.alloc(0), same.inode);
		else if (file.type === "file") {
			add(file.name, 0o100000 | file.mode, file.data);
			files.set(file.name, { inode: last, mode: file.mode });
		}
	}
	const folders = new Set<string>();
	for (const { name, mode, data } of more) {
		for (let folder = path.posix.dirname(name); folder !== "." && !folders.has(folder); folder = path.posix.dirname(folder)) folders.add(folder);
		for (const folder of [...folders].sort()) if (name.startsWith(`${folder}/`)) add(folder, 0o040755, Buffer.alloc(0));
		add(name, 0o100000 | mode, data);
	}
	add("TRAILER!!!", 0, Buffer.alloc(0));
	return Buffer.concat(pieces);
}
