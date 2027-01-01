import { useEffect, useRef, useState } from "react";
import { CloseIcon } from "./icons";
import { useEscapeKey } from "./use-escape-key";
import { SCENES } from "./whats-new-scenes";
import { said } from "../words";

/**
 * What an update brought, once after it and again from How it works. The newest big release fills the window: what it is
 * about as small pictures, then what the person has to do, then the rest in a line each. Older ones are closed rows.
 * Every way out means seen; the caller records it.
 */

export type WhatsNewRelease = { version: string; date: string | null; entries: string[] };
export type WhatsNewSections = { major: WhatsNewRelease[]; minor: WhatsNewRelease[] };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function releaseDay(date: string): string {
	const [year, month, day] = date.split("-").map(Number);
	const name = MONTHS[month - 1];
	return name && day ? `${day} ${name} ${year}` : date;
}

/**
 * The desktop's notes are mostly about its own protection, commands, folders
 * and apps, which a shared server does not have, so there no release shows
 * until the cloud has notes of its own.
 */
export function sharedServerReleases(_sections: WhatsNewSections, _seenMark: string | null): WhatsNewSections {
	return { major: [], minor: [] };
}

/** Who suggested it belongs in the full notes; here it only asks what a pull request is. */
const plain = (text: string): string => text.replace(/ \((?:[a-z ]+ )?(?:pull request|issue) #[^)]*\)/g, "").replaceAll("`", "");

/**
 * The window shows one line per point, not the whole story: the changelog is
 * written lead-sentence-first on purpose, so the first sentence of a bullet
 * is its honest summary and the full text stays a link away. A boundary is a
 * period followed by whitespace and something that starts sentences here
 * (a capital, a digit, or an opening quote), which keeps "0.9.1 closed" and
 * quoted error walls intact.
 */
function firstSentence(whole: string): string {
	const text = plain(whole);
	const match = /\.\s+(?=[A-Z0-9"])/.exec(text);
	return match ? text.slice(0, match.index + 1) : text;
}

/**
 * A changelog bullet usually opens with a short label before its first
 * colon, "Rooms:" or "Fixed:"; that lead reads as the entry's subject, so it
 * gets the weight. Anything longer than a few plain words before the colon
 * is prose that happens to contain one, and stays untouched.
 */
function splitEntryLead(text: string): { lead: string; rest: string } | null {
	const colon = text.indexOf(":");
	if (colon <= 0) return null;
	const lead = text.slice(0, colon);
	if (!/^[A-Za-z][A-Za-z0-9'-]*( [A-Za-z0-9'-]+){0,2}$/.test(lead)) return null;
	return { lead, rest: text.slice(colon + 1).trim() };
}

/** What the notes call the things a person has to know or do once the update is in. Said whole: the second sentence is often the way. */
const AFTER_THIS = "After this update"; // not shown

type Subject = { lead: string; lines: string[] };

/** A release's lines by subject, each subject said once, in the order the notes name them. */
function linesBySubject(release: WhatsNewRelease): Subject[] {
	const subjects: Subject[] = [];
	for (const entry of release.entries) {
		const { lead, rest } = splitEntryLead(entry) ?? { lead: "", rest: entry };
		const line = lead === AFTER_THIS ? plain(rest) : firstSentence(rest);
		const known = lead ? subjects.find((subject) => subject.lead === lead) : undefined;
		if (known) known.lines.push(line);
		else subjects.push({ lead, lines: [line] });
	}
	return subjects;
}

/** "0.18" for 0.18.0: a big release is known by its two numbers. */
const shortVersion = (version: string): string => version.replace(/^(\d+\.\d+)\.0$/, "$1");

const newestFirst = (a: WhatsNewRelease, b: WhatsNewRelease): number => b.version.localeCompare(a.version, "en", { numeric: true });

function SubjectLines({ subjects }: { subjects: readonly Subject[] }) {
	return (
		<>
			{subjects.map(({ lead, lines }, index) => (
				<div key={index} className="whats-new-subject">
					{lead && <h4 className="whats-new-lead">{lead}</h4>}
					{lines.map((line, at) => <p key={at} className="whats-new-entry">{line}</p>)}
				</div>
			))}
		</>
	);
}

function MainRelease({ release, pictures }: { release: WhatsNewRelease; pictures: boolean }) {
	const subjects = linesBySubject(release);
	// A picture carries one line. A subject with more to say is read better as lines.
	const pictured = pictures ? subjects.filter(({ lead, lines }) => lines.length === 1 && Object.hasOwn(SCENES, lead)) : [];
	const after = subjects.find(({ lead }) => lead === AFTER_THIS);
	const rest = subjects.filter((subject) => subject !== after && !pictured.includes(subject));
	return (
		<>
			{pictured.length > 0 && (
				<ul className="whats-new-pictures">
					{pictured.map(({ lead, lines }) => (
						<li key={lead}><div className="how-scene" aria-hidden="true">{SCENES[lead]()}</div><h3 className="whats-new-lead">{lead}</h3><p className="whats-new-entry">{lines[0]}</p></li>
					))}
				</ul>
			)}
			{after && (
				<section className="whats-new-section whats-new-after">
					<h2 className="whats-new-section-head">{said(AFTER_THIS)}</h2>
					<div className="whats-new-card">{after.lines.map((line, at) => <p key={at} className="whats-new-entry">{line}</p>)}</div>
				</section>
			)}
			{rest.length > 0 && (
				<section className="whats-new-section">
					{(pictured.length > 0 || after) && <h2 className="whats-new-section-head">Also new</h2>}
					<div className="whats-new-card"><SubjectLines subjects={rest} /></div>
				</section>
			)}
		</>
	);
}

function EarlierRow({ release, open, onToggle }: { release: WhatsNewRelease; open: boolean; onToggle: () => void }) {
	const linesId = `whats-new-lines-${release.version}`;
	const subjects = linesBySubject(release);
	const labels = subjects.map(({ lead }) => lead).filter(Boolean);
	return (
		<section className="whats-new-row">
			<h3 className="whats-new-row-head">
				<button type="button" className="whats-new-row-toggle" aria-expanded={open} aria-controls={linesId} onClick={onToggle}>
					<span className="whats-new-release-version">{shortVersion(release.version)}</span>
					{labels.length > 0 && <span className="whats-new-row-labels">{labels.join(", ")}</span>}
					{release.date && <span className="whats-new-release-date">{releaseDay(release.date)}</span>}
					<span className="disclosure-chevron" aria-hidden="true" />
				</button>
			</h3>
			<div id={linesId} className="whats-new-row-lines" hidden={!open}><SubjectLines subjects={subjects} /></div>
		</section>
	);
}

/** `sections` is null where the notes couldn't be read: the window says so and leaves the way to the full ones. */
export function WhatsNewDialog({ sections, onClose }: { sections: WhatsNewSections | null; onClose: () => void }) {
	useEscapeKey(onClose);
	// The keyboard starts on the window itself, so no ring shows until the first Tab.
	const dialogRef = useRef<HTMLDivElement | null>(null);
	useEffect(() => dialogRef.current?.focus(), []);
	const [open, setOpen] = useState<string[]>([]);
	const toggle = (version: string): void => setOpen((current) => (current.includes(version) ? current.filter((v) => v !== version) : [...current, version]));
	// The server names big releases oldest first and the small ones newest first. The newest big one is what to read, and
	// with none missed, the newest small one.
	const majors = sections ? [...sections.major].reverse() : [];
	const main = majors[0] ?? sections?.minor[0];
	const earlier = sections ? [...majors, ...sections.minor].filter((release) => release !== main).sort(newestFirst) : [];
	// After an update across a line, its small releases are newer than the big one they stand under.
	const others = main && earlier.some((release) => newestFirst(release, main) < 0) ? "Other versions" : "Earlier versions";
	const title = main ? `What's new in ${shortVersion(main.version)}` : "What's new";
	return (
		<div className="whats-new-backdrop" onClick={onClose}>
			<div ref={dialogRef} tabIndex={-1} className={`whats-new-dialog${majors.length > 0 ? " is-big" : ""}`} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
				<button type="button" className="rs-btn rs-btn-icon whats-new-close" onClick={onClose} aria-label="Close"><CloseIcon size={16} /></button>
				<h1 className="whats-new-title">{title}{main?.date && <span className="whats-new-release-date">{releaseDay(main.date)}</span>}</h1>
				<div className="whats-new-entries">
					{main ? <MainRelease release={main} pictures={majors.length > 0} /> : <p className="whats-new-entry">The notes can't be read right now.</p>}
					{earlier.length > 0 && (
						<section className="whats-new-section">
							<h2 className="whats-new-section-head">{others}</h2>
							<div className="whats-new-card whats-new-rows">
								{earlier.map((release) => (
									<EarlierRow key={release.version} release={release} open={open.includes(release.version)} onToggle={() => toggle(release.version)} />
								))}
							</div>
						</section>
					)}
					<a className="whats-new-full-link" href="https://github.com/EXXETA/exxperts/blob/main/CHANGELOG.md" target="_blank" rel="noreferrer">Read the full notes</a>
				</div>
			</div>
		</div>
	);
}
