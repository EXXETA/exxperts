#!/usr/bin/env node
// Before the person is there: whether this Mac gives what the pointing needs and no check elsewhere can see. Opens no window,
// asks for no permission, and reads only two programs' icon files and how often something was copied, never what.
//   node --import tsx scripts/mac-point/look.mjs   (in apps/desktop, on a Mac)
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import icons from "../../src/icon-file.ts";
import sight from "../../src/sight-mac.ts";

const iconOf = (program) => {
  const contents = path.join(program, "Contents"), resources = path.join(contents, "Resources"), name = icons.iconFileOf(fs.readdirSync(resources), fs.readFileSync(path.join(contents, "Info.plist")));
  return name && icons.pngIn(fs.readFileSync(path.join(resources, name)), 36);
};
const programs = ["/Applications/Google Chrome.app", "/System/Applications/System Settings.app"];
console.log(`icons: ${programs.map((each) => { try { return !!iconOf(each); } catch (error) { return error.code ?? error.message; } }).join(" ")}`);

const child = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", sight.MAC_SIGHT.replace("__APP__", "0")], { stdio: ["pipe", "pipe", "inherit"] });
const answers = new Promise((resolve) => { let said = ""; child.stdout.on("data", (more) => { said += more; if (said.trim().split("\n").length === 2) resolve(said.trim().split("\n").map((line) => JSON.parse(line).is)); }); child.on("exit", () => resolve([])); });
// Twice, by the same running script: it must not keep its first answer.
for (const n of [1, 2]) child.stdin.write(`${JSON.stringify({ n, do: "copied" })}\n`);
const late = setTimeout(() => child.kill(), 10_000), [first, second] = await answers;
clearTimeout(late);
child.stdin.end();
console.log(`copied: ${first} ${second}`);
process.exit(typeof first === "number" && typeof second === "number" ? 0 : 1);
