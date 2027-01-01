/**
 * What Notion and Linear call the pages and issues a change is for, and what stands there until then, asked over the same connection right before the
 * question: a card that says "Change this page?" with nothing but a number asks for a blind yes. It is only read, with
 * the service's own tools for that, and a name that doesn't come in time is left out.
 */
import type { EverydayApp } from "./everyday-tools.js";
import { PAGE_ARGUMENTS, type ServiceThing } from "./service-parts.js";

type Ask = (name: string, input: Record<string, unknown>, ms: number) => Promise<{ isError?: unknown; content?: unknown; structuredContent?: unknown }>;
const NAME_MS = 6_000;
/** The first of a long list are enough to know which ones are meant. */
const MOST = 5;
/** Of a text that is there now: a long page would push the question out of reach. */
const MOST_LETTERS = 20_000;

const ids = (value: unknown): string[] => (typeof value === "string" && value ? [value] : Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : []);

function readTool(app: EverydayApp | null, tool: string, args: Record<string, unknown>): { tool: string; ids: string[] } | null {
	if (app === "notion") {
		const parents = [args.parent, args.new_parent].flatMap((parent) => (parent && typeof parent === "object" ? ["page_id", "database_id", "data_source_id"].flatMap((name) => ids((parent as Record<string, unknown>)[name])) : []));
		return { tool: "notion-fetch", ids: [...PAGE_ARGUMENTS.flatMap((name) => ids(args[name])), ...parents] };
	}
	if (app === "linear") return { tool: "get_issue", ids: [...(tool === "save_issue" || tool === "update_issue" ? ids(args.id) : []), ...ids(args.issueId)] };
	return null;
}

/** A value both services write by itself or with its name beside it: `"High"`, `2`, `{ value: 2, name: "High" }`. */
function said(value: unknown): string | number | undefined {
	const one = value && typeof value === "object" ? (value as { name?: unknown }).name : value;
	return typeof one === "string" ? one.slice(0, MOST_LETTERS) : typeof one === "number" ? one : undefined;
}

/** What an answer says of the thing, which both services give as an object, by itself or written out as text. */
function thingIn({ isError, content, structuredContent }: Awaited<ReturnType<Ask>>): ServiceThing | null {
	if (isError === true) return null;
	const texts = Array.isArray(content) ? content.flatMap((part: { type?: unknown; text?: unknown }) => (part?.type === "text" && typeof part.text === "string" ? [part.text] : [])) : [];
	for (const read of [() => structuredContent, ...texts.map((text) => () => JSON.parse(text) as unknown)]) {
		try {
			const thing = read() as Record<string, unknown> | null | undefined;
			if (typeof thing?.title === "string" && thing.title.trim()) return { title: thing.title.replace(/\s+/g, " ").trim().slice(0, 120), now: Object.fromEntries(Object.entries(thing).flatMap(([name, value]) => { const words = said(value); return words === undefined ? [] : [[name, words]]; })) };
		} catch {}
	}
	return null;
}

export async function serviceNames(app: EverydayApp | null, tool: string, args: unknown, ask: Ask | undefined, mayRead: (tool: string) => boolean): Promise<ReadonlyMap<string, ServiceThing>> {
	const names = new Map<string, ServiceThing>();
	const look = ask && args && typeof args === "object" ? readTool(app, tool, args as Record<string, unknown>) : null;
	if (!look || !mayRead(look.tool)) return names;
	await Promise.all([...new Set(look.ids)].slice(0, MOST).map(async (id) => {
		const thing = await ask!(look.tool, { id }, NAME_MS).then(thingIn, () => null);
		if (thing) names.set(id, thing);
	}));
	return names;
}
