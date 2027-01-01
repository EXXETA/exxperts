#!/usr/bin/env node
// The desktop app with made-up rooms and a scripted AI, left open for a person
// to try something in it that a check can't: the system's own windows, real
// programs beside it. It has a scratch home and is gone, with all in it, when
// the app is quit.
//
//   npm run try   (in apps/desktop; the repository installed and built)
import { shellWithRooms, textOf } from "./shell-with-rooms.mjs";

const { shell, end } = await shellWithRooms({
  name: "try",
  rooms: [["Garden party", "garden-party"], ["Recipes", "recipes"], ["Travel", "travel"]],
  blind: ["recipes"],
  answer: async (messages) => {
    const last = messages.filter(({ role }) => role === "user").map(({ content }) => textOf(content)).join("\n");
    const file = [...last.matchAll(/\[FILE ATTACHED: ([^·\]]+)/g)].at(-1)?.[1].trim();
    return `This is a made-up answer, no AI is asked here.${file ? ` “${file}” arrived with your question.` : ""}`;
  },
});
for (const stream of [shell.process().stdout, shell.process().stderr]) stream?.on("data", (words) => process.stdout.write(words));
console.log("The app is open. Quit exxperts in the menu of its icon to end.");
await new Promise((resolve) => shell.process().once("exit", resolve));
await end();
process.exit(0);
