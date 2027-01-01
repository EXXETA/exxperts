/**
 * A job's report as it is read on the screen: a source is the name the report gives it and the site it is on, not an
 * address three lines long, and a mark drawn as a coloured picture is the plain sign for it. Only the drawing: what is
 * copied, saved or sent is the report as it was written.
 */
interface Node { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: Node[] }

/** An address this short reads as a name does. */
const SHORT = 36;
const NAME_MAX = 140;
const SIGNS: Readonly<Record<string, string>> = { "❓": "?", "❔": "?", "✅": "✓", "✔": "✓", "❌": "✗", "✖": "✗", "⚠": "⚠\uFE0E" };
const SIGN = new RegExp(`(${Object.keys(SIGNS).join("|")})[\\uFE0E\\uFE0F]?`, "gu");

const wordsOf = (node: Node): string => node.value ?? (node.children ?? []).map(wordsOf).join("");
const text = (value: string): Node => ({ type: "text", value });
const element = (tagName: string, properties: Record<string, unknown>, children: Node[]): Node => ({ type: "element", tagName, properties, children });
const holdsLink = (node: Node): boolean => node.tagName === "a" || (node.children ?? []).some(holdsLink);

/** The site of a link that shows its own whole address, or nothing where it has a name already or is short. */
function bareSite(node: Node): string | undefined {
	if (node.tagName !== "a") return undefined;
	const href = node.properties?.href, shown = wordsOf(node).trim();
	if (typeof href !== "string" || shown.length <= SHORT) return undefined;
	try {
		const url = new URL(href);
		const same = (address: string): string => address.replace(/^https?:\/\//i, "").replace(/\/$/, "");
		if (!/^https?:$/.test(url.protocol) || (same(shown) !== same(href) && same(shown) !== same(decodeURI(href)))) return undefined;
		return url.host.replace(/^www\./, "");
	} catch {
		return undefined;
	}
}

/** “Name of the page: https://…” in a list: the name before the address, or nothing where that is no name. */
function nameBefore(before: readonly Node[], after: readonly Node[]): Node[] | undefined {
	if (before.some(holdsLink) || after.some((node) => /[\p{L}\p{N}]/u.test(wordsOf(node)))) return undefined;
	const words = before.map(wordsOf).join("").trim();
	const last = before.at(-1);
	if (!/[\p{L}\p{N}]/u.test(words) || words.length > NAME_MAX || !/[:,\-–—(<]$/.test(words) || last?.type !== "text") return undefined;
	const named = [...before.slice(0, -1), text(last.value!.replace(/[\s:,\-–—(<]+$/, ""))];
	return named.some((node) => wordsOf(node).trim()) ? named : undefined;
}

function shorten(node: Node, inList: boolean): void {
	if (node.tagName === "code" || node.tagName === "pre") return;
	const children = node.children ?? [];
	for (const [at, child] of children.entries()) {
		if (child.type === "text") child.value = child.value!.replace(SIGN, (_, sign: string) => SIGNS[sign]!);
		const site = bareSite(child);
		if (site === undefined) {
			shorten(child, child.tagName === "li" || (inList && child.tagName === "p"));
			continue;
		}
		child.properties = { ...child.properties, title: child.properties!.href };
		const name = inList ? nameBefore(children.slice(0, at), children.slice(at + 1)) : undefined;
		if (name) {
			child.children = name;
			node.children = [child, text(" "), element("span", { className: ["report-site"] }, [text(site)])];
			return;
		}
		child.children = [text(`${site}/…`)];
	}
}

export const rehypeShortReport = () => (tree: Node): void => shorten(tree, false);
