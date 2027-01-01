// The entry the runner packs for a shared server (scripts/run-smokes.mjs --packed): the hooks, then the server.
import "./kill-at-write-shared-server.js";

await import("../src/index.js");
