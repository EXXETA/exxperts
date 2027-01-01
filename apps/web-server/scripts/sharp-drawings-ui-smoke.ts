// A drawing made of lines, which Office keeps as itself (SVG) and as a small picture for old programs, driven in the page
// against a real server. The made-up drawing is green and its small picture red, so the colour tells which one is shown.
//
// row 1  slides and a Word file show the drawing, not the small picture, where they are read
// row 2  one that would run a script or load something does neither, and is drawn without it
// row 3  a chart that is a drawing alone, with a dashed line and a ground in percent, shows
// row 4  one large logo many times in a paragraph of a small Word file doesn't keep it from opening
// row 5  where a small picture stands without its drawing on one slide, both slides show the picture
// row 6  the drawing shows where its small picture is too large to
// row 7  a broken one, and ones that would hold up the window for minutes, keep the small picture, and the page stays awake
// row 8  hundreds of drawings in one file don't hold the page up either
// Offline: a synthetic model. Throwaway HOME. Run: npm run smokes -- sharp-drawings-ui
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { deckFile, type Rel, slidePicture, wordFile, wordParagraph, wordPicture } from "./office-fixtures.js";
import { baseUrl, openRoom, requestJson, startRoomStateServer, stopRoomStateServer, tempHome } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome, openRoomPanel, roomShown, withPanelClosed } from "./smoke-open-app.js";

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("SKIPPED: sharp-drawings-ui-smoke (Chromium not installed)");
		process.exit(0);
	}
}

const failures: string[] = [];
async function row(name: string, body: () => Promise<void>): Promise<void> {
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// ── Drawings ──

/** Red all over, two points wide. */
const RED = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGN4oKAARAwQCgAijgSBfUMUDgAAAABJRU5ErkJggg==", "base64");
const GREEN = '<rect width="24" height="24" fill="#00c800"/>';
const svg = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 24 24" width="24" height="24">${inside}</svg>`;
/** Nine steps, each drawing the one before ten times. */
const NINE = Array.from({ length: 9 }, (_, step) => step);
const patterns = (step: (at: number) => string) => `<pattern id="p0" width=".1" height=".1">${GREEN}</pattern>${NINE.map((at) => `<pattern id="p${at + 1}" width=".1" height=".1">${step(at)}</pattern>`).join("")}<rect width="24" height="24" fill="url(#p9)"/>`;
const ten = (attributes: string) => `<rect width="1" height="1" ${attributes}/>`.repeat(10);
const copiesBy = (name: (at: number) => string) => svg(`<defs><g id="g0">${GREEN}</g>${NINE.map((at) => `<g id="g${at + 1}">${`<use href="${name(at)}"/>`.repeat(10)}</g>`).join("")}</defs><use href="#g9"/>`);
const copies = copiesBy((at) => `#g${at}`);
/** A line whose parts all cross one another. */
const crossing = (corners: number) => `M0 0${Array.from({ length: corners }, (_, at) => `L${(at * 7) % 24} ${(at * 11) % 24}`).join("")}`;
/** A picture that says it is a few points wide and holds one of 16,000 by 16,000. */
const largeGif = (width: number) => `data:image/gif;base64,${Buffer.from([...Buffer.from("GIF89a"), width, 0, 1, 0, 0x80, 0, 0, 255, 0, 0, 0, 255, 0, 0x2c, 0, 0, 0, 0, 0x80, 0x3e, 0x80, 0x3e, 0, 2, 2, 0x4c, 1, 0, 0x3b]).toString("base64")}`;
const HARMFUL: Record<string, string> = {
	"no drawing at all": '<svg width="24" height="24"/>',
	copies,
	"copies by a coded name": copiesBy((at) => `#%67${at}`),
	"copies by a broken name": copiesBy((at) => `#g&#10;${at}`),
	"a drawing inside the drawing": svg(`<image width="24" height="24" href="data:image/svg+xml;base64,${Buffer.from(copies).toString("base64")}"/>`),
	patterns: svg(patterns((at) => ten(`fill="URL(#p${at})"`))),
	"patterns for a group": svg(patterns((at) => `<g fill="url(#p${at})">${ten("")}</g>`)),
	"patterns by a style sheet": svg(`<style>${NINE.map((at) => `.c${at}{fill:url(#p${at})}`).join("")}</style>${patterns((at) => ten(`class="c${at}"`))}`),
	"masks written another way": svg(`<style>rect{mask:u\\72l(#m)}</style><mask id="m"><path fill="#fff" d="M0 0h24v24z"/></mask>${GREEN.repeat(3_000)}`),
	"patterns by a style's own function": svg(`<style>@function --p(--n){result:url("#p" var(--n))}${NINE.map((at) => `.c${at}{fill:--p(${at})}`).join("")}</style>${patterns((at) => ten(`class="c${at}"`))}`),
	blurs: svg(`<style>rect{filter:blur(9px)}</style>${GREEN.repeat(3_000)}`),
	"blurs one after the other": svg(`<g style="filter:${"blur(1px) ".repeat(300)}">${GREEN}</g>`),
	"a long line copied": svg(`<defs><path id="l" fill="#00c800" d="${crossing(20_000)}"/></defs>${'<use href="#l"/>'.repeat(300)}`),
	"a very long line": svg(`<path fill="#00c800" stroke="#00c800" stroke-linejoin="round" d="${crossing(300_000)}"/>`),
	"a long text copied": svg(`<defs><text id="t" fill="#00c800">${"Harbour ".repeat(9_000)}</text></defs>${'<use href="#t"/>'.repeat(300)}`),
	"a style sheet that takes long to read": svg(`<style>${"@import ".repeat(30_000)}</style>${GREEN}`),
	"style rules for many parts": svg(`<style>${".a{}".repeat(50_000)}</style>${'<g class="a"/>'.repeat(40_000)}${GREEN}`),
	"a word that never ends": svg(`${GREEN}<filter id="f" width="1" height="1" x="999"/><path transform="${"a".repeat(500_000)}" filter="url(#f)" d="M0 0h9v9z"/>`),
	"thousands of fonts": svg(`${GREEN}<text y="9" font-family="${Array.from({ length: 20_000 }, (_, at) => `Harbour ${at}`).join(",")}">a</text>`),
	"blurs that name each other": svg(`<filter id="f"><feOffset result="r0"/>${[0, 1, 2].map((at) => `<feMerge result="r${at + 1}">${`<feMergeNode in="r${at}"/>`.repeat(1_000)}</feMerge>`).join("")}</filter><g filter="url(#f)">${GREEN}</g>`),
	"photos larger than they say": svg(`${GREEN}${Array.from({ length: 60 }, (_, at) => `<image width="24" height="24" href="${largeGif(at + 1)}"/>`).join("")}`),
	"circles far larger than the page": svg(`${GREEN}<g transform="scale(1e8)">${'<circle r="1" stroke="#00c800" stroke-width=".3"/>'.repeat(9_000)}</g>`),
	"a line closed again and again": svg(`${GREEN}<marker id="m" markerWidth="9" markerHeight="9"><circle r="9"/></marker><path marker-mid="url(#m)" d="M0 0${"z".repeat(800_000)}"/>`),
	"a blur over a huge field": svg(`<filter id="f" filterUnits="userSpaceOnUse" x="-99999" y="-99999" width="199999" height="199999"><feGaussianBlur stdDeviation="50"/><feDropShadow dx="9999" dy="9999" stdDeviation="99"/></filter>${'<g filter="url(#f)">'.repeat(12)}${GREEN}${"</g>".repeat(12)}`),
	"short dashes in a part of a text": svg(`<text y="20" font-size="900" stroke="#00c800"><tspan stroke-dasharray=".004">${"Harbour ".repeat(12)}</tspan></text>`.repeat(20)),
	"dashes without a space": svg(`<path stroke="#00c800" stroke-dasharray=".0001.0001" d="M0 12h24"/>`.repeat(300)),
	"short dashes": svg(`<path stroke="#00c800" stroke-dasharray=".0001" d="${crossing(3_000)}"/>`),
};
const DASH = '<path stroke="#00a000" stroke-dasharray="2 1" d="M0 12h24"/>';
const CHART = svg(`<rect width="100%" height="100%" fill="#00c800"/>${DASH}<text y="20" font-size="1em" fill="#00a000">9</text><path stroke="#00a000" vector-effect="non-scaling-stroke" d="M0 24L24 0"/>`);
const LOGO = svg(`<metadata>${"Harbour ".repeat(130_000)}</metadata>${GREEN}`);
const ELSEWHERE = "http://sharp-drawings.invalid";
/** Light enough to be drawn, but there are hundreds. */
const MANY = Array.from({ length: 200 }, (_, at) => svg(`${GREEN.repeat(1_000)}<path fill="none" stroke="#00c800" d="${crossing(1_000 + at)}"/>`));
const LOADS = svg(`<script>fetch("${ELSEWHERE}/script")</script><style>@import url(${ELSEWHERE}/a.css);@font-face{font-family:q;src:url(${ELSEWHERE}/a.woff)}</style>${GREEN}<image href="${ELSEWHERE}/a.png" width="9" height="9"/><use href="${ELSEWHERE}/a.svg#a"/><text font-family="q" y="9" fill="#00c800">q</text><rect width="3" height="3" fill="#00c800" onload="fetch('${ELSEWHERE}/load')"/>`);

// ── Files ──

/** Each with a small picture of its own: with the same bytes it wouldn't be known whose drawing is meant. */
const small = (at: number) => Buffer.concat([RED, Buffer.from([at])]);
const named = (drawings: string[]): Rel[] => drawings.flatMap((_, at) => [{ id: `rIdSmall${at}`, type: "image", target: `media/small${at}.png` }, { id: `rIdLines${at}`, type: "image", target: `media/lines${at}.svg` }]);
const media = (drawings: string[]) => Object.fromEntries(drawings.flatMap((drawing, at) => [[`small${at}.png`, small(at)], [`lines${at}.svg`, Buffer.from(drawing)]]));
const withLines = (picture: string, at: number) => picture.replace(/<a:blip ([^>]*)\/>/, `<a:blip $1><a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="rIdLines${at}"/></a:ext></a:extLst></a:blip>`);
const deckOf = (drawings: string[], columns = 7) => deckFile([{
	shapes: drawings.map((_, at) => withLines(slidePicture(at + 2, "r:embed", `rIdSmall${at}`, [300_000 + (at % columns) * (11_400_000 / columns), 300_000 + Math.floor(at / columns) * (11_400_000 / columns), 1_500_000, 1_500_000]), at)).join(""),
	rels: named(drawings).map((each) => ({ ...each, target: `../${each.target}` })),
	media: media(drawings),
}]);
const wordOf = (drawings: string[]) => wordFile(
	wordParagraph("Harbour drawings") + drawings.map((_, at) => withLines(wordPicture("r:embed", `rIdSmall${at}`, at + 1), at)).join(""),
	named(drawings),
	Object.fromEntries(Object.entries(media(drawings)).map(([name, bytes]) => [`media/${name}`, bytes])),
);
const alone = (xml: string) => xml.replace("rIdSmall0", "rIdLines0");
const slideOf = (picture: string) => ({ shapes: picture, rels: named([LOGO]).map((each) => ({ ...each, target: `../${each.target}` })), media: media([svg(GREEN)]) });
const onSlide = slidePicture(2, "r:embed", "rIdSmall0", [300_000, 300_000, 1_500_000, 1_500_000]);
/** The red one, which says it is 6,000 points wide and high. */
const TOO_LARGE = Buffer.from(RED);
TOO_LARGE.writeUInt32BE(6_000, 16);
TOO_LARGE.writeUInt32BE(6_000, 20);
const FILES = {
	"chart.pptx": await deckFile([{ ...slideOf(alone(onSlide)), media: media([CHART]) }]),
	"chart.docx": await wordFile(wordParagraph("A chart") + alone(wordPicture("r:embed", "rIdSmall0", 1)), named([CHART]), { "media/small0.png": RED, "media/lines0.svg": Buffer.from(CHART) }),
	"often.docx": await wordFile(wordParagraph("Harbour logos") + Array.from({ length: 60 }, (_, at) => withLines(wordPicture("r:embed", "rIdSmall0", at + 1), 0)).join("").replace(/<\/w:p>\s*<w:p>/g, ""), named([LOGO]), { "media/small0.png": RED, "media/lines0.svg": Buffer.from(LOGO) }),
	"elsewhere.pptx": await deckFile([slideOf(withLines(onSlide, 0)), { ...slideOf(onSlide), rels: [{ id: "rIdSmall0", type: "image", target: "../media/small0.png" }] }]),
	"too-large.pptx": await deckFile([{ ...slideOf(withLines(onSlide, 0)), media: { ...media([svg(GREEN)]), "small0.png": TOO_LARGE } }]),
	"lines.pptx": await deckOf([svg(GREEN)]), "lines.docx": await wordOf([svg(GREEN)]),
	"loads.pptx": await deckOf([LOADS]), "loads.docx": await wordOf([LOADS]),
	"harmful.pptx": await deckOf([...Object.values(HARMFUL).slice(1), "<svg xmlns='http://www.w3.org/2000/svg'><rect"]), "harmful.docx": await wordOf(Object.values(HARMFUL)),
	"many.pptx": await deckOf(MANY, 20), "many.docx": await wordOf(MANY.slice(0, 60)),
};

// ── The page ──

const viewer = (page: Page) => page.locator("aside.artifact-viewer:not(.is-closing)");
const press = (page: Page, name: string) => viewer(page).getByRole("button", { name, exact: true }).click();
async function open(page: Page, name: string): Promise<void> {
	if (await viewer(page).count()) await press(page, "Back to Files"); else await openRoomPanel(page, "Files");
	await page.locator(".attachments-panel").getByTitle(`Open ${name}`, { exact: true }).click();
	await viewer(page).locator("canvas").first().waitFor({ timeout: 40_000 });
}

/** How many points of the open file are the drawing's green, and how many the small picture's red. */
async function colours(page: Page): Promise<{ green: number; red: number }> {
	const box = (await viewer(page).boundingBox())!;
	const picture = (await page.screenshot({ clip: box })).toString("base64");
	return page.evaluate(async (bytes) => {
		const image = await createImageBitmap(new Blob([Uint8Array.from(atob(bytes), (letter) => letter.charCodeAt(0))])), context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
		context.drawImage(image, 0, 0);
		const { data } = context.getImageData(0, 0, image.width, image.height);
		let green = 0, red = 0;
		for (let at = 0; at < data.length; at += 4) {
			if (data[at]! < 60 && data[at + 1]! > 150 && data[at + 2]! < 60) green++;
			if (data[at]! > 150 && data[at + 1]! < 60 && data[at + 2]! < 60) red++;
		}
		return { green, red };
	}, picture);
}

const ENOUGH = 1_000;
/** The small picture stands there first, so the drawing is waited for. */
async function showsLines(page: Page, where: string): Promise<void> {
	const until = Date.now() + 20_000;
	for (;;) {
		const { green, red } = await colours(page);
		if (green > ENOUGH && red < 50) return;
		assert(Date.now() < until, `${where}: the drawing itself shows, got ${green} points of it and ${red} of the small picture`);
		await page.waitForTimeout(150);
	}
}
/** Whatever is tried with the drawings is over once the picture stays the same for a while. */
async function keepsSmall(page: Page, where: string): Promise<void> {
	const until = Date.now() + 40_000;
	for (let same = 0, before = ""; same < 5;) {
		const now = await colours(page), all = JSON.stringify(now);
		assert(now.green < 50, `${where}: no harmful drawing shows, got ${now.green} points`);
		same = now.red > ENOUGH && all === before ? same + 1 : 0;
		before = all;
		assert(Date.now() < until, `${where}: the small pictures show, got ${all}`);
		await page.waitForTimeout(300);
	}
}

let error: unknown;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
	console.log("sharp drawings ui smoke");
	await startRoomStateServer();
	const folder = path.join(tempHome, "Drawings");
	fs.mkdirSync(folder);
	for (const [name, bytes] of Object.entries(FILES)) fs.writeFileSync(path.join(folder, name), bytes);
	await openRoom("Harbour Drawings", async (id) => {
		const saved = await requestJson(`/api/persistent-agents/${id}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) });
		assert(saved.status === 200, `the room takes its folder, got ${saved.status}`);
	});
	browser = withPanelClosed(await chromium.launch());
	const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
	page.setDefaultTimeout(20_000);
	const wrong: string[] = [], asked: string[] = [];
	page.on("pageerror", (each) => wrong.push(each.message));
	page.on("console", (message) => { if (message.type() === "error") wrong.push(message.text().slice(0, 300)); });
	page.on("request", (request) => { if (request.url().startsWith(ELSEWHERE)) asked.push(request.url()); });
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: "Harbour Drawings" }).getByRole("link").click();
	await roomShown(page);

	const everywhere = async (file: string, look: (page: Page, where: string) => Promise<void>) => {
		for (const name of [`${file}.pptx`, `${file}.docx`]) {
			await open(page, name);
			await look(page, `${name}, read`);
		}
	};

	await row("1 slides and a Word file show the drawing itself", () => everywhere("lines", showsLines));

	await row("2 a drawing that would run a script or load something does neither, and shows", async () => {
		await everywhere("loads", showsLines);
		assert(asked.length === 0, `nothing is asked for: ${asked.join(", ")}`);
	});

	await row("3 a chart that is a drawing alone, with a dashed line and a ground in percent, shows", () => everywhere("chart", showsLines));

	await row("4 one large logo many times in a paragraph doesn't keep a small Word file from opening", async () => {
		await open(page, "often.docx");
		await showsLines(page, "often.docx, read");
	});

	await row("5 a small picture that stands somewhere without its drawing shows itself", async () => {
		await open(page, "elsewhere.pptx");
		await keepsSmall(page, "elsewhere.pptx, read");
	});

	await row("6 the drawing shows where its small picture is too large to", async () => {
		await open(page, "too-large.pptx");
		await showsLines(page, "too-large.pptx, read");
	});

	const staysAwake = async (body: () => Promise<void>) => {
		await page.evaluate(() => {
			const awake = Object.assign(window, { longestSleep: 0, watch: 0 });
			let last = performance.now();
			awake.watch = window.setInterval(() => { const now = performance.now(); awake.longestSleep = Math.max(awake.longestSleep, now - last); last = now; }, 50);
		});
		await body();
		const slept = await page.evaluate(() => { const here = window as unknown as { longestSleep: number; watch: number }; clearInterval(here.watch); return here.longestSleep; });
		console.log(`       longest stop ${Math.round(slept)} ms`);
		assert(slept < 5_000, `the page never stands still for long: ${Math.round(slept)} ms`);
	};

	await row("7 a broken drawing and harmful ones keep the small picture, and the page stays awake", () => staysAwake(() => everywhere("harmful", keepsSmall)));

	await row("8 hundreds of drawings in one file don't hold the page up", () => staysAwake(() => everywhere("many", async (_, where) => {
		const until = Date.now() + 40_000;
		for (let shown = 0; shown < ENOUGH;) {
			const { green, red } = await colours(page);
			shown = green + red;
			assert(Date.now() < until, `${where}: the pictures show, got ${shown} points of them`);
		}
		await page.waitForTimeout(3_000);
	})));

	assert(wrong.length === 0, `nothing went wrong in the page: ${wrong.join(" | ")}`);
} catch (caught) {
	error = caught;
	failures.push(`setup: ${(caught as Error).message}`);
} finally {
	if (browser) await closeBrowser(browser);
	await stopRoomStateServer(error);
}
if (failures.length > 0) {
	console.error(`sharp drawings ui smoke: FAIL (${failures.length}): ${failures.join("; ")}`);
	process.exit(1);
}
console.log("sharp drawings ui smoke: PASS");
