/**
 * What a job's commands made, given to the person: noted while the job works, copied into the room's folder once it is
 * done and everything it started has ended, so nothing can change a file while it is copied. A copy is a new, plain file:
 * it replaces none, carries no right to run and has the system's mark of files from elsewhere, as an imported one has.
 */
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { ToolDefinition } from "@exxeta/exxperts-runtime";
import { Type } from "typebox";
import { markFromOutside } from "../from-outside-mark.js";
import { resolvePersistentRoomCapabilityPolicy } from "../persistent-room-workspace-policy.js";
import { fencePath, roomFence } from "../room-files.js";
import { changeRoomJob, jobEnded, type RoomJob } from "./jobs-store.js";

export const HAND_OVER_TOOL_NAME = "hand_over_file";
const FILES_MAX = 12;
const BYTES_MAX = 500 * 1024 * 1024;
const NAME_MAX = 120;
const SAME_NAME_MAX = 99;

/** A file a job is to give the person: where it lies in the job's folder, and the name it gets. `ours`: the app made it, in a folder no command reaches. */
export interface HandedOver { from: string; name: string; ours?: true }

/** The name as every system takes it, or why there is none. */
export function plainName(raw: string): string {
	const base = raw.split(/[\\/]/).pop()!.normalize("NFC").replace(/[\p{C}<>:"|?*]/gu, " ").replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "");
	const ending = path.extname(base).slice(0, 12);
	return `${base.slice(0, base.length - path.extname(base).length).slice(0, NAME_MAX - ending.length).trim()}${ending}`;
}

/** Opens a finished file by its own place: never through a link, and never a second name of a file that lies elsewhere. */
function openFinished(work: string, from: string): { fd: number; size: number } | { why: string; /** It may be there all the same: another program holds it just now, say. */ unsure?: true } {
	const folder = fs.realpathSync.native(work);
	const place = path.resolve(folder, from);
	if (path.isAbsolute(from) || !place.startsWith(`${folder}${path.sep}`)) return { why: "it isn't in this job's folder; copy it there first" };
	let fd: number;
	try {
		if (fs.realpathSync.native(place) !== place) return { why: "it is a link; hand over the file itself" };
		fd = fs.openSync(place, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
	} catch (error) {
		const gone = ["ENOENT", "ENOTDIR", "ELOOP"].includes((error as NodeJS.ErrnoException).code ?? "");
		return { why: "there is no such file in this job's folder", ...(gone ? {} : { unsure: true as const }) };
	}
	const stat = fs.fstatSync(fd);
	const why = !stat.isFile() ? "it isn't a file; pack a folder as a zip" : stat.nlink > 1 ? "it has a second name elsewhere; copy it first" : stat.size === 0 ? "it is empty" : stat.size > BYTES_MAX ? "it is over 500 MB" : null;
	if (!why) return { fd, size: stat.size };
	fs.closeSync(fd);
	return { why };
}

const said = (text: string) => ({ content: [{ type: "text" as const, text }], details: {} });

/**
 * Kept until the job is done. The same file is given once, under its last name, and so is one the app made again under its
 * name. Two files of one name from two places are both given, unless the earlier one is no longer there (`stands`). Says what the person gets.
 */
export function noteHandOver(roomId: string, jobId: string, file: HandedOver, stands: (other: HandedOver) => boolean = () => true): string {
	let full = false, namesake: HandedOver | undefined;
	const sameName = (each: HandedOver) => each.name.toLowerCase() === file.name.toLowerCase();
	const again = (each: HandedOver) => each.ours === file.ours && (each.from === file.from || (file.ours === true && sameName(each)));
	const job = changeRoomJob(roomId, jobId, (now) => {
		if (jobEnded(now)) return null;
		const others = (now.toHandOver ?? []).filter((each) => !again(each) && (!sameName(each) || stands(each)));
		namesake = others.find(sameName);
		full = others.length >= FILES_MAX;
		return full ? null : { ...now, toHandOver: [...others, file] };
	});
	if (full) throw new Error(`Not handed over: ${FILES_MAX} files are the most. Pack them as one zip.`);
	if (!job) throw new Error("The job has ended.");
	if (!namesake) return `The person gets it as “${file.name}” in the room's folder once the job is done.`;
	return `The person gets two files of this name in the room's folder once the job is done: “${file.name}” is the one from before${namesake.ours ? "" : ` (${namesake.from})`}, and this one gets a number after its name. Better give it a name that tells them apart${namesake.ours ? "" : "; if it replaces the one from before, delete that one and hand this over again"}.`;
}

export function createHandOverTool(roomId: string, jobId: string, work: string): ToolDefinition<any, any> {
	return {
		name: HAND_OVER_TOOL_NAME,
		label: "hand over a file",
		description: "Give the person a finished file you made with a command in this job's folder. Open it and check it first. It is put into the room's folder when the job is done, beside what is there and never over it. Only what they asked for: no scripts, drafts or data in between.",
		parameters: Type.Object({
			file: Type.String({ description: "Its path in this job's folder" }),
			name: Type.Optional(Type.String({ description: "The name they should see, with its ending; else the file's own. Called again with another name, it gets that one" })),
		}),
		execute: async (_id: string, params: { file: string; name?: string }) => {
			const opened = openFinished(work, params.file);
			if ("why" in opened) throw new Error(`Not handed over: ${opened.why}.`);
			fs.closeSync(opened.fd);
			const name = plainName(params.name?.trim() || params.file);
			if (!name) throw new Error("Not handed over: give it a name.");
			const from = path.normalize(params.file);
			const stands = (other: HandedOver) => {
				if (other.ours) return true;
				const there = openFinished(work, other.from);
				if ("fd" in there) fs.closeSync(there.fd);
				return "fd" in there || there.unsure === true;
			};
			return said(`Noted. ${noteHandOver(roomId, jobId, { from, name }, stands)} Name it in your result, and leave the file where it is.`);
		},
	};
}

/** What came of handing over: the files the person has now, and those they don't. */
export interface HandOver { made: { path: string }[]; lost: HandedOver[] }

/** Copies what the job noted into the room's folder. Called once its box has ended. `ours`: where the files lie that the app made. */
export async function handOver(job: RoomJob, threadId: string, work: string, ours: string): Promise<HandOver> {
	const made: HandOver["made"] = [], lost: HandedOver[] = [];
	for (const each of job.toHandOver ?? []) {
		const { from, name, ours: byApp } = each;
		const file = await copyOver(job.roomId, threadId, byApp ? ours : work, from, name).catch((error: Error) => {
			console.warn(`[jobs] a finished file could not be handed over (${job.id}): ${error.message}`);
			return null;
		});
		if (file) made.push({ path: file });
		else lost.push(each);
	}
	return { made, lost };
}

/** Whether the job's own copy still lies there. Only a file that is surely gone is none: a drive that doesn't answer says nothing. */
export function stillThere({ from, ours: byApp }: HandedOver, work: string, ours: string): boolean {
	try {
		fs.lstatSync(path.resolve(byApp ? ours : work, from));
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code !== "ENOENT";
	}
}

async function copyOver(roomId: string, threadId: string, work: string, from: string, name: string): Promise<string> {
	const opened = openFinished(work, from);
	if ("why" in opened) throw new Error(opened.why);
	try {
		const { policy } = resolvePersistentRoomCapabilityPolicy(roomId, threadId);
		if (!policy) throw new Error("the room has no folder now");
		const fence = roomFence(policy, () => []);
		const ending = path.extname(name), stem = name.slice(0, name.length - ending.length);
		for (let count = 1; count <= SAME_NAME_MAX; count += 1) {
			// By the room's own rules for writing: a name other programs run things from, or a secret's, is refused.
			const place = fencePath(fence, path.join(fence.room?.path ?? "", count === 1 ? name : `${stem} ${count}${ending}`), "write");
			if (place.exists) continue;
			let to: number;
			try {
				to = fs.openSync(place.real, "wx", 0o600);
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
				throw error;
			}
			try {
				// Marked while it is still empty, so there is no moment in which it could be opened without.
				await markFromOutside([place.real]);
				await pipeline(fs.createReadStream("", { fd: opened.fd, autoClose: false, start: 0 }), fs.createWriteStream("", { fd: to, autoClose: false }));
				return place.real;
			} catch (error) {
				fs.rmSync(place.real, { force: true });
				throw error;
			} finally {
				fs.closeSync(to);
			}
		}
		throw new Error("too many files of that name");
	} finally {
		fs.closeSync(opened.fd);
	}
}
