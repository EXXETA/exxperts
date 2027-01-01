import { type FormEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { dropPrompt, keepPrompt, type SavedPrompt } from "../saved-prompts";
import { confirmDialog } from "./confirm-dialog";
import { ChevronRightIcon, CloseIcon } from "./icons";
import { useEscapeKey } from "./use-escape-key";
import { t } from "../words";

export const SAVED_PROMPTS = "Saved prompts";
const SAVE_FIRST = "Save a prompt…", SAVE_OR_EDIT = "Save or edit prompts…";
const messageOf = (error: unknown) => (error instanceof Error && error.message ? error.message : "Something went wrong. Try again.");

/** The saved prompts in the "/" list, after the skills; `from` is the place of their first row in the whole list. */
export function SavedPromptRows({ prompts, from, activeIndex, hasAny, onHover, onSelect, onEdit }: { prompts: readonly SavedPrompt[]; from: number; activeIndex: number; /** Some are saved, whether or not they fit. */ hasAny: boolean; onHover: (index: number) => void; onSelect: (prompt: SavedPrompt) => void; /** None where the text typed is no way to it. */ onEdit?: () => void }) {
	const row = (index: number, pick: () => void) => ({
		role: "option",
		"aria-selected": index === activeIndex,
		className: `mention-row skill-pick-row${index === activeIndex ? " sel" : ""}`,
		ref: index === activeIndex ? (node: HTMLDivElement | null) => node?.scrollIntoView({ block: "nearest" }) : undefined,
		// mousedown, not click: before the box loses the focus.
		onMouseDown: (event: { preventDefault: () => void }) => { event.preventDefault(); pick(); },
		onMouseEnter: () => onHover(index),
	});
	return (
		<>
			{prompts.length > 0 && <div className="pop-kicker">{SAVED_PROMPTS}</div>}
			{prompts.map((prompt, at) => (
				<div key={prompt.id} {...row(from + at, () => onSelect(prompt))}>
					<span className="skill-pick-name">{prompt.name}</span>
					<span className="skill-pick-description" title={prompt.text}>{prompt.text}</span>
				</div>
			))}
			{onEdit && <div {...row(from + prompts.length, onEdit)}><span className="saved-prompts-more">{hasAny ? SAVE_OR_EDIT : SAVE_FIRST}</span></div>}
		</>
	);
}

/** The window they are written, changed and deleted in: the list of them, or one at a time. `words`: what a new one starts with. */
export function SavedPromptsWindow({ prompts: read, words, onClose }: { prompts: readonly SavedPrompt[]; words: string; onClose: () => void }) {
	const [prompts, setPrompts] = useState(read);
	const [open, setOpen] = useState<SavedPrompt | "new" | null>(read.length === 0 ? "new" : null);
	const changed = useRef(false);
	const leave = async (then: () => void) => {
		if (changed.current && !(await confirmDialog({ title: "Leave without saving?", body: "What you changed here is lost.", confirmLabel: "Leave", cancelLabel: "Stay", danger: true }))) return;
		changed.current = false;
		then();
	};
	useEscapeKey(() => void leave(onClose));
	const done = (now: SavedPrompt[]) => {
		changed.current = false;
		setPrompts(now);
		// The first one saved leads back to the chat: there is nothing else to do here.
		if (read.length === 0) onClose(); else setOpen(null);
	};
	return createPortal(
		<div className="room-settings-overlay create-room-overlay" role="dialog" aria-modal="true" aria-label={SAVED_PROMPTS} onMouseDown={(event) => { if (event.target === event.currentTarget) void leave(onClose); }}>
			<div className="sched-dialog create-room-modal saved-prompts">
				<header>
					<h2>{open === null ? SAVED_PROMPTS : open === "new" ? "Save a prompt" : "Edit prompt"}</h2>
					<button type="button" className="sched-close" onClick={() => void leave(onClose)} aria-label="Close"><CloseIcon size={16} /></button>
				</header>
				{open === null ? (
					<>
						<ul className="saved-prompts-list">
							{prompts.map((prompt) => <li key={prompt.id}><button type="button" onClick={() => setOpen(prompt)}><span>{prompt.name}</span><small>{prompt.text}</small><ChevronRightIcon size={16} /></button></li>)}
							{prompts.length === 0 && <li className="saved-prompts-none">Nothing is saved.</li>}
						</ul>
						<footer className="create-room-actions"><button type="button" className="rs-btn rs-btn-primary" autoFocus onClick={() => setOpen("new")}>New prompt</button></footer>
					</>
				) : (
					<PromptForm key={open === "new" ? "new" : open.id} prompt={open === "new" ? { name: "", text: words } : open} onChange={() => { changed.current = true; }} onDone={done} onCancel={() => void leave(read.length === 0 ? onClose : () => setOpen(null))} />
				)}
			</div>
		</div>,
		document.body,
	);
}

function PromptForm({ prompt, onChange, onDone, onCancel }: { prompt: { id?: string; name: string; text: string }; onChange: () => void; onDone: (prompts: SavedPrompt[]) => void; onCancel: () => void }) {
	const [name, setName] = useState(prompt.name), [text, setText] = useState(prompt.text);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const work = async (does: () => Promise<SavedPrompt[]>) => {
		setBusy(true);
		setError(null);
		try {
			onDone(await does());
		} catch (failure) {
			setError(messageOf(failure));
			setBusy(false);
		}
	};
	// Only what was changed here goes: another window may have changed the rest since this one was opened.
	const changes = { ...(name === prompt.name ? {} : { name }), ...(text === prompt.text ? {} : { text }) };
	const save = (event: FormEvent) => {
		event.preventDefault();
		if (!busy && text.trim()) void work(() => keepPrompt(prompt.id ? { id: prompt.id, ...changes } : { name, text }));
	};
	const remove = async () => {
		if (await confirmDialog({ title: `Delete “${prompt.name}”?`, body: "The prompt is deleted. What you sent with it stays in its chats.", confirmLabel: "Delete", cancelLabel: "Keep it", danger: true })) void work(() => dropPrompt(prompt.id!));
	};
	return (
		<form className="create-room-form" onSubmit={save}>
			<div className="sched-fields">
				<label className="sched-field create-room-field">
					<strong>Prompt</strong>
					<textarea className="sched-input saved-prompts-text" rows={6} autoFocus placeholder="What you write again and again" value={text} onChange={(event) => { setText(event.target.value); onChange(); }} onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) save(event); }} />
					<small className="sched-hint">{t("Write what changes each time in braces, like {example}.", { example: "{client}" })}</small>
				</label>
				<label className="sched-field create-room-field">
					<strong>Name</strong>
					<input className="sched-input create-room-input" type="text" maxLength={60} placeholder="Named after its first words" value={name} onChange={(event) => { setName(event.target.value); onChange(); }} />
				</label>
				{error && <p className="sched-line is-bad" role="alert">{error}</p>}
			</div>
			<footer className="create-room-actions">
				{prompt.id && <button type="button" className="rs-btn rs-btn-quiet saved-prompts-delete" disabled={busy} onClick={() => void remove()}>Delete</button>}
				<button type="button" className="rs-btn" disabled={busy} onClick={onCancel}>Cancel</button>
				<button type="submit" className="rs-btn rs-btn-primary" disabled={busy || !text.trim()}>Save</button>
			</footer>
		</form>
	);
}
