// Says "Ask me first" to each job's question about all its pages (room-jobs/job-pages.ts), for the smokes of what a job asks
// for after that: its pages by their addresses. The question itself is job-pages-smoke.ts's.
import type { RoomJobView } from "../src/room-jobs/job-view.js";
import { authedFetch } from "./smoke-server-process.js";

export function askMeFirst(base: string): void {
	const answer = async () => {
		const { jobs = [] } = await (await authedFetch(`${base}/api/room-jobs`)).json() as { jobs?: RoomJobView[] };
		await Promise.all(jobs.filter((job) => job.card?.kind === "pages").map((job) => authedFetch(`${base}/api/persistent-agents/${job.roomId}/jobs/${job.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ do: "card", card: job.card!.id, answer: { notNow: true } }) })));
	};
	const again = () => void answer().catch(() => {}).finally(() => setTimeout(again, 60).unref());
	again();
}
