import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { redo, redoDepth, undo, undoDepth } from "prosemirror-history";
import type { Command, EditorState } from "prosemirror-state";
import { chordHeld, chordWords, isMacPlatform } from "../../platform";
import { ChevronDownIcon, CloseIcon } from "../icons";
import { RoomMenu } from "../room-menu";
import { BoldIcon, BulletsIcon, ItalicIcon, LinkIcon, NumbersIcon, RedoIcon, TableIcon, TicksIcon, UndoIcon } from "./edit-icons";
import { asAddress, type BlockKind, blockKind, insertTable, isMarked, linkHere, listKind, removeLink, setBlock, setLink, setList, toggle } from "./markdown-commands";
import { marks } from "./markdown-schema";
import { addColumn, addRow, deleteColumn, deleteRow, deleteTable, inTable } from "./table-edit";
import { t } from "../../words";

/** The line of tools while a file is written on, where the line about the file stood. */

const keyed = (name: string, key: string, shift = false): string => `${name} (${chordWords(key, shift)})`;

const KINDS: [BlockKind, string][] = [["text", "Text"], ["h1", "Title"], ["h2", "Heading"], ["h3", "Small heading"], ["quote", "Quote"], ["code", "Code"]];
const NAMES: Record<BlockKind, string> = { ...(Object.fromEntries(KINDS) as Record<BlockKind, string>), written: "As written", table: "Text" };

function Tool({ name, on, disabled, onPick, children }: { name: string; on?: boolean; disabled?: boolean; onPick: () => void; children: ReactNode }) {
	// The press leaves the keys, and what is marked, in the text.
	return <button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label={name.replace(/ \(.*$/, "")} title={name} aria-pressed={on} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={onPick}>{children}</button>;
}

/** The address of a link, typed in the tools' own place. */
function LinkField({ href, onSet, onRemove, onLeave }: { href: string; onSet: (address: string) => void; onRemove?: () => void; onLeave: () => void }) {
	const [typed, setTyped] = useState(href);
	const field = useRef<HTMLInputElement | null>(null);
	useEffect(() => { field.current?.focus(); field.current?.select(); }, []);
	const address = asAddress(typed);
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key === "Enter" && address) { event.preventDefault(); onSet(address); }
		// Its own Escape: the file stays open for writing.
		if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); event.nativeEvent.stopImmediatePropagation(); onLeave(); }
	};
	return (
		<div className="file-bar file-edit-bar" role="group" aria-label="Link">
			<input ref={field} className="assets-rename-input file-edit-address" type="text" inputMode="url" value={typed} placeholder="Paste or type an address" aria-label="Address" spellCheck={false} onChange={(event) => setTyped(event.target.value)} onKeyDown={onKeyDown} />
			{onRemove && <button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" onClick={onRemove}>Remove link</button>}
			<button type="button" className="rs-btn rs-btn-sm" disabled={!address} onClick={() => address && onSet(address)}>Set</button>
			<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label="Cancel" title="Cancel" onClick={onLeave}><CloseIcon size={16} /></button>
		</div>
	);
}

export function EditTools({ state, page, end, run, onBack }: { state: EditorState | null; page: boolean; /** The last thing in the line: whether it is saved. */ end: ReactNode; run: (command: Command) => void; onBack: () => void }) {
	const [linking, setLinking] = useState<{ href: string; there: boolean } | null>(null);
	const link = () => { if (state) { const there = linkHere(state); setLinking({ href: there?.href ?? "", there: !!there }); } };
	useEffect(() => {
		if (!page) return;
		const onKeyDown = (event: globalThis.KeyboardEvent) => {
			// With Shift: without it the key finds a room, everywhere in the app.
			if (chordHeld(event) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "k" && (event.target as HTMLElement).closest?.(".file-edit")) { event.preventDefault(); event.stopPropagation(); link(); }
		};
		document.addEventListener("keydown", onKeyDown, true);
		return () => document.removeEventListener("keydown", onKeyDown, true);
	});
	if (!state) return <div className="file-bar file-edit-bar" />;
	if (linking) {
		const leave = (command?: Command) => { setLinking(null); if (command) run(command); else onBack(); };
		return <LinkField href={linking.href} onSet={(address) => leave(setLink(address))} {...(linking.there ? { onRemove: () => leave(removeLink) } : {})} onLeave={() => leave()} />;
	}
	const kind = page ? blockKind(state) : "text", list = page ? listKind(state) : null;
	// In a box of code or of words kept as written nothing has a look of its own.
	const bare = kind === "code" || kind === "written", table = page && inTable(state);
	return (
		<div className="file-bar file-edit-bar" role="toolbar" aria-label="Writing">
			{page && (
				<div className="file-edit-tools">
					<RoomMenu label="Kind of text" face={<><span>{NAMES[kind]}</span><ChevronDownIcon size={12} /></>} items={KINDS.map(([each, name]) => ({ label: name, disabled: table || kind === "written", onPick: () => run(setBlock(each)) }))} />
					<Tool name={keyed(t("Bold"), "B")} on={!bare && isMarked(state, marks.strong)} disabled={bare} onPick={() => run(toggle(marks.strong))}><BoldIcon /></Tool>
					<Tool name={keyed(t("Italic"), "I")} on={!bare && isMarked(state, marks.em)} disabled={bare} onPick={() => run(toggle(marks.em))}><ItalicIcon /></Tool>
					<Tool name={keyed(t("Link"), "K", true)} on={!bare && linkHere(state) !== null} disabled={bare} onPick={link}><LinkIcon /></Tool>
					<Tool name={keyed(t("Bullets"), "8", true)} on={list === "bullets"} disabled={bare || table} onPick={() => run(setList("bullets"))}><BulletsIcon /></Tool>
					<Tool name={keyed(t("Numbers"), "7", true)} on={list === "numbers"} disabled={bare || table} onPick={() => run(setList("numbers"))}><NumbersIcon /></Tool>
					<Tool name={keyed(t("Checklist"), "9", true)} on={list === "ticks"} disabled={bare || table} onPick={() => run(setList("ticks"))}><TicksIcon /></Tool>
					{table ? (
						<RoomMenu label="Table" mark={<TableIcon />} items={[
							{ label: "Add a row below", onPick: () => run(addRow) },
							{ label: "Add a column to the right", onPick: () => run(addColumn) },
							{ label: "Delete this row", apart: true, disabled: !deleteRow(state), onPick: () => run(deleteRow) },
							{ label: "Delete this column", disabled: !deleteColumn(state), onPick: () => run(deleteColumn) },
							{ label: "Delete the table", onPick: () => run(deleteTable) },
						]} />
					) : <Tool name={t("Table")} disabled={!insertTable(state)} onPick={() => run(insertTable)}><TableIcon /></Tool>}
				</div>
			)}
			<div className="file-edit-tools">
				<Tool name={keyed(t("Undo"), "Z")} disabled={undoDepth(state) === 0} onPick={() => run(undo)}><UndoIcon /></Tool>
				<Tool name={isMacPlatform() ? keyed(t("Redo"), "Z", true) : keyed(t("Redo"), "Y")} disabled={redoDepth(state) === 0} onPick={() => run(redo)}><RedoIcon /></Tool>
			</div>
			{end}
		</div>
	);
}
