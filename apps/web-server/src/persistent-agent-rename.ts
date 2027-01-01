import fs from "node:fs";
import path from "node:path";
import type { PersistentAgentId } from "./persistent-agent-types.js";
import { type AgentJson, assertPersistentRoomNotHeldByAnotherProcess, createPersistentAgentInstance, isPersistentAgentArchived, writeFileAtomic } from "./persistent-agent-store.js";
import { assertPersistentAgentDisplayNameAvailable, collapseHumanWhitespace, normalizePersistentAgentDisplayName } from "./persistent-agent-create.js";
import type { RoomViewer } from "./persistent-agent-status.js";
import { refuseContentWriteOf } from "./room-content-source.js";
import { restoreMemoryFile, type MemoryEditEventRecord } from "./memory-entries-store.js";

export interface PersistentAgentRenameResult {
	agentId: PersistentAgentId;
	displayName: string;
	previousDisplayName: string;
	updatedAt: number;
	dryRun: boolean;
	/** True only when both constitution anchors (heading + Identity line) matched the old name and were rewritten. */
	constitutionUpdated: boolean;
	constitutionAnchors: { heading: boolean; identity: boolean };
	/** True when the app's own lines at the top of L1b/current.md took the new name (apply mode). A note never does. */
	memoryUpdated: boolean;
	/** Agent-root-relative path of the pre-rename L1b archive copy, when memory was rewritten. */
	archivedL1b: string | null;
}

/**
 * The learned memory with the new name in the two lines the app itself wrote when the room was made (genericL1b): the
 * room's name among its dates, and the sentence a room with no notes yet starts from. Null where neither says the old
 * name. Every other word is a note, a topic or a page, and stays: a room called "Lisbon trip" holds notes on a trip to
 * Lisbon, and calling the room "Portugal trip" does not move the trip.
 */
export function withNewNameInAppLines(l1b: string, oldName: string, newName: string): string | null {
	const own = [
		[`- Agent display name: ${oldName}`, `- Agent display name: ${newName}`, true],
		[`What is known so far comes from the scaffolded identity: **${oldName}** works with **`, `What is known so far comes from the scaffolded identity: **${newName}** works with **`, false],
	] as const;
	const next = l1b.split("\n").map((line) => {
		for (const [before, after, whole] of own) {
			if (whole ? line.trimEnd() === before : line.startsWith("Durable understanding is still forming.") && line.includes(before)) return line.replace(before, () => after);
		}
		return line;
	}).join("\n");
	return next === l1b ? null : next;
}

/** The constitution with the new name at its two anchors, and which of them said the old name or say the new one already. */
export function constitutionWithNewName(l1a: string, oldName: string, newName: string): { l1a: string; headingUpdated: boolean; identityUpdated: boolean } {
	let headingUpdated = false, identityUpdated = false;
	let next = l1a;
	// Anchor 1: the line-1 constitution heading.
	const lines = next.split("\n");
	const firstLineHadCr = lines[0]?.endsWith("\r") ?? false;
	const firstLine = firstLineHadCr ? lines[0].slice(0, -1) : (lines[0] ?? "");
	if (firstLine === `# ${oldName} Constitution`) {
		lines[0] = `# ${newName} Constitution${firstLineHadCr ? "\r" : ""}`;
		next = lines.join("\n");
		headingUpdated = true;
	} else if (firstLine === `# ${newName} Constitution`) {
		// Already carries the new name (a prior partially-applied rename); report it as
		// current so a retry does not claim "constitution not updated" when it was.
		headingUpdated = true;
	}
	// Anchor 2: the first "You are **<oldName>**" inside the Identity section only.
	const identityHeading = /^##[ \t]+Identity[ \t]*\r?$/m.exec(next);
	if (identityHeading && identityHeading.index != null) {
		const sectionStart = identityHeading.index + identityHeading[0].length;
		const rest = next.slice(sectionStart);
		const nextHeading = /^##\s+/m.exec(rest);
		const sectionEnd = nextHeading?.index == null ? next.length : sectionStart + nextHeading.index;
		const section = next.slice(sectionStart, sectionEnd);
		const anchor = `You are **${oldName}**`;
		const at = section.indexOf(anchor);
		if (at >= 0) {
			const rewritten = section.slice(0, at) + `You are **${newName}**` + section.slice(at + anchor.length);
			next = next.slice(0, sectionStart) + rewritten + next.slice(sectionEnd);
			identityUpdated = true;
		} else if (section.includes(`You are **${newName}**`)) {
			// Same as the heading: a prior partially-applied rename already rewrote it.
			identityUpdated = true;
		}
	}
	return { l1a: next, headingUpdated, identityUpdated };
}

/**
 * Renames a room's display name. The agent id never changes (everything on
 * disk keys on id). The L1a constitution is updated only at two deterministic
 * anchors matched against the CURRENT stored displayName: the line-1 heading
 * `# <name> Constitution` and the first `You are **<name>**` occurrence inside
 * the Identity section. Anchors that do not match (user-customized
 * constitution) are left untouched and reported via constitutionUpdated.
 *
 * In the learned memory (L1b/current.md) only the two lines the app wrote
 * itself follow (withNewNameInAppLines), and the previous file is archived to
 * the room's l1bArchiveDir first. Notes, topics, pages, events and thread files
 * keep every word: every answer is told the room's name of today beside them
 * (buildPersistentAgentCurrentIdentitySection). L0/L2 and layer titles are
 * generated from agent.json at session boot, and section_registry.json carries
 * only fixed system section descriptions.
 */
export function renamePersistentAgent(agentIdRaw: string, displayNameRaw: unknown, options: { dryRun?: boolean; viewer?: RoomViewer } = {}): PersistentAgentRenameResult {
	// A rename rewrites the memory's name lines, which a linked room reads from the room it is linked to.
	refuseContentWriteOf(agentIdRaw);
	const instance = createPersistentAgentInstance(agentIdRaw);
	if (!fs.existsSync(instance.rootDir)) {
		const error = new Error(`persistent agent not found: ${instance.agentId}`);
		(error as any).statusCode = 404;
		throw error;
	}
	const meta = instance.readAgentJson();
	if (!meta) {
		const error = new Error("agent.json is missing or invalid JSON");
		(error as any).statusCode = 409;
		throw error;
	}
	if (meta.id && meta.id !== instance.agentId) {
		const error = new Error(`agent.json id mismatch: ${meta.id}`);
		(error as any).statusCode = 409;
		throw error;
	}
	if (isPersistentAgentArchived(meta)) {
		const error = new Error(`cannot rename an archived room: ${instance.agentId}`);
		(error as any).statusCode = 409;
		throw error;
	}
	let displayName: string;
	try {
		displayName = normalizePersistentAgentDisplayName(displayNameRaw);
	} catch (error) {
		// Validation is the client's fault; without a statusCode the route reports a 500.
		(error as any).statusCode = 400;
		throw error;
	}
	// The name stands in the room's own texts, where one that starts like a
	// heading or a comment could be read as one.
	if (/^(?:#|<!--)/.test(displayName)) {
		const error = new Error("A room name can't start with # or <!--. Choose another name.");
		(error as any).statusCode = 400;
		throw error;
	}
	const previousDisplayName = typeof meta.displayName === "string" ? collapseHumanWhitespace(meta.displayName) : "";
	if (displayName === previousDisplayName) {
		const error = new Error(`the room is already named ${displayName}`);
		(error as any).statusCode = 400;
		throw error;
	}
	assertPersistentAgentDisplayNameAvailable(displayName, { excludeAgentId: instance.agentId, viewer: options.viewer });
	// A display rename is harmless while the room is open in the web app (the frozen boot
	// snapshot keeps the old name, but the per-turn current-identity stanza reads agent.json
	// fresh, so the very next message already carries the new one) and web writers share this
	// process, so they cannot interleave with the synchronous apply below.
	assertPersistentRoomNotHeldByAnotherProcess(instance.agentId, "rename it");

	const dryRun = options.dryRun === true;

	// L1a: compute the anchored rewrite (nothing written yet).
	let headingUpdated = false;
	let identityUpdated = false;
	let nextL1a: string | null = null;
	if (previousDisplayName) {
		let l1a: string | null = null;
		try {
			l1a = instance.readL1a(meta);
		} catch {
			l1a = null;
		}
		if (l1a !== null) {
			const renamed = constitutionWithNewName(l1a, previousDisplayName, displayName);
			({ headingUpdated, identityUpdated } = renamed);
			if (headingUpdated || identityUpdated) nextL1a = renamed.l1a;
		}
	}

	const updatedAt = Date.now();
	if (dryRun) {
		return {
			agentId: instance.agentId,
			displayName,
			previousDisplayName,
			updatedAt,
			dryRun: true,
			constitutionUpdated: headingUpdated && identityUpdated,
			constitutionAnchors: { heading: headingUpdated, identity: identityUpdated },
			memoryUpdated: false,
			archivedL1b: null,
		};
	}

	// Apply. L1b is read right before it is written, so no memory write is lost. The store's
	// verbatim write keeps the copy of the file before it, with a record of its own.
	let archivedL1bRelPath: string | null = null;
	let memoryUpdated = false;
	if (previousDisplayName) {
		let restoredL1b: string | null = null;
		try {
			restoredL1b = withNewNameInAppLines(instance.readL1b(meta), previousDisplayName, displayName);
		} catch {
			restoredL1b = null;
		}
		if (restoredL1b !== null) {
			const written = restoreMemoryFile(instance.agentId, {
				restoredL1b,
				snapshotLabel: "rename",
				duringTurn: true,
				now: new Date(updatedAt),
				eventRecord: (input) => {
					const eventRecordPath = instance.memoryEditEventRecordPath(input.writeId);
					const record: MemoryEditEventRecord = {
						schemaVersion: 1,
						operation: "memory_edit",
						kind: "rename",
						agentId: input.agentId,
						memoryEditId: input.writeId,
						approvedAt: input.now.toISOString(),
						paths: {
							archivedL1bRelPath: instance.rootRelativePath(input.archivedL1bPath),
							updatedL1bRelPath: instance.rootRelativePath(input.updatedL1bPath),
							eventRelPath: instance.rootRelativePath(eventRecordPath),
						},
						budget: {
							budgetTokens: input.budgetAfter.budgetTokens,
							reviewTargetTokensBefore: input.budgetBefore.reviewTargetTokens,
							reviewTargetTokensAfter: input.budgetAfter.reviewTargetTokens,
							overBudgetBefore: input.budgetBefore.overBudget,
							overBudgetAfter: input.budgetAfter.overBudget,
						},
					};
					return { eventRecordPath, record };
				},
			});
			archivedL1bRelPath = path.relative(instance.rootDir, written.archivedL1bPath);
			memoryUpdated = true;
		}
	}
	if (nextL1a !== null) writeFileAtomic(instance.l1aPath(meta), nextL1a);

	const updatedMeta: AgentJson = {
		...(meta as AgentJson),
		displayName,
		updatedAt,
	};
	writeFileAtomic(instance.agentJsonPath(), JSON.stringify(updatedMeta, null, 2) + "\n");
	return {
		agentId: instance.agentId,
		displayName,
		previousDisplayName,
		updatedAt,
		dryRun: false,
		constitutionUpdated: headingUpdated && identityUpdated,
		constitutionAnchors: { heading: headingUpdated, identity: identityUpdated },
		memoryUpdated,
		archivedL1b: archivedL1bRelPath,
	};
}
