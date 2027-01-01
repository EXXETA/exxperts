import { useEffect, useState } from "react";
import { FILE_KIND_NAMES, FILE_KINDS, type FileKind, folderName, readFileWanted, wordsIn } from "../../../web-server/src/folder-waits/folder-wait-offer";
import { FolderIcon } from "../components/icons";
import { type Choice, Pick } from "../components/pick";
import { chooseSystemFolder, NO_FOLDER_WINDOW_CODES } from "../persistent-room-workspace-api";
import { isMacPlatform } from "../platform";
import { type FolderTrouble, lookAtFolder, usualFolders, wantedSaid } from "./folder-wait-store";
import { said } from "../words";

/* WHICH FOLDER AND WHICH FILES: the New task window and the one of a task that is there choose them the same way. */

export interface FolderFields { folder: string; kind: FileKind; /** As typed, with commas between them. */ words: string; /** With the files that are there already. */ start: boolean }
export const newFolderFields = (now: Partial<FolderFields> = {}): FolderFields => ({ folder: "", kind: "any", words: "", start: false, ...now });
/** What a task takes from them. */
export const askOf = ({ folder, kind, words }: FolderFields) => ({ folder, kind, words: wordsIn(words) });

const KINDS: readonly Choice<FileKind>[] = FILE_KIND_NAMES.map((kind) => ({ value: kind, label: said(FILE_KINDS[kind].many) }));
const CHOOSE = "\u0000choose";
/** More than this at once is no start anybody means. */
const MOST_AT_START = 50;
const ONCE_HERE = "The room gets a copy, your file stays where it is. Runs while your computer is awake and exxperts is open.";

/** What stands in the way of watching a folder, in a sentence that says what to do. */
export function folderTroubleLine(trouble: FolderTrouble, folder: string): string {
	const name = folderName(folder);
	if (trouble === "gone") return `${name} isn't there now. Files count again once it is back.`;
	if (trouble === "refused") return `${name} holds the computer's or the app's own files, so no room watches it. Choose a folder inside it.`;
	return isMacPlatform() ? `Your Mac doesn't let exxperts open ${name}. Allow it in the Mac's System Settings, under Privacy & Security, Files and Folders.` : `This computer doesn't let exxperts open ${name}. Choose another folder, or allow it there.`;
}

export function FolderWaitFields({ roomId, now, onChange, made, needed }: { roomId: string; now: FolderFields; onChange: (next: Partial<FolderFields>) => void; /** The task is there already: only what comes next counts. */ made: boolean; /** Save was pressed without a folder. */ needed: boolean }) {
	const [usual, setUsual] = useState<string[]>([]);
	const [typing, setTyping] = useState(false), [choosing, setChoosing] = useState(false);
	const [look, setLook] = useState<{ of: string; there?: number; trouble?: FolderTrouble } | null>(null);
	const [again, setAgain] = useState(0);
	useEffect(() => { usualFolders().then(({ folders }) => setUsual(folders), () => undefined); }, []);
	const { folder, kind, words } = now, of = JSON.stringify([folder, kind, words]);
	const wanted = readFileWanted({ kind, words: wordsIn(words) });
	const lookedHere = look !== null && JSON.parse(look.of)[0] === folder, trouble = lookedHere ? look.trouble : undefined;
	// The first look is what makes a Mac ask: it comes with the person's own choice, and the line beside it says so.
	useEffect(() => {
		if (!folder) return;
		const stop = new AbortController();
		const timer = window.setTimeout(() => {
			if (!("problem" in wanted)) lookAtFolder(roomId, folder, wanted, stop.signal).then((found) => setLook({ of, ...("trouble" in found ? { trouble: found.trouble } : { there: found.there }) }), () => undefined);
		}, lookedHere ? 300 : 0);
		return () => { window.clearTimeout(timer); stop.abort(); };
	}, [of, again, roomId]);
	// Allowed in the computer's settings meanwhile, it goes on by itself.
	useEffect(() => {
		if (!trouble) return;
		const back = () => setAgain((count) => count + 1);
		window.addEventListener("focus", back);
		return () => window.removeEventListener("focus", back);
	}, [trouble]);
	const choose = async () => {
		setChoosing(true);
		try {
			const chosen = await chooseSystemFolder("watch");
			if (chosen.path) onChange({ folder: chosen.path, start: false });
		} catch (error) {
			if (NO_FOLDER_WINDOW_CODES.has(String((error as { code?: unknown }).code))) setTyping(true);
		} finally {
			setChoosing(false);
		}
	};
	const folders = [...new Set([...usual, ...(folder && !typing ? [folder] : [])])];
	const choices: Choice<string>[] = [...folders.map((one) => ({ value: one, label: folderName(one), mark: <FolderIcon size={15} /> })), { value: CHOOSE, label: "Choose a folder…", apart: folders.length > 0 }];
	const looked = look?.of === of ? look : null, there = looked?.there ?? 0;
	const mayAsk = folder && !typing && !lookedHere && isMacPlatform() && /^(?:Downloads|Desktop|Documents)$/.test(folderName(folder));
	return (
		<>
			<div className="sched-field is-line">
				<span>Folder</span>
				<div>
					<div className="sched-row" title={folder || undefined}>
						{typing ? <input className="sched-input" type="text" aria-label="Folder" value={folder} autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="The folder's whole path" onChange={(event) => onChange({ folder: event.target.value, start: false })} />
							: <Pick label="Folder" value={folder || null} choices={choices} empty="Choose a folder" disabled={choosing} onPick={(next) => { if (next === CHOOSE) void choose(); else onChange({ folder: next, start: false }); }} />}
					</div>
					{needed && !folder && <span className="settings-needed-line">Choose a folder.</span>}
					{mayAsk && <p className="sched-hint" role="status">Your Mac may ask whether exxperts may open {folderName(folder)}. Choose Allow.</p>}
					{trouble && <p className="sched-hint is-bad" role="alert">{folderTroubleLine(trouble, folder)}</p>}
				</div>
			</div>
			<div className="sched-field is-line">
				<span>Files</span>
				<div><div className="sched-row is-files">
					<Pick label="Which files" value={kind} choices={KINDS} onPick={(next) => onChange({ kind: next, start: false })} />
					<input className="sched-input" type="text" aria-label="Words in the name" value={words} maxLength={400} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="Any name, or a word" onChange={(event) => onChange({ words: event.target.value, start: false })} />
				</div>
				<p className="sched-hint">{!("problem" in wanted) && wanted.words.length > 0 && `${wantedSaid(wanted)}. `}{ONCE_HERE}</p></div>
			</div>
			{!made && there > 0 && (there > MOST_AT_START ? <p className="sched-hint is-under">{`The ${there} that are there now are left alone.`}</p> : (
				<div className="sched-switches"><label><span>{there === 1 ? "Start with the one that is there now" : `Start with the ${there} that are there now`}</span><input type="checkbox" role="switch" className="workspaces-tool-switch" checked={now.start} onChange={() => onChange({ start: !now.start })} /></label></div>
			))}
		</>
	);
}
