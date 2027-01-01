import fs from "node:fs";
import type { FastifyRequest } from "fastify";
import { settleMemoryBudget } from "./memory-entries-store.js";
import { notesToSortCount } from "./absorb-reread.js";
import { countRecentContextEntries } from "./recent-context-entries.js";
import { isTemplateParagraph, parseMemoryDocument } from "./memory-entries.js";
import { isScaffoldText } from "./memory-shown-words.js";
import { noteInWords } from "./memory-shown-words.js";
import { openItemsOf } from "./open-items.js";
import path from "node:path";
import { readPersistentRoomMaintenanceSettings, overMemoryBudget } from "./persistent-room-maintenance-settings.js";
import { settleRoom } from "./room-settle.js";
import { readPersistentRoomLastUsed } from "./persistent-room-last-used.js";
import { type PersistentRoomScheduleSummary, summarizePersistentRoomScheduleJobs, listPersistentRoomScheduleJobs } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { type PersistentAgentPromptBudget, type PersistentAgentStatus, type PersistentAgentStatusValue, type PersistentAgentThreadRecord, REQUIRED_L1B_SECTIONS } from "./persistent-agent-types.js";
import { type AgentJson, type PersistentAgentInstance, createPersistentAgentInstance, defaultPersistentAgentRuntimeState, getPersistentAgentRuntimeState, isPersistentAgentArchived, isWholeRuntimeState, isValidPersistentAgentId, PERSISTENT_AGENTS_ROOT, readJson, RECENT_CONTEXT_BLOCK_CAP, RECENT_CONTEXT_HARD_CAP, RECENT_CONTEXT_SOFT_CAP } from "./persistent-agent-store.js";
import { activeThreadSummaryForRuntime } from "./persistent-agent-threads.js";
import { clearPersistentAgentUnseenLandedAnswer, estimatePersistentRoomLastUsed, getPersistentAgentUnseenLandedAnswer, unseenLandedAnswerStillReachable } from "./persistent-agent-turns.js";
import { buildMemoryStatus, extractChronosLine, extractMarkdownSections, reviewTargetEstimatedTokensFromL1b } from "./persistent-agent-memory-files.js";
import { buildPersistentAgentBootContext } from "./persistent-agent-boot.js";
import { isSharedServer, serverHooks } from "./server-hooks.js";
import { oneChatOn } from "./one-chat-switch.js";
import { readClearedScreen } from "./cleared-screen.js";
import { lastMessageOf } from "./room-last-message.js";
import type { StoredLastMessage } from "./persistent-agent-types.js";
import { ofLastTexts } from "./last-texts.js";
import { recordMadeAt } from "./memory-changes.js";
import { cachedListRow, NOTES_NOT_READ, type ListRowReadTimeParts } from "./persistent-agent-row-cache.js";

export function getPersistentAgentStatus(agentIdRaw: string): PersistentAgentStatus {
	settleRoom(agentIdRaw);
	return describePersistentAgent(agentIdRaw);
}

/**
 * The room as its files stand, nothing settled first: for a reader that has called `settleRoom` itself.
 * `forList` skips the reads only the fields a room list leaves out need (the prompt budget preview,
 * the memory files' sizes), and so the warning a failed preview adds; `listPersistentAgents` then
 * strips the rest with `listRowOf`. The last message names its writer as stored: a route words it for who asks (room-last-message.ts).
 */
/** What a status counts in the notes themselves: worked out once for a memory that hasn't changed. */
const notesCounted = ofLastTexts(6, (l1b: string) => {
	const memory = parseMemoryDocument(l1b), open = openItemsOf(memory);
	return {
		sections: extractMarkdownSections(l1b),
		fullEntries: countRecentContextEntries(l1b),
		reviewTargetEstimatedTokens: reviewTargetEstimatedTokensFromL1b(l1b),
		notesToSort: notesToSortCount(l1b),
		openItems: open.length,
		firstOpenItem: open.length > 0 ? noteInWords(open[0].text).slice(0, 160) : "",
		notes: memory.topics.reduce((sum, topic) => sum + topic.entries.filter((entry) => entry.status !== "done" && !isTemplateParagraph(topic, entry) && !isScaffoldText(entry.text)).length, 0),
	};
});

/** When a learn or the move last saved, from the newest record in its folder; null when none can be read. A record's name says when it was made: one that doesn't is dated by its file. */
function newestLearnSaveAt(instance: PersistentAgentInstance): string | null {
	try {
		const dir = instance.chatLearnEventDir();
		const newest = fs.readdirSync(dir)
			.filter((file) => file.endsWith(".json"))
			.map((file) => ({ file, at: recordMadeAt(file) ?? fs.statSync(path.join(dir, file)).mtimeMs }))
			.sort((a, b) => b.at - a.at)[0];
		if (!newest) return null;
		const approvedAt = (JSON.parse(fs.readFileSync(path.join(dir, newest.file), "utf-8")) as { approvedAt?: unknown }).approvedAt;
		return typeof approvedAt === "string" ? approvedAt : null;
	} catch {
		return null; // no save of this kind yet, or one that can't be read: the lines alone decide
	}
}

export function describePersistentAgent(agentIdRaw: string, { forList = false }: { forList?: boolean } = {}): PersistentAgentStatus {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const root = instance.rootDir;
	let scheduleSummary: PersistentRoomScheduleSummary = summarizePersistentRoomScheduleJobs([]);
	const agentJsonPath = instance.agentJsonPath();
	const fallbackL1aPath = path.join(root, "L1a.md");
	const fallbackL1bPath = path.join(root, "L1b", "current.md");
	const fallbackRegistryPath = path.join(root, "section_registry.json");
	const errors: string[] = [];
	const warnings: string[] = [];

	if (!fs.existsSync(root)) {
		const runtime = defaultPersistentAgentRuntimeState(instance.agentId);
		return {
			id: instance.agentId,
			exists: false,
			status: "missing",
			root,
			runtime,
			activeThread: null,
			lastUsedAt: null,
			lastUsedIsEstimate: false,
			l1a: { path: fallbackL1aPath, exists: false },
			l1b: { path: fallbackL1bPath, exists: false, sections: [], missingSections: [...REQUIRED_L1B_SECTIONS] },
			sectionRegistry: { path: fallbackRegistryPath, exists: false, missingSections: [...REQUIRED_L1B_SECTIONS] },
			recentContext: { fullEntries: 0, softCap: RECENT_CONTEXT_SOFT_CAP, hardCap: RECENT_CONTEXT_HARD_CAP, blockCap: RECENT_CONTEXT_BLOCK_CAP },
			memoryStatus: buildMemoryStatus(0, RECENT_CONTEXT_SOFT_CAP, RECENT_CONTEXT_HARD_CAP, null, null, null),
			scheduleSummary,
			errors: ["agent directory does not exist"],
			warnings,
		};
	}

	const meta = readJson(agentJsonPath) as Partial<AgentJson> | null;
	if (!meta) errors.push("agent.json is missing or invalid JSON");
	if (meta?.id && meta.id !== instance.agentId) errors.push(`agent.json id mismatch: ${meta.id}`);

	let l1aPath = fallbackL1aPath;
	let l1bPath = fallbackL1bPath;
	let registryPath = fallbackRegistryPath;
	try {
		l1aPath = instance.l1aPath(meta);
		l1bPath = instance.l1bCurrentPath(meta);
		registryPath = instance.sectionRegistryPath(meta);
	} catch (error) {
		errors.push((error as Error).message);
	}
	const l1aExists = fs.existsSync(l1aPath);
	const l1bExists = fs.existsSync(l1bPath);
	const registryExists = fs.existsSync(registryPath);

	if (!l1aExists) errors.push("L1a.md is missing");
	if (!l1bExists) errors.push("L1b/current.md is missing");
	if (!registryExists) warnings.push("section_registry.json is missing");

	let sections: string[] = [];
	let fullEntries = 0;
	let lastCheckpointAt: string | null = null;
	let lastMemoryWriteAt: string | null = null;
	let notesToSort = 0;
	let openItems = 0;
	let firstOpenItem = "";
	let notes = 0;
	let reviewTargetEstimatedTokens: number | undefined;
	let l1b: string | null = null;
	try {
		if (l1bExists) l1b = fs.readFileSync(l1bPath, "utf-8");
	} catch {
		// Held by another program, or on a disk that fails: this room can't be used now, and every other one still shows.
		errors.push(NOTES_NOT_READ);
	}
	if (l1b !== null) {
		const counted = notesCounted(l1b);
		sections = [...counted.sections];
		({ fullEntries, reviewTargetEstimatedTokens, notesToSort, openItems, firstOpenItem, notes } = counted);
		// "memory saved" on the room card is the latest save of any kind: a
		// Remember stamps the checkpoint line, a Memorize the consolidation line,
		// and a learn's or the move's save only its own record, so a card that
		// watched the lines alone said "no memories saved yet" beside learned notes.
		const latestStamp = (labels: string[], ...more: (string | null)[]): string | null => {
			const stamps = [...labels.map((label) => extractChronosLine(l1b, label)), ...more]
				.filter((value): value is string => Boolean(value) && !Number.isNaN(new Date(value as string).getTime()));
			return stamps.length ? stamps.sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] : null;
		};
		lastCheckpointAt = latestStamp(["Last checkpoint at", "Last consolidation at"], newestLearnSaveAt(instance));
		// Every memory write stamps one of these four lines, so none of them
		// means the memory is still the scaffold the room was created with.
		lastMemoryWriteAt = latestStamp(["Last checkpoint at", "Last consolidation at", "Last review at", "Last edit at"]);
	}
	const missingSections = REQUIRED_L1B_SECTIONS.filter((section) => !sections.includes(section));
	if (l1b !== null || !l1bExists) for (const section of missingSections) errors.push(`L1b missing mandatory section: ${section}`);

	let registryMissingSections: string[] = [...REQUIRED_L1B_SECTIONS];
	if (registryExists) {
		const registry = readJson(registryPath);
		const registrySections = registry?.sections && typeof registry.sections === "object" ? Object.keys(registry.sections) : [];
		registryMissingSections = REQUIRED_L1B_SECTIONS.filter((section) => !registrySections.includes(section));
		for (const section of registryMissingSections) warnings.push(`section_registry missing mandatory section: ${section}`);
	}

	let promptBudget: PersistentAgentPromptBudget | undefined;
	// Prompt-budget preview estimates prompt layers only. The required boot contract model is
	// an inert preview placeholder; agent.json.model is optional legacy/status metadata and
	// must not become runtime execution config.
	if (!forList && meta && l1aExists && l1bExists) {
		try {
			promptBudget = buildPersistentAgentBootContext({
				agentId: instance.agentId,
				conversationId: "status-preview",
				sessionId: null,
				model: { provider: "status-preview", model: "prompt-budget" },
			}).promptBudget;
		} catch (e) {
			warnings.push(`prompt budget unavailable: ${(e as Error).message}`);
		}
	}

	try {
		scheduleSummary = scheduleSummaryOf(instance.agentId);
	} catch (error) {
		warnings.push(`schedule summary unavailable: ${(error as Error).message}`);
	}

	const status: PersistentAgentStatusValue = errors.length > 0 ? "error" : fullEntries >= RECENT_CONTEXT_HARD_CAP ? "needs_absorb" : "ready";
	const archivedAt = Number(meta?.archivedAt ?? 0);
	const createdAt = Number(meta?.createdAt ?? 0);
	const archivedBy = typeof meta?.archivedBy === "string" ? meta.archivedBy : undefined;
	const archivedReason = typeof meta?.archivedReason === "string" ? meta.archivedReason : undefined;
	const runtime = getPersistentAgentRuntimeState(instance.agentId);
	let unseenLandedAnswer = getPersistentAgentUnseenLandedAnswer(instance.agentId);
	// Self-heal: the marker is cleared by a web bind, but other surfaces read
	// the answer without one (CLI bind, a thread retired by checkpoint from
	// another door). A marker pointing at a conversation nobody can be "about
	// to see" is dropped here so a file-backed note cannot badge a room forever.
	// A state that can't be read names no conversation either: that says nothing
	// about the answer, so the marker waits for one that reads.
	if (unseenLandedAnswer && !unseenLandedAnswerStillReachable(instance.agentId, unseenLandedAnswer, runtime) && isWholeRuntimeState(readJson(instance.runtimeStatePath()))) {
		clearPersistentAgentUnseenLandedAnswer(instance.agentId);
		unseenLandedAnswer = null;
	}
	if (l1bExists && !(archivedAt > 0)) settleMemoryBudget(instance.agentId);
	const maintenanceSettings = readPersistentRoomMaintenanceSettings(instance.agentId);
	const lastUsed = lastUsedOf(instance, archivedAt > 0);
	let lastMessage: StoredLastMessage | undefined;
	const readLastMessage = (thread: PersistentAgentThreadRecord) => {
		try {
			lastMessage = lastMessageOf(instance.agentId, root, thread);
		} catch { /* a list says nothing of what it can't read; the room says it as it opens */ }
	};
	return {
		id: instance.agentId,
		exists: true,
		status,
		root,
		runtime,
		activeThread: activeThreadSummaryForRuntime(instance.agentId, runtime, readLastMessage),
		...(lastMessage ? { lastMessage } : {}),
		...(unseenLandedAnswer ? { unseenLandedAnswer } : {}),
		...(unseenLandedAnswer?.stoppedEarly ? { stoppedEarly: true as const } : {}),
		displayName: meta?.displayName,
		description: meta?.description,
		role: meta?.role,
		model: meta?.model,
		// The launcher card seeds an empty room's picker from this and, when the
		// preference lives on a non-active profile, offers switch-and-enter the
		// way a stranded standby room does. Riding the status payload keeps it
		// one fetch — no per-card lookup loop.
		...(Number.isFinite(archivedAt) && archivedAt > 0 ? { archivedAt } : {}),
		...(Number.isFinite(createdAt) && createdAt > 0 ? { createdAt } : {}),
		...(meta?.temporary === true ? { temporary: true as const } : {}),
		...(archivedBy ? { archivedBy } : {}),
		...(archivedReason ? { archivedReason } : {}),
		lastUsedAt: lastUsed?.lastUsedAt ?? null,
		lastUsedIsEstimate: lastUsed?.door === "estimate",
		oneChat: oneChatOn(instance.agentId),
		clearedUpTo: readClearedScreen(instance.agentId),
		l1a: { path: l1aPath, exists: l1aExists, bytes: !forList && l1aExists ? fs.statSync(l1aPath).size : undefined },
		l1b: { path: l1bPath, exists: l1bExists, bytes: !forList && l1bExists ? fs.statSync(l1bPath).size : undefined, sections, missingSections },
		sectionRegistry: { path: registryPath, exists: registryExists, missingSections: registryMissingSections },
		recentContext: { fullEntries, softCap: RECENT_CONTEXT_SOFT_CAP, hardCap: RECENT_CONTEXT_HARD_CAP, blockCap: RECENT_CONTEXT_BLOCK_CAP },
		memoryStatus: buildMemoryStatus(fullEntries, RECENT_CONTEXT_SOFT_CAP, RECENT_CONTEXT_HARD_CAP, typeof meta?.lastCheckpointId === "string" ? meta.lastCheckpointId : null, lastCheckpointAt, lastMemoryWriteAt, notesToSort),
		openItems,
		...(firstOpenItem ? { firstOpenItem } : {}),
		notes,
		scheduleSummary,
		promptBudget,
		memoryBudgetTokens: maintenanceSettings.memoryBudgetTokens,
		fastPathSecondApproval: maintenanceSettings.fastPathSecondApproval,
		...(reviewTargetEstimatedTokens !== undefined ? {
			memoryBudget: {
				budgetTokens: maintenanceSettings.memoryBudgetTokens,
				reviewTargetEstimatedTokens,
				overBudget: overMemoryBudget(reviewTargetEstimatedTokens, maintenanceSettings.memoryBudgetTokens),
			},
		} : {}),
		errors,
		warnings,
	};
}

/** The schedule summary: an interval job's next time moves with the clock. */
function scheduleSummaryOf(agentId: string): PersistentRoomScheduleSummary {
	return summarizePersistentRoomScheduleJobs(listPersistentRoomScheduleJobs(agentId));
}

/**
 * A room never stamped (every room on upgrade day) is given an estimate,
 * once; an archived room is left alone until it is restored.
 */
function lastUsedOf(instance: PersistentAgentInstance, archived: boolean) {
	return readPersistentRoomLastUsed(instance.agentId) ?? (archived ? null : estimatePersistentRoomLastUsed(instance));
}

/**
 * The one gate every door into a room passes through — the chat socket and the
 * CLI's bootstrap alike. It is the sibling of the Remember gate below, for the
 * same reason: the hard cap means "Memorize is due", and the product says so
 * while promising that "chatting still works meanwhile". It did not: both doors
 * demanded exactly "ready", so the moment a room's tenth session was saved the
 * room could not be entered at all — and Memorize is reached from outside the
 * room, which made the promise a false one rather than a small inaccuracy.
 *
 * On a shared server, at the block cap only a NEW conversation is refused: one whose open
 * conversation has messages (a scheduled task's, an undo's, another
 * device's) always opens, so nothing is trapped. The refusal names Memorize
 * as the way out and keeps the exact phrase "not ready: needs_absorb", which
 * the surfaces match on to offer the remedy.
 */
export function assertPersistentAgentAcceptsSession(status: PersistentAgentStatus): void {
	if (!status.exists || (status.status !== "ready" && status.status !== "needs_absorb")) {
		throw new Error(`persistent agent is not ready: ${status.status}`);
	}
	// On the desktop a room is one continuous chat whose saved conversations are its earlier parts: nothing waits to be folded, so nothing is refused.
	if (!isSharedServer()) return;
	const entries = status.recentContext?.fullEntries ?? 0;
	if (entries >= RECENT_CONTEXT_BLOCK_CAP && !status.activeThread?.hasUserVisibleTurns) {
		throw new Error(`persistent agent is not ready: needs_absorb: this room is holding ${entries} saved sessions and cannot be opened until they are folded into its memory. Memorize it from Maintain on its card in Rooms, then open it again.`);
	}
}

/** The gate every Remember step passes through (409). It never refuses on count: a page past the block cap is saved like any other. */
export function assertPersistentAgentAcceptsCheckpoint(status: PersistentAgentStatus): void {
	if (!status.exists || (status.status !== "ready" && status.status !== "needs_absorb")) throw Object.assign(new Error(`persistent agent scaffold is not ready: ${status.status}`), { statusCode: 409 });
}

/**
 * Every room folder's id, archived rooms included, sorted; reads no room file. Null when the rooms' folder can't be read
 * just now or isn't there: what clears away what belongs to no room asks here, since a room not seen is not a room gone.
 */
export function persistentAgentIdsIfReadable(): string[] | null {
	try {
		return fs.readdirSync(PERSISTENT_AGENTS_ROOT, { withFileTypes: true })
			.filter((entry) => entry.isDirectory() && isValidPersistentAgentId(entry.name))
			.map((entry) => entry.name)
			.sort((a, b) => a.localeCompare(b));
	} catch {
		return null;
	}
}

/** The same for a list: none when the rooms' folder can't be read, rather than a failure or a default room. */
export function listPersistentAgentIds(): string[] {
	return persistentAgentIdsIfReadable() ?? [];
}

/**
 * Who a room list answers for: the rooms they may see, or every room. Never
 * optional: if a missing viewer could mean every room, a forgotten one would too.
 */
export type RoomViewer = ReadonlySet<string> | "every room";

/**
 * Who this request's person is, as a room list's viewer: the roomViewer slot's
 * set, or every room where the slot is empty (the desktop). The one way a route
 * turns the slot into a viewer; ask it once per request.
 */
export async function viewerOf(req: FastifyRequest): Promise<RoomViewer> {
	return (await serverHooks().roomViewer?.(req)) ?? "every room";
}

/**
 * The room folders a viewer sees. It runs on the ids, before any room is read,
 * since reading a room's status also writes to it. Smokes run through tsx with
 * no type check, and `any`-typed callers pass it with no viewer, so anything
 * else throws here.
 */
export function roomIdsForViewer(viewer: RoomViewer): string[] {
	if (viewer !== "every room" && !(viewer instanceof Set)) throw new TypeError("a room list needs a viewer: a set of room ids, or \"every room\"");
	const ids = listPersistentAgentIds();
	// The id check and a room's instance both trim, so a padded folder name in the
	// set would open the real room of that name, which may be outside the set.
	return viewer === "every room" ? ids : ids.filter((id) => viewer.has(id) && id === id.trim());
}

/**
 * A room list's row: the one-room status without what no caller of a list reads
 * (the page, the server's own callers, the desktop app). The one-room status
 * (`getPersistentAgentStatus`, the status route) keeps the full row.
 */
export type PersistentAgentListRow = Omit<PersistentAgentStatus, "root" | "l1a" | "l1b" | "sectionRegistry" | "promptBudget" | "memoryBudgetTokens" | "role" | "model" | "lastUsedIsEstimate"> & {
	l1b: Pick<PersistentAgentStatus["l1b"], "sections">;
};

export function listRowOf({ root, l1a, l1b, sectionRegistry, promptBudget, memoryBudgetTokens, role, model, lastUsedIsEstimate, ...row }: PersistentAgentStatus): PersistentAgentListRow {
	return { ...row, l1b: { sections: l1b.sections } };
}

/**
 * The live rooms a viewer sees, as list rows. Every room is settled first,
 * archived ones included; an archived room is then known by its agent.json
 * alone and never described. A live room's row comes from the row cache,
 * which describes the room again when one of its files changed.
 */
export function listPersistentAgents(viewer: RoomViewer): PersistentAgentListRow[] {
	const rows: PersistentAgentListRow[] = [];
	for (const id of roomIdsForViewer(viewer)) {
		settleRoom(id);
		const instance = createPersistentAgentInstance(id);
		if (isPersistentAgentArchived(readJson(instance.agentJsonPath()))) continue;
		rows.push(cachedListRow(id, {
			describe: () => listRowOf(describePersistentAgent(id, { forList: true })),
			readTime: (): ListRowReadTimeParts => ({ scheduleSummary: scheduleSummaryOf(instance.agentId), lastUsedAt: lastUsedOf(instance, false)?.lastUsedAt ?? null }),
		}));
	}
	return rows;
}
