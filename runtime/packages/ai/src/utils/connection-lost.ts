import type { AssistantMessage } from "../types.js";
import { parseJsonWithRepair } from "./json-parse.js";

/**
 * What an answer its connection cut off fails with, so no call of it runs. The
 * session's retry knows "connection lost" and asks again.
 */
export const CONNECTION_LOST = "Connection lost before the answer ended.";

/** What Google's and AWS's clients say when the connection closed inside an event. */
const CLOSED_INSIDE_EVENT = ["Incomplete JSON segment at the end", "Truncated event message received."];

/** A client's error, as a lost connection when that is what it says. */
export function namingLostConnection(message: string): string {
	return CLOSED_INSIDE_EVENT.includes(message) ? CONNECTION_LOST : message;
}

/**
 * Whether the answer stops inside a call's arguments. Some gateways never say
 * how a good answer ended, so there only this tells that it was cut off. Text
 * that needs its escapes repaired is whole.
 */
export function stopsInsideCall(content: AssistantMessage["content"]): boolean {
	return (content as (AssistantMessage["content"][number] & { partialArgs?: string })[]).some((block) => {
		if (block.partialArgs === undefined) return false;
		try {
			parseJsonWithRepair(block.partialArgs);
			return false;
		} catch {
			return true;
		}
	});
}
