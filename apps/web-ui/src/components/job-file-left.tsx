import { useContext, useState } from "react";
import { NOT_SO } from "../../../web-server/src/said-done-items";
import { namesNoAddress } from "../../../web-server/src/names-no-address";
import { appRouteHash } from "../app-route";
import { doWithJob, type RoomJob } from "../room-jobs";
import { COULDNT_MAKE_WORD, textForWord } from "../word-download";
import { SayInRoom } from "./made-files";
import { said, t } from "../words";

/* THE FILE A JOB WAS ASKED FOR AND DIDN'T MAKE (web-server room-jobs/job-file.ts): said on its card in place of a plain
   "Done", with the press that makes it. Of a report this page makes a Word file itself; any other the room makes in its chat. */

/** What a done job still leaves open: something its report calls sent or booked, a file nobody made yet, or one that couldn't be put into the room's folder. */
export function fileLeftWords({ fileLeft, noFile, notDone, notHandedOver: lost = [] }: RoomJob): string | undefined {
	if (notDone) return said(NOT_SO[notDone]);
	if (fileLeft) return `${fileLeft} file not made yet`;
	if (noFile) return "File not made yet";
	return lost.length > 0 ? `${lost.length === 1 ? `“${lost[0]}”` : `${lost.length} files`} not saved` : undefined;
}

export function JobFileLeft({ job, inChat }: { job: RoomJob; /** It stands in the room's chat, which takes the person's words. */ inChat: boolean }) {
	const say = useContext(SayInRoom);
	const [failed, setFailed] = useState(false);
	const kind = job.fileLeft;
	if (!kind && !job.noFile) return null;
	const pressed = () => void doWithJob(job, { do: "file" }).catch(() => {});
	// Sent as the person's own message, where an address opens without asking. The AI named the job, so a name with one stays out.
	const label = kind ? `Make the ${kind} file` : "Make the file";
	return (
		<div className="job-file-left" role="group" aria-label={kind ? t("{kind} file", { kind }) : "File"}>
			<p>{!kind ? "The report says that a file was made, but there is none. The room can make it from this report." : kind === "Word" ? "You asked for a Word file. It is made from this report." : `You asked for ${kind === "Excel" ? "an Excel" : `a ${kind}`} file. The job didn't make one, but the room can, from this report.`}</p>
			{kind === "Word" ? <button type="button" className="rs-btn rs-btn-sm rs-btn-primary" onClick={() => { setFailed(false); textForWord(job.result ?? "", job.name).then(pressed, () => setFailed(true)); }}>{label}</button>
				: inChat ? <button type="button" className="rs-btn rs-btn-sm rs-btn-primary" disabled={!say} title={say ? undefined : "Once the room has answered"} onClick={() => { say?.(namesNoAddress(job.name) ? `${label} from the result of the job “${job.name}”.` : `${label} from the job's result.`); pressed(); }}>{label}</button>
				: <a className="rs-btn rs-btn-sm" href={appRouteHash({ screen: "room", agentId: job.roomId })}>Go to the room</a>}
			{failed && <p className="job-problem" role="alert">{COULDNT_MAKE_WORD}</p>}
		</div>
	);
}

/** Over a report that says something was sent or booked, where the job did no such thing. */
export function JobNotDone({ job }: { job: RoomJob }) {
	return job.notDone ? <p className="job-problem" role="status">{t("The report says that it was done, but no step of this job did it. Ask the room to do it, or do it yourself.")}</p> : null;
}
