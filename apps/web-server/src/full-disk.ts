import fs from "node:fs";
import { productAppStateRoot } from "../../../pi-package/product-state-paths.js";
import { DISK_FULL_CODE } from "./held-message-limits.js";
import { isSharedServer } from "./server-hooks.js";

// Whether the disk the app's data lies on is full, and what a person is told then. A program meets it as a failed write
// anywhere, in the words of the call that failed; what helps the person is to know that it is the disk.

/** Less than this left, and a save of any size may have failed for it. */
const FULL_BYTES = 256 * 1024;
/** Less than this left, and an answer may not find room: a chat is written whole beside its old copy at every message. */
const MESSAGE_BYTES = 4 * 1024 * 1024;

const freeBytes = (): number => {
	try {
		const disk = fs.statfsSync(productAppStateRoot());
		return disk.bavail * disk.bsize;
	} catch {
		// A file system that can't say never stops anything.
		return Number.POSITIVE_INFINITY;
	}
};

/** `sent`: the size of what was to be saved, which a disk with a little room left may still not have taken. */
export const diskIsFull = (sent = 0): boolean => freeBytes() < FULL_BYTES + sent;
export const noRoomForMessage = (): boolean => freeBytes() < MESSAGE_BYTES;

/** A write the disk had no room for, or the person's share of it. */
export const isDiskFullError = (error: unknown): boolean => ["ENOSPC", "EDQUOT"].includes((error as NodeJS.ErrnoException | undefined)?.code ?? "");

const words = (own: string, shared: string) => (): string => (isSharedServer() ? `The server's disk is full, so ${shared}. Tell whoever runs it.` : `This computer's disk is full, so ${own}`);

export const notSavedWords = words("this wasn't saved. Make some room and try again.", "this wasn't saved");
export const messageNotSentWords = words("your message wasn't sent. Make some room and send it again.", "your message wasn't sent");
export const answerNotKeptWords = words("this answer isn't saved yet. Make some room, and it is saved by itself. Copy it first if you close exxperts.", "this answer isn't saved yet");
export const roomNotOpenedWords = words("this room can't open. Make some room and open it again.", "this room can't open");

/** The refusal of a message there is no room to keep, by its id: its words stay with the person. */
export const messageNotSentFrame = (id: unknown) => ({ type: "error" as const, code: DISK_FULL_CODE, message: messageNotSentWords(), ...(typeof id === "string" ? { id } : {}) });
