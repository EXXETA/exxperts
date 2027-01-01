import { createContext, type ReactNode, useContext, useState } from "react";
import { OpenRoomFile } from "../everyday-apps/mail-files";
import { type FileInLink, meantByLink } from "../file-in-link";
import { onlyLooksHere } from "../remote-client-context";
import { t } from "../words";
import { withParts } from "../words-with-parts";
import type { AnswerFile } from "./made-files";

/* A FILE AN ANSWER LINKS TO: some AIs end with a link to what they made, at an address of another app's machine
   (file-in-link.ts). Where the answer made a file of that name, or the room has one, a press opens that beside the chat.
   Otherwise the link's words stand as words: never a link to nowhere. */

/** What the answer around it made. */
export const AnswerFiles = createContext<readonly AnswerFile[] | undefined>(undefined);

export function AnswerFileLink({ link, children, otherwise }: { link: FileInLink; children: ReactNode; /** What stands there while no such file is known. */ otherwise: ReactNode }) {
	const made = useContext(AnswerFiles), files = useContext(OpenRoomFile);
	const [gone, setGone] = useState(false);
	const path = meantByLink(link, (made ?? []).map((file) => file.path), files?.inLinkedRoom);
	const own = path === null ? undefined : made!.find((file) => file.path === path)!;
	// One of the room's own files opens in the viewer, one in its folder at the computer alone. A whole path of this
	// computer isn't a file of the room that only shares its name.
	const elsewhere = !link.nowhere && /^(?:\/|[a-z]:\/)/i.test(link.path);
	const roomFile = own ? own.roomFile : elsewhere ? null : meantByLink(link, files?.existingNames ?? [], files?.inLinkedRoom);
	const inFolder = own && !own.roomFile ? files?.onOpenFolderFile : undefined;
	const there = roomFile ? files?.existingNames?.has(roomFile) !== false : inFolder !== undefined;
	if (!files || !there || gone || onlyLooksHere()) return <>{gone ? <span>{withParts("{place}, file is gone", { place: children })}</span> : otherwise}</>;
	const open = () => {
		if (roomFile) files.onOpen(roomFile);
		else inFolder!(own!.path).catch(() => setGone(true));
	};
	return <a role="link" tabIndex={0} title={t("Open {name}", { name: link.name })} onClick={(event) => { event.preventDefault(); open(); }} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); open(); } }}>{children}</a>;
}
