import { useSyncExternalStore } from "react";
import type { ToastView } from "../components/toast-stack";
import { Dictation } from "./dictation";
import { fieldFor, isTypedIn, openWindows, watchPage, type Field } from "./fields";
import type { Levels } from "./levels";
import { needsMicrophone, type VoiceFailure } from "./microphone";
import { focusBox, mayListen, needsComputer, NOT_SECURE, onPutAway } from "./phone-voice";
import { prepareVoice, READY, type SetupProgress } from "./setup";

/**
 * The one dictation of the page: into the room's message box, or into any
 * other field the cursor is in. There is one microphone, so there is one of
 * these; the message box draws it in its own bottom row, every other field
 * gets a small bar beside it (components/voice-field.tsx).
 *
 * It never outlives its field: a window that closes, a page that changes or
 * another window on top of it closes the microphone at once.
 */

type Place = { field: Field; /** The room's own message box, where Enter sends. */ inBox: boolean };
export type Dictating =
	| { is: "off" }
	| ({ is: "setup"; progress: SetupProgress | null } & Place)
	| ({ is: "on"; levels: Levels; listening: boolean; finishing: boolean } & Place);

export type FieldVoice = {
	now: Dictating;
	/** Voice may be used on this page at all (use-voice.tsx). */
	offered: boolean;
	/** The page is on a paired phone. */
	remote: boolean;
	/** A conversation has the microphone, and nothing lies over it. */
	talking: boolean;
	keyLabel: string;
	/** The notice of a dictation or a conversation, shown above the message box where there is one in sight. */
	toast: ToastView | null;
	/** No message box is in sight to show it. */
	toastHere: boolean;
};

/** Speech shorter than this that held no words needs no excuse. */
const SAID_NOTHING_MS = 1500;
/** Sooner said again than undone. */
const FEW_WORDS = 5;

class Dictate {
	state: FieldVoice = { now: { is: "off" }, offered: false, remote: false, talking: false, keyLabel: "", toast: null, toastHere: false };
	private readonly watchers = new Set<() => void>();
	private dictation: Dictation | null = null;
	private setup: AbortController | null = null;
	/** Aborted when the place is left: the download goes on, but nothing waits for it. */
	private left = new AbortController();
	private began = 0;
	private unwatch: (() => void) | null = null;

	readonly watch = (watcher: () => void): (() => void) => {
		this.watchers.add(watcher);
		return () => { this.watchers.delete(watcher); };
	};
	readonly read = (): FieldVoice => this.state;

	set(change: Partial<FieldVoice>): void {
		if ((Object.keys(change) as (keyof FieldVoice)[]).every((key) => this.state[key] === change[key])) return;
		this.state = { ...this.state, ...change };
		for (const watcher of [...this.watchers]) watcher();
	}

	/** Gets what is missing, then listens; one press is all it takes, and one more after a download. Dictating elsewhere ends first, with its words kept. */
	async begin(field: Field, inBox: boolean): Promise<void> {
		const { now, talking } = this.state;
		if (talking || (now.is !== "off" && now.field === field)) return;
		await this.stop();
		if (this.state.now.is !== "off") return;
		if (!mayListen()) { this.fail(NOT_SECURE, { field, inBox }); return; }
		this.set({ toast: null, now: { is: "setup", field, inBox, progress: null } });
		const setup = new AbortController();
		this.setup = setup;
		this.left = new AbortController();
		this.stayWith(field);
		let fetched = false;
		try {
			fetched = await prepareVoice(["speech-in"], (progress) => { if (this.setup === setup) this.set({ now: { is: "setup", field, inBox, progress } }); }, setup.signal, this.left.signal, this.state.remote, needsMicrophone);
		} catch (error) {
			if (this.setup !== setup) return;
			this.off();
			if (!setup.signal.aborted) this.fail((error as { failure?: VoiceFailure }).failure ?? { code: "setup", message: "Voice could not be set up." }, { field, inBox });
			return;
		}
		// Cancelled, or left meanwhile: what came down stays for next time.
		if (this.setup !== setup || setup.signal.aborted) return;
		if (fetched) { this.set({ now: { is: "setup", field, inBox, progress: READY } }); return; }
		this.setup = null;
		this.listen({ field, inBox });
	}

	/** The press after a download. */
	startReady(): void {
		const { now } = this.state;
		if (now.is !== "setup" || now.progress !== READY) return;
		this.setup = null;
		this.listen({ field: now.field, inBox: now.inBox });
	}

	private listen(place: Place): void {
		const { field } = place;
		const dictation = new Dictation(field, {
			onListening: () => { if (this.dictation === dictation) this.set({ now: { is: "on", ...place, levels: dictation.levels, listening: true, finishing: false } }); },
			onEnd: (failure) => {
				if (this.dictation !== dictation) return;
				this.off();
				if (failure) this.fail(failure, place);
			},
		});
		this.dictation = dictation;
		this.began = performance.now();
		this.set({ now: { is: "on", ...place, levels: dictation.levels, listening: false, finishing: false } });
		focusBox(field);
		void dictation.start();
	}

	/** Done talking: resolves once the last words are in the field, true when every one of them is there. */
	async finish(): Promise<boolean> {
		const { dictation } = this;
		if (!dictation) return false;
		if (this.state.now.is === "on") this.set({ now: { ...this.state.now, finishing: true } });
		const { complete, words } = await dictation.finish();
		if (complete && !words && performance.now() - this.began > SAID_NOTHING_MS) this.set({ toast: { id: "voice", tone: "neutral", text: "No words were heard. Check that the right microphone is selected and speak a little closer to it." } });
		return complete;
	}

	/** Never mind: the words go again. */
	cancel(): void {
		const { now } = this.state;
		const removed = this.dictation?.cancel();
		if (!removed || now.is === "off" || (!removed.corrected && removed.words.split(/\s+/).length <= FEW_WORDS)) return;
		// Thinking aloud can't be done twice in the same words.
		this.offer(now.field, { id: "voice", tone: "neutral", text: "Dictation removed", action: { label: "Undo", onClick: () => { this.set({ toast: null }); removed.undo(); } } });
	}

	/** A notice whose button needs the field: it goes when the field does, or when a window comes to lie over it. */
	private offer(field: Field, toast: ToastView): void {
		const windows = openWindows();
		this.set({ toast });
		const unwatch = watchPage(() => {
			if (this.state.toast !== toast) unwatch();
			else if (!field.isConnected || covers(field, windows)) { unwatch(); this.set({ toast: null }); }
		});
	}

	cancelSetup(): void {
		if (!this.setup) return;
		this.setup.abort();
		this.off();
	}

	/** The field goes away, or the page moves on. */
	leave(): void {
		this.left.abort();
		const { dictation } = this;
		if (this.setup) this.off();
		dictation?.leave();
	}

	private off(): void {
		const { now } = this.state;
		this.setup = null;
		this.dictation = null;
		this.unwatch?.();
		this.unwatch = null;
		this.set({ now: { is: "off" } });
		// A button may have had the keys and be gone; whoever writes elsewhere by now stays there.
		if (now.is !== "off" && document.activeElement === document.body && now.field.isConnected && !covers(now.field, [])) focusBox(now.field);
	}

	private fail(failure: VoiceFailure, { field, inBox }: Place): void {
		// Trying again changes nothing until someone was at the computer.
		if (needsComputer(failure)) { this.set({ toast: { id: "voice", tone: "neutral", text: failure.message, sub: failure.fix } }); return; }
		this.offer(field, { id: "voice", tone: "error", text: failure.message, sub: failure.fix, onDismiss: () => this.set({ toast: null }), action: { label: "Try again", onClick: () => void this.begin(field, inBox) } });
	}

	/** Watches that the field stays there, in sight and written in. */
	private stayWith(field: Field): void {
		this.unwatch?.();
		const windows = openWindows();
		let stopping = false;
		const stop = () => { if (!stopping) { stopping = true; void this.stop(); } };
		const look = () => {
			if (!field.isConnected || field.getClientRects().length === 0) this.leave();
			else if (covers(field, windows)) stop();
		};
		// The words follow the cursor: in another field these would come where nobody looks any more.
		const elsewhere = (event: FocusEvent) => { if (event.target !== field && isTypedIn(event.target as Element)) stop(); };
		const unwatch = watchPage(look);
		document.addEventListener("focusin", elsewhere);
		// Put away, a phone's microphone hears nothing: what was said so far stays in the field.
		const stay = this.state.remote ? onPutAway(stop) : () => {};
		this.unwatch = () => { unwatch(); stay(); document.removeEventListener("focusin", elsewhere); };
	}

	/** Something else begins: ends with the words kept. */
	async stop(): Promise<void> {
		if (this.setup) this.leave();
		else if (this.dictation) await this.finish();
	}
}

/** A window that wasn't there before lies over the field. */
function covers(field: Field, before: readonly Element[]): boolean {
	return openWindows().some((window) => !window.contains(field) && !before.includes(window));
}

export const dictate = new Dictate();

export function useFieldVoice(): FieldVoice {
	return useSyncExternalStore(dictate.watch, dictate.read);
}

/**
 * Where the dictation key writes now: into the field the cursor is in, into
 * the room's box, or nowhere. "nothing": the key is taken, and does nothing,
 * as the room it would write to lies behind a window or a secret is typed.
 * "not ours": an ordinary key.
 */
export function keyWritesTo(box: HTMLTextAreaElement | null, covered: boolean): { field: Field; inBox: boolean } | "nothing" | "not ours" {
	const active = document.activeElement;
	const windows = openWindows();
	const over = covered || windows.length > 0;
	if (active !== box && isTypedIn(active)) {
		const field = fieldFor(active);
		// Left behind by a window that took no focus: what is said there would not be seen.
		return field && (windows.length === 0 || windows.some((window) => window.contains(field))) ? { field, inBox: false } : "nothing";
	}
	if (over) return "nothing";
	return box ? { field: box, inBox: true } : "not ours"; // not shown
}
