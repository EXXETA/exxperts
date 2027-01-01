// Connecting a GitHub Copilot plan through GitHub's own program, in a real
// browser against a real spawned server, with the program played here (nothing
// is downloaded and nothing leaves the machine):
//
// - before anything starts, the form says what is downloaded and what GitHub asks for;
// - a no on GitHub's page connects nothing, says so in plain words and offers the earlier sign-in;
// - without a safe place for sign-ins, the person is asked before a plain file
//   holds one, and Cancel there keeps none;
// - a yes connects, the models are the account's own, and a room's tool runs in
//   the room, with the answer going on after it in the same request;
// - no: where GitHub doesn't say which models those are, the window says so and asks again;
// - no: a model the account lacks is told as that, with one it has to press, and is in no picker;
// - no token or key of the person's reaches the program;
// - no: a spent plan is said once, in words, and not asked again;
// - signing out ends the sign-in in the program too and clears its folder.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { copilotProgramStandIn } from "./copilot-program-stand-in.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

if (!fs.existsSync(chromium.executablePath() || "")) {
	console.log("copilot-sign-in-ui smoke skipped (Chromium not installed)");
	process.exit(0);
}

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function same(actual: unknown, expected: unknown, message: string): void {
	assert(JSON.stringify(actual) === JSON.stringify(expected), `${message}, got ${JSON.stringify(actual)}`);
}

async function waitUntil(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
	for (let i = 0; i < 100; i++) {
		if (await check()) return;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error(`waited too long: ${what}`);
}

const ANSWER = "Day one: Alfama on foot.";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-copilot-"));
const home = path.join(root, "home");
const agentDir = path.join(home, ".exxperts", "agent");
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
const copilot = copilotProgramStandIn(root, { page: "no", keychain: false, spent: false, models: ["claude-sonnet-5.5", "gpt-6.2-sol"], answer: ANSWER });
const saved = () => (fs.existsSync(path.join(agentDir, "auth.json")) ? JSON.parse(fs.readFileSync(path.join(agentDir, "auth.json"), "utf8")) : {})["github-copilot"];
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
let server: ChildProcessWithoutNullStreams | null = null;

try {
	const env = smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: path.join(home, ".exxperts", "app", "personalized-agents"), EXXPERTS_COPILOT_PROGRAM: copilot.folder });
	for (const key of Object.keys(env)) if (/_API_KEY$|_OAUTH_TOKEN$|^AWS_/.test(key)) delete env[key];
	// Somebody's tokens for other things.
	Object.assign(env, { GH_TOKEN: "ghp_synthetic", GITHUB_TOKEN: "ghp_synthetic", COPILOT_API_URL: "http://127.0.0.1:9" });
	delete env.COPILOT_GITHUB_TOKEN;
	server = startSmokeServer({ env: env as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitForServer(server, baseUrl, { tries: 100 });

	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: process.env.FIRST_RUN_DARK ? "dark" : "light" });
		context.setDefaultTimeout(10_000);
		await context.route("https://github.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>GitHub</title>" }));
		const page = await context.newPage();
		const shot = async (name: string) => {
			if (!process.env.FIRST_RUN_SHOTS) return;
			for (const [size, width, height] of [["desktop", 1280, 900], ["phone", 390, 844]] as const) {
				await page.setViewportSize({ width, height });
				await page.waitForTimeout(250);
				await page.screenshot({ path: path.join(process.env.FIRST_RUN_SHOTS, `copilot-${name}-${size}-${process.env.FIRST_RUN_DARK ? "dark" : "light"}.png`) });
			}
			await page.setViewportSize({ width: 1280, height: 900 });
		};
		await openAppHome(page, baseUrl);
		await page.getByRole("button", { name: "More ways to connect" }).click();
		await page.getByRole("button", { name: "in Settings" }).click();
		await page.getByRole("button", { name: "Connect AI" }).first().click();
		const row = page.locator(".add-provider-row-group").filter({ hasText: "GitHub Copilot" });
		const signIn = row.getByRole("button", { name: "Sign in", exact: true });
		await signIn.click();
		await row.getByText("downloaded once").waitFor();
		await row.getByText("access to your repositories").waitFor();
		same(copilot.notes().length, 0, "nothing starts before the person says so");
		await shot("1-form");
		await signIn.click();
		await row.locator(".add-provider-key-error").filter({ hasText: "GitHub Copilot didn't connect. Try again." }).waitFor();
		same(await row.getByRole("button", { name: "Try the other sign-in" }).count(), 1, "the earlier sign-in is offered where this one failed");
		same(saved(), undefined, "a no saves nothing");

		// At a company's own GitHub, the earlier sign-in is asked for there too.
		copilot.says({ page: "wait" });
		await row.getByLabel("GitHub address").fill("example.ghe.com");
		await signIn.click();
		await row.getByText("ABCD-1234").waitFor();
		await page.route("**/api/auth/login", (route) => route.fulfill({ status: 502, json: { error: "Not this time." } }));
		const [again] = await Promise.all([page.waitForRequest("**/api/auth/login"), row.getByRole("button", { name: "Try the other sign-in" }).click()]);
		same(again.postDataJSON(), { provider: "github-copilot", companyAddress: "example.ghe.com", earlierWay: true }, "the earlier sign-in keeps the company's address");
		await row.getByText("Not this time.").waitFor();
		await page.unroute("**/api/auth/login");
		await row.getByLabel("GitHub address").fill("");

		// A yes on the page, and a no to the plain file.
		await signIn.click();
		await row.getByText("ABCD-1234").waitFor();
		same(await row.getByRole("link", { name: "Open GitHub" }).getAttribute("href"), "https://github.com/login/device", "GitHub's own page is linked");
		await shot("2-code");
		copilot.says({ page: "yes" });
		await row.getByText("in a plain file").waitFor();
		await shot("3-file");
		const cancels = copilot.notes("cancel").length;
		await row.getByRole("button", { name: "Cancel" }).click();
		await waitUntil(() => copilot.notes("cancel").length === cancels + 1, "the program hears of the cancel");
		same([copilot.notes("consent").length, saved()], [0, undefined], "Cancel there keeps no sign-in");

		await signIn.click();
		await row.getByRole("button", { name: "Keep it in a file" }).click();
		await page.getByRole("dialog").filter({ hasText: "Claude Sonnet 5.5" }).last().waitFor();
		same([copilot.notes("consent").at(-1)?.input, saved()], ["allow", { type: "copilot_program", login: "alex-example" }], "a yes connects, and what is saved is the choice and the account's name");
		const listed = await (await authedFetch(`${baseUrl}/api/persistent-agent-ai-profiles/model-catalog?provider=github-copilot`)).json() as { models: Array<{ id: string }> };
		same(listed.models.map(({ id }) => id).sort(), ["claude-sonnet-5.5", "gpt-6.2-sol"], "the models are the account's own");
		await page.getByText("Showing the models your Copilot account can use.").waitFor();
		await page.getByRole("button", { name: /^(Save|Add|Approve)/ }).last().click();
		await page.getByText(/^Connected via GitHub's program \(experimental\), \d+ models?\s*$/).waitFor();
		await shot("4-row");
		const env0 = copilot.notes("start")[0]!.env as string[];
		assert(!env0.some((name) => /TOKEN|API_KEY|COPILOT_API_URL/.test(name)), `no token, key or other address reaches the program, got ${env0.filter((name) => /TOKEN|KEY|URL/.test(name))}`);

		// A room, its tool, and the answer after it.
		await page.keyboard.press("Escape");
		copilot.says({ tool: { name: "memory_recall", arguments: { query: "Lisbon" } } });
		const job = page.getByRole("textbox", { name: "First job" });
		await job.waitFor();
		await job.fill("Plan three days in Lisbon");
		const name = page.getByRole("textbox", { name: "Your name" });
		if (await name.count() && !(await name.inputValue())) await name.fill("Alex Example");
		await job.press("Enter");
		await page.getByRole("main").getByText(ANSWER).first().waitFor({ timeout: 20_000 });
		const [asked, wentOn] = copilot.notes("request").filter((one) => one.prompt?.includes("Lisbon") || one.requestId);
		assert(asked!.tools.length > 3 && asked!.system.length > 200, "the room's own instructions and tools are given");
		same([wentOn!.requestId, wentOn!.result.resultType], ["r_call_1", "success"], "the room answers for the tool, and the same request goes on");

		// The plan changes, and the room's model is no longer in it.
		const put = async (to: string, body: object) => {
			const response = await authedFetch(`${baseUrl}${to}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
			assert(response.ok, `${to}: ${response.status} ${await response.clone().text()}`);
		};
		await put("/api/persistent-agent-ai-profiles/custom", { providerId: "github-copilot", label: "GitHub Copilot", roomModels: ["gpt-5-mini", "gpt-6.2-sol", "claude-sonnet-5.5"], learnModel: "claude-sonnet-5.5" });
		const offered = (await (await authedFetch(`${baseUrl}/api/web-chat/model-status`)).json() as any).providers.find((one: any) => one.id === "github-copilot").conversation;
		same(offered.map((one: any) => [one.model, one.recommended]), [["gpt-6.2-sol", false], ["claude-sonnet-5.5", true]], "the pickers hold what the account has, one of them recommended");
		const rows = await (await authedFetch(`${baseUrl}/api/persistent-agent-ai-profile`)).json() as { profiles: Array<{ provider: { id: string }; ready: boolean; processes: { persistentRoom: { models: Array<{ model: string }> } } }> };
		const copilotRow = rows.profiles.find((one) => one.provider.id === "github-copilot");
		same([copilotRow?.ready, copilotRow?.processes.persistentRoom.models.map((one) => one.model).sort()], [true, ["claude-sonnet-5.5", "gpt-6.2-sol"]], "its row in AI models counts the same ones");
		copilot.says({ tool: undefined, models: ["gpt-6.2-sol"] });
		await page.reload();
		const talk = page.locator(".composer-box textarea").first();
		await talk.fill("And where to eat?");
		await talk.press("Enter");
		await page.getByText("Claude Sonnet 5.5 isn't available on your GitHub Copilot account.").first().waitFor({ timeout: 20_000 });
		same(await page.locator(".failure-actions").getByRole("button", { name: "Try again" }).count(), 0, "asking the same again isn't offered");
		await shot("6-not-in-account");
		await page.getByRole("button", { name: "Use GPT-6.2 Sol" }).click();
		await waitUntil(() => copilot.notes("request").some((one) => one.model === "gpt-6.2-sol" && one.prompt?.includes("where to eat")), "the message goes to the one the account has");

		copilot.says({ tool: undefined, spent: true });
		const before = copilot.notes("request").length;
		const box = page.locator(".composer-box textarea").first();
		await box.fill("And day two?");
		await box.press("Enter");
		await page.getByText(/usage limit/i).first().waitFor({ timeout: 20_000 });
		await page.waitForTimeout(2500);
		const asks = copilot.notes("request").slice(before);
		same(asks.length, 1, "a spent plan is asked once");
		assert(asks[0]!.history.some((one: any) => one.content === ANSWER), "the conversation so far goes along");
		await shot("5-spent");

		copilot.says({ modelsUnread: true });
		await page.goto(`${baseUrl}/#/rooms`);
		await page.keyboard.press("ControlOrMeta+,");
		await page.getByRole("button", { name: /^AI models/ }).first().click();
		await page.getByRole("button", { name: /GitHub Copilot/ }).first().click();
		await page.getByRole("menuitem", { name: /models/i }).first().click();
		const models = page.getByRole("dialog").filter({ hasText: "Models from GitHub Copilot" }).last();
		await models.getByText("GitHub didn't say which models your account has, so some of these may not answer.").waitFor();
		await shot("7-list-unread");
		copilot.says({ modelsUnread: false });
		await models.getByRole("button", { name: "Try again" }).click();
		await models.getByText("Showing the models your Copilot account can use.").waitFor();
		await models.getByRole("button", { name: "Cancel" }).click();

		const out = await authedFetch(`${baseUrl}/api/auth/logout`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: "github-copilot" }) });
		assert(out.ok, "sign out answers");
		await waitUntil(() => !fs.existsSync(path.join(agentDir, "copilot")), "the program's folder goes");
		same(fs.existsSync(path.join(agentDir, "copilot-models.json")), false, "what the account had goes with it");
		same([saved(), copilot.notes("logout").length], [undefined, 1], "signing out ends it in the program too");

		// A company's own GitHub, and leaving the new way for the earlier one.
		copilot.says({ page: "wait" });
		const start = (body: object) => authedFetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: "github-copilot", ...body }) });
		await start({ companyAddress: "example.ghe.com" });
		await waitUntil(async () => (await (await authedFetch(`${baseUrl}/api/auth/login/status`)).json() as any).copilot?.url === "https://example.ghe.com/login/device", "the company's own page is shown");
		for (const elsewhere of ["127.0.0.1", "ghe.com.evil.invalid", "evil-ghe.com", "github.example.com"]) same((await start({ companyAddress: elsewhere })).status, 400, `${elsewhere} isn't GitHub's, so nothing is shown there`);
		same((await start({ keepInFile: true })).status, 409, "an answer nobody asked for is refused");
		await authedFetch(`${baseUrl}/api/auth/login/cancel`, { method: "POST" });
	} finally {
		await browser.close();
	}
	assert(!/ghp_synthetic|access_denied from GitHub/.test(output.join("")), "no token and none of the program's words reach the log");
	console.log("copilot-sign-in-ui smoke: ok");
} catch (error) {
	console.error(output.join("").slice(-3000), JSON.stringify(copilot.notes().slice(-4)).slice(0, 1500));
	throw error;
} finally {
	if (server) await stopSmokeServer(server);
	fs.rmSync(root, { recursive: true, force: true });
}
