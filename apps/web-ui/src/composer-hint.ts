// The message box's greyed hint: what happens to what is written here in each state, from one
// ordered list where the first row whose state holds gives the words, in the
// Mac, Windows and touch forms.

import { SENDING_COUNTS_AS_NOT_NOW, SENDING_ENDS_QUESTION } from "../../web-server/src/room-box/card-text";
import { said } from "./words";

/** What the message box's greyed hint is chosen from. */
export interface ComposerHintState {
	/** The room's name as the topbar shows it. */
	room: string;
	/** The room on the box's label, by its name, or null: the message goes there, so the hint names it. */
	asking: string | null;
	/** The room stopped on its model (signed out, no longer offered) or a full save closed the conversation: the notice carries the ways on. */
	asToday: boolean;
	connected: boolean;
	/** The connection was lost, and the page tries to get it back. */
	dials: boolean;
	/** The line over the box says so. */
	lossSaid: boolean;
	/** Another window has the room. */
	elsewhere: boolean;
	/** A model switch still settling, by the model's name. */
	switchingTo: string | null;
	stopping: boolean;
	/** The room's question above the box waits: answered here, or only at the computer (a folder or commands while this is a phone). */
	roomAsk?: "here" | "at-computer" | null;
	/** A step of the answer waits for the person's OK. */
	stepAsks: boolean;
	/** What is written here answers a long job's question: the job's name. */
	answersJob?: string | null;
	/** The room writes, thinks or runs a step. */
	answering: boolean;
	/** Its answer stands still until the person is done in its browser. */
	yoursInBrowser?: boolean;
	/** The person talks with the room: every sentence is answered, and a hint that changed with each would flicker. */
	onCall?: boolean;
	/** On a shared server, the answer running is another person's, by their name (null when it names nobody): only they add to it. */
	answeringFor?: { readonly name: string | null };
	/** On a shared server, messages wait in the room's line: nothing goes ahead of them, so the chord sends nothing now. */
	lineWaits?: boolean;
	/** How this computer writes the keys: no chord on a touch screen. The box's foot says the chord once there are words to send (sendsNowHint). */
	keys: "mac" | "windows" | "touch";
	/** The window is as narrow as a phone. */
	narrow: boolean;
	/** The box's own words for "Ask {room}…", by the room's name, where they differ. */
	askRoom?: (room: string) => string;
	/** The box's own words while another person's answer runs, by their name, where they differ (a room that takes notes). */
	whileAnswering?: (name: string | null) => string;
}

/** The box's hint while the room answers. The key that sends at once is in Send's title and the list of keys. */
export const NEXT_MESSAGE_WAITS = "Add something…";

/** The same while the room itself waits: the person has its browser. */
export const NEXT_MESSAGE_WHILE_YOURS = "It waits for you in the browser";

/** Beside words that would wait: the keys that send them at once, on a computer with keys. */
export const sendsNowHint = (keys: ComposerHintState["keys"]): string | null => (keys === "touch" ? null : keys === "mac" ? "⌘↵ sends it now" : "Ctrl+Enter sends it now");

/** The box's hint while another person's answer runs: a message sent now waits in the room's line for an answer of its own. */
export const answeringSomeoneElseHint = (name: string | null): string => `The assistant is answering ${name ?? "someone else"}. Your message will wait its turn.`;

/** On a phone and in a window as narrow the room's name stands right above, and a longer one is cut in the middle of a word. */
export const ASK_NARROW = "Ask…";

/** Where the message goes: the room on the box's label, else this room. */
const ask = (state: ComposerHintState) => ((state.keys === "touch" || state.narrow) && state.asking === null && !state.askRoom ? ASK_NARROW : state.asking === null && state.askRoom ? state.askRoom(state.room) : `Ask ${state.asking ?? state.room}…`);

/**
 * The box's greyed hint says what Enter does in each state. One ordered
 * list: the first row whose state holds gives the words.
 */
const COMPOSER_HINTS: ReadonlyArray<{ when: (state: ComposerHintState) => boolean; words: (state: ComposerHintState) => string }> = [
	{ when: (state) => state.asToday, words: ask },
	// The line over the box says that the connection is lost: the hint doesn't say it again. Until that line comes the
	// loss may be over in a moment, and the hint stays as it was.
	{ when: (state) => state.lossSaid, words: ask },
	{ when: (state) => !state.connected && !state.dials, words: () => "Waiting for the connection…" },
	{ when: (state) => state.elsewhere, words: ask },
	{ when: (state) => state.switchingTo !== null, words: (state) => `Switching to ${state.switchingTo}…` },
	{ when: (state) => state.stopping, words: () => "Stopping current response…" },
	{ when: (state) => state.roomAsk === "here", words: () => said(SENDING_COUNTS_AS_NOT_NOW) },
	{ when: (state) => state.roomAsk === "at-computer", words: () => said(SENDING_ENDS_QUESTION) },
	{ when: (state) => state.stepAsks, words: () => "Sending denies the step above" },
	{ when: (state) => !!state.answersJob && state.asking === null, words: (state) => `Your answer for “${state.answersJob}”…` },
	{ when: (state) => state.answering && state.answeringFor !== undefined, words: (state) => (state.whileAnswering ?? answeringSomeoneElseHint)(state.answeringFor!.name) },
	{ when: (state) => !!state.onCall && !state.yoursInBrowser, words: ask },
	{ when: (state) => state.answering, words: (state) => (state.yoursInBrowser ? NEXT_MESSAGE_WHILE_YOURS : NEXT_MESSAGE_WAITS) },
	{ when: () => true, words: ask },
];

export function composerHint(state: ComposerHintState): string {
	return COMPOSER_HINTS.find((row) => row.when(state))!.words(state);
}
