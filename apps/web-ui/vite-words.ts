import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const FOLDER = fileURLToPath(new URL("./src/words/", import.meta.url));
const NAME = "virtual:words/";

/** One file per language, made from words/*.json, where the languages stand side by side under their English text. */
export function words(): Plugin {
	return {
		name: "words",
		resolveId: (id) => (id.startsWith(NAME) ? `\0${id}` : null),
		load(id) {
			if (!id.startsWith(`\0${NAME}`)) return null;
			const language = id.slice(NAME.length + 1), all: Record<string, string> = {};
			for (const name of fs.readdirSync(FOLDER).filter((file) => file.endsWith(".json")).sort()) {
				const file = path.join(FOLDER, name);
				this.addWatchFile(file);
				for (const [english, own] of Object.entries(JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Record<string, string>>)) if (own[language]) all[english] = own[language];
			}
			return `export default JSON.parse(${JSON.stringify(JSON.stringify(all))});`;
		},
	};
}

/** start.ts asks for main.tsx only once it knows the language: the page names main's files itself, so that they come at once, and marks main for start.ts. */
export function preloadMain(): Plugin {
	return {
		name: "preload-main",
		apply: "build",
		transformIndexHtml: {
			order: "post",
			handler(_html, { bundle, chunk, path: page }) {
				if (page !== "/index.html") return;
				const main = Object.values(bundle ?? {}).find((file) => file.type === "chunk" && file.moduleIds.some((id) => id.endsWith("/src/main.tsx")));
				if (main?.type !== "chunk") return;
				return [main.fileName, ...main.imports].filter((file) => file !== chunk?.fileName && !chunk?.imports.includes(file)).map((file) => ({ tag: "link", attrs: { rel: "modulepreload", crossorigin: true, href: `/${file}`, ...(file === main.fileName && { "data-main": true }) }, injectTo: "head" as const }));
			},
		},
	};
}
