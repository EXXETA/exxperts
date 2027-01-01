import type { MentionCandidateRoom, MentionPerson } from "../mention-popover";
import { mentionHighlightLength } from "../mention-popover";

// The prop bundle the composer receives to power the @-mention consult flow.
// Absent (undefined) outside a live room and in fixtures, so composer behaviour
// is unchanged when it is not provided.
export interface MentionSupport {
	// The full rooms list; the composer filters/orders it per query.
	candidates: MentionCandidateRoom[];
	// The room being typed in — excluded from candidates (no self-consult).
	currentRoomId: string;
	// While the room has an in-flight turn the popover does not open and
	// mention-submit falls back to normal send; the disabled affordance carries
	// busyTitle as its tooltip.
	busy: boolean;
	busyTitle: string;
	/**
	 * Asks the room on the box's label, by its id, with the box's question; `now`
	 * (Cmd/Ctrl+Enter) stops this room's answer for it. Returns whether the
	 * consult was accepted (false: one already active, or the socket down).
	 */
	onConsultRequest: (targetRoomId: string, question: string, now: boolean) => boolean;

	// Stacked consult (§8.3): the display name of the room whose card is currently
	// docked, or null when none is. A composer @-mention always means a FRESH
	// consult, so while a card is docked the composer must reject it VISIBLY (the
	// card is the place to follow up) and keep the draft. Null → no gate.
	activeConsultDisplayName?: string | null;

	/** Several rooms can be asked at once here: with one on the label, an @ adds another. */
	several?: boolean;

	// Why no room can be asked from here now, whichever room is on the label, as the box's line says it; null when one can.
	refusedLine?: string | null;
}

/** People in the room the @ list offers after its rooms, where a shared room's box gives notes: the people, their part's name, the line under everyone, and the pick. */
export type MentionPeopleRows = { people: MentionPerson[]; heading: string; everyone: string; onSelect: (person: MentionPerson) => void };

export function MentionConsultPopover({
	matches,
	query,
	activeIndex,
	onHover,
	onSelect,
	people,
}: {
	matches: MentionCandidateRoom[];
	query: string;
	activeIndex: number;
	onHover: (index: number) => void;
	onSelect: (room: MentionCandidateRoom) => void;
	/** Rows for people, numbered after the rooms' (activeIndex counts both). */
	people?: MentionPeopleRows;
}) {
	const peopleRows = people && people.people.length > 0 ? people : null;
	// The memory line belongs to the rooms: with people under them it closes the rooms' part, else it ends the list.
	const memoryLine = matches.length > 0 ? "The room's memory is read, never changed" : null;
	return (
		<div className="mention-pop" role="listbox" aria-label={matches.length === 0 && peopleRows ? peopleRows.heading : "Consult a room"}>
			{matches.length > 0 && <div className="pop-kicker">Ask another room</div>}
			{/* The row list scrolls past some rooms (the heading and the line at the
			    foot stay pinned); arrow navigation keeps the selection in view. */}
			<div className="mention-rows">
				{matches.map((room, index) => {
					const highlight = mentionHighlightLength(room.displayName, query);
					return (
						<div
							key={room.id}
							role="option"
							aria-selected={index === activeIndex}
							className={`mention-row${index === activeIndex ? " sel" : ""}`}
							ref={index === activeIndex ? (node) => node?.scrollIntoView({ block: "nearest" }) : undefined}
							// mousedown, not click: fire before the textarea blurs so focus stays put.
							onMouseDown={(e) => { e.preventDefault(); onSelect(room); }}
							onMouseEnter={() => onHover(index)}
						>
							{/* The full name, never cut. */}
							<span className="m-lines">
								<span className="m-name">
									{highlight > 0 ? (
										<>
											<span className="hl">{room.displayName.slice(0, highlight)}</span>
											{room.displayName.slice(highlight)}
										</>
									) : (
										room.displayName
									)}
								</span>
							</span>
						</div>
					);
				})}
				{peopleRows && memoryLine && <div className="pop-memory-line" role="presentation">{memoryLine}</div>}
				{peopleRows && <div className="pop-kicker mention-people-kicker" role="presentation">{peopleRows.heading}</div>}
				{peopleRows?.people.map((person, at) => {
					const index = matches.length + at;
					return (
						<div
							key={person.id}
							role="option"
							aria-selected={index === activeIndex}
							className={`mention-row mention-person${index === activeIndex ? " sel" : ""}`}
							ref={index === activeIndex ? (node) => node?.scrollIntoView({ block: "nearest" }) : undefined}
							onMouseDown={(e) => { e.preventDefault(); peopleRows.onSelect(person); }}
							onMouseEnter={() => onHover(index)}
						>
							<span className="m-lines">
								<span className="m-name">{person.name}</span>
								{person.everyone ? <span className="m-fresh">{peopleRows.everyone}</span> : person.email && <span className="m-fresh">{person.email}</span>}
							</span>
						</div>
					);
				})}
			</div>
			{memoryLine && !peopleRows && <div className="pop-foot">{memoryLine}</div>}
		</div>
	);
}

// The disabled affordance shown when a trigger is typed while the room is busy:
// no interactive rows, and a title naming why (spec §4.3 "disabled while busy").
export function MentionConsultPopoverBusy({ title }: { title: string }) {
	return (
		<div className="mention-pop mention-pop-disabled" title={title} aria-disabled="true">
			<div className="pop-kicker">Ask another room</div>
			<div className="pop-foot">{title}</div>
		</div>
	);
}
