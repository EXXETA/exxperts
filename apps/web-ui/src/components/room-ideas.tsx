import { useState } from "react";
import type { RoomLook } from "../../../web-server/src/room-look-choice";
import { thoughtOfLooks } from "../room-look";
import { CloseIcon } from "./icons";
import { RoomDoor } from "./room-door";
import { t } from "../words";

/** What a room could be for: its name, what it does there, and its first job, which asks before it begins. `key` is its name in English, which its door is thought of from: so the door is the same in every language. */
type Idea = { key: string; name: string; does: string; job: string };
/** One that was picked, with the door it was shown with. */
export type RoomIdea = Pick<Idea, "name" | "job"> & { look: RoomLook };

const IDEAS: readonly Idea[] = [
	{ key: "Next trip", name: t("Next trip"), does: "Trains, places and opening hours, day by day.", job: "Help me plan a trip. Ask me where to, when and what I like, then suggest a plan for each day." },
	{ key: "House move", name: t("House move"), does: "The list, the dates and who needs to know.", job: "I'm moving house. Ask me for the date and both addresses, then list what to do and by when." },
	{ key: "Client", name: t("Client"), does: "One for each, so nothing gets mixed up.", job: "This room is for one client. Ask me who they are and what we do for them, then tell me how you can help." },
	{ key: "Money", name: t("Money"), does: "Goes through your statements with you.", job: "Help me see where my money goes. Tell me which statements you need and how I add them here." },
	{ key: "Job search", name: t("Job search"), does: "Knows your CV and fits each letter to the job.", job: "I'm looking for a job. Ask me what I do and what I'm looking for, then tell me which files to add." },
	{ key: "Language course", name: t("Language course"), does: "Short exercises, and what you found hard.", job: "I'm learning a language. Ask me which one and how much I know, then start with a short exercise." },
];

/** So many rooms still leave the page mostly free; from the next one on the rooms themselves are what the page is for. */
export const FEW_ROOMS = 3;

const GONE = "exxperts.room-ideas";
const gone = (): boolean => { try { return localStorage.getItem(GONE) !== null; } catch { return false; } };

/**
 * For a person with a few rooms: what else a room can be for. One press opens Create a room with the name and the first
 * job filled in, where both can be changed; nothing is made or sent before that. Put away, it stays away.
 */
export function RoomIdeas({ names, most = IDEAS.length, onIdea }: { /** The rooms there are: none is offered twice. */ names: readonly string[]; most?: number; onIdea: (idea: RoomIdea) => void }) {
	const [away, setAway] = useState(gone);
	const taken = new Set(names.map((name) => name.trim().toLowerCase()));
	const left = IDEAS.filter((idea) => !taken.has(idea.name.toLowerCase())).slice(0, most);
	if (away || left.length === 0) return null;
	const looks = thoughtOfLooks(left.map((idea) => idea.key));
	return (
		<section className="room-ideas" aria-label="Ideas for another room">
			<header>
				<h2>Ideas for another room</h2>
				<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label="Don't show ideas again" title="Don't show again" onClick={() => { try { localStorage.setItem(GONE, "1"); } catch { /* they show again next time */ } setAway(true); }}><CloseIcon size={14} /></button>
			</header>
			<ul>
				{left.map(({ name, does, job }, at) => (
					<li key={name}>
						<button type="button" className="room-idea" onClick={() => onIdea({ name, job, look: looks[at]! })}>
							<RoomDoor id="" name={name} look={looks[at]!} size={40} />
							<span><strong>{name}</strong><small>{does}</small></span>
						</button>
					</li>
				))}
			</ul>
		</section>
	);
}
