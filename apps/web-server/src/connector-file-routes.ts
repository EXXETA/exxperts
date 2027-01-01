// A connector that comes as a file (connector-file.ts): opened for a look, then added or closed.
import { closeConnectorFile, ConnectorFileKept, addConnectorFile, openConnectorFile, refreshConnectorFiles } from "./connector-file.js";
import { CONNECTOR_REQUEST_LINES } from "./connector-form.js";
import { McpAdminError } from "./mcp-admin.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";
import { PACKAGE_LIMITS, PackageError } from "./unpacked-package.js";

const NOT_HERE = "Programs from a file can't be added on a shared server.";

function refused(reply: { code: (c: number) => { send: (b: unknown) => unknown } }, error: unknown, fallback: string) {
	if (error instanceof PackageError || error instanceof McpAdminError) return reply.code(error.statusCode).send({ error: error.message, ...(error instanceof ConnectorFileKept ? { token: error.token } : {}) });
	app.log.warn({ err: (error as Error).message }, fallback);
	return reply.code(500).send({ error: fallback });
}

// The body is the file's own bytes; its parser lives in a scope of its own, so no other route takes a body of that type.
void app.register(async (scope) => {
	scope.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
	scope.post("/api/mcp/connector-files", { bodyLimit: PACKAGE_LIMITS.upload, config: { fileMost: PACKAGE_LIMITS.upload } }, async (req, reply) => {
		if (isSharedServer()) return reply.code(403).send({ error: NOT_HERE });
		try {
			return await openConnectorFile(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
		} catch (error) {
			return refused(reply, error, "This file couldn't be opened.");
		}
	});
});

app.post("/api/mcp/connector-files/:token/add", async (req, reply) => {
	if (isSharedServer()) return reply.code(403).send({ error: NOT_HERE });
	const body = (req.body ?? {}) as { name?: unknown; values?: unknown };
	try {
		return await addConnectorFile(String((req.params as { token: string }).token), body.name, body.values);
	} catch (error) {
		return refused(reply, error, CONNECTOR_REQUEST_LINES.saveFailed);
	}
});

app.delete("/api/mcp/connector-files/:token", async (req) => {
	closeConnectorFile(String((req.params as { token: string }).token));
	return { closed: true };
});

if (!isSharedServer()) void refreshConnectorFiles().catch((error: Error) => app.log.warn({ err: error.message }, "connector files: pointing them at this install failed"));
