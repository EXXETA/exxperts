// Smoke for the consult (DelegationCard) client state machine
// (apps/web-ui/src/consult-stream.ts, Consult MR-4 spec §3/§4.2).
//
// Covers: the happy path (request→started→deltas→end) with text accumulation
// and provenance capture; the stale-consultId discipline (events dropped before
// start, mid-stream with a wrong id, and after dismiss); the abort path
// (abort_requested → error lands in `stopped`, partial text kept); the plain
// failed path; the minimize/open/dismiss transitions; and the one-consult-at-a-
// time rejection of a second request while one is active. Effects are asserted
// too (the WS frames the host must send, and the rejected log). Then the card
// the server keeps: what it is sent to keep, the ready frame's copy read and
// shown running or ended, Dismiss telling the server, another page's
// consult_gone, and a second Add of the same consult refused. Then Ask
// again on a card cut by the time limit, clicked on the card itself.
//
// Run: npm run smokes -- consult-card   (or tsx this file)

import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CONSULT_ALREADY_RUNNING } from "../src/consult.js";
import {
	askAgainOf,
	askAgainStep,
	type AskingRoom,
	canFollowUp,
	CONSULT_TIME_LIMIT_CODE,
	canTransferConsult,
	consultAdded,
	consultWaitsForAnswer,
	readHeldConsult,
	shownConsultWarnings,
	consultHasDrift,
	consultStack,
	createConsultState,
	isConsultActive,
	reduceConsult,
	type ConsultAction,
	type ConsultEffect,
	type ConsultState,
} from "../../web-ui/src/consult-stream.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const FINGERPRINT = { algorithm: "sha256", value: "ab12cd34ef56aa77bb88cc99dd00ee11ff22334455667788990011223344" + "9f4e" };
const MODEL = { provider: "anthropic", model: "claude-x", label: "Claude X" };

// Drive a sequence of actions from a starting state, collecting every effect.
function run(start: ConsultState, actions: ConsultAction[]): { state: ConsultState; effects: ConsultEffect[] } {
	let state = start;
	const effects: ConsultEffect[] = [];
	for (const action of actions) {
		const result = reduceConsult(state, action);
		state = result.state;
		effects.push(...result.effects);
	}
	return { state, effects };
}

const request: ConsultAction = {
	type: "request",
	consultId: "local_abc",
	targetRoomId: "euler",
	question: "What did we decide about the pricing model?",
	requestedAt: "2026-07-11T09:00:00Z",
	targetDisplayName: "euler",
	asOfCheckpointAt: "2026-07-08T14:32:00Z",
};

try {
	// ---- initial state ---------------------------------------------------
	const initial = createConsultState();
	assert(initial.phase === "none", "initial phase is none");
	assert(!isConsultActive(initial), "initial state is not active");

	// ---- happy path: request → started → deltas → end --------------------
	const afterRequest = reduceConsult(initial, request);
	assert(afterRequest.state.phase === "streaming", "request opens the card expanded (streaming)");
	assert(afterRequest.state.consultId === "local_abc", "consultId captured");
	assert(afterRequest.state.question === request.question, "question captured for the card + MR-5 transfer");
	assert(afterRequest.state.targetDisplayName === "euler", "display name captured at request");
	assert(afterRequest.state.asOfCheckpointAt === "2026-07-08T14:32:00Z", "as-of checkpoint captured at request");
	assert(afterRequest.state.requestedAt === "2026-07-11T09:00:00Z", "request time captured for the handoff block's Requested-on line");
	assert(!afterRequest.state.minimized, "expanded-on-send: not minimized");
	assert(isConsultActive(afterRequest.state), "streaming consult is active");
	const sendEffect = afterRequest.effects.find((e) => e.kind === "send_consult");
	assert(sendEffect && sendEffect.kind === "send_consult" && sendEffect.consultId === "local_abc" && sendEffect.targetRoomId === "euler" && sendEffect.question === request.question, "request emits the send_consult frame");

	const happy = run(afterRequest.state, [
		{ type: "started", consultId: "local_abc", targetRoomId: "euler", targetDisplayName: "euler", model: MODEL },
		{ type: "delta", consultId: "local_abc", delta: "Two models" },
		{ type: "delta", consultId: "local_abc", delta: ", priced differently." },
		{ type: "end", consultId: "local_abc", text: "Two models, priced differently — final.", l1bFingerprint: FINGERPRINT, generatedAt: "2026-07-10T14:32:00Z", warnings: [] },
	]);
	assert(happy.state.model?.model === "claude-x", "started captures the worker model");
	assert(happy.state.phase === "done", "end moves to done");
	// deltas accumulated during streaming, but end.text is authoritative.
	assert(happy.state.text === "Two models, priced differently — final.", "end.text is authoritative (replaces accumulated deltas)");
	assert(happy.state.l1bFingerprint?.value === FINGERPRINT.value, "provenance fingerprint captured");
	assert(happy.state.generatedAt === "2026-07-10T14:32:00Z", "generatedAt captured");
	assert(happy.effects.every((e) => e.kind !== "dropped"), "no in-band events dropped on the happy path");

	// mid-stream text accumulation is observable before end:
	const midStream = run(afterRequest.state, [
		{ type: "delta", consultId: "local_abc", delta: "abc" },
		{ type: "delta", consultId: "local_abc", delta: "def" },
	]);
	assert(midStream.state.text === "abcdef" && midStream.state.phase === "streaming", "deltas accumulate into the live view");

	// ---- stale-id discipline ---------------------------------------------
	// before start: an event with no active consult is dropped
	const beforeStart = reduceConsult(initial, { type: "delta", consultId: "ghost", delta: "x" });
	assert(beforeStart.state.phase === "none" && beforeStart.state.text === "", "event before any request is dropped");
	assert(beforeStart.effects.some((e) => e.kind === "dropped"), "stale-before-start emits a dropped effect");

	// mid-stream: a wrong consultId is dropped, the live one is untouched
	const midStale = run(afterRequest.state, [
		{ type: "delta", consultId: "local_abc", delta: "keep" },
		{ type: "delta", consultId: "OTHER", delta: "DROP" },
		{ type: "end", consultId: "OTHER", text: "DROP", l1bFingerprint: FINGERPRINT, generatedAt: "x", warnings: [] },
	]);
	assert(midStale.state.text === "keep" && midStale.state.phase === "streaming", "mid-stream stale delta + end are dropped");
	assert(midStale.effects.filter((e) => e.kind === "dropped").length === 2, "two stale events dropped mid-stream");

	// after dismiss: the just-ended consult's events no longer apply
	const afterDismiss = run(happy.state, [
		{ type: "dismiss" },
		{ type: "delta", consultId: "local_abc", delta: "late" },
		{ type: "end", consultId: "local_abc", text: "late", l1bFingerprint: FINGERPRINT, generatedAt: "x", warnings: [] },
	]);
	assert(afterDismiss.state.phase === "none" && afterDismiss.state.consultId === null, "dismiss returns to none");
	assert(!afterDismiss.state.text, "post-dismiss events do not resurrect text");
	assert(afterDismiss.effects.filter((e) => e.kind === "dropped").length === 2, "post-dismiss events are dropped");

	// ---- abort path: abort_requested → error = stopped, partial kept -----
	const stopped = run(afterRequest.state, [
		{ type: "delta", consultId: "local_abc", delta: "partial answer so far" },
		{ type: "abort_requested" },
		{ type: "error", consultId: "local_abc", message: "Consult stopped by you." },
	]);
	assert(stopped.state.phase === "stopped", "user abort lands the error in stopped");
	assert(stopped.state.text === "partial answer so far", "stopped keeps the partial text");
	assert(stopped.state.errorMessage === "Consult stopped by you.", "stopped subline is the server message");
	const abortEffect = stopped.effects.find((e) => e.kind === "send_abort");
	assert(abortEffect && abortEffect.kind === "send_abort" && abortEffect.consultId === "local_abc", "abort_requested emits send_abort with the live id");
	assert(isConsultActive(stopped.state), "a stopped (undismissed) consult is still active");

	// Stop pressed, then the server's whole answer comes anyway (it finished first): it ends done, and the page is told the
	// Stop came late, so where the server joins the answer into the chat it says so there. Without a Stop, nothing late.
	const lateEnd = { type: "end" as const, consultId: "local_abc", text: "the whole answer", l1bFingerprint: FINGERPRINT, generatedAt: "g", warnings: [] };
	const endAfterStop = run(afterRequest.state, [{ type: "delta", consultId: "local_abc", delta: "the whole" }, { type: "abort_requested" }, lateEnd]);
	assert(endAfterStop.state.phase === "done" && !endAfterStop.state.stopRequested && endAfterStop.effects.some((e) => e.kind === "stopped_late" && e.consultId === "local_abc") && !endAfterStop.effects.some((e) => e.kind === "send_done"), `a late end after a Stop lands done and says the Stop came late, got ${endAfterStop.state.phase}`);
	const endNoStop = run(afterRequest.state, [{ type: "delta", consultId: "local_abc", delta: "the whole" }, lateEnd]);
	assert(endNoStop.state.phase === "done" && !endNoStop.effects.some((e) => e.kind === "stopped_late"), "without a Stop, a whole answer is done and nothing came late");
	// The server joined it: the question leaves the slot. Another consult's join leaves this one as it is.
	assert(reduceConsult(endNoStop.state, { type: "joined", consultId: "local_abc" }).state.phase === "none", "a joined answer leaves the slot");
	assert(reduceConsult(endNoStop.state, { type: "joined", consultId: "local_other" }).state.phase === "done", "another consult's join changes nothing here");
	// A whole answer that could not join the chat: the server's error after its end ends it failed, its text kept.
	const notJoined = reduceConsult(endNoStop.state, { type: "error", consultId: "local_abc", message: "This answer couldn't join this chat." });
	assert(notJoined.state.phase === "failed" && notJoined.state.text === "the whole answer" && notJoined.state.errorMessage === "This answer couldn't join this chat.", `an answer that could not join ends failed, got ${notJoined.state.phase}`);

	// abort_requested while not streaming is a no-op (no frame)
	const noAbort = reduceConsult(happy.state, { type: "abort_requested" });
	assert(noAbort.effects.length === 0 && noAbort.state.phase === "done", "abort_requested after done is a no-op");

	// ---- failed path: error without a user abort → failed ----------------
	const failed = run(afterRequest.state, [
		{ type: "delta", consultId: "local_abc", delta: "half" },
		{ type: "error", consultId: "local_abc", message: "The consulted room ran out of context." },
	]);
	assert(failed.state.phase === "failed", "error without abort → failed");
	assert(failed.state.text === "half", "failed keeps the partial text greyed");
	assert(failed.state.errorMessage === "The consulted room ran out of context.", "failed subline names it plainly");

	// ---- minimize / open / dismiss ---------------------------------------
	const minimized = reduceConsult(afterRequest.state, { type: "minimize" });
	assert(minimized.state.minimized && minimized.state.phase === "streaming", "minimize folds to the pill, consult keeps running");
	const reopened = reduceConsult(minimized.state, { type: "open" });
	assert(!reopened.state.minimized, "open re-expands the card");
	// minimize survives a phase change (streaming → done while folded)
	const foldedThenDone = run(minimized.state, [{ type: "end", consultId: "local_abc", text: "done text", l1bFingerprint: FINGERPRINT, generatedAt: "g", warnings: [] }]);
	assert(foldedThenDone.state.minimized && foldedThenDone.state.phase === "done", "a folded consult reaching done stays folded (ready pill)");
	// minimize is a no-op with no consult
	assert(reduceConsult(initial, { type: "minimize" }).state.phase === "none", "minimize with no consult is a no-op");

	// dismiss from any state clears everything
	assert(reduceConsult(stopped.state, { type: "dismiss" }).state.phase === "none", "dismiss from stopped clears the card");
	assert(reduceConsult(failed.state, { type: "dismiss" }).state.phase === "none", "dismiss from failed clears the card");

	// ---- warnings capture (needs_absorb lag) -----------------------------
	const warned = run(afterRequest.state, [
		{ type: "end", consultId: "local_abc", text: "answer", l1bFingerprint: FINGERPRINT, generatedAt: "g", warnings: ["Recent context is awaiting Memorize; the answer may lag."] },
	]);
	assert(warned.state.warnings.length === 1, "end warnings captured for the card notice");

	// ---- one consult at a time: second request rejected ------------------
	const second = reduceConsult(afterRequest.state, { ...request, consultId: "local_xyz", targetRoomId: "eugene" });
	assert(second.state.consultId === "local_abc", "a second request while active keeps the current consult");
	assert(second.effects.length === 1 && second.effects[0].kind === "rejected", "a second request is rejected (no send_consult)");
	// also rejected while a done card is undismissed
	const secondWhileDone = reduceConsult(happy.state, { ...request, consultId: "local_xyz" });
	assert(secondWhileDone.effects.some((e) => e.kind === "rejected"), "second request rejected while an undismissed done card is up");
	// after dismiss, a new request is accepted
	const freshAfterDismiss = run(happy.state, [{ type: "dismiss" }, { ...request, consultId: "local_new" }]);
	assert(freshAfterDismiss.state.consultId === "local_new" && freshAfterDismiss.state.phase === "streaming", "a new consult starts after dismiss");
	assert(freshAfterDismiss.effects.some((e) => e.kind === "send_consult"), "the fresh consult emits send_consult");

	// ---- STACKED CONSULT (§8) --------------------------------------------
	const FINGERPRINT_2 = { algorithm: "sha256", value: "1122334455667788990011223344556677889900112233445566778899aabb" };

	// followUp is legal only from `done`: from streaming it is rejected, stack untouched.
	const followUpFromStreaming = reduceConsult(afterRequest.state, { type: "followUp", consultId: "local_f1", question: "and what about renewals?", requestedAt: "2026-07-11T09:10:00Z" });
	assert(followUpFromStreaming.state.phase === "streaming" && followUpFromStreaming.state.consultId === "local_abc", "followUp from streaming is rejected (still exchange 1)");
	assert(followUpFromStreaming.effects.some((e) => e.kind === "rejected"), "followUp from streaming emits a rejected effect (no send_consult)");

	// followUp from done: the completed answer becomes exchange 1, re-enters streaming
	// with a fresh id, and the send_consult carries the prior exchange (§8.1).
	const followed = reduceConsult(happy.state, { type: "followUp", consultId: "local_f2", question: "and what about renewals?", requestedAt: "2026-07-11T09:10:00Z", asOfCheckpointAt: "2026-07-09T00:00:00Z" });
	assert(followed.state.phase === "streaming", "followUp from done re-enters streaming");
	assert(followed.state.consultId === "local_f2", "followUp adopts the fresh consultId");
	assert(followed.state.exchanges.length === 1 && followed.state.exchanges[0].answer === "Two models, priced differently — final.", "the completed answer is pushed onto the stack");
	assert(followed.state.question === "and what about renewals?" && followed.state.text === "", "the current fields reset to the new question");
	assert(canFollowUp(happy.state), "a done consult offers follow-up");
	const followSend = followed.effects.find((e) => e.kind === "send_consult");
	assert(followSend && followSend.kind === "send_consult" && followSend.priorExchanges?.length === 1 && followSend.priorExchanges[0].answerMarkdown === "Two models, priced differently — final.", "send_consult carries the prior exchange (question + answerMarkdown)");

	// second exchange completes → the stack (via consultStack) holds both, latest current.
	const secondDone = run(followed.state, [
		{ type: "started", consultId: "local_f2", targetRoomId: "euler", targetDisplayName: "euler", model: MODEL },
		{ type: "end", consultId: "local_f2", text: "Renewals auto-roll at the same rate.", l1bFingerprint: FINGERPRINT_2, generatedAt: "2026-07-11T09:11:00Z", warnings: [] },
	]);
	assert(secondDone.state.phase === "done" && secondDone.state.exchanges.length === 1, "after the follow-up ends, one prior exchange remains stacked");
	const stack = consultStack(secondDone.state);
	assert(stack.length === 2 && stack[0].answer.includes("Two models") && stack[1].answer.includes("Renewals auto-roll"), "consultStack returns both exchanges, current last");

	// ---- DRIFT (§8.5): differing fingerprints across the stack ------------
	assert(consultHasDrift(secondDone.state), "differing per-exchange fingerprints flag drift");
	const noDriftState = run(reduceConsult(happy.state, { type: "followUp", consultId: "local_f3", question: "q2", requestedAt: "t" }).state, [
		{ type: "end", consultId: "local_f3", text: "same-memory answer", l1bFingerprint: FINGERPRINT, generatedAt: "g", warnings: [] },
	]);
	assert(!consultHasDrift(noDriftState.state), "identical fingerprints across the stack → no drift");

	// ---- FAILED FOLLOW-UP PRESERVES THE STACK (§8.1) ---------------------
	const failedFollowUp = run(followed.state, [
		{ type: "started", consultId: "local_f2", targetRoomId: "euler", targetDisplayName: "euler", model: MODEL },
		{ type: "error", consultId: "local_f2", message: "The consulted room ran out of context." },
	]);
	assert(failedFollowUp.state.phase === "failed", "a failed follow-up lands in failed");
	assert(failedFollowUp.state.exchanges.length === 1, "a failed follow-up PRESERVES the prior stack");
	assert(canTransferConsult(failedFollowUp.state), "a failed follow-up still offers Transfer (completed exchanges)");
	assert(canFollowUp(failedFollowUp.state), "a failed follow-up re-enables the follow-up input (retry)");
	// retry after a failed follow-up: the incomplete exchange is discarded, stack preserved.
	const retried = reduceConsult(failedFollowUp.state, { type: "followUp", consultId: "local_f4", question: "retry", requestedAt: "t2" });
	assert(retried.state.phase === "streaming" && retried.state.exchanges.length === 1, "retry keeps the one completed exchange (does not stack the failed one)");
	const retrySend = retried.effects.find((e) => e.kind === "send_consult");
	assert(retrySend && retrySend.kind === "send_consult" && retrySend.priorExchanges?.length === 1, "retry re-feeds the preserved stack");

	// exchange 1 failing (empty stack) is today's dismiss-only footer, no follow-up.
	const exchange1Failed = run(afterRequest.state, [{ type: "error", consultId: "local_abc", message: "boom" }]);
	assert(exchange1Failed.state.exchanges.length === 0, "exchange 1 failing leaves an empty stack");
	assert(!canTransferConsult(exchange1Failed.state) && !canFollowUp(exchange1Failed.state), "exchange 1 failing keeps the dismiss-only footer (no transfer, no follow-up)");

	// ---- OVERFLOW (§8.6): a coded error disables follow-up, keeps Transfer -
	const overflowed = run(followed.state, [
		{ type: "started", consultId: "local_f2", targetRoomId: "euler", targetDisplayName: "euler", model: MODEL },
		{ type: "error", consultId: "local_f2", message: "no longer fits", code: "prompt_overflow" },
	]);
	assert(overflowed.state.overflow === true, "an overflow-coded error sets the overflow flag");
	assert(!canFollowUp(overflowed.state), "overflow disables the follow-up input");
	assert(canTransferConsult(overflowed.state), "overflow still offers Transfer");
	assert(failedFollowUp.state.overflow === false, "a plain failure does not set the overflow flag");
	// followUp is rejected while overflowed.
	const blockedByOverflow = reduceConsult(overflowed.state, { type: "followUp", consultId: "local_f5", question: "x", requestedAt: "t" });
	assert(blockedByOverflow.state.consultId === "local_f2" && blockedByOverflow.effects.some((e) => e.kind === "rejected"), "followUp is rejected while overflowed");

	// ---- reset (teardown) ------------------------------------------------
	assert(reduceConsult(happy.state, { type: "reset" }).state.phase === "none", "reset forgets everything (socket teardown)");
	assert(reduceConsult(happy.state, { type: "reset" }).effects.length === 0, "a teardown tells the server nothing: the consult runs on");

	// ---- the card the server keeps -----------------------------------------
	// What the server is sent to keep: the request time and as-of, and on a follow-up the whole earlier stack.
	assert(sendEffect.card.requestedAt === "2026-07-11T09:00:00Z" && sendEffect.card.asOfCheckpointAt === "2026-07-08T14:32:00Z" && sendEffect.card.exchanges.length === 0, "a consult sends its card for the server to keep");
	assert(followSend?.kind === "send_consult" && followSend.card.exchanges.length === 1 && followSend.card.exchanges[0].l1bFingerprint?.value === FINGERPRINT.value && followSend.card.exchanges[0].requestedAt === "2026-07-11T09:00:00Z", "a follow-up sends the earlier exchanges with their provenance");

	// Dismiss (and Add, which dismisses) tells the server; a card with no consult tells it nothing.
	const dismissedHere = reduceConsult(happy.state, { type: "dismiss" });
	assert(dismissedHere.effects.some((e) => e.kind === "send_done" && e.consultId === "local_abc"), "Dismiss tells the server the consult is done");
	assert(reduceConsult(initial, { type: "dismiss" }).effects.length === 0, "a dismiss with no card sends nothing");

	// The ready frame's copy, running: the card shows it streaming with its words so far, then live words follow.
	const heldRunning = readHeldConsult({ consultId: "local_held", targetRoomId: "euler", targetDisplayName: "Euler", model: MODEL, question: "Still there?", requestedAt: "2026-07-11T09:00:00Z", asOfCheckpointAt: null, exchanges: [], text: "So far", phase: "streaming" });
	assert(heldRunning, "a running held consult is read");
	const back = run(createConsultState(), [{ type: "reattach", held: heldRunning }, { type: "delta", consultId: "local_held", delta: ", and more." }]);
	assert(back.state.phase === "streaming" && back.state.text === "So far, and more." && back.state.targetDisplayName === "Euler" && back.state.question === "Still there?", "a running consult comes back streaming, its live words after its words so far");
	const stopBack = reduceConsult(back.state, { type: "abort_requested" });
	assert(stopBack.effects.some((e) => e.kind === "send_abort" && e.consultId === "local_held"), "Stop works on a consult the card came back to");
	const endedBack = reduceConsult(back.state, { type: "end", consultId: "local_held", text: "Done.", l1bFingerprint: FINGERPRINT, generatedAt: "2026-07-11T09:05:00Z" });
	assert(endedBack.state.phase === "done" && canTransferConsult(endedBack.state), "a consult the card came back to ends as done, with Add");

	// The ready frame's copy, ended: done with its provenance and only its own warnings; failed with its line; a stacked one keeps its stack.
	const heldDone = readHeldConsult({ consultId: "local_done", targetRoomId: "euler", question: "Q2", exchanges: [{ question: "Q1", answer: "A1", l1bFingerprint: FINGERPRINT, generatedAt: "2026-07-11T09:01:00Z", asOfCheckpointAt: null, requestedAt: "2026-07-11T09:00:00Z" }], text: "", phase: "done", end: { text: "A2", l1bFingerprint: FINGERPRINT, generatedAt: "2026-07-11T09:06:00Z", warnings: ["no memory has been written", "memory may lag"] } });
	assert(heldDone, "a finished held consult is read");
	const doneBack = reduceConsult(happy.state, { type: "reattach", held: heldDone }).state;
	assert(doneBack.consultId === "local_done" && doneBack.phase === "done" && doneBack.text === "A2" && doneBack.l1bFingerprint?.value === FINGERPRINT.value, "a finished consult comes back done, the server's copy over the page's");
	assert(consultStack(doneBack).length === 2 && consultStack(doneBack)[0].answer === "A1", "a finished stacked consult comes back with its whole stack, for Add");
	assert(doneBack.warnings.length === 1 && doneBack.warnings[0] === "memory may lag", "a finished consult comes back with its own warnings only");
	assert(shownConsultWarnings(["the consulted room was not activated and records no trace of this consult", "x"]).join() === "x", "the two lines every answer carries are not shown as warnings");
	const heldCut = readHeldConsult({ consultId: "local_cut", targetRoomId: "euler", question: "Q", text: "partial", phase: "failed", error: { message: "This answer took too long and was stopped. Ask again.", code: "consult_time_limit" } });
	assert(heldCut, "a cut held consult is read");
	const cutBack = reduceConsult(initial, { type: "reattach", held: heldCut }).state;
	assert(cutBack.phase === "failed" && cutBack.errorMessage === heldCut.error?.message && cutBack.text === "partial" && cutBack.failureRead === "checking", "a consult cut while away comes back failed with its line and its words so far");
	assert(readHeldConsult({ consultId: "x", targetRoomId: "euler", phase: "done" }) === null && readHeldConsult(undefined) === null && readHeldConsult({ phase: "streaming" }) === null, "a held consult that can't be read shows nothing");

	// Another page of the same person dismissed or added it: this page drops the card; an old id changes nothing.
	assert(reduceConsult(back.state, { type: "gone", consultId: "local_held" }).state.phase === "none", "consult_gone drops the card");
	assert(reduceConsult(back.state, { type: "gone", consultId: "local_other" }).state.consultId === "local_held", "consult_gone for another consult changes nothing");

	// A second Add of the same consult adds nothing: the conversation already holds its item.
	assert(consultAdded([{ kind: "user" }, { kind: "consult", consultId: "local_done" }], "local_done"), "a consult whose item is in the conversation counts as added");
	assert(!consultAdded([{ kind: "consult", consultId: "local_other" }, { kind: "consult" }], "local_done"), "another consult's item, or one from before ids, doesn't count");

	// ---- Ask again on a card cut by the time limit ---------------------------
	// The line says to ask again: the card offers it once the line shows, for the same question to the same room; a
	// first exchange as a new consult, a follow-up on the same consult with its earlier exchanges. Nowhere else.
	const TOO_LONG = "This answer took too long and was stopped. Ask again.";
	const cutFirst = run(afterRequest.state, [{ type: "error", consultId: "local_abc", message: TOO_LONG, code: CONSULT_TIME_LIMIT_CODE }]).state;
	assert(askAgainOf(cutFirst, false) === null, "Ask again waits for the line, which shows once the room list has the room");
	const cutFirstShown = reduceConsult(cutFirst, { type: "failure_read", consultId: "local_abc", read: "listed" }).state;
	const againFirst = askAgainOf(cutFirstShown, false);
	assert(againFirst?.targetRoomId === "euler" && againFirst.question === request.question && !againFirst.followUp, `a cut first exchange asks the same room the same question, as a new consult: ${JSON.stringify(againFirst)}`);
	assert(askAgainOf(cutFirstShown, true) === null, "no Ask again when the room is gone");
	assert(askAgainOf(reduceConsult(cutFirst, { type: "failure_read", consultId: "local_abc", read: "unread" }).state, false) === null, "no Ask again while the card shows another line");
	const otherFailure = run(afterRequest.state, [{ type: "error", consultId: "local_abc", message: "boom" }, { type: "failure_read", consultId: "local_abc", read: "listed" }]).state;
	assert(askAgainOf(otherFailure, false) === null, "another failure's line doesn't ask to ask again, and gets no button");
	assert(askAgainOf(stopped.state, false) === null, "a consult the person stopped gets no Ask again");
	const cutFollowUp = run(followed.state, [
		{ type: "started", consultId: "local_f2", targetRoomId: "euler", targetDisplayName: "euler", model: MODEL },
		{ type: "error", consultId: "local_f2", message: TOO_LONG, code: CONSULT_TIME_LIMIT_CODE },
		{ type: "failure_read", consultId: "local_f2", read: "listed" },
	]).state;
	const againFollowUp = askAgainOf(cutFollowUp, false);
	assert(againFollowUp?.question === "and what about renewals?" && againFollowUp.followUp, `a cut follow-up asks it again on the same consult: ${JSON.stringify(againFollowUp)}`);
	// A consult asked now waits for this room's answer only when that answer holds it back: on a shared server, the
	// person's own; someone else's lets it go at once, as the box's @ sends it (App.tsx, requestConsult).
	const IDLE: AskingRoom = { answering: false, answeringOther: false, sharedServer: false };
	const OWN_ANSWER: AskingRoom = { answering: true, answeringOther: false, sharedServer: true };
	const OTHERS_ANSWER: AskingRoom = { answering: true, answeringOther: true, sharedServer: true };
	assert(!consultWaitsForAnswer(IDLE) && consultWaitsForAnswer({ answering: true, answeringOther: false, sharedServer: false }) && consultWaitsForAnswer({ answering: true, answeringOther: true, sharedServer: false }), "on the desktop a consult waits while the room answers, and only then");
	assert(consultWaitsForAnswer(OWN_ANSWER) && !consultWaitsForAnswer(OTHERS_ANSWER), "on a shared server it waits for the person's own answer, not for someone else's");
	assert(askAgainStep(cutFirstShown, false, IDLE)?.kind === "now" && askAgainStep(cutFirstShown, false, OWN_ANSWER)?.kind === "queue", "Ask again on a cut first exchange asks now in a quiet room, and queues behind the person's own answer");
	const againDuringOthers = askAgainStep(cutFirstShown, false, OTHERS_ANSWER);
	assert(againDuringOthers?.kind === "now" && againDuringOthers.targetRoomId === "euler" && againDuringOthers.question === request.question, `Ask again during someone else's answer on a shared server asks now, as the box's send does: ${JSON.stringify(againDuringOthers)}`);
	assert(askAgainStep(cutFollowUp, false, OWN_ANSWER)?.kind === "followUp" && askAgainStep(cutFirstShown, true, OTHERS_ANSWER) === null, "a cut follow-up asks again on its consult whatever the room does; with the room gone, nothing");
	const heldCutShown = reduceConsult(cutBack, { type: "failure_read", consultId: "local_cut", read: "listed" }).state;
	assert(askAgainOf(heldCutShown, false)?.question === "Q", "a consult cut while away offers Ask again when it comes back");
	// Another of this person's consults answering here, from their other page: noted from its frames until it ends.
	const elsewhere = reduceConsult(cutFollowUp, { type: "started", consultId: "local_other_page", targetRoomId: "euler", targetDisplayName: "euler", model: MODEL }).state;
	assert(elsewhere.runningElsewhere === "local_other_page" && elsewhere.consultId === "local_f2" && elsewhere.phase === "failed", "a consult started from another page is noted; the card keeps its own");
	assert(reduceConsult(elsewhere, { type: "end", consultId: "local_other_page", text: "x", l1bFingerprint: FINGERPRINT, generatedAt: "g" }).state.runningElsewhere === null, "its end clears it");
	assert(reduceConsult(elsewhere, { type: "error", consultId: "local_other_page", message: "x" }).state.runningElsewhere === null, "its failure clears it");
	assert(reduceConsult(elsewhere, { type: "gone", consultId: "local_other_page" }).state.runningElsewhere === null, "its dismissal clears it");

	// The card, clicked as the person does, in a JSDOM window. The host does what the page's askConsultAgain does with
	// askAgainStep's answer (App.tsx): a follow-up through the follow-up's dispatch; one asked now: the cut card goes and
	// the question is asked as the box's @ asks it; one that waits: the queue takes it, then the card goes.
	{
		const pageRequire = createRequire(new URL("../../web-ui/package.json", import.meta.url));
		const { createElement } = pageRequire("react");
		const { act } = pageRequire("react");
		const { createRoot } = pageRequire("react-dom/client");
		(globalThis as any).React = pageRequire("react");
		const { JSDOM } = await import("jsdom");
		const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://page.test/" });
		// JSDOM has no media queries, and the page's modules read them on load.
		dom.window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as any;
		const globals = globalThis as any;
		globals.window = dom.window;
		globals.document = dom.window.document;
		globals.HTMLElement = dom.window.HTMLElement;
		const ownNavigator = !("navigator" in globalThis);
		if (ownNavigator) globals.navigator = dom.window.navigator;
		globals.IS_REACT_ACT_ENVIRONMENT = true;
		const { ConsultDock } = (await import(pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web-ui/src/components/delegation-card.tsx")).href)) as any;
		const container = dom.window.document.createElement("div");
		dom.window.document.body.appendChild(container);
		const root = createRoot(container);
		try {
			const noop = () => {};
			// Shows the card for `start`, clicks Ask again if there is one, and returns what the page then holds and sent.
			const clickAskAgain = async (start: ConsultState, roomGone = false, room: AskingRoom = IDLE) => {
				let state = start;
				const sent: ConsultEffect[] = [];
				const queued: string[] = [];
				const dispatch = (action: ConsultAction) => {
					const result = reduceConsult(state, action);
					state = result.state;
					sent.push(...result.effects);
				};
				const onAskAgain = () => {
					const again = askAgainStep(state, roomGone, room);
					if (!again) return;
					if (again.kind === "followUp") return dispatch({ type: "followUp", consultId: "local_again", question: again.question, requestedAt: "2026-07-11T10:00:00Z" });
					if (again.kind === "queue") {
						queued.push(again.question);
						return dispatch({ type: "dismiss" });
					}
					dispatch({ type: "dismiss" });
					dispatch({ type: "request", consultId: "local_again", targetRoomId: again.targetRoomId, question: again.question, requestedAt: "2026-07-11T10:00:00Z" });
				};
				await act(async () => root.render(createElement(ConsultDock, { state, roomGone, onMinimize: noop, onOpen: noop, onStop: noop, onDismiss: noop, onTransfer: noop, onFollowUp: () => true, onAskAgain })));
				const button = [...container.querySelectorAll("button")].find((each) => each.textContent?.trim() === "Ask again") as HTMLButtonElement | undefined;
				const footer = [...container.querySelectorAll(".consult-actions button")].map((each) => `${each.textContent?.trim()}${each.classList.contains("rs-btn-primary") ? "*" : ""}`);
				if (button) await act(async () => button.click());
				return { button, footer, state, sent, queued };
			};

			const first = await clickAskAgain(cutFirstShown);
			assert(first.button && first.footer.join(",") === "Dismiss,Ask again*", `a cut first exchange shows Ask again beside Dismiss, the primary one: ${first.footer.join(",")}`);
			const firstSend = first.sent.find((effect) => effect.kind === "send_consult");
			assert(first.sent.some((effect) => effect.kind === "send_done" && effect.consultId === "local_abc") && firstSend?.kind === "send_consult" && firstSend.targetRoomId === "euler" && firstSend.question === request.question && !firstSend.priorExchanges, `one click starts a consult to the same room with the same question: ${JSON.stringify(first.sent)}`);
			assert(first.state.phase === "streaming" && first.state.consultId === "local_again" && first.state.question === request.question, "the card runs again on the same question");

			// During someone else's answer on a shared server the question goes at once, never refused by the card still up.
			const duringOthers = await clickAskAgain(cutFirstShown, false, OTHERS_ANSWER);
			const duringOthersSend = duringOthers.sent.find((effect) => effect.kind === "send_consult");
			assert(!duringOthers.sent.some((effect) => effect.kind === "rejected") && duringOthersSend?.kind === "send_consult" && duringOthersSend.question === request.question && duringOthers.state.phase === "streaming" && duringOthers.state.consultId === "local_again", `during someone else's answer one click asks the same question at once: ${JSON.stringify(duringOthers.sent)}`);
			const behindOwn = await clickAskAgain(cutFirstShown, false, OWN_ANSWER);
			assert(behindOwn.queued.join() === request.question && !behindOwn.sent.some((effect) => effect.kind === "send_consult") && behindOwn.state.phase === "none", `behind the person's own answer the question waits in the queue and the cut card goes: ${JSON.stringify({ queued: behindOwn.queued, sent: behindOwn.sent, phase: behindOwn.state.phase })}`);

			const followUp = await clickAskAgain(cutFollowUp);
			assert(followUp.button && followUp.footer.join(",") === "Dismiss,Add to this conversation,Ask again*", `a cut follow-up keeps Add, and Ask again is the primary one: ${followUp.footer.join(",")}`);
			const followUpSend = followUp.sent.find((effect) => effect.kind === "send_consult");
			assert(!followUp.sent.some((effect) => effect.kind === "send_done") && followUpSend?.kind === "send_consult" && followUpSend.question === "and what about renewals?" && followUpSend.priorExchanges?.length === 1 && followUpSend.card.exchanges.length === 1, `a cut follow-up's Ask again re-sends it on the same consult, with its earlier exchange: ${JSON.stringify(followUp.sent)}`);
			assert(followUp.state.phase === "streaming" && followUp.state.exchanges.length === 1, "the card keeps its earlier exchange while it runs again");

			const busy = await clickAskAgain(elsewhere);
			assert(busy.button?.disabled && busy.button.title === CONSULT_ALREADY_RUNNING && busy.sent.length === 0, `with a consult running, Ask again is disabled with the send's words for it: ${busy.button?.title}`);
			const gone = await clickAskAgain(cutFirstShown, true);
			assert(!gone.button && gone.sent.length === 0, "with the room gone, no Ask again");
			const other = await clickAskAgain(reduceConsult(otherFailure, { type: "failure_read", consultId: "local_abc", read: "listed" }).state);
			assert(!other.button && other.footer.join(",") === "Dismiss", `another failure keeps Dismiss alone: ${other.footer.join(",")}`);
		} finally {
			await act(async () => root.unmount());
			delete globals.window;
			delete globals.document;
			delete globals.HTMLElement;
			if (ownNavigator) delete globals.navigator;
			delete globals.IS_REACT_ACT_ENVIRONMENT;
		}
	}

	console.log("consult card reducer smoke passed");
} catch (error) {
	console.error(error instanceof Error ? error.stack || error.message : error);
	process.exitCode = 1;
}
