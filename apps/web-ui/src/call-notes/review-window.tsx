import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { NotesDraft, SaidLine, ToDo, WaitingNotes } from "../../../web-server/src/call-notes/shapes";
import { EMPTY_DRAFT } from "../../../web-server/src/call-notes/shapes";
import { confirmDialog } from "../components/confirm-dialog";
import { containTab } from "../components/contain-tab";
import { CloseIcon, PlusIcon } from "../components/icons";
import { useEscapeKey } from "../components/use-escape-key";
import { callLength } from "../voice/call-line";
import { language, languageTag, plural, said, t } from "../words";
import { SaidWords } from "./said-words";
import { WhoSpoke } from "./who-spoke";

const PAGES = [["notes", "Notes"], ["said", "What was said"]] as const;

/** Whether every word is kept, as the person last chose it; kept until they choose otherwise, or nobody finds the words again. */
const WORDS_KEY = "exxperts.callNotes.withoutWords";
const keepsWords = (): boolean => { try { return localStorage.getItem(WORDS_KEY) !== "1"; } catch { return true; } };
const rememberWords = (kept: boolean): void => { try { if (kept) localStorage.removeItem(WORDS_KEY); else localStorage.setItem(WORDS_KEY, "1"); } catch { /* It is asked again the next time. */ } };

/** A field as tall as its words. */
function Words({ value, label, placeholder, className, longest, onChange, onEnter, onEmptied, focus }: { value: string; label: string; placeholder?: string; longest?: number; className?: string; onChange(value: string): void; onEnter?(): void; onEmptied?(): void; focus?: boolean }) {
	const field = useRef<HTMLTextAreaElement>(null);
	useLayoutEffect(() => {
		const at = field.current!;
		at.style.height = "0";
		at.style.height = `${at.scrollHeight}px`;
	}, [value]);
	useEffect(() => { if (focus) field.current!.focus(); }, []);
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key === "Enter" && !event.shiftKey && onEnter) { event.preventDefault(); onEnter(); }
		if (event.key === "Backspace" && !value && onEmptied) { event.preventDefault(); onEmptied(); }
	};
	return <textarea ref={field} rows={1} maxLength={longest} className={`call-notes-field${className ? ` ${className}` : ""}`} aria-label={label} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} onKeyDown={onKeyDown} />;
}

/** A list the person changes in place: Enter makes the next line, an emptied line goes. */
function Lines<Item>({ title, add, items, empty, words, draw, onChange }: { title: string; add: string; items: readonly Item[]; empty: Item; words(item: Item): string; draw(item: Item, set: (item: Item) => void, more: { onEnter(): void; onEmptied(): void; focus: boolean }): React.ReactNode; onChange(items: Item[]): void }) {
	const [focus, setFocus] = useState(-1);
	const insert = (at: number) => { onChange([...items.slice(0, at), empty, ...items.slice(at)]); setFocus(at); };
	const without = (at: number) => onChange(items.filter((_, index) => index !== at));
	return (
		<section className="call-notes-part" aria-label={title}>
			<h3>{title}</h3>
			<ul>
				{items.map((item, at) => (
					<li key={`${items.length} ${at}`}>
						{draw(item, (next) => onChange(items.map((one, index) => (index === at ? next : one))), { onEnter: () => insert(at + 1), onEmptied: () => without(at), focus: focus === at })}
						<button type="button" className="icon-btn call-notes-out" aria-label={`Take out: ${words(item) || "empty line"}`} title="Take it out" onClick={() => without(at)}><CloseIcon size={14} /></button>
					</li>
				))}
				<li className="call-notes-more"><button type="button" onClick={() => insert(items.length)}><PlusIcon size={14} /> {add}</button></li>
			</ul>
		</section>
	);
}

/**
 * What the room's AI wrote of a recording, for the person to put right. Nothing of it is in the room yet: Save puts the notes
 * among its Files and, where the switch says so, the decisions and to-dos into its memory.
 */
export function ReviewNotes({ notes, other, refused, roomName, learns, onDraft, onSave, onAgain, onCount, onDiscard, onClose }: {
	notes: WaitingNotes;
	/** The notes with what was changed in another window. */
	other: NotesDraft | null;
	/** Why the last change isn't kept, "" where it is. */
	refused: string;
	roomName: string;
	/** The room has a memory that is on. */
	learns: boolean;
	/** `was`: as they were before. */
	onDraft(draft: NotesDraft, was: NotesDraft): void;
	onSave(draft: NotesDraft, how: { remember: boolean; words: boolean }): Promise<void>;
	/** Write them once more, after it failed or somebody else said it. */
	onAgain(): void;
	/** So many people spoke. */
	onCount(count: number): Promise<SaidLine[]>;
	onDiscard(): Promise<void>;
	onClose(): void;
}) {
	const [draft, setDraft] = useState<NotesDraft>(notes.draft ?? EMPTY_DRAFT);
	const [remember, setRemember] = useState(learns), [words, setWords] = useState(keepsWords), [page, setPage] = useState<"notes" | "said">(notes.draft ? "notes" : "said");
	const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
	const card = useRef<HTMLElement>(null);
	useEffect(() => { card.current?.focus(); }, []);
	useEffect(() => {
		if (!notes.draft || notes.step === "writing") return;
		setDraft(notes.draft);
		setPage("notes");
	}, [notes.step]);
	useEffect(() => { if (other) setDraft(other); }, [other]);
	useEscapeKey(() => {
		if (busy) return;
		// A name that is still being typed is kept when its field is left.
		(document.activeElement as HTMLElement | null)?.blur();
		onClose();
	});
	/** The notes as they are now, for an answer that comes later than it was asked for. */
	const latest = useRef(draft);
	latest.current = draft;
	const change = (part: Partial<NotesDraft> | ((now: NotesDraft) => Partial<NotesDraft>)) => {
		const now = latest.current, next = { ...now, ...(typeof part === "function" ? part(now) : part) };
		latest.current = next;
		setDraft(next);
		onDraft(next, now);
	};
	const save = async () => {
		setBusy(true);
		setProblem("");
		rememberWords(words);
		try { await onSave(draft, { remember, words }); } catch (error) { setProblem((error as Error).message || "They couldn't be saved. Try again."); setBusy(false); }
	};
	const discard = async () => {
		if (!(await confirmDialog({ title: "Throw these notes away?", body: "What was said goes too. It can't be brought back.", confirmLabel: "Throw away", danger: true }))) return;
		setBusy(true);
		await onDiscard().catch((error: Error) => { setProblem(error.message); setBusy(false); });
	};
	const kept = draft.decisions.filter((one) => one.trim()).length + draft.todos.filter((one) => one.what.trim()).length;
	/** What is typed meanwhile would be gone with the notes that come. */
	const still = notes.step === "writing" ? { inert: "" } : {};
	const missed = notes.said.filter((one) => one.lost).length;
	const day = new Date(notes.since).toLocaleDateString(language() === "en" ? "en-GB" : languageTag(), { weekday: "long", day: "numeric", month: "long" });
	return (
		<div className="room-settings-overlay sched-overlay">
			<section ref={card} className="sched-dialog call-notes-review" role="dialog" aria-modal="true" aria-label="Notes from a recording" tabIndex={-1} onKeyDown={(event) => containTab(event, card.current)}>
				<header>
					<div {...still}>
						<Words value={draft.title} label="Title" placeholder="What it was about" className="is-title" longest={90} onChange={(title) => change({ title })} />
						<p>{day}, {callLength(notes.seconds)}{notes.file ? `, ${t("from {file}", { file: notes.file })}` : ""}</p>
					</div>
					<button type="button" className="sched-close" aria-label="Close" title="Close. The notes wait in the room." disabled={busy} onClick={onClose}><CloseIcon size={16} /></button>
				</header>
				<div className="call-notes-pages" role="tablist" aria-label="Notes from a recording" onKeyDown={(event) => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { const next = event.currentTarget.querySelector<HTMLElement>('[aria-selected="false"]')!; next.click(); next.focus(); } }}>
					{PAGES.map(([id, name]) => <button key={id} type="button" role="tab" aria-selected={page === id} tabIndex={page === id ? 0 : -1} onClick={() => setPage(id)}>{name}</button>)}
				</div>
				{notes.step === "writing" && <p className="sched-line call-notes-step" role="status">Writing the notes…</p>}
				{notes.step === "failed" && <p className="sched-line is-bad call-notes-step" role="alert">{said(notes.trouble ?? "")} <button type="button" className="rs-btn rs-btn-sm" onClick={onAgain}>Try again</button></p>}
				{notes.unread && <p className="sched-line is-bad call-notes-step" role="alert">What was said can't be read right now.</p>}
				{missed > 0 && <p className="sched-line call-notes-step" role="status">{plural(missed, "{n} passage couldn't be understood. It is marked under What was said.|{n} passages couldn't be understood. They are marked under What was said.")}</p>}
				{page === "said" ? (
					<div className="sched-fields call-notes-fields" role="tabpanel" aria-label="What was said"><SaidWords said={notes.said} people={draft.people} /></div>
				) : <div className="sched-fields call-notes-fields" role="tabpanel" aria-label="Notes" {...still}>
					<WhoSpoke said={notes.said} draft={draft} onChange={change} onCount={notes.canCount && notes.step !== "writing" ? onCount : undefined} onAgain={onAgain} />
					<section className="call-notes-part" aria-label="Summary">
						<h3>Summary</h3>
						<Words value={draft.summary} label="Summary" placeholder="What came of it" onChange={(summary) => change({ summary })} />
					</section>
					<Lines title="Decisions" add="Add a decision" items={draft.decisions} empty="" words={(one) => one} onChange={(decisions) => change({ decisions })}
						draw={(one, set, more) => <Words value={one} label="Decision" onChange={set} {...more} />} />
					<Lines<ToDo> title="To-dos" add="Add a to-do" items={draft.todos} empty={{ what: "", who: "", by: "" }} words={(one) => one.what} onChange={(todos) => change({ todos })}
						draw={(one, set, more) => (
							<>
								<Words value={one.what} label="To-do" onChange={(what) => set({ ...one, what })} {...more} />
								<span className="call-notes-who">
									<input aria-label={`Who does it: ${one.what}`} placeholder="Who" maxLength={200} value={one.who} size={Math.max(4, one.who.length)} onChange={(event) => set({ ...one, who: event.target.value })} />
									<input aria-label={`By when: ${one.what}`} placeholder="By when" maxLength={200} value={one.by} size={Math.max(7, one.by.length)} onChange={(event) => set({ ...one, by: event.target.value })} />
								</span>
							</>
						)} />
					{draft.open.length > 0 && <Lines title="Still open" add="Add a question" items={draft.open} empty="" words={(one) => one} onChange={(still) => change({ open: still })}
						draw={(one, set, more) => <Words value={one} label="Open question" onChange={set} {...more} />} />}
				</div>}
				<footer className="call-notes-foot">
					<div>
						{learns && <label><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} /> {roomName} remembers the decisions and to-dos</label>}
						<label><input type="checkbox" checked={words} onChange={(event) => setWords(event.target.checked)} /> Keep what was said too, in a file of its own</label>
					</div>
					{(problem || refused) && <p className="sched-line is-bad" role="alert">{problem || refused}</p>}
					<div className="call-notes-acts">
						<button type="button" className="rs-btn rs-btn-danger" disabled={busy} onClick={() => void discard()}>Throw away</button>
						<button type="button" className="rs-btn rs-btn-primary" disabled={busy || notes.step === "writing" || (!draft.title.trim() && !draft.summary.trim() && kept === 0 && !words)} onClick={() => void save()}>Save notes</button>
					</div>
				</footer>
			</section>
		</div>
	);
}
