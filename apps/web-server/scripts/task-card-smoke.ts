// Smoke for the files the old specialists made (apps/web-ui/src/task-artifacts.ts): the address each is opened at,
// null for any path that is not the task's own, and the name shown.
//
// Run: node scripts/run-smokes.mjs task-card   (from the repo root)

import { artifactBasename, isSvgArtifact, taskArtifactUrl } from "../../web-ui/src/task-artifacts.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

try {
	// ---- route-URL derivation (safe by construction) ---------------------
	assert(taskArtifactUrl("tsk-x", "tasks/tsk-x/sub/a.svg") === "/api/artifacts/tsk-x/sub/a.svg", `nested SVG path maps to the V3 route; got ${taskArtifactUrl("tsk-x", "tasks/tsk-x/sub/a.svg")}`);
	assert(taskArtifactUrl("tsk-abc", "tasks/tsk-abc/q3-review.html") === "/api/artifacts/tsk-abc/q3-review.html", "top-level artifact maps to the route");
	// malformed / cross-task / unsafe → null (no render, no broken URL)
	assert(taskArtifactUrl("tsk-x", "q3-review.html") === null, "a path WITHOUT the tasks/<id>/ prefix yields null");
	assert(taskArtifactUrl("tsk-x", "tasks/OTHER/a.svg") === null, "a cross-task path (wrong id) yields null");
	assert(taskArtifactUrl("tsk-x", "tasks/tsk-x/") === null, "a path with no file within the task folder yields null");
	assert(taskArtifactUrl("tsk-x", "tasks/tsk-x/../escape.svg") === null, "a traversal segment yields null");
	assert(taskArtifactUrl("tsk-x", "tasks/tsk-x/.thumbs/a.png") === null, "a dot-leading segment (server-internal) yields null");
	assert(taskArtifactUrl("", "tasks//a.svg") === null, "an empty taskId yields null");

	// ---- basename + svg predicate ----------------------------------------
	assert(artifactBasename("tasks/tsk-x/sub/a.svg") === "a.svg", "basename is the last path segment (never the store path)");
	assert(isSvgArtifact(".svg") && isSvgArtifact("svg") && !isSvgArtifact(".html"), "isSvgArtifact detects svg (dot optional), rejects html");

	console.log("task files smoke passed");
} catch (error) {
	console.error(error instanceof Error ? error.stack || error.message : error);
	process.exitCode = 1;
}
