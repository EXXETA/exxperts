import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";

/**
 * What the chat's last answered request began with, as a hash (its instructions and tools), and when a request that
 * began another way last had old results swapped. Without it a room opened again took its start for a new one, swapped
 * them in a warm cache, and sent them whole again with the next message: the chat was written again for nothing.
 *
 * File: <room>/runtime/chat-calls/<conversation id>.start.json. One that is missing or can't be read: not known.
 */
export interface SentStart {
	start: string;
	swappedAt?: number;
}

export const sentStartFile = (roomDir: string, conversationId: string): string => path.join(roomDir, "runtime", "chat-calls", `${conversationId}.start.json`);

export function readSentStart(file: string): SentStart | undefined {
	try {
		const { start, swappedAt } = JSON.parse(fs.readFileSync(file, "utf-8")) as Partial<SentStart>;
		return typeof start === "string" ? { start, ...(typeof swappedAt === "number" ? { swappedAt } : {}) } : undefined;
	} catch {
		return undefined;
	}
}

/** Best effort: one that isn't written costs what it did before there was one. */
export function writeSentStart(file: string, sent: SentStart): void {
	try {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		writeFileAtomic(file, `${JSON.stringify(sent)}\n`);
	} catch {}
}
