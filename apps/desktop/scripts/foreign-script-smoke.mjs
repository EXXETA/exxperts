#!/usr/bin/env node
// A tiny app packed with this app's own settings for Electron must not run a script handed to it from outside: whoever could
// would borrow what the system allows this app, first of all the permission to read a Mac's screen. Linux only, needs
// Xvfb; on a Mac scripts/mac-point/point.mjs looks at the settings themselves.
//   npm run smoke:foreign-script
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { foreignScripts, packTiny } from "./packed-tiny.mjs";

if (process.platform !== "linux") { console.log("skipped: Linux only"); process.exit(0); }
const made = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-foreign-"));
fs.mkdirSync(path.join(made, "dist"));
fs.writeFileSync(path.join(made, "dist", "main.js"), 'console.log("our own app"); require("electron").app.exit(0)');
const rows = foreignScripts(made, packTiny(made, { name: "tiny", id: "org.example.tiny" }).program);
for (const { name, good } of rows) console.log(`${good ? "ok" : "FAIL"} ${name}`);
fs.rmSync(made, { recursive: true, force: true });
process.exit(rows.every(({ good }) => good) ? 0 : 1);
