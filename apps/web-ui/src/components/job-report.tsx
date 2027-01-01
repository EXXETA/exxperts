import { type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { copyAnswer } from "../answer-copy";
import { OpenRoomFile } from "../everyday-apps/mail-files";
import { openReport } from "../open-report";
import { reportChanges } from "../report-changes";
import { fileToBase64, roomFilesChanged, uploadRoomFile } from "../room-files-api";
import { doWithJob, jobActive, type RoomJob } from "../room-jobs";
import { useRoomReadOnly } from "../room-read-only";
import { CopyIcon, useCopiedFlag } from "./CopyButton";
import { CheckIcon, ExpandIcon, SaveIcon } from "./icons";
import { reportIsFile } from "./job-made";
import { MarkdownRenderer } from "./Markdown";

/** The change last asked for, with the report as it was before it. */
const lastChange = (job: Pick<RoomJob, "said">) => [...(job.said ?? [])].reverse().find((said) => said.before !== undefined);

/** Whether the change last asked for left the report as it was: nothing to be shown as done. */
export const leftAsItWas = (job: RoomJob): boolean => job.state === "done" && job.result !== undefined && lastChange(job)?.before === job.result;

export function CopyReport({ text }: { text: string }) {
	const [copied, markCopied] = useCopiedFlag();
	return <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet job-short" onClick={() => void copyAnswer(text).then(markCopied).catch(() => {})}>{copied ? <CheckIcon size={13} /> : <CopyIcon />}<span>{copied ? "Copied" : "Copy"}</span></button>;
}

/** Puts the report in the room's Files, where it stays as any other file does. */
export function useSaveReport(job: RoomJob): { label: string; off: boolean; saved: boolean; /** The file it is, once it is one. */ as?: string; /** What came of it, for a place whose button has gone by then. */ said: string | null; run: () => void } {
	const [state, setState] = useState<"ready" | "saving" | "saved" | "failed">("ready");
	const [name, setName] = useState<string>();
	const { result } = job;
	useEffect(() => { setState("ready"); setName(undefined); }, [result]);
	const save = async () => {
		setState("saving");
		try {
			const called = `${job.name.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "Report"}.md`;
			const file = await uploadRoomFile(job.roomId, called, await fileToBase64(new File([result ?? ""], called, { type: "text/markdown" })));
			setState("saved");
			setName(file.name);
			// Kept with the job, so it isn't offered again on another screen, and Files says that the room wrote it; the file is
			// there either way.
			await doWithJob(job, { do: "saved", name: file.name }).catch(() => {});
			roomFilesChanged();
		} catch {
			setState("failed");
		}
	};
	const saved = state === "saved" || job.savedAs !== undefined;
	return { label: saved ? "Saved in Files" : state === "failed" ? "Couldn't save, try again" : "Save to Files", off: saved || state === "saving", saved, as: job.savedAs ?? name, said: state === "saved" ? "Saved in Files" : state === "failed" ? "That couldn't be saved to Files. Try again." : null, run: () => void save() };
}

function SaveReport({ job }: { job: RoomJob }) {
	const { label, off, saved, as, run } = useSaveReport(job);
	const files = useContext(OpenRoomFile);
	if (as && files) return <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" title={`Show ${as}`} onClick={() => files.onOpen(as)}><CheckIcon size={13} />{label}</button>;
	// Off by its word, not `disabled`: that would take the keyboard away from the person who just pressed it.
	return <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" aria-disabled={off || undefined} onClick={off ? undefined : run}>{saved ? <CheckIcon size={13} /> : <SaveIcon size={13} />}{label}</button>;
}

/** As much as shows before Show all, as 43-room-jobs.css has it. */
const CLIP = 360;

/** The report with what was asked of it, and what that changed. `clip`: how much shows before Show all. */
export function Report({ job, clip }: { job: RoomJob; clip: boolean }) {
	const change = lastChange(job);
	const working = job.state === "working" || job.state === "waiting" || job.state === "needs_you";
	const [comparing, setComparing] = useState(false);
	const [whole, setWhole] = useState(false);
	const [longer, setLonger] = useState(false);
	const box = useRef<HTMLDivElement>(null);
	const { result = "" } = job;
	const changes = change && !working ? reportChanges(change.before!, result) : null;
	const compare = comparing && changes !== null && changes.length > 0;
	useLayoutEffect(() => {
		const at = box.current;
		if (!at || !clip) return;
		// A few lines more than fit are shown rather than folded away.
		const read = () => setLonger(at.scrollHeight > CLIP + 80);
		read();
		const watch = new ResizeObserver(read);
		watch.observe(at);
		if (at.firstElementChild) watch.observe(at.firstElementChild);
		return () => watch.disconnect();
	}, [clip, result, compare, whole]);
	const folded = clip && !whole && longer;
	// Tab goes on past what is folded away: a link or a table's button in there would pull its lines up and the report's
	// beginning out of the card, with no way back.
	useLayoutEffect(() => {
		const at = box.current;
		if (!at || !folded) return;
		const end = at.getBoundingClientRect().top + CLIP;
		const hidden = [...at.querySelectorAll<HTMLElement>("a[href], button, input, summary, [tabindex]")].filter((one) => one.getBoundingClientRect().bottom > end);
		const had = hidden.map((one) => one.getAttribute("tabindex"));
		for (const one of hidden) one.tabIndex = -1;
		return () => hidden.forEach((one, i) => { if (had[i] === null) one.removeAttribute("tabindex"); else one.setAttribute("tabindex", had[i]!); });
	}, [folded, result, compare]);
	return (
		<>
			{change && (
				<div className="job-asked">
					<p>{working ? "Changing it now: " : "You asked: "}<q>{change.words}</q></p>
					{changes && changes.length > 0 && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" aria-expanded={compare} onClick={() => setComparing(!comparing)}>{compare ? "Show the report" : "What changed"}</button>}
					{!working && changes?.length === 0 && <p className="job-unchanged">Nothing in the report changed. Try saying it in other words.</p>}
				</div>
			)}
			<div ref={box} className={`job-paper${working ? " is-old" : ""}`} data-longer={folded || undefined}>
				{compare
					? <ul className="job-changes">{changes.map((line, at) => <li key={at} className={`is-${line.is}`}>{line.is === "gone" ? <del>{line.text}</del> : line.is === "new" ? <ins>{line.text}</ins> : line.text}</li>)}</ul>
					: <div className="md assistant-markdown job-result"><MarkdownRenderer answer report>{result}</MarkdownRenderer></div>}
			</div>
			{clip && (longer || whole) && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet job-whole" aria-expanded={whole} onClick={() => setWhole(!whole)}>{whole ? "Show less" : "Show all"}</button>}
		</>
	);
}

/** What came of a job: the report, and what can be done with it. */
export function JobReport({ job, children }: { job: RoomJob; /** What else stands in its row of buttons. */ children?: ReactNode }) {
	const readOnly = useRoomReadOnly(), isFile = reportIsFile(job);
	return (
		<div className="job-report">
			<Report job={job} clip />
			<div className="job-actions">
				{children}
				<CopyReport text={job.result ?? ""} />
				{!readOnly && !isFile && !jobActive(job) && <SaveReport job={job} />}
				{!isFile && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet job-short" data-opens-report={job.id} onClick={() => openReport(job)}><ExpandIcon size={13} /><span>Open</span></button>}
			</div>
		</div>
	);
}
