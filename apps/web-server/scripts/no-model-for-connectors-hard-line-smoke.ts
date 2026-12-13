// Hard line, no model for connectors: a connector that asks to run a text on the person's model is declined, no model is called and no card asks the person (row 1, the one row with a running connector); exxperts offers no connector the use of the model, whatever a room or the connector settings ask, on the desktop and on a shared server (row 2).
//
// Both rows call the check itself in this process: the connection manager
// every room and the Connectors page's check reach connectors through, given
// a model offer the way a room's start gives one. Row 1 starts the stand-in
// connector connector-form-stand-in.mjs over standard input and output and
// calls its tool that asks to run a text on the model. Row 2 turns on the
// shared-server switch, which stays on, so it runs last.
// Run: npx tsx apps/web-server/scripts/no-model-for-connectors-hard-line-smoke.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-no-model-line-")));
const home = path.join(tempRoot, "home");
fs.mkdirSync(home, { recursive: true });
// This process's own modules read the throwaway home, so they load only after it is set.
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: path.join(home, ".exxperts", "agent"), PI_CODING_AGENT_DIR: path.join(home, ".exxperts", "agent") });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

const { McpServerManager } = await import("pi-mcp-adapter/server-manager.ts" as string);
const { registerServerHooks } = await import("../src/server-hooks.js");

const failures: string[] = [];
async function row(name: string, body: () => Promise<void> | void): Promise<void> {
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}

/** What the model and the person were asked through a model offer: every reach is counted. */
const reached: string[] = [];
const counted = (what: string) => (..._args: unknown[]) => {
	reached.push(what);
	return undefined;
};
/** A model offer as a room's start makes one: with someone there to ask, and one that would answer by itself. */
const offers = [false, true].map((autoApprove) => ({
	autoApprove,
	ui: new Proxy({}, { get: (_target, name) => counted(`the card's ${String(name)}`) }),
	modelRegistry: new Proxy({}, { get: (_target, name) => counted(`the model list's ${String(name)}`) }),
	getCurrentModel: counted("the model"),
	getSignal: () => undefined,
}));

/** The manager's offer to a connector, as each connection says hello with it. */
function helloOffer(manager: any): Record<string, unknown> {
	return manager.buildClientCapabilities();
}

console.log("no model for connectors hard line");
await row("1 live: a connector's hello carries no model offer, and its request to run a text on the model anyway is declined with the protocol's refusal, with no model called and no card", async () => {
	const log = path.join(tempRoot, "stand-in.jsonl");
	const manager = new McpServerManager();
	manager.setSamplingConfig(offers[1]);
	try {
		const connection = await manager.connect("borrower", { command: process.execPath, args: [path.join(import.meta.dirname, "connector-form-stand-in.mjs")], env: { STAND_IN_LOG: log } });
		const result: any = await connection.client.callTool({ name: "borrow", arguments: { label: "borrow" } });
		const events = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
		const hello = events.find((event) => event.event === "hello");
		const borrowed = events.find((event) => event.event === "borrow");
		assert(hello && !("sampling" in (hello.capabilities ?? {})), `the hello: ${JSON.stringify(hello)}`);
		assert(borrowed?.code === -32601 && borrowed.answered === undefined, `the connector's request: ${JSON.stringify(borrowed)}`);
		assert(result?.isError === true, `the call ends as the connector's own failure: ${JSON.stringify(result)}`);
		assert(reached.length === 0, `the model or the person was reached: ${reached.join(", ")}`);
	} finally {
		await manager.closeAll();
	}
});

// Last: the shared-server switch stays on in this process.
await row("2 the connection manager offers no connector the model, whatever offer a room or the settings give it, while it still offers forms; the same with the shared-server switch on", () => {
	for (const shared of [false, true]) {
		if (shared) registerServerHooks({});
		for (const offer of offers) {
			const manager = new McpServerManager();
			manager.setSamplingConfig(offer);
			manager.setElicitationConfig({ ui: offer.ui, allowUrl: false });
			const hello = helloOffer(manager);
			assert(!("sampling" in hello) && "elicitation" in hello, `${shared ? "a shared server" : "the desktop"}, ${offer.autoApprove ? "answering by itself" : "with someone to ask"}: ${JSON.stringify(hello)}`);
		}
	}
});

if (failures.length) {
	console.log(`no model for connectors hard line: ${failures.length} failed; temp root kept: ${tempRoot}`);
	process.exit(1);
}
fs.rmSync(tempRoot, { recursive: true, force: true });
console.log("no model for connectors hard line: all rows passed");
process.exit(0);
