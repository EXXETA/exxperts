import { createContext, useContext, useState } from "react";
import { fileSize, type ShownPart } from "../../../web-server/src/everyday-apps/call-shown";
import { FILE_NOT_OPENED_LINE } from "../components/folder-files";
import { CloseIcon, FileGlyph } from "../components/icons";
import type { MessageAttachmentAccess } from "../components/Message";
import { said } from "../words";

/** How a file of the open room opens beside its chat. None where no room is open, as on All rooms. */
export const OpenRoomFile = createContext<MessageAttachmentAccess | null>(null);

/** The file beside the chat was opened from a question, to look before the yes. */
let openedFromCard = false;
/** Escape while a file opened from a question stands beside it: closes that file, so looking first never costs the question. False when there is none. */
export function closeFileOfCard(access: MessageAttachmentAccess | null): boolean {
	if (!openedFromCard) return false;
	openedFromCard = access?.onCloseFile?.() === true;
	return openedFromCard;
}

/** The files that go with a mail, each by its name and where it is. A click shows the file, so a yes is to what is in it too. */
export function MailFiles({ part, onLeaveOut }: { part: Extract<ShownPart, { kind: "files" }>; /** Takes a file off the mail; none where it can't be changed. */ onLeaveOut?: (shown: string) => void }) {
	const access = useContext(OpenRoomFile);
	const [notOpened, setNotOpened] = useState(false);
	return (
		<section aria-label={said(part.label)}>
			<p className="ask-line everyday-call-label"><span>{said(part.label)}</span></p>
			<div className="everyday-files">
				{part.files.map(({ name, shown, place, size }) => {
					const folderFile = access?.onOpenFolderFile;
					const open = place === "files" ? access && (() => { openedFromCard = true; access.onOpen(name); }) : folderFile && (() => { openedFromCard = true; setNotOpened(false); folderFile(shown).catch(() => setNotOpened(true)); });
					return (
						<span key={`${place} ${shown}`} className={`everyday-file${onLeaveOut ? " can-go" : ""}`}>
							<button type="button" className="made-file" title={open ? `Open ${name}` : undefined} disabled={!open} onClick={open ?? undefined}>
								<FileGlyph name={name} />
								<bdi className="made-file-name">{shown}</bdi>
								<span className="made-file-what">{fileSize(size)}</span>
							</button>
							{onLeaveOut && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm rs-btn-quiet" aria-label={`Leave out ${name}`} title="Leave this file out" onClick={() => onLeaveOut(shown)}><CloseIcon size={14} /></button>}
						</span>
					);
				})}
			</div>
			{notOpened && <p className="made-files-line" role="alert">{FILE_NOT_OPENED_LINE}</p>}
		</section>
	);
}

/** The same while the person changes the mail's words. */
export function FilesOf({ parts, onLeaveOut }: { parts: readonly ShownPart[]; onLeaveOut?: (shown: string) => void }) {
	return <>{parts.map((part, at) => (part.kind === "files" ? <MailFiles key={at} part={part} onLeaveOut={onLeaveOut} /> : null))}</>;
}
