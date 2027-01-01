import { createPersistentAgentInstance, getPersistentAgentRuntimeState, getPersistentAgentThread, writePersistentAgentRuntimeState, discardEmptyPreparedBoundaryThread } from "./persistent-agents.js";
import { listTaskLedgerRecords, markTaskLedgerRecordViewed, markTaskLedgerRecordRemoved, clearTaskLedgerRecordRemoved, markTaskLedgerRecordDeleted } from "./persistent-room-task-ledger.js";
import { collectProtectedTaskIds, executeTaskStoreGc, assessTaskStoreGc, TASK_STORE_GC_THRESHOLD_BYTES } from "./specialist-task-store-gc.js";
import { listPromptAssemblyManifests } from "./prompt-diagnostics-store.js";
import { withRoomSaveLock } from "./memory-commit.js";
import { assertKeepsNoMessages, assertNoLineWaiting } from "./persistent-agent-turns.js";
import { app } from "./server-app.js";
import { fromPairedDevice } from "./rooms-shown.js";
import { isLocalPromptDiagnosticsRequest, isPromptDiagnosticsEnabled } from "./request-checks.js";
import { parsePromptDiagnosticsSurface } from "./room-prompt-diagnostics.js";
import { getUsablePersistentAgentStatusForNormalUse, persistentAgentNormalUseErrorReply } from "./room-status.js";
import { itemsShownTo } from "./room-live-sessions.js";
import { chatPartFiles, readClosedSegment, withDayLines } from "./room-segments.js";
import { oneChatOn } from "./one-chat-switch.js";
import { runMemoryUpdate } from "./memory-update-pass.js";
import { warmRoomCorpus } from "./memory-search-sources.js";
import { conversationForgotten } from "./forget-erase.js";
import { deletedItemsOf } from "./turn-pieces-store.js";
import { isSharedServer } from "./server-hooks.js";
import { refusedOnceWaited } from "./room-thread-routes.js";

app.get("/api/persistent-agents/:id/prompt-diagnostics", async (req, reply) => {
	if (!isPromptDiagnosticsEnabled() || !isLocalPromptDiagnosticsRequest(req)) return reply.code(404).send({ error: "not found" });
	const idRaw = String((req.params as any).id ?? "").trim();
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		const id = status.id;
		const query = (req.query ?? {}) as any;
		const conversationId = String(query.conversationId ?? "").trim() || undefined;
		const surface = parsePromptDiagnosticsSurface(query.surface);
		const filters = { ...(conversationId ? { conversationId } : {}), ...(surface ? { surface } : {}) };
		return {
			enabled: true,
			agentId: id,
			filters,
			manifests: listPromptAssemblyManifests({ agentId: id, conversationId, surface }),
		};
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

app.get("/api/persistent-agents/:id/runtime", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		return { runtime: getPersistentAgentRuntimeState(status.id) };
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

app.patch("/api/persistent-agents/:id/runtime", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		const body = (req.body ?? {}) as any;
		// The runtime model is the active conversation's own lock, whatever the
		// client names: the server decides which model a conversation runs on.
		const activeThreadId = body.state === "idle" ? undefined : String(body.activeThreadId ?? getPersistentAgentRuntimeState(status.id).activeThreadId ?? "").trim() || undefined;
		const lock = activeThreadId ? getPersistentAgentThread(status.id, activeThreadId)?.model : undefined;
		// Leaving the open conversation (idle, or another one) would strand the messages waiting in its line: refused, as the
		// save that moves the room is, in the same step as the move.
		return await withRoomSaveLock(status.id, () => {
			const refused = refusedOnceWaited(req, status.id);
			if (refused) return reply.code(refused.status).send(refused.body);
			const open = getPersistentAgentRuntimeState(status.id).activeThreadId;
			if (open && activeThreadId !== open) assertNoLineWaiting(status.id, open);
			return { runtime: writePersistentAgentRuntimeState(status.id, { state: body.state, activeThreadId: body.activeThreadId, model: lock ?? body.model }) };
		});
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

app.post("/api/persistent-agents/:id/runtime/discard-empty-prepared-boundary", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		const body = (req.body ?? {}) as any;
		const threadId = String(body.threadId ?? body.conversationId ?? "").trim();
		// A conversation that keeps someone's messages, held or waiting, stays: retired, they would be left where no page
		// reads them. Checked in the same step as the retiring, as the move above is.
		return await withRoomSaveLock(status.id, () => {
			const refused = refusedOnceWaited(req, status.id);
			if (refused) return reply.code(refused.status).send(refused.body);
			assertKeepsNoMessages(status.id, threadId);
			return discardEmptyPreparedBoundaryThread(status.id, threadId);
		});
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

// Task-ledger list (assets contract §2, rung 2): the room's specialist-task
// history, newest-first, optionally narrowed to one conversation. Read-only
// projection of the per-task ledger files; the Assets panel consumes it.
app.get("/api/persistent-agents/:id/tasks", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	const conversationId = String((req.query as any)?.conversationId ?? "").trim() || undefined;
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		// removedAt hides a row from the PANEL only (user's "Remove from list");
		// other ledger readers keep seeing it so chat items and provenance work.
		return { roomId: status.id, tasks: listTaskLedgerRecords(status.id, conversationId ? { conversationId } : {}).filter((record) => !record.removedAt) };
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

// First-open stamp: the green unread dot decays
// exactly once — the client posts when the user first opens or acts on a row.
// Idempotent; a missing row is a 404, not an error worth surfacing.
app.post("/api/persistent-agents/:id/tasks/:taskId/viewed", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	const taskId = String((req.params as any).taskId ?? "").trim();
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		const row = markTaskLedgerRecordViewed(status.id, taskId);
		if (!row) return reply.code(404).send({ error: "No such task in this room." });
		return { viewedAt: row.viewedAt };
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

// Panel remove-from-list: a list operation only —
// the row gets a removedAt stamp, the panel listing hides it, files stay. The
// toast's Undo clears the stamp. Running rows must settle first.
app.post("/api/persistent-agents/:id/tasks/:taskId/removed", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	const taskId = String((req.params as any).taskId ?? "").trim();
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		const row = listTaskLedgerRecords(status.id).find((record) => record.taskId === taskId);
		if (!row) return reply.code(404).send({ error: "No such task in this room." });
		if (row.outcome === "running") return reply.code(409).send({ error: "This task is still running.", code: "running" });
		const marked = markTaskLedgerRecordRemoved(status.id, taskId);
		return { removedAt: marked?.removedAt ?? null };
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

app.delete("/api/persistent-agents/:id/tasks/:taskId/removed", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	const taskId = String((req.params as any).taskId ?? "").trim();
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		const row = clearTaskLedgerRecordRemoved(status.id, taskId);
		if (!row) return reply.code(404).send({ error: "No such task in this room." });
		return { removedAt: null };
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

// Panel per-task delete (assets contract §4): allowed only for rows this room
// owns that are not running and not referenced anywhere. Files go, the ledger
// row stays with a deletedAt stamp (measurement record).
app.delete("/api/persistent-agents/:id/tasks/:taskId", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	const taskId = String((req.params as any).taskId ?? "").trim();
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		const row = listTaskLedgerRecords(status.id).find((record) => record.taskId === taskId);
		if (!row) return reply.code(404).send({ error: "No such task in this room." });
		if (row.outcome === "running") return reply.code(409).send({ error: "This task is still running.", code: "running" });
		if (collectProtectedTaskIds().has(taskId)) return reply.code(409).send({ error: "This task is referenced by a conversation and cannot be deleted.", code: "referenced" });
		const result = executeTaskStoreGc([taskId]);
		if (result.deleted.includes(taskId)) return { deleted: true, reclaimedBytes: result.reclaimedBytes };
		// The folder may already be gone (crash between rm and stamp) — stamp anyway.
		markTaskLedgerRecordDeleted(status.id, taskId);
		return { deleted: true, reclaimedBytes: 0 };
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

// Store-wide GC (assets contract §4): assessment deletes nothing of its own,
// though it settles every room first (room-settle.ts); execution deletes
// exactly the ids the client names, re-verified server-side.
app.get("/api/task-store/gc", async (req) => {
	// Only the computer can clear these files, and every figure here counts the tasks of rooms a paired device may not be told of.
	if (fromPairedDevice(req)) return { totalBytes: 0, thresholdBytes: TASK_STORE_GC_THRESHOLD_BYTES, proposal: null };
	return assessTaskStoreGc();
});

app.post("/api/task-store/gc", async (req, reply) => {
	const body = (req.body ?? {}) as { taskIds?: unknown };
	if (!Array.isArray(body.taskIds) || body.taskIds.length === 0) return reply.code(400).send({ error: "taskIds is required." });
	if (body.taskIds.length > 500) return reply.code(400).send({ error: "Too many taskIds in one request." });
	return executeTaskStoreGc(body.taskIds.map((value) => String(value ?? "")));
});

app.get("/api/persistent-agents/:id/threads/:threadId", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	const threadId = String((req.params as any).threadId ?? "").trim();
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		const thread = getPersistentAgentThread(status.id, threadId);
		if (!thread) return reply.code(404).send({ error: "This conversation went on in another window. Open the room again." });
		// What a delete took stays out, also while its record still owes the rewrite.
		const deleted = deletedItemsOf(status.id, threadId);
		const gone = new Set(deleted);
		const items = (thread.items ?? []).filter((item) => !gone.has(String((item as { id?: unknown } | null)?.id)));
		return { thread: { ...thread, items: itemsShownTo(req, status.id, items), deleted } };
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

interface EarlierPartsAddress {
	id?: string;
	threadId?: string;
}

interface EarlierPartsQuery {
	before?: string;
}

// The chat's earlier messages, which a later release keeps as closed segments
// (room-segments.ts): one segment an answer, the newest readable one before
// `before`, or the newest of all without it. One that can't be read is skipped
// and counted, so the rest still shows. The page holds these items apart from
// the ones it saves, so a save never writes them back into the conversation.
app.get("/api/persistent-agents/:id/threads/:threadId/earlier", async (req, reply) => {
	const address = req.params as EarlierPartsAddress;
	const idRaw = String(address.id ?? "").trim();
	const threadId = String(address.threadId ?? "").trim();
	const beforeRaw = (req.query as EarlierPartsQuery | undefined)?.before;
	const before = beforeRaw === undefined ? Infinity : Number(beforeRaw);
	// Not on a shared server yet: who may read which segment there is still to be decided.
	if (isSharedServer()) return reply.code(404).send({ error: "not found" });
	if (beforeRaw !== undefined && (!Number.isSafeInteger(before) || before < 1)) return reply.code(400).send({ error: "before must be a segment number." });
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		if (!getPersistentAgentThread(status.id, threadId)) return reply.code(404).send({ error: "This conversation went on in another window. Open the room again." });
		// A room's update may still be putting its earlier conversations there: the page asks once, as the chat opens.
		try { await runMemoryUpdate(status.id); } catch (error) { req.log.warn({ err: error, agentId: status.id }, "a room's update did not finish before its earlier messages were read"); }
		const roomDir = createPersistentAgentInstance(status.id).rootDir;
		if (conversationForgotten(roomDir, threadId)) return { segment: null, more: false, unreadable: 0 };
		// As the chat opens, the room's search is built a transcript at a time behind it, so a question about long ago
		// finds it ready. A build that can't read the room says so when the room asks.
		if (beforeRaw === undefined) setImmediate(() => { try { warmRoomCorpus(status.id).catch(() => {}); } catch { /* the recall says so */ } });
		const files = chatPartFiles(roomDir, threadId);
		// An earlier conversation read in place as a part shows only in a one-chat room.
		const adoptedShown = oneChatOn(status.id);
		let unreadable = 0;
		for (let index = files.length - 1; index >= 0; index -= 1) {
			const file = files[index]!;
			if (file.seq >= before) continue;
			const segment = readClosedSegment(file);
			if (!segment) {
				unreadable += 1;
				continue;
			}
			const adopted = !!segment.adopted || file.conversationId !== threadId;
			if (adopted && !adoptedShown) continue;
			// `from`: the conversation whose words these are, which a delete names. What a delete took stays out, also
			// while it still owes the part's own file.
			const from = segment.adopted?.conversationId ?? file.conversationId;
			const deleted = new Set(deletedItemsOf(status.id, from));
			const items = segment.items.filter((item) => !deleted.has(String((item as { id?: unknown } | null)?.id)));
			return { segment: { seq: segment.seq, items: itemsShownTo(req, status.id, withDayLines(roomDir, threadId, files, index, items)), ...(adopted ? { adopted: true, from } : {}) }, more: index > 0, unreadable };
		}
		return { segment: null, more: false, unreadable };
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});
