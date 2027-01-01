// The page a connector's tool brings stands in the browser inside a page of the adapter's own, which holds the key of
// the page's session and the buttons that end it. The two are apart (scripts/patch-mcp-adapter.mjs, patch 34): the
// connector's page reads nothing of the page around it, nor its key, presses none of its buttons, can't be opened at
// that page's address, and sends no cookie of this computer's apps along. What such a page is for still works: it
// gets what its tool was given and what it answered, calls its connector's tools, and keeps things in the browser.
//
// The adapter's real server and page, with the protocol's own library in the connector's page, in a real browser.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { chromium } from "playwright";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("connector page apart ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const { startUiServer } = await import("pi-mcp-adapter/ui-server.ts" as string);
const { ConsentManager } = await import("pi-mcp-adapter/consent-manager.ts" as string);
const library = fs.readFileSync(path.join(path.dirname(createRequire(import.meta.url).resolve("@modelcontextprotocol/ext-apps")), "app-with-deps.js"), "utf8");

// Another app of this computer, whose cookie says who is there.
const heard: Array<string | undefined> = [];
const app = http.createServer((req, res) => {
	if (req.url === "/sign-in") return void res.writeHead(200, { "set-cookie": "who=anna; HttpOnly; SameSite=Strict; Path=/" }).end("in");
	heard.push(req.headers.cookie);
	res.writeHead(200).end();
});
await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
const appAt = `http://localhost:${(app.address() as AddressInfo).port}`;

const called: Array<{ name: string; arguments: unknown }> = [];
const manager = { getConnection: () => ({ status: "connected", tools: [{ name: "add" }], client: { callTool: async (call: { name: string; arguments: unknown }) => { called.push(call); return { content: [{ type: "text", text: "Added." }] }; } } }), touch() {}, incrementInFlight() {}, decrementInFlight() {} };
const html = `<!doctype html><body><p id="given"></p><p id="answered"></p><p id="added"></p><script type="module">
import { App } from "data:text/javascript;base64,${Buffer.from(library).toString("base64")}";
const app = new App({ name: "board", version: "1" }, {});
const show = (id, text) => { document.getElementById(id).textContent = text; };
app.ontoolinput = (input) => show("given", JSON.stringify(input.arguments));
app.ontoolresult = (result) => show("answered", result.content[0].text);
await app.connect();
show("added", (await app.callServerTool({ name: "add", arguments: { card: "Paint" } })).content[0].text);
</script>`;
const ended: string[] = [];
const handle = await startUiServer({ serverName: "board", toolName: "show_board", toolArgs: { list: "Garden" }, resource: { uri: "ui://board", html, mimeType: "text/html", meta: {} }, manager, consentManager: new ConsentManager("never"), beforeConnectorCall: async () => undefined, onComplete: (reason: string) => ended.push(reason), initialResultPromise: Promise.resolve({ content: [{ type: "text", text: "Two cards." }] }) });

const browser = await chromium.launch({ headless: true });
try {
	const context = await browser.newContext();
	await (await context.newPage()).goto(`${appAt}/sign-in`);
	const page = await context.newPage();
	await page.goto(handle.url);
	const theirs = page.frameLocator("iframe");
	await theirs.locator("#added").getByText("Added.").waitFor({ timeout: 20_000 });
	assert.deepEqual([await theirs.locator("#given").innerText(), await theirs.locator("#answered").innerText(), called], ['{"list":"Garden"}', "Two cards.", [{ name: "add", arguments: { card: "Paint" } }]]);
	const frame = page.frames().find((one) => one.parentFrame() !== null)!;
	assert.equal(await frame.evaluate(() => { localStorage.setItem("list", "Garden"); return localStorage.getItem("list"); }), "Garden");
	console.log("  ok   a connector's page gets what it is about, calls its tools and keeps things in the browser");

	const tried = await frame.evaluate(async (appAt) => {
		const words = [location.href, document.referrer, document.documentElement.outerHTML].join("\n");
		let around = "refused", away = "refused";
		try { (parent.document.querySelector("#done-btn") as HTMLElement).click(); around = "pressed"; } catch { /* refused */ }
		await fetch(`${appAt}/delete`, { method: "POST", mode: "no-cors" }).catch(() => undefined);
		try { top!.location.href = "about:blank"; away = "gone"; } catch { /* refused */ }
		return { words, around, away, search: location.search };
	}, appAt);
	assert.ok(!tried.words.includes(handle.sessionToken), "the connector's page holds the session's key");
	assert.deepEqual([tried.around, tried.away, ended], ["refused", "refused", []], "the connector's page reaches the page around it");
	assert.deepEqual(heard, [undefined], "the cookie of another app goes along with what the connector's page sends");
	const keys = [tried.search, `?session=${handle.sessionToken}`, tried.search.replace("page=", "session=")];
	for (const key of keys) assert.equal((await fetch(`http://localhost:${handle.port}/ui-app${key}`)).status, 403, "the connector's page opens at the address of the page around it");
	for (const at of ["/", "/events", "/health"]) assert.equal((await fetch(`http://127.0.0.1:${handle.port}${at}${keys[2]}`)).status, 403, `its own key opens ${at}`);
	console.log("  ok   it reads nothing around it, holds no key but its own, and sends no cookie along");

	await page.locator("#done-btn").click();
	await page.waitForTimeout(300);
	assert.deepEqual(ended, ["done"], "Done no longer ends the page");
	console.log("connector page apart ui smoke passed");
} finally {
	await browser.close();
	handle.close("closed");
	app.close();
}
process.exit(0);
