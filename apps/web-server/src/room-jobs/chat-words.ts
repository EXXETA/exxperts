/**
 * What the person wrote on a mail's or an event's card in the chat. The card goes with the next message, with Not now and with a
 * restart, and their words went with it. From their first change on they are kept as a job of the room that is over, as a step a
 * scheduled task left is after a no (held-step.ts): it stands in the chat with a way to be asked again. Their yes on the chat's
 * own card takes it away, as the mail itself then says what it said.
 *
 * One they left as it was is kept only where they wrote to the room instead of answering: a small question in between is no "no",
 * and a mail they take for waiting would never go. It leaves once the room asks about the same one again.
 */
import { sameCallWords } from "../everyday-apps/mail-files.js";
import type { PersistentAgentModelLock } from "../persistent-agents.js";
import type { ConnectorCard, HeldConnectorCall } from "../web-ui-context.js";
import { changeRoomJob, createRoomJob, type HeldStep, listRoomJobs, removeRoomJob, type RoomJob, setRoomJobAside } from "./jobs-store.js";

/** More of them than this were let go long ago: the oldest go. */
const KEPT_PER_ROOM = 20;

/** How the question in the chat ended. `other`: nobody answered it, as when the answer was stopped. `maybe`: after a yes, and nobody knows whether it went through. */
export type ChatCardEnd = "sent" | "no" | "message" | "other" | "failed" | "maybe";
export type ChatCard = Pick<ConnectorCard, "title" | "connector" | "sent" | "parts" | "readOnly" | "destructive"> & { call: HeldConnectorCall };
/** By the room's call: a question and what came of its yes are told in two places. */
export interface KeepChatWords {
	/** The question goes up. */
	asked(toolCallId: string, card: ChatCard): void;
	/** The call and its card as the person has them now. */
	changed(toolCallId: string, card: ChatCard): void;
	/** Only the first end of a call counts. */
	ended(toolCallId: string, how: ChatCardEnd): void;
}

const WHY: Record<Exclude<ChatCardEnd, "sent">, string> = {
	no: "You said Not now. What you wrote is kept here.",
	message: "You wrote to the room first. What you wrote here is kept.",
	other: "It was closed before you answered. What you wrote is kept here.",
	failed: "It didn't go through. What you wrote is kept here.",
	maybe: "It may have gone through. Look there before you say yes again.",
};

const LEFT_AS_IT_WAS = "You wrote to the room first, so it hasn't gone.";

/** The same mail or event with other words in it: who gets it and what it is about, never the text. */
function sameMatter({ call, parts }: Pick<ChatCard, "call" | "parts">): string {
	const line = (label: string) => parts?.flatMap((part) => (part.kind === "line" && part.label === label ? [part.value] : [])) ?? [];
	return JSON.stringify([call.server, call.tool, parts?.flatMap((part) => (part.kind === "who" ? part.people : [])) ?? [], line("Subject"), line("Event")]);
}

export const fromChat = (job: Pick<RoomJob, "held">): boolean => job.held?.from === "chat";

export function chatWords({ roomId, conversationId, model }: { roomId: string; conversationId: string; model: () => PersistentAgentModelLock }): KeepChatWords {
	const kept = new Map<string, RoomJob>();
	/** What stands aside for a question is in no list, so it is named here. */
	const open = new Map<string, { card: ChatCard; older: string[] }>();
	// Keeping them is a help beside the mail: a full disk must not take the mail with it.
	const safely = (step: () => void) => {
		try {
			step();
		} catch (error) {
			console.warn(`[jobs] what was written on a card could not be kept: ${error instanceof Error ? error.name : "Error"}`);
		}
	};
	const over = () => listRoomJobs(roomId).filter((job) => fromChat(job) && job.state === "stopped");
	const letOldGo = () => { for (const old of over().slice(KEPT_PER_ROOM)) removeRoomJob(roomId, old.id); };
	/** Left as the room wrote it, and about the same: the question of `card` stands for it. */
	const olderOf = (card: ChatCard) => over().filter(({ held }) => !held!.changed && sameMatter({ call: held!.call, parts: held!.card.parts }) === sameMatter(card));
	// What a subject says may be a stranger's: the name goes to the AI, so it says none of it.
	const keep = ({ call, ...card }: ChatCard, changed: boolean, why: string) => {
		const thing = call.tool === "send_mail" || call.tool === "save_draft" ? "mail" : "event";
		return createRoomJob({ roomId, conversationId, name: `The ${thing} you ${changed ? "changed" : "were asked about"}`, instructions: "", model: model(), held: { runId: "chat", from: "chat", askedAt: Date.now(), ...(changed ? { changed } : {}), call, card }, ended: why });
	};
	return {
		asked: (toolCallId, card) => safely(() => {
			const older = olderOf(card).map((job) => job.id);
			open.set(toolCallId, { card, older });
			for (const id of older) setRoomJobAside(id, true);
		}),
		changed: (toolCallId, now) => safely(() => {
			const { call, ...card } = now, at = Date.now();
			const held: HeldStep = { runId: "chat", from: "chat", askedAt: at, changed: true, call, card };
			const before = kept.get(toolCallId);
			if (before) return void kept.set(toolCallId, changeRoomJob(roomId, before.id, (job) => ({ ...job, held, endedAt: at })) ?? before);
			const job = keep(now, true, WHY.other);
			// Aside while its question is open here: it would stand beside its own card. After a restart nothing holds it back.
			setRoomJobAside(job.id, true);
			kept.set(toolCallId, job);
		}),
		ended: (toolCallId, how) => safely(() => {
			const asked = open.get(toolCallId), job = kept.get(toolCallId);
			// Every connector's call ends here, and most asked nothing.
			if (!asked && !job) return;
			open.delete(toolCallId);
			// Nobody answered this one, so it doesn't settle the one before it either.
			for (const id of asked?.older ?? []) {
				setRoomJobAside(id, false);
				if (how !== "other") removeRoomJob(roomId, id);
			}
			if (!job) {
				if (asked && how === "message") keep(asked.card, false, LEFT_AS_IT_WAS);
				return letOldGo();
			}
			kept.delete(toolCallId);
			// The very mail of an earlier card, gone out or on this one now: one line for it is enough.
			const words = sameCallWords(job.held!.call);
			for (const other of over()) if (sameCallWords(other.held!.call) === words) removeRoomJob(roomId, other.id);
			setRoomJobAside(job.id, false);
			if (how === "sent") return removeRoomJob(roomId, job.id);
			changeRoomJob(roomId, job.id, (now) => ({ ...now, problem: WHY[how], endedAt: Date.now() }));
			letOldGo();
		}),
	};
}
