import { useContext } from "react";
import type { AskMark } from "../../../web-server/src/ask-chat";
import { appRouteHash, followLink } from "../app-route";
import { HomeRooms, roomNameOf } from "../home-rooms";
import { RoomDoor } from "./room-door";

/* WHERE A FACT COMES FROM: in an answer from several rooms, the door of the room stands right after what it said, and
   leads there. The answer's own text stays free of it, so a copy of it has no marks. */

const LINK = "#said-in-";

/** The room a link in an answer names as its source, or null for any other link. */
export const saidInRoom = (address: string): string | null => (address.startsWith(LINK) ? decodeURIComponent(address.slice(LINK.length)) : null);

/** The answer with its marks in place, for the page alone. Marks one after the other for the same room stand once. */
export function withMarks(answer: string, marks: readonly AskMark[]): string {
	let text = "", from = 0;
	for (const [at, mark] of marks.entries()) {
		if (mark.at < from || mark.at > answer.length || (at > 0 && marks[at - 1]!.at === mark.at && marks[at - 1]!.room === mark.room)) continue;
		// A mark that begins a line, or a line of a list, keeps the plain space after the list's sign: without it "- " stays as typed.
		const begins = /^[ \t]*(?:[-*+]|\d+[.)])?$/.test(answer.slice(0, mark.at).split("\n").at(-1)!);
		text += `${answer.slice(from, mark.at)}${begins ? " " : "\u00a0"}[·](${LINK}${encodeURIComponent(mark.room)})`;
		from = mark.at;
	}
	return text + answer.slice(from);
}

export function SaidIn({ roomId }: { roomId: string }) {
	const { statuses, open } = useContext(HomeRooms);
	const room = statuses.find((status) => status.id === roomId);
	// A room that went, or one another person's server lists: the fact stays, without a way to it.
	if (!room) return null;
	const name = roomNameOf(room);
	// The joiner holds the door to the word before it: a picture alone may begin a line of its own.
	return <a className="said-in" href={appRouteHash({ screen: "room", agentId: roomId })} title={name} aria-label={`From ${name}`} onClick={(event) => followLink(event, () => open(roomId))}>{"\u2060"}<span><RoomDoor id={roomId} name={name} size={18} /></span></a>;
}
