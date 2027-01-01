import { useState } from "react";
import { CloseIcon } from "../components/icons";
import { columnsIn } from "./picked-words";
import type { Picked } from "./shell";

export type GoesAs = "words" | "picture";

/**
 * What goes along with the question, exactly as it goes: the words, or the picture. Where both are there, the person may
 * change between them. `reading`: the words of the picture are being read on this computer.
 */
export function PickedCard({ picked, words, as, reading, blind, onAs, onLeave }: { picked: Picked; words: string; as: GoesAs; reading: boolean; /** The room whose AI sees no pictures, where only one can go. */ blind: string | null; onAs: (as: GoesAs) => void; onLeave: () => void }) {
	const [whole, setWhole] = useState(false);
	const columns = as === "words" ? columnsIn(words) : null;
	const from = picked.app ? `From ${picked.app}` : picked.picture ? "Picture" : "Text";
	return (
		<section className="ask-picked" aria-label="Goes with your question">
			<div className="ask-picked-head">
				<span className="ask-picked-from">{from}</span>
				{words && picked.picture && (
					<span className="ask-picked-as" role="group" aria-label="Send as">
						{(["words", "picture"] as const).map((each) => <button key={each} type="button" aria-pressed={as === each} onMouseDown={(event) => event.preventDefault()} onClick={() => onAs(each)}>{each === "words" ? "Text" : "Picture"}</button>)}
					</span>
				)}
				<button type="button" className="ask-picked-leave" aria-label="Leave it out" title="Leave it out" onMouseDown={(event) => event.preventDefault()} onClick={onLeave}><CloseIcon size={14} /></button>
			</div>
			{as === "words"
				? <button type="button" className={`ask-picked-words${whole ? " is-whole" : ""}`} aria-expanded={whole} onMouseDown={(event) => event.preventDefault()} onClick={() => setWhole(!whole)}>{columns ? <span className="ask-picked-columns" style={{ gridTemplateColumns: `repeat(${Math.max(...columns.map((line) => line.length))}, minmax(0, auto))` }}>{columns.map((line, at) => <span key={at} className="ask-picked-line">{line.map((each, column) => <span key={column} className={/^[\s\d.,:%€$£+−-]+$/.test(each) ? "is-number" : undefined}>{each}</span>)}</span>)}</span> : words || picked.name || "Nothing to read"}</button>
				: <img className="ask-picked-picture" src={picked.picture ?? ""} alt={picked.app ? `What you picked in ${picked.app}` : "What you picked"} draggable={false} />}
			{(reading || blind) && <p className="ask-picked-note" role="status">{reading ? "Reading the words in it…" : `${blind}’s AI can’t see pictures. Choose another room, or another AI for this one.`}</p>}
		</section>
	);
}
