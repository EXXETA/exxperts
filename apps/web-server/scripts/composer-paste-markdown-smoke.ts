// What a formatted paste becomes in the composer's words: the converter's
// whole mapping, case by case, against parsed DOMs (jsdom stands in for the
// browser's DOMParser, as answer-display-smoke does). A paste without any of
// the formatted elements asks for no conversion at all: null is the plain
// text paste the composer already knows, and a paste whose words all sit in
// skipped elements is the same.
//
// Run: npx tsx apps/web-server/scripts/composer-paste-markdown-smoke.ts

import { pasteMarkdownOf, richPasteMarkdownOf } from "../../web-ui/src/components/composer-paste-markdown.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const { JSDOM } = await import("jsdom");
const md = (html: string): string | null => pasteMarkdownOf(new JSDOM(html).window.document.body);

function check(name: string, html: string, want: string | null): void {
	const got = md(html);
	assert(got === want, `${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
	console.log(`ok ${name}`);
}

check(
	"C1 heading, bold, italic, nested list and a link",
	"<h2>Plan</h2><p>Do <b>two</b> things:</p><ul><li>First <i>now</i></li><li>Second<ul><li>Nested</li></ul></li></ul><p>See <a href=\"https://example.com/x\">the page</a>.</p>",
	"## Plan\n\nDo **two** things:\n\n- First *now*\n- Second\n  - Nested\n\nSee [the page](https://example.com/x).",
);
check("C2 words in spans and divs ask for no conversion", "<div><span>Plain</span> words</div>", null);
check(
	"C3 a script, a style and an iframe give nothing, the bold stays",
	"<b>keep</b><script>alert(1)</script><style>.x{}</style><iframe src=\"https://e.co\"></iframe>",
	"**keep**",
);
check("C4a a link without an address is not formatting", "<a>no href</a>", null);
check("C4b a javascript address keeps its words only", "<a href=\"javascript:alert(1)\">bad</a> <b>ok</b>", "bad **ok**");
check(
	"C5 emojis ride through byte for byte",
	"<p>Team \u{1F680}\u{1F468}\u200D\u{1F469}\u200D\u{1F467} done \u2705</p><b>bold</b>",
	"Team \u{1F680}\u{1F468}\u200D\u{1F469}\u200D\u{1F467} done \u2705\n\n**bold**",
);
check("C6a a pre block is a fence around its plain words", "<pre><code>let a = 1;\nconsole.log(a);</code></pre>", "```\nlet a = 1;\nconsole.log(a);\n```");
check("C6b an inline code keeps its backticks", "<p>run <code>npm test</code> now</p>", "run `npm test` now");
check("C7 non-breaking spaces become one space, paragraphs stay apart", "<p>a&nbsp;&nbsp;&nbsp;b</p><p>x</p><p>y</p>", "a b\n\nx\n\ny");
check("C8 a paste of only skipped elements asks for no conversion", "<script>alert(1)</script>", null);
check("C9 numbered lists count on, and a nested one indents past its marker", "<ol><li>one</li><li>two<ol><li>deep</li></ol></li></ol>", "1. one\n2. two\n   1. deep");
check("C10 struck words keep their tildes", "<p><s>old</s> <del>gone</del></p>", "~~old~~ ~~gone~~");
check(
	"C11 word processor soup without a formatted element asks for no conversion",
	"<div><font color=\"red\"><div>Word soup</div><table><tr><td>cell</td></tr></table></font></div>",
	null,
);
check(
	"C12 bidi marks and a zero-width-joiner family stay untouched",
	"<b>\u200Fright-to-left\u200F</b> and <i>ZWJ \u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}</i>",
	"**\u200Fright-to-left\u200F** and *ZWJ \u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}*",
);
check("C13 entities come out as their characters", "<p>5&nbsp;\u20AC &amp; <b>AT&amp;T</b></p>", "5 \u20AC & **AT&T**");

// C14 goes through the guarded step the composer's paste handler takes: the browser's DOMParser stands in by the window's own.
(globalThis as { DOMParser?: unknown }).DOMParser = new JSDOM().window.DOMParser;
{
	const deep = "<div>".repeat(60_000) + "deep" + "</div>".repeat(60_000);
	const gaveUp = richPasteMarkdownOf(deep);
	assert(gaveUp === null, `C14 sixty thousand nested elements give up, they never throw, got ${JSON.stringify(gaveUp)}`);
	console.log("ok C14 sixty thousand nested elements give up, they never throw");
}

console.log("composer-paste-markdown smoke: ok");
