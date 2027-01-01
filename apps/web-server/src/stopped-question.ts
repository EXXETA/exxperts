// What a room asked the person in its chat and got no answer to, because
// exxperts was closed or crashed while it waited. The step behind the question
// can't go on after that (its page, its command, the answer itself are gone),
// so all that is kept is what it asked: All rooms, the room list and the room say
// that it waited and that it wasn't done, and the person can have it asked anew.
//
// Written when a question opens and removed when it closes, so a crash leaves
// it behind as a clean stop does. `run` names the process that asked: a
// question of this process still waits or is about to be removed, and only one
// of a process that is gone was stopped. Kept beside the conversation's other
// turn pieces (turn-pieces-store.ts), so Delete conversation takes it too.
//
// Only on the person's own computer: on a shared server each question belongs
// to one person, and the list of rooms can't say whose this one was.

import { randomUUID } from "node:crypto";

import { PERSISTENT_ROOM_COMMAND_APPROVAL_TITLE } from "./room-approval-titles.js";
import { isSharedServer } from "./server-hooks.js";
import { dropAskedQuestion, readAskedQuestion, writeAskedQuestion } from "./turn-pieces-store.js";

/** A question that got no answer. `waits`: what it needed, an OK or an answer. `message`: the person's message it came from, by its id. `dismissed`: the person set it aside. */
export interface StoppedQuestion { asked: string; waits: "ok" | "answer"; askedAt: number; message?: string; dismissed?: true }

const THIS_RUN = randomUUID();
const WORDS_MAX = 300;

type OpenCard = { payload: Record<string, unknown> };

/** Its words as one line: the title, and for a command, whose title names none, the command. */
function wordsOf({ payload }: OpenCard): string {
	const title = String(payload.title ?? "");
	const command = (payload.kind === "run" || payload.kind === "outside") && typeof payload.command === "string" ? payload.command.trim() : "";
	const words = (command ? `${title === PERSISTENT_ROOM_COMMAND_APPROVAL_TITLE ? "Run this command:" : title} ${command}` : title).replace(/\s+/g, " ").trim();
	return words.length > WORDS_MAX ? `${words.slice(0, WORDS_MAX - 1).trimEnd()}…` : words;
}

/** A choice, a typed answer, a form or a folder is an answer; everything else is a yes or a no. */
const ANSWER_KINDS: ReadonlySet<unknown> = new Set(["select", "input", "form", "folder"]);

/** What one connection of a room keeps of its running answer's open questions. */
export class OpenQuestionKeeper {
	private message: string | undefined;
	private keeps = false;
	private stopping = false;
	/** Where the question on disk was written: the conversation may be another one by the time it closes. */
	private at: { roomId: string; conversationId: string } | null = null;

	constructor(private readonly where: () => { roomId: string; conversationId: string }) {}

	/** An answer begins. `message`: the person's message it is for. A scheduled task's answer has none: nothing of it is kept here, and what an earlier answer left stays. */
	answerBegins(from: { message?: string } | null): void {
		this.keeps = from !== null && !isSharedServer();
		this.message = from?.message;
		if (!this.keeps) return;
		const { roomId, conversationId } = this.where();
		this.at = null;
		try { dropAskedQuestion(roomId, conversationId); } catch {}
	}

	/** The open questions as they are now: the oldest is the one the person saw first. A question that can't be written is asked all the same. */
	changed(open: readonly OpenCard[]): void {
		if (!this.keeps || this.stopping) return;
		try {
			const [first] = open;
			if (!first) {
				const at = this.at;
				this.at = null;
				if (at) dropAskedQuestion(at.roomId, at.conversationId);
				return;
			}
			const at = this.at ?? this.where();
			this.at = at;
			writeAskedQuestion(at.roomId, at.conversationId, {
				run: THIS_RUN, asked: wordsOf(first), waits: ANSWER_KINDS.has(first.payload.kind) ? "answer" : "ok",
				askedAt: Number(first.payload.askedAt) || Date.now(), ...(this.message ? { message: this.message } : {}),
			});
		} catch {}
	}

	/** The server stops: it closes the open questions itself, and that is no answer of the person's. */
	serverStops(): void {
		this.stopping = true;
	}
}

/** The question this conversation's last answer still waited with when exxperts stopped; undefined for none. */
export function stoppedQuestionOf(roomId: string, conversationId: string | undefined): StoppedQuestion | undefined {
	if (!conversationId || isSharedServer()) return undefined;
	const kept = readAskedQuestion(roomId, conversationId);
	if (!kept || kept.run === THIS_RUN) return undefined;
	const { run: _run, ...question } = kept;
	return question;
}

/** The person set it aside: the room no longer needs them for it, and its chat still says what wasn't done. `askedAt` names the question they saw. */
export function dismissStoppedQuestion(roomId: string, conversationId: string | undefined, askedAt: number): void {
	const kept = conversationId ? readAskedQuestion(roomId, conversationId) : null;
	if (kept && kept.run !== THIS_RUN && kept.askedAt === askedAt) writeAskedQuestion(roomId, conversationId!, { ...kept, dismissed: true });
}
