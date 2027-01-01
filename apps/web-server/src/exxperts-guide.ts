/**
 * What a room knows of exxperts itself: the guide that ships with the running version (docs/*.md), looked up on this
 * computer when somebody asks, so it is never older than the app and takes no room in the start text.
 *
 * A page is one whose first line is `<!-- guide -->`. Each `##` or `###` part is one answer; `<!-- ask: … -->` under its
 * heading holds other words people use for it, `<!-- open: settings/voice -->` the place in the app it speaks of.
 */
import fs from "node:fs";
import path from "node:path";
import { type ToolDefinition } from "@exxeta/exxperts-runtime";
import { Type } from "typebox";
import { type GuidePlace, guidePlaceLink, isGuidePlace } from "../../web-ui/src/guide-places.js";
import { EXXPERTS_GUIDE_TOOL_NAME } from "./persistent-room-tool-policy.js";
import { readAppVersion } from "./whats-new.js";

const REPO_ROOT = process.env.EXXETA_HOME ? path.resolve(process.env.EXXETA_HOME) : path.resolve(import.meta.dirname, "..", "..", "..");

export interface GuidePart {
	page: string;
	/** Its headings from the page's title down, as "Memory › Take back what a room noted". */
	title: string;
	heading: string;
	ask: string;
	open: GuidePlace[];
	text: string;
}

const MARK = /^\uFEFF?\s*<!--\s*guide\s*-->/;
const note = (text: string, name: string) => [...text.matchAll(new RegExp(`<!--\\s*${name}:\\s*([\\s\\S]*?)-->`, "g"))].map((match) => match[1]!.trim());

/** A guide page's parts, in order; a part with no words of its own, such as a heading over others, is left out. */
export function guideParts(page: string, markdown: string): GuidePart[] {
	const parts: GuidePart[] = [];
	const path: string[] = [];
	let lines: string[] = [], fenced = false;
	const close = () => {
		const raw = lines.join("\n");
		// A picture and an old anchor say nothing here, and a link to another page is a file the person never sees.
		const text = raw.replace(/<!--[\s\S]*?-->|<a id="[^"]*"><\/a>/g, "").replace(/^!\[[^\n]*$/gm, "").replace(/\[([^\]]+)\]\((?!https?:)[^)]*\)/g, "$1").replace(/\n{3,}/g, "\n\n").trim();
		const heads = path.filter(Boolean);
		if (text && heads.length) parts.push({ page, title: heads.join(" › "), heading: heads.at(-1)!, ask: note(raw, "ask").join("; "), open: note(raw, "open").flatMap((names) => names.split(/[;,]\s*/)).filter(isGuidePlace), text });
		lines = [];
	};
	for (const line of markdown.split(/\r?\n/)) {
		if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced;
		const head = fenced ? null : /^(#{1,3})\s+(.+?)\s*#*$/.exec(line);
		if (!head) { lines.push(line); continue; }
		close();
		path.length = head[1]!.length - 1;
		path[head[1]!.length - 1] = head[2]!.replace(/[*`]/g, "");
	}
	close();
	return parts;
}

const STOP = new Set("a an and any are as at be been but by can could did do does for from get had has have how i if in into is it its just like make me my no not of on or our should so some than that the their them then there these they this to too up us use was we were what when where which who why will with would you your exxperts room rooms app thing want need please im ive here using uses used about able possible tell know".split(" "));
/** A word's root, near enough to bring "deleted", "deletes" and "deleting" together. */
const root = (word: string) => (word.length > 4 ? word.replace(/(?:ies|y)$/, "i").replace(/(?:ing|ed|es|s|e)$/, "") : word.replace(/s$/, ""));
const tokens = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\bback(?:ed|ing|s)?[ -]up(s?)\b/g, "backup$1").replace(/can['’]?t\b/g, "can not").replace(/n['’]t\b/g, " not").replace(/['’]s\b/g, " is").replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
const words = (text: string) => tokens(text).filter((word) => word.length > 1 && !STOP.has(word)).map(root);
const counted = (text: string) => { const counts = new Map<string, number>(); for (const word of words(text)) counts.set(word, (counts.get(word) ?? 0) + 1); return counts; };

/** How far a question is one of the ways people ask for a part, every small word counted: "what can't you do" has no other. */
const sameAsk = (asked: ReadonlySet<string>, ways: ReadonlyArray<ReadonlySet<string>>) => Math.max(0, ...ways.map((way) => { const both = [...asked].filter((word) => way.has(word)).length; return both / (asked.size + way.size - both); }));

export interface Guide { find(question: string): GuidePart[] }

/** A word counts most in a part's own heading and what people ask it with, less in its page's title, least in its text. */
export function guideOf(parts: readonly GuidePart[]): Guide {
	const read = parts.map((part) => ({ part, head: counted(`${part.heading} ${part.ask}`), page: counted(part.title), text: counted(part.text), long: words(part.text).length, ways: [part.heading, ...part.ask.split(";")].map((way) => new Set(tokens(way))) }));
	const mean = read.reduce((sum, each) => sum + each.long, 0) / Math.max(1, read.length);
	const seen = new Map<string, number>();
	for (const each of read) for (const word of new Set([...each.head.keys(), ...each.page.keys(), ...each.text.keys()])) seen.set(word, (seen.get(word) ?? 0) + 1);
	const rare = (word: string) => Math.log(1 + (read.length - (seen.get(word) ?? 0) + 0.5) / ((seen.get(word) ?? 0) + 0.5));
	return {
		find(question) {
			const asked = [...new Set(words(question))];
			const whole = new Set(tokens(question));
			if (asked.length === 0) return read.map((each) => ({ part: each.part, same: sameAsk(whole, each.ways) })).filter((each) => each.same >= 0.5).sort((a, b) => b.same - a.same).slice(0, 2).map((each) => each.part);
			const known = asked.reduce((sum, word) => sum + rare(word), 0);
			const scored = read.map((each) => {
				let score = 0, met = 0;
				for (const word of asked) {
					const often = each.text.get(word) ?? 0;
					const here = (each.head.has(word) ? 2.6 : 0) + (each.page.has(word) ? 0.8 : 0) + (often * 2.2) / (often + 1.2 * (0.4 + 0.6 * (each.long / mean)));
					if (here > 0) met += rare(word);
					score += here * rare(word);
				}
				// Only a way that holds every word that says something: "is my data sent anywhere" is not "is my export sent anywhere".
				const same = asked.every((word) => each.head.has(word)) ? sameAsk(whole, each.ways) : 0;
				return { part: each.part, score: same >= 0.6 ? score * (1 + same) + 10 * same : score, met: met / known };
			}).filter((each) => each.met >= 0.34).sort((a, b) => b.score - a.score);
			return scored.slice(0, 3).filter((each) => each.score >= scored[0]!.score * 0.45).map((each) => each.part);
		},
	};
}

/** What changed in this version, from the changelog's first part that has something in it. */
function newsParts(): GuidePart[] {
	const file = path.join(REPO_ROOT, "CHANGELOG.md");
	const newest = fs.existsSync(file) ? fs.readFileSync(file, "utf-8").split(/^(?=## )/m).slice(1).find((part) => part.split("\n").slice(1).join("").trim()) : undefined;
	if (!newest) return [];
	const text = newest.split("\n").slice(1).join("\n").trim();
	return [{ page: "CHANGELOG.md", title: "What's new in this version", heading: "What's new in this version", ask: "news; new features; changes; changelog; release notes; last update", open: [], text: text.length > 3_000 ? `${text.slice(0, text.lastIndexOf("\n", 3_000))}\n…and more, in the app's What's new.` : text }];
}

let guide: Guide | undefined;
/** Read once: an update restarts the app. */
function shippedGuide(): Guide {
	if (guide) return guide;
	const folder = path.join(REPO_ROOT, "docs");
	const pages = (fs.existsSync(folder) ? fs.readdirSync(folder) : []).filter((name) => name.endsWith(".md")).sort().map((name) => [name, fs.readFileSync(path.join(folder, name), "utf-8")] as const);
	const marked = pages.filter(([, text]) => MARK.test(text));
	guide = guideOf([...(marked.length ? marked : pages).flatMap(([name, text]) => guideParts(name, text)), ...newsParts()]);
	return guide;
}

/** What the lookup answers, for the room to pass on in its own words. */
export function guideAnswer(question: string, from: Guide = shippedGuide()): string {
	const version = readAppVersion(REPO_ROOT);
	const found = from.find(question);
	if (found.length === 0) return `The guide of this version has nothing on that. Try once in other words; if that finds nothing either, tell the user you don't know of it in exxperts, and name no setting.`;
	const links = [...new Set(found.flatMap((part) => part.open))];
	return [
		`From the guide of exxperts${version ? ` ${version}` : ""}. Answer from it in a few sentences, with its names for buttons and pages.`,
		...found.map((part) => `## ${part.title}\n\n${part.text}${part.open.length ? `\n\nOpens it: ${part.open.map(guidePlaceLink).join(" ")}` : ""}`),
		...(links.length ? ["Where a link opens the place your answer speaks of, put it on a line of its own, exactly as written."] : []),
	].join("\n\n");
}

export function createExxpertsGuideTool(): ToolDefinition<any, any> {
	return {
		name: EXXPERTS_GUIDE_TOOL_NAME,
		label: "exxperts guide",
		description: "Look up in the guide of this version of exxperts how it works: its features, settings, buttons, privacy, costs, phone, voice, memory, files, what it can't do.",
		parameters: Type.Object({ question: Type.String({ description: "What the user wants to know, in a few English words, such as stop a room from taking notes" }) }),
		execute: async (_toolCallId: string, params: { question?: unknown }) => ({ content: [{ type: "text", text: guideAnswer(String(params?.question ?? "")) }], details: undefined }),
	};
}
