/**
 * An address an AI gave a file it made, as other apps have them: `sandbox:/mnt/data/Offer.docx`, `attachment:Offer.docx`,
 * or the bare name. The page finds the file by what it is called (components/answer-file.tsx). Pure.
 */
import { ROOM_FILES_PREFIX } from "../../web-server/src/shared-room-label";

// Folders of the machine other apps give an AI. No room's file lies there.
const NOWHERE = /^(?:(?:sandbox|attachment|artifact|computer):|(?:file:\/\/)?\/(?:mnt\/(?:data|user-data|outputs)|workspace|home\/(?:oai|sandbox))\/)/i;

export interface FileInLink {
	/** Where it says the file is, with plain slashes. */
	path: string;
	name: string;
	/** Its address is of no computer here: shown, it would only send somebody looking. */
	nowhere: boolean;
}

/** The file a link's address means, or null for one that names none. */
export function fileInLink(address: string): FileInLink | null {
	const nowhere = NOWHERE.test(address);
	if (!nowhere && (/^(?:[a-z][a-z0-9+.-]+:|\/\/|#)/i.test(address) && !/^file:/i.test(address))) return null;
	let path = address.replace(/^(?:sandbox|attachment|artifact|computer|file):(?:\/\/)?/i, "").replace(/[?#].*$/, "");
	try { path = decodeURIComponent(path); } catch { /* A lone % is part of the name. */ }
	path = path.replace(/\\/g, "/").replace(/^\/(?=[a-z]:\/)/i, "").replace(/^(?:\.\/)+/, "");
	const name = path.split("/").at(-1)!.trim();
	return name || nowhere ? { path, name, nowhere } : null;
}

/**
 * Which of these paths a link means: the one it ends with, or for an address of nowhere the only one of that name. In a
 * linked room, a link into Room files means the other room's file of that name, never the person's own.
 */
export function meantByLink(link: FileInLink, paths: Iterable<string>, inLinkedRoom = false): string | null {
	const plain = (path: string) => path.replace(/\\/g, "/").normalize("NFC");
	const wanted = plain(link.path), all = [...paths];
	const roomFiles = inLinkedRoom ? `/${wanted}`.indexOf(`/${ROOM_FILES_PREFIX}`) : -1;
	if (roomFiles >= 0) return all.find((path) => plain(path) === wanted.slice(roomFiles)) ?? null;
	const exact = all.find((path) => plain(path) === wanted || wanted.endsWith(`/${plain(path)}`) || (!wanted.startsWith("/") && wanted.includes("/") && plain(path).endsWith(`/${wanted}`)));
	if (exact !== undefined) return exact;
	// A name alone, or an address that says nothing true of the folder.
	if (!link.nowhere && wanted.includes("/")) return null;
	const named = all.filter((path) => plain(path).split("/").at(-1) === link.name.normalize("NFC"));
	return named.length === 1 ? named[0]! : null;
}
