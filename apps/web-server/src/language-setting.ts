/**
 * The language of the app's own words: one choice for the whole app, so that every window and the phone follow it. It is
 * for people only: what an AI is told, and what is kept in files, stays as it is.
 */
import fs from "node:fs";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { ensureProductAppStateRoot, productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";
import { isLanguageChoice, type LanguageChoice } from "./language-choice.js";
import { hasPriorInstallationState } from "./whats-new.js";

const FILE = () => productAppStatePath("language.json");

function saveLanguage(language: LanguageChoice): void {
	ensureProductAppStateRoot();
	writeFileAtomic(FILE(), `${JSON.stringify({ language })}\n`, { mode: 0o600 });
}

/**
 * The computer's own language from the first start on. Who knew the app before it had others keeps it in English, and is
 * asked once (`asks`): an app that turns to another language with an update looks broken.
 */
function readLanguage(): { language: LanguageChoice; asks?: true } {
	try {
		const { language } = JSON.parse(fs.readFileSync(FILE(), "utf8")) as { language?: unknown };
		return { language: isLanguageChoice(language) ? language : "auto" };
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { language: "auto" };
	}
	if (hasPriorInstallationState()) return { language: "en", asks: true };
	// Kept, so that tomorrow's start isn't taken for that of someone who knew the app before.
	try { saveLanguage("auto"); } catch { /* the next start tries again */ }
	return { language: "auto" };
}

// Several people share a server, and each reads their own language: there every browser keeps its own choice.
app.get("/api/settings/language", async (_req, reply) => (isSharedServer() ? reply.code(404).send({ error: "not found" }) : readLanguage()));

app.put("/api/settings/language", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ error: "not found" });
	const language = (req.body as { language?: unknown } | null)?.language;
	if (!isLanguageChoice(language)) return reply.code(400).send({ error: "That is not a language the app has." });
	try {
		saveLanguage(language);
	} catch (error) {
		req.log.warn({ err: (error as Error).message }, "the language could not be saved");
		return reply.code(500).send({ error: "That could not be saved. Try again." });
	}
	return { language };
});
