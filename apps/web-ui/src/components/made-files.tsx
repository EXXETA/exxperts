import { useState } from "react";
import type { MadeFile } from "../../../web-server/src/room-folder-shapes";
import { lastName } from "../step-lines";
import type { ChatItem } from "../types";
import { FILE_NOT_OPENED_LINE } from "./folder-files";
import { FileGlyph } from "./icons";
import type { MessageAttachmentAccess } from "./Message";

/** A file under an answer. `roomFile`: one of the room's own files, which opens in the viewer, not from its folder. */
export interface AnswerFile extends MadeFile {
	roomFile?: string;
}

/** More than these fold behind a button. */
const SHOWN_AT_FIRST = 8;

/** What a step made or changed, as the server noted it: a command's list, or the one file a file tool wrote. */
function filesOf(item: ChatItem): AnswerFile[] {
	if (item.kind !== "tool" || item.status !== "done" || !item.details || typeof item.details !== "object") return [];
	const { madeFiles, path, created, roomFile } = item.details as { madeFiles?: MadeFile[]; path?: string; created?: boolean; roomFile?: string };
	if (Array.isArray(madeFiles)) return madeFiles;
	if ((item.name !== "write" && item.name !== "edit") || typeof path !== "string" || !path) return [];
	return [{ path, created: created === true, ...(roomFile ? { roomFile } : {}) }];
}

/** The files each answer made, by the id of the part they stand under: the one that carries the answer's Copy. */
export function filesUnderAnswers(items: readonly ChatItem[], answerEnds: ReadonlyMap<string, unknown>): ReadonlyMap<string, readonly AnswerFile[]> {
	const under = new Map<string, readonly AnswerFile[]>();
	let made = new Map<string, AnswerFile>();
	for (const item of items) {
		if (item.kind === "user" && !item.steered) made = new Map();
		// A file it made and then changed is still new.
		for (const file of filesOf(item)) made.set(file.path, { ...file, created: file.created || made.get(file.path)?.created === true });
		if (made.size && answerEnds.has(item.id)) under.set(item.id, [...made.values()]);
	}
	return under;
}

/** The files an answer made or changed, one card each; a click opens the file. */
export function MadeFiles({ files, access }: { files: readonly AnswerFile[]; access?: MessageAttachmentAccess }) {
	const [all, setAll] = useState(false);
	const [notOpened, setNotOpened] = useState(false);
	const opens = ({ path, roomFile }: AnswerFile): (() => void) | undefined => {
		if (roomFile) return access && access.existingNames?.has(roomFile) !== false ? () => access.onOpen(roomFile) : undefined;
		const openFolderFile = access?.onOpenFolderFile;
		return openFolderFile && (() => { setNotOpened(false); openFolderFile(path).catch(() => setNotOpened(true)); });
	};
	const shown = all || files.length <= SHOWN_AT_FIRST + 1 ? files : files.slice(0, SHOWN_AT_FIRST);
	return (
		<div className="made-files">
			{shown.map((file) => {
				const name = lastName(file.path);
				const open = opens(file);
				return (
					<button key={file.path} type="button" className="made-file" title={open ? `Open ${name}` : undefined} disabled={!open} onClick={open}>
						<FileGlyph name={name} />
						<span className="made-file-name">{name}</span>
						<span className="made-file-what">{file.created ? "New" : "Changed"}</span>
					</button>
				);
			})}
			{shown.length < files.length && <button type="button" className="made-file" onClick={() => setAll(true)}>{`${files.length - shown.length} more`}</button>}
			{notOpened && <p className="made-files-line" role="alert">{FILE_NOT_OPENED_LINE}</p>}
		</div>
	);
}
