import { type ChangeEvent, type KeyboardEvent, useEffect, useState } from "react";
import type { ShownPart } from "../../../web-server/src/everyday-apps/call-shown";
import { besideWords, type CardWords, isMailWords, whenMoved } from "../../../web-server/src/everyday-apps/card-words";
import type { WrittenSince } from "../../../web-server/src/everyday-apps/mail-on-card";
import { formatAbsoluteTime, formatRelativeTime } from "../message-time";
import { chordHeld } from "../platform";
import { EverydayCall } from "./call-parts";
import { FilesOf } from "./mail-files";
import { listOf } from "../words";

/* A MAIL OR AN EVENT ON ITS CARD: the person changes a word right there, before their yes, and hears when the same people
   got another mail while this one waited. What they write goes to the server first and comes back as what would go out. */

/** The words by field, as the card names them: a mail's subject and text, an event's title, time, place and notes. */
type Texts = Record<string, string>;
interface Draft { texts: Texts; /** On its way: it closes once the card shows these words. */ sent?: true }

const FIELDS: ReadonlyArray<{ name: string; label: string; long?: true; time?: true }> = [
	{ name: "subject", label: "Subject" },
	{ name: "text", label: "Message", long: true },
	{ name: "title", label: "Title" },
	{ name: "starts", label: "Starts", time: true },
	{ name: "ends", label: "Ends", time: true },
	{ name: "place", label: "Place" },
	{ name: "notes", label: "Notes", long: true },
	{ name: "message", label: "Message", long: true },
];
const textsOf = (words: CardWords): Texts => Object.fromEntries(Object.entries(words).filter((each): each is [string, string] => typeof each[1] === "string"));
const same = (one: Texts, other: Texts): boolean => FIELDS.every(({ name }) => one[name] === other[name]);

/** What is being written, by card: a card that changes under it, or a screen left and come back to, takes nothing away. */
const drafts = new Map<string, Draft>();
/** A kept card gets a new id with each change (held-step.ts); it still asks about the same mail or event. */
const mailOf = (cardId: string): string => cardId.replace(/^(held_\d+)_\d+$/, "$1");

/** What is still being written on this card, for when it goes without Done: the words go to the computer first, and are kept there. Null where nothing was changed. */
export function finishWriting({ requestId, words }: { requestId: string; words?: CardWords }): CardWords | null {
	const key = mailOf(requestId), draft = drafts.get(key);
	// Also what Done has sent: words that couldn't be taken still stand in the fields.
	if (!draft || !words || same(draft.texts, textsOf(words))) return null;
	drafts.set(key, { ...draft, sent: true });
	return { ...draft.texts };
}

export interface MailEdit {
	draft: Draft | null;
	/** The words on the card, as the writing began from them. */
	from: Texts;
	begin(): void;
	write(words: Texts): void;
	cancel(): void;
	/** Keeps what was written, or closes it where nothing was. */
	done(): void;
	/** Takes one file off the mail, by the name the card shows. The rest of it stays, also what is being written. */
	leaveOut(shown: string): void;
}

/** Null for a card with no words to change. `send` takes the new words to the server. */
export function useMailEdit(card: { requestId: string; words?: CardWords; parts?: readonly ShownPart[] } | null, send: (words: CardWords) => void): MailEdit | null {
	const [, draw] = useState(0);
	const key = card ? mailOf(card.requestId) : "";
	const words = card?.words;
	const draft = drafts.get(key) ?? null;
	const keep = (next: Draft | null) => {
		if (next) drafts.set(key, next);
		else drafts.delete(key);
		draw((count) => count + 1);
	};
	const taken = !!draft?.sent && !!words && same(draft.texts, textsOf(words));
	useEffect(() => { if (taken) keep(null); }, [taken]);
	if (!words) return null;
	return {
		draft: taken ? null : draft,
		from: textsOf(words),
		begin: () => keep({ texts: textsOf(words) }),
		write: (mine) => { if (draft) keep({ texts: { ...draft.texts, ...mine } }); },
		cancel: () => keep(null),
		done: () => {
			if (!draft) return;
			if (same(draft.texts, textsOf(words))) return keep(null);
			keep({ ...draft, sent: true });
			send({ ...draft.texts });
		},
		leaveOut: (shown) => isMailWords(words) && send({ subject: words.subject, text: words.text, files: (card?.parts ?? []).flatMap((part) => (part.kind === "files" ? part.files.map((file) => file.shown) : [])).filter((file) => file !== shown) }),
	};
}

/** The words as fields, in the place they stood, and what else is on the card. */
export function WordFields({ edit, parts, busy, problem }: { edit: MailEdit; parts: readonly ShownPart[]; busy: boolean; problem?: string }) {
	const { draft } = edit;
	if (!draft) return null;
	const mail = draft.texts.text !== undefined;
	const shown = FIELDS.filter(({ name }) => draft.texts[name] !== undefined);
	// A mail is mostly its message.
	const first = mail ? "text" : draft.texts.message !== undefined ? "message" : shown[0]?.name;
	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		// Escape leaves the writing, not the question, and keeps what was written as the chord does: only Cancel throws words away. Neither sends anything.
		const leaves = event.key === "Escape", takes = event.key === "Enter" && chordHeld(event.nativeEvent);
		if (event.nativeEvent.isComposing || (!leaves && !takes)) return;
		event.preventDefault();
		event.stopPropagation();
		if (!busy) edit.done();
	};
	return (
		<>
			<div className="mail-edit" onKeyDown={onKeyDown}>
				{shown.map(({ name, label, long, time }) => {
					const field = { value: draft.texts[name], disabled: busy, autoFocus: name === first, onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => edit.write({ [name]: event.target.value }) };
					return <label key={name} className={time ? "mail-edit-time" : undefined}><span>{label}</span>{long ? <textarea dir="auto" {...field} /> : <input type={time ? "datetime-local" : "text"} {...field} />}</label>;
				})}
				{problem && draft.sent && <p className="mail-edit-problem" role="alert">{problem}</p>}
				<div className="mail-edit-actions">
					<button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" disabled={busy} onClick={edit.cancel}>Cancel</button>
					<button type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={edit.done}>Done</button>
				</div>
			</div>
			{mail ? <FilesOf parts={parts} onLeaveOut={busy ? undefined : edit.leaveOut} /> : <EverydayCall parts={besideWords(whenMoved(parts, edit.from, draft.texts), draft.texts)} />}
		</>
	);
}


/** What the same people got since the question was asked, always in view: a yes would add to that. */
export function WrittenMeanwhile({ since }: { since: readonly WrittenSince[] | undefined }) {
	if (!since?.length) return null;
	const people = [...new Set(since.flatMap((written) => written.to))];
	return (
		<div className="mail-since" role="status">
			<p>You've written to {listOf(people)} since:</p>
			<ul>{since.map((written) => <li key={`${written.at} ${written.subject}`}><time dateTime={new Date(written.at).toISOString()} title={formatAbsoluteTime(written.at)}>{formatRelativeTime(written.at).replace(/^./, (first) => first.toUpperCase())}</time><bdi><b>{written.subject || "No subject"}</b>{written.text && ` ${written.text}`}</bdi></li>)}</ul>
		</div>
	);
}
