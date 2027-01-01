import { useContext, useEffect, useState, type ReactNode } from "react";
import type { FilePlace } from "../../../web-server/src/file-place";
import { OpenRoomFile } from "../everyday-apps/mail-files";
import { knownRemoteClientContext, showsComputerOnlyControls } from "../remote-client-context";
import { withParts } from "../words-with-parts";

/* WHERE AN ANSWER'S FACT STANDS IN A FILE: a few quiet words behind it, "page 4". A press opens the file beside the
   chat there, with the words marked (place-in-file.tsx). The server has found those words in the file before the answer
   held its place (answer-places.ts).
   It is drawn the same from the room's first picture on, before the room's files are known, so nothing in the chat moves
   once they are. That a file has gone is said when the place is pressed. */

export function AnswerPlace({ place, children }: { place: FilePlace; children: ReactNode }) {
	const files = useContext(OpenRoomFile);
	const [gone, setGone] = useState(false);
	// Pressed before the room's files are known: it opens as soon as they are.
	const [waits, setWaits] = useState(false);
	const name = place.file.split(/[\\/]/).at(-1)!;
	// A room's folders open at the computer alone: elsewhere the place is said, without a way to it.
	const context = knownRemoteClientContext();
	const opens = !place.folder || (files ? files.onOpenFolderFile !== undefined : context !== null && showsComputerOnlyControls(context));
	const open = () => {
		if (place.folder) files?.onOpenFolderFile?.(place.file, false, place).catch(() => setGone(true));
		else if (!files?.existingNames) setWaits(true);
		else if (!files.existingNames.has(place.file)) setGone(true);
		else files.onOpen(place.file, undefined, place);
	};
	useEffect(() => {
		if (!waits || !files?.existingNames) return;
		setWaits(false);
		open();
	}, [waits, files?.existingNames]);
	if (!opens || gone) return <span className="answer-place" title={gone ? `${name} is no longer there` : name}>{gone ? withParts("{place}, file is gone", { place: children }) : children}</span>;
	return (
		<button type="button" className="answer-place" title={`${name}: “${place.words.join(" … ")}”`} aria-label={`Open ${name}, ${textOf(children)}`} onClick={open}>
			{children}
		</button>
	);
}

const textOf = (children: ReactNode): string => (Array.isArray(children) ? children.map(textOf).join("") : typeof children === "string" || typeof children === "number" ? String(children) : "");
