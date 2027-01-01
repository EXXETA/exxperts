/**
 * Two rules of the page's look, read from its style files. A button gets its look in 01-base.css alone: any other file
 * says only where one sits, so no screen has buttons of its own. And every word is in Sen, or in the face for code;
 * a keycap alone is in the computer's own, which draws ⌘ and ⇧ at a letter's height.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";

const folder = fileURLToPath(new URL("../apps/web-ui/src/styles/", import.meta.url));
const FAMILY = "01-base.css";
const PLACE = /^(?:margin|flex|grid|inset|align-self|justify-self|order|position|top|right|bottom|left|(?:min-|max-)?width|visibility|z-index|-webkit-app-region|--)/;

/** What may differ all the same, and why. */
const KNOWN = new Map([
	["15-message-states.css: .answer-stop-line .rs-btn:disabled", "a stopped answer ends without its button turning grey for a moment"],
	["43-file-edit.css: .artifact-viewer-head .file-edit-save.rs-btn", "answers a finger on more than its fill shows"],
	["43-room-jobs.css: .job-report .job-actions > .rs-btn", "a report's buttons share one line on a phone"],
	["44-settings-look.css: & :is(.pane-head-actions, .settings-nothing) .rs-btn", "an icon before its words"],
	["44-settings-look.css: & > .rs-btn", "a long name is cut off"],
	["44-settings-look.css: & .pane-head-actions .rs-btn", "an icon before its words"],
	["48-settings-look-skills.css: & > .rs-btn", "the quiet end of a row"],
	["53-settings-look-one-ai.css: & .group-head .rs-btn:not(.add-provider-toggle)", "the quiet end of a heading"],
	["60-calm.css: .transcript-turn .answer-stop-line > .rs-btn", "shows as the pointer comes to its answer"],
	["60-calm.css: .transcript-turn .bubble-row:is(:hover, :focus-within) .answer-stop-line > .rs-btn", "the same"],
	["60-calm.css: .transcript-turn :is(.learned-act:not(.task-offer *), .answer-stop-line > .rs-btn)", "what is pressed in a line of the chat reads as the line's words"],
	["60-calm.css: & > .rs-btn", "the same"],
	["60-calm.css: :is(.topbar-actions, .att-head) .rs-btn-icon.rs-btn-icon.rs-btn-icon", "round buttons over the chat, their ring close around them"],
	["60-calm.css: html.phone-app .composer-box .rs-btn-icon.room-menu-button::before", "a finger's 44 px around a 32 px button"],
	["60-calm.css: html.phone-app .memory-ask-box .ask-under-row .rs-btn::before", "the same"],
]);

/** The element a selector is about: its last part, without what :has() and :not() name. */
const subject = (selector) => {
	let bare = selector;
	for (let before; before !== bare;) { before = bare; bare = bare.replace(/:(?:has|not)\((?:[^()]|\([^()]*\))*\)/g, ""); }
	let depth = 0, from = 0;
	[...bare].forEach((c, at) => { if (c === "(") depth++; else if (c === ")") depth--; else if (depth === 0 && /[\s>+~]/.test(c)) from = at + 1; });
	return bare.slice(from);
};

export function ownButtonLooks(name, css) {
	const found = [];
	postcss.parse(css).walkRules((rule) => {
		const looks = rule.nodes.filter((one) => one.type === "decl" && !PLACE.test(one.prop) && !(one.prop === "display" && one.value === "none")).map((one) => one.prop);
		if (looks.length === 0) return;
		for (const selector of rule.selectors) if (/\.rs-(?:btn|quiet)\b/.test(subject(selector.trim()))) found.push([`${name}: ${selector.trim().replace(/\s+/g, " ")}`, looks.join(", ")]);
	});
	return found;
}

const files = readdirSync(folder).filter((name) => name.endsWith(".css")).map((name) => [name, readFileSync(folder + name, "utf8")]);

test("the check finds a button's own look, and lets its place be", () => {
	const of = (css) => ownButtonLooks("x.css", css).length;
	assert.equal(of(".pane .rs-btn { padding: 2px }"), 1);
	assert.equal(of("@media (max-width: 760px) { .rs-quiet:hover { color: red } }"), 1);
	assert.equal(of(".pane .rs-btn { margin-left: auto; width: 100% } .row:has(> .rs-btn) { gap: 4px } .x:not(.rs-btn) { color: red } .rs-btn .icon { color: red }"), 0);
});

test("a button gets its look in one place", () => {
	const found = files.filter(([name]) => name !== FAMILY).flatMap(([name, css]) => ownButtonLooks(name, css));
	assert.deepEqual(found.filter(([where]) => !KNOWN.has(where)).map((one) => one.join(" sets ")), [], `set it in ${FAMILY}, or say here why this one differs`);
	const seen = new Set(found.map(([where]) => where));
	assert.deepEqual([...KNOWN.keys()].filter((where) => !seen.has(where)), [], "what is no longer in the styles goes from the list");
});

test("every word is in the app's own face", () => {
	const faces = files.flatMap(([name, css]) => [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/font-family:\s*([^;}]+)/g)].map(([, face]) => [name, face.trim().replace(/["']/g, "")]));
	assert.deepEqual(faces.filter(([, face]) => !/^(?:Sen\b|inherit$|var\(--exx-font-(?:sans|mono)\b|ui-monospace\b|system-ui\b|KaTeX)/.test(face)).map((one) => one.join(": ")), []);
});
