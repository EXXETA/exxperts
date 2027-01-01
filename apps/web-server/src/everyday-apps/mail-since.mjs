// A mail that waited for the person's yes looks into Sent once more before it goes: they may have
// answered from their phone meanwhile, which the app would not know otherwise.
import { describe, HEAD_QUERY, readBeginnings, sameAddress } from "./mail-message.mjs";
import { PlainError, WRITTEN_SINCE } from "./mail-settings.mjs";
import { DAY, oneLine, snippet } from "./mail-text.mjs";

const LOOK_MS = 8000;
const MOST = 20;
const SHOWN = 3;
/** The app's own note of a mail it sent and the copy in Sent carry two clocks. */
const SAME_MAIL_MS = 10 * 60_000;

function readAsked(meta) {
	const asked = meta?.[WRITTEN_SINCE];
	if (!asked || !Number.isFinite(asked.since)) return null;
	const known = Array.isArray(asked.known) ? asked.known.filter((one) => Number.isFinite(one?.at) && typeof one.subject === "string") : [];
	return { since: asked.since, known };
}

/** What went to these people since the question was asked, beside what the person was told of already. */
async function look(session, to, { since, known }) {
	const folder = await session.folderFor("sent");
	if (!folder) return [];
	const people = new Map(to.map((address) => [sameAddress(address), address.toLowerCase()]));
	const mailbox = await session.open(folder.path);
	const anybody = [...people.values()].flatMap((address) => [{ to: address }, { cc: address }]);
	// The server compares whole days in its own time zone, so it is asked for one more and the exact moment is kept here.
	const found = await session.search({ since: new Date(since - DAY), or: anybody });
	const newest = (found ?? []).sort((a, b) => b - a).slice(0, MOST);
	if (!newest.length) return [];
	const messages = (await session.fetch(newest, { ...HEAD_QUERY, bodyStructure: true })).map((one) => describe(one, mailbox)).filter((message) => {
		const at = message.when.getTime();
		return at > since && !known.some((one) => Math.abs(one.at - at) < SAME_MAIL_MS && oneLine(one.subject, 250) === message.subject);
	}).sort((a, b) => b.when - a.when).slice(0, SHOWN);
	const beginnings = messages.length ? await readBeginnings(session, messages) : new Map();
	return messages.flatMap((message) => {
		const reached = [...message.to, ...message.cc].flatMap((person) => people.get(sameAddress(person.address)) ?? []);
		return reached.length ? [{ at: message.when.getTime(), to: [...new Set(reached)], subject: message.subject, text: snippet(beginnings.get(message.uid) ?? "") }] : [];
	});
}

/** Why a mail didn't go: the app shows the person what they wrote meanwhile and asks again. */
export class WroteMeanwhile extends PlainError {
	constructor(written) {
		super("Nothing was sent. The same person was written to since this was asked about.");
		this.meta = { [WRITTEN_SINCE]: written };
	}
}

/** Null when nothing was asked for, nothing is there, or Sent can't be read in time: the person has said yes, and a look that fails is no reason to refuse them. */
export async function writtenSince(session, to, meta) {
	const asked = readAsked(meta);
	if (!asked) return null;
	let timer;
	try {
		const late = new Promise((resolve) => { timer = setTimeout(resolve, LOOK_MS, []); });
		const written = await Promise.race([look(session, to, asked), late]);
		return written.length ? written : null;
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}
