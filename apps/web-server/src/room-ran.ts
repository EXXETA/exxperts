import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { stripVTControlCharacters } from "node:util";

import type { BashOperations, ToolDefinition } from "@exxeta/exxperts-runtime";

import { persistentAgentRootPath } from "./persistent-room-workspace-policy.js";
import { writeRoomJson } from "./room-box/also-allowed.js";
import type { RoomRun, RunHeld } from "./room-computer-shapes.js";
import type { MadeFile } from "./room-folder-shapes.js";
import { isSharedServer } from "./server-hooks.js";

/**
 * What a room's commands ran, for the room's settings: the ones running now, in
 * memory with their output as it comes, and the last ones that ended, in
 * `<room>/runtime/commands-ran.json`. It holds the command as the person was
 * shown it and the end of what it printed, never more than the conversation
 * keeps, so it goes with its conversation (`forgetRoomRuns`) and its room.
 */

const RUNS_KEPT = 60;
const COMMAND_KEPT = 4_000;
const OUTPUT_KEPT = 6_000;
/** What is held of a running command's output: enough that the kept end survives its colour codes and its redrawn progress lines. */
const RAW_KEPT = 64 * 1024;
/** How far a cut may move to start on a whole line. */
const LINE_SOUGHT = 400;

interface LiveRun {
	run: RoomRun;
	raw: string;
	rawCut: boolean;
	decoder: StringDecoder;
	/** Its conversation was deleted while it ran: nothing of it is written any more. */
	forgotten?: true;
}

const live = new Map<string, Map<string, LiveRun>>();

const runsFile = (roomId: string): string => path.join(persistentAgentRootPath(roomId), "runtime", "commands-ran.json");

function stored(roomId: string): RoomRun[] {
	try {
		const { schemaVersion, runs } = JSON.parse(fs.readFileSync(runsFile(roomId), "utf8")) as { schemaVersion?: unknown; runs?: unknown };
		return schemaVersion === 1 && Array.isArray(runs) ? runs.filter((run): run is RoomRun => typeof run?.id === "string" && typeof run.command === "string" && typeof run.startedAt === "number" && typeof run.output === "string") : [];
	} catch {
		return [];
	}
}

function save(roomId: string, runs: readonly RoomRun[]): void {
	// The room may have been deleted while its command ran: its folder is never made again.
	if (!fs.existsSync(path.dirname(runsFile(roomId)))) return;
	writeRoomJson(runsFile(roomId), { schemaVersion: 1, runs: runs.slice(-RUNS_KEPT) });
}

/** Printed text as a terminal would leave it: no colour codes, and of a line redrawn in place only its last drawing. */
export function asPrinted(raw: string): string {
	return stripVTControlCharacters(raw)
		.replace(/\r+\n/g, "\n")
		.split("\n")
		.map((line) => line.slice(line.replace(/\r+$/, "").lastIndexOf("\r") + 1))
		.join("\n")
		.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}

function theEnd(raw: string, cut: boolean): Pick<RoomRun, "output" | "outputCut"> {
	const text = asPrinted(raw).trimEnd();
	if (text.length <= OUTPUT_KEPT) return { output: text, ...(cut ? { outputCut: true } : {}) };
	const from = text.length - OUTPUT_KEPT;
	const line = text.indexOf("\n", from);
	return { output: text.slice(line >= 0 && line - from < LINE_SOUGHT ? line + 1 : from), outputCut: true };
}

const asNow = ({ run, raw, rawCut }: LiveRun): RoomRun => ({ ...run, ...theEnd(raw, rawCut) });

/** The room's commands, the newest first. One the file calls running that this process doesn't run was cut off with the app. */
export function readRoomRuns(roomId: string): RoomRun[] {
	const running = live.get(roomId);
	return stored(roomId).map((run): RoomRun => {
		const now = running?.get(run.id);
		return now ? asNow(now) : run.outcome === "running" ? { ...run, outcome: "stopped", cutOff: true } : run;
	}).reverse();
}

/** A deleted conversation takes what it ran with it; with none named, all of it goes. */
export function forgetRoomRuns(roomId: string, conversationId?: string): void {
	const goes = (run: RoomRun) => conversationId === undefined || run.conversationId === conversationId;
	for (const each of live.get(roomId)?.values() ?? []) if (goes(each.run)) each.forgotten = true;
	const all = stored(roomId);
	const kept = all.filter((run) => !goes(run));
	if (kept.length < all.length) save(roomId, kept);
}

/** The room and the conversation a call runs in, from its session's file: `<room>/runtime/pi-sessions/<conversation>.….jsonl`. */
function whereItRuns(ctx: unknown): { roomId: string; conversationId: string } | null {
	if (isSharedServer()) return null;
	const file = (ctx as { sessionManager?: { getSessionFile?: () => string | undefined } } | undefined)?.sessionManager?.getSessionFile?.();
	const [conversationId] = path.basename(file ?? "").split(".");
	const roomId = path.basename(path.resolve(file ?? "", "..", "..", ".."));
	return file && conversationId && path.dirname(file) === path.join(persistentAgentRootPath(roomId), "runtime", "pi-sessions") ? { roomId, conversationId } : null;
}

/** One call of a command tool, and the run it started. */
interface Call { roomId: string; conversationId: string; command: string; doing?: string; run?: LiveRun }

function begin({ roomId, conversationId, command, doing }: Call, held: RunHeld): LiveRun {
	const started: LiveRun = {
		run: { id: randomUUID(), conversationId, command: command.slice(0, COMMAND_KEPT), ...(command.length > COMMAND_KEPT ? { commandCut: true } : {}), ...(doing ? { doing } : {}), startedAt: Date.now(), outcome: "running", output: "", held },
		raw: "",
		rawCut: false,
		decoder: new StringDecoder("utf8"),
	};
	if (!live.has(roomId)) live.set(roomId, new Map());
	live.get(roomId)!.set(started.run.id, started);
	// Written as it starts, so one the app's end cuts off is still told.
	save(roomId, [...stored(roomId), started.run]);
	return started;
}

function heard(run: LiveRun, chunk: Buffer): void {
	run.raw += run.decoder.write(chunk);
	if (run.raw.length <= 2 * RAW_KEPT) return;
	run.raw = run.raw.slice(-RAW_KEPT);
	run.rawCut = true;
}

/** Its end, as the command's own process told it: the exit code, or the error the runtime and the boxes stop one with. */
function settle({ run }: LiveRun, end: { exitCode: number | null } | { error: unknown; stopped: boolean }): void {
	run.endedAt = Date.now();
	if ("exitCode" in end) {
		run.outcome = end.exitCode === 0 ? "done" : "failed";
		if (end.exitCode !== null && end.exitCode !== 0) run.exitCode = end.exitCode;
		return;
	}
	const limit = /^timeout:(\d+(?:\.\d+)?)$/.exec(end.error instanceof Error ? end.error.message : "");
	run.outcome = end.stopped && !limit ? "stopped" : "failed";
	if (limit) run.timeLimit = Number(limit[1]);
}

function finish(roomId: string, ended: LiveRun, ran: boolean, made: MadeFile[] | undefined): void {
	const running = live.get(roomId);
	running?.delete(ended.run.id);
	if (running?.size === 0) live.delete(roomId);
	const others = stored(roomId).filter((run) => run.id !== ended.run.id);
	// One that started nothing, as when the protection didn't start, leaves no trace here either.
	save(roomId, ran && !ended.forgotten ? [...others, { ...asNow(ended), ...(made?.length ? { made } : {}) }] : others);
}

interface RunRecorder {
	/** The layer that runs a command, telling the record what it prints and how it ends. */
	operations(operations: BashOperations, held: RunHeld): BashOperations;
	/** The tool around that layer: one call is one entry, by the command the person was shown. */
	tool(tool: ToolDefinition<any, any>, started: (toolCallId: string) => boolean): ToolDefinition<any, any>;
}

/** The record of one session's command tools. A command run outside a call, as the app's own step before one, is nobody's to see and is left out. */
export function runRecorder(warn: (raw: string) => void): RunRecorder {
	const asked = new AsyncLocalStorage<Call>();
	// What a person sees of a command never decides whether it runs.
	const kept = <T>(step: () => T): T | undefined => {
		try {
			return step();
		} catch (error) {
			warn(`the record of the room's commands was not written: ${(error as NodeJS.ErrnoException).code ?? "Error"}`);
			return undefined;
		}
	};
	return {
		operations: (operations, held) => ({
			async exec(command, cwd, options) {
				const call = asked.getStore();
				const run = call && !call.run ? kept(() => begin(call, held)) : undefined;
				if (!call || !run) return operations.exec(command, cwd, options);
				call.run = run;
				try {
					const end = await operations.exec(command, cwd, {
						...options,
						onData: (chunk) => {
							heard(run, chunk);
							options.onData(chunk);
						},
					});
					settle(run, end);
					return end;
				} catch (error) {
					settle(run, { error, stopped: options.signal?.aborted === true });
					throw error;
				}
			},
		}),
		tool: (tool, started) => ({
			...tool,
			async execute(toolCallId, params, signal, onUpdate, ctx) {
				const where = whereItRuns(ctx);
				if (!where) return tool.execute(toolCallId, params, signal, onUpdate, ctx);
				const { command = "", doing } = (params ?? {}) as { command?: unknown; doing?: unknown };
				const call: Call = { ...where, command: String(command), ...(typeof doing === "string" ? { doing: doing.slice(0, 200) } : {}) };
				let made: MadeFile[] | undefined;
				try {
					const result = await asked.run(call, () => tool.execute(toolCallId, params, signal, onUpdate, ctx));
					made = (result as { details?: { madeFiles?: MadeFile[] } }).details?.madeFiles;
					return result;
				} finally {
					const { run } = call;
					if (run) kept(() => finish(call.roomId, run, started(toolCallId), made));
				}
			},
		}),
	};
}
