// In which order an account's models stand in a menu.
import type { WebChatModelOption } from "./types";

export type OfferedModelRow = { option: WebChatModelOption; name: string; /** A newer version of it stands in the same list. */ older?: boolean };

/** Names of small models: in a list they stand after the large ones of the same age. */
const SMALL = /\b(?:haiku|luna|mini|nano|flash|lite|small|tiny)\b/i;
const VERSION = /(?<![\p{L}\d.])[vk]?(\d{1,2}(?:\.\d+)?)(?![\p{L}\d])/iu;

/**
 * An account's models as a person looks for them: company by company as they came in, in each the recommended one, then
 * the newest of every family with the small ones last, then the older versions, marked `older`. "Claude Opus 5.6" and
 * "Claude Opus 4.8" are one family; a name without a version is a family of its own. A model this version doesn't know
 * (`fromService`) stands behind the current ones it does, and makes none of them older.
 */
export function newestFirst(rows: OfferedModelRow[]): OfferedModelRow[] {
	const facts = new Map(rows.map((row) => {
		const version = VERSION.exec(row.name);
		return [row, { company: row.name.split(/[\s-]/)[0]!.toLowerCase(), family: version ? row.name.replace(version[0], "").replace(/\(.*?\)/g, "").toLowerCase().replace(/[\s-]+/g, " ").trim() : row.name, version: Number(version?.[1] ?? 0) }] as const;
	}));
	const of = (row: (typeof rows)[number]) => facts.get(row)!;
	const newest = new Map<string, number>();
	for (const row of rows) if (!row.option.fromService) newest.set(of(row).family, Math.max(newest.get(of(row).family) ?? 0, of(row).version));
	const companies = [...new Set(rows.map((row) => of(row).company))];
	return rows
		.map((row) => ({ ...row, older: of(row).version < (newest.get(of(row).family) ?? 0) && !row.option.recommended, facts: of(row) }))
		.sort((a, b) => Number(a.older) - Number(b.older)
			|| Number(!!a.option.fromService) - Number(!!b.option.fromService)
			|| companies.indexOf(a.facts.company) - companies.indexOf(b.facts.company)
			|| Number(!!b.option.recommended) - Number(!!a.option.recommended)
			|| Number(SMALL.test(a.name)) - Number(SMALL.test(b.name))
			|| b.facts.version - a.facts.version
			|| a.name.localeCompare(b.name))
		.map(({ facts: _, ...row }) => row);
}
