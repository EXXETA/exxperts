import type { CSSProperties } from "react";
import type { RoomLook } from "../../../web-server/src/room-look-choice";
import { colourHue, roomAccent, roomLook, useRoomLook } from "../room-look";
import { useRoomColours } from "../room-colours";
import { DoorPicture, type DoorSays } from "./door-picture";

/** What a room does right now, as its door says it. */
export type RoomDoorLight = "answering" | "answer-ready" | "input-needed";
const SAYS: Record<RoomDoorLight, DoorSays> = { answering: "works", "answer-ready": "news", "input-needed": "waits" };

/** Where a room's own picture is. Its name stands in the address, so another picture is another address. */
export const pictureOf = (id: string, look: RoomLook): string | undefined => (look.sign.is === "picture" ? `/api/persistent-agents/${encodeURIComponent(id)}/look/picture?v=${look.sign.at}` : undefined);

/** A room's colour as the styles read it (43-room-look.css). */
const colourOf = ({ colour }: RoomLook): CSSProperties => { const { hue, strength } = colourHue(colour); return { "--room-hue": hue, "--room-strength": strength } as CSSProperties; };

/**
 * A room's mark, wherever the room is named: its own door, as its person chose it. `light` lets the door say what the room does;
 * a row that says it at its end, or in words, leaves it out. `open`: the person is in this room, which only the list of rooms
 * says. It is a picture only: the name, and the words for what it does, stand beside it.
 */
export function RoomDoor({ id, name, size = 28, light = null, open = false, className, look: other, picture }: { id: string; name: string; size?: number; light?: RoomDoorLight | null; open?: boolean; className?: string; /** Another door than the room has, to choose from. */ look?: RoomLook; picture?: string | undefined }) {
	const own = useRoomLook(id, name), look = other ?? own;
	return (
		<span className={`room-mark${light ? ` is-${light}` : ""}${className ? ` ${className}` : ""}`} style={{ ...colourOf(look), "--room-mark": `${size}px` } as CSSProperties} aria-hidden="true">
			<DoorPicture look={look} name={name} size={size} says={light ? SAYS[light] : undefined} open={open} picture={picture ?? pictureOf(id, look)} />
		</span>
	);
}

/** Puts a room's colour on anything that names it: --room-ink for words, --room-wash for a ground (43-room-look.css). */
export const roomColour = (id: string): CSSProperties => colourOf(roomLook(id));
/** One colour for every room, where the person wants no other in each: the app's lilac, or a grey (60-calm.css has its two sides). */
export const PLAIN_COLOURS = { lilac: "#5b5fc7", grey: "#6e6e6e" } as const;
/** What stands inside one room takes that room's colour where the app has its own, or the one chosen for all of them: `.in-room` with this (60-calm.css). */
export function useRoomAccent(id: string | null | undefined): CSSProperties | undefined {
	const own = useRoomLook(id ?? "").colour, colours = useRoomColours();
	return id ? accentOf(colours === "room" ? own : PLAIN_COLOURS[colours]) : undefined;
}
export function accentOf(colour: string): CSSProperties {
	const { ink, dark, light, edge, charts } = roomAccent(colour), { hue, strength } = colourHue(colour);
	const { dark: d, light: l } = charts;
	const others = { "--room-chart-2-dark": d[0], "--room-chart-3-dark": d[1], "--room-chart-4-dark": d[2], "--room-chart-5-dark": d[3], "--room-chart-6-dark": d[4], "--room-chart-2-light": l[0], "--room-chart-3-light": l[1], "--room-chart-4-light": l[2], "--room-chart-5-light": l[3], "--room-chart-6-light": l[4] };
	return { ...others, "--room-hue": hue, "--room-strength": strength, "--room-own-ink": ink, "--room-own-dark": dark, "--room-own-light": light, "--room-own-edge": edge } as CSSProperties;
}
/** What opens from inside a room and stands outside it on the page, such as a menu, keeps the room's colour. */
export function inRoomOf(from: HTMLElement | null, className: string): { className: string; style?: CSSProperties } {
	const room = from?.closest<HTMLElement>(".in-room");
	if (!room) return { className };
	const names = [...room.style].filter((name) => name.startsWith("--room-"));
	return { className: `${className} in-room`, style: Object.fromEntries(names.map((name) => [name, room.style.getPropertyValue(name)])) as CSSProperties };
}
export const lookColour = colourOf;
