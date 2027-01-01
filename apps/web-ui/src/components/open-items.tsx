import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { tick, tickFailed, tickOf, tickSaves, tickWaits } from "../home-items";
import { ChangedMeanwhile, saveTypedOver } from "../memory-entries-api";
import { discreet, isPersonal } from "../personal-words";
import { useRemoteClientContext } from "../remote-client-context";
import type { PersistentAgentId, PersistentAgentStatus } from "../types";
import type { HomeView } from "../../../web-server/src/home-view";
import { noteInWords } from "../../../web-server/src/memory-shown-words";
import { roomControls } from "../../../web-server/src/shared-room-label";
import { PencilIcon } from "./icons";

export type OpenItem = HomeView["open"][number]["items"][number];

/** An open item's words, and the pencil that changes them where they stand. Enter or leaving keeps the change, Escape drops it. */
function ItemWords({ roomId, id, text, written = text, mayChange, notTicked, waits }: { /** Its tick could not be saved. */ notTicked?: boolean; /** Its tick is saved once there is a connection. */ waits?: boolean; roomId: PersistentAgentId; id: string; text: string; /** As the note has them, with its marks: what is changed. */ written?: string; mayChange: boolean }) {
	const [draft, setDraft] = useState<string | null>(null);
	// The words just saved, until they are read again.
	const [saved, setSaved] = useState<string | null>(null);
	const [state, setState] = useState<"rests" | "saving" | "failed" | "changed">("rests");
	const box = useRef<HTMLTextAreaElement>(null), pencil = useRef<HTMLButtonElement>(null);
	const over = useRef<string>();
	const editing = draft !== null;
	// The focus goes back as the pencil is drawn: after a save, a frame may come before it.
	const toPencil = useRef(false);
	useLayoutEffect(() => {
		if (editing || !toPencil.current) return;
		toPencil.current = false;
		pencil.current?.focus();
	}, [editing]);
	useEffect(() => { setSaved(null); }, [text]);
	useEffect(() => { const area = box.current; if (area) { area.style.height = "auto"; area.style.height = `${area.scrollHeight}px`; } }, [draft]);
	useEffect(() => { if (editing) box.current?.setSelectionRange(box.current.value.length, box.current.value.length); }, [editing]);
	const words = saved === null ? text : noteInWords(saved), shown = discreet(words);
	if (!editing) return <><span className="home-item-words" title={shown}>{shown}{notTicked && <small role="alert">This couldn't be saved. Press the circle again.</small>}{waits && <small role="status">Saved once the connection is back.</small>}</span>{mayChange && !isPersonal(words) && <button type="button" ref={pencil} className="home-item-pencil" aria-label={`Change “${shown}”`} title="Change these words" onClick={() => { setState("rests"); over.current = saved ?? written; setDraft(saved ?? written); }}><PencilIcon size={14} /></button>}</>;
	const close = (refocus: boolean) => { toPencil.current = refocus; setDraft(null); };
	const save = async (refocus: boolean) => {
		const next = draft.trim();
		// Told that the item changed meanwhile, only Enter puts these words in its place: leaving the field does not.
		if (state === "saving" || (state === "changed" && !refocus)) return;
		if (!next || next === (saved ?? written)) { close(refocus); return; }
		setState("saving");
		try {
			await saveTypedOver(roomId, id, next, over);
			setSaved(next);
			setState("rests");
			close(refocus);
		} catch (error) { setState(error instanceof ChangedMeanwhile ? "changed" : "failed"); }
	};
	return (
		<span className="home-item-words is-editing">
			<textarea ref={box} autoFocus rows={1} value={draft} aria-label={`Change “${shown}”`} readOnly={state === "saving"} onChange={(event) => { setState("rests"); setDraft(event.target.value); }} onBlur={() => void save(false)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void save(true); }
					if (event.key === "Escape") { event.stopPropagation(); close(true); }
				}} />
			<small role={state === "failed" || state === "changed" ? "alert" : undefined}>{state === "changed" ? "This changed meanwhile. Enter puts your words in its place, Esc leaves it." : state === "failed" ? "This couldn't be saved. Press Enter to try again." : state === "saving" ? "Saving" : "Enter saves, Esc leaves it as it was"}</small>
		</span>
	);
}

/** A list of open items, each with its tick and its words. A device that only looks, and a member who can't change the room, get the words alone. */
export function OpenItems({ status, items, ticked }: { status: PersistentAgentStatus; items: readonly OpenItem[]; /** The items ticked done here (home-items.ts). */ ticked: ReadonlySet<string> }) {
	const { remote, capability } = useRemoteClientContext();
	const mayTick = !(remote && capability === "read-only") && roomControls(status.sharing).changes;
	return (
		<ul className="home-items">
			{items.map(({ id, text, written }) => {
				const done = ticked.has(tickOf(status.id, id));
				return (
					<li key={id} className={done ? "is-done" : undefined}>
						{mayTick && <button type="button" className="home-tick" role="checkbox" aria-checked={done} aria-disabled={(tickSaves(status.id, id) && !tickWaits(status.id, id)) || undefined} aria-label={discreet(text)} onClick={() => tick(status.id, id)} />}
						<ItemWords roomId={status.id} id={id} text={text} written={written} mayChange={mayTick && !done} notTicked={tickFailed(status.id, id)} waits={tickWaits(status.id, id)} />
					</li>
				);
			})}
		</ul>
	);
}
