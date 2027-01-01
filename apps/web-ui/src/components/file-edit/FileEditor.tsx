import { useEffect, useRef, useState } from "react";
import type { EditText } from "../../../../web-server/src/room-folder-shapes";
import { openFilesChanged, openForWriting } from "../../files-first";
import { copyPlainText } from "../../answer-copy";
import { useEscapeKey } from "../use-escape-key";
import type { EditPlace } from "./edit-place";
import { DraftLine } from "./draft-line";
import { draftStart, type FileDraft } from "./file-draft";
import { FileSaver, type SaveState } from "./file-saver";
import { askedToLeave, mayLeave } from "./may-leave";
import type { LeftFile } from "./use-file-edit";
import { type WritingAs, type WritingHandle, WritingPage } from "./WritingPage";

/**
 * A file open for writing, where the panel showed it: the same page in the same place, with the tools in the line under
 * the head, saved when the person says so. It loads with the first press on Edit.
 */

export interface FileEditorProps {
	place: EditPlace;
	name: string;
	now: EditText;
	/** What the person wrote before and didn't save. */
	draft: FileDraft | null;
	as: WritingAs;
	byRoom: boolean;
	/** How far down the file was read. */
	top: number;
	/** The head's Done asks the editor to end; it does once all is saved or let go. */
	bindEnd: (end: () => void) => void;
	onLeave: (left: LeftFile) => void;
}

export default function FileEditor({ place, name, now, draft, as, top, byRoom, bindEnd, onLeave }: FileEditorProps) {
	const saver = useRef<FileSaver | null>(null);
	const page = useRef<WritingHandle | null>(null);
	const [saving, setSaving] = useState<SaveState>({ state: "saved" });

	const bind = (handle: WritingHandle) => {
		page.current = handle;
		const saves = saver.current = new FileSaver({ place, start: draftStart(now, draft), draft, read: handle.read, show: handle.show, onState: setSaving, onlyAsked: true });
		saves.begin(now);
		const closed = openForWriting({ key: place.key, name, state: () => saves.state, unsaved: () => saves.asksFirst, saving: () => saves.goes, save: onSave, keep: async () => { saves.keepNow(); await saves.settled(); }, mayLeave: () => askedToLeave(mayGo(), saves, leave) });
		const pageGoes = () => saves.pageGoes();
		const hidden = () => { if (document.visibilityState === "hidden") saves.keepNow(); };
		window.addEventListener("pagehide", pageGoes);
		document.addEventListener("visibilitychange", hidden);
		return () => {
			page.current = null;
			window.removeEventListener("pagehide", pageGoes);
			document.removeEventListener("visibilitychange", hidden);
			saves.leave();
			// What it still held is saved behind it, and a message waits for that too.
			void saves.settled().then(closed);
		};
	};

	// Words that stand only on this page would go with it: the browser asks first. Not in the desktop app, where nothing would ask and its window would stay.
	const loose = (saving.state === "late" || saving.state === "refused" || saving.state === "unsaved") && saving.loose;
	useEffect(openFilesChanged, [saving]);
	useEffect(() => {
		if (!loose || navigator.userAgent.includes("ExxpertsDesktop")) return;
		const asks = (event: BeforeUnloadEvent) => event.preventDefault();
		window.addEventListener("beforeunload", asks);
		return () => window.removeEventListener("beforeunload", asks);
	}, [loose]);
	/** The words of the last time stand in the editor: said until the person writes on. */
	const [back, setBack] = useState(draft !== null);

	const [copied, setCopied] = useState(false);
	const copy = async (text: string) => { setCopied(await copyPlainText(text)); };
	const copyMine = () => copy(page.current!.read());

	const mayGo = async () => !saver.current || await mayLeave(name, saver.current);
	const leave = () => {
		if (!page.current) return;
		const saves = saver.current!;
		onLeave({ text: saves.asksFirst || draft?.base === null ? null : saves.text, top: page.current.top() });
	};
	const end = async () => { if (await mayGo()) leave(); };
	const discard = () => { saver.current!.letGo(); leave(); };
	useEffect(() => bindEnd(() => void end()), []);
	useEscapeKey(() => void end());

	const text = draft?.text ?? now.text, onTyped = () => { setBack(false); saver.current!.touched(); };
	const onSave = async () => { await saver.current?.save(); };
	const lines = (
		<>
			<DraftLine at={back ? draft!.at : null} state={saving.state} onDiscard={discard} />
			{saving.state === "refused" && !saving.loose && <p className="file-edit-line" role="alert">{saving.line} Your text is kept here.</p>}
			{loose && (
				<div className="file-edit-ask" role="group" aria-label="Not saved">
					<p role="alert">{saving.state === "unsaved" ? "This browser has no room to keep what you haven't saved, so it stands only on this page. Save it before you close the page." : `${saving.state === "refused" ? saving.line : "The app can't be reached right now."} This browser has no room to keep your text, so it stands only on this page. Leave the page open, or copy the text to a safe place.`}</p>
					<div><button type="button" className="rs-btn rs-btn-sm" onClick={() => void copyMine()}>{copied ? "Copied" : "Copy my text"}</button></div>
				</div>
			)}
			{saving.state === "saved" && saving.noWayBack && <p className="file-edit-line">Saved. What the file had before couldn't be kept as an earlier version.</p>}
			{saving.state === "asks" && (
				<div className="file-edit-ask" role="group" aria-label="Two changes in the same place">
					<p role="alert">{saving.onlyHere ? "Your text couldn't be kept among the file's earlier versions. Copy it first if you may still need it." : saving.theirsGoes ? "The other text couldn't be kept among the file's earlier versions. If you keep yours, it is gone. Copy it first if you may still need it." : byRoom ? "The room changed the same lines of this file. Which text should it have? The other one stays among its earlier versions." : "This file was changed meanwhile, by the room or somewhere else, in the same lines. Which text should it have? The other one stays among its earlier versions."}</p>
					<div>
						{saving.onlyHere && <button type="button" className="rs-btn rs-btn-sm" onClick={() => void copyMine()}>{copied ? "Copied" : "Copy my text"}</button>}
						{saving.theirsGoes && <button type="button" className="rs-btn rs-btn-sm" onClick={() => void copy(saving.theirs.text)}>{copied ? "Copied" : "Copy the other text"}</button>}
						<button type="button" className="rs-btn rs-btn-sm" onClick={() => saver.current!.choose("theirs")}>Take the other</button>
						<button type="button" className="rs-btn rs-btn-sm rs-btn-primary" onClick={() => saver.current!.choose("mine")}>{saving.theirsGoes ? "Keep mine anyway" : "Keep mine"}</button>
					</div>
				</div>
			)}
		</>
	);
	return (
		<WritingPage text={text} as={as} name={name} top={top} end={null} onTyped={onTyped} onSave={onSave} bind={bind}>
			{lines}
		</WritingPage>
	);
}
