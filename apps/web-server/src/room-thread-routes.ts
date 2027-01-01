import type { FastifyRequest } from "fastify";
import { wayOf } from "../../web-ui/src/model-way.js";
import { estimateTokens, switchFitNeededTokens } from "./token-estimate.js";
import { SettingsManager, getAgentDir } from "@exxeta/exxperts-runtime";
import { getPersistentAgentThread, markPersistentAgentThreadModelChosen, openPersistentAgentPiSessionManager, writePersistentAgentThread, createPersistentAgentPiSessionJsonlThreadRuntime, getPersistentAgentActiveTurnState, getRememberGeneration, SWITCH_WHILE_REMEMBERING_MESSAGE, switchPersistentAgentThreadModel, estimatePersistentAgentThreadContext, buildPersistentAgentBootContext, deletePersistentAgentThread, assertPersistentRoomNotHeldByAnotherProcess, getPersistentAgentRuntimeState, finishPersistentAgentTurn, writePersistentAgentMementoBoundary } from "./persistent-agents.js";
import { roomToolListTokens } from "./room-tool-tokens.js";
import { assertKeepsNoMessages, conversationMovedError, LINE_WAITING, latestTurnKey, rememberRemovedIds, removedIdsOf, sentOnIdsOf, turnAskerOf } from "./persistent-agent-turns.js";
import { isRoomChangeLine, withAnswersKept, withStoredRoomLines, isScheduledRunItem, isShared, isShownRoomLine, isStoredRoomLine, CONVERSATION_TOO_LARGE, legacyInsertIndex, memberAdditions, mergeSaveById, readMessageAuthor, readRemovedIds, REMOVED_IDS_CAP, keyOfId, removalsOfOthers, sameAuthor, storedFailureOwner, withFailureLinesOf, withoutFailureDetails, type MessageAuthor, type ThreadItem, type RoomChange, type SharedSave } from "./thread-items-by-id.js";
import { dismissStoppedQuestion } from "./stopped-question.js";
import { readKeptLanding, readRunningTurn } from "./turn-pieces-store.js";
import { withinLimit } from "./time-limit.js";
import { heldIdFor, lineMayHoldMessages, readHeldMessages, readKnownLine } from "./room-held-words.js";
import { isModelSwitchLine, modelSwitchAwaitsMessage } from "./persistent-agent-conversation-model.js";
import { resolvePersistentRoomEffectiveWorkspacePolicy, persistentRoomRuntimeCwdForEffectiveWorkspacePolicy } from "./persistent-room-workspace-policy.js";
import { rememberSentenceModelName } from "./checkpoint-compression.js";
import { createRoomModelCatalog, keepChatPickAsRoomModel, resolveRoomModel, type RoomModelCatalog } from "./room-models.js";
import { isLinkedRoomId } from "./room-content-source.js";
import { checkpointPromptTokenBudget } from "./persistent-agent-boot.js";
import { effectiveConversationEffortChoice, isRoomEffortLevel, type RoomEffortLevel } from "./persistent-room-effort-settings.js";
import type { PersistentAgentModelLock } from "./persistent-agent-ai-profiles.js";
import type { PersistentAgentThreadRecord } from "./persistent-agent-types.js";
import { persistentAgentModelLocksEqual } from "./persistent-agent-ai-profiles.js";
import { withRoomSaveLock } from "./memory-commit.js";
import { activeRoomLock, REPO_ROOT, roomLockBusyStatus } from "./server-install-root.js";
import { itemsShownTo, pagePerson, type PersistentRoomLiveSession, persistentRoomLiveSessions, type PickShortening, SWITCH_WHILE_ANSWERING_MESSAGE, pagesOnConversation } from "./room-live-sessions.js";
import { oneChatOn } from "./one-chat-switch.js";
import { app } from "./server-app.js";
import { browserSafeMementoBoundaryResponse, getUsablePersistentAgentStatusForNormalUse, persistentAgentNormalUseErrorReply } from "./room-status.js";
import { effortOnModel, parseRoomModelPatch, type RegistryModel, roomModelLockPayload, roomModelRefusal, roomModelsPayload, webChatProviderLabel } from "./ai-models.js";
import { resolveBoundaryFreshThreadModel, roomModelForFirstSave } from "./ai-profile-models.js";
import { readConsultHandoffQueue } from "./consult-handoff.js";
import { overThreadItemCap, untakenTransfers } from "./persistent-agent-threads.js";
import { isSharedServer, roomRoleOf, serverHooks } from "./server-hooks.js";
import { remoteDevices, remoteRoomExposure } from "./request-checks.js";
import { listRoomJobs } from "./room-jobs/jobs-store.js";
import { answerIfAlreadyDeleted, forgetClearsOf, questionKeyOf, refuseUnlessClearsShown, refuseUnlessQuestionHolds, savedPagesStaying, staleForgetRequest } from "./persistent-agent-forget.js";
import { unchosenEffortIn } from "./message-box-row.js";
import { roomNumbers, startTextFit, startTextTokens } from "./room-shortening-numbers.js";
import { writeClearedScreen } from "./cleared-screen.js";
import { DELETE_FAILED, deleteMessages, readDeleteMessagesRequest } from "./forget-messages.js";

// Post-stream landing: thread answers are client-
// authored, and the client's debounced persist fires ~500ms after the LAST
// reveal tick, so a settled turn has a window where the finished answer exists
// only client-side. These helpers guard both directions of the double-write:
// the close-handler landing skips when a client write already carried the
// answer, and a stale client PUT that raced the landing merges instead of
// clobbering the landed answer back out of the file.
function normalizedThreadAnswerText(text: unknown): string {
	return String(text ?? "").replace(/\s+/g, " ").trim();
}

// Whitespace-insensitive containment over the joined assistant texts: the
// client's persisted copy of an answer differs from the server's turn trace
// only in whitespace and item slicing, never in words, so strict equality
// would be fragile and per-item equality would miss multi-part answers.
function threadItemsCarryAssistantText(items: unknown, finalText: string): boolean {
	const wanted = normalizedThreadAnswerText(finalText);
	if (!wanted) return true;
	const joined = normalizedThreadAnswerText(
		(Array.isArray(items) ? items : [])
			.filter((item: any) => item?.kind === "assistant" && typeof item.text === "string")
			.map((item: any) => item.text)
			.join("\n"),
	);
	return joined.includes(wanted);
}

// A landed answer must survive a stale client save. The detached/post-stream
// landing writes the finished answer under detached-* item ids; a client PUT
// that was already in flight when the socket died can arrive afterwards with
// an item list from before the landing, and a wholesale items overwrite would
// clobber the paid answer back out of the file. Merge instead: any landed
// assistant item the incoming list carries neither by id nor by text is
// re-appended (with its landed prompt sibling), and a stale partial reveal of
// that same answer is dropped so the merge never leaves a duplicate fragment
// in front of the full text. An incoming list that DOES carry the answer (the
// pagehide keepalive save's own copy, or the landed items a resume loaded) is
// left untouched. In a thread that also holds shared items
// (thread-items-by-id.ts) it never removes one, and what it brings back goes
// no later than the first shared item the file holds after it.
function mergeLandedAnswerTailIntoClientItems(existingItems: any[], incoming: unknown[]): unknown[] {
	const insertAt = (list: unknown[], items: unknown[], legacyId: string, todayIndex: number): unknown[] => {
		const at = legacyInsertIndex(list, existingItems, legacyId, todayIndex);
		return [...list.slice(0, at), ...items, ...list.slice(at)];
	};
	const landedAssistants = existingItems.filter((item: any) => item?.kind === "assistant" && String(item?.id ?? "").startsWith("detached-assistant-"));
	if (landedAssistants.length === 0 && !existingItems.some((item: any) => String(item?.id ?? "").startsWith("detached-step-"))) return incoming;
	const incomingIds = new Set(incoming.map((item: any) => String(item?.id ?? "")));
	let merged: any[] = [...incoming];
	for (const landed of landedAssistants) {
		const landedId = String((landed as any).id ?? "");
		if (incomingIds.has(landedId)) continue;
		const landedText = String((landed as any).text ?? "");
		if (threadItemsCarryAssistantText(merged, landedText)) continue;
		// Drop a stale partial reveal of THIS answer: assistant items after the
		// list's last user item whose whole text is a fragment of the landed
		// text. Anything else after that user item (a previous turn's answer
		// has different words) is deliberately kept.
		const wanted = normalizedThreadAnswerText(landedText);
		let lastUserIndex = -1;
		for (let i = merged.length - 1; i >= 0; i--) { if ((merged[i] as any)?.kind === "user") { lastUserIndex = i; break; } }
		merged = merged.filter((item: any, index: number) => {
			if (index <= lastUserIndex || item?.kind !== "assistant" || isShared(item)) return true;
			const fragment = normalizedThreadAnswerText(item?.text);
			return !(fragment && wanted.includes(fragment));
		});
		const userSiblingId = `detached-user-${landedId.slice("detached-assistant-".length)}`;
		if (!incomingIds.has(userSiblingId)) {
			const userSibling = existingItems.find((item: any) => String(item?.id ?? "") === userSiblingId);
			if (userSibling && !merged.some((item: any) => item?.kind === "user" && normalizedThreadAnswerText(item?.text) === normalizedThreadAnswerText((userSibling as any).text))) {
				merged = insertAt(merged, [userSibling], userSiblingId, merged.length);
			}
		}
		// The landed turn's steps come back with it, finished, in place of the page's own copies after its last prompt.
		const lastUser = merged.map((item: any) => item?.kind).lastIndexOf("user");
		const landedSteps = existingItems.filter((item: any) => String(item?.id ?? "").startsWith(`detached-step-${landedId.slice("detached-assistant-".length)}-`));
		if (landedSteps.length > 0) {
			const kept = merged.filter((item: any, index: number) => index <= lastUser || item?.kind !== "tool" || isShared(item));
			merged = insertAt(kept, landedSteps, String(landedSteps[0].id), kept.length);
		}
		merged = insertAt(merged, [landed], landedId, merged.length);
	}
	// A landing with steps and no answer is landed content too: its steps come back the same way, after their prompt.
	const stepTurnOf = (item: any) => String(item?.id ?? "").replace(/-\d+$/, "");
	for (const stepTurn of new Set(existingItems.filter((item: any) => String(item?.id ?? "").startsWith("detached-step-")).map(stepTurnOf))) {
		const landedSteps = existingItems.filter((item: any) => stepTurnOf(item) === stepTurn);
		if (landedAssistants.some((landed: any) => String(landed.id) === `detached-assistant-${stepTurn.slice("detached-step-".length)}`) || landedSteps.some((step: any) => incomingIds.has(String(step.id)))) continue;
		const before = existingItems.slice(0, existingItems.indexOf(landedSteps[0]));
		const prompt = [...before].reverse().find((item: any) => item?.kind === "user");
		// With no prompt before them, the steps go after the newest message, as they always did.
		if (!prompt) {
			const lastUser = merged.map((item: any) => item?.kind).lastIndexOf("user");
			const kept = merged.filter((item: any, index: number) => index <= lastUser || item?.kind !== "tool" || isShared(item));
			merged = insertAt(kept, landedSteps, String(landedSteps[0].id), kept.length);
			continue;
		}
		// Anchored on the turn's own prompt (by id, else the same text as often as before it), so a later message never takes its steps.
		const sameText = (item: any) => item?.kind === "user" && normalizedThreadAnswerText(item?.text) === normalizedThreadAnswerText((prompt as any).text);
		const byText = merged.filter(sameText)[before.filter(sameText).length - 1];
		let anchor = merged.findIndex((item: any) => item?.kind === "user" && String(item?.id ?? "") === String((prompt as any).id ?? ""));
		if (anchor < 0 && byText) anchor = merged.indexOf(byText);
		if (anchor < 0) {
			merged = insertAt(merged, [prompt], String((prompt as any).id ?? ""), merged.length);
			anchor = merged.indexOf(prompt);
		}
		let end = merged.findIndex((item: any, index: number) => index > anchor && item?.kind === "user");
		if (end < 0) end = merged.length;
		const stretch = merged.slice(anchor + 1, end);
		// The page's own finished copies of these steps already stand for them; a running or stopped copy never does.
		if (landedSteps.every((step: any) => stretch.some((item: any) => item?.kind === "tool" && item.status !== "running" && item.status !== "stopped" && item.name === step.name && JSON.stringify(item.args ?? {}) === JSON.stringify(step.args ?? {})))) continue;
		const keptStretch = stretch.filter((item: any) => item?.kind !== "tool" || isShared(item));
		merged = insertAt([...merged.slice(0, anchor + 1), ...keptStretch, ...merged.slice(end)], landedSteps, String(landedSteps[0].id), anchor + 1 + keptStretch.length);
	}
	return merged;
}

/**
 * The merged save with the switch lines the file ends with and the save
 * lacks, at its end: the switch wrote them after the page built the save, so
 * they come after all of it, where the page draws them, and the next switch
 * still finds its line last. They take the place of the switch lines the save
 * ends with that the file no longer holds: lines those switches replaced. A
 * line the page removed on purpose stays out.
 */
function withLateSwitchLines(file: readonly unknown[], merged: unknown[], removed: ReadonlySet<string>): unknown[] {
	const idOf = (item: unknown) => String((item as any)?.id ?? "");
	const trailingLines = (items: readonly unknown[]) => {
		let tail = items.length;
		while (tail > 0 && isModelSwitchLine(items[tail - 1])) tail--;
		return tail;
	};
	const inMerged = new Set(merged.map(idOf));
	let lastSaved = -1;
	file.forEach((item, index) => { if (inMerged.has(idOf(item))) lastSaved = index; });
	const late = file.slice(Math.max(trailingLines(file), lastSaved + 1)).filter((item) => !removed.has(idOf(item)));
	if (late.length === 0) return merged;
	const inFile = new Set(file.map(idOf));
	const replaced = merged.slice(trailingLines(merged)).filter((item) => !inFile.has(idOf(item)));
	return [...merged.filter((item) => !replaced.includes(item)), ...late];
}

/**
 * A page save against the file: by id first (thread-items-by-id.ts), for a
 * thread that holds shared items or a save that names removals, then the old
 * merge for old landings. `removed` is remembered for the conversation, so
 * an older save that arrives later does not bring those ids back.
 */
function mergeThreadSave(agentId: string, threadId: string, incoming: unknown, removedNow: string[], sharedSave?: SharedSave): unknown[] | undefined {
	if (!Array.isArray(incoming)) return undefined;
	let existingItems: any[];
	try { existingItems = getPersistentAgentThread(agentId, threadId)?.items ?? []; } catch { return incoming; }
	rememberRemovedIds(agentId, threadId, removedNow);
	const pageItems = withoutPageJoinMarks(existingItems, incoming);
	// The memory keeps only the newest removals; this save's own all count.
	const removed = new Set([...removedIdsOf(agentId, threadId), ...removedNow]);
	// On a shared server several pages save one conversation: a save keeps every item it lacks, unless it was removed.
	const shared = isSharedServer();
	const saved = shared ? (withFailureLinesOf(pageItems, failureLineOwner(agentId, threadId, existingItems), new Set(existingItems.map((item: any) => String(item?.id ?? "")))) as unknown[]) : pageItems;
	// A line a new room from this room writes (isStoredRoomLine) is the server's: a save from a window that hasn't shown it yet keeps it.
	const byId = shared || removed.size > 0 || existingItems.some(isShared) || existingItems.some(isScheduledRunItem) || existingItems.some(isStoredRoomLine) || saved.some(isShownRoomLine) || saved.some((item: any) => item && typeof item === "object" && "landed" in item);
	// Read once: the marker lives in a file, and a save carries many items.
	const latest = byId ? latestTurnKey(agentId, threadId) : undefined;
	const merged = byId ? mergeSaveById(existingItems, saved, removed, (key) => latest === key, shared, sharedSave) : saved;
	// The old merge brings back old landings, never one the page removed.
	const kept = removed.size > 0 ? existingItems.filter((item: any) => !removed.has(String(item?.id ?? ""))) : existingItems;
	// Last, so a line goes after every landing a merge brought back.
	const lines = withStoredRoomLines(existingItems, withLateSwitchLines(existingItems, mergeLandedAnswerTailIntoClientItems(kept, merged), removed), removed);
	return shared ? lines : withAnswersKept(existingItems, withJoinedConsultsKept(existingItems, lines), removed);
}

/**
 * Only the server marks an answer as joined (joinConsultAnswer): a save's own `joined` and `handoffId` on an item the
 * conversation does not hold as joined are dropped, so no page's item gains the weight of the server's.
 */
function withoutPageJoinMarks(file: readonly unknown[], incoming: unknown[]): unknown[] {
	const idOf = (item: unknown) => String((item as { id?: unknown } | null)?.id ?? "");
	const joinedIds = new Set(file.filter((item) => (item as { kind?: unknown } | null)?.kind === "consult" && (item as { joined?: unknown }).joined === true).map(idOf));
	return incoming.map((item) => {
		if (!item || typeof item !== "object" || joinedIds.has(idOf(item)) || !("joined" in item || "handoffId" in item)) return item;
		const { joined: _joined, handoffId: _handoffId, ...rest } = item as Record<string, unknown>;
		return rest;
	});
}

/**
 * Another room's answer the server joined (joinConsultAnswer), as the conversation stores it, kept through a page's save
 * whatever the page sent: a page that missed it (a save on its way, a reload) never removes or changes it. One under
 * the same id gives way to the stored one; a missing one goes back after the item it followed. Only the person's
 * take-out on the live connection removes it (removeJoinedConsult).
 */
function withJoinedConsultsKept(file: readonly unknown[], merged: readonly unknown[]): unknown[] {
	const idOf = (item: unknown) => String((item as { id?: unknown } | null)?.id ?? "");
	const joined = (item: unknown) => (item as { kind?: unknown } | null)?.kind === "consult" && (item as { joined?: unknown }).joined === true;
	const out = [...merged];
	file.forEach((item, index) => {
		if (!joined(item)) return;
		const at = out.findIndex((each) => idOf(each) === idOf(item));
		if (at >= 0) {
			out[at] = item;
			return;
		}
		const before = index > 0 ? out.findIndex((each) => idOf(each) === idOf(file[index - 1])) : -1;
		out.splice(index === 0 ? 0 : before >= 0 ? before + 1 : out.length, 0, item);
	});
	return out;
}

/**
 * Who a failure line of this conversation concerns: the one its stored copy says (storedFailureOwner), else the person who started its
 * turn, as the turn's start kept them with its key (beginPersistentAgentTurn); nobody (null) for a schedule's turn or a
 * line of no turn; not known (undefined) for a turn with no such record, whose line nobody is told whole.
 */
function failureLineOwner(agentId: string, threadId: string, stored: readonly unknown[]): (lineId: string) => MessageAuthor | null | undefined {
	const byId = new Map(stored.map((item) => [String((item as ThreadItem | null)?.id ?? ""), item as ThreadItem & { concerns?: unknown }]));
	return (lineId) => {
		const kept = storedFailureOwner(byId.get(lineId));
		if (kept !== undefined) return kept;
		const key = keyOfId(lineId);
		if (!key) return null;
		try { return turnAskerOf(agentId, threadId, key); } catch { return undefined; }
	};
}

/** The sentence a save gets that would remove another person's message, or one nobody's. */
export const MESSAGE_NOT_YOURS = Object.freeze({ code: "message_not_yours", error: "You can't remove or change someone else's message." });
/** A page put forward a new message under an id that is someone else's (idOfSomeoneElse): nothing is kept. */
export const ID_OF_SOMEONE_ELSE = Object.freeze({ code: "id_taken", error: "That change couldn't be made, so nothing changed." });

/**
 * A save on a shared server, before anything is written: the edition's rule
 * for this saver (threadSaveRule), then the removals it may make. Someone who
 * may only add removes only their own messages; any other id they name is
 * dropped (the page names an answer's echoed parts by itself). Nobody removes
 * another person's message, or one nobody's: such a save is refused whole.
 * A person's message it adds is stamped with the saver, or with the running
 * answer's author for its own question and the messages it took.
 */
function sharedSaveOf(req: FastifyRequest, agentId: string, threadId: string, state: unknown, removedNow: string[], incoming: unknown): { refused: { status: number; code: string; error: string } } | { removed: string[]; save?: SharedSave } {
	const runtime = getPersistentAgentRuntimeState(agentId);
	const existing = getPersistentAgentThread(agentId, threadId);
	const facts = { createsConversation: !existing, movesPointer: state !== "standby" && runtime.activeThreadId !== threadId, roomHasOpenConversation: runtime.activeThreadId !== null };
	const rule = serverHooks().threadSaveRule?.(req, agentId, facts) ?? { addOnly: false };
	if ("refused" in rule) return { refused: rule.refused };
	// Another conversation would leave the open one's waiting messages where no answer reaches them.
	if (facts.movesPointer && runtime.activeThreadId && lineMayHoldMessages(agentId, runtime.activeThreadId)) return { refused: { status: 409, ...LINE_WAITING } };
	// A line that can't be read holds ids nobody can name, so no save may take one of them (serverHeldIds).
	try { readKnownLine(agentId, threadId); } catch { return { refused: { status: 409, ...LINE_WAITING } }; }
	const who = serverHooks().roomPerson?.(req);
	const saver: MessageAuthor | undefined = who ? { person: who.person, space: who.space } : undefined;
	const items = (existing?.items ?? []) as unknown[];
	// Each id the server holds outside the file is the person's its record names, for good (serverHeldIds), judged by
	// that record, never by a copy a save put in the file. A removal or an item naming someone else's is dropped from the
	// save and the rest goes through (other pages name such an id as removed in their routine saves); one of the running
	// answer's is dropped whoever sends it, and a save naming it keeps the turn's copy.
	const held = serverHeldIds(agentId, threadId);
	// A message waiting in the line is the line's until its turn takes it: no save adds or removes it, its sender's neither.
	const othersHeld = new Set([...held].filter(([, record]) => !record.running && (record.waiting || !sameAuthor(record.author, saver))).map(([id]) => id));
	const users = new Set(items.filter((item) => (item as { kind?: unknown } | null)?.kind === "user").map((item) => String((item as { id?: unknown }).id ?? "")));
	// A line about a change to the room is the server's: a save naming it removes nothing.
	const lines = new Set(items.filter(isRoomChangeLine).map((item) => String((item as { id?: unknown }).id ?? "")));
	const removed = (rule.addOnly ? removedNow.filter((id) => users.has(id) || held.has(id)) : removedNow).filter((id) => !lines.has(id) && !held.get(id)?.running && !othersHeld.has(id));
	if (removalsOfOthers(items, removed.filter((id) => !held.has(id)), saver, rule.addOnly).length > 0) return { refused: { status: 409, ...MESSAGE_NOT_YOURS } };
	// Someone who can only chat never makes the conversation drop an item that isn't theirs: a save whose additions
	// would take it past what it keeps is refused before anything is written, and what was saved before stays. So once
	// a conversation is full, their page saves nothing new to it; the owner's and editors' saves and the answers still
	// roll the oldest out.
	if (rule.addOnly && Array.isArray(incoming)) {
		const left = items.filter((item) => !removed.includes(String((item as { id?: unknown } | null)?.id ?? "")));
		if (overThreadItemCap([...left, ...memberAdditions(items, incoming, new Set(removed))])) return { refused: { status: 413, code: "conversation_full", error: CONVERSATION_TOO_LARGE } };
	}
	if (!saver) return { removed };
	const running = new Map([...held].flatMap(([id, record]) => (record.running ? [[id, record.running] as const] : [])));
	return { removed, save: { saver, addOnly: rule.addOnly, running, othersHeld, held: new Set(held.keys()) } };
}

/**
 * Whether an id a page puts forward for something new is someone else's in this conversation, on a shared server:
 * an item of its file under that id, or one the server holds outside it (serverHeldIds), whose recorded person isn't
 * `who`. An id an item with no person holds (an answer, a change line, a scheduled run's question) is taken for
 * everyone. Every way a page names a new item asks this before anything is kept (the socket's hold, prompt, continue
 * and steer, which add the waiting messages only the room host knows); a save leaves such ids out (sharedSaveOf).
 * `heldTheirs`: a held message under the id is the sender's as the held list judges it (heldIsTheirs: one held before
 * writers were kept is the owner's), so it doesn't count. A file that can't be read makes every id someone else's.
 */
export function idOfSomeoneElse(agentId: string, threadId: string, id: string, who: MessageAuthor | undefined, heldTheirs = false): boolean {
	if (!isSharedServer()) return false;
	try {
		const record = serverHeldIds(agentId, threadId).get(id);
		if (record && !(record.held && heldTheirs) && !sameAuthor(record.author, who)) return true;
		const stored = ((getPersistentAgentThread(agentId, threadId)?.items ?? []) as unknown[]).find((item) => String((item as { id?: unknown } | null)?.id ?? "") === id);
		return stored !== undefined && !((stored as { kind?: unknown }).kind === "user" && sameAuthor(readMessageAuthor((stored as { author?: unknown }).author), who));
	} catch {
		return true;
	}
}

/**
 * Of the messages a page took out as shown not sent, the ones still not sent: a message the room sent on since (markSentOn)
 * is past that mark, whichever page's save and in whatever order it comes. A person's own removal goes as `removed` and
 * always counts. A message sent on that fails again is kept out on the server's side.
 */
function stillNotSent(agentId: string, threadId: string, ids: readonly string[]): string[] {
	if (ids.length === 0) return [];
	const sentOn = sentOnIdsOf(agentId, threadId);
	return ids.filter((id) => !sentOn.has(id));
}

/**
 * Every id the server holds for a conversation outside its file, with whom its record names: the running answer's
 * own items (its question, the messages it took, its lines; `running`), a failed question offered back to its sender,
 * and the held messages. A message sent while an answer runs is in the running answer's record once taken; until then
 * only its sender's page knows its id. Items the file holds are judged by their stored author (removalsOfOthers).
 * A person's message the server holds also holds the id its words would be held under if its answer fails (heldIdFor),
 * for the same person, so nobody else takes that id first.
 */
function serverHeldIds(agentId: string, threadId: string): Map<string, { readonly author: MessageAuthor | undefined; readonly running?: ThreadItem; readonly held?: true; readonly waiting?: true }> {
	const held = new Map<string, { readonly author: MessageAuthor | undefined; readonly running?: ThreadItem; readonly held?: true; readonly waiting?: true }>();
	for (const message of readHeldMessages(agentId, threadId)) held.set(message.id, { author: message.author, held: true });
	const sources: Array<{ id: string; author: MessageAuthor | undefined }> = [];
	// A message waiting in the line is its sender's, as the conversation shows it to everyone.
	for (const entry of readKnownLine(agentId, threadId)) {
		held.set(entry.id, { author: entry.author, waiting: true });
		sources.push({ id: entry.id, author: entry.author });
	}
	for (const item of readKeptLanding(agentId, threadId)?.own ?? []) {
		const author = readMessageAuthor((item as { author?: unknown }).author);
		held.set(String(item.id), { author });
		if ((item as { kind?: unknown }).kind === "user") sources.push({ id: String(item.id), author });
	}
	for (const item of readRunningTurn(agentId, threadId)?.own ?? []) {
		const author = readMessageAuthor((item as { author?: unknown }).author);
		held.set(String(item.id), { author, running: item });
		if ((item as { kind?: unknown }).kind === "user") sources.push({ id: String(item.id), author });
	}
	for (const { id, author } of sources) if (!held.has(heldIdFor(id))) held.set(heldIdFor(id), { author });
	return held;
}

// The save carries every chat item of the open conversation, and opening a
// room re-saves the thread it read, so a save the server refuses keeps the
// room shut. Items are text (attachments are metadata; files go through the
// shelf route) and each tool result is cut near 50 KB by the runtime, so 64
// MB holds over a thousand full tool results, far past the default 1 MiB a
// long conversation reaches.
/** Whether the room has another conversation open than this one, and one that is still there. */
function openElsewhere(agentId: string, threadId: string): boolean {
	const { state, activeThreadId } = getPersistentAgentRuntimeState(agentId);
	if (state === "idle" || !activeThreadId || activeThreadId === threadId) return false;
	const open = getPersistentAgentThread(agentId, activeThreadId);
	return !!open && open.state !== "closed";
}

app.put("/api/persistent-agents/:id/threads/:threadId", { bodyLimit: 64 * 1024 * 1024 }, async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	const threadId = String((req.params as any).threadId ?? "").trim();
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		const body = (req.body ?? {}) as any;
		// A page that is behind (another window or the phone opened the room afresh meanwhile) never takes the room back to
		// its own conversation: the two would take turns as the open one, each with a part of the messages. Its opening is
		// refused, and it then opens the room as it is; its other saves keep their words and move nothing.
		const movedOn = body.follows === true && !isSharedServer() && openElsewhere(status.id, threadId);
		if (movedOn && body.origin === "launcher") throw conversationMovedError();
		const effectiveWorkspacePolicy = resolvePersistentRoomEffectiveWorkspacePolicy(status.id, threadId);
		const runtimeCwd = persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(effectiveWorkspacePolicy, REPO_ROOT);
		// A save that raced a server-side landing merges the landed items in
		// instead of overwriting them away (mergeThreadSave).
		let removedNow = [...new Set([...readRemovedIds(body.removed), ...stillNotSent(status.id, threadId, readRemovedIds(body.notSent))])].slice(0, REMOVED_IDS_CAP);
		let sharedSave: SharedSave | undefined;
		if (isSharedServer()) {
			const rule = sharedSaveOf(req, status.id, threadId, body.state, removedNow, body.items);
			if ("refused" in rule) return reply.code(rule.refused.status).send({ code: rule.refused.code, error: rule.refused.error });
			removedNow = rule.removed;
			sharedSave = rule.save;
		}
		const items = mergeThreadSave(status.id, threadId, isSharedServer() ? withoutFailureDetails(body.items) : body.items, removedNow, sharedSave);
		// The server decides the lock: a saved conversation keeps its own, a new
		// one starts on the room's conversation model. A model the client names
		// is not a choice (choices are made in Room settings, General).
		const existing = getPersistentAgentThread(status.id, threadId);
		const model = existing?.model ?? roomModelForFirstSave(status.id);
		// A page's save names only the transfers it added: they join the stored queue, which a message may have taken
		// meanwhile, and the server itself adds to (a room's answer it joined). One a message already carried stays out,
		// whatever the page remembers; named twice, one stays. Only a message, or the person taking one out, empties it.
		const stored = readConsultHandoffQueue(existing?.pendingHandoffs);
		const pendingHandoffs = Array.isArray(body.pendingHandoffs)
			? [...stored, ...untakenTransfers(status.id, threadId, body.pendingHandoffs.filter((block: unknown) => !stored.includes(block as string)))]
			: body.pendingHandoffs;
		const written = writePersistentAgentThread(status.id, threadId, { state: body.state, origin: body.origin, model, items, pendingHandoffs }, {
			createRuntime: ({ model }) => createPersistentAgentPiSessionJsonlThreadRuntime({
				agentId: status.id,
				threadId,
				model,
				cwd: runtimeCwd,
			}),
			// An active save is how a conversation is switched to and moves the
			// pointer; a standby save parks a conversation (the room-exit save,
			// a late debounced persist) and must never steal the pointer from a
			// newer one.
			...(body.state === "standby" || movedOn ? { keepRuntimeIfMoved: true } : {}),
		});
		// The page takes this answer as its conversation: shown to its person, as the conversation's read is.
		return { ...written, thread: { ...written.thread, items: itemsShownTo(req, status.id, written.thread.items) } };
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

// The switch: an open conversation continues on another model between turns.
// Refused while the room answers or a Remember reads the conversation. In a
// one-chat room a chat the new model doesn't fit is shortened for it first
// (PickShortening), and then fits as a new conversation on it would; elsewhere
// such a switch is refused. The fit is the larger of
// what the provider last measured and the one estimator over every message,
// the system prompt and the tool definitions, with a 15 percent margin, under
// the new window minus the compaction reserve. A null measurement never
// refuses (it only means no answer since the last compaction; the estimate
// always exists). Once the conversation runs on the pick, the pick is also the
// room's conversation model (keepChatPickAsRoomModel). A refusal before
// anything was written carries a code (switch_room_busy, switch_answering,
// switch_remembering, switch_too_long, switch_not_ready); a failure after the conversation moved
// answers with the model it is stored on now, and leaves the room's model.
app.post("/api/persistent-agents/:id/threads/:threadId/switch-model", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	const threadId = String((req.params as any).threadId ?? "").trim();
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		const catalog = createRoomModelCatalog();
		const lock = parseRoomModelPatch({ conversation: req.body ?? {} }, catalog, { allowClear: false }).conversation!;
		const thread = getPersistentAgentThread(status.id, threadId);
		if (!thread || thread.state === "closed") return reply.code(404).send({ error: "That conversation is not open." });
		// A scheduled run is working this room: its session file has one
		// writer, so the switch waits, as memory undo does. The
		// room's own web session is not in the way: the switch rebinds it.
		const roomLockState = activeRoomLock(status.id);
		if (roomLockState?.surface === "scheduler") {
			return reply.code(409).send({ error: `This room is ${roomLockBusyStatus(roomLockState)}. Wait for it to finish, then switch the model.`, code: "switch_room_busy" });
		}
		if (getPersistentAgentActiveTurnState(status.id, threadId).state !== "idle") return reply.code(409).send({ error: SWITCH_WHILE_ANSWERING_MESSAGE, code: "switch_answering" });
		if (getRememberGeneration(status.id, threadId)) return reply.code(409).send({ error: SWITCH_WHILE_REMEMBERING_MESSAGE, code: "switch_remembering" });
		const registry = catalog.registry;
		const target = registry.find(lock.provider, lock.model);
		if (!target) return reply.code(400).send({ error: `${lock.model} is not offered for rooms by ${webChatProviderLabel(lock.provider)}.` });
		const runtimeCwd = persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(resolvePersistentRoomEffectiveWorkspacePolicy(status.id, threadId), REPO_ROOT);
		const live = persistentRoomLiveSessions.get(status.id);
		const liveHere = live && live.conversationId === threadId ? live : null;
		let fit = conversationSwitchFit(status.id, threadId, target, runtimeCwd, liveHere);
		// The name the app shows, as in every other sentence (a gateway's raw id tidied).
		const currentName = () => rememberSentenceModelName(roomModelLockPayload(thread.model, registry, catalog) ?? thread.model);
		const modelName = rememberSentenceModelName(roomModelLockPayload(lock, registry, catalog)!);
		// From one way to another of the same model, the name alone would say that nothing changed.
		const name = lock.provider !== thread.model.provider && modelName === currentName() ? `${modelName} (${wayOf({ id: lock.provider, label: webChatProviderLabel(lock.provider) })})` : modelName;
		// A one-chat room's chat is shortened for the pick before its switch (PickShortening), in its live session.
		// A model the room is too small for, even with no chat, is refused as before: no shortening makes it fit.
		const oneChat = !isSharedServer() && oneChatOn(status.id) && (fit.fits || freshFitOn(freshConversationNeeds(status.id, threadId, thread.model), target));
		const notNowLine = `${name} can't take over right now. Try again in a moment.`;
		if (!fit.fits && oneChat && !liveHere) return reply.code(409).send({ error: notNowLine, code: "switch_not_ready", fit });
		const stillTooLongLine = () => `${name} can't read enough of this chat to take over, so it stays on ${currentName()}. Pick a model with a larger context window.`;
		const shortenFirst: PickShortening | undefined = !fit.fits && oneChat && liveHere ? {
			target: { provider: target.provider, id: target.id, contextWindow: Number(target.contextWindow) || 0 },
			fits: () => conversationSwitchFit(status.id, threadId, target, runtimeCwd, liveHere).fits,
			// As the boot builder starts a new conversation on the pick: its start text as built, with no margin, so the list,
			// a new conversation and a pick agree; the chat within the room the runtime's limit leaves it.
			fitsCut: (systemPrompt) => {
				const { estimated } = conversationSwitchNeeds(status.id, threadId, runtimeCwd, liveHere);
				const startText = systemPrompt === undefined ? estimated.systemPrompt + estimated.tools : startTextTokens(systemPrompt, estimated.tools);
				return estimated.messages <= roomNumbers({ provider: target.provider, model: target.id, contextWindow: Number(target.contextWindow) || 0 }, startText).chatRoom;
			},
			chatRoom: (systemPrompt) => roomNumbers({ provider: target.provider, model: target.id, contextWindow: Number(target.contextWindow) || 0 }, startTextTokens(systemPrompt, conversationSwitchNeeds(status.id, threadId, runtimeCwd, liveHere).estimated.tools)).chatRoom,
			notShortened: () => Object.assign(new Error(`The chat stays on ${currentName()}: it couldn't be shortened for ${name}. Try again in a few minutes.`), { statusCode: 409, code: "switch_not_ready" }),
			stopped: () => Object.assign(new Error(`You stopped the switch to ${name}. The chat stays on ${currentName()}.`), { statusCode: 409, code: "switch_not_ready" }),
			gone: () => Object.assign(new Error(notNowLine), { statusCode: 409, code: "switch_not_ready" }),
			stillTooLong: () => Object.assign(new Error(stillTooLongLine()), { statusCode: 409, code: "switch_too_long" }),
		} : undefined;
		if (!fit.fits && !shortenFirst) {
			// A desktop room the update has not made one chat yet has no new conversation to start either: the chat stays.
			const staysOn = isSharedServer() ? null : rememberSentenceModelName(roomModelLockPayload(thread.model, registry, catalog) ?? thread.model);
			return reply.code(409).send({
				error: staysOn
					? `This chat is too long for ${name} to read now. It stays on ${staysOn}.`
					: `This conversation is too long for ${name} to read. It stays on its current model. To continue on ${name}, Remember it and start a new conversation.`,
				code: "switch_too_long",
				fit,
			});
		}
		const notice = `Continued on ${name}`;
		// On a shared server the line says who switched, each page in its own words.
		const switcher = isSharedServer() ? pagePerson(req) : undefined;
		const change: RoomChange | undefined = switcher ? { kind: "model", by: { person: switcher.person, space: switcher.space }, model: name } : undefined;
		const wordsFor = (id: string) => (change ? String((itemsShownTo(req, status.id, [{ kind: "system", id, text: notice, roomChange: change }])[0] as { text?: unknown }).text ?? notice) : notice);
		// The line the switch wrote, with its id, so a client that did not hear
		// the socket's frame adds this line and not a second one of its own.
		// `replaces`: the line a switch right after another took the place of.
		let written: { id: string; text: string; replaces?: string } | null = null;
		if (!persistentAgentModelLocksEqual(thread.model, lock)) {
			try {
				if (liveHere) {
					const { noticeId, replaces } = await liveHere.switchModel(lock, notice, change, shortenFirst);
					written = { id: noticeId, text: wordsFor(noticeId), ...(replaces ? { replaces } : {}) };
					if (shortenFirst) fit = conversationSwitchFit(status.id, threadId, target, runtimeCwd, liveHere);
				} else {
					const switched = switchPersistentAgentThreadModel(status.id, threadId, lock, { notice, runtimeCwd, ...(change ? { change } : {}) });
					const last = switched.thread.items[switched.thread.items.length - 1] as { id?: string } | undefined;
					written = { id: String(last?.id ?? ""), text: wordsFor(String(last?.id ?? "")), ...(switched.replaces ? { replaces: switched.replaces } : {}) };
				}
			} catch (error) {
				// The live rebind can fail after the conversation moved on disk
				// (the new model's boot refused): the answer names the model the
				// conversation is stored on, so the page shows the truth.
				const stored = getPersistentAgentThread(status.id, threadId)?.model;
				if (!stored || persistentAgentModelLocksEqual(stored, thread.model)) throw error;
				const code = typeof (error as any)?.code === "string" ? (error as any).code : "switch_rebind_failed";
				return reply.code((error as any)?.statusCode ?? 500).send({ error: (error as Error).message, code, model: roomModelLockPayload(stored, registry, catalog) });
			}
		} else {
			markPersistentAgentThreadModelChosen(status.id, threadId);
		}
		// The conversation already runs on the pick: a failed write only leaves the
		// room's model as it was, which the answer's `models` then shows.
		try { keepChatPickAsRoomModel(status.id, lock, catalog); } catch (error) { app.log.warn({ err: error }, "failed to keep the chat's pick as the room's conversation model"); }
		return { agentId: status.id, conversationId: threadId, model: roomModelLockPayload(lock, registry, catalog), notice: written, fit, models: roomModelsPayload(status.id, createRoomModelCatalog()) };
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

/** The switch's margin on the estimate, the same the probe measured against (real/estimate 1.084). */
const SWITCH_FIT_MARGIN = 1.15;

/** What one conversation needs from any model it would switch to, measured once: compared per model by switchFitOn. */
function conversationSwitchNeeds(agentId: string, threadId: string, runtimeCwd: string, live: PersistentRoomLiveSession | null): SwitchNeeds {
	const estimate = estimatePersistentAgentThreadContext(agentId, threadId, runtimeCwd);
	const liveTools = live?.toolDefinitionTokens() ?? null;
	return {
		measured: live?.measuredContextTokens() ?? null,
		estimated: {
			messages: estimate.messagesTokens,
			systemPrompt: estimate.systemPromptTokens,
			...(liveTools != null ? { tools: liveTools, toolsFrom: "session" as const } : { tools: roomToolListTokens(agentId, resolvePersistentRoomEffectiveWorkspacePolicy(agentId, threadId)), toolsFrom: "room tool list" as const }),
		},
		reserve: SettingsManager.create(runtimeCwd, getAgentDir()).getCompactionSettings().reserveTokens,
	};
}

type SwitchNeeds = {
	measured: number | null;
	estimated: { messages: number; systemPrompt: number; tools: number; toolsFrom: "session" | "room tool list" };
	reserve: number;
};

/** The numbers the switch's fit is decided on, returned with the answer so a refusal can say them. */
function switchFitOn(needs: SwitchNeeds, target: RegistryModel) {
	const estimated = needs.estimated.messages + needs.estimated.systemPrompt + needs.estimated.tools;
	// The measured count is real already; the estimate is counted the way the target model counts.
	const needed = switchFitNeededTokens({ measured: needs.measured, estimated, model: { provider: target.provider, model: target.id }, margin: SWITCH_FIT_MARGIN });
	const window = typeof target.contextWindow === "number" ? target.contextWindow : 0;
	const available = window - needs.reserve;
	return {
		fits: window > 0 && needed <= available,
		needed,
		available,
		window,
		reserve: needs.reserve,
		margin: SWITCH_FIT_MARGIN,
		measured: needs.measured,
		estimated: needs.estimated,
	};
}

/** A private conversation's message refused because the room it reads has no model it can run now. */
export const LINKED_ROOM_NO_MODEL = "This room can't answer right now. Try again in a moment.";
/** A message whose person pressed Stop, or lost the room, while its conversation was shortened for the room's model. */
export const LINKED_ROOM_STOPPED = Object.freeze({ code: "stopped_before_answer", message: "You stopped this message before it was answered." });

/**
 * A linked room's conversation (room-content-source.ts) runs on the model the
 * room it reads picks now, whatever it has said already: before each message,
 * a pick that moved switches it through its live session, as the switch does.
 * A conversation too long for the new model is shortened on it, as the runtime
 * shortens one near the end of its window; when that fails, or leaves it too
 * long still, the message is refused with Start fresh as the way on, the
 * conversation kept as it was said. A pick that can't run refuses the message
 * too, so it never runs on any other model. A shortening Stop or a cut ended
 * refuses it as stopped (LINKED_ROOM_STOPPED). True when it switched, which
 * rebound the session.
 */
export async function followLinkedRoomModel(agentId: string, threadId: string, live: PersistentRoomLiveSession): Promise<boolean> {
	if (!isLinkedRoomId(agentId)) return false;
	const thread = getPersistentAgentThread(agentId, threadId);
	if (!thread || thread.state === "closed" || thread.runtime.kind !== "pi-session-jsonl") return false;
	const catalog = createRoomModelCatalog();
	const resolved = resolveRoomModel(agentId, "conversation", catalog);
	const lock = resolved.effective;
	if (!lock) throw roomModelRefusal(resolved, "conversation", catalog) ?? Object.assign(new Error(LINKED_ROOM_NO_MODEL), { statusCode: 409, code: "room_model_unavailable" });
	const runtimeCwd = persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(resolvePersistentRoomEffectiveWorkspacePolicy(agentId, threadId), REPO_ROOT);
	const switching = !persistentAgentModelLocksEqual(thread.model, lock);
	// A switch refused as too long leaves the conversation on the new model with no message since: the next one is
	// checked the same way, never sent too long.
	if (!switching && !modelSwitchAwaitsMessage(agentId, threadId, runtimeCwd)) return false;
	const registry = catalog.registry;
	const target = registry.find(lock.provider, lock.model);
	if (!target) throw Object.assign(new Error(LINKED_ROOM_NO_MODEL), { statusCode: 409, code: "room_model_unavailable" });
	const name = rememberSentenceModelName(roomModelLockPayload(lock, registry, catalog)!);
	const fits = conversationSwitchFit(agentId, threadId, target, runtimeCwd, live).fits;
	if (switching) await live.switchModel(lock, `Continued on ${name}`);
	if (fits) return switching;
	const tooLong = () => Object.assign(new Error(`This conversation is too long for ${name}, which the room uses now. Start fresh to go on.`), { statusCode: 409, code: "switch_too_long" });
	try {
		await live.shorten();
	} catch (error) {
		if ((error as { code?: unknown } | null)?.code === LINKED_ROOM_STOPPED.code) throw error;
		throw tooLong();
	}
	if (!conversationSwitchFit(agentId, threadId, target, runtimeCwd, live).fits) throw tooLong();
	return switching;
}

/**
 * At each bind of a linked room's connection, before its session binds: a conversation with no answer running moves to the
 * model the room it reads picks now, with its "Continued on" line, so a model taken off the server never keeps it shut.
 * Whether it fits waits for its next message: followLinkedRoomModel reads the line as a switch awaiting one. The record
 * after the move, or undefined when nothing moved.
 */
export function followLinkedRoomModelAtOpen(agentId: string, threadId: string): PersistentAgentThreadRecord | undefined {
	if (!isLinkedRoomId(agentId)) return undefined;
	const thread = getPersistentAgentThread(agentId, threadId);
	if (!thread || thread.state === "closed" || thread.runtime.kind !== "pi-session-jsonl") return undefined;
	const catalog = createRoomModelCatalog();
	const lock = resolveRoomModel(agentId, "conversation", catalog).effective;
	if (!lock || persistentAgentModelLocksEqual(thread.model, lock) || !catalog.registry.find(lock.provider, lock.model)) return undefined;
	const name = rememberSentenceModelName(roomModelLockPayload(lock, catalog.registry, catalog)!);
	const runtimeCwd = persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(resolvePersistentRoomEffectiveWorkspacePolicy(agentId, threadId), REPO_ROOT);
	return switchPersistentAgentThreadModel(agentId, threadId, lock, { notice: `Continued on ${name}`, runtimeCwd }).thread;
}

function conversationSwitchFit(agentId: string, threadId: string, target: RegistryModel, runtimeCwd: string, live: PersistentRoomLiveSession | null) {
	return switchFitOn(conversationSwitchNeeds(agentId, threadId, runtimeCwd, live), target);
}

/** `floorTokens`: the start text with every note in view cut, where the start text may cut notes to fit a model (the desktop); else null. */
type FreshNeeds = { bootTokens: number; floorTokens: number | null; tools: number; reserve: number };

/**
 * What a new conversation of this room needs from a model before anything is
 * said: the boot prompt it would start on (the room's memory as it is now,
 * plus `extraTokens` a save is about to add) and the room's tool list, both
 * under the room's folder settings, which every conversation runs on. Built
 * once, compared per model by freshFitOn.
 */
function freshConversationNeeds(agentId: string, threadId: string, model: PersistentAgentModelLock, extraTokens = 0): FreshNeeds {
	const policy = resolvePersistentRoomEffectiveWorkspacePolicy(agentId, threadId);
	const workspaceCapability = policy.capability;
	const runtimeCwd = persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(policy, REPO_ROOT);
	const boot = buildPersistentAgentBootContext({ agentId, conversationId: threadId, sessionId: null, model, ...(workspaceCapability ? { workspaceCapability } : {}) }, { floor: true });
	return {
		bootTokens: estimateTokens(boot.systemPrompt) + extraTokens,
		floorTokens: boot.notesFloorTokens === null ? null : boot.notesFloorTokens + extraTokens,
		tools: roomToolListTokens(agentId, policy),
		reserve: SettingsManager.create(runtimeCwd, getAgentDir()).getCompactionSettings().reserveTokens,
	};
}

/**
 * Whether a new conversation can start on this model: the boot gate's own
 * budget (persistent-agent-boot.ts, the last guard), and the switch's fit of
 * that boot prompt and the tools, so a model offered for a new conversation
 * is never one the boot then refuses. The Remember route asks the same.
 */
function freshFitOn(needs: FreshNeeds, target: RegistryModel): boolean {
	const lock = { provider: target.provider, model: target.id };
	const window = typeof target.contextWindow === "number" ? target.contextWindow : 0;
	const budget = Number.isFinite(target.maxTokens) ? checkpointPromptTokenBudget({ contextWindow: window, maxOutputTokens: target.maxTokens }, lock) : Number.POSITIVE_INFINITY;
	// Where notes are cut to fit (the boot builder, notes-in-view.ts), a model is too small only when the start text
	// with every note cut doesn't fit it, so a smaller window is never offered where a larger one is refused. The boot
	// gate refuses there only what the budget doesn't hold whole and, every note cut, leaves the chat less than a
	// shortening needs (persistent-agent-boot.ts).
	const fit = startTextFit({ ...lock, contextWindow: window }, needs.tools, budget);
	const bootTokens = needs.floorTokens === null ? needs.bootTokens : Math.min(needs.bootTokens, needs.floorTokens);
	const bootFits = needs.floorTokens === null ? bootTokens <= budget : !(needs.bootTokens > budget && needs.floorTokens > fit.chatMinLimit);
	const fits = switchFitOn({ measured: null, estimated: { messages: 0, systemPrompt: bootTokens, tools: needs.tools, toolsFrom: "room tool list" }, reserve: needs.reserve }, target).fits;
	return bootFits && fits;
}

/** Whether a new conversation of this room could start on `lock` now, counting `extraTokens` a save adds to the memory. */
function freshConversationFits(agentId: string, threadId: string, lock: PersistentAgentModelLock, catalog: RoomModelCatalog, extraTokens = 0): boolean {
	const target = catalog.registry.find(lock.provider, lock.model);
	return Boolean(target) && freshFitOn(freshConversationNeeds(agentId, threadId, lock, extraTokens), target!);
}

/**
 * The level the runtime restores when it resumes this conversation's session:
 * the last one it saved, once the session holds a message (an empty session
 * starts again at the machine's default). Null when there is none to restore.
 */
function sessionRestoredEffort(agentId: string, thread: PersistentAgentThreadRecord, runtimeCwd: string): RoomEffortLevel | null {
	if (thread.runtime.kind !== "pi-session-jsonl") return null;
	try {
		const branch = openPersistentAgentPiSessionManager(agentId, thread.runtime, runtimeCwd).getBranch();
		if (!branch.some((entry) => entry.type === "message")) return null;
		const saved = branch.filter((entry) => entry.type === "thinking_level_change").at(-1) as { thinkingLevel?: unknown } | undefined;
		return isRoomEffortLevel(saved?.thinkingLevel) ? saved.thinkingLevel : null;
	} catch {
		return null;
	}
}

// The message box's model panel, in one read: for every model the room
// offers, whether this conversation switches to it in place (`fits`, the
// switch's own check), whether a new conversation could start on it
// (`freshFits`, the Remember route's check), and the conversation's effort as
// that model would run it (always one of its ladder's rungs). The estimate is
// made once for all models; nothing is written.
app.get("/api/persistent-agents/:id/threads/:threadId/model-options", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	const threadId = String((req.params as any).threadId ?? "").trim();
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		const thread = getPersistentAgentThread(status.id, threadId);
		if (!thread || thread.state === "closed") return reply.code(404).send({ error: "That conversation is not open." });
		const catalog = createRoomModelCatalog();
		const runtimeCwd = persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(resolvePersistentRoomEffectiveWorkspacePolicy(status.id, threadId), REPO_ROOT);
		const live = persistentRoomLiveSessions.get(status.id);
		const liveHere = live && live.conversationId === threadId ? live : null;
		// An older conversation that is not Pi-backed cannot switch at all.
		const switchNeeds = thread.runtime.kind === "pi-session-jsonl" ? conversationSwitchNeeds(status.id, threadId, runtimeCwd, liveHere) : null;
		const freshNeeds = freshConversationNeeds(status.id, threadId, thread.model);
		// With no level chosen anywhere a conversation runs at the level its
		// session restores, else at the machine's default, else the runtime's
		// own for that model.
		const chosen = effectiveConversationEffortChoice(status.id, threadId) ?? sessionRestoredEffort(status.id, thread, runtimeCwd);
		const unchosen = unchosenEffortIn(runtimeCwd);
		const models = catalog.providers.flatMap((provider) => provider.conversation.flatMap((lock) => {
			if (!catalog.availability(lock, "conversation").ok) return [];
			const target = catalog.registry.find(lock.provider, lock.model);
			if (!target) return [];
			return [{ provider: lock.provider, model: lock.model, fits: switchNeeds ? switchFitOn(switchNeeds, target).fits : false, freshFits: freshFitOn(freshNeeds, target), effort: effortOnModel(target, chosen ?? unchosen(target)) }];
		}));
		return { agentId: status.id, conversationId: threadId, models };
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

/** The refusal a change only the room's owner and editors may make gets, in the words and code of the shared server's door. */
const OWNER_EDITORS_ONLY = { error: "You can't change this. Only the room's owner and editors can.", code: "room_owner_editors_only" } as const;

/** The tunnel's words to a device no longer paired (request-checks.ts) and to one set to viewing only (remote-routes.ts): change together. */
const DEVICE_NOT_PAIRED = { error: "This device is not paired with exxperts. Generate a pairing code on the computer and scan it with this device.", code: "remote_device_auth_required" } as const;
const DEVICE_VIEW_ONLY = { error: "This device is set to viewing only. Change it on the computer to interact remotely.", code: "remote_read_only" } as const;

/** The refusal of a change whose asker may no longer use the room at all, read once it waited for the save lock. */
const ROOM_ACCESS_GONE = { error: "You no longer have access to this room, so nothing was changed.", code: "room_access_gone" } as const;

/** The refusal of a change once it waited, in the door's words. */
export interface WaitedRefusal {
	status: number;
	body: { error: string; code?: string };
}

/**
 * Why a paired device may no longer make a change, read now: it is unpaired, or set to viewing only. Undefined for the
 * person at the computer, who always may, and for a device still set to change things. A shared server pairs none.
 */
export function deviceRefusedNow(req: FastifyRequest): WaitedRefusal | undefined {
	const device = (req as { exxRemoteDevice?: { id: string } }).exxRemoteDevice;
	if (device === undefined) return undefined;
	const paired = remoteDevices.list().find((each) => each.id === device.id);
	if (paired === undefined) return { status: 401, body: DEVICE_NOT_PAIRED };
	return paired.capability === "full" ? undefined : { status: 403, body: DEVICE_VIEW_ONLY };
}

/** The refusal thrown, where what waited can only fail. */
export function throwIfRefusedOnceWaited(req: FastifyRequest, roomId: string): void {
	const refused = refusedOnceWaited(req, roomId);
	if (refused) throw Object.assign(new Error(refused.body.error), { statusCode: refused.status, code: refused.body.code });
}

/**
 * Why a change only the room's owner and editors may make is refused once it has waited for the room's save lock, or
 * undefined when the asker may still make it. What the door decided from can change while the change waits, so each
 * such input is read again then: on a shared server, for a room whose own door doesn't go by its roles, that door
 * (roomDoorOnceWaited), else the role and the person's access to the room altogether (personMayUseRoom: anything but
 * yes is no); on the desktop, for a paired device, its pairing and its capability (deviceRefusedNow), and
 * whether the computer still shows the room to devices (remote-routes.ts, the preHandler's room layer; the route's
 * class can't change). The person at the computer always may.
 */
export function refusedOnceWaited(req: FastifyRequest, roomId: string): WaitedRefusal | undefined {
	if (isSharedServer()) {
		const ownDoor = ownDoorOnceWaited(req, roomId);
		if (ownDoor !== undefined) return ownDoor ? undefined : { status: 403, body: ROOM_ACCESS_GONE };
		if (roomRoleOf(req, roomId) === "member") return { status: 403, body: OWNER_EDITORS_ONLY };
		return mayStillUseRoom(req, roomId) ? undefined : { status: 403, body: ROOM_ACCESS_GONE };
	}
	if ((req as { exxRemoteDevice?: unknown }).exxRemoteDevice === undefined) return undefined;
	// A room hidden from devices meanwhile answers as the door answers it: as a room that doesn't exist.
	return deviceRefusedNow(req) ?? (remoteRoomExposure.isHidden(roomId) ? { status: 404, body: { error: `persistent agent not found: ${roomId}` } } : undefined);
}

/** The roomDoorOnceWaited slot's answer for a room whose own door doesn't go by its roles, or undefined; a throw is no. */
function ownDoorOnceWaited(req: FastifyRequest, roomId: string): boolean | undefined {
	try {
		return serverHooks().roomDoorOnceWaited?.(req, roomId);
	} catch {
		return false;
	}
}

/**
 * Whether the asker may still use the room, read now from the personMayUseRoom slot with the roomPerson slot's ids:
 * anything but yes, no person known or a throw included, is no. An edition without that slot keeps no access apart
 * from roles, so the role read before decides alone.
 */
function mayStillUseRoom(req: FastifyRequest, roomId: string): boolean {
	const hooks = serverHooks();
	if (hooks.personMayUseRoom === undefined) return true;
	try {
		const who = hooks.roomPerson?.(req);
		return who !== undefined && hooks.personMayUseRoom(roomId, { person: who.person, space: who.space }) === true;
	} catch {
		return false;
	}
}

app.delete("/api/persistent-agents/:id/threads/:threadId", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	const threadId = String((req.params as any).threadId ?? "").trim();
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		// As the retirement of a prepared conversation: one that keeps someone's held or waiting messages stays, checked
		// in the same step as the delete, which would take them with it.
		return await withRoomSaveLock(status.id, () => {
			const refused = refusedOnceWaited(req, status.id);
			if (refused) return reply.code(refused.status).send(refused.body);
			assertKeepsNoMessages(status.id, threadId);
			return deletePersistentAgentThread(status.id, threadId);
		});
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

// Deletes one message she typed with its answer (forget-messages.ts); with `preview` it only says whether it can go. Only
// in a room that is one continuous chat on the desktop; it waits for a running answer and never stops one.
app.post<{ Params: { id: string; threadId: string } }>("/api/persistent-agents/:id/threads/:threadId/forget-messages", async (req, reply) => {
	const idRaw = req.params.id.trim();
	const threadId = req.params.threadId.trim();
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		const request = readDeleteMessagesRequest(req.body);
		if (!request) return reply.code(400).send({ code: "bad_request", error: DELETE_FAILED });
		return await deleteMessages(status.id, threadId, request, () => refusedOnceWaited(req, status.id));
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

// Clear screen: which messages the room's page leaves out of view. Nothing is deleted.
app.put<{ Params: { id: string }; Body: { upTo?: unknown } | null | undefined }>("/api/persistent-agents/:id/cleared-screen", async (req, reply) => {
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(req.params.id.trim());
		if (!writeClearedScreen(status.id, req.body?.upTo)) return reply.code(400).send({ error: "upTo must be a message's id or null" });
		return { ok: true };
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

// The question exxperts closed on, set aside by the person. Nothing is done or undone.
app.post<{ Params: { id: string }; Body: { askedAt?: unknown } | null | undefined }>("/api/persistent-agents/:id/stopped-question/dismiss", async (req, reply) => {
	try {
		const status = getUsablePersistentAgentStatusForNormalUse(req.params.id.trim());
		dismissStoppedQuestion(status.id, status.activeThread?.threadId, Number(req.body?.askedAt));
		return { ok: true };
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

/** On the desktop, the saved summaries that stay, which Delete conversation's question names, and the key of that count. */
function deletePreview(agentId: string, conversationId: string): { savedPages?: number; waiting?: number; questionKey?: string } {
	if (!conversationId || isSharedServer()) return {};
	const savedPages = savedPagesStaying(agentId, conversationId);
	const waiting = listRoomJobs(agentId).filter((job) => job.held && job.conversationId === conversationId && job.state === "needs_you").length;
	return { ...(savedPages > 0 ? { savedPages } : {}), ...(waiting > 0 ? { waiting } : {}), questionKey: questionKeyOf(agentId, conversationId) };
}

app.post("/api/persistent-agents/:id/memento", async (req, reply) => {
	const idRaw = String((req.params as any).id ?? "").trim();
	try {
		// Memento is a force operation: when the user clicks it, the thread
		// closes. It works on ready and needs_absorb rooms alike (it never
		// writes memory, so a room that is due for Memorize can still be reset).
		const status = getUsablePersistentAgentStatusForNormalUse(idRaw);
		const body = (req.body ?? {}) as any;
		// On a shared server Forget also clears the room's notes and proposals still waiting: its confirmation asks first
		// how many (`preview`), and the Forget carries the key of what it was shown (`clears`), checked again once the room
		// is quiet. A preview changes nothing; the desktop clears no notes. There the delete's `clears` carries the key of
		// the saved summaries its question said stay (`questionKey`), and is refused while others stay, as a learn may save one.
		const waitingNotes = isSharedServer() ? await serverHooks().waitingNotes?.(status.id) : undefined;
		// The asker's right can go while the notes are read: asked again before the Forget stops anyone's answer.
		const refusedFirst = refusedOnceWaited(req, status.id);
		if (refusedFirst) return reply.code(refusedFirst.status).send(refusedFirst.body);
		if (body.preview === true) return { clears: isSharedServer() ? forgetClearsOf(status.id, waitingNotes) ?? null : { notes: 0, proposals: 0, key: null }, ...deletePreview(status.id, String(body.conversationId ?? "")) };
		const clearsShown = isSharedServer() ? (typeof body.clears === "string" ? body.clears : null) : undefined;
		const questionShown = isSharedServer() ? undefined : typeof body.clears === "string" ? body.clears : null;
		if (clearsShown !== undefined) refuseUnlessClearsShown(status.id, clearsShown, waitingNotes);
		// A scheduled background run is actively writing this room's thread;
		// closing it under its feet silently loses its output.
		// The room's own live web session is fine: it is quiesced below.
		assertPersistentRoomNotHeldByAnotherProcess(status.id, isSharedServer() ? "forget this conversation" : "delete this conversation");
		const requestedConversationId = String(body.conversationId ?? "").trim();
		// A stale conversationId from an old status snapshot must not make the
		// click fail: Memento always targets the room's CURRENT activeThread.
		const runtime = getPersistentAgentRuntimeState(status.id);
		const conversationId = runtime.state !== "idle" && runtime.activeThreadId ? runtime.activeThreadId : requestedConversationId;
		// Retargeting is only harmless when the current thread holds nothing the
		// requester has not seen (an empty prepared boundary). A conversation
		// with real turns that the requester never looked at must not be
		// discarded off a stale snapshot.
		if (requestedConversationId && conversationId !== requestedConversationId && status.activeThread?.hasUserVisibleTurns) {
			throw staleForgetRequest();
		}
		// On the desktop, a request for a delete already done takes nothing and stops nothing.
		const done = answerIfAlreadyDeleted(status.id, conversationId, requestedConversationId);
		if (done) return browserSafeMementoBoundaryResponse(done);
		// A Forget whose question counted otherwise is refused before it stops the running answer. One aimed at the open
		// conversation instead was asked about another: only the check under the save lock judges it.
		if (questionShown !== undefined && conversationId === requestedConversationId) refuseUnlessQuestionHolds(status.id, conversationId, questionShown);
		// Quiesce any live web session for this room first: abort the in-flight
		// turn and dispose the session (the same path the WS "abort" frame and
		// disconnect cleanup use), so nothing keeps streaming into the thread we
		// are about to close. A hung provider must not hold Memento hostage,
		// hence the timeout; the forced finish below covers that case.
		// On the desktop an older window open on the conversation is not the room's live session, and may be the one
		// answering: every page the delete reaches is stopped. A shared server has one session per room.
		const live = persistentRoomLiveSessions.get(status.id);
		const reached = (): PersistentRoomLiveSession[] => isSharedServer() ? (live && persistentRoomLiveSessions.get(status.id) === live ? [live] : []) : pagesOnConversation(status.id, conversationId, live);
		await Promise.all(reached().map((page) => withinLimit(
			page.quiesceForBoundary().catch((error) => { app.log.warn({ err: error }, "memento: live session quiesce failed"); }),
			5000,
			() => undefined,
		)));
		// Clear a dangling in-memory turn flag (killed provider, crashed client):
		// the turn can never complete coherently and Memento closes its thread
		// anyway. This only touches the old thread's key, never the fresh one.
		try {
			const turnState = getPersistentAgentActiveTurnState(status.id, conversationId);
			if (turnState.state !== "idle") finishPersistentAgentTurn(status.id, conversationId, { terminalReason: "cancelled" });
		} catch (error) {
			app.log.warn({ err: error }, "memento: failed to clear dangling turn state");
		}
		const effectiveWorkspacePolicy = resolvePersistentRoomEffectiveWorkspacePolicy(status.id, conversationId);
		const runtimeCwd = persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(effectiveWorkspacePolicy, REPO_ROOT);
		// After a Memento the room must be usable again. When the old thread's
		// model lock is no longer provided by the active AI profile, start the
		// fresh thread on a currently-available room model instead (saved room
		// selection first, then the profile's models, preferring configured
		// auth). When nothing is available the fresh thread inherits the old
		// lock — Memento itself never invokes a model, so it still succeeds.
		const freshModel = resolveBoundaryFreshThreadModel(status.id, conversationId);
		let result;
		try {
			result = await withRoomSaveLock(status.id, () => {
				// And again once it holds the lock. The answers it stopped stay stopped, so it fails as any Forget that fails here.
				throwIfRefusedOnceWaited(req, status.id);
				return writePersistentAgentMementoBoundary(status.id, conversationId, new Date(), { runtimeCwd, requested: requestedConversationId, questionShown, ...(freshModel ? { freshModel } : {}), ...(clearsShown !== undefined ? { clearsShown, waitingNotes } : {}) });
			});
		} catch (error) {
			// The sessions were already disposed by the quiesce above; a page
			// left holding its socket would silently dead-end on its next prompt.
			for (const page of reached()) {
				page.notify(isSharedServer() ? "This conversation could not be forgotten and the session was interrupted. Reopen the room to continue." : "This conversation could not be deleted. Reopen the room to go on.");
				page.closeSocket();
			}
			throw error;
		}
		// Tell every page still open on the conversation, an older window's too,
		// that it is gone, then close its socket so it stops writing to the
		// closed thread and the room lock is released. The page follows the
		// room to its new conversation. On a shared server the room's host has sent every page on to the new
		// conversation instead (room-socket.ts, room_moved).
		if (!isSharedServer()) {
			for (const page of reached()) {
				page.notify("This conversation is deleted. The room starts a new one when you open it.");
				page.closeSocket();
			}
		}
		return browserSafeMementoBoundaryResponse(result);
	} catch (e) {
		return persistentAgentNormalUseErrorReply(reply, e);
	}
});

export { freshConversationFits, threadItemsCarryAssistantText };
