import { type ReactNode, useEffect, useState } from "react";
import { END_GUESSED, type ShownPart } from "../../../web-server/src/everyday-apps/call-shown";
import { spanWords } from "../../../web-server/src/everyday-apps/day-words";
import { type AddsTo, type EventToAdd, pageToAdd } from "../../../web-server/src/everyday-apps/event-to-add";
import type { ChatItem } from "../types";
import { EverydayCall } from "./call-parts";
import { everydayStepOf } from "./step-words";
import { whenSaid } from "./values-said";

/* AN EVENT FOR A CALENDAR THAT CAN ONLY BE READ. The room fills it in, and the person adds it themselves on their calendar's own
   page, or by a file. Nothing goes there before they press, and the app can't see whether they saved, so it never says "added". */

const WHERE: Record<AddsTo, { button: string; before: string; after: string }> = {
	google: { button: "Open in Google Calendar", before: "Not in your calendar yet. Google shows it filled in, and Save adds it.", after: "Press Save in Google Calendar to add it." },
	outlook: { button: "Open in Outlook", before: "Not in your calendar yet. Outlook shows it filled in, and Save adds it.", after: "Press Save in Outlook to add it." },
	"outlook-work": { button: "Open in Outlook", before: "Not in your calendar yet. Outlook shows it filled in, and Save adds it.", after: "Press Save in Outlook to add it." },
	file: { button: "Download for your calendar", before: "Not in your calendar yet. Open the file to add it.", after: "Open the file you downloaded to add it." },
};

/** A name every system takes for a file. */
const fileName = (title: string): string => `${title.replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().replace(/^\.+|\.+$/g, "").slice(0, 60) || "Event"}.ics`;

function useFile(text: string | undefined): string | undefined {
	const [address, setAddress] = useState<string>();
	useEffect(() => {
		if (text === undefined) return setAddress(undefined);
		const made = URL.createObjectURL(new Blob([text], { type: "text/calendar" }));
		setAddress(made);
		return () => URL.revokeObjectURL(made);
	}, [text]);
	return address;
}

function EventOffer({ event }: { event: EventToAdd }) {
	const [opened, setOpened] = useState(false);
	const page = pageToAdd(event);
	const file = useFile(event.file);
	const { button, before, after } = WHERE[event.to];
	const elsewhere = event.starts.includes("T") && event.zone !== Intl.DateTimeFormat().resolvedOptions().timeZone;
	const line = (label: string, value: string | undefined): ShownPart[] => (value ? [{ kind: "line", label, value }] : []);
	const parts: ShownPart[] = [
		// Labels in English, as those from the server come: the card says them.
		...line("Place", event.place), ...line("Repeats", event.repeats), ...line("At the same time", event.sameTime), // not shown
		...(event.endGuessed ? [{ kind: "note", words: END_GUESSED } as const] : []),
		...(event.rule && event.to.startsWith("outlook") ? [{ kind: "note", words: "Outlook's page doesn't take over how it repeats. Set that there." } as const] : []),
		...(event.notes ? [{ kind: "text", label: "Notes", value: event.notes } as const] : []), // not shown
	];
	return (
		<section className="task-offer event-offer" aria-label={`Event: ${event.title}`}>
			<header>
				<h3><bdi>{event.title}</bdi></h3>
				<p>{whenSaid(spanWords(event.starts, event.ends))}{elsewhere && ` (${event.zone.replaceAll("_", " ")})`}</p>
			</header>
			{parts.length > 0 && <EverydayCall parts={parts} />}
			<p className="task-offer-note" role="status">{opened ? after : before}</p>
			<footer>
				<a className={`rs-btn rs-btn-sm${opened ? "" : " rs-btn-primary"}`} onClick={() => setOpened(true)} {...(page ? { href: page, target: "_blank", rel: "noreferrer" } : { href: file, download: fileName(event.title) })}>{button}</a>
			</footer>
		</section>
	);
}

/** The events a room filled in during one turn of the chat, each on a card under the answer. */
export function eventOffers(items: readonly ChatItem[]): ReactNode[] {
	return items.flatMap((item) => {
		const event = item.kind === "tool" && item.status === "done" ? everydayStepOf(item)?.adds : undefined;
		return event ? [<EventOffer key={`event-${item.id}`} event={event} />] : [];
	});
}
