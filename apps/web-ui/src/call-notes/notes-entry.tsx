import { createContext, useContext, useEffect, useState } from "react";
import type { NotesMark } from "../../../web-server/src/call-notes/shapes";
import { copyAnswer } from "../answer-copy";
import { apiFetch } from "../api";
import { CopyIcon, useCopiedFlag } from "../components/CopyButton";
import { CheckIcon, CloseIcon, DownloadIcon, FileIcon, MailIcon, MessageIcon } from "../components/icons";
import { OpenRoomFile } from "../everyday-apps/mail-files";
import { callLength } from "../voice/call-line";
import { saveAs, textForWord } from "../word-download";
import { plural } from "../words";

/** What only the open room can do with saved notes, given by use-call-notes.tsx; without it, as on another person's screen, the card doesn't offer it. */
export const NotesWays = createContext<{ /** Puts words for a mail in the message box, unsent. */ mail(mark: NotesMark): void } | null>(null);

/** A file that was just saved may not be in the room's list yet. */
const LISTED_AFTER_MS = 2500;

/** The words without Markdown's marks, for a program that would show them. */
export const withoutMarks = (text: string): string => text.replace(/^#{1,6} /gm, "").replace(/\*\*(.+?)\*\*/g, "$1").replace(/^(\s*)\\(?=[#>*+-]|\d+[.)])/gm, "$1").replace(/^(\d+)\\(?=[.)])/gm, "$1");

/** One of the two files a recording leaves: a press opens it, and beside it are the ways to take it along. */
function NotesFile({ name, label, icon }: { name: string; label: string; icon: React.ReactNode }) {
	const files = useContext(OpenRoomFile), url = files?.fileUrl?.(name);
	const missing = files?.existingNames?.has(name) === false;
	const [gone, setGone] = useState(false), [problem, setProblem] = useState(""), [copied, markCopied] = useCopiedFlag();
	useEffect(() => {
		if (!missing) { setGone(false); return; }
		const timer = window.setTimeout(() => setGone(true), LISTED_AFTER_MS);
		return () => window.clearTimeout(timer);
	}, [missing]);
	const take = (how: (text: string) => Promise<void> | void) => {
		setProblem("");
		apiFetch(url!).then(async (answer) => {
			if (!answer.ok) throw new Error();
			await how(await answer.text());
		}).catch(() => setProblem("That didn't work. Try again."));
	};
	const base = name.replace(/\.md$/i, "");
	return (
		<li>
			<button type="button" className="notes-card-open" title={`Open ${base}`} disabled={!files || gone} onClick={() => files!.onOpen(name)}>
				{icon}
				<span>{label}</span>
				{(gone || problem) && <span className="notes-card-quiet" role="status">{gone ? "Moved or deleted since" : problem}</span>}
			</button>
			{url && !gone && (
				<span className="notes-card-acts" role="group" aria-label={`Take along: ${label}`}>
					<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" title="Download as a Word file" onClick={() => take((text) => textForWord(text, base))}><DownloadIcon size={14} />Word</button>
					<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" title="Download as a text file" onClick={() => take((text) => saveAs(new Blob([withoutMarks(text)], { type: "text/plain;charset=utf-8" }), `${base}.txt`))}><DownloadIcon size={14} />Text</button>
					<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" title={copied ? "Copied" : "Copy"} aria-label={copied ? "Copied" : `Copy: ${label}`} onClick={() => take((text) => copyAnswer(text).then(markCopied))}>{copied ? <CheckIcon size={14} /> : <CopyIcon />}</button>
				</span>
			)}
		</li>
	);
}

/** Saved notes, where the person sees at once what there is of them: in the chat, and on the message box while no chat has begun. */
export function NotesCard({ mark, onClose }: { mark: NotesMark; onClose?: () => void }) {
	const ways = useContext(NotesWays);
	const facts = [mark.from === "call" ? "Call" : "Recording", callLength(mark.seconds), ...(mark.remembered > 0 ? [plural(mark.remembered, "{n} remembered|{n} remembered")] : []), "saved in Files"];
	return (
		<section className="notes-card" aria-label={`Notes: ${mark.title || "without a title"}`}>
			<header>
				<div>
					<h3>{mark.title || "Notes from a recording"}</h3>
					<p>{facts.join(" · ")}</p>
				</div>
				{ways && <button type="button" className="rs-btn rs-btn-sm" title="Puts a request for it in the message box" onClick={() => ways.mail(mark)}><MailIcon size={14} />Draft a mail</button>}
				{onClose && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label="Close" title="Close" onClick={onClose}><CloseIcon size={14} /></button>}
			</header>
			<ul>
				<NotesFile name={mark.file} label="Notes" icon={<FileIcon size={16} />} />
				{mark.words && <NotesFile name={mark.words} label="What was said" icon={<MessageIcon size={16} />} />}
			</ul>
		</section>
	);
}

/** The same as an entry of the chat. */
export const NotesEntry = ({ mark }: { mark: NotesMark }) => <div className="call-entry"><NotesCard mark={mark} /></div>;
