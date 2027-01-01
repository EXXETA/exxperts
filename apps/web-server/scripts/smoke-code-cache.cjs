// Loaded before the server a run packed (scripts/run-smokes.mjs --packed): keeps its compiled code beside it, so only
// the first servers of a run compile it. A call and not NODE_COMPILE_CACHE, which every program a room starts would
// inherit. Node before 22.8 has no such cache.
const { enableCompileCache } = require("node:module");
const path = require("node:path");

enableCompileCache?.(path.join(path.dirname(process.argv[1]), "code"));
