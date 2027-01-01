// The side chat of a room: questions asked beside its chat, which the chat, the notes and the search never hold
// (web-server/src/side-chat.ts). It lives in this page alone. Another room or the room's files may stand in its place for
// a while; closed, or once the chat it was asked beside is another one, it is gone.

import { useSyncExternalStore } from "react";
import { apiFetch } from "./api";

export interface SideTurn { id: string; question: string; /** Words marked in the chat that it is about. */ marked: string; answer?: string; /** Why no answer came. */ failed?: string }
export interface SideChat { conversationId: string; turns: readonly SideTurn[]; draft: string; marked: string; /** The answer on its way, as far as it has come. */ asking: { id: string; soFar: string } | null }

/** As many characters as the server takes. */
export const SIDE_QUESTION_CHARS = 4_000;
const NO_ANSWER = "No answer came. Try again.";

const chats = new Map<string, SideChat>();
/** The rooms whose side chat stands beside the chat, so it is there again when the person comes back. */
const standing = new Set<string>();
const requests = new Map<string, AbortController>();
const listeners = new Set<() => void>();
const watch = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
const keep = (roomId: string, next: SideChat | null): void => {
	if (next) chats.set(roomId, next); else chats.delete(roomId);
	for (const tell of [...listeners]) tell();
};

const EMPTY: Omit<SideChat, "conversationId"> = { turns: [], draft: "", marked: "", asking: null };
const of = (roomId: string, conversationId: string): SideChat => {
	const chat = chats.get(roomId);
	return chat?.conversationId === conversationId ? chat : { conversationId, ...EMPTY };
};
export function useSideChat(roomId: string, conversationId: string): SideChat | null {
	const chat = useSyncExternalStore(watch, () => chats.get(roomId) ?? null);
	return chat?.conversationId === conversationId ? chat : null;
}

/** It is there still, in sight or not. */
export const sideIsKept = (roomId: string): boolean => chats.has(roomId);
export const sideStands = (roomId: string | undefined): boolean => roomId !== undefined && standing.has(roomId);
export function keepSideStanding(roomId: string, stands: boolean): void {
	if (stands) standing.add(roomId); else standing.delete(roomId);
}

/** The box as the person writes in it. `marked`: what the question is about, "" for nothing in particular. */
export function writeSide(roomId: string, conversationId: string, box: Partial<Pick<SideChat, "draft" | "marked">>): void {
	dropSideOfOthers(roomId, conversationId);
	keep(roomId, { ...of(roomId, conversationId), ...box });
}

/** A new chat began in the room: what was asked beside the one before it goes with that one. */
export function dropSideOfOthers(roomId: string, conversationId: string): void {
	const chat = chats.get(roomId);
	if (chat && chat.conversationId !== conversationId) {
		requests.get(roomId)?.abort();
		keep(roomId, null);
	}
}

/** Closed: nothing of it is left, and an answer on its way is not waited for. */
export function dropSide(roomId: string): void {
	requests.get(roomId)?.abort();
	requests.delete(roomId);
	keepSideStanding(roomId, false);
	keep(roomId, null);
}

/** Ends the answer on its way. What came of it stays. */
export const stopSide = (roomId: string): void => { requests.get(roomId)?.abort(); };

/** How many this page asked: with the time their ids. A phone over plain http has no `crypto.randomUUID`. */
let begun = 0;

/** Asks what stands in the box, or `again` a question no answer came to. `writing`: what the room is writing in the chat now. */
export async function askSide(roomId: string, conversationId: string, writing: string, again?: SideTurn): Promise<void> {
	const chat = of(roomId, conversationId), question = (again?.question ?? chat.draft).trim();
	if (!question || chat.asking) return;
	const marked = again ? again.marked : chat.marked, id = again?.id ?? `side-${Date.now().toString(36)}-${(begun += 1)}`;
	const before = chat.turns.filter((turn) => turn.id !== id);
	const request = new AbortController();
	requests.set(roomId, request);
	keep(roomId, { ...chat, turns: [...before, { id, question, marked }], asking: { id, soFar: "" }, ...(again ? {} : { draft: "", marked: "" }) });
	/** Null once this question's chat was closed, or another one began. */
	const now = (): SideChat | null => { const held = chats.get(roomId); return held?.asking?.id === id && requests.get(roomId) === request ? held : null; };
	const end = (how: Pick<SideTurn, "answer" | "failed">): void => {
		const held = now();
		if (!held) return;
		requests.delete(roomId);
		keep(roomId, { ...held, asking: null, turns: held.turns.map((turn) => (turn.id === id ? { id, question, marked, ...how } : turn)) });
	};
	try {
		const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(roomId)}/side`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ conversationId, question, marked, writing, earlier: before.filter((turn) => turn.answer).map(({ question: asked, marked: about, answer }) => ({ question: asked, marked: about, answer })) }),
			signal: request.signal,
		});
		const last = await readAnswer(res, (soFar) => { const held = now(); if (held) keep(roomId, { ...held, asking: { id, soFar } }); });
		end(last?.ok && last.answer ? { answer: last.answer } : { failed: last?.message || NO_ANSWER });
	} catch {
		const soFar = now()?.asking?.soFar;
		end(request.signal.aborted ? (soFar ? { answer: soFar } : { failed: "Stopped." }) : { failed: NO_ANSWER });
	}
}

interface Said { soFar?: string; ok?: boolean; answer?: string; message?: string }
/** The answer comes line by line, all of it so far in each; a refusal is one line. */
async function readAnswer(res: Response, onSoFar: (soFar: string) => void): Promise<Said | null> {
	const reader = res.body!.getReader(), decoder = new TextDecoder();
	let left = "", last: Said | null = null;
	for (;;) {
		const { done, value } = await reader.read();
		left += decoder.decode(value, { stream: !done });
		const lines = left.split("\n");
		left = done ? "" : lines.pop()!;
		for (const line of lines) {
			if (!line.trim()) continue;
			const said = JSON.parse(line) as Said;
			if (said.soFar !== undefined) onSoFar(said.soFar); else last = said;
		}
		if (done) return last;
	}
}
