// An Excel file's charts in the side panel, against a real server:
//
// - a file a program wrote, as a room's own Python does, keeps no copy of a chart's values in the chart: the chart is drawn
//   from the sheet's cells all the same, also where formulas without a saved result make them, and on a protected sheet;
// - a chart that keeps its values is drawn from those, though they come from another file;
// - one that can't be drawn (too many values, a broken part, a kind the engine doesn't know, values in another file)
//   says so in its place and over the sheet, and the cells and the other charts stay as they are;
// - "Open the file" there presses the head's own Open, where this computer has one.
//
// CHART_SHOTS=<folder> keeps pictures; CHART_FILES=<folder> adds that folder's workbooks and only takes their pictures.
// Offline: a synthetic model. Throwaway HOME.
// Run: npm run smokes -- sheet-charts-ui
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { chromium, type Locator, type Page } from "playwright";
import { RELS, rels, sheetCell, workbookFile } from "./office-fixtures.js";
import { baseUrl, openRoom, requestJson, startRoomStateServer, stopRoomStateServer } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome, openRoomPanel, roomShown, withPanelClosed } from "./smoke-open-app.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("SKIPPED: sheet-charts-ui-smoke (Chromium not installed)");
	process.exit(0);
}
const shots = process.env.CHART_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const row = (text: string) => console.log(`  ok   ${text}`);

const C = "http://schemas.openxmlformats.org/drawingml/2006/chart", A = "http://schemas.openxmlformats.org/drawingml/2006/main", XDR = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
type Kind = "barChart" | "lineChart" | "pieChart" | "surface3DChart";
/** A chart as openpyxl writes one: where its values are, and no copy of them, unless `copy` gives one. It calls every name a number (numRef). */
const chart = (kind: Kind, title: string, values: string, copy?: number[], names = "numRef") => {
	const axes = kind === "pieChart" ? "" : `<axId val="10"/><axId val="100"/>`;
	const kept = copy ? `<numCache><formatCode>General</formatCode><ptCount val="${copy.length}"/>${copy.map((value, at) => `<pt idx="${at}"><v>${value}</v></pt>`).join("")}</numCache>` : "";
	return `<chartSpace xmlns="${C}"><chart><title><tx><rich><a:bodyPr xmlns:a="${A}"/><a:p xmlns:a="${A}"><a:r><a:t>${title}</a:t></a:r></a:p></rich></tx></title><plotArea><${kind}>${kind === "barChart" ? `<barDir val="col"/>` : ""}<ser><idx val="0"/><order val="0"/>${copy ? "" : `<cat><${names}><f>'Plan'!$A$2:$A$5</f></${names}></cat>`}<val><numRef><f>${values}</f>${kept}</numRef></val></ser>${axes}</${kind}>${axes && `<catAx><axId val="10"/><scaling><orientation val="minMax"/></scaling><delete val="0"/><axPos val="b"/><crossAx val="100"/></catAx><valAx><axId val="100"/><scaling><orientation val="minMax"/></scaling><delete val="0"/><axPos val="l"/><majorGridlines/><crossAx val="10"/></valAx>`}</plotArea><plotVisOnly val="1"/></chart></chartSpace>`;
};
const EXTENDED = "http://schemas.microsoft.com/office/drawing/2014/chartex";
const frame = (at: number, extended = false) => {
	const col = 3 + (at % 2) * 7, top = 1 + Math.floor(at / 2) * 15;
	const graphic = extended ? `<a:graphicData uri="${EXTENDED}"><cx:chart xmlns:cx="${EXTENDED}" r:id="rId${at + 1}"/></a:graphicData>` : `<a:graphicData uri="${C}"><c:chart xmlns:c="${C}" r:id="rId${at + 1}"/></a:graphicData>`;
	return `<twoCellAnchor><from><col>${col}</col><colOff>0</colOff><row>${top}</row><rowOff>0</rowOff></from><to><col>${col + 6}</col><colOff>0</colOff><row>${top + 13}</row><rowOff>0</rowOff></to><graphicFrame macro=""><nvGraphicFramePr><cNvPr id="${at + 2}" name="Chart ${at + 1}"/><cNvGraphicFramePr/></nvGraphicFramePr><xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xfrm><a:graphic>${graphic}</a:graphic></graphicFrame><clientData/></twoCellAnchor>`;
};
/** A sheet of four months with these charts beside it. */
const withCharts = (charts: string[], more: { rows?: string[]; after?: string; extended?: number } = {}) =>
	workbookFile(
		[{
			name: "Plan",
			rows: [sheetCell("A1", { text: "Month" }) + sheetCell("B1", { text: "Oak" }), ...(more.rows ?? ["Jan", "Feb", "Mar", "Apr"].map((month, at) => sheetCell(`A${at + 2}`, { text: month }) + sheetCell(`B${at + 2}`, { number: [120, 90, 150, 60][at]! })))],
			after: `${more.after ?? ""}<drawing r:id="rId1"/>`,
			rels: [{ id: "rId1", type: "drawing", target: "../drawings/drawing1.xml" }],
		}],
		{
			extraParts: {
				"xl/drawings/drawing1.xml": `<wsDr xmlns="${XDR}" xmlns:a="${A}" xmlns:r="${RELS}">${charts.map((_, at) => frame(at, more.extended === at)).join("")}</wsDr>`,
				"xl/drawings/_rels/drawing1.xml.rels": rels(charts.map((_, at) => ({ id: `rId${at + 1}`, type: "chart", target: `../charts/chart${at + 1}.xml` }))),
				...Object.fromEntries(charts.map((xml, at) => [`xl/charts/chart${at + 1}.xml`, xml])),
			},
		},
	);
const OAK = "'Plan'!$B$2:$B$5";
const long = Array.from({ length: 7000 }, (_, at) => sheetCell(`A${at + 2}`, { number: at }) + sheetCell(`B${at + 2}`, { number: at % 90 }));

const FILES: Record<string, () => Promise<Buffer>> = {
	"months.xlsx": () => withCharts([chart("barChart", "Columns", OAK), chart("barChart", "Columns", OAK, undefined, "strRef"), chart("lineChart", "Line", OAK), chart("pieChart", "Pie", OAK)]),
	"one-chart.xlsx": async () => {
		const zip = await JSZip.loadAsync(await withCharts([chart("barChart", "Alone", OAK)]));
		const put = async (name: string, from: RegExp, to: string) => zip.file(name, (await zip.file(name)!.async("string")).replace(from, to));
		await put("xl/workbook.xml", /<\/sheets>/, `<sheet name="My chart" sheetId="99" r:id="rId99"/></sheets>`);
		await put("xl/_rels/workbook.xml.rels", /<\/Relationships>/, `<Relationship Id="rId99" Type="${RELS}/chartsheet" Target="chartsheets/sheet1.xml"/></Relationships>`);
		zip.file("xl/chartsheets/sheet1.xml", `<chartsheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${RELS}"><sheetViews><sheetView workbookViewId="0"/></sheetViews><drawing r:id="rId1"/></chartsheet>`);
		zip.file("xl/chartsheets/_rels/sheet1.xml.rels", rels([{ id: "rId1", type: "drawing", target: "../drawings/drawing2.xml" }]));
		zip.file("xl/drawings/drawing2.xml", `<wsDr xmlns="${XDR}" xmlns:a="${A}" xmlns:r="${RELS}"><absoluteAnchor><pos x="0" y="0"/><ext cx="0" cy="0"/>${frame(0).match(/<graphicFrame.*<\/graphicFrame>/)![0]}<clientData/></absoluteAnchor></wsDr>`);
		zip.file("xl/drawings/_rels/drawing2.xml.rels", rels([{ id: "rId1", type: "chart", target: "../charts/chart2.xml" }]));
		zip.file("xl/charts/chart2.xml", chart("barChart", "Fills a sheet", OAK));
		return zip.generateAsync({ type: "nodebuffer" });
	},
	"formulas.xlsx": () => withCharts([chart("barChart", "Doubled", OAK)], { rows: [1, 2, 3, 4].map((at) => sheetCell(`A${at + 1}`, { number: at }) + sheetCell(`B${at + 1}`, { formula: `A${at + 1}*20` })) }),
	"protected.xlsx": () => withCharts([chart("barChart", "Behind a lock", OAK)], { after: `<sheetProtection sheet="1" objects="1" scenarios="1"/>` }),
	"elsewhere-kept.xlsx": () => withCharts([chart("barChart", "Kept", "[1]Other!$B$2:$B$5", [5, 9, 3, 7])]),
	"cant.xlsx": () => withCharts([chart("barChart", "Good", OAK), chart("barChart", "From another file", "[1]Other!$B$2:$B$5"), chart("lineChart", "Broken", OAK).slice(0, 700), chart("barChart", "New kind", OAK), chart("surface3DChart", "Surface", OAK)], { extended: 3 }),
	"too-long.xlsx": () => withCharts([chart("lineChart", "Seven thousand", "'Plan'!$B$2:$B$7001"), chart("barChart", "Short", OAK)], { rows: long }),
	"crowd-kept.xlsx": () => withCharts(Array.from({ length: 12 }, (_, at) => chart("lineChart", `Kept ${at + 1}`, OAK, Array.from({ length: 4000 }, (_, at) => at % 90)))),
	"crowd.xlsx": () => withCharts(Array.from({ length: 400 }, (_, at) => chart("barChart", `Chart ${at + 1}`, OAK))),
	"too-long-kept.xlsx": () => withCharts([chart("lineChart", "Kept, forty thousand", OAK, Array.from({ length: 40_000 }, (_, at) => at % 90)), chart("barChart", "Short", OAK)]),
};

const NOT_HERE = (count: number) => new RegExp(count === 1 ? "^A chart on this sheet can't be shown here\\." : `^${count} charts on this sheet can't be shown here\\.`);

let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let error: unknown;
try {
	console.log("sheet charts ui smoke");
	await startRoomStateServer();
	const { roomId } = await openRoom("Harbour Files");
	const own = process.env.CHART_FILES;
	const files: Record<string, () => Promise<Buffer>> = own ? Object.fromEntries(fs.readdirSync(own).filter((name) => name.endsWith(".xlsx")).map((name) => [name, async () => fs.readFileSync(path.join(own, name))])) : FILES;
	for (const [name, make] of Object.entries(files)) {
		const added = await requestJson(`/api/persistent-agents/${roomId}/files`, { method: "POST", body: JSON.stringify({ filename: name, contentBase64: (await make()).toString("base64") }) });
		assert.equal(added.status, 200, `${name} is added: ${JSON.stringify(added.body).slice(0, 300)}`);
	}
	browser = withPanelClosed(await chromium.launch());
	const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	const said: string[] = [];
	page.on("console", (message) => { if (message.type() === "error" || message.type() === "warning") said.push(message.text()); });
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").filter({ hasText: "Harbour Files" }).getByRole("link").click();
	await roomShown(page);

	/** Opens a file over the whole window, once its cells stand. */
	const open = async (page: Page, name: string): Promise<Locator> => {
		const viewer = page.locator("aside.artifact-viewer:not(.is-closing)");
		if (await viewer.count()) await viewer.getByRole("button", { name: "Back to Files" }).click();
		else if (!(await page.locator(".attachments-panel").isVisible())) await openRoomPanel(page, "Files");
		await page.locator(".attachments-panel").getByTitle(`Open ${name}`, { exact: true }).click();
		await viewer.locator(".artifact-viewer-template", { hasText: name }).waitFor();
		if (await viewer.getByRole("button", { name: "Maximize panel" }).count()) await viewer.getByRole("button", { name: "Maximize panel" }).click();
		await viewer.locator('[role="grid"]:not([aria-busy])').waitFor({ timeout: 30_000 });
		await page.waitForTimeout(700);
		if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) });
		return viewer;
	};
	/** Coloured points in the place of chart `at`: bars, lines and slices have a colour, cells and an empty chart none. */
	const colourIn = (viewer: Locator, at: number) =>
		viewer.locator("canvas").evaluate((canvas: HTMLCanvasElement, at) => {
			const ratio = canvas.width / canvas.offsetWidth, x = 44 + (3 + (at % 2) * 7) * 64, y = 20 + (1 + Math.floor(at / 2) * 15) * 18.67;
			const { data } = canvas.getContext("2d")!.getImageData(x * ratio, y * ratio, 6 * 64 * ratio, 13 * 18.67 * ratio);
			let coloured = 0;
			for (let point = 0; point < data.length; point += 4) if (Math.max(data[point]!, data[point + 1]!, data[point + 2]!) - Math.min(data[point]!, data[point + 1]!, data[point + 2]!) > 60) coloured++;
			return Math.round(coloured / ratio / ratio);
		}, at);
	/** Whether the first two charts, side by side, are the same picture. */
	const sameChart = (viewer: Locator) =>
		viewer.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
			const ratio = canvas.width / canvas.offsetWidth;
			const [one, two] = [0, 1].map((at) => canvas.getContext("2d")!.getImageData((46 + (3 + at * 7) * 64) * ratio, 42 * ratio, 6 * 62 * ratio, 12 * 18 * ratio).data);
			return one!.every((value, at) => Math.abs(value - two![at]!) < 8);
		});
	const charts = (viewer: Locator) => viewer.getByRole("list", { name: "Charts" }).getByRole("listitem").allInnerTexts();
	const line = (viewer: Locator) => viewer.locator(".office-charts-line");

	if (own) {
		for (const name of Object.keys(files)) {
			const from = Date.now();
			const viewer = await open(page, name).catch((caught) => (console.log(`  ${name}: ${(caught as Error).message.split("\n")[0]}`), undefined));
			if (viewer) console.log(`  ${name}: ${Date.now() - from} ms, ${JSON.stringify(await charts(viewer))}, ${await line(viewer).allInnerTexts()}`);
		}
	} else {
		let viewer = await open(page, "months.xlsx");
		for (const [at, least] of [[0, 4000], [1, 4000], [2, 300], [3, 4000]] as const) assert.ok((await colourIn(viewer, at)) > least, `chart ${at + 1} is drawn from the sheet's cells: ${await colourIn(viewer, at)} coloured points`);
		assert.deepEqual(await charts(viewer), ["Columns", "Columns", "Line", "Pie"], "a screen reader hears of them");
		assert.equal(await line(viewer).count(), 0);
		assert.ok(await sameChart(viewer), "names said to be numbers show as the months in their cells, as names said to be words do");
		row("columns, a line and a pie without a copy of their values are drawn from the sheet's cells");

		viewer = await open(page, "formulas.xlsx");
		assert.ok((await colourIn(viewer, 0)) > 4000, "formulas nobody calculated yet make a chart too");
		viewer = await open(page, "protected.xlsx");
		assert.ok((await colourIn(viewer, 0)) > 4000, "a protected sheet's chart is drawn");
		viewer = await open(page, "elsewhere-kept.xlsx");
		assert.ok((await colourIn(viewer, 0)) > 4000, "a chart with its own copy needs no cells");
		assert.equal(await line(viewer).count(), 0);
		row("so are values from formulas, on a protected sheet, and a chart's own copy of another file's");

		viewer = await open(page, "cant.xlsx");
		await line(viewer).getByText(NOT_HERE(4)).waitFor();
		assert.ok((await colourIn(viewer, 0)) > 4000, "the good one stays");
		for (const at of [1, 2, 3, 4]) assert.equal(await colourIn(viewer, at), 0, `chart ${at + 1} isn't half drawn`);
		assert.deepEqual(await charts(viewer), ["Good", "From another file, not shown here", "Chart, not shown here", "Surface, not shown here", "Chart, not shown here"]);
		row("values of another file, a broken part and a kind the engine doesn't know say so, beside one that is drawn");

		viewer = await open(page, "one-chart.xlsx");
		assert.equal(await line(viewer).count(), 0);
		await viewer.getByRole("tab", { name: "My chart" }).click();
		await viewer.getByRole("list", { name: "Charts" }).getByText("Fills a sheet").waitFor({ state: "attached" });
		await page.waitForTimeout(500);
		if (shots) await page.screenshot({ path: path.join(shots, "one-chart-sheet.png") });
		assert.ok((await colourIn(viewer, 2)) > 4000, "a chart that fills a sheet of its own is drawn");
		assert.equal(await line(viewer).count(), 0);

		row("a sheet that is one chart shows it");

		for (const name of ["too-long.xlsx", "too-long-kept.xlsx"]) {
			viewer = await open(page, name);
			await line(viewer).getByText(NOT_HERE(1)).waitFor();
			assert.ok((await colourIn(viewer, 1)) > 4000, `${name}: the short chart is drawn`);
			await viewer.getByRole("gridcell", { name: /^B2, / }).waitFor({ state: "attached" });
			assert.equal(await viewer.getByText("These cells could not be drawn").count(), 0, `${name}: the cells stay`);
		}
		row("a chart with too many values says so and takes neither the cells nor the other chart with it");

		for (const [name, missing] of [["crowd-kept.xlsx", 9], ["crowd.xlsx", 340]] as const) {
			const from = Date.now();
			viewer = await open(page, name);
			await line(viewer).getByText(NOT_HERE(missing)).waitFor();
			assert.ok(Date.now() - from < 20_000, `${name} is there soon: ${Date.now() - from} ms`);
			assert.ok((await colourIn(viewer, 0)) > 300, `${name}: the first is drawn`);
			assert.equal(await viewer.getByText("These cells could not be drawn").count(), 0, `${name}: the cells stay`);
		}
		row("so do the last of twelve heavy charts and of four hundred small ones, soon");
	}
	if (!own) {
		// The runner has no Excel: the list says it has, and the press is caught.
		const pressed: string[] = [];
		await page.route(`**/api/persistent-agents/${roomId}/files`, async (route) => {
			if (route.request().method() !== "GET") return route.continue();
			const response = await route.fetch(), body = await response.json();
			for (const file of body.files) file.opens = "excel";
			return route.fulfill({ response, json: body });
		});
		await page.route("**/files/*/open", (route) => (pressed.push(decodeURIComponent(new URL(route.request().url()).pathname)), route.fulfill({ json: { ok: true } })));
		await page.reload();
		const viewer = await open(page, "cant.xlsx");
		await viewer.getByRole("button", { name: "Open in Excel" }).waitFor();
		await line(viewer).getByRole("button", { name: "Open the file" }).click();
		await page.waitForTimeout(300);
		assert.deepEqual(pressed, [`/api/persistent-agents/${roomId}/files/cant.xlsx/open`], "it opens this file, once");
		row("Open the file presses the head's own Open");
	}
	assert.deepEqual(said.filter((text) => !/willReadFrequently/.test(text)), [], "the console stays quiet");
} catch (caught) {
	error = caught;
} finally {
	if (browser) await closeBrowser(browser);
	await stopRoomStateServer(error);
}
if (error) {
	console.error(error);
	console.error("sheet charts ui smoke: FAIL");
	process.exit(1);
}
console.log("sheet charts ui smoke: PASS");
