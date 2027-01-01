// Long web pages are read beside the server, so no room waits for them: whole where that takes seconds, as bare words where
// it would take longer or the page breaks its reader. The page's order, tables and numbers survive being read in parts.
import assert from "node:assert/strict";

process.env.EXXPERTS_TEST_PAGE_LIMIT_MS = "12000";
const { extractReadable } = await import("../../../pi-package/extensions/fetch_url/page-words.js");
const { bareWords, readPage } = await import("../../../pi-package/extensions/fetch_url/page-reader.js");
const url = "https://long.example/page", page = (body: string) => `<!doctype html><title>Long &amp; whole</title><body>${body}</body>`;
const many = (count: number, one: (index: number) => string) => Array.from({ length: count }, (_, index) => one(index)).join("");

// In parts: every heading once and in order, points numbered on, a table's head over each part of it.
{
	const { markdown } = extractReadable(page(`<article>${many(900, (at) => `<h2>Part ${at}</h2><p>Some words of <a href="/x${at}">a note</a> that go on for a while.</p>`)}</article>`), url);
	assert.deepEqual([...markdown.matchAll(/^## Part (\d+)$/gm)].map(([, at]) => Number(at)), Array.from({ length: 900 }, (_, at) => at), "every part of a long page once, in order");
	assert.ok(markdown.includes("[a note](https://long.example/x899) that go on"), "with its last link");
	const list = extractReadable(page(`<p>Notes</p><ol>${many(2_000, (at) => `<li>Note ${at} of the list<ul><li>1. inner</li></ul></li>`)}</ol>`), url).markdown;
	assert.deepEqual([...list.matchAll(/^(\d+)\. Note (\d+) /gm)].filter(([, number, at]) => Number(number) !== Number(at) + 1).slice(0, 3).map(([line]) => line), [], "a long list is numbered on");
	assert.match(list, /^2000\. Note 1999 /m);
	const table = extractReadable(page(`<table><caption>Trains</caption><thead><tr><th>From</th><th>At</th></tr></thead><tbody>${many(2_000, (at) => `<tr><td>Platform ${at}</td><td>${at}:00</td></tr>`)}</tbody></table>`), url).markdown;
	assert.equal([...table.matchAll(/^\| Platform \d+ +\| \d+:00 +\|$/gm)].length, 2_000, `every row stays a row\n${table.slice(0, 600)}`);
	assert.ok((table.match(/\| From +\| At +\|/g)?.length ?? 0) > 1, "its head stands over each part");
	assert.equal(table.match(/Trains/g)?.length, 1, "its name once");
}

// Beside the server: this thread goes on meanwhile, page after page and two at once.
{
	let longest = 0, last = performance.now();
	const beat = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 10);
	const long = page(many(1_200, (at) => `<h2>Part ${at}</h2><p>Words of <a href="/x${at}">a note</a>, with <b>bold</b> ones.</p>`));
	const read = await Promise.all([readPage(long, url), readPage(long, url), readPage(page("<p>A short one.</p>"), url)]);
	clearInterval(beat);
	assert.ok(longest < 700, `the server goes on while long pages are read, held up ${Math.round(longest)} ms`);
	assert.ok(read.every(({ bare }) => !bare) && read[0].markdown.includes("## Part 1199") && read[0].title === "Long & whole", "each is read whole");
	assert.equal(read[2].markdown, "A short one.");
	for (const nth of ["second", "third"]) assert.equal((await readPage(page(`<p>The ${nth} page.</p>`), url)).markdown, `The ${nth} page.`, "the same thread reads on");
}

// A page its reader can't take in time gives its bare words, and a Stop ends the reading at once.
{
	const endless = page(`<p>Before.</p>${"<div>".repeat(3_000)}<p>In the depths &lt;3</p>`);
	const stop = new AbortController(), began = performance.now();
	setTimeout(() => stop.abort(), 1_500);
	await assert.rejects(readPage(endless, url, stop.signal), /abort/i);
	assert.ok(performance.now() - began < 5_000, "a Stop ends it");
	const read = await readPage(endless, url);
	assert.deepEqual([read.bare, read.title, read.markdown], [true, "Long & whole", "Long & whole\nBefore.\nIn the depths <3"], "its words come all the same");
	assert.equal((await readPage(page("<p>And the next one.</p>"), url)).markdown, "And the next one.", "and the next page is read");
}

// Bare words take one pass, however broken the page is.
{
	const began = performance.now();
	assert.equal(bareWords('<p>One<script>if (a < b) "</p>"</SCRIPT> two<!-- <p>no --><br>three<style>p{}</style> &amp; four'), "One two \nthree & four".replace(" \n", "\n"));
	for (const broken of ["<script>", "<", "<!--", "</", "<p ", "&lt"]) bareWords(broken.repeat(300_000));
	assert.ok(performance.now() - began < 3_000, `took ${Math.round(performance.now() - began)} ms`);
}
console.log("fetch_url long pages smoke passed");
process.exit(0);
