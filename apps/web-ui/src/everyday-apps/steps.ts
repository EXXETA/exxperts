/** The steps on another service's pages, each short enough to follow with that page beside it. */
export interface Step {
	text: string;
	page?: { url: string; label: string };
	/** What to paste over there. */
	copy?: string;
}

export const GOOGLE_CALENDAR_STEPS: readonly Step[] = [
	{ text: "Open Google Calendar's settings on this computer.", page: { url: "https://calendar.google.com/calendar/r/settings", label: "Open Google" } },
	{ text: "On the left, choose your calendar, then Integrate calendar." },
	{ text: "Copy the Secret address in iCal format and paste it here." },
];

/** What a person may see in Slack anyway, and writing as them: no bot, nothing for admins. */
const SLACK_SCOPES = ["search:read.public", "search:read.private", "search:read.mpim", "search:read.im", "search:read.files", "search:read.users", "channels:history", "groups:history", "mpim:history", "im:history", "channels:read", "groups:read", "users:read", "canvases:read", "chat:write"];

const SLACK_MANIFEST = {
	display_information: { name: "exxperts", description: "My rooms in exxperts read Slack for me, and write when I agree." },
	oauth_config: { scopes: { user: SLACK_SCOPES } },
	settings: { org_deploy_enabled: false, socket_mode_enabled: false, token_rotation_enabled: false },
};

export const SLACK_STEPS: readonly Step[] = [
	{ text: "Open Slack, choose your workspace and press Create. The rights are filled in.", page: { url: `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(SLACK_MANIFEST))}`, label: "Open Slack" } },
	{ text: "In the app's menu open Agents and switch on Model Context Protocol." },
	{ text: "Open OAuth & Permissions and press Install to your workspace." },
	{ text: "Copy the User OAuth Token and paste it here." },
];

/** Google's page for an app that only the person's own account can use, with everything on it chosen beforehand (developers.google.com/workspace/guides/configure-mcp-servers). */
const GOOGLE_PAGE = "https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true";

/** Registering an app at Microsoft, for private accounts or for one company (learn.microsoft.com/graph/auth-register-app-v2, learn.microsoft.com/entra/identity-platform/scenario-desktop-overview). */
export const microsoftSteps = (holder: "private" | "work"): readonly Step[] => [
	{ text: `Open Microsoft's page and sign in${holder === "work" ? " with your work account" : ". With a private account it first wants a free Azure account, with a phone number and a card"}. Go to App registrations and press New registration.`, page: { url: "https://entra.microsoft.com", label: "Open Microsoft" } },
	{ text: `Name it exxperts, choose ${holder === "work" ? "the accounts in this organizational directory only" : "Personal Microsoft accounts"} and press Register.` },
	{ text: "Open Authentication and press Add a platform. Choose Mobile and desktop applications, paste this address and press Configure.", copy: "http://localhost" },
	{ text: `Open Overview and copy the Application (client) ID${holder === "work" ? " and the Directory (tenant) ID" : ""} here.` },
];

export const GOOGLE_STEPS: readonly Step[] = [
	{ text: "Open Google's page and sign in with the account rooms should use. Leave what is filled in, agree and press Continue. If it asks for a project, make a new one.", page: { url: GOOGLE_PAGE, label: "Open Google" } },
	{ text: "Copy the client ID and the client secret here. Google shows the secret only once." },
];
