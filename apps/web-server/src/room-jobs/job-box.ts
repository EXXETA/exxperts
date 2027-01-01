/**
 * Commands of a long job, so that it can make the file it was asked for. Nobody watches them and nobody can be asked, so
 * they have less than the chat's: a box and a folder of the job's own, which is all they change; the room's folder to
 * read; no internet; and nothing they start outlives the job's turn. What is finished is copied into the room's folder
 * once everything has ended (job-hand-over.ts).
 *
 * Only where this computer's box is the one that was proven to hold (box-probe.ts) and the room's own commands run in it
 * without a question. Never on a shared server, and not in a scheduled task.
 */
import fs from "node:fs";
import path from "node:path";
import type { ToolDefinition } from "@exxeta/exxperts-runtime";
import { commandRunsWithoutAsking } from "../persistent-room-bash-settings.js";
import { persistentRoomProtection, protectionJudgesFolder } from "../persistent-room-protection.js";
import { PERSISTENT_ROOM_BASH_TOOL_NAME } from "../persistent-room-tool-policy.js";
import { resolvePersistentRoomEffectiveWorkspacePolicy } from "../persistent-room-workspace-policy.js";
import { roomBoxHoldsFiles } from "../room-box/box-available.js";
import { type BoxQuestions, RoomBox } from "../room-box/box-session.js";
import { conversationFolder } from "../room-box/windows/windows-engine.js";
import { createRoomCommandTools } from "../room-command-tool.js";
import { roomFence } from "../room-files.js";
import { RoomPython } from "../room-python/room-python.js";
import { isSharedServer } from "../server-hooks.js";
import { createHandOverTool } from "./job-hand-over.js";
import { readRoomJob, roomJobFolder } from "./jobs-store.js";

/** The one switch: with `false` a job runs no commands anywhere, and its card offers to have the file made instead. */
const JOBS_RUN_COMMANDS = true;

const COMMANDS_OFF = "This room's settings changed: this job can't run commands any more. Finish without them, or say what is missing.";
const NOBODY: BoxQuestions = { canAsk: () => false, askSite: () => Promise.reject(new Error("nobody watches a long job's commands")), closeSiteCards: () => {} };

/** The job's box: what its commands and its file tools keep while they run, and the folder its commands work in. */
const boxFolder = (roomId: string, jobId: string): string => path.join(roomJobFolder(roomId, jobId), "box");
/** Where the app keeps the spreadsheets it makes for a job (job-spreadsheet.ts), out of its commands' reach. */
export const sheetsFolder = (roomId: string, jobId: string): string => path.join(roomJobFolder(roomId, jobId), "sheets");
export const workFolder = (roomId: string, jobId: string): string => path.join(roomJobFolder(roomId, jobId), "work");

/** The room's folder, where a job of this chat may put a file it made now, with commands or without; null where it may not. */
export function jobFilesRoomFolder(roomId: string, threadId: string): string | null {
	if (isSharedServer()) return null;
	try {
		const { workspaceAccessMode, allowedToolNames, policy } = resolvePersistentRoomEffectiveWorkspacePolicy(roomId, threadId);
		if (!policy || workspaceAccessMode !== "localFiles" || !allowedToolNames.includes("write")) return null;
		const fence = roomFence(policy, () => []);
		return fence.refused || fence.room?.access !== "write" ? null : fence.room.path;
	} catch {
		return null;
	}
}

/** The room's folder, where a job of this chat may run commands now; null where it may not. */
export function jobCommandsRoomFolder(roomId: string, threadId: string): string | null {
	if (!JOBS_RUN_COMMANDS || isSharedServer() || !roomBoxHoldsFiles()) return null;
	try {
		const judged = protectionJudgesFolder() ? conversationFolder(roomId, threadId) : undefined;
		const protection = persistentRoomProtection(roomId, { folder: judged });
		if (protection.state !== "on") return null;
		if (!resolvePersistentRoomEffectiveWorkspacePolicy(roomId, threadId).bashEnabled) return null;
		// A person who wants to be asked before each command is asked by nobody here.
		if (!commandRunsWithoutAsking(roomId, protection, {}, judged)) return null;
		// The finished file goes into the room's folder, so the room must be allowed to put files there.
		return jobFilesRoomFolder(roomId, threadId);
	} catch {
		return null;
	}
}

export interface JobCommands {
	box: RoomBox;
	tools: ToolDefinition<any, any>[];
}

const about = (room: string): string => ` Here it runs in this job's own folder, which starts empty and is gone once the job is done. There is no internet, and nothing keeps running after a turn of the job. The room's folder is ${room}: read it and copy from it, nothing in it can be changed. A finished file reaches the person only with hand_over_file.`;

/** The box a job's turn works in, its commands among it where the room has them. */
export function openJobBox(roomId: string, jobId: string, threadId: string): JobCommands {
	const warn = (detail: Record<string, unknown>, message: string) => console.warn(`[jobs] ${message}`, detail);
	const room = jobCommandsRoomFolder(roomId, threadId);
	const box = boxFolder(roomId, jobId);
	const common = { roomId, conversationId: () => threadId, questions: NOBODY, rights: () => ({ canChangeFiles: false, skillFolders: [] }), warn };
	if (!room) return { box: new RoomBox({ ...common, own: { box } }), tools: [] };
	const work = workFolder(roomId, jobId);
	fs.mkdirSync(work, { recursive: true, mode: 0o700 });
	const python = new RoomPython(warn);
	const mine = new RoomBox({ ...common, own: { box, work }, python: () => python.forCommand() });
	// Read at each command: a job that was deleted, or whose room has no commands any more, runs none.
	const off = () => (readRoomJob(roomId, jobId) && jobCommandsRoomFolder(roomId, threadId) !== null ? null : COMMANDS_OFF);
	// Made beside the command tool and never given to a job: there is no way out of its box.
	const outside = { questions: { canAsk: () => false, askOutside: () => Promise.resolve(false) }, setOffered: () => {} };
	const { tools } = createRoomCommandTools(work, { box: mine, outside }, off, { kind: "bash" }, (line) => warn({}, line), { room: python, plainSetup: "" });
	const bash = tools.find((tool) => tool.name === PERSISTENT_ROOM_BASH_TOOL_NAME)!;
	return { box: mine, tools: [{ ...bash, description: `${bash.description}${about(room)}` }, createHandOverTool(roomId, jobId, work)] };
}
