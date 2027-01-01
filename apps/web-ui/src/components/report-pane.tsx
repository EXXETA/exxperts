import { COULDNT_MAKE_WORD, DOWNLOAD_FOR_WORD, textForWord } from "../word-download";
import { useContext, useEffect, useRef, useState } from "react";
import type { FoldersShown } from "../../../web-server/src/room-folder-shapes";
import { fetchJson } from "../api";
import { OpenRoomFile } from "../everyday-apps/mail-files";
import { useRemoteClientContext, showsComputerOnlyControls } from "../remote-client-context";
import { deleteJob, doWithJob, type RoomJob, useRoomJobs } from "../room-jobs";
import { useRoomReadOnly } from "../room-read-only";
import { LOCAL_ACTION, notOpenedLine } from "./folder-files";
import { BackArrowIcon, CloseIcon, DownloadIcon, ExpandIcon, FolderIcon, OpenInProgramIcon, SaveIcon, TrashIcon } from "./icons";
import { JobMade, reportIsFile } from "./job-made";
import { JobSearches } from "./job-searches";
import { CopyReport, Report, useSaveReport } from "./job-report";
import { reportOpener } from "../open-report";
import { reportPage } from "../report-page";
import { showWords } from "../show-words";
import { RoomMenu } from "./room-menu";
import { usePageMark } from "../page-marks";

const openReportFile = (job: RoomJob, action: "open" | "show") => fetchJson<{ ok: true }>(`/api/persistent-agents/${encodeURIComponent(job.roomId)}/jobs/${encodeURIComponent(job.id)}/report`, { method: "POST", headers: { "Content-Type": "application/json", "X-Exxperts-Local-Action": "open-file" }, body: JSON.stringify({ action }) });

/** The system whose programs open the report: only for the app at its own computer, and null where this computer opens none. */
function useOpensHere(roomId: string): FoldersShown["system"] {
	const here = showsComputerOnlyControls(useRemoteClientContext());
	const [system, setSystem] = useState<FoldersShown["system"]>(null);
	useEffect(() => {
		if (!here) return setSystem(null);
		let gone = false;
		fetchJson<FoldersShown>(`/api/persistent-agents/${encodeURIComponent(roomId)}/folder`, { headers: LOCAL_ACTION }).then((places) => { if (!gone) setSystem(places.system); }, () => {});
		return () => { gone = true; };
	}, [here, roomId]);
	return system;
}

/** A finished job's report beside the chat of its room, or over the whole of a phone's screen: a file's head, and the report under it. */
export function ReportPane({ jobId, words, backLabel, onBack, maximized, onToggleMaximize, onClose }: { jobId: string; /** Found in it, to be marked. */ words?: string; backLabel?: string; onBack?: () => void; maximized: boolean; onToggleMaximize: () => void; onClose: () => void }) {
	const jobs = useRoomJobs();
	const job = jobs?.jobs.find((each) => each.id === jobId);
	const gone = jobs !== null && !job?.result;
	// Deleted here or on another screen: there is nothing left to show.
	useEffect(() => { if (gone) onClose(); }, [gone]);
	return job?.result ? <Shown job={job} find={words} backLabel={backLabel} onBack={onBack} maximized={maximized} onToggleMaximize={onToggleMaximize} onClose={onClose} /> : <aside className="artifact-viewer" aria-label="Report" aria-busy="true" />;
}

function Shown({ job, find, backLabel, onBack, maximized, onToggleMaximize, onClose }: { job: RoomJob; find?: string; backLabel?: string; onBack?: () => void; maximized: boolean; onToggleMaximize: () => void; onClose: () => void }) {
	const readOnly = useRoomReadOnly();
	const system = useOpensHere(job.roomId);
	const [failed, setFailed] = useState<string | null>(null);
	const save = useSaveReport(job), saved = save.as, files = useContext(OpenRoomFile);
	const words = useRef<HTMLDivElement>(null);
	const markRef = usePageMark("file");
	const finder = system === "windows" ? "Explorer" : "Finder";
	// On screen is read, also where the pane covers the chat and the job's line in it never comes into view.
	const unread = !job.seen && !readOnly;
	useEffect(() => { if (unread) void doWithJob(job, { do: "seen" }).catch(() => {}); }, [job.id, unread]);
	// The keyboard goes with what was opened, to the part of it that scrolls, and back to what opened it when that is still there.
	useEffect(() => {
		const from = reportOpener();
		const scrolls = words.current;
		// Put there by us, the keys need no ring around the whole report: it comes once the person moves with them.
		scrolls?.setAttribute("data-opened", "");
		const moves = (event: KeyboardEvent) => { if (event.key === "Tab") scrolls?.removeAttribute("data-opened"); };
		document.addEventListener("keydown", moves);
		scrolls?.focus({ preventScroll: true });
		// Once the chat is drawn again: in a narrow window the report covered it, and what is hidden takes no keys.
		return () => { document.removeEventListener("keydown", moves); requestAnimationFrame(() => { if (from instanceof HTMLElement && from.isConnected && document.activeElement === document.body) from.focus({ preventScroll: true }); }); };
	}, [job.id]);
	useEffect(() => { if (find && words.current) showWords(words.current, words.current, find); }, [job.id, find]);
	const take = (action: "open" | "show") => {
		setFailed(null);
		openReportFile(job, action).catch(() => setFailed(notOpenedLine(action, finder)));
	};
	const inBrowser = () => {
		setFailed(null);
		const drawn = words.current?.querySelector(".job-result");
		if (drawn) window.open(reportPage(job.name, drawn), "_blank", "noopener");
	};
	return (
		<aside ref={markRef} className={`artifact-viewer report-pane${maximized ? " artifact-viewer-maximized" : ""}`} aria-label={`Report: ${job.name}`}>
			<header className="artifact-viewer-head">
				{onBack && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm artifact-viewer-back" onClick={onBack} aria-label={backLabel} title={backLabel}><BackArrowIcon /></button>}
				<div className="artifact-viewer-provenance"><div className="artifact-viewer-template" title={job.name}>{job.name}</div></div>
				<div className="artifact-viewer-head-right">
					<div className="artifact-viewer-actions">
						<CopyReport text={job.result ?? ""} />
						<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" aria-label={system ? undefined : "Open in a new tab"} title={system ? "Open in its own app" : "Open in a new tab"} onClick={system ? () => take("open") : inBrowser}><OpenInProgramIcon size={14} /><span>Open</span></button>
						<RoomMenu label="More for this report" items={[
							...(system ? [{ label: `Show in ${finder}`, icon: <FolderIcon />, onPick: () => take("show") }, { label: "Open in a new tab", icon: <OpenInProgramIcon size={16} />, onPick: inBrowser }] : []),
							...(readOnly || (!saved && reportIsFile(job)) ? [] : [saved && files ? { label: "Show in Files", icon: <FolderIcon />, onPick: () => files.onOpen(saved) } : { label: save.label, icon: <SaveIcon size={16} />, disabled: save.off, onPick: save.run }]),
							{ label: DOWNLOAD_FOR_WORD, icon: <DownloadIcon size={16} />, onPick: () => { setFailed(null); textForWord(job.result ?? "", job.name).catch(() => setFailed(COULDNT_MAKE_WORD)); } },
							...(readOnly ? [] : [{ label: "Delete report", icon: <TrashIcon />, danger: true, onPick: () => { setFailed(null); deleteJob(job).catch(() => setFailed("The report couldn't be deleted. Try again.")); } }]),
						]} />
						<button type="button" className="artifact-viewer-icon" onClick={onToggleMaximize} aria-pressed={maximized} aria-label={maximized ? "Restore panel size" : "Maximize panel"} title={maximized ? "Restore panel size" : "Maximize panel"}><ExpandIcon back={maximized} /></button>
						<button type="button" className="rs-btn rs-btn-icon rs-btn-sm artifact-viewer-close" onClick={onClose} aria-label="Close the report" title="Close"><CloseIcon size={16} /></button>
					</div>
				</div>
			</header>
			{(failed || save.said) && <p className="report-pane-said" role={failed ? "alert" : "status"}>{failed ?? save.said}</p>}
			<div ref={words} className="job-page-words" tabIndex={0} role="group" aria-label={job.name}><JobMade job={job} inRoom /><Report job={job} clip={false} /><JobSearches job={job} /></div>
		</aside>
	);
}
