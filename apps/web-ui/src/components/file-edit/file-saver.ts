import { mergeTexts } from "../../../../web-server/src/merge-texts";
import type { EditSaved, EditText } from "../../../../web-server/src/room-folder-shapes";
import { serverSentence } from "../../api";
import { type EditPlace, followSaves } from "./edit-place";
import { dropFileDraft, dropSavedDraft, type FileDraft, keepFileDraft, textMark } from "./file-draft";

/**
 * Saves a text a person writes in, always over the version they had. A file changes only when they say so (`onlyAsked`):
 * until then what they wrote waits in the browser. The room or another program may save the same file meanwhile: changes in
 * different places are put together, and where both changed the same lines nothing is saved until the person has chosen.
 */

/**
 * `unsaved`: changed, and nobody asked for a save yet; `loose` as below. `late`: the app can't be reached, and it goes on trying. `refused`: the file can't be written now, and `line` says why.
 * `loose`: this browser has no room for the words either, so they stand only on the page. `noWayBack`: saved, and what
 * the file had before couldn't be kept among its earlier versions. `onlyHere`: nor could the person's own text, which
 * they are about to let go. `theirsGoes`: nor could the other one, which theirs would go over.
 */
export type SaveState = { state: "saved"; noWayBack?: boolean } | { state: "writing" } | { state: "unsaved"; loose: boolean } | { state: "late"; loose: boolean } | { state: "refused"; line: string; loose: boolean } | { state: "asks"; theirs: EditText; onlyHere?: boolean; theirsGoes?: boolean };

const PAUSE_MS = 700;
/** Somebody who never pauses is saved, or kept in the browser, this often. */
const LONGEST_MS = 4_000;
const AGAIN_MS = 3_000;
/** What a page that is being closed may still send. */
const LAST_BYTES = 60_000;

/** So many texts can wait for their answers: an app that hangs takes one at each try. */
const SENT_KEPT = 20;

export const NOT_SAVED = "This can't be saved right now.";

export interface SaverOptions {
	place: EditPlace;
	start: EditText;
	/** What the person wrote before and `start` was taken from: it goes once it is in the file. */
	draft: FileDraft | null;
	/** The text as it stands in the editor. */
	read: () => string;
	/** Another text takes the editor's place, since the file was changed elsewhere. */
	show: (text: string) => void;
	onState: (state: SaveState) => void;
	/** Saved only by `save()`. Without it, a moment after each pause: what is saved is no more than a draft then. */
	onlyAsked?: boolean;
}

const goAt = (): string => [...crypto.getRandomValues(new Uint8Array(8))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

export class FileSaver {
	/** The file as it was last seen: every save goes over this one. */
	private base: EditText;
	private read: () => string;
	private show: (text: string) => void;
	private readonly editing = goAt();
	/** Written since the last text was sent. */
	private dirty = false;
	/** Sent, and no answer yet: only then it is known to be in the file. */
	private flying = false;
	private sent: string[];
	/** The text of the last save that was asked for. */
	private askedFor: string | null = null;
	private noWayBack = false;
	/** The person chose their text over the other one, which has to be kept then. "anyway": they know that it can't be. */
	private over: boolean | "anyway";
	private keeping: number | undefined;
	private since = 0;
	private timer: number | undefined;
	private work: Promise<unknown> = Promise.resolve();
	private now: SaveState = { state: "saved" };
	private readonly watching = new AbortController();
	private gone = false;
	/** Put together with what somebody else saved, on the way of a save: it goes out once more. */
	private again = false;
	/** Nothing of it is wanted any more. */
	private ended = false;

	constructor(private readonly options: SaverOptions) {
		this.base = options.start;
		this.read = options.read;
		this.show = options.show;
		this.sent = options.draft?.sent ?? [];
		this.over = options.draft?.over ?? false;
		const { signal } = this.watching;
		void followSaves(options.place.watch, () => this.inTurn(() => this.look(signal)), signal);
	}

	/** The file's text as it was last saved or seen. */
	get text(): string { return this.base.text; }
	get state(): SaveState["state"] { return this.now.state; }
	get version(): string { return this.base.version; }

	private say(state: SaveState): void {
		if (state.state === this.now.state && (state.state === "writing" || ((state.state === "late" || state.state === "unsaved") && "loose" in this.now && state.loose === this.now.loose))) return;
		this.now = state;
		if (!this.gone) this.options.onState(state);
	}

	/** One thing at a time: a save, or a look at what somebody else saved. */
	private inTurn<T>(does: () => Promise<T>): Promise<T> {
		const next = this.work.then(does, does);
		this.work = next.catch(() => {});
		return next;
	}

	/** False where the browser has no room for the text. */
	private keep(text = this.read()): boolean {
		if (this.ended) return true;
		const kept = keepFileDraft(this.options.place.key, { by: this.editing, version: this.base.version, base: this.baseLost ? null : this.base.text, text, sent: this.sent, ...(this.over ? { over: this.over } : {}) });
		// It holds all that the one it began with held: that one would come back as another change once this is saved.
		if (kept && this.options.draft) dropSavedDraft(this.options.place.key, this.options.draft);
		return kept;
	}

	private get unsaved(): boolean { return this.dirty || this.flying || this.now.state === "asks"; }

	/** A save the person asked for is on its way: not while it can't be written, or a question stands. */
	get goes(): boolean { return this.flying && this.now.state === "writing"; }
	/** Something is in no save yet, or in none that worked: the person is asked before it closes. */
	get asksFirst(): boolean { return !this.ended && (this.dirty || this.now.state === "asks"); }
	get wasLetGo(): boolean { return this.ended; }
	/** A question stands, or the words stand only on this page: then the editor doesn't close over them. */
	get stays(): boolean { return this.now.state === "asks" || ((this.now.state === "late" || this.now.state === "refused") && this.now.loose); }

	/** The person changed something. */
	touched(): void {
		this.dirty = true;
		if (this.options.onlyAsked) {
			if (this.now.state === "saved") this.say({ state: "unsaved", loose: false });
			this.keepSoon();
			return;
		}
		if (this.now.state === "asks") {
			window.clearTimeout(this.timer);
			this.timer = window.setTimeout(() => { if (this.unsaved) this.keep(); }, PAUSE_MS);
			return;
		}
		if (this.now.state === "saved") this.say({ state: "writing" });
		// An answer can take long: until it is there nothing else is sent, and what is typed meanwhile stands in the browser.
		if (this.flying) this.keeping ??= window.setTimeout(() => { this.keeping = undefined; if (this.unsaved && !this.gone) this.keep(); }, PAUSE_MS);
		this.since ||= Date.now();
		this.soon(Math.max(0, Math.min(PAUSE_MS, this.since + LONGEST_MS - Date.now())));
	}

	private keepSoon(): void {
		window.clearTimeout(this.keeping);
		this.since ||= Date.now();
		this.keeping = window.setTimeout(() => this.rest(), Math.max(0, Math.min(PAUSE_MS, this.since + LONGEST_MS - Date.now())));
	}

	/** The person paused: what isn't in the file is in the browser at least. */
	private rest(): void {
		this.since = 0;
		if (!this.unsaved || this.gone) return;
		// Taken back to what the file has: nothing is left to save.
		if (this.now.state === "unsaved" && this.sent.length === 0 && !this.baseLost && this.read() === this.base.text) {
			this.dirty = false;
			this.arrived(this.base);
			return;
		}
		const loose = !this.keep();
		if (this.now.state === "unsaved") this.say({ state: "unsaved", loose });
	}

	private soon(ms: number): void {
		window.clearTimeout(this.timer);
		if (this.ended) return;
		this.timer = window.setTimeout(() => void this.save(), ms);
	}

	/** True once it is in the file. `all`: what is typed while it is on its way too. */
	async save(all = !this.options.onlyAsked): Promise<boolean> {
		window.clearTimeout(this.timer);
		return this.inTurn(async () => {
			this.again = true;
			while (this.dirty && (all || this.again)) {
				if (this.now.state === "asks") return false;
				if (!(await this.sendOn())) return false;
			}
			return this.now.state !== "asks";
		});
	}

	private sendOn(): Promise<boolean> {
		this.again = false;
		if (this.options.onlyAsked && (this.now.state === "unsaved" || this.now.state === "saved")) this.say({ state: "writing" });
		return this.send();
	}

	private async send(aside = false): Promise<boolean> {
		const text = this.read();
		this.dirty = false;
		this.since = 0;
		if (!aside && text === this.base.text) return this.arrived(this.base);
		// Before it goes out: stopped in this moment, the app may never have got it.
		if (!aside) {
			this.askedFor = text;
			this.sent = [...new Set([...this.sent, textMark(text)])].slice(-SENT_KEPT);
		}
		this.keep(text);
		this.flying = true;
		const late = (state: { state: "late" } | { state: "refused"; line: string }): false => {
			this.dirty = true;
			this.flying = false;
			const loose = !this.keep();
			this.say({ ...state, loose });
			// Refused and the page gone, it waits in the browser for the next time the person writes here.
			if (state.state === "late" || !this.gone || loose) this.soon(AGAIN_MS);
			return false;
		};
		let answer: Response, saved: EditSaved | null = null;
		try {
			answer = await this.post(text, aside);
			if (answer.ok) saved = (await answer.json()) as EditSaved;
		} catch {
			return late({ state: "late" });
		}
		if (saved) {
			this.flying = false;
			if (aside) return saved.kept !== false;
			this.noWayBack = saved.kept === false;
			return this.arrived({ version: saved.version, text });
		}
		const said = (await answer.json().catch(() => null)) as { code?: string; now?: EditText } | null;
		if (answer.status === 409 && said?.now) {
			this.dirty = true;
			this.flying = false;
			return this.takeIn(said.now);
		}
		if (answer.status === 409 && said?.code === "not_kept") {
			this.dirty = true;
			this.flying = this.over = false;
			this.keep();
			this.say({ state: "asks", theirs: this.base, theirsGoes: true });
			return false;
		}
		return late({ state: "refused", line: said?.code === "no_space" || said?.code === "not_editable" ? serverSentence(said) ?? NOT_SAVED : NOT_SAVED });
	}

	private post(text: string, aside: boolean, keepalive = false): Promise<Response> {
		return this.options.place.write({ from: this.base.version, text, editing: this.editing, ...(aside ? { aside } : this.over ? { over: this.over } : {}) }, keepalive);
	}

	private arrived(base: EditText): true {
		const changed = base.version !== this.base.version;
		this.base = base;
		this.over = false;
		this.sent = [];
		if (!this.dirty) {
			dropFileDraft(this.options.place.key, this.editing);
			if (this.options.draft) dropSavedDraft(this.options.place.key, this.options.draft);
			this.say(this.noWayBack ? { state: "saved", noWayBack: true } : { state: "saved" });
		} else if (this.options.onlyAsked) {
			this.say({ state: "unsaved", loose: false });
			this.keepSoon();
		}
		if (changed) this.options.place.changed();
		return true;
	}

	/** The browser had room only for the person's text, not for the one it was written over: nothing tells what they changed. */
	private get baseLost(): boolean {
		const { draft } = this.options;
		return draft?.base === null && draft.version === this.base.version && this.base.text === "";
	}

	/** The file is another by now. True where both are together in the editor, or only the other one had changed. */
	private takeIn(theirs: EditText): boolean {
		const mine = this.read();
		if (theirs.version === this.base.version) return true;
		this.over = false;
		// The person's own text, whose answer never came: what they wrote since goes over it.
		const own = this.sent.includes(textMark(theirs.text));
		const together = own ? { text: mine } : mine === this.base.text ? { text: theirs.text } : this.baseLost ? { clash: true } : mergeTexts(this.base.text, mine, theirs.text);
		if ("clash" in together) {
			this.keep(mine);
			this.say({ state: "asks", theirs });
			return false;
		}
		this.base = theirs;
		if (together.text !== mine) this.show(together.text);
		if (together.text === theirs.text) {
			this.dirty = false;
			return this.arrived(theirs);
		}
		this.dirty = this.again = true;
		this.say(this.options.onlyAsked ? { state: "unsaved", loose: false } : { state: "writing" });
		if (this.gone) this.soon(0); else this.touched();
		return true;
	}

	/** A text that was written before and is not in the file yet, or a file that changed since the page read it. */
	begin(now: EditText): void {
		if (now.version !== this.base.version) this.takeIn(now);
		else if (this.read() !== this.base.text) this.touched();
	}

	/** Both changed the same lines. The text that isn't chosen is kept among the file's earlier versions. */
	choose(which: "mine" | "theirs"): void {
		if (this.now.state !== "asks") return;
		const { theirs, onlyHere, theirsGoes } = this.now;
		void this.inTurn(async () => {
			if (which === "mine") {
				this.base = theirs;
				this.over = theirsGoes ? "anyway" : true;
				this.say({ state: "writing" });
				let sent: boolean;
				do sent = await this.sendOn(); while (sent && this.again);
				return sent;
			}
			// What is typed while it is on its way belongs to the text that is let go: it is kept too.
			do {
				if (!onlyHere && !(await this.send(true))) {
					if (this.now.state === "asks") this.say({ state: "asks", theirs, onlyHere: true });
					return false;
				}
			} while (this.dirty && !onlyHere);
			this.dirty = false;
			this.show(theirs.text);
			return this.arrived(theirs);
		});
	}

	/** Somebody else saved it: looked at as it happens, not only at the next save. */
	private async look(signal: AbortSignal): Promise<void> {
		const now = await this.options.place.read(signal);
		if (this.now.state === "asks") {
			// Saved once more while the question stands: it is about the newest one.
			if (now.version !== this.now.theirs.version) {
				this.keep();
				this.say({ state: "asks", theirs: now });
			}
		} else if (now.version !== this.base.version) this.takeIn(now);
	}

	/** The person doesn't want what they wrote: the file stays as it was saved last. */
	letGo(): void {
		this.ended = true;
		this.dirty = false;
		window.clearTimeout(this.timer);
		window.clearTimeout(this.keeping);
		this.now = { state: "saved" };
		dropFileDraft(this.options.place.key, this.editing);
		if (this.options.draft) dropSavedDraft(this.options.place.key, this.options.draft);
	}

	/** The editor goes. What isn't in the file yet is kept in the browser, and saved behind it where a save was asked for. */
	leave(): void {
		let text = this.read();
		this.read = () => text;
		this.show = (other) => { text = other; };
		this.gone = true;
		this.watching.abort();
		window.clearTimeout(this.keeping);
		if (!this.unsaved || this.ended) return;
		const loose = !this.keep(text);
		// Kept, it waits for the next time the person writes here. Words that would be lost go into the file all the same.
		if (this.options.onlyAsked && !loose && this.dirty && this.now.state !== "late" && this.now.state !== "refused") return this.options.place.leftUnsaved?.(false);
		void this.save().then((saved) => { if (!saved) this.options.place.leftUnsaved?.(loose); });
	}

	/** What isn't in the file yet is in the browser at least. */
	keepNow(): void { if (this.unsaved) this.keep(); }

	/** Once no save is on its way. */
	settled(): Promise<unknown> { return this.inTurn(async () => {}); }

	/** The page itself goes: a save that was asked for gets one last try, which the browser finishes by itself. What was written since is only kept. */
	pageGoes(): void {
		if (!this.unsaved || this.ended) return;
		this.keep();
		const text = this.options.onlyAsked ? this.askedFor : this.read();
		if (this.now.state === "unsaved" || text === null) return;
		if (this.now.state !== "asks" && text.length * 3 < LAST_BYTES) void this.post(text, false, true).catch(() => {});
	}
}
