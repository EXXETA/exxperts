import type { Node } from "prosemirror-model";
import type { Plugin } from "prosemirror-state";

/** How one kind of file is edited: its text as a page, and the page as that text again. */
export interface PageForm {
	doc: Node;
	/** The page as the file's text; what nobody touched comes back letter for letter. */
	write: (doc: Node) => string;
	/** Another text of the same file: the page it makes, and how that page is written once `doc`, equal to it, is what the editor holds. Null where it can't be read. */
	again: (text: string) => { doc: Node; write: (doc: Node) => (page: Node) => string } | null;
	plugins: Plugin[];
	/** The classes the page is drawn with. */
	className: string;
}
