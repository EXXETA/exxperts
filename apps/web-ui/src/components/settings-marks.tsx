import type { CSSProperties, ReactNode } from "react";
import { providerColour, providerGlyph } from "../provider-icons";
import { roomLetter } from "../room-look";
import { RoomDoor } from "./room-door";

/** The first letters of a name's first two words: "Monthly report" is MR, so two skills with one first letter differ. */
function initials(name: string): string {
	return name.split(/[\s_/-]+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).slice(0, 2).map(roomLetter).join("") || roomLetter(name);
}

/** A name's own hue, the same wherever it is named; from twelve, so names in one list seldom share one. */
export function nameColour(name: string): CSSProperties {
	let sum = 2166136261;
	for (let at = 0; at < name.length; at++) sum = Math.imul(sum ^ name.charCodeAt(at), 16777619) >>> 0;
	return { "--room-hue": ((sum >>> 8) % 12) * 30 } as CSSProperties;
}

/** An AI provider's mark: its logo, or its letters where there is none. The letters are drawn by the style, so they are no part of the row's words. */
export function ProviderTile({ id, name }: { id: string; name: string }) {
	const glyph = providerGlyph(id);
	return <span className="name-tile is-plain" style={{ color: providerColour(id) }} data-letters={glyph ? undefined : initials(name)} aria-hidden="true">{glyph && <svg viewBox="0 0 24 24" width={20} height={20}><path d={glyph} fill="currentColor" /></svg>}</span>;
}

/** A square with an icon, for a list whose things are of one kind. */
export function IconTile({ children }: { children: ReactNode }) {
	return <span className="name-tile is-plain" aria-hidden="true">{children}</span>;
}

/** The most doors a row shows before it counts the rest. */
const DOORS_SHOWN = 3;

/** The rooms something is used in, as their doors. A picture: the row says the rooms in words to a screen reader. */
export function RoomDoors({ rooms }: { rooms: readonly { id: string; name: string }[] }) {
	const more = rooms.length - DOORS_SHOWN;
	return (
		<span className="room-doors" aria-hidden="true" title={rooms.map((room) => room.name).join(", ")}>
			{rooms.slice(0, DOORS_SHOWN).map((room) => <RoomDoor key={room.id} id={room.id} name={room.name} size={22} />)}
			{more > 0 && <span className="room-doors-more">+{more}</span>}
		</span>
	);
}

/** Rooms named in a fact's value, each with its door. */
export function RoomNames({ rooms }: { rooms: readonly { id: string; name: string; /** Said beside it where only part of it counts there. */ part?: string }[] }) {
	return <span className="room-names">{rooms.map((room) => <span key={room.id} className="room-names-one"><RoomDoor id={room.id} name={room.name} size={22} />{room.name}{room.part && <span className="room-part">{room.part}</span>}</span>)}</span>;
}
