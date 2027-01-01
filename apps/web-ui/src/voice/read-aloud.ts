import { createContext, useEffect, useRef, useState } from "react";
import { SPOKEN_LANGUAGES } from "../../../web-server/src/voice-language";
import type { ToastView } from "../components/toast-stack";
import { escapeLayerOpen } from "../components/use-escape-key";
import { noticeTimeout } from "../notice-timeout";
import { Levels } from "./levels";
import type { VoiceFailure } from "./microphone";
import { linesToRead } from "./read-aloud-lines";
import { playsAloud } from "./phone-voice";
import { prepareVoice, type SetupProgress } from "./setup";
import { SpeechQueue } from "./speech-queue";

/**
 * Reading one finished answer aloud, from its Read aloud button. Nothing here
 * listens and nothing starts by itself: a press reads, and the next press, on
 * this answer or another, ends it. One reader for the page, so two answers
 * never speak at once.
 *
 * It lives outside the page's state: only the button of the answer that is
 * read redraws, not the chat.
 */

export type Reading = {
	/** The answer's id. */
	id: string;
	/** Its voice is being downloaded, its first sound is being made, or it is heard. */
	step: "getting" | "starting" | "reading";
	progress: SetupProgress | null;
};

const NOTICE_MS = 8000;
/** The fade a stopped voice gets (SpeechQueue.clear) has to be over before its sound goes. */
const FADE_MS = 250;
/** What the server says for these is written for people; anything else it says is its own business. */
const TOLD = new Set(["voice_unavailable", "download", "model_missing"]);

export class ReadAloud {
	private now: Reading | null = null;
	private readonly watchers = new Set<() => void>();
	/** The buttons on the page, so that nothing is read whose Stop is gone. */
	private readonly shown = new Map<string, number>();
	private end: ((download?: "cancel") => void) | null = null;

	/** The page is a paired phone's. */
	remote = false;

	constructor(private readonly onToast: (toast: ToastView | null) => void) {}

	readonly subscribe = (watcher: () => void): (() => void) => {
		this.watchers.add(watcher);
		return () => { this.watchers.delete(watcher); };
	};

	/** What is happening with this answer; null for every answer that isn't read. */
	of(id: string): Reading | null {
		return this.now?.id === id ? this.now : null;
	}

	/** What is read now, whichever answer it is. */
	get reading(): Reading | null {
		return this.now;
	}

	get active(): boolean {
		return this.now !== null;
	}

	/** A press on an answer's button. */
	press(id: string, answer: string): void {
		if (this.of(id)) this.stop("cancel");
		else void this.read(id, answer, 0);
	}

	/** Silent at once. A download goes on for the next time, unless the person ended it with `cancel`. */
	stop(download?: "cancel"): void {
		this.end?.(download);
	}

	/** A button is on the page; the function it returns says that it is gone. */
	show(id: string): () => void {
		this.shown.set(id, (this.shown.get(id) ?? 0) + 1);
		return () => {
			this.shown.set(id, this.shown.get(id)! - 1);
			// The chat may only have drawn it in another place, which is told next.
			window.setTimeout(() => {
				if (this.shown.get(id)) return;
				this.shown.delete(id);
				if (this.of(id)) this.stop();
			}, 0);
		};
	}

	private tell(now: Reading | null): void {
		this.now = now;
		for (const watcher of [...this.watchers]) watcher();
	}

	private async read(id: string, answer: string, from: number): Promise<void> {
		this.stop();
		this.onToast(null);
		const { language, lines } = linesToRead(answer, SPOKEN_LANGUAGES.find((known) => navigator.language.toLowerCase().startsWith(known)));
		if (lines.length === 0) {
			this.onToast({ id: "read-aloud", tone: "neutral", text: "There is nothing to read aloud in this answer." });
			return;
		}
		// Made in the press: a browser may keep one silent that was made later.
		const context = new AudioContext();
		playsAloud(true);
		const cancelled = new AbortController();
		const left = new AbortController();
		/** The lines that were begun: Try again goes on with the one that failed. */
		let begun = from;
		const queue = new SpeechQueue(context, new Levels(), {
			onSaying: (text) => {
				if (this.end !== end) return;
				if (text === null) { end(); return; }
				begun++;
				if (this.now?.step !== "reading") this.tell({ id, step: "reading", progress: null });
			},
			onError: (failure) => fail(failure),
		});
		const end = (download?: "cancel") => {
			if (this.end !== end) return;
			this.end = null;
			playsAloud(false);
			(download ? cancelled : left).abort();
			queue.stop();
			window.setTimeout(() => void context.close().catch(() => {}), FADE_MS);
			this.tell(null);
		};
		const fail = (failure?: VoiceFailure) => {
			if (this.end !== end) return;
			end();
			// Trying again changes nothing until someone was at the computer.
			if (failure?.code === "not_set_up") { this.onToast({ id: "read-aloud", tone: "neutral", text: failure.message, sub: failure.fix }); return; }
			this.onToast({ id: "read-aloud", tone: "error", text: "This answer could not be read aloud.", ...(failure && TOLD.has(failure.code) ? { sub: failure.message } : {}), action: { label: "Try again", onClick: () => void this.read(id, answer, begun) } });
		};
		this.end = end;
		this.tell({ id, step: "starting", progress: null });
		try {
			await prepareVoice(["speech-out"], (progress) => { if (this.end === end) this.tell({ id, step: "getting", progress }); }, cancelled.signal, left.signal, this.remote);
		} catch (error) {
			fail((error as { failure?: VoiceFailure }).failure);
			return;
		}
		if (this.end !== end) return;
		if (this.now?.step === "getting") this.tell({ id, step: "starting", progress: null });
		queue.begin(language, true);
		for (const line of lines.slice(from)) queue.say(line);
	}
}

/** The page's reader, for the buttons under a room's answers; null where nothing may be read now, and there is no button then. */
export const ReadAloudContext = createContext<ReadAloud | null>(null);

/** What reading aloud needs of the room. */
export type ReadAloudHost = {
	/** Voice is offered here at all (use-voice.tsx). */
	available: boolean;
	remote: boolean;
	/** Dictation or a conversation has the microphone and the voice, or is being set up. */
	voiceInUse: boolean;
	/** Reading ends with the conversation it started in. */
	conversationId: string;
	/** Settings lie over the room: a voice tried out there would speak over this one. */
	covered: boolean;
};

export function useReadAloud(host: ReadAloudHost): { reader: ReadAloud | null; toast: ToastView | null; stop(): void } {
	const [toast, setToast] = useState<ToastView | null>(null);
	const readerRef = useRef<ReadAloud | null>(null);
	const reader = (readerRef.current ??= new ReadAloud(setToast));
	reader.remote = host.remote;
	const offered = host.available && !host.voiceInUse;

	useEffect(() => { if (!offered || host.covered) { reader.stop(); setToast(null); } }, [offered, host.covered]);
	useEffect(() => () => { reader.stop(); setToast(null); }, [host.conversationId]);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			// An open dialog or menu has the key.
			if (event.key !== "Escape" || !reader.active || escapeLayerOpen()) return;
			event.preventDefault();
			event.stopPropagation();
			reader.stop("cancel");
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, []);

	useEffect(() => {
		if (!toast) return;
		return noticeTimeout(() => setToast(null), toast.action ? 2 * NOTICE_MS : NOTICE_MS);
	}, [toast]);

	return { reader: offered ? reader : null, toast, stop: () => reader.stop() };
}
