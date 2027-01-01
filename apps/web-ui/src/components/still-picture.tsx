import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { copyDrawn, holdPanelPicture, lastRoomPicture, ownPanelPicture } from "../room-picture";
import { PanelTabs, type RoomPanelTab } from "./room-panel";
import { useNotesKept } from "../phone/kept-notes";

export const makeInert = (node: HTMLElement | null) => { if (node) node.inert = true; };

/**
 * A copy of what stood there (room-picture.ts), to look at only: in an element of its own class, or with `spread` its
 * parts alone, for a place that has more in it. `model`: the AI named on it, where that is another room's.
 */
export function StillPicture({ of, spread = false, model }: { of: HTMLElement | null | undefined; spread?: boolean; model?: { name: string; level?: string } }) {
	const place = useRef<HTMLDivElement | null>(null);
	useLayoutEffect(() => {
		if (!of || !place.current) return;
		const copy = copyDrawn(of);
		const name = copy.querySelector(".model-pick-trigger-name");
		if (name && model) {
			name.textContent = model.name;
			const level = copy.querySelector(".model-pick-trigger-level");
			if (level) level.textContent = model.level ?? "";
		}
		place.current.replaceChildren(...copy.childNodes);
	}, [of, model?.name, model?.level]);
	return of ? <div className={spread ? "still-picture" : of.className} aria-hidden="true" ref={(node) => { place.current = node; makeInert(node); }} /> : null;
}

/** The panel's place in a room's frame: what stood there last time, else its notes, which come in as they are read, else its head alone. Never what another room holds. */
export function PanelInFrame({ id, tab, notes }: { id: string; /** null: the side chat stands there. */ tab: RoomPanelTab | null; notes?: ReactNode }) {
	const [own] = useState(() => ownPanelPicture(id, tab));
	const [last] = useState(() => lastRoomPicture()?.panel ?? null);
	const notesHere = useNotesKept(id);
	// What was new in Memory then has been seen since: the notes themselves know, the picture would show its marks again for a moment.
	if (own && !(notes && own.querySelector(".is-learned"))) return <StillPicture of={own} />;
	if (tab === "memory" && notes) return <div className="still-picture" aria-hidden="true" ref={makeInert} key={String(notesHere)}>{notes}</div>;
	if (!tab) return <div className="attachments-panel" aria-hidden="true" />;
	return <div className="attachments-browser attachments-panel" aria-hidden="true" ref={makeInert}>{last?.tab === tab ? <HeadAlone of={last.node} /> : <div className="att-head"><PanelTabs current={tab} filesLabel="Files" onTab={() => {}} onClose={() => {}} /></div>}</div>;
}

/** The head's marks without what they say of a room. */
function HeadAlone({ of }: { of: HTMLElement }) {
	const [head] = useState(() => {
		const copy = of.querySelector(".att-head")?.cloneNode(true) as HTMLElement | undefined;
		copy?.querySelectorAll(".panel-tab-count, .panel-tab-runs").forEach((part) => part.remove());
		return copy ?? null;
	});
	return head && <StillPicture of={head} />;
}

/** Beside a panel that reads once its room is there: what stood in it as the person left lies over it until it has read (holdPanelPicture). Only as the room opens: opened later, or on another tab, the panel says what is so now. */
export function PanelAsLeft({ id, tab }: { id: string; tab: string | null }) {
	const here = useRef<HTMLElement | null>(null);
	useLayoutEffect(() => {
		const picture = tab && ownPanelPicture(id, tab), panel = here.current?.parentElement?.querySelector<HTMLElement>(":scope > .attachments-panel");
		return picture && panel ? holdPanelPicture(panel, picture) : undefined;
	}, []);
	return <i hidden ref={here} />;
}
