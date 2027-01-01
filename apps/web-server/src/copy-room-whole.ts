import { normalizePersistentAgentScaffoldInput } from "./persistent-agent-create.js";
import { type AgentJson, isValidPersistentAgentId } from "./persistent-agent-store.js";

/**
 * What a room must have to come in from a copy, asked where one is brought in and where one is saved. A room that lacks
 * it has the whole file refused there, so it stays out of a copy and is named (copy-save.ts).
 */

/** The files no room can be without. */
export const NEEDED = ["agent.json", "L1a.md", "L1b/current.md"] as const;

export const scaffoldOf = (meta: Partial<AgentJson>) => ({ displayName: meta.displayName, description: meta.description, role: meta.role, templateId: meta.templateId, mode: meta.mode, user: meta.user });

/** The room's name by its own card, or null where the card isn't one of this room. */
export function nameOnCard(id: string, meta: Partial<AgentJson>): string | null {
	let name: string;
	try {
		name = normalizePersistentAgentScaffoldInput(scaffoldOf(meta)).displayName;
	} catch {
		return null;
	}
	return isValidPersistentAgentId(id) && (meta.agentId ?? meta.id) === id && Number.isFinite(meta.createdAt) ? name : null;
}
