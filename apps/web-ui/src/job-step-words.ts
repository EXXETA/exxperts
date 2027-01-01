import { t } from "./words";

/** What the chat did with a job, by what came of it: a change taken and a job stopped each say so, and only a look says it looked. A person knows one by its name, or as a job, never as a kind of its own. */
export function jobStepVerbs(args: Record<string, unknown>, details: Record<string, unknown> | undefined): { verbs: [doing: string, done: string, failed: string]; name: string } {
	const job = typeof details?.name === "string" && details.name ? `“${details.name}”` : "";
	if (args.action === "tell") {
		const failed = job ? t("Couldn't pass it on to {job}", { job }) : t("Couldn't pass it on to a job");
		return { verbs: [t("Passing it on to a job"), details?.did === "told" ? (job ? t("Passed it on to {job}", { job }) : t("Passed it on to a job")) : failed, failed], name: "" };
	}
	if (args.action === "answer") {
		const failed = job ? t("Couldn't pass your answer on to {job}", { job }) : t("Couldn't pass your answer on to a job");
		return { verbs: [t("Passing your answer on to a job"), details?.did === "answered" ? (job ? t("Passed your answer on to {job}", { job }) : t("Passed your answer on to a job")) : failed, failed], name: "" };
	}
	if (args.action === "stop") {
		const did = details?.did === "stopped" ? (job ? t("Stopped {job}", { job }) : t("Stopped a job")) : job ? t("{job} had already ended", { job }) : t("The job had already ended");
		return { verbs: [t("Stopping a job"), did, job ? t("Couldn't stop {job}", { job }) : t("Couldn't stop a job")], name: "" };
	}
	return { verbs: [t("Looking at the room's jobs"), job ? t("Looked at {job}", { job }) : t("Looked at the room's jobs"), t("Couldn't look at the room's jobs")], name: "" };
}

/** The same in the line above an answer, for a job the chat did something with; null for a look, which is worth a word only alone. */
export function jobStepFolded(details: Record<string, unknown> | undefined): string | null {
	const job = typeof details?.name === "string" && details.name ? `“${details.name}”` : "";
	switch (details?.did) {
		case "told": return job ? t("passed it on to {job}", { job }) : t("passed it on to a job");
		case "answered": return job ? t("passed your answer on to {job}", { job }) : t("passed your answer on to a job");
		case "stopped": return job ? t("stopped {job}", { job }) : t("stopped a job");
		default: return null;
	}
}
