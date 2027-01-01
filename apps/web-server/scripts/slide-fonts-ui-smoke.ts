// A presentation drawn with its real fonts, driven in the page against a real server: a font of the computer (row 1),
// fonts the file carries, plain and packed (row 2), also where the computer has none (row 3), and a font nobody has
// drawn with a stand-in as before (row 4); a Word file in a font of the computer (row 5); a cut the computer lacks, such
// as Aptos Display, in its family's own font (row 6); white letters with an outline, on a white slide (row 7). The fonts are made up: every letter a solid block, so a line's ink tells
// which font drew it.
// Offline: a synthetic model. Throwaway HOME.
// Run: npm run smokes -- slide-fonts-ui
import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { chromium, type Page } from "playwright";
import { fontFolders } from "../src/computer-fonts.js";
import { blockFont, embeddedFont, PACKED_BLOCKS } from "./font-stand-ins.js";
import { deckFile, slideText, wordFile, wordParagraph } from "./office-fixtures.js";
import { baseUrl, openRoom, requestJson, startRoomStateServer, stopRoomStateServer, tempHome } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome, openRoomPanel, roomShown, withPanelClosed } from "./smoke-open-app.js";

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("SKIPPED: slide-fonts-ui-smoke (Chromium not installed)");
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

const LINE = "BLOCKSBLOCKSBLOCKS";
/** One line in `family`, across a slide. */
const lineIn = (family: string) => ({ shapes: slideText(2, LINE, [600000, 1500000, 10800000, 900000]).replace(/<a:rPr([^>]*)>/, `<a:rPr$1><a:latin typeface="${family}"/>`) });

/** A deck that carries fonts of its own, as PowerPoint puts them in. */
async function carrying(deck: Buffer, fonts: Record<string, Buffer>): Promise<Buffer> {
	const zip = await JSZip.loadAsync(deck);
	const change = async (part: string, from: string, to: string) => {
		const text = await zip.file(part)!.async("string");
		assert(text.includes(from), `${part} has ${from}`);
		zip.file(part, text.replace(from, to));
	};
	const names = Object.keys(fonts);
	names.forEach((name, at) => zip.file(`ppt/fonts/font${at + 1}.fntdata`, fonts[name]!));
	await change("[Content_Types].xml", "<Default ", '<Default Extension="fntdata" ContentType="application/x-fontdata"/><Default ');
	await change("ppt/_rels/presentation.xml.rels", "</Relationships>", `${names.map((_, at) => `<Relationship Id="rIdFont${at + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="fonts/font${at + 1}.fntdata"/>`).join("")}</Relationships>`);
	await change("ppt/presentation.xml", "</p:presentation>", `<p:embeddedFontLst>${names.map((name, at) => `<p:embeddedFont><p:font typeface="${name}"/><p:regular r:id="rIdFont${at + 1}"/></p:embeddedFont>`).join("")}</p:embeddedFontLst></p:presentation>`);
	return zip.generateAsync({ type: "nodebuffer" });
}

let roomId = "";
async function add(name: string, bytes: Buffer): Promise<void> {
	const added = await requestJson(`/api/persistent-agents/${roomId}/files`, { method: "POST", body: JSON.stringify({ filename: name, contentBase64: bytes.toString("base64") }) });
	assert(added.status === 200, `${name} is added: ${added.status}`);
}

async function enterRoom(page: Page): Promise<void> {
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: "Harbour Slides" }).getByRole("link").click();
	await roomShown(page);
}

/** How much of each slide's line of words is ink: a block font fills most of it, a real one about a fifth. */
async function inkOfSlides(page: Page, name: string, slides: number): Promise<number[]> {
	const viewer = page.locator("aside.artifact-viewer:not(.is-closing)");
	if (await viewer.count()) await viewer.getByRole("button", { name: "Back to Files" }).click();
	else if (!(await page.locator(".attachments-panel").isVisible())) await openRoomPanel(page, "Files");
	await page.locator(".attachments-panel").getByTitle(`Open ${name}`, { exact: true }).click();
	const canvases = viewer.locator("canvas");
	const ink: number[] = [];
	for (let slide = 0; slide < slides; slide++) {
		if (slide > 0) await viewer.getByRole("button", { name: "Next slide" }).click();
		const until = Date.now() + 20_000;
		for (;;) {
			const share = (await canvases.count()) > slide ? await canvases.nth(slide).evaluate(async (canvas: HTMLCanvasElement) => {
				if (!canvas.width || !canvas.height) return 0;
				const copy = new OffscreenCanvas(canvas.width, canvas.height).getContext("2d")!;
				copy.drawImage(await createImageBitmap(canvas), 0, 0);
				const { data } = copy.getImageData(0, 0, canvas.width, canvas.height);
				let [left, right, top, bottom, dark] = [canvas.width, 0, canvas.height, 0, 0];
				for (let at = 0; at < data.length; at += 4) {
					if (data[at + 3]! < 200 || data[at]! > 100) continue;
					const x = (at / 4) % canvas.width, y = Math.floor(at / 4 / canvas.width);
					[left, right, top, bottom, dark] = [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y), dark + 1];
				}
				return dark ? dark / ((right - left + 1) * (bottom - top + 1)) : 0;
			}) : 0;
			if (share > 0) {
				ink.push(Math.round(share * 100) / 100);
				break;
			}
			if (Date.now() > until) throw new Error(`slide ${slide + 1} of ${name} is not drawn`);
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	}
	return ink;
}
const BLOCKS = 0.85;
const LETTERS = 0.6;

let error: unknown;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
	console.log("slide fonts ui smoke");
	// Where Windows looks for a person's own fonts, for the server too.
	process.env.LOCALAPPDATA = path.join(tempHome, "AppData", "Local");
	const folder = fontFolders(process.platform, tempHome).find((each) => each.startsWith(tempHome))!;
	fs.mkdirSync(folder, { recursive: true });
	fs.writeFileSync(path.join(folder, "blocks.ttf"), blockFont({ family: "Blocks Here" }));
	await startRoomStateServer();
	({ roomId } = await openRoom("Harbour Slides"));
	await add("here.pptx", await deckFile([lineIn("Blocks Here"), lineIn("Calibri")]));
	await add("carried.pptx", await carrying(await deckFile([lineIn("Blocks Carried"), lineIn("Blocks Packed"), lineIn("Blocks Damaged")]), { "Blocks Carried": embeddedFont(blockFont({ family: "Blocks Carried" })), "Blocks Packed": embeddedFont(PACKED_BLOCKS, true), "Blocks Damaged": embeddedFont(PACKED_BLOCKS.subarray(0, 300), true) }));
	await add("nobody.pptx", await deckFile([lineIn("Blocks Nobody Has")]));
	const wordLine = (family: string) => wordFile(wordParagraph(LINE, `<w:rFonts w:ascii="${family}" w:hAnsi="${family}"/><w:sz w:val="40"/>`));
	await add("cut.pptx", await deckFile([lineIn("Blocks Here Display"), lineIn("Blocks Here Mono")]));
	const outlined = lineIn("Blocks Here").shapes.replace(/<a:rPr([^>]*)>/, '<a:rPr$1><a:ln w="38100"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>');
	await add("outlined.pptx", await deckFile([{ shapes: outlined }]));
	await add("cut.docx", await wordLine("Blocks Here Display"));
	await add("here.docx", await wordLine("Blocks Here"));
	await add("nobody.docx", await wordLine("Blocks Nobody Has"));
	browser = withPanelClosed(await chromium.launch());
	const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
	const consoleErrors: string[] = [], asked: string[] = [];
	page.on("console", (message) => message.type() === "error" && consoleErrors.push(message.text()));
	page.on("request", (request) => request.url().includes("/api/computer-fonts/") && asked.push(new URL(request.url()).searchParams.get("family") ?? ""));
	await enterRoom(page);

	await row("1 a slide is drawn with the computer's own font, and one in a font the app stands in for as before", async () => {
		const [here, calibri] = await inkOfSlides(page, "here.pptx", 2);
		assert(here! > BLOCKS, `the computer's font draws its line: ${here}`);
		assert(calibri! < LETTERS, `Calibri's stand-in draws letters: ${calibri}`);
		assert(asked.includes("Blocks Here"), `the page asked for it: ${asked}`);
	});

	await row("2 fonts the file carries draw its slides, plain and packed; a damaged one leaves its place to a stand-in, and the slide still shows", async () => {
		const [plain, packed, damaged] = await inkOfSlides(page, "carried.pptx", 3);
		assert(plain! > BLOCKS && packed! > BLOCKS, `both draw their lines: ${plain}, ${packed}`);
		assert(damaged! > 0 && damaged! < LETTERS, `the damaged one's line is drawn with letters: ${damaged}`);
		assert(!asked.includes("Blocks Carried"), "the computer isn't asked for a font the file brings");
	});

	await row("3 when the computer's fonts can't be reached, the file's own still draw it, and the others keep their stand-ins", async () => {
		const away = await browser!.newContext({ viewport: { width: 1440, height: 900 } });
		try {
			await away.route("**/api/computer-fonts/**", (route) => route.abort());
			const other = await away.newPage();
			await enterRoom(other);
			const [carried] = await inkOfSlides(other, "carried.pptx", 1), [here] = await inkOfSlides(other, "here.pptx", 1);
			assert(carried! > BLOCKS && here! < LETTERS, `the file's own font, then a stand-in: ${carried}, ${here}`);
		} finally {
			await away.close();
		}
	});

	await row("4 a font nobody has is drawn with a stand-in, with nothing said in the console", async () => {
		const [nobody] = await inkOfSlides(page, "nobody.pptx", 1);
		assert(nobody! > 0 && nobody! < LETTERS, `letters: ${nobody}`);
		assert(consoleErrors.length === 0, `no console error: ${consoleErrors.join(" | ")}`);
	});

	await row("5 a Word file is drawn with the computer's own font too, and one in a font nobody has with a stand-in", async () => {
		const [here] = await inkOfSlides(page, "here.docx", 1), [nobody] = await inkOfSlides(page, "nobody.docx", 1);
		assert(here! > BLOCKS && nobody! > 0 && nobody! < LETTERS, `blocks, then letters: ${here}, ${nobody}`);
	});

	await row("6 a cut the computer lacks is drawn in its family's font, in slides and Word; a different font of a like name isn't", async () => {
		const [display, mono] = await inkOfSlides(page, "cut.pptx", 2), [word] = await inkOfSlides(page, "cut.docx", 1);
		assert(display! > BLOCKS && word! > BLOCKS, `the family draws both: ${display}, ${word}`);
		assert(mono! < LETTERS, `another font keeps its stand-in: ${mono}`);
	});

	await row("7 white letters with a black outline show on a white slide", async () => {
		const [outline] = await inkOfSlides(page, "outlined.pptx", 1);
		assert(outline! > 0.02 && outline! < LETTERS, `lines around the letters, nothing inside: ${outline}`);
	});
} catch (caught) {
	error = caught;
	failures.push(`setup: ${(caught as Error).message}`);
} finally {
	if (browser) await closeBrowser(browser);
	await stopRoomStateServer(error);
}
if (failures.length > 0) {
	console.error(`slide fonts ui smoke: FAIL (${failures.length}): ${failures.join("; ")}`);
	process.exit(1);
}
console.log("slide fonts ui smoke: PASS");
