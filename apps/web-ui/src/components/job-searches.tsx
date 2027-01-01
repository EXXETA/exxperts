import { SEARCHES_KEPT } from "../../../web-server/src/room-jobs/job-view";
import type { RoomJob } from "../room-jobs";

/** What a job searched the web for, as it was sent: exxperts' own record, folded away under what the AI wrote. */
export function JobSearches({ job }: { job: RoomJob }) {
	if (!job.searches) return null;
	const engines = [...new Set(job.searches.map(({ by }) => by))];
	const count = job.searches.length;
	return (
		<details className="job-how job-searches">
			<summary>{count === 1 ? "1 web search" : `${count < SEARCHES_KEPT ? "" : "The newest "}${count} web searches`}</summary>
			{engines.map((engine) => (
				<div key={engine}>
					<p>{`Sent to ${engine}, word for word:`}</p>
					<ul>{job.searches!.filter(({ by }) => by === engine).map(({ query }) => <li key={query}>{query}</li>)}</ul>
				</div>
			))}
		</details>
	);
}
