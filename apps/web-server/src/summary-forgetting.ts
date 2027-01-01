// The summary of a chat's earlier part, without what the person had the room forget.
//
// A room's summary written before the ask holds the matter still, and each shortening carries it on: the ask itself may
// stand in a part set aside long ago, where neither the summary's writer nor the room reads it. So each shortening takes
// it out by code, with the same words the room's search leaves out (recall-forgotten.ts).

import type { SessionEntry } from "@exxeta/exxperts-runtime";
import { loadRoomCorpus } from "./memory-search-sources.js";
import { forgottenIn, summaryWithoutForgotten } from "./recall-forgotten.js";
import { isSharedServer } from "./server-hooks.js";

/** `branch`: the chat's entries as they stand, whose own asks no earlier part holds yet. A room that can't be searched keeps its summary. */
export function summaryForgetting(agentId: string, summary: string, branch: readonly SessionEntry[], runtimeCwd: string): string {
	if (isSharedServer() || !summary.trim()) return summary;
	try {
		const { docs, forgotten } = loadRoomCorpus(agentId, { runtimeCwd });
		const here = forgottenIn(branch.flatMap((entry) => (entry.type === "message" ? [entry.message] : [])));
		return summaryWithoutForgotten(summary, [...forgotten, ...here], docs.filter((doc) => doc.source === "note").map((doc) => doc.text), docs);
	} catch {
		return summary;
	}
}
