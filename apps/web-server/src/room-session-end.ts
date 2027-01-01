/**
 * Every room conversation ends here: its extensions are told it ended, as the
 * runtime's own teardown tells them (agent-session-runtime.ts), so the
 * connector adapter closes the conversation's connections and their programs
 * exit; then the session is disposed. `dispose()` alone tells no extension, so
 * a conversation's programs ran on until the adapter's idle close.
 */
import type { AgentSession } from "@exxeta/exxperts-runtime";

/**
 * The most an end waits for its extensions. A program's close is its input
 * closed, then the library's own two steps of 2 s each before it kills it, and
 * a connector start still under way is waited for first (patch 26 in
 * scripts/patch-mcp-adapter.mjs), so a stuck program or a slow start never
 * holds an end longer than this; the close goes on after.
 */
export const SESSION_END_WAIT_MS = 5_000;

/**
 * Each followed session's count of runs started and not yet ended, and who waits for it to reach none; and since when
 * the runtime owes a run it starts on its own after a summary (its ask-again, or a waiting message), until it starts.
 */
const runsOf = new WeakMap<AgentSession, { open: number; waiters: (() => void)[]; owedSince?: number }>();

/**
 * The followed sessions of each room's conversation until they are disposed, whichever page or run opened them: one
 * still writes after the page that sent its message has left (conversationStillWriting).
 */
const followedIn = new Map<string, Set<AgentSession>>();
const conversationKey = (agentId: string, conversationId: string): string => `${agentId}\u0000${conversationId}`;

/**
 * Counts a one-chat room's session's runs from now on, so its end and a close wait until the runtime has handled the
 * last run's end, and then for a summary it began there (settleSummary).
 */
export function followRuns(session: AgentSession, where: { agentId: string; conversationId: string }): void {
	if (runsOf.has(session)) return;
	const runs: { open: number; waiters: (() => void)[]; owedSince?: number } = { open: 0, waiters: [] };
	runsOf.set(session, runs);
	const key = conversationKey(where.agentId, where.conversationId);
	followedIn.set(key, (followedIn.get(key) ?? new Set()).add(session));
	session.subscribe((event) => {
		// The runtime decides here, after telling its listeners, whether it starts a run of its own: its ask-again, or a
		// message that waited for the summary (agent-session.ts, _runAutoCompaction).
		if (event.type === "compaction_end" && event.result && (event.willRetry || queuedMessages(session))) runs.owedSince = Date.now();
		if (event.type === "agent_start") {
			runs.open += 1;
			runs.owedSince = undefined;
		}
		if (event.type !== "agent_end") return;
		runs.open = Math.max(0, runs.open - 1);
		if (runs.open === 0) runs.waiters.splice(0).forEach((resolve) => resolve());
	});
}

/** Once a followed session has handled the end of every run it started, at most SESSION_END_WAIT_MS from now. */
function runsHandled(session: AgentSession): Promise<void> {
	const runs = runsOf.get(session);
	if (!runs || runs.open === 0) return Promise.resolve();
	return new Promise<void>((resolve) => {
		runs.waiters.push(resolve);
		setTimeout(resolve, SESSION_END_WAIT_MS).unref?.();
	});
}

function queuedMessages(session: AgentSession): boolean {
	try {
		return session.agent.hasQueuedMessages();
	} catch {
		return false;
	}
}

/**
 * Whether a followed session may still write into the file it read: a run whose end it has not handled yet, a summary
 * it is writing, or a run it starts on its own next (owed after a summary, or a retry after a failed attempt). What
 * changes the file under it meanwhile is written over by what the session appends, and the run it starts sends the
 * model what it read before. An owed run counts until it starts or is cancelled (cancelOverdueRuns).
 */
function sessionStillWriting(session: AgentSession): boolean {
	const runs = runsOf.get(session);
	if ((runs?.open ?? 0) > 0) return true;
	if (runs?.owedSince !== undefined) return true;
	try {
		return session.isCompacting === true || session.isRetrying === true;
	} catch {
		return false;
	}
}

/**
 * Whether a session of the room's conversation may still write into the file it read (sessionStillWriting), the one
 * a page left included: what changes the file meanwhile is written over by what it appends.
 */
export function conversationStillWriting(agentId: string, conversationId: string): boolean {
	return [...(followedIn.get(conversationKey(agentId, conversationId)) ?? [])].some(sessionStillWriting);
}

/**
 * Cancels each run a session of the conversation has owed for the summaries' ceiling or longer, as a stop does: the
 * runtime checks its stops before it starts that run (agent-session.ts), so the session then writes nothing more. A
 * run a stop already dropped tells nothing, and one stuck in the runtime's hook may never start: either way the
 * conversation is free once this returns. Waits at most SESSION_END_WAIT_MS for the session to be idle. Never throws.
 */
export async function cancelOverdueRuns(agentId: string, conversationId: string): Promise<void> {
	await Promise.all([...(followedIn.get(conversationKey(agentId, conversationId)) ?? [])].map(async (session) => {
		const runs = runsOf.get(session);
		const since = runs?.owedSince;
		if (!runs || since === undefined || Date.now() - since < OVERFLOW_RECOVERY_CEILING_MS) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			// The stop counts before abort's first wait, so the owed run is dropped even when the wait runs out.
			await Promise.race([session.abort(), new Promise<void>((resolve) => { timer = setTimeout(resolve, SESSION_END_WAIT_MS); })]);
		} catch {
			return;
		} finally {
			clearTimeout(timer);
		}
		if (runs.owedSince === since) runs.owedSince = undefined;
	}));
}

/** A disposed session writes nothing more. */
function unfollow(session: AgentSession): void {
	for (const [key, sessions] of followedIn) {
		if (sessions.delete(session) && sessions.size === 0) followedIn.delete(key);
	}
}

// A summary the runtime writes is waited for at most this long, so one that never ends cannot hold the conversation.
export const OVERFLOW_RECOVERY_CEILING_MS = 4 * 60_000;

/**
 * Waits for a summary the session is writing, which may go on after its run has ended and lands in the file it read.
 * Only for a session followRuns follows (a one-chat room's); any other session's end is as before. The runtime
 * begins the summary as it handles a run's agent_end, which can come after the run's prompt has returned, so it
 * first waits for that. Past the ceiling the summary is stopped: after the stop the runtime appends
 * nothing (agent-session.ts checks the abort just before it appends), so its end is then waited for only briefly.
 * Never throws.
 */
export async function settleSummary(session: AgentSession): Promise<void> {
	if (!runsOf.has(session)) return;
	await runsHandled(session);
	// The runtime begins a summary in the same turn of the event loop as it handles the run's end, after its listeners.
	await new Promise<void>((resolve) => setImmediate(resolve));
	const writing = () => { try { return session.isCompacting; } catch { return false; } };
	if (!writing()) return;
	await new Promise<void>((resolve) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let unsubscribe = () => {};
		// The runtime tells its listeners from the list a removal splices, so one removed while it hears an event makes the
		// next miss it: a second end of the session, or the room's own listener. It goes once the telling is over.
		const done = () => { clearTimeout(timer); queueMicrotask(unsubscribe); resolve(); };
		try { unsubscribe = session.subscribe((event) => { if (event.type === "compaction_end") done(); }); } catch {}
		if (!writing()) return done();
		timer = setTimeout(() => {
			try { session.abortCompaction(); } catch {}
			timer = setTimeout(done, SESSION_END_WAIT_MS);
		}, OVERFLOW_RECOVERY_CEILING_MS);
	});
}

/**
 * Each conversation's summary still being written, by its session id, which every window's session of the conversation
 * shares. It lands in the chat where it began, so a message put in meanwhile would be cut off from the chat: the message
 * waits for it.
 */
const summariesUnderWay = new Map<string, { session: AgentSession; written: Promise<void> }>();

/** Called as the session tells its listeners a summary begins; resolves once it has ended. */
export function summaryBegins(session: AgentSession): Promise<void> {
	const { sessionId } = session;
	const written = summaryEnds(session);
	summariesUnderWay.set(sessionId, { session, written });
	void written.then(() => { if (summariesUnderWay.get(sessionId)?.written === written) summariesUnderWay.delete(sessionId); });
	return written;
}

/**
 * Once the session's summary has ended, however it did. Past the ceiling it is stopped, and still waited for: a summary
 * begun before the stopped one has ended would let that one land after all. Asked of the session itself: a window that
 * closes takes its listeners with it, while its summary goes on and lands in the chat.
 */
async function summaryEnds(session: AgentSession): Promise<void> {
	const until = Date.now() + OVERFLOW_RECOVERY_CEILING_MS;
	let stopped = false;
	do {
		// The runtime marks the session as writing right after it told its listeners.
		await new Promise<void>((resolve) => { setTimeout(resolve, 100).unref?.(); });
		if (stopped || Date.now() < until || !session.isCompacting) continue;
		stopped = true;
		try { session.abortCompaction(); } catch {}
	} while (session.isCompacting);
}

/**
 * The summary being written in this conversation, by any of its sessions. Only while that session still writes it: the
 * runtime stops writing as it tells its listeners the summary ended, before `summaryEnds` next looks, and a message sent
 * on that word is taken.
 */
export function summaryUnderWay(sessionId: string | undefined): Promise<void> | undefined {
	const under = sessionId ? summariesUnderWay.get(sessionId) : undefined;
	return under?.session.isCompacting ? under.written : undefined;
}

/** How long the runtime may take to begin asking again, once it said it would. */
const ASK_AGAIN_START_MS = 3000;

/** Each conversation the runtime asks again after shortening the chat, by its session id, until it has asked. */
const asksAgain = new Map<string, Promise<void>>();

/**
 * Called as a shortening ends and the runtime said it asks the model again, within the same turn. Until it has asked,
 * the session takes no message, not even into the answer; from then on it takes one as any running answer does.
 */
export function askAgainBegins(session: AgentSession): void {
	const { sessionId } = session;
	const ended = askedAgain(session);
	asksAgain.set(sessionId, ended);
	void ended.then(() => { if (asksAgain.get(sessionId) === ended) asksAgain.delete(sessionId); });
}

async function askedAgain(session: AgentSession): Promise<void> {
	const startsBy = Date.now() + ASK_AGAIN_START_MS;
	let started = false;
	const unsubscribe = session.agent.subscribe((event) => { if (event.type === "agent_start") started = true; });
	try {
		// A Stop or an end of the session in between means it never begins.
		while (!started && !session.isStreaming && Date.now() < startsBy) await new Promise<void>((resolve) => { setTimeout(resolve, 50).unref?.(); });
	} finally {
		unsubscribe();
	}
}

/** What a message to this conversation waits for, also when no turn runs: a summary being written, and the model being asked again after it. */
export function roomStillAnswers(sessionId: string | undefined): Promise<void> | undefined {
	return summaryUnderWay(sessionId) ?? (sessionId ? asksAgain.get(sessionId) : undefined);
}

/**
 * Each conversation's end still under way, by its session id. A session opened on that conversation meanwhile shares
 * what the model's provider keeps under the id, which the end's dispose closes, so it asks the model after the end.
 */
const endsUnderWay = new Map<string, Promise<void>>();

/** Every end of an earlier session with this id still under way, as one wait. */
export function endUnderWay(sessionId: string | undefined): Promise<void> | undefined {
	return sessionId ? endsUnderWay.get(sessionId) : undefined;
}

/** The followed sessions a run of theirs has asking the model now. */
const asking = new Set<AgentSession>();
/** Ended sessions not disposed yet: another session of their conversation was asking the model. */
const heldBack = new Set<AgentSession>();

/**
 * Knows from now on when the session asks the model, so that another session of its conversation that ends meanwhile
 * is disposed only after: what the provider keeps under the conversation's id is what the answer is running on.
 */
export function followAsks(session: AgentSession): void {
	// On the agent, whose listeners outlive the session's dispose.
	session.agent.subscribe((event) => {
		if (event.type === "agent_start") asking.add(session);
		else if (event.type === "agent_end") askEnded(session);
	});
}

function askEnded(session: AgentSession): void {
	asking.delete(session);
	for (const held of [...heldBack]) {
		heldBack.delete(held);
		disposeOnceUnused(held);
	}
}

/** Disposes the session, at once or when the last other session of its conversation has stopped asking the model. Nothing waits for it. */
function disposeOnceUnused(session: AgentSession): void {
	if ([...asking].some((other) => other !== session && other.sessionId === session.sessionId)) {
		heldBack.add(session);
		return;
	}
	unfollow(session);
	try {
		session.dispose();
	} catch {
		// dispose is best-effort cleanup
	}
}

/**
 * Waits for a summary the session is still writing (settleSummary), tells its extensions it ended, waits for them up
 * to the limit, then disposes it (disposeOnceUnused). Never throws.
 */
export async function endRoomSession(session: AgentSession | null | undefined): Promise<void> {
	if (!session) return;
	let sessionId: string | undefined;
	try { sessionId = session.sessionId; } catch {}
	const ending = settleSummary(session).then(() => endSession(session));
	if (!sessionId) return ending;
	// A quicker later end of the same conversation doesn't stand for a slower earlier one: the record waits for both.
	const earlier = endsUnderWay.get(sessionId);
	const all = earlier ? Promise.all([earlier, ending]).then(() => undefined) : ending;
	endsUnderWay.set(sessionId, all);
	void all.then(() => { if (endsUnderWay.get(sessionId) === all) endsUnderWay.delete(sessionId); });
	return ending;
}

/**
 * Ends a conversation whose turn was ended by force (turn-forced-end.ts): at once, with nothing waited for, since what
 * would not stop may never end. From here nothing of it reaches the conversation, and a model call it starts late is
 * cancelled. `late` hears what still comes: an answer (its usage was spent) and the end of a run.
 */
export function endCutSession(session: AgentSession, late: { answered(message: unknown): void; ended(): void }): void {
	session.agent.subscribe((event) => {
		if (event.type === "agent_start") session.agent.abort();
		else if (event.type === "message_end" && event.message.role === "assistant") late.answered(event.message);
		else if (event.type === "agent_end") late.ended();
	});
	try { session.abortCompaction(); } catch {}
	try {
		const runner = session.extensionRunner;
		if (runner?.hasHandlers("session_shutdown")) void runner.emit({ type: "session_shutdown", reason: "quit" }).catch(() => {});
	} catch {
		// A session whose extensions were never bound has nothing to tell.
	}
	unfollow(session);
	try {
		session.dispose();
	} catch {
		// dispose is best-effort cleanup
	}
	// Its run may never end, and nothing held back may wait for it.
	askEnded(session);
}

async function endSession(session: AgentSession): Promise<void> {
	try {
		const runner = session.extensionRunner;
		if (runner?.hasHandlers("session_shutdown")) {
			let timer: ReturnType<typeof setTimeout> | undefined;
			await Promise.race([
				runner.emit({ type: "session_shutdown", reason: "quit" }).catch(() => {}),
				new Promise<void>((resolve) => { timer = setTimeout(resolve, SESSION_END_WAIT_MS); }),
			]);
			clearTimeout(timer);
		}
	} catch {
		// A session whose extensions were never bound has nothing to tell.
	}
	disposeOnceUnused(session);
}
