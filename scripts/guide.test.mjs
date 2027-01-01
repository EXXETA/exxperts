// The guide in docs/ is read by people, and by rooms that are asked how
// exxperts works. Both go wrong the day a button gets another name, so this
// holds each page to the app as it is.
//
// How a page of the guide is written (docs/writing-the-guide.md has the whole
// of it): its first line is `<!-- guide -->`, each heading with its text is
// one answer, and **bold** is only for words exactly as they stand on the
// screen, with → between the steps of a way there.
//
// A name that belongs to somebody else's screen, such as a phone's or a
// provider's, stands in the page's `<!-- not ours: Share; Add to Home Screen -->`.
//
//   node --test scripts/guide.test.mjs   (from the repository root)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { appLabels, isShown, pageNames, plain } from "./guide-labels.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const docs = path.join(root, "docs");

/** A room answers from whole sections, so a long one costs every question that finds it. */
const LONGEST_SECTION = 2000;

const everyPage = fs.readdirSync(docs).filter((name) => name.endsWith(".md")).map((name) => read(`docs/${name}`));
const guide = everyPage.filter((page) => page.guide);
const linked = [...everyPage, ...["README.md", "SECURITY.md", "CONTRIBUTING.md", "apps/desktop/README.md"].map(read)];

function read(file) {
	const text = fs.readFileSync(path.join(root, file), "utf8");
	const lines = text.split("\n");
	let fenced = false;
	const sections = [];
	const prose = lines.map((line, i) => {
		if (/^\s*(?:```|~~~)/.test(line)) { fenced = !fenced; return ""; }
		if (fenced) return "";
		const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
		if (heading) sections.push({ level: heading[1].length, title: heading[2], line: i + 1, text: "" });
		return line;
	});
	for (const [i, section] of sections.entries()) section.text = lines.slice(section.line, (sections[i + 1]?.line ?? lines.length + 1) - 1).join("\n");
	const anchors = anchorsOf(sections);
	for (const { 1: id } of text.matchAll(/<\w+\s[^>]*\b(?:id|name)="([^"]+)"/g)) anchors.add(id);
	return { file, guide: lines[0].trim() === "<!-- guide -->", text, prose, sections, anchors };
}

/** The anchors GitHub gives headings: small letters, no signs, spaces as hyphens, and a number when one comes twice. */
function anchorsOf(sections) {
	const seen = new Map();
	return new Set(sections.map(({ title }) => {
		const slug = title.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/<[^>]+>/g, "").toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
		const times = seen.get(slug) ?? 0;
		seen.set(slug, times + 1);
		return times ? `${slug}-${times}` : slug;
	}));
}

const comments = (text, name) => [...text.matchAll(new RegExp(`<!--\\s*${name}:\\s*([\\s\\S]*?)-->`, "g"))].map((one) => one[1].trim());
const none = (wrong, says) => assert.equal(wrong.length, 0, `${says}\n  ${wrong.join("\n  ")}\n`);

const labels = appLabels(root);
const constants = ["apps/web-ui/src/memory-surface-copy.ts", "apps/web-server/src/room-box/card-text.ts"].map((file) => fs.readFileSync(path.join(root, file), "utf8")).join("\n");
const inSettings = new Set([...pageNames(path.join(root, "apps/web-ui/src/App.tsx")).values(), "General"].map(plain));
const inRoomSettings = new Set([...pageNames(path.join(root, "apps/web-ui/src/components/RoomSettingsModal.tsx"), constants).values(), "Conversation", "Archive or delete"].map(plain));

test("every word in bold is on the screen as the guide writes it", () => {
	const wrong = [];
	for (const page of guide) {
		const theirs = new Set(comments(page.text, "not ours").flatMap((list) => list.split(";")).map(plain));
		const asked = [...page.prose.map((line) => line.replace(/`[^`]*`/g, "")).join("\n").matchAll(/\*\*([\s\S]+?)\*\*/g)];
		for (const { 1: bold } of asked) {
			// Between steps the arrow has spaces around it; a label may hold one itself, as "Name A→Z" does.
			const steps = bold.split(/\s→\s/).map(plain);
			for (const step of steps) if (!theirs.has(step) && !isShown(labels, step)) wrong.push(`${page.file}: **${plain(bold)}**${steps.length > 1 ? `, at "${step}"` : ""}`);
			const pages = steps[0] === "Settings" ? inSettings : steps[0] === "Room settings" ? inRoomSettings : undefined;
			if (pages && steps[1] && !pages.has(steps[1])) wrong.push(`${page.file}: **${plain(bold)}**, there is no page "${steps[1]}" in ${steps[0]}`);
		}
	}
	none([...new Set(wrong)], "The guide names what the app doesn't show. Write it as it stands on the screen, or without bold if it isn't a label:");
});

/** Pages of somebody else's settings, which the app leads to as well. */
const THEIR_SETTINGS = /^(?:Data controls|Privacy, Export data)/;

test("what the app says, to a person or to a room, leads to pages of its settings that are there", () => {
	const wrong = [];
	for (const { file, text } of labels.said) {
		for (const { 1: window, 2: way } of text.matchAll(/\b([Rr]oom settings|Settings)(?:,| →| ›) ([A-Z][^.;:!?"“”()]*)/g)) {
			const pages = window === "Settings" ? inSettings : inRoomSettings;
			if (!THEIR_SETTINGS.test(way) && ![...pages].some((page) => way === page || (way.startsWith(page) && !/^[\p{L}]/u.test(way.slice(page.length))))) wrong.push(`${file}: ${window}, ${way}`);
		}
	}
	none([...new Set(wrong)], "The app sends people to a page that isn't there:");
});

test("every link of the guide leads somewhere", () => {
	const wrong = [];
	const byFile = new Map(linked.map((page) => [page.file, page]));
	for (const page of linked) {
		for (const { 1: target } of page.prose.map((line) => line.replace(/`[^`]*`/g, "")).join("\n").matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
			if (/^[a-z][a-z+.-]*:/i.test(target)) continue;
			const [place, anchor] = target.split("#");
			const file = place ? path.posix.join(path.posix.dirname(page.file), decodeURIComponent(place)) : page.file;
			if (!fs.existsSync(path.join(root, file))) wrong.push(`${page.file}: ${target}, no such file`);
			else if (anchor && byFile.has(file) && !byFile.get(file).anchors.has(anchor)) wrong.push(`${page.file}: ${target}, no such heading`);
		}
	}
	none(wrong, "These links lead nowhere:");
});

test("every page stands in the index, and every picture on a page", () => {
	const index = read("docs/README.md").text;
	none(everyPage.filter(({ file }) => file !== "docs/README.md" && !index.includes(`(${path.basename(file)}`)).map(({ file }) => file), "docs/README.md doesn't lead to:");
	const pictures = path.join(docs, "pictures");
	const words = everyPage.map(({ text }) => text).join("\n");
	none(fs.existsSync(pictures) ? fs.readdirSync(pictures).filter((name) => /\.(?:png|jpe?g|webp|gif|svg)$/.test(name) && !words.includes(`pictures/${name}`)) : [], "No page shows these pictures:");
});

test("every section is one answer, short enough to give whole", () => {
	const wrong = [];
	for (const page of guide) {
		for (const section of page.sections) {
			const size = section.text.replace(/<!--[\s\S]*?-->/g, "").replace(/^!\[.*$/gm, "").trim().length;
			if (size > LONGEST_SECTION) wrong.push(`${page.file}:${section.line} "${section.title}" has ${size} letters, ${LONGEST_SECTION} at most`);
			if (section.level > 3) wrong.push(`${page.file}:${section.line} "${section.title}" is deeper than ###`);
			if (section.level === 2 && size === 0 && page.sections[page.sections.indexOf(section) + 1]?.level !== 3) wrong.push(`${page.file}:${section.line} "${section.title}" is empty`);
			if (comments(section.text, "ask").length > 1 || comments(section.text, "open").length > 1) wrong.push(`${page.file}:${section.line} "${section.title}" has two ask: or open: lines`);
		}
	}
	none(wrong, "Cut these sections anew:");
});

test("every place a section opens is one the app knows", (t) => {
	const list = path.join(root, "apps/web-ui/src/guide-places.ts");
	if (!fs.existsSync(list)) return t.skip("the app can't open places from an answer yet");
	const known = fs.readFileSync(list, "utf8");
	none(guide.flatMap((page) => comments(page.text, "open").filter((place) => !new RegExp(`^\\s*"?${place}"?:`, "m").test(known)).map((place) => `${page.file}: ${place}`)), "guide-places.ts has no such place:");
});

test("every command and setting of the environment in the docs exists", () => {
	const code = ["bin", "scripts", "apps/web-server/src", "apps/desktop/src", "pi-package", "runtime/packages/ai/src", "runtime/no-live-keys.ts", "install.sh", "install.ps1"].flatMap(function files(place) {
		const full = path.join(root, place);
		if (fs.statSync(full).isFile()) return [full];
		return fs.readdirSync(full, { withFileTypes: true }).filter((one) => !/^(?:node_modules|dist)$/.test(one.name)).flatMap((one) => files(path.join(place, one.name)));
	}).filter((file) => !/guide(?:-labels|\.test)\.mjs$/.test(file)).map((file) => fs.readFileSync(file, "utf8")).join("\n");
	const words = everyPage.map((page) => [page.file, page.text]);
	const wrong = words.flatMap(([file, text]) => [...new Set(text.match(/\bEXX(?:PERTS|ETA)_[A-Z0-9_]*[A-Z0-9]\b/g) ?? [])].filter((name) => !code.includes(name)).map((name) => `${file}: ${name}`));
	const commands = new Set(["web", "setup", "service", "pair"]);
	for (const [file, text] of words) for (const { 1: command } of [...text.matchAll(/```[\s\S]*?```|`[^`\n]+`/g)].join("\n").matchAll(/(?:^|[`\n&;])\s*exxperts ([a-z]+)/g)) if (!commands.has(command)) wrong.push(`${file}: exxperts ${command}`);
	none(wrong, "The docs name what the code doesn't have:");
});
