// Slack and Google, connected with a key or a client the person brings,
// against stand-ins on this computer: a bot's token and a made-up one are
// refused before anything is saved; a token the service refuses leaves no
// connector behind; the right one connects, is marked as an everyday app, and
// every tool that sends is listed as always asking. Google is asked for the
// narrowest rights for what was chosen, and again before rooms may change things.
// A mail account connected again keeps its one connector and takes the new
// choice. A new password alone keeps what rooms may do, how far back they read
// and the servers, is tried before it is saved, and takes the old one out of
// the key store (a stand-in for it, on Linux); other servers are taken with the
// saved password only where their names stay. No answer or log line holds a token or a secret. The services themselves
// are never reached.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { GOOGLE_ACCOUNT, GOOGLE_CLIENT, startGoogleStandIn } from "./everyday-google-stand-in.mjs";
import { putStandInBrowser, putStandInKeyStore } from "./everyday-services-stand-in.mjs";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { authedFetch } from "./smoke-server-process.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const TOKEN = "xoxp-sample-0000-right";
const TOOLS = [
	{ name: "slack_search_public", annotations: { readOnlyHint: true } },
	{ name: "slack_read_channel", annotations: { readOnlyHint: true } },
	{ name: "slack_send_message", annotations: { readOnlyHint: false } },
	{ name: "slack_get_file_upload_url", annotations: { readOnlyHint: true } },
].map((tool) => ({ ...tool, description: tool.name, inputSchema: { type: "object" } }));

/** A connector over HTTP that lets in one token. */
const service = http.createServer((req, res) => {
	let body = "";
	req.on("data", (part) => { body += part; });
	req.on("end", () => {
		if (req.headers.authorization !== `Bearer ${TOKEN}`) return void res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "invalid_auth" }));
		if (req.method !== "POST") return void res.writeHead(405).end();
		const message = JSON.parse(body);
		if (message.id === undefined) return void res.writeHead(202).end();
		const result = message.method === "initialize" ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "slack-stand-in", version: "1.0.0" } } : message.method === "tools/list" ? { tools: TOOLS } : {};
		res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
	});
});
await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${(service.address() as AddressInfo).port}/mcp`;
const tools = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-services-"));
const keyStore = process.platform === "linux";
const kept = putStandInKeyStore(tools);
putStandInBrowser(tools);
const google = await startGoogleStandIn();
const world = await startEverydayWorld({ ...(keyStore ? { keyStore: "on" } : {}), env: { PATH: `${tools}${path.delimiter}${process.env.PATH}`, EXXPERTS_SLACK_STAND_IN: url, EXXPERTS_GOOGLE_STAND_IN: google.url } });
const seen: string[] = [];
async function post(app: string, body: unknown, method = "POST"): Promise<{ status: number; answer: any }> {
	const response = await authedFetch(`${world.baseUrl}/api/everyday-apps/${app}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const text = await response.text();
	seen.push(text);
	return { status: response.status, answer: JSON.parse(text) };
}
const saved = (): Record<string, any> => {
	const file = path.join(world.agentDir, "mcp.json");
	return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")).mcpServers ?? {}) : {};
};

try {
	for (const token of ["xoxb-sample-0000-bot", "sample", ""]) {
		const { status, answer } = await post("slack", { token });
		assert(status === 400 && /xoxp-/.test(answer.error), `${token || "no token"}: ${status} ${JSON.stringify(answer)}`);
	}
	const refused = await post("slack", { token: "xoxp-sample-0000-wrong" });
	assert(refused.status === 200 && refused.answer.ok === false && refused.answer.why === "password", `a refused token: ${JSON.stringify(refused)}`);
	assert(Object.keys(saved()).length === 0, `a refused token left ${Object.keys(saved())}`);
	console.log("  ok   a bot's token, a made-up one and a refused one say what is wrong and leave nothing behind");

	const connected = await post("slack", { token: TOKEN });
	assert(connected.answer.ok === true && connected.answer.name === "slack", JSON.stringify(connected));
	const status = await (await authedFetch(`${world.baseUrl}/api/mcp/status`)).text();
	seen.push(status);
	const slack = JSON.parse(status).servers.find((server: any) => server.name === "slack");
	assert(JSON.stringify(slack.everyday) === JSON.stringify({ app: "slack", alwaysAsks: ["slack_send_message", "slack_get_file_upload_url"] }), `what always asks: ${JSON.stringify(slack.everyday)}`);
	console.log("  ok   the right token connects, and what sends always asks");

	assert((await post("google", undefined, "GET")).answer.state === "none", "a sign-in nobody started");
	const client = { ...GOOGLE_CLIENT, parts: ["gmail", "calendar", "files"] };
	for (const body of [{ ...client, clientId: "sample" }, { ...client, clientSecret: "" }, { ...client, parts: [] }]) assert((await post("google", body)).status === 400, `taken: ${JSON.stringify({ ...body, clientSecret: "" })}`);
	// The browser that opens is the smoke's own, so each start ends by itself.
	const signIn = async (body: unknown) => {
		const started = await post("google", body);
		assert(started.status === 200 && ["waiting", "trying", "done"].includes(started.answer.state), JSON.stringify(started));
		for (let at = 0; at < 80; at += 1) {
			const { answer } = await post("google", undefined, "GET");
			if (answer.state === "done" || answer.state === "failed") return answer;
			await new Promise((resolve) => setTimeout(resolve, 250));
		}
		throw new Error("the sign-in didn't end");
	};
	const rights = () => google.signIns.at(-1)!.scope!.split(" ").map((one) => one.split("/").at(-1)).sort();
	google.signIn.refuse = true;
	assert(/said no/.test((await signIn(client)).line) && !saved().google, "a no at Google");
	google.signIn.refuse = false;
	const read = await signIn(client);
	assert(read.state === "done" && read.connected.name && read.without.length === 0, JSON.stringify(read));
	assert(JSON.stringify(rights()) === JSON.stringify(["calendar.calendarlist.readonly", "calendar.events.freebusy", "calendar.events.readonly", "drive.readonly", "email", "gmail.readonly", "openid"].sort()), `rights asked for to read: ${rights()}`);
	const googleName = read.connected.name;
	assert((await post(googleName, { may: "write" }, "PUT")).status === 400, "changes were allowed without Google's word");
	google.signIn.email = "tom@gmail.example";
	assert(/tom@gmail\.example/.test((await signIn({ renew: googleName, parts: ["gmail"], may: "write" })).line), "another person's account took the place");
	google.signIn.email = GOOGLE_ACCOUNT;
	google.signIn.leaveOut = ["documents"];
	const write = await signIn({ renew: googleName, parts: client.parts, may: "write" });
	assert(write.state === "done" && write.connected.name === googleName && JSON.stringify(write.without) === JSON.stringify(["Drive, Docs and Sheets"]), JSON.stringify(write));
	google.signIn.leaveOut = [];
	assert((await post(googleName, { may: "read" }, "PUT")).status === 200 && (await post(googleName, { may: "write" }, "PUT")).status === 200, "back and forth without a sign-in");
	assert(Object.values(saved()).filter((entry) => entry.exxpertsApp === "google").length === 1, "a sign-in again left a second connector");
	assert(google.wrong.length === 0, google.wrong.join("; "));
	await authedFetch(`${world.baseUrl}/api/mcp/servers/${googleName}`, { method: "DELETE" });
	if (keyStore) assert(kept().length === 0, "Google's sign-in outlived its connector");
	console.log("  ok   Google asks for no more rights than were chosen, once more for changes, only the same account takes its place, and removing it forgets its sign-in");

	const mail = { address: "anna.becker@example.com", password: MAIL_PASSWORD, servers: { imap: { host: "127.0.0.1", port: world.mail.imapPort, security: "none" }, smtp: { host: "127.0.0.1", port: world.mail.smtpPort, security: "none" } } };
	const [first, again] = [await post("mail", mail), await post("mail", { ...mail, may: "write" })];
	const accounts = Object.values(saved()).filter((entry) => entry.exxpertsApp === "mail");
	assert(first.answer.ok && again.answer.ok && again.answer.name === first.answer.name && accounts.length === 1, `connected again: ${JSON.stringify(again.answer)}, ${accounts.length} accounts`);
	const refusedAgain = await post("mail", { ...mail, password: "wrong" });
	assert(refusedAgain.answer.ok === false && JSON.stringify(Object.values(saved()).filter((entry) => entry.exxpertsApp === "mail")) === JSON.stringify(accounts), "a wrong new password changed the account");
	console.log("  ok   the same mail account again renews its connector, and a wrong password leaves it as it was");

	const settings = (): any => JSON.parse(Buffer.from((Object.values(saved()).find((entry) => entry.exxpertsApp === "mail") as any).env.EXXPERTS_APP_SETTINGS, "base64url").toString("utf8"));
	const name = first.answer.name;
	const renew = (body: unknown) => post(`${name}/sign-in`, body, "PUT");
	await post(name, { reachDays: 30 }, "PUT");
	const before = settings();
	assert(before.may === "write" && before.reachDays === 30, `what rooms may do: ${before.may}, ${before.reachDays}`);
	const { may: _may, ...leftOut } = { ...mail, may: "" };
	await post("mail", leftOut);
	assert(settings().may === "write" && settings().reachDays === 30, "connecting again changed what nobody chose");
	assert((await renew({ password: "wrong" })).answer.why === "password" && (await renew({})).status === 400, "a wrong or an empty new password was taken");
	const secretBefore = JSON.stringify(settings().secret ?? null);
	const renewed = await renew({ password: MAIL_PASSWORD });
	const { secret: newSecret, ...rest } = settings();
	assert(renewed.answer.ok && rest.may === "write" && rest.reachDays === 30 && JSON.stringify([rest.imap, rest.smtp]) === JSON.stringify([before.imap, before.smtp]), `a new password changed more: ${JSON.stringify(rest).replaceAll(MAIL_PASSWORD, "…")}`);
	if (keyStore) assert(newSecret && JSON.stringify(newSecret) !== secretBefore && rest.password === undefined && kept().length === 1, `the key store holds ${kept().length} entries`);
	console.log("  ok   a new password is one box: rights, reach and servers stay, and the old one is forgotten");

	const servers = { imap: before.imap, smtp: before.smtp };
	const wrongPort = await renew({ servers: { ...servers, smtp: { ...servers.smtp, port: 1 } } });
	assert(wrongPort.answer.ok === false && wrongPort.answer.why === "sending" && wrongPort.answer.at.port === 1 && settings().smtp.port === world.mail.smtpPort, `a wrong port: ${JSON.stringify(wrongPort)}`);
	assert((await renew({ servers })).answer.ok === true && JSON.stringify(settings().secret ?? null) === JSON.stringify(newSecret ?? null), "the same servers without a password weren't taken");
	const logins = world.mail.log.length;
	for (const other of [{ ...servers, imap: { ...servers.imap, host: "localhost" } }, { ...servers, smtp: { ...servers.smtp, host: "mail.example.net", security: "tls" } }]) {
		const elsewhere = await renew({ servers: other });
		assert(elsewhere.status === 400 && /password again/.test(elsewhere.answer.error), `the saved password went to another server: ${JSON.stringify(elsewhere)}`);
	}
	assert(world.mail.log.length === logins && settings().imap.host === "127.0.0.1", "another server was tried or saved without its password");
	console.log("  ok   other servers need the password typed again, a port alone doesn't, and nothing wrong is saved");

	/** The key store's entries are written as base64url. */
	const keptHolds = (secret: string) => kept().some((entry) => Buffer.from(entry, "base64url").toString("utf8").includes(secret));
	const oldLink = world.calendar.linkUrl;
	const feed = (await post("calendar", { link: oldLink })).answer;
	const feedSettings = (): any => JSON.parse(Buffer.from((saved()[feed.name] as any).env.EXXPERTS_APP_SETTINGS, "base64url").toString("utf8"));
	const linkBefore = JSON.stringify(feedSettings());
	world.calendar.newLink();
	const newLink = world.calendar.linkUrl;
	const relink = (body: unknown) => post(`${feed.name}/sign-in`, body, "PUT");
	for (const wrong of [{ link: "calendar.example.com/x" }, { link: "file:///etc/passwd" }, {}, { password: "x" }]) assert((await relink(wrong)).status === 400, `taken as a link: ${JSON.stringify(wrong)}`);
	const stale = await relink({ link: oldLink });
	assert(stale.answer.ok === false && stale.answer.why === "password" && JSON.stringify(feedSettings()) === linkBefore, `a link that leads nowhere: ${JSON.stringify(stale.answer)}`);
	const linked = await relink({ link: newLink, server: "http://127.0.0.1:1", may: "write" });
	const { secret: linkSecret, url: openUrl, ...others } = feedSettings();
	assert(linked.answer.ok === true && linked.answer.name === feed.name && JSON.stringify(others) === JSON.stringify({ v: 1, kind: "link", may: "read" }), `a new link changed more: ${JSON.stringify(others)}`);
	if (keyStore) assert(linkSecret && openUrl === undefined && kept().length === 2 && keptHolds(newLink) && !keptHolds(oldLink), "the key store doesn't hold the new link in the old one's place");
	assert((await renew({ link: newLink })).status === 400, "a mail account took a link");
	assert(await (await authedFetch(`${world.baseUrl}/api/mcp/servers/${feed.name}`, { method: "DELETE" })).text() !== "" && !Object.hasOwn(saved(), feed.name), "the calendar stayed");
	console.log("  ok   a calendar's new link takes the old one's place, only once it works, and changes nothing else");

	const reader = await authedFetch(`${world.baseUrl}/api/everyday-apps/reader/no-room`);
	assert(reader.ok && (await reader.json()).here === true, "a model on this computer isn't said to be here");
	const models = path.join(world.agentDir, "models.json");
	fs.writeFileSync(models, fs.readFileSync(models, "utf8").replace(/"baseUrl": "[^"]+"/, '"baseUrl": "https://ai.example.com/v1"'));
	const away = await (await authedFetch(`${world.baseUrl}/api/everyday-apps/reader/no-room`)).json();
	assert(JSON.stringify(away) === JSON.stringify({ name: "Synthetic Gateway", company: false, here: false }), `who gets what a room reads: ${JSON.stringify(away)}`);
	console.log("  ok   the window can say who gets what a room reads");

	await (await authedFetch(`${world.baseUrl}/api/mcp/servers/${name}`, { method: "DELETE" })).text();
	assert(kept().length === 0 && !Object.values(saved()).some((entry) => entry.exxpertsApp === "mail"), "the password outlived its account");
	console.log("  ok   removing the account takes its password with it");

	for (const secret of [TOKEN, GOOGLE_CLIENT.clientSecret, ...google.secrets, MAIL_PASSWORD, oldLink, newLink]) assert(!seen.some((text) => text.includes(secret)) && !world.output().includes(secret), `${secret} is in an answer or the log`);
	console.log("  ok   no answer or log line holds a token or a secret");
	console.log("everyday services smoke passed");
} finally {
	await world.close();
	service.closeAllConnections();
	service.close();
	fs.rmSync(tools, { recursive: true, force: true });
}
process.exit(0);
