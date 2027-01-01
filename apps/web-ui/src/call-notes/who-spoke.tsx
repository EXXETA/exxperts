import { useState } from "react";
import { MinusIcon, PlusIcon } from "../components/icons";
import { nameOf, type NotesDraft, peopleIn, personWord, type SaidLine } from "../../../web-server/src/call-notes/shapes";
import { plural } from "../words";
import { personSaid } from "./said-words";

/** Their longest sentence so far, to know them by. */
function longestOf(said: readonly SaidLine[], person: number): string {
	let longest = "";
	for (const line of said) if (line.person === person && line.text.length > longest.length) longest = line.text;
	return longest;
}

/** `was` as it stands in a text, whole: not the "Ann" in "Anna", nor "Person 1" in "Person 12". */
const inText = (text: string, was: string, is: string): string => text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${was.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "gu"), () => is);

/** Two were given the same name, and one of them gets another: nobody could tell any more which of them was meant in the notes. */
export const mixedUp = (draft: NotesDraft, person: number, name: string): boolean => {
	const was = nameOf(person, draft.people);
	return was !== (name.trim() || personWord(person)) && draft.people.some((one, at) => at !== person - 1 && one.trim() === was);
};

/** The notes once somebody in them has another name: it stands wherever the old one did. */
export function named(draft: NotesDraft, person: number, name: string): NotesDraft {
	const was = nameOf(person, draft.people), people = Array.from({ length: Math.max(person, draft.people.length) }, (_, at) => (at === person - 1 ? name.trim() : draft.people[at] ?? "")), is = nameOf(person, people);
	if (was === is || mixedUp(draft, person, name)) return { ...draft, people };
	const to = (text: string) => inText(text, was, is);
	return { ...draft, people, title: to(draft.title), summary: to(draft.summary), decisions: draft.decisions.map(to), todos: draft.todos.map((one) => ({ ...one, what: to(one.what), who: to(one.who) })), open: draft.open.map(to) };
}

/** The names after another count: each goes with whoever says most of what was said under it. */
export function carried(people: readonly string[], was: readonly SaidLine[], is: readonly SaidLine[]): string[] {
	const now = new Map(is.map((line) => [line.id, line.person ?? 0])), names = Array.from({ length: peopleIn(is) }, () => ""), said = names.map(() => 0);
	for (const [at, name] of people.entries()) {
		if (!name.trim()) continue;
		const goes = names.map(() => 0);
		for (const line of was) if (line.person === at + 1 && now.get(line.id)) goes[now.get(line.id)! - 1]! += line.text.length;
		const most = Math.max(...goes), to = goes.indexOf(most);
		if (most > 0 && most > said[to]!) { names[to] = name; said[to] = most; }
	}
	return names;
}

/** Those who spoke, told apart by their voices, each to be named once. */
export function WhoSpoke({ said, draft, onChange, onCount, onAgain }: {
	said: readonly SaidLine[];
	draft: NotesDraft;
	/** Told by what the notes are then: between a press and its answer the person may have changed them. */
	onChange(change: (draft: NotesDraft) => Partial<NotesDraft>): void;
	/** Told apart once more, for so many people; none where that can't be done any more. */
	onCount?: (count: number) => Promise<SaidLine[]>;
	/** The notes written once more, after another count. */
	onAgain(): void;
}) {
	const count = peopleIn(said);
	const [typed, setTyped] = useState<{ person: number; name: string } | null>(null);
	const [counts, setCounts] = useState(false), [recounted, setRecounted] = useState(false), [problem, setProblem] = useState("");
	const set = (next: number) => {
		setCounts(true);
		setProblem("");
		void onCount!(next).then((is) => {
			if (peopleIn(is) === count) { setProblem("No other voice can be told apart."); return; }
			onChange(({ people }) => ({ people: carried(people, said, is) }));
			setRecounted(true);
		}).catch((error: Error) => setProblem(error.message)).finally(() => setCounts(false));
	};
	if (count === 0) return null;
	const done = () => {
		if (typed) {
			if (mixedUp(draft, typed.person, typed.name)) setRecounted(true);
			onChange((now) => named(now, typed.person, typed.name));
		}
		setTyped(null);
	};
	return (
		<section className="call-notes-part call-notes-people" aria-label="Who spoke">
			<div className="call-notes-heads">
				<h3>Who spoke</h3>
				{onCount && (
					<div className="call-notes-count" role="group" aria-label="How many spoke">
						<button type="button" className="icon-btn" aria-label="One less" title="One less" disabled={counts || count < 2} onClick={() => set(count - 1)}><MinusIcon size={14} /></button>
						<span role="status">{plural(count, "{n} person|{n} people")}</span>
						<button type="button" className="icon-btn" aria-label="One more" title="One more" disabled={counts || count >= 20} onClick={() => set(count + 1)}><PlusIcon size={14} /></button>
					</div>
				)}
			</div>
			<ul>
				{Array.from({ length: count }, (_, at) => at + 1).map((person) => (
					<li key={person}>
						<input
							aria-label={`Name of ${personSaid(person)}`} placeholder={personSaid(person)} maxLength={60}
							value={typed?.person === person ? typed.name : draft.people[person - 1] ?? ""}
							onFocus={() => setTyped({ person, name: draft.people[person - 1] ?? "" })}
							onChange={(event) => setTyped({ person, name: event.target.value })}
							onBlur={done}
							onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
						/>
						<q>{longestOf(said, person)}</q>
					</li>
				))}
			</ul>
			{recounted && <p className="call-notes-none" role="status">The notes below were written before that. <button type="button" className="rs-btn rs-btn-sm" onClick={() => { setRecounted(false); onAgain(); }}>Write them again</button></p>}
			{problem && <p className="call-notes-none" role="alert">{problem}</p>}
			<p className="call-notes-none">Told apart by their voices, so now and then a line stands with the wrong person.{onCount && <> Correct the number if it's wrong.</>}</p>
		</section>
	);
}
