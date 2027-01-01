import { createContext, lazy, type ReactNode, Suspense, useContext, useEffect, useState } from "react";
import type { ChangedLines, FileStep, MadeFile } from "../../../web-server/src/room-folder-shapes";
import { changedFiles, fileStepOf, hasChangesLine } from "../answer-changes";
import { filesNeverMade } from "../nothing-opened";
import { picturesHandedOver } from "../pictures-handed-over";
import { lastName, stepOutcome } from "../step-lines";
import type { ChatItem } from "../types";
import { onFolderFilesChanged } from "../folder-changes";
import { whenForgotten } from "./kept-state";
import { fileDownloadUrl } from "./asset-viewer-footer";
import { fileActs, FileActs } from "./file-acts";
import { humanSize } from "./file-line";
import { fileExtension, FileThumb, type PeekSource } from "./file-peek";
import { useSharedServer } from "./file-previews/file-view";
import { isWebPage } from "./file-previews/web-page-name";
import { FigureSwitch } from "./figure-tools";
import { PictureMade } from "./picture-made";
import { linesSaid } from "./file-versions";
import { downloadFolderFile, FILE_NOT_OPENED_LINE, findFolderFiles, type FolderFileShown, folderFileUrl, LOCAL_ACTION, takeAction } from "./folder-files";
import type { MessageAttachmentAccess } from "./Message";
import { ExpandIcon } from "./icons";
import { plural, t } from "../words";

/** A file under an answer. `roomFile`: one of the room's own files, which opens in the viewer, not from its folder. */
export interface AnswerFile extends MadeFile {
	roomFile?: string;
	/** The version its first change in this answer left, where there were more: the card tells them as one. */
	firstChange?: string;
	/** What is said of it in place of New. */
	what?: string;
	/** A later answer of this chat made or changed it again: that one shows it. */
	later?: boolean;
}

/** More than these fold behind a button. */
const SHOWN_AT_FIRST = 8;

/** What a step made or changed, as the server noted it: a command's list, or the one file a file tool wrote. */
function filesOf(item: ChatItem): AnswerFile[] {
	if (item.kind !== "tool" || item.status !== "done" || !item.details || typeof item.details !== "object") return [];
	const { madeFiles, path, created, roomFile, change } = item.details as { madeFiles?: MadeFile[]; path?: string; created?: boolean; roomFile?: string; change?: MadeFile["change"] };
	// A picture made in the chat stands under its step already (made-pictures.tsx).
	if (Array.isArray(madeFiles)) return (madeFiles as Array<AnswerFile & { picture?: unknown }>).filter((file) => !file.picture);
	if ((item.name !== "write" && item.name !== "edit") || typeof path !== "string" || !path) return [];
	return [{ path, created: created === true, ...(roomFile ? { roomFile } : {}), ...(change ? { change } : {}) }];
}

/** What stands under an answer of its files: a card for each it made or changed, and where they don't say it all one line for all (changes-line.tsx), with cards then for the new ones alone. */
export interface UnderAnswers { cards: ReadonlyMap<string, readonly AnswerFile[]>; changes: ReadonlyMap<string, readonly FileStep[]> }

/** The cards of these files, and whether the line stands: one that was moved or thrown away again has no card. */
export function toldTogether(cards: readonly AnswerFile[], steps: readonly FileStep[]): { cards: readonly AnswerFile[]; line: boolean } {
	if (steps.length === 0) return { cards, line: false };
	const stepped = new Set(steps.flatMap((step) => step.files.map((file) => file.path))), files = changedFiles(steps), now = new Map(files.map((file) => [file.path, file.did]));
	const here = cards.filter((file) => !stepped.has(file.path) || (now.has(file.path) && now.get(file.path) !== "deleted"));
	// A script or another file a command made, which isn't among the documents it is asked for, is told by a card too where it is all the answer made.
	const [only] = files;
	if (files.length === 1 && only.did === "new" && here.length === 0) here.push({ path: only.path, created: true });
	// Two cards don't tell the change: "New" of a file that was deleted and written anew, and one with no way back, as of a file over 10 MB, which has no versions.
	const line = files.length > 0 && hasChangesLine(files, new Set(here.filter((file) => (file.created ? now.get(file.path) === "new" : file.change !== undefined)).map((file) => file.path)));
	return { cards: line ? here.filter((file) => !stepped.has(file.path) || now.get(file.path) === "new") : here, line };
}

/** What each answer did to files, by the id of the part it stands under: the one that carries the answer's Copy. */
export function filesUnderAnswers(items: readonly ChatItem[], answerEnds: ReadonlyMap<string, unknown>): UnderAnswers {
	const cards = new Map<string, readonly AnswerFile[]>(), changes = new Map<string, readonly FileStep[]>();
	let made = new Map<string, AnswerFile>(), steps: FileStep[] = [];
	const pages = new Map<string, string>();
	for (const item of items) {
		if (item.kind === "user" && !item.steered) { made = new Map(); steps = []; }
		// A file it made and then changed is still new.
		for (const file of filesOf(item)) {
			const before = made.get(file.path), first = before?.firstChange ?? before?.change?.version;
			made.set(file.path, { ...file, created: file.created || before?.created === true, ...(first && file.change ? { firstChange: first } : {}) });
		}
		const step = fileStepOf(item);
		if (step) steps = [...steps, step];
		if ((made.size === 0 && steps.length === 0) || !answerEnds.has(item.id)) continue;
		const told = toldTogether([...made.values()], steps);
		if (told.cards.length) cards.set(item.id, told.cards);
		if (told.line) changes.set(item.id, steps);
		// A web page runs under the newest answer that has a card for it, and nowhere twice.
		for (const { path } of told.cards) {
			if (!isWebPage(fileExtension(path))) continue;
			const before = pages.get(path);
			if (before && before !== item.id) cards.set(before, cards.get(before)!.map((file) => (file.path === path ? { ...file, later: true } : file)));
			pages.set(path, item.id);
		}
		// Told once: after a message the room took while it answered, only what came since is told.
		made = new Map();
		steps = [];
	}
	return { cards, changes };
}

/** A file the answer ended without having saved. `there`: one by that name stood in the way. `why`: the reason, as the step's own card says it. `never`: no step tried to. */
export interface NotSaved { name: string; tool: "write" | "edit"; there: boolean; why?: string; never?: true }

const FILE_IN_THE_WAY = /already exists in (?:selected workspace|this room's files)/;

/**
 * What each answer tried to save and didn't, by the id of the part it stands under: the room's words may still say that it
 * did. Not one it saved with a later try, nor one a person said no to: they know.
 */
export function filesNotSaved(items: readonly ChatItem[], answerEnds: ReadonlyMap<string, unknown>): ReadonlyMap<string, readonly NotSaved[]> {
	const under = new Map<string, readonly NotSaved[]>();
	let failed = new Map<string, NotSaved>();
	for (const item of items) {
		if (item.kind === "user" && !item.steered) failed = new Map();
		for (const made of filesOf(item)) {
			failed.delete(lastName(made.path));
			// The same words under another name are saved.
			for (const [name, one] of failed) if (one.there) failed.delete(name);
		}
		if (item.kind === "tool" && item.status === "error" && (item.name === "write" || item.name === "edit")) {
			const result = typeof item.result === "string" ? item.result : "", path = (item.args as { path?: unknown } | undefined)?.path;
			const outcome = stepOutcome(result, { name: item.name, ...(item.details && typeof item.details === "object" ? { details: item.details } : {}) });
			const there = FILE_IN_THE_WAY.test(result);
			if (typeof path === "string" && lastName(path) && (there || !outcome?.refused)) failed.set(lastName(path), { name: lastName(path), tool: item.name, there, ...(!there && outcome ? { why: outcome.line } : {}) });
		}
		if (failed.size && answerEnds.has(item.id)) under.set(item.id, [...failed.values()]);
	}
	for (const [id, name] of filesNeverMade(items, answerEnds)) if (!under.has(id)) under.set(id, [{ name, tool: "write", there: false, never: true, why: "This file was never made." }]);
	return under;
}

/** Sends the person's words in the room on screen, apart from what stands in its box; null while it takes none. */
export const SayInRoom = createContext<((words: string) => void) | null>(null);

/** What an answer didn't save, under it, louder than a step's own line. `newest`: nothing was said since, so the person can say here what to do instead. */
export function NotSavedFiles({ files, newest }: { files: readonly NotSaved[]; newest: boolean }) {
	const say = useContext(SayInRoom);
	return (
		<div className="not-saved-files">
			{files.map((file) => (
				<div key={file.name} className="not-saved-file" role="group" aria-label={`Not saved: ${file.name}`}>
					<p><strong>{file.tool === "edit" ? `Not changed: ${file.name}` : `Not saved: ${file.name}`}</strong> {file.there ? "A file with this name is already there, and it stays as it was." : file.why}</p>
					{file.never && newest && say && <button type="button" className="rs-btn rs-btn-sm" onClick={() => say(`Make the file ${file.name} now.`)}>Make it now</button>}
					{file.there && newest && files.length === 1 && say && (
						<div className="not-saved-ways">
							<button type="button" className="rs-btn rs-btn-sm" onClick={() => say("Replace the file that is already there with the new one.")}>Replace it</button>
							<button type="button" className="rs-btn rs-btn-sm" onClick={() => say("Keep the file that is already there, and save the new one beside it under another name.")}>Save as a second file</button>
						</div>
					)}
				</div>
			))}
		</div>
	);
}

/** What a card says of its file's change before the lines themselves are read: one taken away beside one added is that line changed. */
export const linesOf = ({ added, removed }: ChangedLines): string => {
	const changed = Math.min(added, removed);
	return linesSaid({ changed, added: added - changed, removed: removed - changed });
};

/** A file of the room's folder as it lies there now: null while it is looked for, "gone" when it was moved or deleted since, "unknown" where nobody can look. */
type Found = FolderFileShown | "gone" | "unknown" | null;

/** What was found last, for the same cards drawn again: they say it at once, and look again. */
const foundLast = new Map<string, ReadonlyMap<string, FolderFileShown | "unknown">>();
whenForgotten(() => foundLast.clear());

/** Looks once for all the files of an answer, when its cards come into view, and again when the page changed one. */
function useFound(roomId: string | undefined, files: readonly AnswerFile[], looks: boolean): { ref: (element: HTMLElement | null) => void; found: (file: AnswerFile) => Found } {
	const [element, setElement] = useState<HTMLElement | null>(null);
	const [onScreen, setOnScreen] = useState(false);
	const [again, setAgain] = useState(0);
	const key = `${roomId}\n${files.map((file) => `${file.path}#${file.change?.version ?? ""}`).join("\n")}`;
	const [now, setNow] = useState<{ key: string; read: ReadonlyMap<string, FolderFileShown | "unknown"> | "unknown" } | null>(null);
	const read = now?.key === key ? now.read : foundLast.get(key) ?? null;
	const paths = files.filter((file) => !file.roomFile).map((file) => file.path);
	const wanted = looks && roomId && paths.length > 0;
	useEffect(() => {
		if (!wanted || !element || onScreen) return;
		const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) setOnScreen(true); }, { rootMargin: "300px" });
		observer.observe(element);
		return () => observer.disconnect();
	}, [wanted, element, onScreen]);
	useEffect(() => onFolderFilesChanged((changed) => { if (changed === roomId) setAgain((n) => n + 1); }), [roomId]);
	useEffect(() => {
		if (!wanted || !onScreen) return;
		let left = false;
		findFolderFiles(roomId, paths).catch(() => "unknown" as const).then((read) => {
			// A read that failed says nothing new: what was found last stands.
			const whole = read !== "unknown" && ![...read.values()].includes("unknown");
			if (whole) foundLast.set(key, read);
			if (!left) setNow({ key, read: whole ? read : foundLast.get(key) ?? read });
		});
		return () => { left = true; };
	}, [wanted, onScreen, roomId, key, again]);
	return { ref: setElement, found: (file) => (!wanted || read === "unknown" ? "unknown" : read ? read.get(file.path) ?? "gone" : null) };
}

/** Past this many files a web page among them has its card, as the others do. */
const PAGE_BESIDE = 2;
type PageProps = { source: PeekSource; title: string; view: "page" | "code"; onApart: () => void };
/** In place of a web page whose own code couldn't be fetched: it keeps its card. */
function NoPage({ onApart }: PageProps): ReactNode {
	useEffect(onApart, []);
	return null;
}
/** Fetched with the first web page of a chat. */
const PageInChat = lazy(() => import("./page-in-chat").then((module) => ({ default: module.PageInChat }), () => ({ default: NoPage })));
/** A page longer than this is no part of a chat: it stays a card. */
const PAGE_IN_CHAT_BYTES = 3_000_000;
/** So does a picture larger than this. */
const PICTURE_IN_CHAT_BYTES = 15_000_000;

function MadeCard({ file, runs, asPicture = false, found, access, onNotOpened }: { file: AnswerFile; /** A web page may run here. */ runs: boolean; /** It stands as the picture it is, not as a card. */ asPicture?: boolean; found: Found; access?: MessageAttachmentAccess; onNotOpened: (failed: boolean) => void }) {
	const sharedServer = useSharedServer();
	const [apart, setApart] = useState(false), [unseen, setUnseen] = useState(false), [view, setView] = useState<"page" | "code">("page");
	const name = lastName(file.path), { roomFile } = file;
	const lies = found && typeof found === "object" ? found : null;
	const url = roomFile ? access?.fileUrl?.(roomFile) : undefined;
	const listed = roomFile ? access?.listed?.get(roomFile) : undefined;
	const gone = roomFile ? access?.existingNames?.has(roomFile) === false : found === "gone";
	const changed = !file.created && file.change !== undefined && lies !== null;
	// A web page runs right here. Not on a shared server, which runs none, and not one that needs the files beside it.
	const bytes = lies?.bytes ?? listed?.bytes;
	const asPage = runs && !apart && !gone && !file.later && isWebPage(fileExtension(name)) && sharedServer === false && (url || lies || found === null) && (bytes ?? 0) <= PAGE_IN_CHAT_BYTES;
	const openFolderFile = access?.onOpenFolderFile;
	const open = gone ? undefined
		: roomFile ? access && (() => access.onOpen(roomFile))
		: openFolderFile && (() => { onNotOpened(false); return openFolderFile(file.path, false).catch(() => onNotOpened(true)); });
	const source: PeekSource | undefined = gone ? undefined
		: url ? { name, url, save: listed ? `${listed.mtimeMs}#${listed.bytes}` : "" }
		: lies ? { name, url: folderFileUrl(lies.roomId, lies.path), headers: LOCAL_ACTION, save: `${lies.changedMs}#${lies.bytes}` }
		: undefined;
	const act = (action: "open" | "show") => () => { onNotOpened(false); takeAction(lies!.roomId, lies!.path, action).catch(() => onNotOpened(true)); };
	const acts = fileActs({
		...(lies?.system ? { opens: lies.opens, onOpen: act("open"), showIn: lies.system === "windows" ? "Explorer" : "Finder", onShow: act("show") } : lies ? { onDownload: () => { onNotOpened(false); downloadFolderFile(lies.roomId, lies.path).catch(() => onNotOpened(true)); } } : {}),
		...(url && !gone ? { downloadUrl: fileDownloadUrl(url) } : {}),
	});
	const lines = file.change?.lines && !file.firstChange ? linesOf(file.change.lines) : "";
	// The room may work in another folder since: then the file is where it was, and only the room isn't.
	const what = gone ? (roomFile ? "Moved or deleted since" : "No longer in the room's folder") : file.created ? [file.what ?? "New", bytes === undefined ? "" : humanSize(bytes)].filter(Boolean).join(" · ") : changed && lines ? lines : "Changed";
	if (asPicture && !unseen && !gone && (source || found === null) && (bytes ?? 0) <= PICTURE_IN_CHAT_BYTES) return <PictureMade source={source} open={open} acts={acts} onUnseen={() => setUnseen(true)} />;
	if (asPage) return (
		<div className="made-card is-page">
			<Suspense fallback={<div className="page-in-chat" />}>{source ? <PageInChat source={source} title={name} view={view} onApart={() => setApart(true)} /> : <div className="page-in-chat" />}</Suspense>
			<div className="made-page-foot">
				<button type="button" className="made-file" title={open ? `Open ${name}` : undefined} disabled={!open} onClick={open}>
					<span className="made-file-foot">
						<FileThumb name={name} />
						<span className="made-file-words">
							<span className="made-file-name">{name}</span>
							<span className="made-file-what">{what}</span>
						</span>
					</span>
				</button>
				<FigureSwitch options={[{ value: "page", word: t("Page") }, { value: "code", word: t("Code") }]} value={view} onChange={setView} />
				<FileActs acts={[...(open && access?.onOpenLarge ? [{ label: t("Open large"), icon: <ExpandIcon size={15} />, onPick: () => access.onOpenLarge!(open) }] : []), ...acts]} name={name} />
			</div>
		</div>
	);
	return (
		<div className={`made-card${gone ? " is-gone" : ""}`}>
			<button type="button" className="made-file" title={open ? `Open ${name}` : undefined} disabled={!open} onClick={open}>
				<span className="made-file-foot">
					<FileThumb name={name} />
					<span className="made-file-words">
						<span className="made-file-name">{name}</span>
						<span className="made-file-what">{what}</span>
					</span>
				</span>
			</button>
			<FileActs acts={acts} name={name} />
		</div>
	);
}

/** The files an answer made or changed, one small card each, the same for every kind: what it is, and what to do with it. A click opens the file beside the chat, and what changed in it is one press further, under its name. */
export function MadeFiles({ files, access, words }: { files: readonly AnswerFile[]; access?: MessageAttachmentAccess; /** The answer they stand under. */ words?: string }) {
	const [all, setAll] = useState(false);
	const [notOpened, setNotOpened] = useState(false);
	const shown = all || files.length <= SHOWN_AT_FIRST + 1 ? files : files.slice(0, SHOWN_AT_FIRST);
	const pictures = words === undefined ? [] : picturesHandedOver(files, words).filter((file) => shown.includes(file));
	const { ref, found } = useFound(access?.roomId, shown, access?.onOpenFolderFile !== undefined);
	return (
		<div className="made-files" ref={ref}>
			{pictures.length > 0 && <div className="made-pictures">{pictures.map((file) => <MadeCard key={file.path} file={file} runs={false} asPicture found={found(file)} access={access} onNotOpened={setNotOpened} />)}</div>}
			{shown.filter((file) => !pictures.includes(file)).map((file) => <MadeCard key={file.path} file={file} runs={files.length <= PAGE_BESIDE} found={found(file)} access={access} onNotOpened={setNotOpened} />)}
			{shown.length < files.length && <button type="button" className="rs-btn made-files-more" onClick={() => setAll(true)}>{plural(files.length - shown.length, "{n} more|{n} more")}</button>}
			{notOpened && <p className="made-files-line" role="alert">{FILE_NOT_OPENED_LINE}</p>}
		</div>
	);
}
