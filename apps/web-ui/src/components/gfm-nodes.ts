import { gfmFromMarkdown } from "mdast-util-gfm";

type Extension = ReturnType<typeof gfmFromMarkdown>[number];
type Transform = NonNullable<Extension["transforms"]>[number];
type Node = { type: string; value?: string; children?: Node[] };

// Letters a mail address may begin with. The library looks for addresses written bare from each of them to the end of
// their row, so an AI that lost its way in a table's line and wrote 50,000 dashes held the page for two seconds at every
// letter more, and for as long each time the chat was opened.
const NO_ADDRESS = /(?<![-.\w+])[-.\w+]{1000}/;

const heldBack = (transform: Transform): Transform => (tree) => {
	const held: Node[] = [];
	const visit = (node: Node): void => {
		if (node.type === "text" && NO_ADDRESS.test(node.value ?? "")) held.push(node);
		else node.children?.forEach(visit);
	};
	visit(tree as Node);
	for (const node of held) node.type = "longRow";
	try {
		return transform(tree);
	} finally {
		for (const node of held) node.type = "text";
	}
};

/** GFM's extensions without the look for bare addresses in a text that holds a row of a thousand such letters. */
export const besideLongRows = (extensions: Extension[]): Extension[] => extensions.map((one) => (one.transforms ? { ...one, transforms: one.transforms.map(heldBack) } : one));

/** What turns GFM into nodes. */
export const gfmNodes = (): Extension[] => besideLongRows(gfmFromMarkdown());
