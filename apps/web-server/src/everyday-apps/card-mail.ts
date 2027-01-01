/** The mail or the event on a question's card, between the gate that asks (mcp/room-scope.ts) and the person who may change its words first. */
import type { CardMail } from "../web-ui-context.js";
import { everydayCallParts, cleanBeside, type Beside, everydayCallText, type ShownPart, withBeside } from "./call-shown.js";
import { type CardWords, cardWordsOf, cardWordsTrouble, fitsCard, isMailWords, withCardWords, wordsThatFit } from "./card-words.js";
import type { EverydayApp } from "./everyday-tools.js";
import { mailIsFor, writtenTo } from "./mail-on-card.js";
import { onMailSent } from "./mail-sent.js";
import { baseSubject } from "./mail-text.mjs";

/** What the card shows of a call: always made from the call itself, so nothing can stand on the card that isn't in it. `beside`: what the app read itself right before the question. */
export function shownCall(app: EverydayApp, tool: string, args: Record<string, unknown>, clean: (line: string) => string, from: string | null, beside?: Beside): { sent: string; parts: ShownPart[] } {
	const parts = withBeside(everydayCallParts(app, tool, args, clean, undefined, from), beside && cleanBeside(beside, clean));
	return { sent: everydayCallText(parts), parts };
}

/** The mail programs look for the answered mail by its subject too, so a reply with another one would be refused after the yes. Null when it stays. */
export function subjectTrouble(args: Record<string, unknown>, words: CardWords): string | null {
	if (args.answers_id === undefined || !isMailWords(words)) return null;
	return baseSubject(String(args.subject ?? "")).toLowerCase() === baseSubject(words.subject).toLowerCase() ? null : "A reply keeps the subject of the mail it answers. For another one, ask the room for a new mail.";
}

const HIDDEN = "There is a hidden character in this text. Type it instead of pasting it.";

/** Of the words of somebody who left the card without Done, those that can be kept. `clean` writes out what a person can't see. */
export const wordsLeft = (tool: string, args: Record<string, unknown>, parts: readonly ShownPart[] | undefined, words: CardWords, clean: (line: string) => string): CardWords => {
	const before = cardWordsOf(tool, args, parts);
	const hidden = (each: CardWords) => Object.values(each).some((value) => typeof value === "string" && value.split("\n").some((line) => clean(line) !== line));
	return before ? wordsThatFit(before, words, (each) => cardWordsTrouble(each) ?? subjectTrouble(args, each) ?? (hidden(each) ? HIDDEN : null)) : words;
};

/** The same call with the person's words, or why they can't be taken. */
export function shownWithWords<Shown extends { sent: string; parts: ShownPart[] }>(tool: string, args: Record<string, unknown>, words: CardWords, shown: Shown): (Shown & { words: CardWords }) | { trouble: string } {
	const trouble = cardWordsTrouble(words);
	if (trouble) return { trouble };
	const now = cardWordsOf(tool, args, shown.parts);
	// A card that has to write a sign out shows another text than the one that would go.
	return now ? { ...shown, words: now } : { trouble: HIDDEN };
}

/** Null for a call whose words are not the person's to change. `taken`: the call as the person changed it, once they did. */
export function cardMail(app: EverydayApp | null, tool: string, args: Record<string, unknown>, parts: ShownPart[], show: (args: Record<string, unknown>) => { sent: string; parts: ShownPart[] }, clean: (line: string) => string): { card: CardMail; taken(): { args: Record<string, unknown>; parts: ShownPart[] } | null } | null {
	const words = app === "mail" || app === "calendar" ? cardWordsOf(tool, args, parts) : null;
	// A mail stays one without them: what the same people got meanwhile stands on its card all the same.
	if (!words && (app !== "mail" || (tool !== "send_mail" && tool !== "save_draft"))) return null;
	let taken: { args: Record<string, unknown>; parts: ShownPart[] } | null = null;
	const people = tool === "send_mail" ? mailIsFor(parts) : [];
	return {
		taken: () => taken,
		card: {
			...(words ? { words } : {}),
			change: (written, leaving) => {
				if (!words || !fitsCard(words, written)) return { trouble: "That can't be changed here." };
				const mine = leaving ? wordsLeft(tool, taken?.args ?? args, taken?.parts ?? parts, written, clean) : written;
				const other = subjectTrouble(args, mine);
				if (other) return { trouble: other };
				// From the mail as it stands now: a file left out before stays out.
				const callNow = withCardWords(tool, taken?.args ?? args, mine);
				const next = shownWithWords(tool, callNow, mine, show(callNow));
				if (!("trouble" in next)) taken = { args: callNow, parts: next.parts };
				return next;
			},
			watch: (tell) => onMailSent((sent) => {
				const written = writtenTo(people, sent);
				if (written) tell(written);
			}),
		},
	};
}

/** What the model hears after a mail went with the person's words: the next one should sound like them, and nobody should be told of a text that never went. */
export function changedMailNote(parts: readonly ShownPart[] | undefined): string | null {
	const [subject, text] = ["Subject", "Message"].map((label) => parts?.find((part) => (part.kind === "line" || part.kind === "text") && part.label === label)) as Array<{ value: string } | undefined>;
	const files = parts?.flatMap((part) => (part.kind === "files" ? part.files.map((file) => file.shown) : [])) ?? [];
	return subject && text ? `The person changed your words on the card first. This is the mail as they wrote it:\nSubject: ${subject.value}\nFiles with it: ${files.length > 0 ? files.join(", ") : "none"}\n\n${text.value}` : null;
}
