// What a model reads after Claude's safety check declined a turn
// (declined-turns.ts), through the runtime's own extension events and the
// providers' own requests:
//
// - Claude's next request holds neither the declined message nor its steps, a
//   message sent mid-answer included; the notes the room put in front of it
//   and the steps that changed something stay, never a command's own text;
// - the last turn, which Try again asks again, and one answered since stay whole;
// - a conversation with no declined turn, and any other provider's request,
//   are sent as they were, byte for byte;
// - a shortening's summary is written without the declined turn, also one
//   declined just now;
// - a declined turn is found in the conversation as saved, so it goes also after
//   a Try again that failed another way.
// - deleting a message declined at once takes its safety check out of the
//   conversation's record too, also when the refusal's stream broke before its end.

import { getModel, type Context } from "@exxeta/exxperts-ai";
import { streamAnthropic } from "@exxeta/exxperts-ai/anthropic";
import { streamOpenAICompletions } from "@exxeta/exxperts-ai/openai-completions";
import { convertToLlm, SessionManager } from "@exxeta/exxperts-runtime";
import { withRoomNotes } from "../src/cut-answer-note.js";
import { RESTORED_CONTEXT_CLOSE, RESTORED_CONTEXT_OPEN } from "../src/persistent-room-resume-context.js";
import declinedTurnsExt from "../src/declined-turns.js";
import { PERSISTENT_ROOM_FORGET_TOOL_NAME } from "../src/persistent-room-tool-policy.js";
import { eraseStepBack, settleReturnedPrompt, stepBackFromFailedPrompt } from "../src/failed-prompt-step-back.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
function same(actual: unknown, expected: unknown, label: string): void {
	assert(JSON.stringify(actual) === JSON.stringify(expected), `${label}: expected\n  ${JSON.stringify(expected)}\ngot\n  ${JSON.stringify(actual)}`);
}
const pass = (label: string) => console.log(`  ok  ${label}`);

const CLAUDE = getModel("anthropic", "claude-haiku-5-5");
const OTHER = { ...getModel("openai", "gpt-4.1"), api: "openai-completions" as const };
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

const user = (text: string): any => ({ role: "user", content: [{ type: "text", text }], timestamp: 1 });
const answer = (content: any[], more: object = {}): any => ({ role: "assistant", api: CLAUDE.api, provider: CLAUDE.provider, model: CLAUDE.id, usage, stopReason: "stop", content, timestamp: 1, ...more });
const says = (text: string) => answer([{ type: "text", text }]);
const declined = (more: object = {}) => answer([], { stopReason: "error", errorMessage: "the model refused to answer this request (safety check: cyber)", errorType: "cyber", ...more });
const step = (id: string, name: string, args: object) => answer([{ type: "toolCall", id, name, arguments: args }], { stopReason: "toolUse" });
const result = (id: string, toolName: string, text: string): any => ({ role: "toolResult", toolCallId: id, toolName, content: [{ type: "text", text }], isError: false, timestamp: 1 });

const handlers = new Map<string, (event: any, ctx: any) => any>();
declinedTurnsExt({ on: (name: string, handler: any) => handlers.set(name, handler) } as any);
const entries = (messages: any[]) => messages.map((message, at) => ({ type: "message", id: `e${at}`, parentId: at ? `e${at - 1}` : null, message }));
/** What the model is sent, as the runtime builds it: the event's messages, else the ones it gave. `saved`: the conversation as saved, by default the same. */
const read = async (messages: any[], model: { api: string }, saved = messages) => (await handlers.get("context")!({ type: "context", messages }, { model, sessionManager: { getBranch: () => entries(saved) } }))?.messages ?? messages;

/** The request the provider would send for these messages, caught before it leaves. */
async function requestOf(stream: typeof streamAnthropic | typeof streamOpenAICompletions, model: any, messages: any[]): Promise<any> {
	let payload: any;
	const context: Context = { systemPrompt: "S", messages: convertToLlm(messages) };
	for await (const _event of (stream as any)(model, context, { apiKey: "synthetic", onPayload: (sent: any) => { payload = JSON.parse(JSON.stringify(sent)); throw new Error("caught"); } })) { /* ends on the throw */ }
	assert(payload, "the request was built");
	return payload;
}

const LEFT_OUT = "The person's message here was left out and needs no answer.";
const DECLINED_TURN = [user("DECLINED question"), step("c1", "read", { path: "STEP.md" }), result("c1", "read", "STEP result"), declined()];
const CHAT = [user("Hello"), says("Hi"), ...DECLINED_TURN, user("Next question")];

{
	const before = JSON.stringify(CHAT);
	const sent = JSON.stringify((await requestOf(streamAnthropic, CLAUDE, await read(CHAT, CLAUDE))).messages);
	assert(!/DECLINED|STEP|tool_use|tool_result/.test(sent) && sent.includes("Hello") && sent.includes("Next question") && sent.includes(LEFT_OUT), `Claude's next request holds neither, got ${sent}`);
	same(JSON.parse(before), CHAT, "the conversation itself is left as it was");
	const steered = [user("DECLINED question"), step("c1", "read", {}), result("c1", "read", "STEP result"), user("DECLINED too"), declined(), user("Next question")];
	assert(!/DECLINED|STEP/.test(JSON.stringify(await read(steered, CLAUDE))), "a message sent while the answer ran goes with its turn");
	const twoSent = [user("DECLINED question"), step("c1", "read", {}), result("c1", "read", "STEP result"), user("DECLINED too"), user("DECLINED three"), declined(), user("Next question")];
	assert(!/DECLINED|STEP/.test(JSON.stringify(await read(twoSent, CLAUDE))), `two messages sent while the answer ran go with their turn, got ${JSON.stringify(await read(twoSent, CLAUDE))}`);
	const tried = [user("DECLINED question"), declined(), declined(), user("Next question")];
	assert(!/DECLINED/.test(JSON.stringify(await read(tried, CLAUDE))), "a turn declined twice goes too");
	pass("Claude's next request holds neither the declined message nor its steps");
}
{
	const ran = [user(withRoomNotes([{ from: "Ana", at: 1, text: "NOTE words" }], "DECLINED question")), step("c1", "bash", { command: "DECLINED command" }), result("c1", "bash", "STEP result"), step("c2", "write", { path: "report.md" }), result("c2", "write", "ok"), declined(), user("Next question")];
	const sent = JSON.stringify(await read(ran, CLAUDE));
	assert(sent.includes("NOTE words") && sent.includes("ran a command, wrote report.md") && !/DECLINED|STEP/.test(sent), `notes and changed steps stay, got ${sent}`);
	// An older room puts what it restored of its conversation in front of its first message.
	const restored = `${RESTORED_CONTEXT_OPEN}\nUser: Earlier talk\n${RESTORED_CONTEXT_CLOSE}\n\nDECLINED question`;
	const first = JSON.stringify(await read([user(restored), declined(), user("Next question")], CLAUDE));
	assert(first.includes("User: Earlier talk") && first.includes(RESTORED_CONTEXT_CLOSE) && !first.includes("DECLINED"), `what an older room restored stays, got ${first}`);
	pass("the room's notes and the steps that changed something stay, without a command's text");
}
{
	// Whether the person's Undo brought a forget's notes back is not known here, so its line never says that deletion remains.
	const forgot = { ...result("f1", PERSISTENT_ROOM_FORGET_TOOL_NAME, "Deleted from memory."), details: { outcome: "deleted", deleted: [{ text: "The shop closes at 6.", topic: "Shop", kind: "fact" }] } };
	const turn = [user("DECLINED question"), step("f1", PERSISTENT_ROOM_FORGET_TOOL_NAME, { request: "DECLINED question", notes: ["The shop closes at 6."] }), forgot, step("c2", "write", { path: "report.md" }), result("c2", "write", "ok"), declined(), user("Next question")];
	const sent = JSON.stringify(await read(turn, CLAUDE));
	assert(sent.includes("These steps had already run and their effects remain: wrote report.md.") && !sent.includes("from memory"), `the write stays named, the forget is not, got ${sent}`);
	pass("a declined turn's forget is not said to remain, beside a write that is");
}
{
	same(await read([user("Hello"), says("Hi"), ...DECLINED_TURN], CLAUDE), [user("Hello"), says("Hi"), ...DECLINED_TURN], "the last turn");
	const answeredSince = [...DECLINED_TURN, says("An answer after all"), user("Next question")];
	same(await read(answeredSince, CLAUDE), answeredSince, "a declined turn answered since");
	const failed = [user("Question"), step("c1", "read", {}), result("c1", "read", "r"), answer([], { stopReason: "error", errorMessage: "Overloaded" }), user("Next question")];
	same(await read(failed, CLAUDE), failed, "a turn that failed another way");
	pass("the last turn, one answered since and one that failed another way stay whole");
}
{
	// Try again leaves the declined answer out of what the session holds: only the saved conversation still has it.
	const badRequest = answer([], { stopReason: "error", errorMessage: "400 messages: bad request" });
	const live = [user("DECLINED question"), step("c1", "read", {}), result("c1", "read", "STEP result"), badRequest, user("Next question")];
	const saved = [user("DECLINED question"), step("c1", "read", {}), result("c1", "read", "STEP result"), declined(), badRequest, user("Next question")];
	const sent = JSON.stringify(await read(live, CLAUDE, saved));
	assert(!/DECLINED|STEP/.test(sent) && sent.includes(LEFT_OUT), `after a Try again that failed another way, the next request holds neither, got ${sent}`);
	const answered = [user("DECLINED question"), step("c1", "read", {}), result("c1", "read", "STEP result"), says("An answer after all"), user("Next question")];
	same(await read(answered, CLAUDE, [...answered.slice(0, 3), declined(), ...answered.slice(3)]), answered, "a Try again that was answered");
	// Stop on a Try again before any answer came leaves the turn as unanswered as it was; one stopped part way was answered.
	const stopped = answer([], { stopReason: "aborted", errorMessage: "Request was aborted" });
	const stoppedLive = [user("DECLINED question"), step("c1", "read", {}), result("c1", "read", "STEP result"), stopped, user("Next question")];
	const stoppedSaved = [...stoppedLive.slice(0, 3), declined(), stopped, user("Next question")];
	const afterStop = JSON.stringify(await read(stoppedLive, CLAUDE, stoppedSaved));
	assert(!/DECLINED|STEP/.test(afterStop), `after a Try again stopped before any answer, the next request holds neither, got ${afterStop}`);
	const partWay = answer([{ type: "text", text: "Part of an answer" }], { stopReason: "aborted", errorMessage: "Request was aborted" });
	const partLive = [...stoppedLive.slice(0, 3), partWay, user("Next question")];
	same(await read(partLive, CLAUDE, [...stoppedLive.slice(0, 3), declined(), partWay, user("Next question")]), partLive, "a Try again stopped part way through its answer");
	// Stop while Try again waits to ask again: the session holds the turn without any attempt, the saved conversation with both.
	const waitStopped = [user("Hello"), says("Hi"), user("DECLINED question"), step("c1", "read", {}), result("c1", "read", "STEP result"), user("Next question")];
	const waitSaved = [...waitStopped.slice(0, 5), declined(), answer([], { stopReason: "error", errorMessage: "529 Overloaded" }), user("Next question")];
	const afterWait = JSON.stringify(await read(waitStopped, CLAUDE, waitSaved));
	assert(!/DECLINED|STEP/.test(afterWait) && afterWait.includes("Next question"), `after Stop in Try again's wait, the next request holds neither, got ${afterWait}`);
	// The session saves a new message a moment after its request may be built: the saved conversation can lack it.
	const notYetSaved = JSON.stringify(await read(waitStopped, CLAUDE, waitSaved.slice(0, -1)));
	assert(!/DECLINED|STEP/.test(notYetSaved) && notYetSaved.includes("Next question"), `before the new message is saved, the request holds neither, got ${notYetSaved}`);
	const plainNotYetSaved = JSON.stringify(await read(CHAT, CLAUDE, CHAT.slice(0, -1)));
	assert(!/DECLINED|STEP/.test(plainNotYetSaved) && plainNotYetSaved.includes("Next question"), `a plain next question not yet saved, got ${plainNotYetSaved}`);
	const stillTrying = waitStopped.slice(0, 5);
	same(await read(stillTrying, CLAUDE, [...stillTrying, declined()]), stillTrying, "a Try again still running, whose attempts the session let go");
	// An empty answer to Try again answered nothing.
	const empty = answer([], { stopReason: "stop" });
	const emptyLive = [user("DECLINED question"), step("c1", "read", {}), result("c1", "read", "STEP result"), empty, user("Next question")];
	const afterEmpty = JSON.stringify(await read(emptyLive, CLAUDE, [...emptyLive.slice(0, 3), declined(), empty, user("Next question")]));
	assert(!/DECLINED|STEP/.test(afterEmpty), `after an empty answer to Try again, the next request holds neither, got ${afterEmpty}`);
	pass("a declined turn is found in the conversation as saved, after a failed Try again too");
}
{
	// A shortening can keep a declined turn from its second step on: what is kept has no message from the person to start it.
	const turn = [user("DECLINED question"), step("c1", "read", {}), result("c1", "read", "STEP result"), step("c2", "read", {}), result("c2", "read", "STEP two"), declined()];
	const summary = { role: "compactionSummary", summary: "Earlier: hello.", tokensBefore: 10, timestamp: 1 };
	const kept = [summary, ...turn.slice(3), user("Next question")];
	const sent = JSON.stringify(await read(kept, CLAUDE, [user("Hello"), says("Hi"), ...turn, user("Next question")]));
	assert(!/STEP|c2/.test(sent) && sent.includes("Next question") && sent.includes("Earlier: hello."), `what a shortening kept of a declined turn goes too, got ${sent}`);
	const tryingAgain = [summary, ...turn.slice(3)];
	same(await read(tryingAgain, CLAUDE, [user("Hello"), says("Hi"), ...turn]), tryingAgain, "what a shortening kept of the last turn, for Try again");
	pass("what a shortening kept of a declined turn goes too, and stays whole while it is the last");
}
{
	const expected = [
		{ role: "system", content: "S" },
		{ role: "user", content: "Hello" },
		{ role: "assistant", content: "Hi" },
		{ role: "user", content: "DECLINED question" },
		{ role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "read", arguments: '{"path":"STEP.md"}' } }] },
		{ role: "tool", content: "STEP result", tool_call_id: "c1" },
		{ role: "user", content: "Next question" },
	];
	const flat = (messages: any[]) => messages.map((message) => ({ ...message, ...(Array.isArray(message.content) ? { content: message.content.map((part: any) => part.text).join("") } : {}) }));
	const request = await requestOf(streamOpenAICompletions, OTHER, await read(CHAT, OTHER));
	same(flat(request.messages), expected, "another provider's request");
	same(request, await requestOf(streamOpenAICompletions, OTHER, CHAT), "another provider's request, byte for byte");
	const theirs = [user("Question"), declined({ api: "openai-completions", errorMessage: "Provider finish_reason: content_filter" }), user("Next question")];
	same(await read(theirs, CLAUDE), theirs, "a turn another provider declined");
	const plain = [user("Hello"), says("Hi"), user("Next question")];
	same(await requestOf(streamAnthropic, CLAUDE, await read(plain, CLAUDE)), await requestOf(streamAnthropic, CLAUDE, plain), "Claude's request with nothing declined");
	pass("other providers' requests, and Claude's with nothing declined, are byte for byte as they were");
}
{
	const shorten = async (model: { api: string }, chat = CHAT) => {
		const preparation = { messagesToSummarize: chat.slice(0, 2), turnPrefixMessages: chat.slice(2, 5) };
		await handlers.get("session_before_compact")!({ type: "session_before_compact", preparation, branchEntries: entries(chat) }, { model });
		return JSON.stringify(preparation);
	};
	const claudes = await shorten(CLAUDE);
	assert(!/DECLINED|STEP/.test(claudes) && claudes.includes("Hello"), `the summary is written without the declined turn, got ${claudes}`);
	assert(/DECLINED/.test(await shorten(OTHER)), "another provider's summary is as it was");
	const justNow = await shorten(CLAUDE, [user("Hello"), says("Hi"), ...DECLINED_TURN]);
	assert(!/DECLINED|STEP/.test(justNow) && justNow.includes("Hello"), `the summary is written without a turn declined just now, got ${justNow}`);
	// The cut can fall after a message sent while the answer ran: the part before the kept one then starts with that message.
	const midAnswer = [user("Hello"), says("Hi"), user("DECLINED question"), step("c1", "read", {}), result("c1", "read", "STEP result"), user("DECLINED too"), step("c2", "read", {}), result("c2", "read", "STEP two"), declined()];
	const split = { messagesToSummarize: midAnswer.slice(0, 5), turnPrefixMessages: midAnswer.slice(5, 7) };
	await handlers.get("session_before_compact")!({ type: "session_before_compact", preparation: split, branchEntries: entries(midAnswer) }, { model: CLAUDE });
	assert(!/DECLINED|STEP|c2/.test(JSON.stringify(split)) && JSON.stringify(split).includes("Hello"), `a cut after a message sent mid-answer, got ${JSON.stringify(split)}`);
	pass("a shortening's summary is written without the declined turn");
}
/** The failed answer the provider makes of a refusal; `ended`: false when the stream breaks before its end. */
async function refusalFromStream(ended: boolean): Promise<any> {
	const sse = [
		{ type: "message_start", message: { id: "msg_declined", usage: { input_tokens: 12, output_tokens: 0 } } },
		{ type: "message_delta", delta: { stop_reason: "refusal", stop_details: { category: "cyber", explanation: "DECLINED question" } }, usage: { output_tokens: 0 } },
		...(ended ? [{ type: "message_stop" }] : []),
	].map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
	const client = { messages: { create: () => ({ asResponse: async () => new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } }) }) } };
	return await streamAnthropic(CLAUDE, { messages: [{ role: "user", content: "DECLINED question", timestamp: 1 }] }, { client: client as any }).result();
}

// The safety check sums up what the person asked, so deleting the message takes it out of the record with the words,
// whether the refusal ended or its stream broke before its end.
for (const [failed, label, failure] of [[declined(), "declined at once", "refused"], [await refusalFromStream(true), "declined, as the provider ends it", "refused"], [await refusalFromStream(false), "declined, its stream broken before its end", "connection"]] as const) {
	const manager = SessionManager.inMemory();
	for (const message of [user("Hello"), says("Hi"), user("DECLINED question"), failed]) manager.appendMessage(message);
	const session = {
		sessionManager: manager,
		navigateTree: async (id: string) => {
			const parent = manager.getEntry(id)?.parentId;
			if (parent) manager.branch(parent);
			else manager.resetLeaf();
			return { cancelled: false };
		},
	};
	const returned = await stepBackFromFailedPrompt(session as any, { shown: "DECLINED question" });
	assert(returned?.id && returned.failure === failure, `a message ${label} is handed back as ${failure}, got ${JSON.stringify(returned)}`);
	await settleReturnedPrompt(session as any, false);
	same(eraseStepBack(manager as any, returned.id, "handed"), "erased", `the deleted message's erase, ${label}`);
	const record = JSON.stringify(manager.getEntries());
	assert(!/DECLINED|cyber/.test(record) && record.includes("Hello"), `${label}: the record keeps neither the message nor its safety check, got ${record}`);
	pass(`deleting a message ${label} takes its safety check out of the record`);
}
console.log("declined turns smoke: all checks passed");
