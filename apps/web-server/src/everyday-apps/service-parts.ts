/**
 * What a change in Notion or Linear would do, in the parts its question draws (call-shown.ts). Their arguments are nested,
 * and name pages and issues by numbers nobody knows; `names` holds what the service called them right before the question
 * (service-names.ts). An argument with a shape not known here is taken by nobody, so it is shown as it is.
 * Browser-safe: call-shown.ts is.
 */
import type { ShownPart } from "./call-shown.js";
import { CHANGES_LABEL, REPLACES } from "./service-words.js";

type Args = Record<string, unknown>;
/** `now`: what stands in it until the change, by the service's own names. */
export interface ServiceThing { title: string; now?: Readonly<Record<string, string | number>> }
export type ServiceNames = ReadonlyMap<string, ServiceThing>;

const isRecord = (value: unknown): value is Args => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const only = (value: Args, ...names: string[]): boolean => Object.keys(value).every((name) => names.includes(name));
const plain = (value: unknown): string | null => (isText(value) ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : value === null ? "nothing" : Array.isArray(value) && value.every(isText) ? value.join(", ") : null);

/** Notion's numbers: 32 letters that tell nobody anything. Linear's "GAR-12" is what people call the issue. */
const LONG_NUMBER = /^[0-9a-f-]{32,36}$/i;
/** What a call names by its number: "Choose the paint (GAR-12)", or the number alone where the service didn't say. Two things in one call may have one name, so there the number stays. */
function called(id: string, names: ServiceNames): string {
	const title = names.get(id)?.title;
	if (!title) return id;
	const alike = [...names.values()].filter((one) => one.title === title).length > 1;
	return LONG_NUMBER.test(id) && !alike ? title : `${title} (${id})`;
}

/** For what the change takes away or replaces. */
const UNTIL_NOW = " until now";
/** What stood there before a change is no word of what was done. */
export const saysUntilNow = (label: string): boolean => label.endsWith(UNTIL_NOW);

/** Notion puts one text where another was. What only gets longer reads as that, not as a loss; the text around it is said, as it is how Notion finds the place. */
function swapParts(before: string, after: string): ShownPart[] {
	const text = (label: string, value: string): ShownPart => ({ kind: "text", label, value });
	if (before && after.startsWith(`${before}\n`)) return [text("Adds", after.slice(before.length + 1)), text("Below", before)];
	if (before && after.endsWith(`\n${before}`)) return [text("Adds", after.slice(0, -before.length - 1)), text("Above", before)];
	return after ? [text("Takes out", before), text("Puts in its place", after)] : [text("Takes out", before)];
}

/** A page's fields, one to a line. The names of the fields are the person's own database's, so they stand in the text and not as labels of the card. */
function fieldsText(fields: Args): string | null {
	const lines = Object.entries(fields).map(([name, value]) => { const said = plain(value); return said === null ? null : `${name}: ${said}`; });
	return lines.includes(null) ? null : lines.join("\n");
}

/** Notion's lists of pieces of text. */
function richText(value: unknown): string | null {
	if (isText(value)) return value;
	if (!Array.isArray(value) || value.length === 0) return null;
	const pieces = value.map((piece) => (isRecord(piece) && only(piece, "type", "text") && (piece.type === undefined || piece.type === "text") && isRecord(piece.text) && only(piece.text, "content") && isText(piece.text.content) ? piece.text.content : null));
	return pieces.includes(null) ? null : pieces.join("");
}

const PARENTS: Readonly<Record<string, string>> = { page_id: "In the page", database_id: "In the database", data_source_id: "In the database", teamspace_id: "In the teamspace" };
/** Where Notion puts it; null where the call says it in a way not known here. */
function placePart(parent: unknown, names: ServiceNames): ShownPart | null {
	if (!isRecord(parent)) return null;
	const given = Object.entries(parent).filter(([name]) => name !== "type");
	const [[name, id] = []] = given;
	if (given.length !== 1 || !name || !isText(id) || !Object.hasOwn(PARENTS, name) || (parent.type !== undefined && parent.type !== name)) return null;
	return { kind: "line", label: PARENTS[name]!, value: called(id, names) };
}

/** The arguments that name pages of Notion, one or several. */
export const PAGE_ARGUMENTS = ["page_id", "page_ids", "page_or_database_ids"] as const;

export function notionParts(tool: string, args: Args, take: (...names: string[]) => void, names: ServiceNames): ShownPart[] {
	const parts: ShownPart[] = [];
	for (const name of PAGE_ARGUMENTS) {
		const ids = isText(args[name]) ? [args[name] as string] : Array.isArray(args[name]) && (args[name] as unknown[]).every(isText) ? args[name] as string[] : [];
		if (ids.length === 0) continue;
		take(name);
		for (const id of ids) parts.push({ kind: "line", label: tool === "notion-update-page" ? CHANGES_LABEL : tool === "notion-create-comment" ? "On the page" : "Page", value: called(id, names) });
	}
	for (const name of ["parent", "new_parent"]) {
		const place = placePart(args[name], names);
		if (!place) continue;
		take(name);
		parts.push(place);
	}
	if (tool === "notion-create-pages") {
		if (args.parent === undefined) parts.push({ kind: "note", words: "The room names no place for it, so Notion puts it among your private pages." });
		if (Array.isArray(args.pages) && args.pages.length > 0) {
			let whole = true;
			args.pages.forEach((page, at) => {
				const { properties, content, icon } = isRecord(page) ? page : {} as Args;
				const { title, ...fields } = isRecord(properties) ? properties : {} as Args;
				const nth = (args.pages as unknown[]).length > 1 ? ` ${at + 1}` : "";
				const other = fieldsText(fields);
				whole &&= isRecord(page) && only(page, "properties", "content", "icon") && (properties === undefined || isRecord(properties)) && (title === undefined || isText(title)) && (content === undefined || isText(content)) && (icon === undefined || isText(icon)) && other !== null;
				if (isText(title)) parts.push({ kind: "line", label: nth ? `Page${nth}` : "Title", value: title });
				else if (nth) parts.push({ kind: "line", label: `Page${nth}`, value: "" });
				if (isText(icon)) parts.push({ kind: "line", label: `Icon${nth && ` of page${nth}`}`, value: icon });
				if (other) parts.push({ kind: "text", label: `Fields${nth && ` of page${nth}`}`, value: other });
				if (isText(content) && content) parts.push({ kind: "text", label: `Text${nth && ` of page${nth}`}`, value: content });
			});
			if (whole) take("pages");
		}
	}
	if (tool === "notion-update-page") {
		if (isRecord(args.properties)) {
			const fields = fieldsText(args.properties);
			if (fields !== null) {
				take("properties");
				if (fields) parts.push({ kind: "text", label: "Sets these fields", value: fields });
			}
		}
		const swaps = Array.isArray(args.content_updates) ? args.content_updates : args.old_str !== undefined ? [{ old_str: args.old_str, new_str: args.new_str }] : [];
		if (swaps.length > 0 && swaps.every((one) => isRecord(one) && only(one, "old_str", "new_str") && isText(one.old_str) && isText(one.new_str))) {
			take("content_updates", "old_str", "new_str");
			for (const { old_str, new_str } of swaps as Array<{ old_str: string; new_str: string }>) parts.push(...swapParts(old_str, new_str));
		}
		if (args.command === "replace_content" && isText(args.new_str)) {
			take("new_str");
			parts.push({ kind: "note", words: REPLACES }, { kind: "text", label: "New text", value: args.new_str });
			const was = isText(args.page_id) ? names.get(args.page_id)?.now?.text : undefined;
			if (was) parts.push({ kind: "text", label: `Text${UNTIL_NOW}`, value: String(was) });
		}
		if (["update_properties", "update_content", "replace_content"].includes(args.command as string)) take("command");
	}
	for (const [name, label] of [["rich_text", "Comment"], ["markdown", "Comment"]] as const) {
		const said = richText(args[name]);
		if (said === null) continue;
		take(name);
		parts.push({ kind: "text", label, value: said });
	}
	if (args.user_confirmed === true) {
		take("user_confirmed");
		parts.push({ kind: "note", words: "Notion is told that you agreed." });
	}
	return parts;
}

const PRIORITIES = ["none", "urgent", "high", "medium", "low"];
const priority = (value: string | number): string => (typeof value === "number" && PRIORITIES[value]) || String(value);

export function linearParts(tool: string, args: Args, take: (...names: string[]) => void, names: ServiceNames): ShownPart[] {
	const parts: ShownPart[] = [];
	if (isText(args.id)) {
		take("id");
		// A comment has no name of its own to know it by.
		parts.push({ kind: "line", label: tool.startsWith("delete_") ? "Deletes" : CHANGES_LABEL, value: called(args.id, names) });
	}
	if (isText(args.issueId)) {
		take("issueId");
		parts.push({ kind: "line", label: "On the issue", value: called(args.issueId, names) });
	}
	// Linear puts the new in the place of the old, and only the service knows the old.
	const now = isText(args.id) && !tool.includes("comment") ? names.get(args.id)?.now : undefined;
	if (typeof args.priority === "number" && PRIORITIES[args.priority]) {
		take("priority");
		parts.push({ kind: "line", label: "Priority", value: PRIORITIES[args.priority]! });
		if (now?.priority !== undefined) parts.push({ kind: "line", label: `Priority${UNTIL_NOW}`, value: priority(now.priority) });
	}
	if (isText(args.dueDate) && now?.dueDate !== undefined) {
		take("dueDate");
		parts.push({ kind: "line", label: "Due date", value: args.dueDate }, { kind: "line", label: `Due date${UNTIL_NOW}`, value: String(now.dueDate) });
	}
	if (isText(args.description) && isText(args.id) && (tool === "save_issue" || tool === "update_issue")) {
		take("description");
		parts.push({ kind: "note", words: "This replaces the issue's whole description." }, { kind: "text", label: "Description", value: args.description });
		if (now?.description) parts.push({ kind: "text", label: `Description${UNTIL_NOW}`, value: String(now.description) });
	}
	if (tool.endsWith("_comment") && isText(args.body)) {
		take("body");
		parts.push({ kind: "text", label: "Comment", value: args.body });
	}
	return parts;
}
