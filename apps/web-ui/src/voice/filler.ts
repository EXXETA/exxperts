import { PERSISTENT_ROOM_JOB_TOOL_NAMES } from "../../../web-server/src/persistent-room-tool-policy";
import type { SpokenLanguage } from "../../../web-server/src/voice-language";
import { browserStepVerbs } from "../browser-words";
import { GENERIC_TOOL_VIEWS, domainOf } from "../tool-views";
import { asItCame } from "../words";

/**
 * The small talk of a spoken turn: what the app says on its own behalf
 * while the model is silent. Spoken only, never written into the room, which
 * is why it is generated here from things the client already knows (the tool
 * chips) instead of being asked of the model.
 *
 * Pure: the timing lives in the conversation controller, the words live here,
 * and the smoke checks the words.
 */

export type ToolCall = { name: string; args?: Record<string, unknown> };

const ACKNOWLEDGEMENTS: Record<SpokenLanguage, string[]> = {
	en: ["One moment.", "Let me see.", "Hm, let me think."],
	de: ["Moment.", "Mal sehen.", "Ich überlege kurz."],
	fr: ["Un instant.", "Voyons.", "Je réfléchis."],
	es: ["Un momento.", "A ver.", "Déjame pensar."],
};

type Kind = "search" | "page" | "knowledge" | "specialist" | "connector" | "document" | "files" | "browser" | "other";

/** Memory housekeeping is silent, as it is hidden on screen too. So is starting, reading or stopping a long job: it takes no time, and "working on it" as the answer to "stop the report" is a fright. */
function kindOf(name: string): Kind | null {
	if (name.startsWith("memory_") || (PERSISTENT_ROOM_JOB_TOOL_NAMES as readonly string[]).includes(name)) return null;
	if (name === "web_search") return "search";
	if (name === "fetch_url") return "page";
	if (name === "browser") return "browser";
	if (name.startsWith("kb_")) return "knowledge";
	if (name === "delegate_task" || name.startsWith("consult")) return "specialist";
	if (name === "mcp" || name.startsWith("mcp_") || name.startsWith("graph_")) return "connector";
	if (name.startsWith("artifact_")) return "document";
	if (["bash", "read", "write", "edit", "ls", "find", "grep", "read_file", "search_file"].includes(name)) return "files";
	return "other";
}

/** Steps the person may be asked about first: "opening three pages" is wrong while it is still a question. */
const MAY_ASK: ReadonlySet<Kind> = new Set(["page", "browser", "connector", "files", "other"]);

const PHRASES: Record<Exclude<Kind, "search" | "page">, Record<SpokenLanguage, string>> = {
	knowledge: { en: "checking your documents.", de: "ich schaue in deinen Unterlagen nach.", fr: "je regarde dans tes documents.", es: "miro en tus documentos." },
	specialist: { en: "asking a specialist.", de: "ich frage einen Spezialisten.", fr: "je demande à un spécialiste.", es: "pregunto a un especialista." },
	connector: { en: "checking an app.", de: "ich schaue in einer App nach.", fr: "je regarde dans une app.", es: "miro en una app." },
	document: { en: "working on the document.", de: "ich arbeite am Dokument.", fr: "je travaille sur le document.", es: "trabajo en el documento." },
	files: { en: "looking at the files.", de: "ich sehe mir die Dateien an.", fr: "je regarde les fichiers.", es: "miro los archivos." },
	browser: { en: "looking at the page.", de: "ich sehe mir die Seite an.", fr: "je regarde la page.", es: "miro la página." },
	other: { en: "working on it.", de: "ich bin dran.", fr: "je m'en occupe.", es: "estoy en ello." },
};

/** With what is looked for, or without. A long search is a string for a machine: read out, it says nothing. */
const SEARCHES: Record<SpokenLanguage, (query: string) => string> = {
	en: (query) => (query ? `searching for "${query}".` : "searching the web."),
	de: (query) => (query ? `ich suche nach „${query}“.` : "ich suche im Web."),
	fr: (query) => (query ? `je cherche « ${query} ».` : "je cherche sur le web."),
	es: (query) => (query ? `busco «${query}».` : "busco en la web."),
};
const SEARCH_WORDS = 6;
const READS: Record<SpokenLanguage, (domain: string) => string> = {
	en: (domain) => (domain ? `reading ${domain}.` : "reading the page."),
	de: (domain) => (domain ? `ich lese ${domain}.` : "ich lese die Seite."),
	fr: (domain) => (domain ? `je lis ${domain}.` : "je lis la page."),
	es: (domain) => (domain ? `leo ${domain}.` : "leo la página."),
};

function phrase(kind: Kind, call: ToolCall, language: SpokenLanguage): string {
	const args = call.args ?? {};
	if (kind === "search") {
		const query = String(args.query ?? "").trim();
		return SEARCHES[language](query.split(/\s+/).length <= SEARCH_WORDS && !/["():]|\bsite\b/.test(query) ? query : "");
	}
	if (kind === "page") return READS[language](domainOf(String(args.url ?? "")));
	if (call.name === "read_file" && typeof args.name === "string" && args.name) {
		// Without its ending: nobody says "dot docx".
		const name = args.name.replace(/\.\w{1,5}$/, "").replace(/[_-]+/g, " ").slice(0, 60);
		return { en: `reading ${name}.`, de: `ich lese ${name}.`, fr: `je lis ${name}.`, es: `leo ${name}.` }[language];
	}
	if (kind === "browser" && language === "en") {
		// The call may be in English while the page is not.
		const step = browserStepVerbs(args, undefined), { where } = step, [doing, name] = [asItCame(step.verbs[0]), asItCame(step.name)];
		return `${doing.charAt(0).toLowerCase()}${doing.slice(1)}${name ? ` ${name}` : ""}${where ? ` on ${where}` : ""}.`;
	}
	const running = kind === "other" && language === "en" ? asItCame(GENERIC_TOOL_VIEWS[call.name]?.running ?? "") : "";
	return running ? `${running.charAt(0).toLowerCase()}${running.slice(1)}.` : PHRASES[kind][language];
}

/**
 * One turn's worth of decisions. The app speaks only while the model has said
 * nothing, once per kind of tool, and never repeats an "Okay" it already gave.
 */
export class FillerPlanner {
	private spoke = false;
	private acked = false;
	private announced = new Set<Kind>();
	/** What runs now, as a sentence of its own; empty while the model only thinks. */
	step = "";
	private ackIndex = 0;

	/** The same for the panel. */
	get label(): string {
		return `${this.step.charAt(0).toUpperCase()}${this.step.slice(1)}`.replace(/\.$/, "");
	}

	startTurn(): void {
		this.spoke = false;
		this.acked = false;
		this.announced.clear();
		this.step = "";
	}

	/** The model produced text: from here on the answer speaks for itself. */
	onModelText(): void {
		this.spoke = true;
		this.step = "";
	}

	get quiet(): boolean {
		return !this.spoke;
	}

	/** Two words for a silence, rotating so a long session does not sound like a loop. */
	acknowledgement(lang: SpokenLanguage): string {
		this.acked = true;
		const list = ACKNOWLEDGEMENTS[lang];
		return list[this.ackIndex++ % list.length];
	}

	/** The first of these tools worth telling runs, or is being written: what the panel shows of it, null for housekeeping. */
	begins(calls: ToolCall[], lang: SpokenLanguage): string | null {
		const call = calls.find((one) => kindOf(one.name));
		if (!call) return null;
		this.step = phrase(kindOf(call.name)!, call, lang);
		return this.label;
	}

	/** What to say, if anything, when these tools start; and the label the panel shows meanwhile. */
	planForTools(calls: ToolCall[], lang: SpokenLanguage): { speak: string | null; label: string | null; mayAsk?: boolean } {
		const label = this.begins(calls, lang);
		const kind = calls.map((call) => kindOf(call.name)).find((one) => one !== null);
		if (label === null || !kind || this.spoke || this.announced.has(kind)) return { speak: null, label };
		const opening = !this.acked && this.announced.size === 0;
		this.announced.add(kind);
		return { speak: opening ? `Okay, ${this.step}` : `${label}.`, label, mayAsk: MAY_ASK.has(kind) };
	}
}
