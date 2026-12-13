import fs from "node:fs";
import path from "node:path";
import { AFTER_TOOL_TEXT, assert, BIG_ANSWER_CHUNKS, BIG_MARKER, baseUrl, countOccurrences, createRoom, deltaText, expectedText, FAST_ANSWER_CHUNKS, type Frame, gatewayRequests, getStatus, getThread, joinedDeltas, letStepsGo, PRINT_TOOL_MARKER, printToolCommand, putThread, releaseHeldStreams, reportDetachedFailure, requestJson, SLOW_ANSWER_CHUNKS, SLOW_MARKER, STEP_COUNT, STEPS_MARKER, stepWords, tempHome, startDetachedServer, stopDetachedServer, waitDetached, waitUntil, WsHarness } from "./persistent-room-detached-turn-setup.js";
import { putRunWithoutAsking } from "./smoke-server-process.js";

// End to end, the rest of persistent-room-detached-turn-smoke.ts (its header
// says what the run proves; the rig is persistent-room-detached-turn-setup.ts):
//  10. displacement: when a THIRD connection takes the adopted turn over, the
//      displaced session is actively told (error code room_displaced, never a
//      frozen busy spinner), its Stop loses authority over the turn
//      (claimant-checked), and the takeover session streams the whole answer;
//  11. the supersede anchor: with a completed earlier exchange persisted, the
//      cooking prompt missing from the file AND textually identical to the
//      earlier prompt, the reattach frame anchors on turn identity
//      (anchorItemId = last item at turn start) and the unwatched landing
//      keeps the earlier answer, restores the missing prompt, and appends the
//      new answer after it;
//  12. the mismatched-conversation bounce holds WHILE ADOPTED (keyed on the
//      cooking handle, not the cooking set adopt() clears), with the
//      adopter's stream and lock untouched;
//  13. reattach is opt-in: a connection without the reattach capability gets
//      the older room_cooking bounce and zero replay frames, while a
//      capable connection adopts the same turn right afterwards;
//  14. settle during bind, made deterministic via the test-only bind delay:
//      the reattach frame arrives settled with the whole answer replayed
//      once, and the settle leaves the mid-bind claimant's room lock HELD;
//  15. the record's lifecycle: an ordinary completed turn releases it at
//      settle (probe: frames 0); an answer of several steps past the limit
//      restarts it at each step after the turn's opening frames (probe:
//      `overflowed`, past the limit), a page that can't follow it gets
//      room_cooking, and a page that can (follow=1) gets the reattach marked
//      fromMessage, the opening frames, the newest step's, then live ones,
//      none missed or doubled, its card asked again and Stop working, and the
//      answer lands once;
//      with one message past the limit and nothing left out yet, a page that
//      can't follow is turned away all the same, and one that can gets the
//      whole record unmarked;
//  16. past the limit AND settled inside the claim-to-adopt window: a page
//      that can't follow is bounced and the landed answer survives; a page
//      that can gets the settled replay marked fromMessage, and the landing
//      holds every step once;
//  17. a claim takeover during another claimant's bind: the displaced
//      mid-bind claimant receives room_displaced and never a silent ordinary
//      bind, while the takeover adopts and streams the whole answer;
//  18. the landing cut drops post-anchor tool chips (same predicate as the
//      client's supersede), keeping everything before the anchor.
// After a turn that finished while the client watched:
//  19. a turn that COMPLETED while the client watched, whose debounced persist
//      never fired, lands on socket close: the thread gains the answer (and
//      the never-persisted prompt), parks standby, and records the unseen
//      marker — the multi-second window between "model finished" and "client
//      persisted" no longer loses the answer;
//  20. when the client DID persist the answer before closing, the close-time
//      landing skips entirely: no detached items, state stays active, no
//      marker;
//  21. a stale client PUT that arrives AFTER the landing (the in-flight save
//      from before the drop) merges: the landed answer survives, the stale
//      partial fragment is dropped, no duplicate prompt — and a late save
//      that carries the client's own full copy of the answer is left
//      untouched (no detached duplicate appended).
// Messages sent while it answers:
//  22. a reload with two messages waiting for the answer is told both on
//      ready and on turn_reattach; once the room took them, a second
//      window's ready names them as taken and none waiting; a conversation
//      with no answer running gets empty lists and no reattach.
// Keyed turns (the page names its question, thread-items-by-id.ts):
//  23. the next message's reattach anchor is an item the page holds, and the
//      reattach names that message by id;
//  24. the landing replaces a copy a lost connection cut short, and keeps a
//      copy a Stop cut, with its note;
//  25. a reload during a question with only files: the reattach carries its
//      id and both chips, with empty words.
// A long job:
//  26. a page that leaves while a command prints, and steps back in: the
//      record stays small, and flat however long the command prints, so the
//      room lets it back in; it gets what a page that stayed got, then the
//      rest, with the step's start, end and result once each.

// How long room 26's job prints on while nobody watches.
const LONG_JOB_PRINTS_ON_MS = 3_000;

/** The model call that writes step `step` of the answer of several steps tagged `tag`. */
const stepRequest = (tag: string, step: number) => gatewayRequests.find((row) => row.played === `${STEPS_MARKER}:${tag}` && row.step === step);

/** A record that restarted at a message, as replayed: the turn's opening frames from seq 1, with no assistant message among them, then the newest assistant message's frames from its start, none missed or doubled; the earlier steps between them left out. */
function assertRestartedReplay(replay: Frame[], label: string): void {
	const startsMessage = (frame: Frame) => frame.type === "event" && frame.event?.type === "message_start" && frame.event.message?.role === "assistant";
	const opening = replay.findIndex(startsMessage);
	assert(opening > 0, `${label}: the replay opens with the turn's opening frames, then a message, got ${JSON.stringify(replay.map((frame) => frame.event?.type ?? frame.type).slice(0, 20))}`);
	assert(replay.slice(0, opening).every((frame, index) => frame.seq === index + 1), `${label}: the opening frames are the turn's first, got ${JSON.stringify(replay.slice(0, opening).map((frame) => frame.seq))}`);
	assert(replay[opening].seq > opening + 1, `${label}: the earlier steps are left out, got seq ${replay[opening].seq} after ${opening} opening frames`);
	assert(replay.slice(opening).every((frame, index) => frame.seq === replay[opening].seq + index), `${label}: from the newest message on, no frame is missed or doubled, got ${JSON.stringify(replay.slice(opening).map((frame) => frame.seq).slice(0, 40))}`);
	assert(!replay.slice(opening + 1).some(startsMessage), `${label}: the replay holds one message, the newest`);
}

/** Every step's words, as an answer of several steps says them. */
const stepsSaid = Array.from({ length: STEP_COUNT }, (_, index) => stepWords(index + 1).trim());

/** The conversation file holds each of `parts` once, across its answers. */
function assertLandedOnce(items: any[], parts: string[], label: string): void {
	const said = items.filter((item) => item.kind === "assistant").map((item) => String(item.text ?? "")).join("\n");
	for (const part of parts) assert(countOccurrences(said, part) === 1, `${label}: the conversation holds ${JSON.stringify(part.slice(0, 12))} once, got ${countOccurrences(said, part)} in ${JSON.stringify(items.map((item) => `${item.kind}:${item.id}:${String(item.text ?? "").length}`))}`);
}

try {
	await startDetachedServer();

	// --- 10. Displacement: a second reattach takes over cleanly ---------------
	// A detaches, B adopts and streams, C connects for the same conversation:
	// C wins the claim (ordinary web-over-web takeover), B is TOLD it was
	// displaced (never a frozen spinner), B's Stop loses authority over the
	// turn (claimant-checked), and C streams the whole answer to completion.
	const room10 = await createRoom("Reattach Displace Room");
	const conv10 = `smokeconv10_${Date.now().toString(36)}`;
	await putThread(room10, conv10, []);
	const ws10a = await WsHarness.connect(room10, conv10);
	await ws10a.waitFor((frame) => frame.type === "ready", "room10 ready frame");
	const requestsBefore10 = gatewayRequests.length;
	ws10a.send({ type: "prompt", text: `Three windows walk into a room. ${SLOW_MARKER}` });
	await ws10a.waitFor((frame) => deltaText(frame).length > 0, "room10 first delta");
	ws10a.close();
	await waitDetached(room10, "room10");
	const request10 = gatewayRequests.slice(requestsBefore10).find((row) => row.slow)!;
	const ws10b = await WsHarness.connect(room10, conv10);
	await ws10b.waitFor((frame) => frame.type === "ready", "room10 first reattach ready");
	await ws10b.waitFor((frame) => frame.type === "turn_reattach", "room10 first reattach frame");
	request10.release(2);
	await ws10b.waitFor((frame) => deltaText(frame).includes("slow part 3. "), "room10 first adopter receives live deltas");
	const ws10c = await WsHarness.connect(room10, conv10);
	await ws10c.waitFor((frame) => frame.type === "ready", "room10 second reattach ready");
	const reattach10c = await ws10c.waitFor((frame) => frame.type === "turn_reattach", "room10 second reattach frame");
	assert(ws10c.frames[reattach10c].settled === false, `the takeover reattach should be live, got ${JSON.stringify(ws10c.frames[reattach10c].settled)}`);
	// B is actively told; silence would freeze its window busy forever.
	const displacedIndex = await ws10b.waitFor((frame) => frame.type === "error" && frame.code === "room_displaced", "displacement signal to the first adopter", 0, 10_000);
	assert(String(ws10b.frames[displacedIndex].message).includes("This room is now open in another window."), `the displacement message should be honest, got ${JSON.stringify(ws10b.frames[displacedIndex].message)}`);
	const framesAfterDisplacement = ws10b.frames.length;
	// B's Stop no longer reaches the turn C is watching, while the stream
	// goes on to C alone.
	ws10b.send({ type: "abort" });
	request10.release(3);
	await new Promise((resolve) => setTimeout(resolve, 1200));
	assert(!request10.aborted, "a displaced session's Stop must NOT abort the stream the new session is watching");
	assert(ws10b.frames.slice(framesAfterDisplacement).every((frame) => deltaText(frame) === ""), "a displaced session must receive no further stream deltas");
	// C watches the whole answer land, exactly once.
	request10.release();
	await ws10c.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room10 takeover stream reaches the turn end", reattach10c, 40_000);
	const joined10 = joinedDeltas(ws10c.frames, reattach10c);
	assert(joined10.trim() === expectedText, `the takeover session must see the whole answer with no gap, got ${JSON.stringify(joined10.slice(0, 120))}`);
	assert(countOccurrences(joined10, "slow part 1. ") === 1, `the takeover replay must not duplicate text, got ${JSON.stringify(joined10.slice(0, 160))}`);
	assert(request10.finished && !request10.aborted, "the displaced Stop must leave the provider stream to finish");
	const status10 = await getStatus(room10);
	assert(!status10.unseenLandedAnswer, `a landing the takeover session watched must not record an unseen marker, got ${JSON.stringify(status10.unseenLandedAnswer)}`);
	ws10b.close();
	ws10c.close();
	await waitUntil(async () => !(await getStatus(room10)).activeLock, "room10 lock released after both sessions left", 20_000);
	const thread10 = await getThread(room10, conv10);
	const assistants10 = (thread10.items ?? []).filter((item: any) => item.kind === "assistant");
	assert(assistants10.length === 1 && assistants10[0].text === expectedText, `room10 must land the answer exactly once, got ${JSON.stringify(assistants10.map((item: any) => [item.id, String(item.text).slice(0, 40)]))}`);

	// --- 11. Reattach anchor: a missing prompt cannot cost the prior answer --
	// The crash-leave scenario: the thread file carries a COMPLETED earlier
	// exchange, the cooking turn's prompt was never persisted, and that prompt
	// is TEXTUALLY IDENTICAL to the earlier one (the "continue continue"
	// amplifier). The reattach frame must anchor on turn identity (the last
	// persisted item at turn start), and the unwatched landing must keep the
	// earlier answer, restore the missing prompt, and append the new answer
	// after it.
	const room11 = await createRoom("Reattach Anchor Room");
	const conv11 = `smokeconv11_${Date.now().toString(36)}`;
	const repeatedPrompt = `continue please ${SLOW_MARKER}`;
	await putThread(room11, conv11, [
		{ kind: "user", id: "u-prior", text: repeatedPrompt },
		{ kind: "assistant", id: "a-prior-done", text: "The earlier answer, fully finished.", streaming: false },
	]);
	const ws11a = await WsHarness.connect(room11, conv11);
	await ws11a.waitFor((frame) => frame.type === "ready", "room11 ready frame");
	ws11a.send({ type: "prompt", text: repeatedPrompt });
	await ws11a.waitFor((frame) => deltaText(frame).length > 0, "room11 first delta");
	// No mid-stream persist: the cooking prompt never reaches the file.
	ws11a.close();
	await waitDetached(room11, "room11");
	const ws11b = await WsHarness.connect(room11, conv11);
	await ws11b.waitFor((frame) => frame.type === "ready", "room11 reattach ready");
	const reattach11 = await ws11b.waitFor((frame) => frame.type === "turn_reattach", "room11 reattach frame");
	assert(ws11b.frames[reattach11].anchorItemId === "a-prior-done", `the reattach must anchor on the last item at turn start, got ${JSON.stringify(ws11b.frames[reattach11].anchorItemId)}`);
	assert(String(ws11b.frames[reattach11].userText ?? "") === repeatedPrompt, `the reattach must carry the cooking prompt, got ${JSON.stringify(ws11b.frames[reattach11].userText)}`);
	// Leave again so the landing runs UNWATCHED, the path that used to delete.
	ws11b.close();
	await waitDetached(room11, "room11 after the second leave");
	releaseHeldStreams();
	await waitUntil(async () => {
		const thread = await getThread(room11, conv11);
		return (thread.items ?? []).some((item: any) => String(item.id ?? "").startsWith("detached-assistant-"));
	}, "room11 landing written", 40_000);
	const thread11 = await getThread(room11, conv11);
	const items11: any[] = thread11.items ?? [];
	const priorAnswer = items11.find((item) => item.id === "a-prior-done");
	assert(priorAnswer && priorAnswer.text === "The earlier answer, fully finished.", `the prior completed answer must survive the landing, got ${JSON.stringify(items11.map((item) => item.id))}`);
	assert(items11.some((item) => item.id === "u-prior"), "the prior prompt must survive the landing");
	const restoredUserIndex = items11.findIndex((item) => String(item.id ?? "").startsWith("detached-user-"));
	const landedIndex11 = items11.findIndex((item) => String(item.id ?? "").startsWith("detached-assistant-"));
	const priorAnswerIndex = items11.findIndex((item) => item.id === "a-prior-done");
	assert(restoredUserIndex >= 0 && items11[restoredUserIndex].kind === "user" && items11[restoredUserIndex].text === repeatedPrompt, `the missing prompt must be restored into the landing, got ${JSON.stringify(items11.map((item) => item.id))}`);
	assert(priorAnswerIndex < restoredUserIndex && restoredUserIndex < landedIndex11, `the restored prompt must sit between the prior answer and the landed answer, got ${JSON.stringify(items11.map((item) => item.id))}`);
	assert(items11[landedIndex11].text === expectedText, `the landed answer must carry the full text, got ${JSON.stringify(String(items11[landedIndex11].text).slice(0, 80))}`);
	assert(items11.filter((item) => item.kind === "assistant").length === 2, `exactly the prior and the landed answers must remain, got ${JSON.stringify(items11.map((item) => item.id))}`);

	// --- 12. The mismatched-conversation bounce holds WHILE ADOPTED -----------
	// adopt() clears detachedCookingRooms, but the room-level bounce must not
	// clear with it: a stale connection under a different conversation id would
	// otherwise take the cooking turn's lock over mid-stream. The adopter's
	// stream must not even flinch.
	const room12 = await createRoom("Reattach Gate Room");
	const conv12 = `smokeconv12_${Date.now().toString(36)}`;
	await putThread(room12, conv12, []);
	const ws12a = await WsHarness.connect(room12, conv12);
	await ws12a.waitFor((frame) => frame.type === "ready", "room12 ready frame");
	const requestsBefore12 = gatewayRequests.length;
	ws12a.send({ type: "prompt", text: `Guard the door while I answer. ${SLOW_MARKER}` });
	await ws12a.waitFor((frame) => deltaText(frame).length > 0, "room12 first delta");
	ws12a.close();
	await waitDetached(room12, "room12");
	const request12 = gatewayRequests.slice(requestsBefore12).find((row) => row.slow)!;
	const ws12b = await WsHarness.connect(room12, conv12);
	await ws12b.waitFor((frame) => frame.type === "ready", "room12 reattach ready");
	const reattach12 = await ws12b.waitFor((frame) => frame.type === "turn_reattach", "room12 reattach frame");
	request12.release(2);
	await ws12b.waitFor((frame) => deltaText(frame).includes("slow part 3. "), "room12 adopter receives live deltas", reattach12);
	// While the adopter watches, a different conversation id still bounces.
	const ws12x = await WsHarness.connect(room12, `smokeconv12_other_${Date.now().toString(36)}`);
	const bounce12 = await ws12x.waitFor((frame) => frame.type === "error", "room12 mismatched-conversation bounce while adopted");
	assert(ws12x.frames[bounce12].code === "room_cooking", `the while-adopted bounce should carry code room_cooking, got ${JSON.stringify(ws12x.frames[bounce12].code)}`);
	assert(!ws12x.frames.some((frame) => frame.type === "turn_reattach" || frame.type === "ready"), `the bounced connection must get neither ready nor a reattach, got ${JSON.stringify(ws12x.frames.map((frame) => frame.type))}`);
	ws12x.close();
	// The adopter's stream is undisturbed: later chunks keep arriving and the
	// provider request was never touched.
	request12.release(3);
	await ws12b.waitFor((frame) => deltaText(frame).includes("slow part 6. "), "room12 adopter still streaming after the bounce", reattach12, 15_000);
	assert(!request12.aborted, "the bounced stale connection must not touch the provider stream");
	const adoptedStatus12 = await getStatus(room12);
	assert(adoptedStatus12.activeLock, "the adopter must still hold the room lock after the bounce");
	// Cleanup: stop the turn and leave.
	ws12b.send({ type: "abort" });
	await waitUntil(async () => (await getStatus(room12)).activeThread?.inFlight === false, "room12 stopped turn settled", 20_000);
	ws12b.close();
	await waitUntil(async () => !(await getStatus(room12)).activeLock, "room12 lock released", 20_000);

	// --- 13. Reattach is opt-in: an older client keeps its bounce -------------
	// A client that does not declare the reattach capability would ignore
	// turn_reattach, double-render the replay under its persisted partial, and
	// then persist the duplicated transcript over the clean landing. It must
	// get the older room_cooking bounce and NOTHING else; a capable
	// connection for the same conversation still adopts normally afterwards.
	const room13 = await createRoom("Reattach Optin Room");
	const conv13 = `smokeconv13_${Date.now().toString(36)}`;
	await putThread(room13, conv13, []);
	const ws13a = await WsHarness.connect(room13, conv13);
	await ws13a.waitFor((frame) => frame.type === "ready", "room13 ready frame");
	const requestsBefore13 = gatewayRequests.length;
	ws13a.send({ type: "prompt", text: `An old tab is watching. ${SLOW_MARKER}` });
	await ws13a.waitFor((frame) => deltaText(frame).length > 0, "room13 first delta");
	ws13a.close();
	await waitDetached(room13, "room13");
	const request13 = gatewayRequests.slice(requestsBefore13).find((row) => row.slow)!;
	const ws13o = await WsHarness.connect(room13, conv13, { reattach: false });
	const bounce13 = await ws13o.waitFor((frame) => frame.type === "error", "room13 old-client bounce");
	assert(ws13o.frames[bounce13].code === "room_cooking", `the old client should get the room_cooking bounce, got ${JSON.stringify(ws13o.frames[bounce13])}`);
	assert(/finishing a response in the background/.test(String(ws13o.frames[bounce13].message)), `the old-client bounce keeps the pre-#33 copy, got ${JSON.stringify(ws13o.frames[bounce13].message)}`);
	// The stream goes on meanwhile, and none of it reaches the old client.
	request13.release(1);
	await new Promise((resolve) => setTimeout(resolve, 400));
	assert(!ws13o.frames.some((frame) => frame.type === "ready" || frame.type === "turn_reattach" || frame.type === "event"), `the old client must receive no ready, no reattach and ZERO replay frames, got ${JSON.stringify(ws13o.frames.map((frame) => frame.type))}`);
	ws13o.close();
	assert(!request13.aborted, "the old-client bounce must not disturb the cooking stream");
	// A CAPABLE connection still adopts the same turn right afterwards.
	const ws13b = await WsHarness.connect(room13, conv13);
	await ws13b.waitFor((frame) => frame.type === "ready", "room13 capable reattach ready");
	await ws13b.waitFor((frame) => frame.type === "turn_reattach", "room13 capable reattach frame");
	ws13b.send({ type: "abort" });
	await waitUntil(async () => (await getStatus(room13)).activeThread?.inFlight === false, "room13 stopped turn settled", 20_000);
	ws13b.close();
	await waitUntil(async () => !(await getStatus(room13)).activeLock, "room13 lock released", 20_000);

	// --- 14. Settle during bind: the raced session keeps its lock -------------
	// The previously-unpinned middle branch of the landing race, made
	// deterministic with the test-only bind delay: the connection claims the
	// cooking turn, the turn settles while the bind is (artificially) slow,
	// and phase two replays the finished stream. The settle must NOT release
	// the mid-bind claimant's lock: it continues as an ordinary live session
	// and must still hold the room when the replay lands.
	const room14 = await createRoom("Reattach Bindrace Room");
	const conv14 = `smokeconv14_${Date.now().toString(36)}`;
	await putThread(room14, conv14, []);
	const ws14a = await WsHarness.connect(room14, conv14);
	await ws14a.waitFor((frame) => frame.type === "ready", "room14 ready frame");
	const requestsBefore14 = gatewayRequests.length;
	ws14a.send({ type: "prompt", text: `Finish while I bind. ${SLOW_MARKER}` });
	await ws14a.waitFor((frame) => deltaText(frame).length > 0, "room14 first delta");
	ws14a.close();
	await waitDetached(room14, "room14");
	const request14 = gatewayRequests.slice(requestsBefore14).find((row) => row.slow)!;
	request14.release(SLOW_ANSWER_CHUNKS.length - 2);
	await waitUntil(() => request14.sent >= SLOW_ANSWER_CHUNKS.length - 1, "room14 stream almost finished", 30_000);
	const ws14b = await WsHarness.connect(room14, conv14, { extraParams: "&testBindDelayMs=1500" });
	await ws14b.waitFor((frame) => frame.type === "ready", "room14 raced ready frame");
	// The ready frame comes after the claim and before the bind delay: the
	// last chunk now settles the turn inside the delay.
	request14.release();
	const reattach14 = await ws14b.waitFor((frame) => frame.type === "turn_reattach", "room14 raced reattach frame", 0, 15_000);
	assert(ws14b.frames[reattach14].settled === true, `the settle must have beaten this bind (deterministic via the delay), got ${JSON.stringify(ws14b.frames[reattach14].settled)}`);
	await ws14b.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room14 settled replay reaches the turn end", reattach14, 15_000);
	const joined14 = joinedDeltas(ws14b.frames, reattach14);
	assert(joined14.trim() === expectedText, `the settled replay must carry the whole answer, got ${JSON.stringify(joined14.slice(0, 120))}`);
	assert(countOccurrences(joined14, "slow part 1. ") === 1, `the settled replay must not duplicate text, got ${JSON.stringify(joined14.slice(0, 160))}`);
	// THE LOCK ORDERING ASSERTION: the settle that raced this bind ran with a
	// live mid-bind claimant and must have left that claimant's lock alone.
	const status14 = await getStatus(room14);
	assert(status14.activeThread?.inFlight === false, `room14 turn should be settled, got ${JSON.stringify(status14.activeThread?.activeTurn)}`);
	assert(status14.activeLock, "the settle that raced this bind must NOT release the live session's room lock");
	assert(!status14.unseenLandedAnswer, `the raced session watched the replay; no unseen marker may remain, got ${JSON.stringify(status14.unseenLandedAnswer)}`);
	const thread14 = await getThread(room14, conv14);
	const assistants14 = (thread14.items ?? []).filter((item: any) => item.kind === "assistant");
	assert(assistants14.length === 1 && assistants14[0].text === expectedText, `room14 must land the answer exactly once, got ${JSON.stringify(assistants14.map((item: any) => [item.id, String(item.text).slice(0, 40)]))}`);
	ws14b.close();
	await waitUntil(async () => !(await getStatus(room14)).activeLock, "room14 lock released after the session left", 20_000);

	// --- 15. The record: released at settle, restarted at each step past the limit
	const room15 = await createRoom("Reattach Buffer Room");
	const conv15 = `smokeconv15_${Date.now().toString(36)}`;
	await putThread(room15, conv15, []);
	const bufferStats = async (roomId: string): Promise<{ frames: number; bytes: number; overflowed: boolean }> => {
		const response = await requestJson(`/api/persistent-agents/${roomId}/reattach-buffer-stats`);
		assert(response.status === 200, `buffer stats should return 200, got ${response.status}`);
		return response.body;
	};
	// 15a: an ORDINARY completed turn on a connection that stays attached must
	// release its replay buffer at settle, not hold it until the next prompt.
	const ws15a = await WsHarness.connect(room15, conv15);
	await ws15a.waitFor((frame) => frame.type === "ready", "room15 ready frame");
	ws15a.send({ type: "prompt", text: "Just answer quickly please." });
	await ws15a.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room15 ordinary turn end");
	await waitUntil(async () => {
		const stats = await bufferStats(room15);
		return stats.frames === 0 && stats.bytes === 0;
	}, "room15 replay buffer released after the ordinary turn settled", 10_000);
	const statsMidBuffer = await bufferStats(room15);
	assert(statsMidBuffer.overflowed === false, `an ordinary turn must not mark overflow, got ${JSON.stringify(statsMidBuffer)}`);
	ws15a.close();
	await waitUntil(async () => !(await getStatus(room15)).activeLock, "room15 lock released", 20_000);
	// 15b: an answer of several steps past the limit. The record restarts at each step, after the turn's opening frames:
	// a page that can't follow such a record is turned away as today, and one that can (follow=1) steps in with the
	// mark, the opening frames, the newest step's frames, then live ones, each once. Its card is asked again there and
	// Stop ends the answer, which lands whole, once.
	const room15b = await createRoom("Reattach Overflow Room");
	const conv15b = `smokeconv15b_${Date.now().toString(36)}`;
	await putThread(room15b, conv15b, []);
	const workspace15b = path.join(tempHome, "steps-workspace");
	fs.mkdirSync(workspace15b, { recursive: true, mode: 0o700 });
	const setUp15b = await requestJson(`/api/persistent-agents/${room15b}/workspace-default`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: workspace15b, displayLabel: "Steps", workspaceAccessMode: "localFiles", bashEnabled: true }) });
	assert(setUp15b.status === 200, `room15b commands are on, got ${setUp15b.status} ${JSON.stringify(setUp15b.body)}`);
	assert((await putRunWithoutAsking(`${baseUrl}/api/persistent-agents/${room15b}/bash-settings`, false)).status === 200, "room15b commands ask first");
	const tag15 = "steps15";
	const ws15b = await WsHarness.connect(room15b, conv15b);
	await ws15b.waitFor((frame) => frame.type === "ready", "room15b ready frame");
	ws15b.send({ type: "prompt", text: `Work through it step by step. ${STEPS_MARKER}:${tag15}` });
	await ws15b.waitFor((frame) => deltaText(frame).length > 0, "room15b the first step's words");
	ws15b.close();
	await waitDetached(room15b, "room15b");
	for (let step = 1; step < STEP_COUNT; step++) {
		await waitUntil(() => !!stepRequest(tag15, step), `room15b step ${step} is written`, 20_000);
		stepRequest(tag15, step)!.release();
	}
	await waitUntil(() => !!stepRequest(tag15, STEP_COUNT), "room15b the last step is written", 20_000);
	// The record holds the last step's first words and none of the earlier steps' (each about 28 KB, twice).
	const lastHalf = stepWords(STEP_COUNT).slice(0, Math.floor(stepWords(STEP_COUNT).length / 2));
	await waitUntil(async () => {
		const stats = await bufferStats(room15b);
		return stats.overflowed && stats.bytes > lastHalf.length && stats.bytes < 2 * lastHalf.length;
	}, "room15b the record restarted at the last step", 15_000);
	const restartedStats = await bufferStats(room15b);
	// A page that can't follow a restarted record is turned away as today, and shown nothing of it.
	const ws15n = await WsHarness.connect(room15b, conv15b);
	const bounce15 = await ws15n.waitFor((frame) => frame.type === "error", "room15b the bounce for a page that can't follow");
	assert(ws15n.frames[bounce15].code === "room_cooking", `a page that can't follow gets room_cooking, got ${JSON.stringify(ws15n.frames[bounce15])}`);
	assert(!ws15n.frames.some((frame) => frame.type === "ready" || frame.type === "turn_reattach" || frame.type === "event"), `a page that can't follow is turned away at once and replayed nothing, got ${JSON.stringify(ws15n.frames.map((frame) => frame.type))}`);
	ws15n.close();
	// A page that can follow steps in.
	const ws15f = await WsHarness.connect(room15b, conv15b, { extraParams: "&follow=1" });
	const back15 = await ws15f.waitFor((frame) => frame.type === "turn_reattach" || frame.type === "error", "room15b the page that follows steps in");
	assert(ws15f.frames[back15].type === "turn_reattach" && ws15f.frames[back15].settled === false && ws15f.frames[back15].fromMessage === true, `room15b the reattach is live and marked as starting at a message, got ${JSON.stringify(ws15f.frames[back15])}`);
	const replayDone15 = await ws15f.waitFor((frame) => frame.type === "turn_reattach_replay_done", "room15b the replay ends", back15);
	const replay15 = ws15f.frames.slice(back15 + 1, replayDone15).filter((frame) => typeof frame.seq === "number");
	assertRestartedReplay(replay15, "room15b");
	assert(replay15.length === restartedStats.frames, `room15b the replay is the record, got ${replay15.length} frames for ${JSON.stringify(restartedStats)}`);
	assert(joinedDeltas(replay15, 0) === lastHalf, `room15b the replay holds the last step's first words and no earlier step's, got ${JSON.stringify(joinedDeltas(replay15, 0).slice(0, 80))}`);
	// Live from the seam on: the rest of the step's words, then its command's card, asked again here.
	stepRequest(tag15, STEP_COUNT)!.release();
	const card15 = ws15f.frames[await ws15f.waitFor((frame) => frame.type === "ui_request" && frame.kind === "run", "room15b the command's card shows", replayDone15, 20_000)];
	assert(joinedDeltas(ws15f.frames, back15) === stepWords(STEP_COUNT), `room15b the last step's words show whole, once, got ${joinedDeltas(ws15f.frames, back15).length} chars`);
	ws15f.send({ type: "abort" });
	const end15 = await ws15f.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room15b Stop ends the answer", replayDone15, 20_000);
	const seqs15 = ws15f.frames.slice(replayDone15 + 1, end15 + 1).filter((frame) => typeof frame.seq === "number").map((frame) => frame.seq);
	const lastReplayed15 = replay15[replay15.length - 1].seq;
	assert(seqs15.length > 0 && seqs15.every((seq, index) => seq === lastReplayed15 + 1 + index), `room15b the live frames follow the replay with none missed or doubled, after ${lastReplayed15} got ${JSON.stringify(seqs15.slice(0, 40))}`);
	assert(!ws15f.frames.some((frame) => frame.type === "error"), `room15b the page that follows is told no error, got ${JSON.stringify(ws15f.frames.filter((frame) => frame.type === "error"))}`);
	assert(!fs.existsSync(path.join(workspace15b, `ran-${tag15}`)), `room15b the stopped command never ran (card ${card15.id})`);
	ws15f.close();
	// The landing is the one writer: every step's words once.
	await waitUntil(async () => !(await getStatus(room15b)).activeLock, "room15b lock released after the stopped answer", 20_000);
	assertLandedOnce((await getThread(room15b, conv15b)).items ?? [], stepsSaid, "room15b");
	const settledStats15 = await bufferStats(room15b);
	assert(settledStats15.frames === 0 && settledStats15.bytes === 0, `the record is let go once the answer settled, got ${JSON.stringify(settledStats15)}`);

	// 15c: one message past the limit, so nothing is left out yet: a page that can't follow is turned away all the same,
	// and one that can steps in with the whole record, unmarked, and sees the message whole, once.
	const room15c = await createRoom("Reattach Big Message Room");
	const conv15c = `smokeconv15c_${Date.now().toString(36)}`;
	await putThread(room15c, conv15c, []);
	const ws15c = await WsHarness.connect(room15c, conv15c);
	await ws15c.waitFor((frame) => frame.type === "ready", "room15c ready frame");
	const requestsBefore15c = gatewayRequests.length;
	ws15c.send({ type: "prompt", text: `Stream something enormous. ${BIG_MARKER}` });
	await ws15c.waitFor((frame) => deltaText(frame).length > 0, "room15c first big delta");
	ws15c.close();
	await waitDetached(room15c, "room15c");
	const request15c = gatewayRequests.slice(requestsBefore15c).find((row) => row.slow)!;
	request15c.release(5);
	await waitUntil(async () => (await bufferStats(room15c)).overflowed === true, "room15c the record passed the limit", 15_000);
	const ws15d = await WsHarness.connect(room15c, conv15c);
	const bounce15c = await ws15d.waitFor((frame) => frame.type === "error", "room15c the bounce for a page that can't follow");
	assert(ws15d.frames[bounce15c].code === "room_cooking" && !ws15d.frames.some((frame) => frame.type === "ready" || frame.type === "turn_reattach" || frame.type === "event"), `room15c a page that can't follow gets room_cooking at once and nothing else, got ${JSON.stringify(ws15d.frames.map((frame) => frame.code ?? frame.type))}`);
	ws15d.close();
	const ws15e = await WsHarness.connect(room15c, conv15c, { extraParams: "&follow=1" });
	const back15c = await ws15e.waitFor((frame) => frame.type === "turn_reattach" || frame.type === "error", "room15c the page that follows steps in");
	assert(ws15e.frames[back15c].type === "turn_reattach" && ws15e.frames[back15c].settled === false && !("fromMessage" in ws15e.frames[back15c]), `room15c the reattach is live and unmarked, got ${JSON.stringify(ws15e.frames[back15c])}`);
	assert(!request15c.finished, "room15c the page stepped in while the big message was still written");
	request15c.release();
	const end15c = await ws15e.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room15c the answer ends", back15c, 30_000);
	const seqs15c = ws15e.frames.slice(back15c + 1, end15c + 1).filter((frame) => typeof frame.seq === "number").map((frame) => frame.seq);
	assert(seqs15c.every((seq, index) => seq === index + 1), `room15c the page gets every frame of the turn once, in order, got ${JSON.stringify(seqs15c.slice(0, 40))}`);
	assert(joinedDeltas(ws15e.frames, back15c).trim() === BIG_ANSWER_CHUNKS.join("").trim(), `room15c the message shows whole, once, got ${joinedDeltas(ws15e.frames, back15c).length} chars`);
	ws15e.close();
	await waitUntil(async () => !(await getStatus(room15c)).activeLock, "room15c lock released", 20_000);
	assertLandedOnce((await getThread(room15c, conv15c)).items ?? [], [BIG_ANSWER_CHUNKS.join("").trim()], "room15c");

	// --- 16. Past the limit AND settled inside the claim-to-adopt window ------
	// 16a: a page that can't follow. The claim passes while the turn is under
	// the limit and still cooking; the widened bind window then sees the turn
	// BOTH pass the limit and settle. That page would save its partial view
	// over the landing, so the phase-two guard turns it away as today and the
	// thread file keeps the landed answer.
	const room16 = await createRoom("Reattach Overflow Race Room");
	const conv16 = `smokeconv16_${Date.now().toString(36)}`;
	await putThread(room16, conv16, []);
	const ws16a = await WsHarness.connect(room16, conv16);
	await ws16a.waitFor((frame) => frame.type === "ready", "room16 ready frame");
	const requestsBefore16 = gatewayRequests.length;
	ws16a.send({ type: "prompt", text: `Enormous and racing. ${BIG_MARKER}` });
	await ws16a.waitFor((frame) => deltaText(frame).length > 0, "room16 first big delta");
	ws16a.close();
	// Claim BEFORE the overflow (~chunk 4 of 10), with one chunk sent; once the
	// claim is in (the ready frame), the rest goes, so the bind delay spans
	// both the overflow and the settle.
	await waitDetached(room16, "room16");
	const request16 = gatewayRequests.slice(requestsBefore16).find((row) => row.slow)!;
	const ws16b = await WsHarness.connect(room16, conv16, { extraParams: "&testBindDelayMs=1500" });
	await ws16b.waitFor((frame) => frame.type === "ready", "room16 raced ready frame");
	request16.release();
	const bounce16 = await ws16b.waitFor((frame) => frame.type === "error", "room16 overflow-then-settle bounce", 0, 20_000);
	assert(ws16b.frames[bounce16].code === "room_cooking", `the overflow-then-settle window should bounce with room_cooking, got ${JSON.stringify(ws16b.frames[bounce16])}`);
	assert(!ws16b.frames.some((frame) => frame.type === "turn_reattach"), `no reattach frame goes to a page that can't follow a record past the limit, got ${JSON.stringify(ws16b.frames.map((frame) => frame.type))}`);
	assert(!ws16b.frames.some((frame) => frame.type === "event"), `a page that can't follow is replayed nothing, got ${JSON.stringify(ws16b.frames.map((frame) => frame.type))}`);
	ws16b.close();
	assert(request16.finished && !request16.aborted, "room16's big turn must have finished on its own");
	// The landing survived the whole dance.
	const expectedBig16 = BIG_ANSWER_CHUNKS.join("").trim();
	const thread16 = await getThread(room16, conv16);
	const landed16 = (thread16.items ?? []).find((item: any) => String(item.id ?? "").startsWith("detached-assistant-"));
	assert(landed16?.text === expectedBig16, `the landed answer must survive the bounced raced bind, got ${String(landed16?.text ?? "").length} chars`);
	await waitUntil(async () => !(await getStatus(room16)).activeLock, "room16 lock released after the bounced bind closed", 20_000);

	// 16b: a page that can follow claims while the record is whole, and inside its bind the record restarts at each step
	// and the answer settles. The settled replay is marked as starting at a message: the opening frames, then the last
	// message's to the answer's end. The landing holds every step once.
	const room16b = await createRoom("Reattach Follow Race Room");
	const conv16b = `smokeconv16b_${Date.now().toString(36)}`;
	await putThread(room16b, conv16b, []);
	const tag16 = "steps16";
	const ws16c = await WsHarness.connect(room16b, conv16b);
	await ws16c.waitFor((frame) => frame.type === "ready", "room16b ready frame");
	ws16c.send({ type: "prompt", text: `Race through the steps. ${STEPS_MARKER}:${tag16}` });
	await ws16c.waitFor((frame) => deltaText(frame).length > 0, "room16b the first step's words");
	ws16c.close();
	await waitDetached(room16b, "room16b");
	assert(!(await bufferStats(room16b)).overflowed, "room16b the claim comes while the record is whole");
	const ws16d = await WsHarness.connect(room16b, conv16b, { extraParams: "&follow=1&testBindDelayMs=8000" });
	await ws16d.waitFor((frame) => frame.type === "ready", "room16b raced ready frame");
	// The room has no commands, so the last step's command fails and the answer ends after it. Three steps and the
	// closing call run inside the bind's delay: step 1 can't go before the claim, as step 2's first words would pass
	// the limit then, so the delay is wide instead.
	letStepsGo(tag16);
	const back16 = await ws16d.waitFor((frame) => frame.type === "turn_reattach" || frame.type === "error", "room16b the raced bind steps in", 0, 20_000);
	assert(ws16d.frames[back16].type === "turn_reattach" && ws16d.frames[back16].settled === true && ws16d.frames[back16].fromMessage === true, `room16b the settled replay is marked as starting at a message, got ${JSON.stringify(ws16d.frames[back16])}`);
	const replayDone16 = await ws16d.waitFor((frame) => frame.type === "turn_reattach_replay_done", "room16b the replay ends", back16);
	const replay16 = ws16d.frames.slice(back16 + 1, replayDone16).filter((frame) => typeof frame.seq === "number");
	assertRestartedReplay(replay16, "room16b");
	assert(replay16.some((frame) => frame.type === "event" && frame.event?.type === "agent_end") && joinedDeltas(replay16, 0) === AFTER_TOOL_TEXT, `room16b the replay is the last message to the answer's end, got ${JSON.stringify(joinedDeltas(replay16, 0).slice(0, 80))} in ${JSON.stringify(replay16.map((frame) => frame.event?.type ?? frame.type))}`);
	const status16b = await getStatus(room16b);
	assert(status16b.activeThread?.inFlight === false && status16b.activeLock, `room16b the raced session holds the room once the answer settled, got ${JSON.stringify({ inFlight: status16b.activeThread?.inFlight, lock: !!status16b.activeLock })}`);
	assertLandedOnce((await getThread(room16b, conv16b)).items ?? [], [...stepsSaid, AFTER_TOOL_TEXT.trim()], "room16b");
	ws16d.close();
	await waitUntil(async () => !(await getStatus(room16b)).activeLock, "room16b lock released after the session left", 20_000);

	// --- 17. A claim takeover during another claimant's bind is told ----------
	// The third displacement variant: C2 claims and is still binding (widened
	// via the test delay) when C3 claims. C2 must receive room_displaced and
	// never a silent ordinary bind, and C3 must adopt and stream undisturbed.
	const room17 = await createRoom("Reattach Midbind Room");
	const conv17 = `smokeconv17_${Date.now().toString(36)}`;
	await putThread(room17, conv17, []);
	const ws17a = await WsHarness.connect(room17, conv17);
	await ws17a.waitFor((frame) => frame.type === "ready", "room17 ready frame");
	const requestsBefore17 = gatewayRequests.length;
	ws17a.send({ type: "prompt", text: `Two rivals mid-bind. ${SLOW_MARKER}` });
	await ws17a.waitFor((frame) => deltaText(frame).length > 0, "room17 first delta");
	ws17a.close();
	await waitDetached(room17, "room17");
	const request17 = gatewayRequests.slice(requestsBefore17).find((row) => row.slow)!;
	// C2 claims and is held mid-bind by the test delay; its ready frame comes
	// after the claim, inside the delay.
	const ws17b = await WsHarness.connect(room17, conv17, { extraParams: "&testBindDelayMs=2000" });
	await ws17b.waitFor((frame) => frame.type === "ready", "room17 mid-bind claimant ready");
	// C3 claims while C2 is still inside its bind window, then adopts.
	const ws17c = await WsHarness.connect(room17, conv17);
	await ws17c.waitFor((frame) => frame.type === "ready", "room17 takeover ready");
	const reattach17 = await ws17c.waitFor((frame) => frame.type === "turn_reattach", "room17 takeover reattach frame");
	assert(ws17c.frames[reattach17].settled === false, `the takeover should adopt the live turn, got ${JSON.stringify(ws17c.frames[reattach17].settled)}`);
	// C2 is actively told, and never silently becomes an ordinary session.
	const displaced17 = await ws17b.waitFor((frame) => frame.type === "error" && frame.code === "room_displaced", "displacement signal to the mid-bind claimant", 0, 10_000);
	assert(String(ws17b.frames[displaced17].message).includes("This room is now open in another window."), `the mid-bind displacement message should be honest, got ${JSON.stringify(ws17b.frames[displaced17].message)}`);
	assert(!ws17b.frames.some((frame) => frame.type === "turn_reattach"), `a displaced mid-bind claimant must never receive a reattach, got ${JSON.stringify(ws17b.frames.map((frame) => frame.type))}`);
	assert(!ws17b.frames.some((frame) => frame.type === "event"), `a displaced mid-bind claimant must never stream as a silent ordinary session, got ${JSON.stringify(ws17b.frames.map((frame) => frame.type))}`);
	ws17b.close();
	// C3 watches the whole answer land, exactly once, with the lock held.
	request17.release();
	await ws17c.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room17 takeover stream reaches the turn end", reattach17, 40_000);
	const joined17 = joinedDeltas(ws17c.frames, reattach17);
	assert(joined17.trim() === expectedText, `the takeover session must see the whole answer, got ${JSON.stringify(joined17.slice(0, 120))}`);
	assert(countOccurrences(joined17, "slow part 1. ") === 1, `the takeover replay must not duplicate text, got ${JSON.stringify(joined17.slice(0, 160))}`);
	assert(request17.finished && !request17.aborted, "room17's stream must finish untouched by the displaced claimant");
	const status17 = await getStatus(room17);
	assert(status17.activeLock, "the takeover session must hold the room lock");
	assert(!status17.unseenLandedAnswer, `a landing the takeover watched must not record a marker, got ${JSON.stringify(status17.unseenLandedAnswer)}`);
	ws17c.close();
	await waitUntil(async () => !(await getStatus(room17)).activeLock, "room17 lock released after the takeover left", 20_000);
	const thread17 = await getThread(room17, conv17);
	const assistants17 = (thread17.items ?? []).filter((item: any) => item.kind === "assistant");
	assert(assistants17.length === 1 && assistants17[0].text === expectedText, `room17 must land the answer exactly once, got ${JSON.stringify(assistants17.map((item: any) => [item.id, String(item.text).slice(0, 40)]))}`);

	// --- 18. The landing cut drops post-anchor tool chips too -----------------
	// A tool chip persisted mid-turn can never resolve after the landing (its
	// toolCallId died with the connection that ran it); the unwatched landing
	// must drop it like the client's supersede does, while everything before
	// the anchor survives.
	const room18 = await createRoom("Reattach Toolcut Room");
	const conv18 = `smokeconv18_${Date.now().toString(36)}`;
	const prompt18 = `Use your tools please. ${SLOW_MARKER}`;
	await putThread(room18, conv18, [
		{ kind: "user", id: "u-prior-18", text: "An earlier question." },
		{ kind: "assistant", id: "a-prior-18", text: "An earlier finished answer.", streaming: false },
	]);
	const ws18 = await WsHarness.connect(room18, conv18);
	await ws18.waitFor((frame) => frame.type === "ready", "room18 ready frame");
	ws18.send({ type: "prompt", text: prompt18 });
	await ws18.waitFor((frame) => deltaText(frame).length > 0, "room18 first delta");
	// The client's mid-stream persist: prompt, a running tool chip, a partial.
	const midPut18 = await putThread(room18, conv18, [
		{ kind: "user", id: "u-prior-18", text: "An earlier question." },
		{ kind: "assistant", id: "a-prior-18", text: "An earlier finished answer.", streaming: false },
		{ kind: "user", id: "u-18", text: prompt18 },
		{ kind: "tool", id: "t-stale-18", name: "kb_search", args: {}, status: "running" },
		{ kind: "assistant", id: "a-18-partial", text: "slow part 1. ", streaming: true },
	]);
	assert(midPut18.status === 200, `room18 mid-stream persist should succeed, got ${midPut18.status}: ${JSON.stringify(midPut18.body)}`);
	ws18.close();
	await waitDetached(room18, "room18");
	releaseHeldStreams();
	await waitUntil(async () => {
		const thread = await getThread(room18, conv18);
		return (thread.items ?? []).some((item: any) => String(item.id ?? "").startsWith("detached-assistant-"));
	}, "room18 landing written", 40_000);
	const thread18 = await getThread(room18, conv18);
	const items18: any[] = thread18.items ?? [];
	assert(!items18.some((item) => item.id === "t-stale-18"), `the landed transcript must not keep the unresolvable tool chip, got ${JSON.stringify(items18.map((item) => item.id))}`);
	assert(!items18.some((item) => item.id === "a-18-partial"), "the partial must be superseded by the landing");
	assert(items18.some((item) => item.id === "u-18"), "the persisted prompt must survive the landing");
	const prior18 = items18.find((item) => item.id === "a-prior-18");
	assert(prior18 && prior18.text === "An earlier finished answer.", `the earlier answer must survive the tool cut, got ${JSON.stringify(items18.map((item) => item.id))}`);
	const landed18 = items18.find((item) => String(item.id ?? "").startsWith("detached-assistant-"));
	assert(landed18?.text === expectedText, `the landed answer must carry the full text, got ${JSON.stringify(String(landed18?.text ?? "").slice(0, 60))}`);
	assert(items18.filter((item) => item.kind === "assistant").length === 2, `exactly the prior and the landed answers must remain, got ${JSON.stringify(items18.map((item) => item.id))}`);
	assert(!items18.some((item) => String(item.id ?? "").startsWith("detached-user-")), "no prompt restore is needed when the prompt was persisted");
	await waitUntil(async () => !(await getStatus(room18)).activeLock, "room18 lock released after the landing", 20_000);

	// --- 19. Post-stream tail: unpersisted answer lands on socket close ------
	// The turn completes while the client is still attached, but the client
	// never persists (the debounced save fires ~500ms after the last reveal
	// tick, and this client dies inside that window). The close handler must
	// land the finished answer server-side.
	const fastText = FAST_ANSWER_CHUNKS.join("").trim();
	const room19 = await createRoom("Post-Stream Tail Room");
	const conv19 = `smokeconv19_${Date.now().toString(36)}`;
	const prompt19 = "Just answer quickly, please.";
	await putThread(room19, conv19, []);
	const ws19 = await WsHarness.connect(room19, conv19);
	await ws19.waitFor((frame) => frame.type === "ready", "room19 ready frame");
	ws19.send({ type: "prompt", text: prompt19 });
	await ws19.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room19 turn end", 0, 20_000);
	await waitUntil(async () => {
		const status = await getStatus(room19);
		return status.activeThread?.inFlight === false && status.activeThread?.activeTurn?.lastTerminalReason === "completed";
	}, "room19 turn settled completed", 20_000);
	// No client persist at all: the thread file still holds the pre-turn state.
	const preClose19 = await getThread(room19, conv19);
	assert((preClose19.items ?? []).length === 0, `room19 thread must still be empty before the close, got ${JSON.stringify(preClose19.items)}`);
	ws19.close();
	await waitUntil(async () => {
		const thread = await getThread(room19, conv19);
		return (thread.items ?? []).some((item: any) => String(item.id ?? "").startsWith("detached-assistant-"));
	}, "room19 post-stream landing written", 20_000);
	const thread19 = await getThread(room19, conv19);
	assert(thread19.state === "standby", `room19 should park standby after the unwatched landing, got ${thread19.state}`);
	const items19: any[] = thread19.items ?? [];
	const landed19 = items19.find((item) => String(item.id ?? "").startsWith("detached-assistant-"));
	assert(landed19?.kind === "assistant" && landed19.text === fastText, `room19 must land the full answer, got ${JSON.stringify(landed19)}`);
	assert(landed19.streaming === false, "room19 landed answer must not be marked streaming");
	const landedUser19 = items19.find((item) => String(item.id ?? "").startsWith("detached-user-"));
	assert(landedUser19?.kind === "user" && landedUser19.text === prompt19, `room19 must restore the never-persisted prompt, got ${JSON.stringify(landedUser19)}`);
	assert(items19.filter((item) => item.kind === "assistant").length === 1, `room19 must land exactly one assistant item, got ${JSON.stringify(items19.map((item) => item.id))}`);
	const status19 = await getStatus(room19);
	assert(status19.unseenLandedAnswer, `room19 landing should record the unseen marker, got ${JSON.stringify(status19.unseenLandedAnswer)}`);
	assert(status19.unseenLandedAnswer.terminalReason === "completed", `room19 marker should carry completed, got ${JSON.stringify(status19.unseenLandedAnswer)}`);
	assert(String(landed19.id) === `detached-assistant-${status19.unseenLandedAnswer.turnId}`, `room19 marker turnId should match the landed item, got ${JSON.stringify({ landedId: landed19.id, marker: status19.unseenLandedAnswer })}`);
	await waitUntil(async () => !(await getStatus(room19)).activeLock, "room19 lock released after the close", 20_000);

	// --- 20. Client persisted first: the close-time landing skips ------------
	const room20 = await createRoom("Persisted First Room");
	const conv20 = `smokeconv20_${Date.now().toString(36)}`;
	const prompt20 = "Another quick one, please.";
	await putThread(room20, conv20, []);
	const ws20 = await WsHarness.connect(room20, conv20);
	await ws20.waitFor((frame) => frame.type === "ready", "room20 ready frame");
	ws20.send({ type: "prompt", text: prompt20 });
	await ws20.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room20 turn end", 0, 20_000);
	await waitUntil(async () => {
		const status = await getStatus(room20);
		return status.activeThread?.inFlight === false && status.activeThread?.activeTurn?.lastTerminalReason === "completed";
	}, "room20 turn settled completed", 20_000);
	// The client's ordinary debounced save carries the answer before the close
	// (the pagehide keepalive save takes this same shape).
	const persistedPut20 = await putThread(room20, conv20, [
		{ kind: "user", id: "u-20", text: prompt20 },
		{ kind: "assistant", id: "a-20", text: fastText, streaming: false },
	]);
	assert(persistedPut20.status === 200, `room20 client persist should succeed, got ${persistedPut20.status}: ${JSON.stringify(persistedPut20.body)}`);
	ws20.close();
	await waitUntil(async () => !(await getStatus(room20)).activeLock, "room20 lock released after the close", 20_000);
	const thread20 = await getThread(room20, conv20);
	const items20: any[] = thread20.items ?? [];
	assert(thread20.state === "active", `room20 must stay active when the client already persisted, got ${thread20.state}`);
	assert(!items20.some((item) => String(item.id ?? "").startsWith("detached-")), `room20 must not land detached items over a persisted answer, got ${JSON.stringify(items20.map((item) => item.id))}`);
	assert(items20.filter((item) => item.kind === "assistant").length === 1, `room20 must keep exactly the client's answer, got ${JSON.stringify(items20.map((item) => item.id))}`);
	const status20 = await getStatus(room20);
	assert(!status20.unseenLandedAnswer, `room20 must not record a marker when the landing skipped, got ${JSON.stringify(status20.unseenLandedAnswer)}`);

	// --- 21. A stale client PUT after the landing merges, never clobbers -----
	const room21 = await createRoom("Late Save Room");
	const conv21 = `smokeconv21_${Date.now().toString(36)}`;
	const prompt21 = "One more quick one, please.";
	await putThread(room21, conv21, []);
	const ws21 = await WsHarness.connect(room21, conv21);
	await ws21.waitFor((frame) => frame.type === "ready", "room21 ready frame");
	ws21.send({ type: "prompt", text: prompt21 });
	await ws21.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room21 turn end", 0, 20_000);
	await waitUntil(async () => {
		const status = await getStatus(room21);
		return status.activeThread?.inFlight === false && status.activeThread?.activeTurn?.lastTerminalReason === "completed";
	}, "room21 turn settled completed", 20_000);
	ws21.close();
	await waitUntil(async () => {
		const thread = await getThread(room21, conv21);
		return (thread.items ?? []).some((item: any) => String(item.id ?? "").startsWith("detached-assistant-"));
	}, "room21 post-stream landing written", 20_000);
	const landedId21 = String((await getThread(room21, conv21)).items.find((item: any) => String(item.id ?? "").startsWith("detached-assistant-")).id);
	// The stale save that was in flight when the socket died arrives now: the
	// prompt plus a partial reveal fragment, from BEFORE the landing.
	const stalePut21 = await putThread(room21, conv21, [
		{ kind: "user", id: "u-21", text: prompt21 },
		{ kind: "assistant", id: "a-21-partial", text: "Quick ", streaming: true },
	]);
	assert(stalePut21.status === 200, `room21 stale save should succeed, got ${stalePut21.status}: ${JSON.stringify(stalePut21.body)}`);
	const merged21 = await getThread(room21, conv21);
	const mergedItems21: any[] = merged21.items ?? [];
	const mergedLanded21 = mergedItems21.find((item) => item.id === landedId21);
	assert(mergedLanded21?.text === fastText, `room21 stale save must not clobber the landed answer, got ${JSON.stringify(mergedItems21.map((item) => [item.id, String(item.text ?? "").slice(0, 30)]))}`);
	assert(!mergedItems21.some((item) => item.id === "a-21-partial"), `room21 merge must drop the stale partial fragment, got ${JSON.stringify(mergedItems21.map((item) => item.id))}`);
	assert(mergedItems21.some((item) => item.id === "u-21"), "room21 merge must keep the client's prompt item");
	assert(!mergedItems21.some((item) => String(item.id ?? "").startsWith("detached-user-")), `room21 merge must not duplicate the prompt, got ${JSON.stringify(mergedItems21.map((item) => item.id))}`);
	assert(mergedItems21.filter((item) => item.kind === "assistant").length === 1, `room21 must end with exactly one assistant item, got ${JSON.stringify(mergedItems21.map((item) => item.id))}`);
	// A late save carrying the client's OWN full copy of the answer (pagehide
	// keepalive that lost the race) is left untouched: no detached duplicate.
	const ownCopyPut21 = await putThread(room21, conv21, [
		{ kind: "user", id: "u-21", text: prompt21 },
		{ kind: "assistant", id: "a-21", text: fastText, streaming: false },
	]);
	assert(ownCopyPut21.status === 200, `room21 own-copy save should succeed, got ${ownCopyPut21.status}`);
	const ownCopy21 = await getThread(room21, conv21);
	const ownCopyItems21: any[] = ownCopy21.items ?? [];
	assert(ownCopyItems21.filter((item) => item.kind === "assistant").length === 1, `room21 own-copy save must not gain a detached duplicate, got ${JSON.stringify(ownCopyItems21.map((item) => item.id))}`);
	assert(ownCopyItems21.some((item) => item.id === "a-21" && item.text === fastText), `room21 own-copy answer must be the one kept, got ${JSON.stringify(ownCopyItems21.map((item) => item.id))}`);

	// --- 22. Messages waiting while it answers, after a reload and in a second window
	// The rig plays no steps, so the two messages wait for the answer's end; a
	// step holds them in the same list (room-steer-smoke.ts case 15b).
	const room22 = await createRoom("Waiting Messages Room");
	const conv22 = `smokeconv22_${Date.now().toString(36)}`;
	await putThread(room22, conv22, []);
	const ws22a = await WsHarness.connect(room22, conv22);
	await ws22a.waitFor((frame) => frame.type === "ready", "room22 ready frame");
	const requestsBefore22 = gatewayRequests.length;
	ws22a.send({ type: "prompt", text: `Tell me about the waiting room. ${SLOW_MARKER}` });
	await ws22a.waitFor((frame) => deltaText(frame).length > 0, "room22 first delta");
	const waiting22 = [{ id: "w22-1", text: "Only the short version." }, { id: "w22-2", text: "And in English." }];
	// Listed back with Memory on, as they were sent.
	const waitingShown22 = waiting22.map((message) => ({ ...message, memoryOff: false }));
	for (const message of waiting22) ws22a.send({ type: "steer", ...message });
	for (const message of waiting22) await ws22a.waitFor((frame) => frame.type === "steer_waiting" && frame.id === message.id, `room22 ${message.id} waits`);
	ws22a.close();
	await waitDetached(room22, "room22");
	const ws22b = await WsHarness.connect(room22, conv22);
	const ready22b = ws22b.frames[await ws22b.waitFor((frame) => frame.type === "ready", "room22 reload ready")];
	const reattach22b = ws22b.frames[await ws22b.waitFor((frame) => frame.type === "turn_reattach", "room22 reload reattach")];
	assert(JSON.stringify(ready22b.waiting) === JSON.stringify(waitingShown22) && ready22b.reattaching === true, `room22 the reload's ready lists both waiting messages, got ${JSON.stringify({ waiting: ready22b.waiting, taken: ready22b.taken, reattaching: ready22b.reattaching })}`);
	assert(JSON.stringify(reattach22b.waiting) === JSON.stringify(waitingShown22), `room22 turn_reattach lists both waiting messages, got ${JSON.stringify(reattach22b.waiting)}`);
	// The answer ends, the room takes both, and its answer to them is held.
	gatewayRequests.slice(requestsBefore22).find((row) => row.slow)!.release();
	for (const message of waiting22) await ws22b.waitFor((frame) => frame.type === "steer_taken" && frame.id === message.id, `room22 ${message.id} taken`);
	await waitUntil(async () => gatewayRequests.slice(requestsBefore22).filter((row) => row.slow).length >= 2, "room22 the answer to both is being written", 20_000);
	const ws22c = await WsHarness.connect(room22, conv22);
	const ready22c = ws22c.frames[await ws22c.waitFor((frame) => frame.type === "ready", "room22 second window ready")];
	assert(JSON.stringify(ready22c.waiting) === "[]" && waiting22.every((message) => (ready22c.taken ?? []).includes(message.id)) && ready22c.reattaching === true, `room22 a second window's ready names both as taken and none waiting, got ${JSON.stringify({ waiting: ready22c.waiting, taken: ready22c.taken, reattaching: ready22c.reattaching })}`);
	releaseHeldStreams();
	await ws22c.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room22 the answer to both ends", 0, 40_000);
	ws22b.close();
	ws22c.close();
	await waitUntil(async () => !(await getStatus(room22)).activeLock, "room22 lock released", 20_000);
	// No answer running: nothing waits, nothing is taken, nothing to step back into.
	const conv22idle = `smokeconv22idle_${Date.now().toString(36)}`;
	await putThread(room22, conv22idle, []);
	const ws22d = await WsHarness.connect(room22, conv22idle);
	const ready22d = ws22d.frames[await ws22d.waitFor((frame) => frame.type === "ready", "room22 idle ready")];
	assert(JSON.stringify(ready22d.waiting) === "[]" && JSON.stringify(ready22d.taken) === "[]" && ready22d.reattaching === false, `room22 a conversation with no answer running gets empty lists and no reattach, got ${JSON.stringify({ waiting: ready22d.waiting, taken: ready22d.taken, reattaching: ready22d.reattaching })}`);
	ws22d.close();

	// --- Keyed turns (thread-items-by-id.ts): the page names its question and saves what the frames named.
	const namedIn = (frames: Frame[], fromIndex = 0): string[] => {
		const named: string[] = [];
		for (const frame of frames.slice(fromIndex)) {
			const id = frame.type === "event" ? frame.event?.itemId ?? frame.event?.assistantMessageEvent?.itemId : undefined;
			if (typeof id === "string" && !named.includes(id)) named.push(id);
		}
		return named;
	};
	const keyedPrompt = (key: string, text: string, files: Array<{ name: string; bytes: number; extension: string }> = []) => ({ type: "prompt", text, id: key, shown: { text, files } });

	// --- 23. The next message's reattach anchor is an item the page holds: the adopted turn's landing keeps the frames' ids.
	const room23 = await createRoom("Keyed Anchor Room");
	const conv23 = `smokeconv23_${Date.now().toString(36)}`;
	await putThread(room23, conv23, []);
	const ws23a = await WsHarness.connect(room23, conv23);
	await ws23a.waitFor((frame) => frame.type === "ready", "room23 ready frame");
	const requestsBefore23 = gatewayRequests.length;
	const asked23 = `Walk me through it. ${SLOW_MARKER}`;
	ws23a.send(keyedPrompt("kr23a", asked23));
	await ws23a.waitFor((frame) => deltaText(frame).length > 0, "room23 first delta");
	ws23a.close();
	await waitDetached(room23, "room23");
	const ws23b = await WsHarness.connect(room23, conv23);
	const reattach23 = await ws23b.waitFor((frame) => frame.type === "turn_reattach", "room23 reattach frame");
	gatewayRequests.slice(requestsBefore23).find((row) => row.slow)!.release();
	await ws23b.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room23 adopted answer ends", reattach23, 40_000);
	const part23 = namedIn(ws23b.frames, reattach23).find((id) => /^kr23a-a\d+$/.test(id));
	assert(part23, `room23 the replay names the answer part, got ${JSON.stringify(namedIn(ws23b.frames, reattach23))}`);
	// The page saves the replay under the ids the frames named, and sends its next message at once.
	const pageList23 = [{ kind: "user", id: "kr23a", text: asked23, ts: Date.now() }, { kind: "assistant", id: part23, text: expectedText, streaming: false, ts: Date.now() }];
	await putThread(room23, conv23, pageList23);
	const requestsBeforeNext23 = gatewayRequests.length;
	ws23b.send(keyedPrompt("kr23b", "And the next part?"));
	await waitUntil(async () => gatewayRequests.slice(requestsBeforeNext23).some((row) => row.slow), "room23 the next answer is being written", 20_000);
	ws23b.close();
	await waitDetached(room23, "room23 after the next message");
	const ws23c = await WsHarness.connect(room23, conv23);
	const reattach23c = ws23c.frames[await ws23c.waitFor((frame) => frame.type === "turn_reattach", "room23 second reattach frame")];
	assert(pageList23.some((item) => item.id === reattach23c.anchorItemId), `room23 the reattach anchor is an item the page holds, got ${JSON.stringify(reattach23c.anchorItemId)} for ${JSON.stringify(pageList23.map((item) => item.id))}`);
	assert(reattach23c.promptId === "kr23b" && reattach23c.userText === "And the next part?", `room23 the reattach names the question by id, got ${JSON.stringify({ promptId: reattach23c.promptId, userText: reattach23c.userText })}`);
	releaseHeldStreams();
	await ws23c.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room23 the next answer ends", 0, 40_000);
	ws23c.close();
	await waitUntil(async () => !(await getStatus(room23)).activeLock, "room23 lock released", 20_000);

	// --- 24. A lost connection keeps nothing short: the landing replaces the page's cut-off copy; a Stop's copy keeps its cut.
	const room24 = await createRoom("Keyed Cut Room");
	const conv24 = `smokeconv24_${Date.now().toString(36)}`;
	await putThread(room24, conv24, []);
	const ws24a = await WsHarness.connect(room24, conv24);
	await ws24a.waitFor((frame) => frame.type === "ready", "room24 ready frame");
	const requestsBefore24 = gatewayRequests.length;
	const asked24 = `Tell me everything. ${SLOW_MARKER}`;
	const mark24 = ws24a.frames.length;
	ws24a.send(keyedPrompt("kr24a", asked24));
	await ws24a.waitFor((frame) => deltaText(frame).length > 0, "room24 first delta");
	const part24 = namedIn(ws24a.frames, mark24).find((id) => /^kr24a-a\d+$/.test(id))!;
	assert(part24, "room24 the frames name the answer part");
	await putThread(room24, conv24, [{ kind: "user", id: "kr24a", text: asked24 }, { kind: "assistant", id: part24, text: "slow part 1.\n\n_The connection was lost._", streaming: false }]);
	ws24a.close();
	await waitDetached(room24, "room24");
	gatewayRequests.slice(requestsBefore24).find((row) => row.slow)!.release();
	await waitUntil(async () => ((await getThread(room24, conv24)).items ?? []).some((item: any) => item.id === part24 && item.landed === true), "room24 the answer landed", 40_000);
	const lost24 = ((await getThread(room24, conv24)).items ?? []).find((item: any) => item.id === part24);
	assert(lost24.text === expectedText && lost24.stoppedAt === undefined, `room24 a lost connection's copy gives way to the whole answer, got ${JSON.stringify(String(lost24.text).slice(0, 80))}`);
	await waitUntil(async () => !(await getStatus(room24)).activeLock, "room24 lock released", 20_000);
	// After a Stop the page's copy is stopped, and the file keeps that cut.
	const ws24b = await WsHarness.connect(room24, conv24);
	await ws24b.waitFor((frame) => frame.type === "ready", "room24 second ready");
	const requestsBeforeStop24 = gatewayRequests.length;
	const mark24b = ws24b.frames.length;
	ws24b.send(keyedPrompt("kr24b", `Once more. ${SLOW_MARKER}`));
	await ws24b.waitFor((frame) => deltaText(frame).length > 0, "room24 second first delta", mark24b);
	gatewayRequests.slice(requestsBeforeStop24).find((row) => row.slow)!.release(2);
	await ws24b.waitFor((frame) => deltaText(frame).includes("slow part 3. "), "room24 more of the answer shows", mark24b);
	const shown24 = "slow part 1. slow part 2.".length;
	ws24b.send({ type: "abort", shown: shown24 });
	await ws24b.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room24 the stopped answer ends", mark24b, 20_000);
	const stopped24 = namedIn(ws24b.frames, mark24b).find((id) => /^kr24b-a\d+$/.test(id))!;
	const pageStopped = `${"slow part 1. slow part 2.".slice(0, shown24)}\n\n_Stopped._`;
	const before24 = (await getThread(room24, conv24)).items ?? [];
	// The turn still closes after agent_end, and a save refused meanwhile would prove nothing: the page saves later than this.
	const saved24 = [...before24.filter((item: any) => item.id !== stopped24), { kind: "assistant", id: stopped24, text: pageStopped, stoppedAt: shown24, streaming: false }];
	await waitUntil(async () => (await putThread(room24, conv24, saved24)).status === 200, "room24 the page's save is taken", 20_000);
	await waitUntil(async () => ((await getThread(room24, conv24)).items ?? []).some((item: any) => item.id === stopped24 && item.landed === true), "room24 the stopped answer landed", 20_000);
	const kept24 = ((await getThread(room24, conv24)).items ?? []).find((item: any) => item.id === stopped24);
	assert(kept24.stoppedAt === shown24 && kept24.text === pageStopped, `room24 a Stop's copy keeps its cut and its note, got ${JSON.stringify(kept24)}`);
	ws24b.close();
	await waitUntil(async () => !(await getStatus(room24)).activeLock, "room24 lock released after the Stop", 20_000);

	// --- 25. A reload during a files-only question: the reattach names the question and its chips, with no words.
	const room25 = await createRoom("Keyed Files Room");
	const conv25 = `smokeconv25_${Date.now().toString(36)}`;
	await putThread(room25, conv25, []);
	const ws25a = await WsHarness.connect(room25, conv25);
	await ws25a.waitFor((frame) => frame.type === "ready", "room25 ready frame");
	const files25 = [{ name: "plan.pdf", bytes: 1200, extension: "pdf" }, { name: "notes.txt", bytes: 80, extension: "txt" }];
	ws25a.send({ ...keyedPrompt("kr25", `[Attached files: plan.pdf, notes.txt] ${SLOW_MARKER}`, files25), shown: { text: "", files: files25 } });
	await ws25a.waitFor((frame) => deltaText(frame).length > 0, "room25 first delta");
	ws25a.close();
	await waitDetached(room25, "room25");
	const ws25b = await WsHarness.connect(room25, conv25);
	const reattach25 = ws25b.frames[await ws25b.waitFor((frame) => frame.type === "turn_reattach", "room25 reattach frame")];
	assert(reattach25.promptId === "kr25" && JSON.stringify(reattach25.promptFiles) === JSON.stringify(files25) && reattach25.userText === "", `room25 the reattach carries the id, both chips and no words, got ${JSON.stringify({ promptId: reattach25.promptId, promptFiles: reattach25.promptFiles, userText: reattach25.userText })}`);
	releaseHeldStreams();
	await ws25b.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room25 the answer ends", 0, 40_000);
	ws25b.close();

	// --- 26. A long job that prints, left and stepped back into: the record keeps only what the page reads, so it stays small
	// and the room lets the page back in; the page gets the frames a page that stayed got, byte for byte, then the rest live, and
	// the step's start, end and result once each.
	const room26 = await createRoom("Long Job Room");
	const conv26 = `smokeconv26_${Date.now().toString(36)}`;
	await putThread(room26, conv26, []);
	const workspace26 = path.join(tempHome, "long-job-workspace");
	fs.mkdirSync(workspace26, { recursive: true, mode: 0o700 });
	const setUp26 = await requestJson(`/api/persistent-agents/${room26}/workspace-default`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: workspace26, displayLabel: "Long Job", workspaceAccessMode: "localFiles", bashEnabled: true }) });
	assert(setUp26.status === 200, `room26 commands are on, got ${setUp26.status} ${JSON.stringify(setUp26.body)}`);
	assert((await putRunWithoutAsking(`${baseUrl}/api/persistent-agents/${room26}/bash-settings`, true)).status === 200, "room26 commands run without asking");
	const ws26a = await WsHarness.connect(room26, conv26);
	await ws26a.waitFor((frame) => frame.type === "ready", "room26 ready frame");
	ws26a.send({ type: "prompt", text: `Run the long job. ${PRINT_TOOL_MARKER}:job26` });
	const started26 = ws26a.frames[await ws26a.waitFor((frame) => frame.type === "event" && frame.event?.type === "tool_execution_start", "room26 the job starts")];
	await waitUntil(() => fs.existsSync(path.join(workspace26, "printed-job26")), "room26 the job has printed 40 lines", 20_000);
	ws26a.close();
	await waitDetached(room26, "room26");
	const stats26 = await bufferStats(room26);
	assert(!stats26.overflowed && stats26.bytes < 16 * 1024, `room26 a printing job keeps the record small, got ${JSON.stringify(stats26)}`);
	// The job prints a line every 50 ms and the command sends its progress every 100 ms, which used to add about 1 KB a second.
	await new Promise((resolve) => setTimeout(resolve, LONG_JOB_PRINTS_ON_MS));
	const later26 = await bufferStats(room26);
	assert(later26.bytes === stats26.bytes && later26.frames === stats26.frames, `room26 the record stays flat while the job prints on for ${LONG_JOB_PRINTS_ON_MS} ms, got ${JSON.stringify(stats26)} then ${JSON.stringify(later26)}`);
	const ws26b = await WsHarness.connect(room26, conv26);
	const back26 = await ws26b.waitFor((frame) => frame.type === "turn_reattach" || frame.type === "error", "room26 the page steps back in");
	assert(ws26b.frames[back26].type === "turn_reattach" && ws26b.frames[back26].settled === false, `room26 the room lets the page back in mid-job, got ${JSON.stringify(ws26b.frames[back26])}`);
	const replayDone26 = await ws26b.waitFor((frame) => frame.type === "turn_reattach_replay_done", "room26 the replay ends", back26);
	const replayed26 = new Map(ws26b.frames.slice(back26 + 1, replayDone26).filter((frame) => typeof frame.seq === "number").map((frame) => [frame.seq, JSON.stringify(frame)]));
	const stayed26 = ws26a.frames.filter((frame) => typeof frame.seq === "number");
	assert(stayed26.length > 0 && stayed26.every((frame) => replayed26.get(frame.seq) === JSON.stringify(frame)), `room26 the replay is what the page that stayed got, got ${String(JSON.stringify(stayed26.find((frame) => replayed26.get(frame.seq) !== JSON.stringify(frame)))).slice(0, 300)} of ${stayed26.length} (${JSON.stringify(ws26a.frames.map((frame) => frame.type))})`);
	fs.writeFileSync(path.join(workspace26, "release-job26"), "");
	const end26 = await ws26b.waitFor((frame) => frame.type === "event" && frame.event?.type === "agent_end", "room26 the answer ends", replayDone26, 40_000);
	const seqs26 = ws26b.frames.slice(back26 + 1, end26 + 1).filter((frame) => typeof frame.seq === "number").map((frame) => frame.seq);
	assert(seqs26.every((seq, index) => seq === index + 1), `room26 the page gets every frame of the turn once, in order, got ${JSON.stringify(seqs26.slice(0, 40))}`);
	const callId26 = started26.event.toolCallId;
	const ofCall26 = (type: string) => ws26b.frames.slice(back26 + 1, end26 + 1).filter((frame) => frame.type === "event" && frame.event?.type === type && (frame.event.toolCallId ?? frame.event.message?.toolCallId) === callId26);
	const starts26 = ofCall26("tool_execution_start");
	assert(starts26.length === 1 && JSON.stringify(starts26[0]) === JSON.stringify(started26), `room26 the step starts at the time the page that stayed saw, got ${JSON.stringify(starts26)} for ${JSON.stringify(started26)}`);
	const ends26 = ofCall26("tool_execution_end");
	assert(ends26.length === 1 && ends26[0].event.endedAt >= started26.event.startedAt, `room26 the step ends once, after it started, got ${JSON.stringify(ends26)}`);
	const results26 = ofCall26("message_end");
	assert(results26.length === 1 && results26[0].event.message.isError === false && String(results26[0].event.message.content?.[0]?.text ?? "").includes("job job26 printed"), `room26 the step's result comes once, whole, got ${JSON.stringify(results26.map((frame) => String(frame.event.message.content?.[0]?.text ?? "").slice(-80)))}`);
	// The job printed on while the record stayed flat: at least a quarter of the lines its pause allows, past the 40 it had printed.
	const printed26 = Number(/job job26 printed (\d+) lines/.exec(String(results26[0].event.message.content?.[0]?.text ?? ""))?.[1] ?? 0);
	assert(printed26 >= 40 + LONG_JOB_PRINTS_ON_MS / 50 / 4, `room26 the job printed on while away, got ${printed26} lines`);
	const called26 = ws26b.frames.slice(back26 + 1, end26 + 1).find((frame) => frame.type === "event" && frame.event?.type === "message_end" && frame.event.message?.role === "assistant" && frame.event.message.content?.some((block: any) => block?.type === "toolCall"));
	const call26 = called26?.event.message.content.find((block: any) => block?.type === "toolCall");
	assert(call26?.id === callId26 && call26.arguments?.command === printToolCommand("job26"), `room26 the assistant's message carries the whole call, got ${JSON.stringify(call26).slice(0, 300)}`);
	assert(joinedDeltas(ws26b.frames, back26).includes(AFTER_TOOL_TEXT), `room26 the answer after the job shows, got ${JSON.stringify(joinedDeltas(ws26b.frames, back26).slice(0, 120))}`);
	ws26b.close();
	await waitUntil(async () => !(await getStatus(room26)).activeLock, "room26 lock released", 20_000);

	console.log("persistent-room detached turn reattach smoke passed");
} catch (error) {
	reportDetachedFailure(error);
} finally {
	await stopDetachedServer();
}
