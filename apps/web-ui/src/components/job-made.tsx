import { useContext } from "react";
import { appRouteHash } from "../app-route";
import { OpenRoomFile } from "../everyday-apps/mail-files";
import { jobActive, type RoomJob } from "../room-jobs";
import { ChangesLine } from "./changes-line";
import { type AnswerFile, MadeFiles, toldTogether } from "./made-files";

/* THE FILES A JOB MADE OR CHANGED, over its report: with commands (web-server room-jobs/job-hand-over.ts), or written into
   the room's folder as in the chat. Nobody saw the commands work, as they would there, so that is said once beside them. */

const DOCUMENT = /\.(?:md|markdown|txt|html?|docx?|odt|rtf|pdf)$/i;
/** Whether the report itself is a file of the person's: what stands on the card is then only what the job says of it. */
export const reportIsFile = (job: Pick<RoomJob, "made">): boolean => (job.made ?? []).some((file) => !file.earlier && file.wrote !== "changed" && DOCUMENT.test(file.path));

export function JobMade({ job, inRoom }: { job: RoomJob; /** It stands in the job's own room, where a file opens beside the chat. */ inRoom: boolean }) {
	const access = useContext(OpenRoomFile);
	if (jobActive(job)) return null;
	const made = [...job.made ?? []].reverse(), lost = job.notHandedOver ?? [];
	const files = made.map(({ path, earlier, wrote, roomFile }): AnswerFile => ({ path, created: wrote !== "changed", ...(roomFile ? { roomFile } : {}), ...(earlier ? { what: "Before your change" } : {}) }));
	const told = toldTogether(files, job.fileSteps ?? []), here = inRoom && access ? access : undefined;
	const now = made.filter((file) => !file.earlier && !file.wrote).length;
	return (
		<>
			{made.length > 0 && (
				<div className="job-made" role="group" aria-label="Files it made">
					{told.cards.length > 0 && <MadeFiles files={told.cards} access={here} />}
					{told.line && <ChangesLine steps={job.fileSteps!} access={here} />}
					{(now > 0 || !inRoom) && <p>
						{now > 0 && `Nobody watched while ${now === 1 ? "this was" : "these were"} made, so look ${now === 1 ? "it" : "them"} over before you use ${now === 1 ? "it" : "them"}. `}
						{!inRoom && <a href={appRouteHash({ screen: "room", agentId: job.roomId })}>Go to the room to open {made.length === 1 ? "it" : "them"}</a>}
					</p>}
				</div>
			)}
			{lost.length > 0 && <p className="job-problem">{lost.map((name) => `“${name}”`).join(", ")} couldn't be put into the room's folder. Ask for {lost.length === 1 ? "it" : "them"} again.</p>}
		</>
	);
}
