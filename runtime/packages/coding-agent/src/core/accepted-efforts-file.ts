/** The thinking levels models turned out to take (accepted-efforts.ts in the ai package), kept beside the models file. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type AcceptedEfforts, keepAcceptedEfforts } from "@exxeta/exxperts-ai";
import { writeFileAtomic } from "./safe-write.js";

let read: string | undefined;

export function acceptedEffortsKeptBeside(modelsJsonPath: string): void {
	const file = join(dirname(modelsJsonPath), "accepted-efforts.json");
	if (read === file) return;
	read = file;
	const before: AcceptedEfforts = {};
	try {
		for (const [model, known] of Object.entries(JSON.parse(readFileSync(file, "utf8")) as AcceptedEfforts)) {
			if (Array.isArray(known?.efforts) && known.efforts.every((effort) => typeof effort === "string") && typeof known.at === "number") before[model] = known;
		}
	} catch {
		// None yet, or not readable: a gateway's next refusal says them again.
	}
	keepAcceptedEfforts(before, (all) => {
		try {
			writeFileAtomic(file, `${JSON.stringify(all, null, 2)}\n`);
		} catch {
			// Known until the app ends.
		}
	});
}
