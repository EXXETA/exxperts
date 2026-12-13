// One pass at start-up over every desktop room: a learn that a restart of the
// app cut mid-work goes on once by itself, on the model it started with. Each
// kind finds its own cut runs and marks the ones it continued. Memorize, Review
// and Remember still register, but are gone on the desktop and never continue
// here; nothing continues on a shared server.

import type { PersistentAgentModelLock } from "./persistent-agent-ai-profiles.js";
import { listPersistentAgentIds } from "./persistent-agent-status.js";
import { createRoomModelCatalog } from "./room-models.js";
import { isSharedServer } from "./server-hooks.js";

export type StartupResumeKind = "memorize" | "review" | "remember" | "chat-learn";

/** What still continues on the desktop, where only learning runs by itself. */
const DESKTOP_RESUMES: ReadonlySet<StartupResumeKind> = new Set(["chat-learn"]);

const resumes = new Map<StartupResumeKind, (agentId: string) => Promise<void>>();

/** Each kind registers once at import. resume finds its own cut runs in the room and continues each at most once, on the model it started with. */
export function registerStartupResume(kind: StartupResumeKind, resume: (agentId: string) => Promise<void>): void {
	resumes.set(kind, resume);
}

/** Whether a cut run may continue on the model it started with: one that can't run now leaves the stopped card, and no other model is asked. */
export function startedModelCanRun(lock: Pick<PersistentAgentModelLock, "provider" | "model">): boolean {
	try {
		return createRoomModelCatalog().availability({ provider: lock.provider, model: lock.model }, "memory").ok;
	} catch {
		return false;
	}
}

/** index.ts calls it once after start, in the background: rooms one at a time, never in front of a request, never on a shared server. */
export async function runStartupResumes(): Promise<void> {
	if (isSharedServer()) return;
	for (const agentId of listPersistentAgentIds()) {
		for (const [kind, resume] of resumes) {
			// Memorize, Review and Remember are gone on the desktop: one a restart cut before the update stays as it is, and nothing is paid again.
			if (!DESKTOP_RESUMES.has(kind)) continue;
			try {
				await resume(agentId);
			} catch (error) {
				// A room whose run can't continue keeps its stopped card; the next room still gets its turn.
				console.error(`[memory-resume] a cut ${kind} in ${agentId} did not continue: ${(error as Error)?.name ?? "Error"}`);
			}
		}
	}
}
