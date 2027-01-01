import fs from "node:fs";
import path from "node:path";
import { clearRememberWork } from "./remember-parts-cache.js";
import { stopLearnsOfDeletedLocked } from "./memory-learn.js";
import type { StoredEraseScope } from "./room-word-places.js";
import { keepForgottenPastTheChat } from "./forgotten-past-its-ask.js";
import { invalidateRoomCorpus } from "./memory-search-sources.js";
import { writeCommitIntent, clearCommitIntent, readCommitIntent, registerCommitSettler } from "./memory-commit.js";
import { fingerprintL1bSource, type PersistentAgentModelLock, type PersistentAgentThreadRecord } from "./persistent-agent-types.js";
import type { MementoEventRecord, PersistentAgentMementoBoundaryResponse, PersistentAgentMementoRuntimeBoundary } from "./persistent-agent-memory-types.js";
import { agentRootRelativePath, assertPersistentAgentThreadNotInFlight, assertPersistentRoomNotHeldByAnotherProcess, createPersistentAgentInstance, getPersistentAgentRuntimeState, mementoEventRecordPath, normalizeRuntimeModel, type PersistentAgentInstance, readJson, safeRuntimeThreadId, shortRandomId, slugTimestamp, writeFileAtomic, writeMementoEventRecord } from "./persistent-agent-store.js";
import { closePersistentAgentThreadForMemento, getPersistentAgentThread, piSessionHasNoMessages, threadHasUserVisibleTurns, writePersistentAgentThread } from "./persistent-agent-threads.js";
import { clearPersistentAgentUnseenLandedAnswerForClosedThread, getPersistentAgentUnseenLandedAnswer, rememberGenerationKey, rememberGenerations } from "./persistent-agent-turns.js";
import { createPersistentAgentPiSessionJsonlThreadRuntime, persistentRoomConversationCwd } from "./persistent-agent-conversation-model.js";
import { getPersistentAgentStatus } from "./persistent-agent-status.js";
import type { PersistentAgentMementoBoundaryWriteOptions } from "./persistent-agent-remember-save.js";
import { isSharedServer, serverHooks } from "./server-hooks.js";
import { dropConsultsOfConversation } from "./room-live-sessions.js";
import { createHash } from "node:crypto";
import { eraseConversationWords, eraseForgetCleanup, eraseLeftCopies, indexConversationStores, type ConversationStores, type WaitingNotesNow } from "./forget-erase.js";
import { addForgetCleanup, dropCutNotices, type ForgetCleanup } from "./forget-purge-store.js";
import { adoptedInChat, conversationRecord, forgottenWhole } from "./room-segments.js";
import { extractRecentContextForAbsorb, recentContextSessions } from "./absorb-consolidation.js";
import { heldRoomLines } from "./held-room-lines.js";
import { conversationHoldsWords, wordsForgetClears } from "./room-held-words.js";
import { lineCarriesOn, type MessageAuthor, readRoomChange, type ThreadItem } from "./thread-items-by-id.js";

/**
 * `requested`: the conversation the person's request named, where the route aimed it at the room's open one instead.
 * `questionShown`: on the desktop, the key of the saved summaries the person's question counted (questionKeyOf), null
 * where it counted none; the delete is refused while other summaries stay. On the desktop it takes every other
 * conversation of the room, those the chat shows above and those not yet in it.
 */
export function writePersistentAgentMementoBoundary(agentIdRaw: string, conversationIdRaw: string, now = new Date(), options: PersistentAgentMementoBoundaryWriteOptions & { requested?: string; questionShown?: string | null } = {}): PersistentAgentMementoBoundaryResponse {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const status = getPersistentAgentStatus(instance.agentId);
	// Memento never writes memory (runtime_boundary_only), so a room that is
	// due for Memorize (needs_absorb) may still be reset.
	if (status.status !== "ready" && status.status !== "needs_absorb") throw new Error(`persistent agent scaffold is not ready: ${status.status}`);
	const conversationId = safeRuntimeThreadId(conversationIdRaw);
	if (!conversationId) throw new Error("invalid persistent-agent thread id");
	const runtime = getPersistentAgentRuntimeState(instance.agentId);
	if ((runtime.state !== "active" && runtime.state !== "standby") || !runtime.activeThreadId) throw new Error("forgetting a conversation requires the room's current open conversation");
	if (runtime.activeThreadId !== conversationId) throw new Error("the request is stale; the room has a different conversation open now");
	const oldThread = getPersistentAgentThread(instance.agentId, conversationId);
	if (!oldThread) throw new Error("the room's open conversation is missing; the request is stale");
	const alreadyForgotten = forgetThatMade(instance, oldThread, options.requested);
	// On a shared server the conversation a Forget opened may hold what a Forget clears (a note sent since): then this is a Forget of its own.
	// On the desktop, so may the room's other conversations: an older version's Forget left those the update never took in.
	const deletesMore = () => isSharedServer() ? forgetClearsAnything(instance.agentId, conversationId, options.waitingNotes) : takenWith(instance, conversationId).length > 0;
	if (alreadyForgotten && !deletesMore()) return alreadyForgotten;
	// A crashed or previously-failed Memento can leave the boundary half
	// applied: the old thread already closed with closedReason "memento" but
	// the fresh thread never created, so the runtime pointer targets a closed
	// thread and the room dead-ends on resume. Clicking Memento again
	// completes that boundary instead of refusing. Threads closed by anything
	// other than a Memento are still refused (genuinely stale request).
	const completingHalfAppliedBoundary = oldThread.state === "closed";
	if (completingHalfAppliedBoundary && oldThread.closedReason !== "memento") throw new Error("the room's open conversation is already closed; the request is stale");
	if (!completingHalfAppliedBoundary) assertPersistentAgentThreadNotInFlight(instance.agentId, conversationId);

	const meta = instance.readAgentJson();
	if (!meta) throw new Error("agent.json is missing or invalid JSON");
	if (!fs.existsSync(instance.l1bCurrentPath(meta))) throw new Error("L1b/current.md is missing");
	const runtimeCwd = typeof options.runtimeCwd === "string" && options.runtimeCwd.trim() ? options.runtimeCwd : process.cwd();
	const stamp = slugTimestamp(now);
	const suffix = shortRandomId();
	// The route checked before it waited for the save lock: a scheduled run that took the room since writes its own
	// conversation, which the delete would take half written.
	if (!isSharedServer()) assertPersistentRoomNotHeldByAnotherProcess(instance.agentId, "delete this conversation");
	const earlier = takenWith(instance, conversationId);
	if (options.questionShown !== undefined) refuseUnlessQuestionHolds(instance.agentId, conversationId, options.questionShown, earlier);
	const owed = owedByUnfinishedForget(instance);
	const adopted = [...new Set([...owed.adopted, ...earlier])];
	const intent: ForgetCommitIntent = {
		oldThreadId: conversationId,
		mementoId: `mm_${stamp}_${suffix}`,
		freshThreadId: `postmem_${stamp}_${suffix}`,
		freshModel: normalizeRuntimeModel(options.freshModel) ?? oldThread.model,
		at: now.toISOString(),
		...(isSharedServer() ? { purge: forgetPurgeOf(instance.agentId, conversationId, `postmem_${stamp}_${suffix}`, `mm_${stamp}_${suffix}`, completingHalfAppliedBoundary ? undefined : options) } : {}),
		...(adopted.length ? { adopted } : {}),
		...(owed.left ? { replaced: owed.left } : {}),
	};

	// The forgets asked for in the chat go with it, and the archived notes they kept out of the room's search stay. A record
	// that can't be read never keeps the person from deleting their conversation.
	try {
		keepForgottenPastTheChat(instance.agentId);
	} catch (error) {
		console.warn("[memory] what was forgotten in the deleted chat couldn't be kept", (error as NodeJS.ErrnoException).code ?? "");
	}

	// Forget is one step (memory-commit.ts): the intent, then the conversation
	// closed as forgotten, which is the commit point. A crash before it leaves
	// the conversation open and untouched; a crash after it is finished by the
	// next request (the fresh conversation, the pointer, the record). It stays
	// synchronous from the intent to its clear: the settle runs outside the
	// save lock, so an await in between would let a status request finish or
	// drop this save mid-flight. Keep it synchronous, or take the lock in the
	// settle.
	writeCommitIntent(instance.rootDir, "forget", intent);
	if (!completingHalfAppliedBoundary) closePersistentAgentThreadForMemento(instance.agentId, conversationId, intent.mementoId, now.getTime());
	const finished = finishForgetCommit(instance, intent, runtimeCwd, options.waitingNotes);
	clearCommitIntent(instance.rootDir, "forget");
	return {
		agentId: instance.agentId,
		conversationId,
		mementoId: finished.eventRecord.mementoId,
		writesMemory: false,
		eventRecordPath: finished.eventRecordPath,
		eventRelPath: finished.eventRecord.paths.eventRelPath,
		runtimeBoundary: finished.runtimeBoundary,
		postMemento: { canContinue: true, canRest: true, activeThreadId: finished.runtimeBoundary.newThreadId, runtime: finished.runtimeBoundary.newRuntime },
		memory: finished.eventRecord.memory,
		warnings: [],
	};
}

/**
 * A Forget that landed after the copy this room was restored from, run again
 * on the restored room, whole: the conversation the room has open is forgotten
 * as the person's Forget does it (a fresh conversation opens); any other is
 * closed as forgotten. Either way its words go. A conversation the copy does
 * not hold is "absent". The restored server's start runs it before anyone can
 * sign in, so nothing is in flight.
 */
export function forgetConversationAgain(agentId: string, conversationId: string, now = new Date()): "forgotten" | "absent" {
	const instance = createPersistentAgentInstance(agentId);
	const thread = getPersistentAgentThread(instance.agentId, conversationId);
	if (!thread) return "absent";
	const runtime = getPersistentAgentRuntimeState(instance.agentId);
	if (thread.state !== "closed" && runtime.activeThreadId === thread.threadId) {
		writePersistentAgentMementoBoundary(instance.agentId, thread.threadId, now, { runtimeCwd: persistentRoomConversationCwd(instance.agentId, thread.threadId) });
		return "forgotten";
	}
	if (thread.state !== "closed") closePersistentAgentThreadForMemento(instance.agentId, thread.threadId, `mm_${slugTimestamp(now)}_${shortRandomId()}`, now.getTime());
	eraseConversationWords(instance.agentId, instance.rootDir, thread.threadId);
	removeSessionRewriteLeftovers(instance.rootDir, thread.threadId);
	invalidateRoomCorpus(instance.agentId);
	return "forgotten";
}

/**
 * The same Forget sent again after a kill took its answer. The room already
 * moved to the empty conversation that Forget made, so the route aims the retry
 * there; forgetting that one would write a second record for one Forget. Its
 * own record answers instead. A conversation anyone has spoken in, or with an
 * answer waiting, is never this; nor is one showing earlier chats the update
 * put above it since, unless the request still named the conversation that
 * Forget took: the update may have put them there while it waited.
 */
function forgetThatMade(instance: PersistentAgentInstance, fresh: PersistentAgentThreadRecord, requested: string | undefined): PersistentAgentMementoBoundaryResponse | null {
	if (fresh.origin !== "memento" || fresh.runtime.kind !== "pi-session-jsonl") return null;
	if (threadHasUserVisibleTurns(fresh.items) || !piSessionHasNoMessages(instance.agentId, fresh.runtime)) return null;
	if (getPersistentAgentUnseenLandedAnswer(instance.agentId)?.threadId === fresh.threadId) return null;
	const answer = answerOfForgetThatOpened(instance, fresh);
	return answer && requested !== answer.conversationId && adoptedOf(instance, fresh.threadId).adopted ? null : answer;
}

/**
 * On the desktop, the answer to a request that names a conversation a delete has already closed, where the room has
 * another one open: it takes nothing, since whatever is there may have been written after that delete. While the room is
 * on the conversation that delete opened and it shows no message, the delete's own answer, though a message may be in it
 * that the page has not saved yet; else the request is refused. Null for every other request, one that names the
 * conversation the room is on included: a delete asked there, or one that stopped half way, goes on. The route asks
 * before it stops a running answer.
 */
export function answerIfAlreadyDeleted(agentIdRaw: string, openConversationId: string, requested: string): PersistentAgentMementoBoundaryResponse | null {
	if (isSharedServer() || requested === openConversationId) return null;
	const instance = createPersistentAgentInstance(agentIdRaw);
	const named = safeRuntimeThreadId(requested);
	if (!named || !forgottenWhole(conversationRecord(instance.rootDir, named))) return null;
	const open = getPersistentAgentThread(instance.agentId, openConversationId);
	const answer = open && !threadHasUserVisibleTurns(open.items) ? answerOfForgetThatOpened(instance, open) : null;
	if (answer?.conversationId !== named) throw staleForgetRequest();
	return answer;
}

/** The refusal of a request that names a conversation the room has moved on from. */
export function staleForgetRequest(): Error {
	return Object.assign(new Error("This conversation is stale: the room has moved to a newer one. Refresh and try again."), { statusCode: 409 });
}

/** The answer of the Forget that opened this conversation, from its record; null where none did, or its record or the conversation it closed is gone. */
function answerOfForgetThatOpened(instance: PersistentAgentInstance, fresh: PersistentAgentThreadRecord): PersistentAgentMementoBoundaryResponse | null {
	if (fresh.origin !== "memento" || fresh.runtime.kind !== "pi-session-jsonl") return null;
	const eventRecordPath = mementoEventRecordPath(instance, fresh.threadId.replace(/^postmem_/, "mm_"));
	const record = readJson(eventRecordPath) as MementoEventRecord | null;
	if (record?.runtimeBoundary.newThreadId !== fresh.threadId) return null;
	const closed = getPersistentAgentThread(instance.agentId, record.conversationId);
	if (!closed) return null;
	return {
		agentId: instance.agentId,
		conversationId: closed.threadId,
		mementoId: record.mementoId,
		writesMemory: false,
		eventRecordPath,
		eventRelPath: record.paths.eventRelPath,
		runtimeBoundary: {
			closedThreadId: closed.threadId,
			closedReason: "memento",
			closedAt: record.runtimeBoundary.closedAt,
			closedByMementoId: record.mementoId,
			oldRuntime: closed.runtime,
			newThreadId: fresh.threadId,
			newRuntime: fresh.runtime,
		},
		postMemento: { canContinue: true, canRest: true, activeThreadId: fresh.threadId, runtime: fresh.runtime },
		memory: record.memory,
		warnings: [],
	};
}

/** A Forget in flight: ids and times. One an older version left also holds `runtimeCwd` and `learned`, which nothing reads. */
interface ForgetCommitIntent {
	oldThreadId: string;
	mementoId: string;
	freshThreadId: string;
	freshModel: PersistentAgentModelLock;
	at: string;
	/** On a shared server, what it clears besides its conversation and whom it tells (forget-purge-store.ts): ids only. */
	purge?: ForgetCleanup;
	/**
	 * On the desktop, the room's other conversations: those the update made earlier parts of this chat and those not yet
	 * in it. Each is deleted with it, by its own name. A delete that replaced an unfinished one also names that one's.
	 */
	adopted?: string[];
	/**
	 * An older version's: the notes it took out of memory with the conversation. A replay leaves the notes as they are
	 * now: notes are removed only in Memory.
	 */
	learned?: StoredEraseScope[];
	/** The unfinished Forget this one took over, as it was: it goes on if this one never closed its conversation. */
	replaced?: ForgetCommitIntent;
}

/** The notes not given to the AI and the proposals not decided that a Forget on a shared server clears: by kind, with a key for the set. */
export type ForgetClears = { readonly notes: number; readonly proposals: number; readonly key: string };

/**
 * The notes and proposals still waiting in the room (thread-items-by-id.ts lineCarriesOn), wherever they are: in its
 * open conversation, in the lines held for its next one, and in `waiting` (those waiting for its running answer).
 * Undefined when a place can't be read: never counted as none.
 */
function linesForgetClears(agentId: string, waiting: readonly unknown[] | undefined): ThreadItem[] | undefined {
	const held = heldRoomLines(createPersistentAgentInstance(agentId).runtimeDir());
	if (!held || !waiting) return undefined;
	const runtime = getPersistentAgentRuntimeState(agentId);
	const open = runtime.state !== "idle" && runtime.activeThreadId ? getPersistentAgentThread(agentId, runtime.activeThreadId)?.items ?? [] : [];
	const seen = new Set<string>();
	return ([...open, ...held, ...waiting] as ThreadItem[]).filter((item) => lineCarriesOn(item) && typeof item.id === "string" && !seen.has(item.id) && !!seen.add(item.id));
}

const clearsOf = (lines: readonly ThreadItem[]): ForgetClears => {
	const kinds = lines.map((line) => readRoomChange(line.roomChange)).map((change) => (change?.kind === "note" ? change.noteKind : undefined));
	const key = createHash("sha256").update(lines.map((line) => String(line.id)).sort().join("\n")).digest("hex").slice(0, 32);
	return { notes: kinds.filter((kind) => kind === "note").length, proposals: kinds.filter((kind) => kind === "proposal").length, key };
};

/** What a Forget on a shared server would clear of notes and proposals now, for its confirmation; undefined when it can't be read. */
export function forgetClearsOf(agentId: string, waiting: WaitingNotesNow | undefined): ForgetClears | undefined {
	const lines = linesForgetClears(createPersistentAgentInstance(agentId).agentId, waiting ? waiting.read() : []);
	return lines ? clearsOf(lines) : undefined;
}

/**
 * Refuses a Forget on a shared server whose notes and proposals are not the ones its person was shown (`shown`, their
 * key, or null for none), or can't be read now: the refusal carries the set as it is now, for the page to ask again
 * with. The route asks before it stops a running answer, and the Forget again once the room is quiet.
 */
export function refuseUnlessClearsShown(agentId: string, shown: string | null, waiting: WaitingNotesNow | undefined, lines = linesForgetClears(createPersistentAgentInstance(agentId).agentId, waiting ? waiting.read() : [])): void {
	const clears = lines ? clearsOf(lines) : undefined;
	if (clears && (shown === null ? lines!.length === 0 : shown === clears.key)) return;
	throw Object.assign(new Error(clears ? "Notes or proposals changed since you chose Forget. Check the new count and choose again." : "The notes and proposals this would clear can't be counted right now. Try again in a moment."), {
		statusCode: 409,
		code: clears ? "forget_clears_changed" : "forget_clears_unread",
		...(clears ? { details: { clears } } : {}),
	});
}

/** Whether a Forget of this conversation on a shared server would clear anything besides it: a note or proposal, held or waiting words anywhere, a kept landing. True when that can't be read. */
function forgetClearsAnything(agentId: string, conversationId: string, waiting: WaitingNotesNow | undefined): boolean {
	const lines = linesForgetClears(agentId, waiting ? waiting.read() : []);
	if (!lines || lines.length) return true;
	try {
		const words = wordsForgetClears(agentId, conversationId, "");
		return words.conversations.some((id) => id !== conversationId) || words.words.length > 0 || conversationHoldsWords(agentId, conversationId);
	} catch {
		return true;
	}
}

/**
 * What a Forget on a shared server clears besides its conversation's own files: the words of the room's other
 * conversations a take-back would bring into it, but the fresh one's (room-held-words.ts wordsForgetClears), the notes
 * and proposals still waiting, and whom it tells: each person whose words those held and each sender of a note or
 * proposal, whether or not they may use the room now. Given what its person was shown (`shown.clearsShown`), the set
 * must be that one, or the Forget is refused.
 */
function forgetPurgeOf(agentId: string, forgotten: string, fresh: string, forget: string, shown: PersistentAgentMementoBoundaryWriteOptions | undefined): NonNullable<ForgetCommitIntent["purge"]> {
	const lines = linesForgetClears(agentId, shown?.waitingNotes ? shown.waitingNotes.read() : []);
	if (shown && shown.clearsShown !== undefined) refuseUnlessClearsShown(agentId, shown.clearsShown, shown.waitingNotes, lines);
	const words = wordsForgetClears(agentId, forgotten, fresh);
	const people = new Map<string, MessageAuthor>(words.people.map((who) => [JSON.stringify([who.space, who.person]), who]));
	for (const line of lines ?? []) {
		const change = readRoomChange(line.roomChange);
		if (change?.kind === "note") people.set(JSON.stringify([change.by.space, change.by.person]), { person: change.by.person, space: change.by.space });
	}
	return { conversations: words.conversations, words: words.words, lines: (lines ?? []).map((line) => String(line.id)), tell: [...people.values()].map((who) => ({ ...who, forget })) };
}

/**
 * Everything a Forget does after the conversation is closed, each step safe
 * to run twice: the fresh conversation and the pointer to it, the unseen
 * marker cleared, the memento record. The Forget itself and the crash
 * recovery both run it.
 */
function finishForgetCommit(instance: PersistentAgentInstance, intent: ForgetCommitIntent, runtimeCwd: string, waiting?: WaitingNotesNow): { runtimeBoundary: PersistentAgentMementoRuntimeBoundary; eventRecord: MementoEventRecord; eventRecordPath: string } {
	const agentId = instance.agentId;
	const now = new Date(intent.at);
	const closedThread = getPersistentAgentThread(agentId, intent.oldThreadId);
	if (!closedThread || closedThread.state !== "closed") throw new Error("the forgotten conversation is not closed");
	serverHooks().deletionLanded?.({ kind: "forget", roomId: agentId, conversationId: intent.oldThreadId, at: intent.at });
	if (intent.purge) {
		// On the cleanup list before anything goes, the people to tell with it: a cut at any later step loses none of
		// it, and the readers leave out what it names from here on. Telling a person twice of one Forget notes nothing.
		addForgetCleanup(instance.rootDir, intent.purge);
		dropCutNotices(instance.rootDir);
		// The copies a killed write left go with every Forget, as its list may name no line to clear.
		eraseLeftCopies(instance.rootDir, waiting);
		eraseForgetCleanup(instance.rootDir, intent.freshThreadId, waiting);
	}
	rememberGenerations.get(rememberGenerationKey(agentId, intent.oldThreadId))?.stop?.("forgotten");
	// A learn of it stops and learns nothing more from its words; the notes stay (memory-learn.ts).
	stopLearnsOfDeletedLocked(agentId, intent.oldThreadId, intent.adopted ?? []);
	// A consult asked in the forgotten conversation goes with it, whoever forgets it.
	dropConsultsOfConversation(agentId, intent.oldThreadId);
	clearRememberWork(instance.rootDir, intent.oldThreadId);
	const existingFresh = getPersistentAgentThread(agentId, intent.freshThreadId);
	if (!existingFresh || getPersistentAgentRuntimeState(agentId).activeThreadId !== intent.freshThreadId) {
		writePersistentAgentThread(agentId, intent.freshThreadId, {
			state: existingFresh?.state === "active" ? "active" : "standby",
			origin: "memento",
			model: existingFresh?.model ?? intent.freshModel,
			...(existingFresh ? {} : { items: [] }),
		}, {
			createRuntime: ({ model }) => createPersistentAgentPiSessionJsonlThreadRuntime({ agentId, threadId: intent.freshThreadId, model, cwd: runtimeCwd }),
			// Forget never invokes a model (runtime_boundary_only). When no
			// currently-available model was resolved, the fresh thread inherits the
			// old thread's lock, which may belong to a profile that is no longer
			// active: Forget is exactly how a person frees a room stuck on a model
			// they no longer have, so the active-profile gate must not block this
			// write. Prompting and resume keep full enforcement.
			allowInactiveProfileModel: true,
		});
	}
	const freshThread = getPersistentAgentThread(agentId, intent.freshThreadId);
	if (!freshThread || freshThread.runtime.kind !== "pi-session-jsonl") throw new Error("the fresh conversation could not be prepared on a supported runtime");
	// The forgotten conversation takes its unseen-landed-answer marker with it:
	// a fresh-session badge must not point at a transcript Forget just closed.
	// On a shared server only that conversation's marker: a scheduled answer
	// waiting in another conversation of this room is still there to be read. On
	// the desktop the delete takes those conversations, so their marker goes too:
	// left behind, it would keep the next answer's badge from being recorded.
	for (const id of [closedThread.threadId, ...(isSharedServer() ? [] : intent.adopted ?? [])]) clearPersistentAgentUnseenLandedAnswerForClosedThread(agentId, id);
	const mementoId = closedThread.closedByMementoId ?? intent.mementoId;
	const runtimeBoundary: PersistentAgentMementoRuntimeBoundary = {
		closedThreadId: closedThread.threadId,
		closedReason: "memento",
		closedAt: closedThread.closedAt ?? now.getTime(),
		closedByMementoId: mementoId,
		oldRuntime: closedThread.runtime,
		newThreadId: freshThread.threadId,
		newRuntime: freshThread.runtime,
	};
	const eventRecordPath = mementoEventRecordPath(instance, intent.mementoId);
	const eventRelPath = agentRootRelativePath(instance, eventRecordPath);
	// A record a kill cut short before this write was atomic reads as none, and is written whole.
	const stored = readJson(eventRecordPath) as MementoEventRecord | null;
	if (stored) {
		eraseForgotten(instance, intent);
		return { runtimeBoundary, eventRecord: stored, eventRecordPath };
	}
	const meta = instance.readAgentJson();
	const l1bPath = meta ? instance.l1bCurrentPath(meta) : path.join(instance.rootDir, "L1b", "current.md");
	const l1bFingerprint = fingerprintL1bSource(fs.existsSync(l1bPath) ? fs.readFileSync(l1bPath, "utf-8") : "");
	const eventRecord: MementoEventRecord = {
		schemaVersion: 1,
		operation: "memento",
		mutation: {
			target: "none",
			kind: "runtime_boundary_only",
		},
		agentId,
		conversationId: closedThread.threadId,
		mementoId: intent.mementoId,
		appliedAt: intent.at,
		paths: { eventRelPath },
		runtimeBoundary: {
			closedThreadId: runtimeBoundary.closedThreadId,
			closedReason: runtimeBoundary.closedReason,
			closedAt: runtimeBoundary.closedAt,
			closedByMementoId: runtimeBoundary.closedByMementoId,
			oldRuntimeKind: runtimeBoundary.oldRuntime.kind,
			...(runtimeBoundary.oldRuntime.kind === "pi-session-jsonl" ? {
				oldRuntimeSessionId: runtimeBoundary.oldRuntime.sessionId,
				oldBootPromptSha256: runtimeBoundary.oldRuntime.bootPromptSha256,
			} : {}),
			newThreadId: runtimeBoundary.newThreadId,
			newRuntimeKind: "pi-session-jsonl",
			newRuntimeSessionId: runtimeBoundary.newRuntime.sessionId,
			newSessionFileRelPath: runtimeBoundary.newRuntime.sessionFileRelPath,
			newBootPromptSnapshotRelPath: runtimeBoundary.newRuntime.bootPromptSnapshotRelPath,
			newBootPromptSha256: runtimeBoundary.newRuntime.bootPromptSha256,
			newRuntimeL1bFingerprint: runtimeBoundary.newRuntime.l1bFingerprint,
		},
		memory: {
			l1bMutated: false,
			l1bFingerprint,
		},
		warnings: [],
	};
	writeMementoEventRecord(instance, eventRecord);
	eraseForgotten(instance, intent);
	return { runtimeBoundary, eventRecord, eventRecordPath };
}

/**
 * Forget means gone: every stored copy of the conversation's words is erased, its earlier conversations' with it. The
 * notes stay. Safe to run twice.
 */
function eraseForgotten(instance: PersistentAgentInstance, intent: ForgetCommitIntent): void {
	// One index of the room's tasks and the app's scheduled runs for every conversation it takes, as the sweep does: a
	// room with a conversation per scheduled run would otherwise read every run once per conversation.
	const stores = indexConversationStores(instance.agentId, instance.rootDir);
	forgetAdopted(instance, intent, stores);
	eraseConversationWords(instance.agentId, instance.rootDir, intent.oldThreadId, undefined, stores);
	removeSessionRewriteLeftovers(instance.rootDir, intent.oldThreadId);
	// The search's indexes in this process hold its words too, its earlier conversations' with them.
	invalidateRoomCorpus(instance.agentId);
}

/**
 * On the desktop, what an earlier Forget of the room landed but could not finish erasing. The next Forget writes its
 * intent over that one's, so it takes this over.
 */
function owedByUnfinishedForget(instance: PersistentAgentInstance): { adopted: string[]; left?: ForgetCommitIntent } {
	const left = isSharedServer() ? null : readCommitIntent<ForgetCommitIntent>(instance.rootDir, "forget");
	if (!left || getPersistentAgentThread(instance.agentId, left.oldThreadId)?.closedReason !== "memento") return { adopted: [] };
	// What it took over itself is in its own lists by now.
	const { replaced: _taken, ...own } = left;
	return { adopted: [...(left.adopted ?? []), left.oldThreadId], left: own };
}

/**
 * The key of what the delete's question counts that can change while it is open: the summaries saved from the room's
 * conversations that stay (a learn may save one meanwhile). The page sends it back.
 */
export function questionKeyOf(agentIdRaw: string, conversationId: string): string {
	const instance = createPersistentAgentInstance(agentIdRaw);
	return questionKey(instance, conversationId, takenWith(instance, conversationId));
}

/**
 * Refuses a delete whose question counted other summaries than stay now: `shown` is the key it was given
 * (questionKeyOf). Null, where the page had no count to send, holds only while none stays. The route asks before it
 * stops a running answer; the delete asks again under the room's save lock, since a learn may save one in between.
 */
export function refuseUnlessQuestionHolds(agentIdRaw: string, conversationId: string, shown: string | null, earlier?: readonly string[]): void {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const taken = earlier ?? takenWith(instance, conversationId);
	if (shown === null ? savedPagesOf(instance, conversationId, taken).length === 0 : shown === questionKey(instance, conversationId, taken)) return;
	throw Object.assign(new Error("Something changed since you chose Delete conversation. Choose it again to see what stays."), { statusCode: 409, code: "forget_question_changed" });
}

const questionKey = (instance: PersistentAgentInstance, conversationId: string, taken: readonly string[]): string =>
	createHash("sha256").update(JSON.stringify({ pages: savedPagesOf(instance, conversationId, taken).sort() })).digest("hex").slice(0, 32);

/**
 * The summaries Remember saved from this conversation or the room's other conversations that are still in the notes'
 * Recent Context, by the conversation each names: deleting the conversation leaves them in memory. 0 where the notes
 * can't be read.
 */
export function savedPagesStaying(agentIdRaw: string, conversationId: string): number {
	const instance = createPersistentAgentInstance(agentIdRaw);
	return savedPagesOf(instance, conversationId, takenWith(instance, conversationId)).length;
}

/** Those summaries' page ids, of the chat and its earlier chats `adopted`; none where the notes can't be read. */
function savedPagesOf(instance: PersistentAgentInstance, conversationId: string, adopted: readonly string[]): string[] {
	const ids = new Set([conversationId, ...adopted]);
	try {
		const meta = instance.readAgentJson();
		const notes = fs.readFileSync(meta ? instance.l1bCurrentPath(meta) : path.join(instance.rootDir, "L1b", "current.md"), "utf-8");
		return recentContextSessions(extractRecentContextForAbsorb(notes).recentContext).filter((page) => page.conversationId && ids.has(page.conversationId)).map((page) => page.id);
	} catch {
		return [];
	}
}

/** The conversations a chat's earlier parts read in place (room-segments.ts), named in the intent before anything closes. */
function adoptedOf(instance: PersistentAgentInstance, conversationId: string): { adopted?: string[] } {
	const ids = adoptedInChat(instance.agentId, instance.rootDir, conversationId);
	return ids.length ? { adopted: ids } : {};
}

/**
 * What a delete of the open conversation takes besides it: its earlier parts, and on the desktop every other
 * conversation of the room not yet deleted, the earlier ones the update has not brought into the chat included. A record
 * that can't be read is named too: it may hold words.
 */
function takenWith(instance: PersistentAgentInstance, conversationId: string): string[] {
	const adopted = adoptedOf(instance, conversationId).adopted ?? [];
	if (isSharedServer()) return adopted;
	let names: string[] = [];
	try {
		names = fs.readdirSync(instance.runtimeThreadsDir());
	} catch (error) {
		// No conversations folder: nothing else to take. Any other failure leaves unknown what the delete would take, so
		// it is refused before anything goes.
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw Object.assign(new Error("This conversation couldn't be deleted."), { statusCode: 500, code: "conversations_unreadable", cause: error });
	}
	const others = names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length))
		.filter((id) => id !== conversationId && safeRuntimeThreadId(id) === id && !forgottenWhole(conversationRecord(instance.rootDir, id)));
	return [...new Set([...adopted, ...others])];
}

/**
 * Each earlier part's own conversation, closed as forgotten (a saved one keeps its record, now marked forgotten, as
 * the sweep reads it), then its words erased as its own Forget erases them: by name, so a part whose record can't be
 * read loses its words all the same, and that record with them. Safe to run twice.
 */
function forgetAdopted(instance: PersistentAgentInstance, intent: ForgetCommitIntent, stores: ConversationStores): void {
	const closedAt = Date.parse(intent.at) || Date.now();
	for (const id of intent.adopted ?? []) {
		const conversationId = safeRuntimeThreadId(id);
		if (!conversationId || conversationId === intent.oldThreadId || conversationId === intent.freshThreadId) continue;
		const file = instance.runtimeThreadPath(conversationId);
		const raw = readJson(file) as PersistentAgentThreadRecord | null;
		// A record that is there and can't be read may still hold the part's words: it goes. On the desktop, where the
		// delete takes every record of the room, so does one that is JSON but not a conversation the reader accepts.
		if (!raw || (!isSharedServer() && !readsAsConversation(instance.agentId, conversationId))) fs.rmSync(file, { force: true });
		else if (raw.state !== "closed") closePersistentAgentThreadForMemento(instance.agentId, conversationId, intent.mementoId, closedAt);
		else if (raw.closedReason !== "memento") writeFileAtomic(file, `${JSON.stringify({ ...raw, closedReason: "memento", closedByMementoId: intent.mementoId, closedAt, updatedAt: closedAt }, null, 2)}\n`);
		eraseConversationWords(instance.agentId, instance.rootDir, conversationId, undefined, stores);
		removeSessionRewriteLeftovers(instance.rootDir, conversationId);
	}
}

/** Whether the conversation reader accepts the record: one it answers nothing for, or throws on, it does not. */
function readsAsConversation(agentId: string, conversationId: string): boolean {
	try {
		return getPersistentAgentThread(agentId, conversationId) !== null;
	} catch {
		return false;
	}
}

/** A session rewrite a kill cut short leaves a temporary file holding the whole conversation. One that cannot go now keeps the intent, so the next request tries again. */
function removeSessionRewriteLeftovers(roomDir: string, threadId: string): void {
	const sessions = path.join(roomDir, "runtime", "pi-sessions");
	if (!fs.existsSync(sessions)) return;
	for (const name of fs.readdirSync(sessions)) {
		if (name.startsWith(`${threadId}.jsonl.tmp-`)) fs.rmSync(path.join(sessions, name), { force: true });
	}
}

/**
 * A Forget a crash left pending. The conversation was closed as forgotten:
 * the Forget is finished. It was not: nothing happened, and the intent goes,
 * or gives way to the unfinished Forget it took over, which is finished.
 */
function settleForgetCommit(agentId: string, roomDir: string, intent: ForgetCommitIntent): void {
	const instance = createPersistentAgentInstance(agentId);
	const thread = getPersistentAgentThread(instance.agentId, intent.oldThreadId);
	const landed = thread?.state === "closed" && thread.closedReason === "memento";
	if (!landed && intent.replaced) {
		writeCommitIntent(roomDir, "forget", intent.replaced);
		return settleForgetCommit(agentId, roomDir, intent.replaced);
	}
	if (landed) finishForgetCommit(instance, intent, persistentRoomConversationCwd(instance.agentId, intent.freshThreadId));
	clearCommitIntent(roomDir, "forget");
}

registerCommitSettler("forget", settleForgetCommit);
