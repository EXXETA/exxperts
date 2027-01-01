import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { VoicePart } from "./call-notes/who-spoke.js";

/**
 * The voice models, held by a process of their own (voice-worker.mjs) that
 * starts with the first call or dictation and ends soon after the last one.
 */

/** How long the models stay after the last use: dictating again a moment later must not wait for them, an idle computer must not carry them. */
const IDLE_END_MS = 2 * 60_000;

/** "listen-better": the extra model of voice-better.ts. "apart": tells voices apart in a recording. */
export type ModelKind = "listen" | "listen-better" | "speak" | "apart";
type Ask = { kind: ModelKind; dir: string; samples?: Float32Array; text?: string; how?: Record<string, unknown> };
type Waiting = { resolve(result: unknown): void; reject(error: Error): void };
type Worker = { child: ChildProcess; waiting: Map<number, Waiting>; idle: NodeJS.Timeout | null };

let worker: Worker | null = null;
/** The microphones that are open. While one is, the models stay, however long nobody speaks. */
let users = 0;
let asks = 0;

function start(): Worker {
	const child = fork(fileURLToPath(new URL("./voice-worker.mjs", import.meta.url)), [], { execArgv: [], serialization: "advanced", stdio: ["ignore", "ignore", "ignore", "ipc"] });
	const started: Worker = { child, waiting: new Map(), idle: null };
	child.on("message", (message: { id: number; result?: unknown; error?: string }) => {
		const waiting = started.waiting.get(message.id);
		if (!waiting) return;
		started.waiting.delete(message.id);
		rest(started);
		if (message.error === undefined) waiting.resolve(message.result);
		else waiting.reject(new Error(message.error));
	});
	const ended = () => {
		if (worker === started) worker = null;
		if (started.idle) clearTimeout(started.idle);
		for (const waiting of started.waiting.values()) waiting.reject(new Error("The voice stopped unexpectedly. Try again."));
		started.waiting.clear();
	};
	child.on("error", ended);
	child.on("exit", ended);
	return started;
}

/** Counts down to the end once nothing is asked and no microphone is open. */
function rest(of: Worker): void {
	if (of.idle) clearTimeout(of.idle);
	of.idle = null;
	if (of.waiting.size > 0) return;
	// Only an answer still to come keeps the server's own process alive.
	of.child.unref();
	of.child.channel?.unref();
	if (users > 0) return;
	of.idle = setTimeout(() => end(of), IDLE_END_MS);
	of.idle.unref();
}

function end(of: Worker): void {
	if (worker === of) worker = null;
	of.child.kill("SIGKILL");
}

function ask<T>(what: Ask): Promise<T> {
	const to = (worker ??= start());
	const id = ++asks;
	return new Promise<T>((resolve, reject) => {
		to.waiting.set(id, { resolve: resolve as (result: unknown) => void, reject });
		if (to.idle) clearTimeout(to.idle);
		to.idle = null;
		to.child.ref();
		to.child.channel?.ref();
		// A process that is gone says so with its exit, which answers everything that waits.
		to.child.send({ id, ...what }, () => {});
	});
}

export async function loadModel(kind: ModelKind, dir: string): Promise<void> {
	await ask({ kind, dir });
}

/** What was said in this sound (16 kHz). */
export function hearWith(kind: "listen" | "listen-better", dir: string, samples: Float32Array): Promise<string> {
	return ask({ kind, dir, samples });
}

/** The parts of this sound (16 kHz) where one voice speaks, with its marks. */
export function tellApartWith(dir: string, samples: Float32Array): Promise<VoicePart[]> {
	return ask({ kind: "apart", dir, samples });
}

export function speakWith(dir: string, text: string, how: { sid: number; speed: number; numSteps: number; extra: { lang: string } }): Promise<{ samples: Float32Array; sampleRate: number }> {
	return ask({ kind: "speak", dir, text, how });
}

/** Keeps the models until the returned function is called. */
export function holdModels(): () => void {
	users++;
	let held = true;
	return () => {
		if (!held) return;
		held = false;
		users--;
		if (worker) rest(worker);
	};
}

/** The process that holds them now, for the smoke. */
export function modelsProcess(): number | undefined {
	return worker?.child.pid;
}

/** Before a model's files go away. */
export function endModels(): void {
	if (worker) end(worker);
}
