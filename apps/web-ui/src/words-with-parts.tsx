import { Fragment, type ReactNode } from "react";
import { plural, t } from "./words";

/**
 * A sentence with a link, a button or a bold word in it, kept whole so that another language can put it in its own
 * order: withParts("Press {key} to stay.", { key: <b>Esc</b> }). With a count it takes the two forms of plural().
 */
export function withParts(english: string, parts: Record<string, ReactNode>, count?: number): ReactNode {
	const words = count === undefined ? t(english) : plural(count, english);
	return words.split(/\{(\w+)\}/).map((piece, at) => (at % 2 === 0 ? piece : <Fragment key={piece + at}>{parts[piece]}</Fragment>));
}
