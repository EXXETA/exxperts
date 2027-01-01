/** A long job's side of asking once for all pages (../ask-for-pages.ts): its yes holds until the job is done, its no for as long as the job is there. */
import type { ToolDefinition } from "@exxeta/exxperts-runtime";
import { askForPagesTool, type AskQuestions, type PagesHolder } from "../ask-for-pages.js";
import { ASK_TO_OPEN_TOOL_NAME } from "../persistent-room-tool-policy.js";
import { coversSite, readAlsoAllowed } from "../room-box/also-allowed.js";
import { judgeWebAddress } from "../room-web-reader.js";
import { notAllowed, refusedSites } from "./job-sites.js";
import { openForJob, running, sitesOpenFor } from "./jobs-running.js";
import { changeRoomJob, readRoomJob } from "./jobs-store.js";

/** What a job reads in place of its first single question about a page, so that it asks for all of them together. */
export const ASK_FOR_ALL_FIRST = `Not opened yet: this page needs the person's yes. Work out every page the whole job needs from sites like this one, then ask for all of them in one ${ASK_TO_OPEN_TOOL_NAME} call, this one included, and open them after it.`;

/** `free`: pages open without a question, as in a room on Auto. `mayOpen`: asks once whether they may (job-pages.ts). */
export function createAskToOpenTool(input: { roomId: string; jobId: string; questions: AskQuestions; free(): boolean; mayOpen(): Promise<boolean>; carries: PagesHolder["carries"] }): ToolDefinition<any, any> {
	const { roomId, jobId, questions, free, mayOpen, carries } = input;
	const judge: PagesHolder["judge"] = (address, branch) => {
		const given = readRoomJob(roomId, jobId)?.given;
		const verdict = judgeWebAddress(address, branch, [...readAlsoAllowed(roomId).sites, ...(given?.sites ?? []), ...sitesOpenFor(jobId)], "last");
		return verdict.kind === "card" && given?.addresses.includes(address) ? { kind: "free", by: "address" } : verdict;
	};
	const tool = askForPagesTool("Ask the person once for all the web pages this job needs. Pages the person named and search results open without asking; for any other site, work out the pages first thing, while the person is likely still there, and list them all here, in one call before the first fetch_url, instead of one question for each. Their yes opens those sites for the whole job. Then read the pages with fetch_url.", {
		roomId,
		questions,
		free,
		carries,
		called: () => { const run = running.get(jobId); if (run) run.askedForAll = true; },
		judge,
		refused: (page) => coversSite(refusedSites(readRoomJob(roomId, jobId) ?? {}), page),
		open: (pages) => openForJob(jobId, pages),
		refuse: (pages) => void changeRoomJob(roomId, jobId, (now) => notAllowed(now, pages)),
	});
	return {
		...tool,
		execute: async (id, params, signal, onUpdate, ctx) => {
			const branch = ctx?.sessionManager?.getBranch?.() ?? [];
			if (!free() && (params as { addresses: string[] }).addresses.some((address) => judge(address.trim(), branch as Parameters<typeof judge>[1]).kind === "card")) await mayOpen();
			return tool.execute(id, params, signal, onUpdate, ctx);
		},
	};
}
