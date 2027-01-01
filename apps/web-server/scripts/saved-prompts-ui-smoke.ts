// Saved prompts, as a person has them: "/" offers to save one, which starts with the message sent last; it then stands in
// the "/" list, a pick puts it in the box unsent and before what else is written there; it is changed and deleted in its
// window, which asks before it throws words away. A "/" word that fits nothing sends as typed.
// Run: npm run smokes -- saved-prompts-ui

import { chromium } from "playwright";
import { assert, baseUrl, openRoom, requestJson, requests, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome } from "./smoke-open-app.js";

const saved = async () => ((await requestJson("/api/saved-prompts")).body.prompts as { name: string; text: string }[]).map((prompt) => `${prompt.name}: ${prompt.text}`);

await startRoomStateServer();
const browser = await chromium.launch();
let failure: unknown;
try {
	await openRoom("Garden");
	const context = await browser.newContext({ viewport: { width: 1360, height: 850 } });
	const page = await context.newPage();
	await openAppHome(page, baseUrl);
	await page.locator("[data-room]").filter({ hasText: "Garden" }).click();
	const box = page.getByRole("main").locator("textarea").first();
	await box.fill("Write the weekly report from my notes.");
	await box.press("Enter");
	await waitUntil(() => JSON.stringify(requests).includes("weekly report"), "it is sent");
	await page.getByText("Noted.").first().waitFor();

	const list = page.locator(".skill-pick-pop"), window = page.getByRole("dialog", { name: "Saved prompts" });
	await box.pressSequentially("/");
	await list.getByRole("option", { name: "Save a prompt…" }).waitFor();
	assert(await list.getByRole("option").count() === 1, "with nothing saved the list says one thing");
	await box.press("Enter");
	const text = window.getByRole("textbox", { name: "Prompt" }), name = window.getByRole("textbox", { name: "Name" });
	assert(await text.inputValue() === "Write the weekly report from my notes.", "it starts with the message sent last");
	assert(await box.inputValue() === "", "the slash is gone from the box");
	await name.fill("Weekly report");
	await window.getByRole("button", { name: "Save", exact: true }).click();
	await window.waitFor({ state: "detached" });
	assert((await saved()).join() === "Weekly report: Write the weekly report from my notes.", "saved");
	assert(await box.evaluate((node) => document.activeElement === node), "and the keys are back in the box");
	console.log("ok the first one is saved from the box");

	const sent = requests.length;
	await box.pressSequentially("/week");
	await list.getByRole("option", { name: /^Weekly report/ }).waitFor();
	assert(await list.getByRole("option").count() === 1, "typing leaves those it fits");
	await box.press("Enter");
	assert(await box.inputValue() === "Write the weekly report from my notes." && requests.length === sent, "a pick puts it in the box and sends nothing");
	await box.fill("Only sales.");
	await box.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(0, 0));
	await box.pressSequentially("/w");
	await list.getByRole("option", { name: /^Weekly report/ }).click();
	assert(await box.inputValue() === "Write the weekly report from my notes.\n\nOnly sales.", `it stands before what was there: ${await box.inputValue()}`);
	await box.fill("Summarise this mail.");
	await box.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(0, 0));
	await box.pressSequentially("/");
	await list.getByRole("option", { name: "Save or edit prompts…" }).click();
	assert(await box.inputValue() === "Summarise this mail.", `the box keeps every word when one is saved from it: ${await box.inputValue()}`);
	await page.keyboard.press("Escape");
	await window.waitFor({ state: "detached" });
	await box.fill("");
	await box.pressSequentially("/zzz");
	await page.waitForTimeout(400);
	assert(await list.count() === 0, "a word that fits nothing opens no list");
	await box.press("Enter");
	await waitUntil(() => JSON.stringify(requests.slice(sent)).includes("/zzz"), "and sends as typed");
	console.log("ok a pick fills the box, and nothing is sent by it");

	const marked = () => box.evaluate((node: HTMLTextAreaElement) => node.value.slice(node.selectionStart, node.selectionEnd));
	await requestJson("/api/saved-prompts", { method: "POST", body: JSON.stringify({ name: "Offer", text: 'Write an offer to {client} for {what we do}. Keep { "a": 1 }.' }) });
	await box.pressSequentially("/off");
	await list.getByRole("option", { name: /^Offer/ }).waitFor();
	await box.press("Enter");
	await waitUntil(async () => (await marked()) === "{client}", "the first blank is marked");
	await box.pressSequentially("Harbour Ltd");
	await box.press("Tab");
	assert(await marked() === "{what we do}", "Tab goes on to the next one");
	await box.pressSequentially("the garden");
	assert(await box.inputValue() === 'Write an offer to Harbour Ltd for the garden. Keep { "a": 1 }.', "typing fills them, and code stays");
	await box.press("Tab");
	assert(!(await box.evaluate((node) => document.activeElement === node)), "after the last one Tab leaves the box");
	await box.fill("");
	const offer = ((await requestJson("/api/saved-prompts")).body.prompts as { id: string; name: string }[]).find((prompt) => prompt.name === "Offer")!;
	await requestJson(`/api/saved-prompts/${offer.id}`, { method: "DELETE" });
	console.log("ok blanks are filled in one after the other");

	await openRoom("Money");
	await page.reload();
	await page.locator("[data-room]").filter({ hasText: "Money" }).waitFor();
	await requestJson("/api/saved-prompts", { method: "POST", body: JSON.stringify({ name: "Left", text: "@Money How much is left?" }) });
	await box.pressSequentially("/left");
	await list.getByRole("option", { name: /^Left/ }).waitFor();
	await box.press("Enter");
	await page.locator(".composer-box").getByText("Asking Money").waitFor();
	assert(await box.inputValue() === "How much is left?", `a prompt for another room goes to that room: ${await box.inputValue()}`);
	await box.press("Home");
	await box.press("Backspace");
	await box.fill("");
	await requestJson(`/api/saved-prompts`, { method: "POST", body: JSON.stringify({ name: "Only the room", text: "@Money" }) });
	await box.fill("What did we pay?");
	await box.press("Home");
	await box.pressSequentially("/only");
	await list.getByRole("option", { name: /^Only the room/ }).waitFor();
	await box.press("Enter");
	await page.locator(".composer-box").getByText("Asking Money").waitFor();
	assert(await box.inputValue() === "What did we pay?", `a prompt that is only a room's name puts the words there to that room: ${await box.inputValue()}`);
	await box.press("Home");
	await box.press("Backspace");
	await box.fill("");
	const others = ((await requestJson("/api/saved-prompts")).body.prompts as { id: string; name: string }[]).filter(({ name }) => name === "Left" || name === "Only the room");
	for (const { id } of others) await requestJson(`/api/saved-prompts/${id}`, { method: "DELETE" });
	console.log("ok one that begins with a room's name asks that room");

	await box.pressSequentially("/");
	await list.getByRole("option", { name: "Save or edit prompts…" }).click();
	await window.getByRole("button", { name: /^Weekly report/ }).click();
	await text.fill("Write the report.");
	await page.keyboard.press("Escape");
	const asks = page.getByRole("alertdialog");
	await asks.getByRole("button", { name: "Stay" }).click();
	await asks.waitFor({ state: "detached" });
	assert(await text.inputValue() === "Write the report.", "what was typed is still there");
	await window.getByRole("button", { name: "Save", exact: true }).click();
	await window.getByRole("button", { name: "New prompt" }).waitFor();
	assert((await saved()).join() === "Weekly report: Write the report.", "changed");

	// Another window changes the words while this one has the prompt open, and then its name while this one changes the words.
	const { id } = (await requestJson("/api/saved-prompts")).body.prompts[0] as { id: string };
	await window.getByRole("button", { name: /^Weekly report/ }).click();
	await requestJson("/api/saved-prompts", { method: "POST", body: JSON.stringify({ id, name: "Weekly report", text: "Written in the other window." }) });
	await name.fill("Report");
	await window.getByRole("button", { name: "Save", exact: true }).click();
	await window.getByRole("button", { name: "New prompt" }).waitFor();
	assert((await saved()).join() === "Report: Written in the other window.", `a new name takes back no words: ${(await saved()).join()}`);
	await window.getByRole("button", { name: /^Report/ }).click();
	await requestJson("/api/saved-prompts", { method: "POST", body: JSON.stringify({ id, name: "Weekly report", text: "Written in the other window." }) });
	await text.fill("Write the report.");
	await window.getByRole("button", { name: "Save", exact: true }).click();
	await window.getByRole("button", { name: "New prompt" }).waitFor();
	assert((await saved()).join() === "Weekly report: Write the report.", `nor new words the name: ${(await saved()).join()}`);
	console.log("ok only what is changed here is saved");

	await window.getByRole("button", { name: /^Weekly report/ }).click();
	await window.getByRole("button", { name: "Delete" }).click();
	await asks.getByRole("button", { name: "Delete" }).click();
	await window.getByText("Nothing is saved.").waitFor();
	assert((await saved()).length === 0, "deleted");
	await page.keyboard.press("Escape");
	await window.waitFor({ state: "detached" });
	console.log("ok it is changed and deleted in its window");
} catch (error) {
	failure = error;
	try { await browser.contexts()[0]?.pages()[0]?.screenshot({ path: "/tmp/exxperts-smoke-failures/saved-prompts-ui.png" }); } catch {}
}
await closeBrowser(browser);
await stopRoomStateServer(failure);
if (failure) throw failure;
console.log("saved-prompts-ui-smoke passed");
process.exit(0);
