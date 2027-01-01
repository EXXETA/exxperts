/**
 * Notices that this computer slept, or that exxperts was closed, and for how long: what was due then runs once when it is
 * back, and All rooms says so. A computer asleep stops every timer, so a beat that comes far too late is the sleep.
 */
import fs from "node:fs";
import os from "node:os";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { ensureProductAppStateRoot, productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { lookForDueTasksNow } from "./schedule-soon.js";

/** A time when nothing here could run, in milliseconds. */
export interface TimeAway { from: number; to: number; why: "slept" | "closed" }

const FILE = () => productAppStatePath("time-away.json");
/** A beat this late was no busy moment: the computer slept. Shorter only for a smoke, which stops the server for a while. */
const SLEPT_MS = Number(process.env.EXXPERTS_TEST_SLEPT_MS) || 2 * 60_000;
const BEAT_MS = Math.min(10_000, SLEPT_MS / 4);
/** How often the file learns that exxperts still runs. A crash is known this exactly. */
const WRITE_MS = 5 * 60_000;
const KEPT_MS = 24 * 60 * 60_000;
/** After a sleep the network takes a moment to come back, and a task that starts before it fails for nothing. */
const NETWORK_MS = { atLeast: 5_000, atMost: 60_000 };

let clock = (): number => Date.now();
let networkUp = (): boolean => Object.values(os.networkInterfaces()).some((addresses) => addresses?.some((address) => !address.internal && !address.address.startsWith("fe80:")));
/** Whether this computer has any network, as far as it knows itself. */
export const hasNetwork = (): boolean => networkUp();
/** Smokes only: a clock that jumps, and a network that comes back when they say. */
export function asleepForSmoke(own: { clock?: () => number; networkUp?: () => boolean }): void {
	clock = own.clock ?? clock;
	networkUp = own.networkUp ?? networkUp;
}

let away: TimeAway[] = [];
let lastBeat = 0;
let lastWritten = 0;
let timer: ReturnType<typeof setInterval> | undefined;

function write(): void {
	lastWritten = clock();
	try {
		ensureProductAppStateRoot();
		writeFileAtomic(FILE(), `${JSON.stringify({ seenAt: lastBeat, away })}\n`, { mode: 0o600 });
	} catch (error) {
		console.warn(`[asleep] when exxperts ran could not be written: ${error instanceof Error ? error.name : "Error"}`);
	}
}

function add(time: TimeAway): void {
	away = [...away, time].filter(({ to }) => clock() - to < KEPT_MS);
	write();
}

function beat(): void {
	if (!timer) return;
	const now = clock(), last = lastBeat;
	lastBeat = now;
	if (now - last >= SLEPT_MS) {
		add({ from: last, to: now, why: "slept" });
		// Also where the scheduler's own look came first and stood back (stillWaking).
		setTimeout(lookForDueTasksNow, NETWORK_MS.atLeast + 500).unref();
	} else if (now - lastWritten >= WRITE_MS || now < last) write();
}

/** The times away of the last day, the newest last. */
export function timesAway(): readonly TimeAway[] {
	beat();
	return away;
}

/** The newest time this computer slept. Two are told apart by what they are, never by the clock now, which may have been set back since. */
export const lastSleep = (): TimeAway | undefined => timesAway().filter(({ why }) => why === "slept").at(-1);

/** Just awake, with the network not back yet: what would ask an AI waits for the next look. */
export function stillWaking(): boolean {
	const woke = timesAway().at(-1);
	if (woke?.why !== "slept") return false;
	const since = clock() - woke.to;
	// The clock was set back since: how long ago it woke isn't known, and tasks don't wait for the old time to come round.
	if (since < 0) return false;
	return since < NETWORK_MS.atLeast || (since < NETWORK_MS.atMost && !networkUp());
}

export function startNoticingSleep(): { stop(): void } {
	const now = clock();
	let seenAt = 0;
	try {
		const kept = JSON.parse(fs.readFileSync(FILE(), "utf8")) as { seenAt?: unknown; away?: unknown };
		if (typeof kept.seenAt === "number") seenAt = kept.seenAt;
		if (Array.isArray(kept.away)) away = kept.away.filter((time): time is TimeAway => typeof time?.from === "number" && typeof time.to === "number" && (time.why === "slept" || time.why === "closed"));
	} catch {
		// The first start, or a file cut short: nothing is known of before.
	}
	lastBeat = now;
	timer = setInterval(beat, BEAT_MS);
	timer.unref?.();
	if (seenAt && now - seenAt >= SLEPT_MS) add({ from: seenAt, to: now, why: "closed" });
	else write();
	return {
		stop: () => {
			if (!timer) return;
			clearInterval(timer);
			timer = undefined;
			lastBeat = clock();
			write();
		},
	};
}
