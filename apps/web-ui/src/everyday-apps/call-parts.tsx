import { OTHER_ONE, type ShownPart } from "../../../web-server/src/everyday-apps/call-shown";
import { MailFiles } from "./mail-files";
import { valueSaid } from "./values-said";
import { plural, said, t } from "../words";

/** This many empty lines stay as they are; more are counted, so nothing can be pushed out of sight below them. */
const EMPTY_LINES_KEPT = 2;
/** A text this long says its length beside its label: what is out of view is part of what the person agrees to. */
const LINES_TO_COUNT = 12;

/** Spaces, and the letters that look like nothing. */
const LOOKS_EMPTY = /^[\s\u00ad\u115f\u1160\u2800\u3164\uffa0]*$/;

/** A text's lines, its long runs of empty ones each as their number. */
function withGapsCounted(value: string): Array<string | number> {
	const pieces: Array<string | number> = [];
	let kept: string[] = [];
	let empty: string[] = [];
	const settle = () => {
		if (empty.length > EMPTY_LINES_KEPT) {
			if (kept.length > 0) pieces.push(kept.join("\n"));
			pieces.push(empty.length);
			kept = [];
		} else kept.push(...empty);
		empty = [];
	};
	for (const line of value.split("\n")) {
		if (LOOKS_EMPTY.test(line)) empty.push(line);
		else {
			settle();
			kept.push(line);
		}
	}
	settle();
	if (kept.length > 0) pieces.push(kept.join("\n"));
	return pieces;
}

/** How a list of guests is headed once it is done. */
const TOLD: Readonly<Record<string, string>> = { Tells: "Told", Invites: "Invited", "Also invites": "Also invited", "No longer invites": "No longer invited" };

/** Who a mail goes to: above what scrolls, each on a line, with their number where there are several. */
export function EverydayWho({ parts, done }: { parts: readonly ShownPart[]; /** It went through. */ done?: boolean }) {
	const who = parts.filter((part) => part.kind === "who");
	if (who.length === 0) return null;
	return (
		<dl className="ask-facts everyday-who">
			{who.map(({ label, people }) => {
				const what = done ? TOLD[label] ?? said(label) : said(label);
				return (
					<div key={label} className="ask-fact">
						<dt>{people.length > 1 ? plural(people.length, "{what} {n} person|{what} {n} people", { what }) : what}</dt>
						<dd>{people.map((person, at) => <bdi key={at}>{valueSaid(label, person)}</bdi>)}</dd>
					</div>
				);
			})}
		</dl>
	);
}

/** The rest of what would happen. A text other people or the model wrote sits in a frame of its own, so none of it can pass for the card's words. */
export function EverydayCall({ parts, changed, onChange, onLeaveOut }: { parts: readonly ShownPart[]; /** The person wrote these words themselves. */ changed?: boolean; /** The words may still be changed. */ onChange?: () => void; /** So may its files, one by one. */ onLeaveOut?: (shown: string) => void }) {
	// A mail is changed at its message. An event may have no notes, so there it is said and done above it.
	const letter = parts.some((part) => part.kind === "text" && part.label === "Message");
	const change = onChange && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" onClick={onChange}>Change</button>;
	const headed = !letter && (changed || !!change);
	return (
		<div className="everyday-call">
			{headed && <p className="ask-line everyday-call-label"><span>{changed ? "Event, changed by you" : "Event"}</span>{change}</p>}
			{parts.map((part, at) => {
				if (part.kind === "who") return null;
				if (part.kind === "note") return <p key={at} className="ask-line">{said(part.words)}</p>;
				if (part.kind === "line") return <dl key={at} className={`ask-facts${part.label === OTHER_ONE ? " is-odd" : ""}`}><div className="ask-fact"><dt>{headed && part.label === "Event" ? "Title" : said(part.label)}</dt><dd><bdi>{valueSaid(part.label, part.value) || "Nothing"}</bdi></dd></div></dl>;
				if (part.kind === "mails") return <ul key={at} className="everyday-call-text">{part.mails.map((mail, index) => <li key={index}><bdi>{mail.subject || "No subject"}</bdi>{mail.from && <bdi className="everyday-call-from">{mail.from}</bdi>}</li>)}</ul>;
				if (part.kind === "files") return <MailFiles key={at} part={part} onLeaveOut={onLeaveOut} />;
				const lines = part.value.split("\n").length;
				return (
					<section key={at} aria-label={said(part.label)}>
						<p className="ask-line everyday-call-label"><span>{said(part.label)}{lines > LINES_TO_COUNT ? `, ${plural(lines, "{n} line|{n} lines")}` : ""}{changed && part.label === "Message" ? `, ${t("changed by you")}` : ""}</span>{part.label === "Message" && change}</p>
						<div className="everyday-call-text" dir="auto">{withGapsCounted(part.value).map((piece, index) => (typeof piece === "number" ? <em key={index}>{plural(piece, "{n} empty line|{n} empty lines")}</em> : <span key={index}>{piece}</span>))}</div>
					</section>
				);
			})}
		</div>
	);
}
