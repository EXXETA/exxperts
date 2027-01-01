import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { EditorState, type Command, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { useFileZoom } from "../file-previews/file-zoom";
import { EditTools } from "./edit-tools";
import { markdownForm } from "./markdown-page";
import type { PageForm } from "./page-form";
import { plainForm } from "./plain-page";
import { editedText } from "./text-lines";

/** A text a person writes on, with its tools: the page alone. Where the text comes from and how it is saved is its host's. */

/** `page`: Markdown as formatted text; else the text as it is written, with line numbers for code. */
export type WritingAs = "page" | "code" | "words";

/** What the host has of the page, from its first moment to its last. */
export interface WritingHandle {
	/** The text as it stands on the page now. */
	read: () => string;
	/** Another text takes its place, as when the file was changed elsewhere; what the person typed since isn't undone by it. */
	show: (text: string) => void;
	focus: () => void;
	/** How far down it is read. */
	top: () => number;
}

export interface WritingPageProps {
	/** The text at first; another one goes through the handle. */
	text: string;
	as: WritingAs;
	/** What a screen reader calls the page. */
	name: string;
	/** How far down it opens. */
	top?: number;
	/** The line it opens at instead, with the cursor in it. */
	line?: number;
	/** At the end of the tools: whether it is saved. */
	end: ReactNode;
	/** Between the tools and the page. */
	children?: ReactNode;
	/** The person changed something, by typing, a tool or Undo. */
	onTyped: () => void;
	/** The person asks for a save with the usual keys. */
	onSave: () => void;
	/** Called once with the page as it stands, before it is painted; what it gives back is called as the page goes, while the text can still be read. */
	bind: (page: WritingHandle) => () => void;
}

const ALIGNED = /\S {3,}\S|\t/;
const plainOf = (text: string, as: WritingAs): PageForm => plainForm(text, as === "code" ? "file-code file-edit" : `file-plain file-edit${ALIGNED.test(text) ? " is-aligned" : ""}`); // not shown

/** Another text in the place of the one in the editor: only what differs moves, so the cursor and what Undo knows stay. */
function showOther(view: EditorView, other: EditorState["doc"]): void {
	const { doc } = view.state;
	const start = doc.content.findDiffStart(other.content);
	if (start === null) return;
	let { a, b } = doc.content.findDiffEnd(other.content)!;
	const over = start - Math.min(a, b);
	if (over > 0) { a += over; b += over; }
	view.dispatch(view.state.tr.replace(start, a, other.slice(start, b)).setMeta("addToHistory", false));
	// Lists and tables may join in another way than they stand in the file: then the page is taken whole.
	if (!view.state.doc.eq(other)) view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, other.content).setMeta("addToHistory", false));
}

/** Where the cursor stands in the text: a sign no file has is written there and looked for. */
const HERE = "\uE0C5";
function placeInText({ selection, tr }: EditorState, write: PageForm["write"]): number {
	if (!selection.$head.parent.inlineContent) return 0;
	return Math.max(0, write(tr.insertText(HERE, selection.head).doc).indexOf(HERE));
}
/** The same place in another text: beside what stands around it in both. */
function placeInOther(text: string, at: number, other: string): number {
	let same = 0, back = 0;
	const least = Math.min(text.length, other.length);
	while (same < least && text[same] === other[same]) same += 1;
	while (back < least - same && text[text.length - 1 - back] === other[other.length - 1 - back]) back += 1;
	return at <= same ? Math.min(at, other.length) : at >= text.length - back ? at + other.length - text.length : same;
}

/** How far down a line of the text will be: measured on one line, before the text is there. */
function topOfLine(scroller: HTMLElement, line: number): number {
	if (line === 0) return 0;
	const page = document.createElement("div"), one = document.createElement("div");
	page.className = "file-code file-edit";
	page.style.cssText = "position:absolute;visibility:hidden";
	one.className = "file-code-line";
	one.textContent = "0";
	page.append(one);
	scroller.append(page);
	// What a length on screen is in the scroller's own measure, which its zoom changes.
	const zoom = scroller.getBoundingClientRect().height / scroller.offsetHeight || 1, { top, height } = one.getBoundingClientRect();
	const above = top - page.getBoundingClientRect().top;
	page.remove();
	return (above + line * height) / zoom;
}

/** Seen above the line it opens at. */
const LINES_ABOVE = 2;
function placeOfLine(doc: EditorState["doc"], line: number): number {
	let place = 1;
	for (let n = 0; n < Math.min(line, doc.childCount - 1); n++) place += doc.child(n).nodeSize;
	return place;
}

export function WritingPage({ text, as, name, top = 0, line, end, children, onTyped, onSave, bind }: WritingPageProps) {
	const holder = useRef<HTMLDivElement | null>(null);
	const view = useRef<EditorView | null>(null);
	const [state, setState] = useState<EditorState | null>(null);
	const [page, setPage] = useState(false);
	const zoom = useFileZoom();
	const typed = useRef(onTyped);
	typed.current = onTyped;

	// Before the first paint, so the file never leaves the screen.
	useLayoutEffect(() => {
		let lines = editedText(text);
		let form = (as === "page" ? markdownForm(lines.text) : null) ?? plainOf(lines.text, as === "page" ? "code" : as);
		let write = form.write;
		setPage(as === "page" && form.className.includes("md"));
		const attributes = (className: string, asCode: boolean) => ({ class: className, role: "textbox", "aria-multiline": "true", "aria-label": name, spellcheck: asCode ? "false" : "true" });
		const editor = view.current = new EditorView(holder.current!, {
			state: EditorState.create({ doc: form.doc, plugins: form.plugins }),
			attributes: attributes(form.className, as === "code"),
			dispatchTransaction(change) {
				editor.updateState(editor.state.apply(change));
				setState(editor.state);
				if (change.docChanged && change.getMeta("addToHistory") !== false) typed.current();
			},
		});
		/** What scrolls: the page itself, or what stands around a plain text. */
		let scroller = editor.dom.classList.contains("file-markdown-page") ? editor.dom : holder.current!;
		const leave = bind({
			read: () => lines.back(write(editor.state.doc)),
			show: (other) => {
				const now = editedText(other), next = form.again(now.text);
				if (next) {
					lines = now;
					showOther(editor, next.doc);
					write = next.write(editor.state.doc);
					return;
				}
				// No page can be made of it: it is shown as it is written, as it would open.
				const at = placeInOther(write(editor.state.doc), placeInText(editor.state, write), now.text);
				lines = now;
				form = plainOf(lines.text, "code");
				write = form.write;
				const plain = EditorState.create({ doc: form.doc, plugins: form.plugins }), before = lines.text.slice(0, at), row = before.split("\n").length - 1;
				editor.dom.style.zoom = "";
				editor.setProps({ attributes: attributes(form.className, true), state: plain.apply(plain.tr.setSelection(TextSelection.create(plain.doc, placeOfLine(plain.doc, row) + before.length - before.lastIndexOf("\n") - 1))) });
				scroller = holder.current!;
				setPage(false);
				setState(editor.state);
				// Its letters are as large as they stay only once the panel shows it as a text.
				requestAnimationFrame(() => { scroller.scrollTop = topOfLine(scroller, Math.max(0, row - LINES_ABOVE)); });
			},
			focus: () => editor.focus(),
			top: () => scroller.scrollTop,
		});
		setState(editor.state);
		if (line !== undefined) top = topOfLine(scroller, Math.max(0, line - LINES_ABOVE));
		scroller.scrollTop = top;
		// The cursor stands at the first words on screen; on a phone the keyboard waits for the person's own press.
		const box = scroller.getBoundingClientRect();
		const at = editor.posAtCoords({ left: box.left + 40, top: box.top + 24 });
		editor.dispatch(editor.state.tr.setSelection(line !== undefined ? TextSelection.near(editor.state.doc.resolve(placeOfLine(editor.state.doc, line))) : top > 0 && at ? TextSelection.near(editor.state.doc.resolve(at.pos)) : TextSelection.atStart(editor.state.doc)));
		if (window.matchMedia("(hover: hover)").matches) editor.focus();
		scroller.scrollTop = top;
		return () => {
			leave();
			editor.destroy();
		};
		// One editor for one go at a text: another text, or another go, is another component.
	}, []);

	useEffect(() => { if (page && view.current) view.current.dom.style.zoom = String(zoom); }, [zoom, page]);

	const run = (command: Command) => {
		const editor = view.current!;
		command(editor.state, editor.dispatch, editor);
		editor.focus();
	};
	const onKeyDown = (event: React.KeyboardEvent) => {
		if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "s") {
			event.preventDefault();
			onSave();
		}
	};

	return (
		<>
			<EditTools state={state} page={page} end={end} run={run} onBack={() => view.current?.focus()} />
			{children}
			<div className="artifact-viewer-body file-view-body" onKeyDown={onKeyDown}>
				<div className={page ? "file-markdown" : "file-text"} style={page ? undefined : { zoom }} ref={holder} />
			</div>
		</>
	);
}
