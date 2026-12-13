// The guide's sentences that the smokes pin, kept out of Help.tsx so the
// scripts can import them without JSX (help-guide-ui-smoke.ts and
// shared-server-page-smoke.ts read them from here).

/** One numbered step of the shared server's guide: its bold lead, then the line after it. */
export type HelpStep = { lead: string; body: string };

/** The first step on a shared server: nobody signs in there, and only the admin sets up the models. */
export const SHARED_FIRST_STEP: Record<"member" | "admin", HelpStep> = {
	member: { lead: "Your AI.", body: "Your admin sets up the models for this server. Each room picks one in Room settings, General." },
	admin: { lead: "Connect your AI.", body: "Open the gear, then Settings, AI models. Add an API key or connect your company gateway. Set the default models for your rooms there." },
};

/** Its rooms are listed A to Z and open on every page at once: no choice of order to name, and no one place. */
export const GOOD_TO_KNOW = ["Each room can have its own model: Room settings, General.", "Home answers from what your rooms remember."];
