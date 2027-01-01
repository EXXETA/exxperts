// A draft that is already in the person's Drafts: written again, or sent. A mail server can't change a mail, so a new one
// takes its place and the old one goes to the trash, where the person can still get it back.
import { fetchPart, ONE_FILE, unpack } from "./mail-files.mjs";
import { findMessage, idsIn, readStructure } from "./mail-message.mjs";
import { PlainError } from "./mail-settings.mjs";
import { oneLine, sayPeople, wrapForeign } from "./mail-text.mjs";

const plain = (text) => oneLine(text, 1000).normalize("NFC").toLowerCase();

/** The draft a call means. Only one in Drafts counts: on the card it is called a draft, and any other mail would go to the trash under that name. */
export async function findDraft(session, { id, subject, files = [] }) {
	const folder = await session.folderFor("drafts");
	const message = await findMessage(session, id, { query: { bodyStructure: true } });
	if (!folder || message.folder !== folder.path) throw new PlainError("That mail isn't in Drafts. Only a draft can be changed or sent this way; look with search_mail in the folder drafts.");
	const { files: there, inline } = readStructure(message.structure);
	const wrong = plain(message.subject) !== plain(subject || "(no subject)");
	if (wrong || there.length !== files.length || !there.every((file) => files.some((name) => plain(name) === plain(file.name)))) {
		throw new PlainError(`Nothing was changed: \`draft\` has to name the draft's subject and every file in it. It is this one:\n${wrapForeign(`"${message.subject}" to ${sayPeople(message.to, 5) || "nobody yet"}${there.length ? `\nfiles: ${there.map((file) => oneLine(file.name, 300)).join(" | ")}` : "\nno files"}`)}`);
	}
	if (inline.length || there.some((file) => !file.part)) throw new PlainError("This draft has pictures in its text or another mail in it, which would be lost here. The person can finish it in their own mail program.");
	return { ...message, files: there, answers: idsIn(message.headers.get("in-reply-to"))[0] };
}

/** The files that are in the draft, as nodemailer takes them. `room`: how many bytes may still go along. */
export async function filesOfDraft(session, draft, room) {
	const ready = [];
	let left = room;
	await session.open(draft.folder);
	for (const file of draft.files) {
		const packed = file.size > ONE_FILE ? null : await fetchPart(session, draft.uid, file.part);
		const content = packed && unpack(packed, file.encoding);
		if (!content) throw new PlainError(`Nothing was changed. "${oneLine(file.name, 200)}" in the draft couldn't be read.`);
		left -= content.length;
		if (left < 0) throw new PlainError("Nothing was changed. The files are too large together for one mail.");
		ready.push({ filename: oneLine(file.name, 300), content, contentType: file.type });
	}
	return ready;
}

/** Puts the old draft into the trash, once the new one is there or the mail is out. Never a failure by then: it says what is left to do. */
export async function putDraftAway(session, draft) {
	try {
		const trash = await session.folderOrNew("trash", "Trash");
		await session.open(draft.folder, { change: true });
		const { result } = await session.moveMessages([draft.uid], trash.path);
		if (result) return `The old draft is in ${trash.path}.`;
	} catch {
		// The sentence below says it.
	}
	return `The old draft couldn't be moved to the trash, so it is still in ${draft.folder}.`;
}
