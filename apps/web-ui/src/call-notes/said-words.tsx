import { asTurns, personWord, type SaidLine } from "../../../web-server/src/call-notes/shapes";
import { said } from "../words";

const clock = (at: number) => `${Math.floor(at / 60)}:${String(Math.floor(at % 60)).padStart(2, "0")}`;

/** "Person 2", until they have a name. */
export const personSaid = (person: number): string => said(personWord(person));

const whose = (line: SaidLine, people: readonly string[]): string => (line.who === "you" ? "You" : line.person ? people[line.person - 1]?.trim() || personSaid(line.person) : line.who === "others" ? "Others" : "");

/** What was said, with who and when. */
export function SaidWords({ said, people }: { said: readonly SaidLine[]; /** Names of those who spoke. */ people: readonly string[] }) {
	return (
		<div className="call-notes-said" role="region" aria-label="What was said" tabIndex={0}>
			{asTurns(said).map((line) => <p key={line.id}><span>{whose(line, people)} <time>{clock(line.at)}</time></span>{line.text}</p>)}
		</div>
	);
}
