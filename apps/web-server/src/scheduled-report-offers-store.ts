// What a room offered about its tasks and what the person said: <room>/runtime/report-offers.json. It holds ids, times and
// a fingerprint, never a task's words. A task that has gone leaves with the next write.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import type { OfferedTiming, ReportOfferAnswer } from "./scheduled-report-offers-view.js";

/** An answer, with what Undo puts back: how the task stood, and its `updatedAt` once it was changed. */
export interface Answered { said: ReportOfferAnswer; before?: OfferedTiming; after?: string }
export interface TaskOffers {
	/** Offered once for a task, whatever becomes of it: `at` is when, `count` how many reports lay unopened then. */
	unread?: { at: string; count: number; answered?: Answered };
	/** `was`: the fingerprint of the task's words the answer was given for. New words may name a new day. */
	over?: { was: string; answered: Answered };
}

const fileOf = (roomId: string): string => path.join(createPersistentAgentInstance(roomId).runtimeDir(), "report-offers.json");

/** One that can't be read holds nothing: a task may then be offered once more. */
export function readReportOffers(roomId: string): Record<string, TaskOffers> {
	try {
		const kept = JSON.parse(fs.readFileSync(fileOf(roomId), "utf-8"));
		return kept?.schemaVersion === 1 && kept.tasks && typeof kept.tasks === "object" ? kept.tasks : {};
	} catch {
		return {};
	}
}

export function writeReportOffers(roomId: string, tasks: Record<string, TaskOffers>, there: readonly string[]): void {
	// A room deleted meanwhile stays deleted: writing here would bring its folder back.
	if (!fs.existsSync(path.join(createPersistentAgentInstance(roomId).rootDir, "agent.json"))) return;
	const file = fileOf(roomId);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomic(file, `${JSON.stringify({ schemaVersion: 1, tasks: Object.fromEntries(Object.entries(tasks).filter(([id]) => there.includes(id))) }, null, 2)}\n`);
}
