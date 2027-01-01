import { type ReactNode, useEffect, useRef, useState } from "react";
import { fetchJson } from "../api";
import { askPanelChord, askPanelEscape } from "../components/ask-panel";
import type { ToastView } from "../components/toast-stack";
import { escapeLayerOpen } from "../components/use-escape-key";
import { CallElsewhere } from "../components/call-elsewhere";
import { CallView } from "../components/call-view";
import { DictationBar, MicrophoneButton, SetupBar, TalkButton } from "../components/voice-composer";
import type { ComposerVoice } from "../components/voice-composer";
import { noticeTimeout } from "../notice-timeout";
import { fetchMemoryEntries } from "../memory-entries-api";
import { chordHeld, isMacPlatform } from "../platform";
import { enterReachesQuestion } from "../question-keys";
import type { ChatItem } from "../types";
import { type AwayCall, callAway, type CallRoom } from "./call-away";
import { saidInCall } from "./call-fold";
import { type EndedCall } from "./call-line";
import { doWithJob, watchRoomJobs } from "../room-jobs";
import { Conversation, type ConversationState } from "./conversation";
import { dictate, keyWritesTo, useFieldVoice } from "./dictating";
import { putInBox } from "./dictation";
import { openWindows, useWindowOver, type Field } from "./fields";
import type { ToolCall } from "./filler";
import { needsMicrophone, type VoiceFailure } from "./microphone";
import { namesIn } from "./names";
import { focusBox, keepAwake, mayListen, needsComputer, NOT_SECURE, onPutAway } from "./phone-voice";
import { prepareVoice, READY, type SetupProgress } from "./setup";
import type { RoomAsk } from "./spoken-lines";
import { watchLink } from "./link";
import { jobWants } from "./room-ask";
import { defaultTalkKey, formatTalkKey, isTalkKeyDown, parseTalkKey, releasesTalkKey } from "./talk-key";

/**
 * Voice in the room, as App.tsx uses it. Two things that never mix, each with
 * a button of its own in the message box:
 *
 * - the microphone dictates: speech becomes text in the box, or in any other
 *   field the cursor is in, to correct and send (dictating.ts);
 * - the wave talks: hands-free, with a strip on the box, and answers spoken
 *   aloud (conversation.ts).
 *
 * Whichever is pressed first gets what it needs by itself (setup.ts). The sound
 * goes from the page to the person's own computer, from their paired phone too
 * (phone-voice.ts); a shared server has no voice at all.
 */

/** What voice needs of the room. */
export type VoiceHost = {
	/** Voice ends with the conversation it started in; empty outside a room. */
	conversationId: string;
	roomId: string;
	roomName: string;
	sharedServer: boolean;
	remote: boolean;
	/** The room answers now; its end lets the last sentence out. */
	busy: boolean;
	/** What the room waits for on the screen. */
	ask: RoomAsk | null;
	/** Something lies over the room, so that nobody talks to it. */
	covered: boolean;
	/** The provider of the room's AI, and whether the room's connection stands. */
	provider: string;
	linked(): boolean;
	/** What the chat shows as the answer to its last message (room-ask.ts). */
	shown(): { text: string; failed: boolean; did: boolean };
	/** The chat, for the words of the call. */
	items: ChatItem[];
	/** The chat's written texts, oldest first. */
	texts(): string[];
	/** The same, true from the very moment a message goes. */
	answering(): boolean;
	inRoom(): boolean;
	/** The message box. */
	box(): HTMLTextAreaElement | null;
	/** The frames now arriving were already shown once, so already spoken. */
	replaying(): boolean;
	/** Sends as if typed; false when the room can't take a message right now. With `completes`, in place of that newest message where it can be. */
	send(text: string, completes?: string): boolean;
	/** Stops a running answer, as Stop does. */
	stopAnswer(): void;
	openSettings(): void;
	/** A call was hung up, and nothing is being written any more: the chat marks where it was. `away`: in another room than the open one. */
	called(call: EndedCall, away?: CallRoom): void;
	/** The room as a call needs it to go on without this page being there; null where it can't. */
	leaves(): CallRoom | null;
	/** Words that were said and not sent, for the box of a room that isn't open. */
	keepFor(room: CallRoom, text: string): void;
	/** Opens the room of the call. */
	goTo(roomId: string): void;
};

/** What the room's socket tells voice. One object for the page's life: the socket's handlers outlive the render that made them. */
export type VoiceFeed = {
	/** True while voice itself sends: that message is marked spoken on the wire. */
	sending: boolean;
	/** While voice itself sends: when the call it was said in began, by Date.now(). */
	since: number;
	text(delta: string): void;
	textEnd(): void;
	tools(content: unknown): void;
	/** The number of the frame that is being told, from the server; it is the same when the frame is replayed. */
	seq: number | undefined;
	/** The room's connection stands, and the page knows what was written before it did. */
	ready(): void;
	/** A step is being written, or the AI's own search runs. */
	toolBegins(name: string, args: Record<string, unknown>): void;
	toolEnds(): void;
	/** A typed message went to the room. */
	typed(text: string): void;
	/** The room falls silent: Stop was pressed (`stopped`), or another message starts its answer. */
	silence(stopped?: boolean): void;
	/** While the call's own connection to the room that opens is being closed: the page makes its own after it. */
	clears(): Promise<void> | null;
	/** The room is being put away: a call with it that goes on elsewhere ends, and lets go of the room. */
	hangUp(roomId: string): Promise<void> | undefined;
	/** A call with the open room is on, and stays on when the room is left. */
	goesOn(): boolean;
	/** The page itself goes, and the call with it: how it stood. `room`: where it was, if that isn't the open one. */
	cutOff(): { call: EndedCall; room?: CallRoom } | null;
	/** The room is being left. A call goes on without it, unless the room is gone too. */
	leave(gone?: boolean): void;
};

export type Voice = {
	available: boolean;
	/** Calls the open room, as the wave in its box does. */
	call(): void;
	/** Dictation or a conversation is on, or on its way: nothing else may speak (read-aloud.ts). */
	inUse: boolean;
	/** A call with the open room is on. */
	onCall: boolean;
	/** The room a call is on with, whichever is open; "" for none. */
	callWith: string;
	/** That room isn't open, and waits for the person's OK. */
	callAsks: boolean;
	/** The sign of a call whose room isn't on the screen, for every page. */
	elsewhere: ReactNode;
	feed: VoiceFeed;
	/** What the message box shows of it; undefined where voice isn't offered. */
	composer: ComposerVoice | undefined;
	toast: ToastView | null;
	setTalkKey(talkKey: string): void;
};

/** The conversation; a dictation keeps its own state (dictating.ts). */
type Now =
	| { is: "off" }
	| { is: "setup"; progress: SetupProgress | null }
	| { is: "conversation"; state: ConversationState };

const NOTICE_MS = 8000;
/** Let go sooner than this and the dictation key was a tap: dictation stays on until the next one. */
const TAP_MS = 350;
/** This long after the voice ended by itself, Escape was still meant for it. */
const JUST_QUIET_MS = 1200;

/** Pressed on the page or in the conversation's panel, with nothing open that has the keys; the message box passes its own on. */
function passesChord(target: EventTarget | null): boolean {
	const at = target instanceof Element ? target : null;
	return !at?.closest(".composer-box") && (enterReachesQuestion(at) || !!at?.closest(".voice-panel")) && !document.querySelector('[aria-modal="true"], [role="menu"], [role="listbox"]');
}

export function useVoice(host: VoiceHost): Voice {
	// A phone without a secure page is told why, where a computer's browser that can't listen shows nothing.
	const available = !host.sharedServer && (host.remote || mayListen());
	const dictation = useFieldVoice();
	// The dictation key: read once from the voice settings; the Voice section reports a change straight back.
	const [talkKey, setTalkKey] = useState(() => defaultTalkKey(isMacPlatform()));
	const talkKeyRef = useRef(talkKey);
	talkKeyRef.current = talkKey;
	const [now, setNow] = useState<Now>({ is: "off" });
	const nowRef = useRef(now);
	nowRef.current = now;
	const toast = dictation.toast;
	const setToast = (toast: ToastView | null) => dictate.set({ toast });
	// Whoever answers a window doesn't talk to the room behind it.
	const covered = useWindowOver(now.is !== "off" || dictation.now.is !== "off" || toast !== null) || host.covered;
	const hostRef = useRef(host);
	hostRef.current = { ...host, covered };
	const conversationRef = useRef<Conversation | null>(null);
	const setupRef = useRef<AbortController | null>(null);
	/** The call's own way to its room, while another one is open or none. */
	const awayRef = useRef<AwayCall | null>(null);
	const [away, setAway] = useState<CallRoom | null>(null);
	/** Back in the call's room, until the page's own connection stands. */
	const comesHomeRef = useRef(false);
	const clearsRef = useRef<Promise<void> | null>(null);
	/** The newest frame of the room's answer that the call has heard. */
	const heardSeqRef = useRef(0);
	/** A conversation's failure, to be tried again only in its room. */
	const failedRef = useRef<ToastView | null>(null);
	/** Since when the call is on, by Date.now(); 0 before it is put through. */
	const sinceRef = useRef(0);
	/** Hung up while the room still writes: its line waits for the end. */
	const endedRef = useRef<{ call: EndedCall; away: AwayCall | null } | null>(null);
	/** When the voice ended by itself, by performance.now(). */
	const quietRef = useRef(0);
	/** Aborted when the room is left: a download goes on, but nothing waits for it. */
	const leaveRef = useRef(new AbortController());
	const spokenRef = useRef(new Set<string>());
	/** The box's own send, for words dictated straight to the room. */
	const submitRef = useRef<(() => void) | null>(null);
	const feedRef = useRef<VoiceFeed | null>(null);

	/** A new frame of an answer; one that comes again when a connection is made anew was heard already. */
	function isNew(seq: number | undefined, replayed: boolean): boolean {
		if (seq === undefined) return !replayed;
		if (replayed && seq <= heardSeqRef.current) return false;
		heardSeqRef.current = seq;
		return true;
	}
	/** Whether the call takes what the page's own connection tells. */
	const hears = () => !!conversationRef.current && !awayRef.current && isNew(feedRef.current?.seq, hostRef.current.replaying());
	function tellTools(content: unknown): void {
		if (!Array.isArray(content)) return;
		const calls = content.filter((part) => part?.type === "toolCall").map((part): ToolCall => ({ name: String(part.name ?? ""), args: part.arguments ?? part.args ?? {} }));
		if (calls.length > 0) conversationRef.current?.onTurnTools(calls);
	}

	const feed = (feedRef.current ??= {
		sending: false,
		since: 0,
		seq: undefined,
		text: (delta) => { if (hears()) conversationRef.current?.onTurnText(delta); },
		textEnd: () => { if (hears()) conversationRef.current?.onTurnTextEnd(); },
		tools: (content) => { if (hears()) tellTools(content); },
		typed: (text) => { if (!feedRef.current?.sending && !awayRef.current) conversationRef.current?.typed(text); },
		toolBegins: (name, args) => { if (hears()) conversationRef.current?.onToolBegins({ name, args }); },
		toolEnds: () => { if (!awayRef.current) conversationRef.current?.onToolEnds(); },
		silence: (stopped = false) => { if (!awayRef.current) conversationRef.current?.quiet(stopped); },
		ready: () => {
			if (!comesHomeRef.current) return;
			comesHomeRef.current = false;
			actionsRef.current.tellEnded();
			if (!hostRef.current.answering()) conversationRef.current?.onTurnEnd();
			// A question that is still open is asked again by then; one that isn't was answered on the way.
			window.setTimeout(() => { if (!awayRef.current) conversationRef.current?.asking(hostRef.current.ask); }, 1000);
		},
		clears: () => clearsRef.current,
		hangUp: (roomId) => {
			const call = awayRef.current ?? endedRef.current?.away;
			if (call?.room.roomId !== roomId) return;
			conversationRef.current?.end();
			actionsRef.current.tellEnded(true);
			return call.close();
		},
		cutOff: () => {
			if (!conversationRef.current || !sinceRef.current) return null;
			const away = awayRef.current;
			return { call: callUntilNow(away), room: away?.room };
		},
		goesOn: () => !awayRef.current && !!conversationRef.current && sinceRef.current > 0,
		leave: (gone = false) => {
			if (awayRef.current) return;
			comesHomeRef.current = false;
			const room = conversationRef.current && sinceRef.current && !gone ? hostRef.current.leaves() : null;
			if (room) { actionsRef.current.goAway(room); return; }
			conversationRef.current?.end();
			if (!endedRef.current?.away) actionsRef.current.tellEnded(true);
		},
	});

	function callUntilNow(away: AwayCall | null, roomId = hostRef.current.roomId): EndedCall {
		return { room: away?.room.roomId ?? roomId, since: sinceRef.current, seconds: (Date.now() - sinceRef.current) / 1000, unheard: (away ?? hostRef.current).answering() };
	}

	function off(): void {
		setNow({ is: "off" });
		// The button that ended it took the box's focus, and is gone.
		window.setTimeout(() => { if (nowRef.current.is === "off" && hostRef.current.inRoom() && openWindows().length === 0) focusBox(hostRef.current.box()); }, 0);
	}

	function say(failure: VoiceFailure): void {
		if (needsComputer(failure)) { setToast({ id: "voice", tone: "neutral", text: failure.message, sub: failure.fix }); return; }
		setToast({ id: "voice", tone: "error", text: failure.message, sub: failure.fix, onDismiss: () => setToast(null), action: { label: "Try again", onClick: () => void actionsRef.current.begin() } });
		failedRef.current = dictate.state.toast;
	}

	/** Gets what is missing, then talks; one press is all it takes, and one more after a download. */
	async function begin(): Promise<void> {
		if (nowRef.current.is !== "off" || !hostRef.current.inRoom()) return;
		if (!mayListen()) { say(NOT_SECURE); return; }
		setToast(null);
		const setup = new AbortController();
		setupRef.current = setup;
		const waiting: Now = { is: "setup", progress: null };
		nowRef.current = waiting;
		setNow(waiting);
		let fetched = false;
		try {
			await dictate.stop();
			fetched = await prepareVoice(["speech-in", "speech-out"], (progress) => { if (setupRef.current === setup) setNow({ is: "setup", progress }); }, setup.signal, leaveRef.current.signal, hostRef.current.remote, needsMicrophone);
		} catch (error) {
			if (setupRef.current !== setup) return;
			setupRef.current = null;
			off();
			if (!setup.signal.aborted) say((error as { failure?: VoiceFailure }).failure ?? { code: "setup", message: "Voice could not be set up." });
			return;
		}
		// Cancelled, or the person went to another room meanwhile: what came down stays for next time.
		if (setupRef.current !== setup || setup.signal.aborted) return;
		if (fetched) { setNow({ is: "setup", progress: READY }); return; }
		setupRef.current = null;
		converse();
	}

	/** The press after a download. */
	function startReady(): void {
		if (nowRef.current.is !== "setup" || nowRef.current.progress !== READY) return;
		setupRef.current = null;
		converse();
	}

	function dictateInBox(): void {
		const box = hostRef.current.box();
		if (box && hostRef.current.inRoom()) void dictate.begin(box, true);
	}

	/** Done talking; with `send`, the message goes as if Send was pressed on it. */
	async function finishDictation(send: boolean): Promise<void> {
		// Taken back, or broken off with words missing: nothing goes that the person hasn't seen whole.
		if (await dictate.finish() && send) window.setTimeout(() => submitRef.current?.(), 0);
	}

	/** The room is left and the call goes on: from here on it has a connection of its own. */
	function goAway(room: CallRoom): void {
		const mine = (does: (conversation: Conversation) => void) => { if (awayRef.current === call && conversationRef.current) does(conversationRef.current); };
		const call: AwayCall = callAway(room, {
			isNew,
			text: (delta) => mine((conversation) => conversation.onTurnText(delta)),
			textEnd: () => mine((conversation) => conversation.onTurnTextEnd()),
			tools: (content) => mine(() => tellTools(content)),
			toolBegins: (tool) => mine((conversation) => conversation.onToolBegins(tool)),
			toolEnds: () => mine((conversation) => conversation.onToolEnds()),
			asks: (ask) => mine((conversation) => conversation.asking(ask)),
			ended: () => {
				if (awayRef.current === call) heardSeqRef.current = 0;
				mine((conversation) => conversation.onTurnEnd());
				actionsRef.current.tellEnded();
			},
			lost: () => {
				if (endedRef.current?.away === call) actionsRef.current.tellEnded(true);
				mine((conversation) => {
					conversation.end();
					setToast({ id: "voice", tone: "neutral", text: `The call with ${room.roomName} ended.`, sub: "The room was opened elsewhere, or isn't there any more." });
				});
			},
		});
		awayRef.current = call;
		setAway(room);
	}

	/** The call's room is open again: the page's own connection tells the call what it hears from here on. */
	function comeHome(call: AwayCall): void {
		const clears = call.close().then(() => { if (clearsRef.current === clears) clearsRef.current = null; });
		clearsRef.current = clears;
		comesHomeRef.current = true;
	}

	function converse(): void {
		if (!hostRef.current.inRoom()) { off(); return; }
		sinceRef.current = 0;
		quietRef.current = 0;
		// Of an answer that is being written nothing is told twice, nor what was written before the call.
		heardSeqRef.current = hostRef.current.answering() ? Infinity : 0;
		const { roomId, roomName, provider } = hostRef.current;
		// Names the chat hasn't said yet may stand in the room's notes; without them the call goes on all the same.
		let notes: string[] = [];
		void fetchMemoryEntries(roomId).then(({ topics }) => { notes = topics.flatMap((topic) => topic.entries.map((entry) => entry.text)); }).catch(() => {});
		let spoke = false;
		const unwatch: (() => void)[] = [];
		const conversation: Conversation = new Conversation({
			send: (text, completes) => {
				if (awayRef.current) return !conversation.offline && awayRef.current.send(text, sinceRef.current, completes);
				if (comesHomeRef.current) return false;
				feed.sending = true;
				feed.since = sinceRef.current;
				try {
					// Without a connection it would only fail: it waits here and goes when there is one.
					const sent = !conversation.offline && hostRef.current.send(text, completes);
					if (sent) spokenRef.current.add(text);
					return sent;
				} finally { feed.sending = false; feed.since = 0; }
			},
			// What was said is left out: a name misheard once would be taken for right.
			names: () => namesIn([...notes, `The room ${roomName}`, ...(awayRef.current ?? hostRef.current).texts().filter((text) => !spokenRef.current.has(text))]),
			interrupt: () => (awayRef.current ?? hostRef.current).stopAnswer(),
			shown: () => (awayRef.current ?? hostRef.current).shown(),
			job: doWithJob,
			keep: (text) => {
				if (awayRef.current) { hostRef.current.keepFor(awayRef.current.room, text); return; }
				const box = hostRef.current.box();
				if (box) putInBox(box, text);
			},
			onState: (state) => {
				if (state.status !== "starting") sinceRef.current ||= Date.now();
				if (spoke && state.status !== "speaking") quietRef.current = performance.now();
				spoke = state.status === "speaking";
				if (conversationRef.current === conversation) setNow({ is: "conversation", state });
			},
			onEnd: (failure, leftAlone) => {
				if (conversationRef.current !== conversation) return;
				conversationRef.current = null;
				const away = awayRef.current;
				awayRef.current = null;
				setAway(null);
				if (sinceRef.current) endedRef.current = { call: callUntilNow(away, roomId), away };
				else void away?.close();
				tellEnded();
				unwatch.forEach((stop) => stop());
				off();
				if (failure) say(failure);
				else if (leftAlone) setToast({ id: "voice", tone: "neutral", text: "The call ended after five quiet minutes." });
			},
		});
		conversationRef.current = conversation;
		// The button that began it is gone: the keys go to the box, as before.
		focusBox(hostRef.current.box());
		conversation.cover(hostRef.current.covered || openWindows().length > 0);
		void conversation.start();
		unwatch.push(
			watchRoomJobs((jobs) => conversation.jobs(jobs.filter((job) => job.roomId === roomId).map((job) => (job.card ? { ...job, wants: jobWants(job.card) } : job)))),
			watchLink({ provider, linked: () => (awayRef.current ? awayRef.current.linked() : !comesHomeRef.current && hostRef.current.linked()) }, (there) => conversation.connection(there)),
		);
	}

	/** An answer that is still written goes on above the line, never under it; a room that is being left can't wait. */
	function tellEnded(leaving = false): void {
		if (!endedRef.current) return;
		const { call, away } = endedRef.current;
		if (!leaving && ((away ?? hostRef.current).answering() || (!away && comesHomeRef.current))) return;
		endedRef.current = null;
		void away?.close();
		hostRef.current.called(call, away?.room);
	}

	function cancelSetup(): void {
		const setup = setupRef.current;
		setupRef.current = null;
		setup?.abort();
		off();
	}

	const actions = { begin, finishDictation, cancelSetup, tellEnded, goAway };
	const actionsRef = useRef(actions);
	actionsRef.current = actions;

	useEffect(() => {
		if (!available) return;
		void fetchJson<{ settings?: { talkKey?: string } }>("/api/voice/settings")
			.then((payload) => { if (payload.settings?.talkKey) setTalkKey(payload.settings.talkKey); })
			.catch(() => {});
	}, [available]);

	// The dictation key: held, or tapped and tapped again, it dictates where the
	// cursor is; in a conversation, holding it keeps the turn open until it is
	// let go.
	useEffect(() => {
		if (!available) return;
		// The Fn key has no flag on key events, so its state is kept here.
		let fnDown = false;
		let downAt = 0;
		let held = false;
		const key = () => parseTalkKey(talkKeyRef.current) ?? parseTalkKey(defaultTalkKey(isMacPlatform()))!;
		const swallow = (event: KeyboardEvent) => { event.preventDefault(); event.stopPropagation(); };
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.code === "Fn" || event.key === "Fn") fnDown = true;
			const conversation = conversationRef.current;
			const dictating = dictate.state.now;
			const inIt = dictating.is !== "off" && event.target === dictating.field;
			if (event.key === "Escape" && dictating.is !== "off" && !dictating.inBox) {
				// The window around the field stays: only the words go.
				swallow(event);
				if (dictating.is === "on") dictate.cancel();
				else dictate.cancelSetup();
				return;
			}
			// An open dialog or menu has the keys, and so has a question the room asks.
			if (event.key === "Escape" && (!escapeLayerOpen() || (dictating.is === "on" && inIt))) {
				if (dictating.is === "on") { swallow(event); dictate.cancel(); }
				else if (openWindows().length > 0) return;
				// Of a call with another room only the voice stops: the key is this page's own otherwise.
				else if (awayRef.current) { if (conversation?.hush()) swallow(event); }
				else if (conversation && !hostRef.current.ask) {
					swallow(event);
					// A job's question says "Esc" on its Not now: the key that refuses must never hang up.
					if (askPanelEscape(event.repeat)) return;
					// Meant to stop a voice that ended just then, it must not hang up.
					if (conversation.hush()) quietRef.current = 0;
					// With a job's permission on the screen it was meant for that.
					// Nor with words in the box: whoever writes there didn't mean the call.
					else if (!conversation.takesNo && !event.repeat && !hostRef.current.box()?.value.trim() && performance.now() - quietRef.current > JUST_QUIET_MS) conversation.end();
				}
				else if (nowRef.current.is === "setup") { swallow(event); actionsRef.current.cancelSetup(); }
				return;
			}
			const newLine = dictating.is === "on" && dictating.field instanceof HTMLTextAreaElement && (event.shiftKey || (dictating.inBox && event.altKey));
			if (event.key === "Enter" && dictating.is === "on" && inIt && !newLine && !event.isComposing) {
				swallow(event);
				// Only the message box sends: anywhere else it would press the window's button on words still coming.
				if (!event.repeat) void actionsRef.current.finishDictation(dictating.inBox);
				return;
			}
			// The box passes this chord on to the room's question, and the call does so for the rest of the page: also beside an open
			// file or browser, which the page's own keys leave alone. Only a key the person pressed, never one a script made.
			if (event.key === "Enter" && event.isTrusted && conversation && !awayRef.current && chordHeld(event) && !event.shiftKey && !event.altKey && passesChord(event.target) && askPanelChord(event.repeat)) {
				swallow(event);
				return;
			}
			if (!isTalkKeyDown(event, key(), fnDown)) return;
			const windowOver = hostRef.current.covered || openWindows().length > 0;
			let place: { field: Field; inBox: boolean } | null = null;
			if (dictating.is === "off" && (!conversation || windowOver)) {
				const to = keyWritesTo(hostRef.current.inRoom() ? hostRef.current.box() : null, hostRef.current.covered);
				// Outside a room the key is an ordinary key.
				if (to === "not ours") return;
				if (to === "nothing" || (nowRef.current.is === "setup" && !windowOver)) { swallow(event); return; }
				place = to;
			}
			// Swallowed so the combination never types a character into the field it was pressed over.
			swallow(event);
			if (event.repeat) return;
			downAt = performance.now();
			held = true;
			if (place) void dictate.begin(place.field, place.inBox);
			else if (dictating.is === "setup") dictate.startReady();
			else if (dictating.is !== "off") { held = false; void actionsRef.current.finishDictation(false); }
			else conversation?.hold(true);
		};
		const letGo = () => {
			if (!held) return;
			held = false;
			if (dictate.state.now.is !== "off") { if (performance.now() - downAt >= TAP_MS) void actionsRef.current.finishDictation(false); }
			else conversationRef.current?.hold(false);
		};
		const onKeyUp = (event: KeyboardEvent) => {
			if (event.code === "Fn" || event.key === "Fn") fnDown = false;
			if (releasesTalkKey(event, key())) letGo();
		};
		// Losing the window mid-hold counts as letting go: no key-up would come.
		const onBlur = () => { fnDown = false; letGo(); };
		window.addEventListener("keydown", onKeyDown, true);
		window.addEventListener("keyup", onKeyUp, true);
		window.addEventListener("blur", onBlur);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			window.removeEventListener("keyup", onKeyUp, true);
			window.removeEventListener("blur", onBlur);
		};
	}, [available]);

	const talking = now.is === "conversation";
	useEffect(() => {
		if (!talking || !host.remote) return;
		const sleep = keepAwake();
		const stay = onPutAway(() => {
			conversationRef.current?.end();
			setToast({ id: "voice", tone: "neutral", text: "The call ended when you left this screen.", sub: "An answer that was on its way still comes in the chat." });
		});
		return () => { sleep(); stay(); };
	}, [talking, host.remote]);

	// However the answer ended, a failure or a refusal too: what is left of its last sentence is said.
	// By the time this runs, the next message may have gone already: the end it tells is then the last answer's.
	const elsewhere = () => !!awayRef.current || comesHomeRef.current;
	useEffect(() => {
		if (host.busy || elsewhere() || hostRef.current.answering()) return;
		heardSeqRef.current = 0;
		conversationRef.current?.onTurnEnd();
	}, [host.busy]);
	useEffect(() => { if (!host.busy) actionsRef.current.tellEnded(); }, [host.busy]);
	useEffect(() => { if (!awayRef.current && (host.ask || !comesHomeRef.current)) conversationRef.current?.asking(host.ask); }, [host.ask?.id]);
	useEffect(() => { conversationRef.current?.cover(covered); }, [covered]);

	// In another room or none a call goes on over a connection of its own (goAway); another conversation in its own room ends
	// it. What was only being set up ends with the room it was for, and a download goes on.
	useEffect(() => {
		const ended = endedRef.current;
		if (host.conversationId && ended?.away?.room.conversationId === host.conversationId) {
			comeHome(ended.away);
			endedRef.current = { ...ended, away: null };
		}
		const call = awayRef.current, room = call?.room;
		if (call && host.conversationId === room?.conversationId) {
			awayRef.current = null;
			setAway(null);
			comeHome(call);
		} else if (room && host.roomId === room.roomId) conversationRef.current?.end();
		return () => {
			setupRef.current = null;
			leaveRef.current.abort();
			leaveRef.current = new AbortController();
			if (!awayRef.current) conversationRef.current?.end();
			dictate.leave();
			const told = dictate.state.toast;
			// Said about the place just left; one with a way back (Undo) goes with its own field.
			if (told && (failedRef.current === told || !told.action)) setToast(null);
			if (!conversationRef.current) setNow({ is: "off" });
		};
	}, [host.conversationId]);

	useEffect(() => {
		// What failed waits for the person: they may have looked away, as they were going to speak.
		if (!toast || toast.tone === "error") return;
		return noticeTimeout(() => setToast(null), toast.action ? 2 * NOTICE_MS : NOTICE_MS);
	}, [toast]);

	const keyLabel = formatTalkKey(talkKey, isMacPlatform());
	useEffect(() => {
		dictate.set({ offered: available, remote: host.remote, keyLabel, talking: now.is !== "off" && !covered, toastHere: host.conversationId === "" || covered });
	});
	const inBox = dictation.now.is !== "off" && dictation.now.inBox ? dictation.now : null;
	const onCall = now.is === "conversation";
	const call = conversationRef.current;
	const composer: ComposerVoice | undefined = available ? {
		submitRef,
		microphone: now.is !== "off" ? null : <MicrophoneButton keyLabel={keyLabel} disabled={inBox !== null} onPress={dictateInBox} />,
		talk: now.is === "conversation" ? null : <TalkButton onPress={() => void begin()} />,
		since: onCall && !away ? sinceRef.current : 0,
		bar: inBox?.is === "on"
			? <DictationBar levels={inBox.levels} listening={inBox.listening} finishing={inBox.finishing} keyLabel={keyLabel} onCancel={() => dictate.cancel()} onDone={() => void finishDictation(false)} />
			: inBox?.is === "setup" && inBox.progress
				? <SetupBar progress={inBox.progress} onStart={() => dictate.startReady()} onCancel={() => dictate.cancelSetup()} />
				: null,
		sendDictated: inBox?.is === "on" ? () => void finishDictation(true) : null,
		panel: away ? null : now.is === "conversation" && conversationRef.current
			? <CallView roomId={host.roomId} roomName={host.roomName} remote={host.remote} state={now.state} since={sinceRef.current} said={saidInCall(host.items, sinceRef.current)} hearing={conversationRef.current.hearing} saying={conversationRef.current.saying} onMute={(on) => conversationRef.current?.mute(on)} onHush={() => { conversationRef.current?.hush(); quietRef.current = 0; }} onDone={() => conversationRef.current?.sayDone()} onEnd={() => conversationRef.current?.end()} onSettings={host.remote ? undefined : () => hostRef.current.openSettings()} onDropNext={() => conversationRef.current?.dropNext()} onMoreTime={(on) => conversationRef.current?.giveTime(on)} />
			: now.is === "setup"
				? <CallView roomId={host.roomId} roomName={host.roomName} remote={host.remote} setup={now.progress} onStart={startReady} onEnd={cancelSetup} />
				: null,
	} : undefined;

	const callIn = away ?? host;
	const sign = now.is === "conversation" && call && (away || host.covered)
		? <CallElsewhere roomId={callIn.roomId} roomName={callIn.roomName} state={now.state} since={sinceRef.current} hearing={call.hearing} saying={call.saying} onBack={() => hostRef.current.goTo(callIn.roomId)} onMute={(on) => call.mute(on)} onEnd={() => call.end()} />
		: null;

	return { available, call: () => void begin(), inUse: now.is !== "off" || dictation.now.is !== "off", onCall: onCall && !away, callWith: onCall ? away?.roomId ?? host.roomId : "", callAsks: !!away && now.is === "conversation" && now.state.status === "asking", elsewhere: sign, feed, composer, toast: dictation.toastHere ? null : toast, setTalkKey };
}
