import { app } from "./server-app.js";

// What becomes of a failure nobody caught.
//
// A promise that fails with nobody waiting for it is one step of one room gone wrong. Node ends the whole process for
// it, and with it every other room's answer, so here it is written to the log with its stack and the app goes on.
// Smokes leave Node's way in place (EXXPERTS_STRAY_FAILURES=end, set by their runner and by smoke-server-start.ts):
// there such a failure is a fault to be found.
//
// An error thrown where nobody catches it still ends the process: nobody knows what state it is in then. It is written
// to the log first.
if (process.env.EXXPERTS_STRAY_FAILURES !== "end") {
	process.on("unhandledRejection", (reason) => {
		app.log.error({ err: reason instanceof Error ? reason : new Error(`not an Error: ${String((reason as { message?: unknown } | null)?.message ?? typeof reason)}`) }, "a failure nobody caught; the app goes on");
	});
}
process.on("uncaughtExceptionMonitor", (error) => {
	app.log.fatal({ err: error }, "an error nobody caught; the server ends");
});
