/** One line of a report beside the one before it: as it was, new, or gone; "skipped" stands for a stretch that stayed as it was. */
export interface ReportLine { is: "same" | "new" | "gone" | "skipped"; text: string }

const LINES_COMPARED = 600;

/** A line's words without its marks: a table's row as its cells, a heading as its title. */
function words(line: string): string {
	const text = line.trim();
	if (/^\|?[\s|:-]+\|?$/.test(text)) return "";
	return text.replace(/^\||\|$/g, "").replace(/\s*\|\s*/g, " · ").replace(/^(#+|[-*•>])\s+/, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, "").trim();
}

/** What changed from one report to the next, line by line; empty where they are the same, null where they are too long to compare. */
export function reportChanges(before: string, after: string): ReportLine[] | null {
	const [old, now] = [before, after].map((text) => text.split("\n").map(words).filter(Boolean)) as [string[], string[]];
	if (old.length > LINES_COMPARED || now.length > LINES_COMPARED) return null;
	// The longest run of lines both have, counted from the end, so the walk below goes forward.
	const kept = Array.from({ length: old.length + 1 }, () => new Uint16Array(now.length + 1));
	for (let a = old.length - 1; a >= 0; a--) for (let b = now.length - 1; b >= 0; b--) kept[a]![b] = old[a] === now[b] ? kept[a + 1]![b + 1]! + 1 : Math.max(kept[a + 1]![b]!, kept[a]![b + 1]!);
	const lines: ReportLine[] = [];
	for (let a = 0, b = 0; a < old.length || b < now.length;) {
		if (a < old.length && b < now.length && old[a] === now[b]) {
			lines.push({ is: "same", text: now[b]! });
			a++;
			b++;
		} else if (a < old.length && (b >= now.length || kept[a + 1]![b]! >= kept[a]![b + 1]!)) lines.push({ is: "gone", text: old[a++]! });
		else lines.push({ is: "new", text: now[b++]! });
	}
	// The line before and after a change say where it is; the rest that stayed is only in the way.
	const near = lines.map((_, at) => lines.slice(Math.max(0, at - 1), at + 2).some((line) => line.is !== "same"));
	if (!near.includes(true)) return [];
	return lines.flatMap((line, at) => (near[at] ? [line] : at === 0 || near[at - 1] ? [{ is: "skipped", text: "…" } as const] : []));
}
