// Remote route policy: every HTTP route carries an explicit class for
// requests from enrolled remote devices. There is no default: an
// unclassified route FAILS CLOSED at the enforcement hook, and the
// classification smoke walks the live route table and fails when any route
// ships without an entry, so a new route cannot silently become remotely
// reachable (or silently writable from a read-only device).
//
// Classes:
// - "read":  reachable by every enrolled device, including read-only ones.
//            Method shape is NOT the criterion; this is an explicit list.
// - "write": reachable by full-capability devices only. Room interaction in
//            the widest sense: prompting, approvals, files, lifecycle.
// - "local": never reachable remotely, any capability. The computer's own
//            surface: provider credentials, connectors, skills install,
//            capability/exposure flags (a phone must never widen its own
//            access), host resources, and remote administration itself.

export type RemoteRouteClass = "read" | "write" | "local";

const POLICY: Record<string, RemoteRouteClass> = {
	// Infrastructure and static app surface.
	"GET /": "read",
	"GET /assets/*": "read",
	"GET /brand/*": "read",
	"GET /fonts/*": "read",
	"GET /manifest.webmanifest": "read",
	"GET /healthz": "read",
	"GET /ws": "read",
	// Unreachable on the tunnel (the guard's branch 404s it before routing);
	// classified local so the table is total.
	"GET /auth/session": "local",
	// The tunnel's pre-auth enrollment surface (self-gating handlers).
	"GET /remote/enroll": "read",
	"GET /remote/enroll.js": "read",
	"GET /remote/enroll/status": "read",
	"POST /remote/enroll/exchange": "read",

	// Client-kind probe for the web-ui's affordance hiding (cosmetic; the
	// server enforces regardless of what the client renders).
	"GET /api/remote/client-context": "read",

	// Remote administration: loopback only, always.
	"GET /api/remote/status": "local",
	"POST /api/remote/enable": "local",
	"POST /api/remote/disable": "local",
	"POST /api/remote/keep-awake": "local",
	"GET /api/remote/devices": "local",
	"POST /api/remote/devices/revoke": "local",
	"POST /api/remote/devices/capability": "local",
	"POST /api/remote/enroll-code": "local",
	"GET /api/remote/enroll-pending": "local",
	"POST /api/remote/enroll-approve": "local",
	"POST /api/remote/enroll-deny": "local",
	"GET /api/remote/rooms": "local",
	"POST /api/remote/rooms/exposure": "local",
	"POST /api/remote/test/drop-listener": "local",
	"POST /api/remote/test/recheck": "local",
	"GET /api/remote/test/routes": "local",

	// Provider auth and credentials: the computer's own keys.
	"GET /api/auth/providers": "read",
	"GET /api/auth/status": "read",
	"GET /api/auth/login/status": "local",
	"POST /api/auth/login": "local",
	"POST /api/auth/login/cancel": "local",
	"POST /api/auth/logout": "local",
	"POST /api/auth/api-key": "local",
	"DELETE /api/auth/api-key/:provider": "local",

	// AI profiles and gateways: configuration stays local, but switching
	// among already-configured profiles is room use, not configuration.
	// Without it, rooms whose model lives in a standby profile are dead
	// ends from a full-access device.
	"GET /api/persistent-agent-ai-profile": "read",
	"PUT /api/persistent-agent-ai-profile": "write",
	"GET /api/ai/defaults": "read",
	"PUT /api/ai/defaults": "write",
	"PUT /api/persistent-agent-ai-profiles/custom": "local",
	"DELETE /api/persistent-agent-ai-profiles/custom/:profileId": "local",
	"GET /api/persistent-agent-ai-profiles/gateways": "read",
	"POST /api/persistent-agent-ai-profiles/gateways": "local",
	"GET /api/persistent-agent-ai-profiles/gateways/:gatewayId": "read",
	"PUT /api/persistent-agent-ai-profiles/gateways/:gatewayId": "local",
	"DELETE /api/persistent-agent-ai-profiles/gateways/:gatewayId": "local",
	"POST /api/persistent-agent-ai-profiles/gateways/:gatewayId/discover": "local",
	"POST /api/persistent-agent-ai-profiles/gateways/discover": "local",
	"GET /api/persistent-agent-ai-profiles/model-catalog": "read",
	"GET /api/persistent-agent-ai-profiles/openai-compatible": "read",
	"PUT /api/persistent-agent-ai-profiles/openai-compatible": "local",
	"DELETE /api/persistent-agent-ai-profiles/openai-compatible": "local",
	"POST /api/persistent-agent-ai-profiles/openai-compatible/discover": "local",

	// Model choice: room interaction, not credentials.
	"GET /api/persistent-agent-modes": "read",
	"GET /api/persistent-agent-room/model-status": "read",
	"GET /api/web-chat/model-status": "read",

	// MCP connectors: credentials and host-side admin.
	"GET /api/mcp/status": "read",
	"POST /api/mcp/servers": "local",
	"DELETE /api/mcp/servers/:name": "local",
	"PUT /api/mcp/servers/:name/address": "local",
	"PUT /api/mcp/servers/:name/tools": "local",
	"POST /api/mcp/tool-choices/reset": "local",
	"GET /api/mcp/servers/:name/login": "local",
	"POST /api/mcp/servers/:name/login": "local",
	"DELETE /api/mcp/servers/:name/login": "local",
	"POST /api/mcp/servers/:name/logout": "local",
	"POST /api/mcp/servers/:name/test": "local",

	// Memory surfaces. Reads (aggregations are additionally filtered for
	// hidden rooms at the route); ask runs the model, so it is interaction.
	"GET /api/home": "read",
	"GET /api/memory/overview": "read",
	"GET /api/memory/room-memory": "read",
	"GET /api/memory/digest": "read",
	"GET /api/memory/search": "read",
	"POST /api/memory/ask": "write",
	"POST /api/memory/ask/stop": "write",
	// The person's kept Ask your rooms chat is the computer's own: a remote device
	// neither reads nor clears it, and its asks keep nothing.
	"GET /api/memory/ask/model": "read",
	"PUT /api/memory/ask/model": "write",
	"GET /api/memory/ask/chat": "local",
	"DELETE /api/memory/ask/chat": "local",
	"GET /api/memory/rooms/:id": "read",
	"GET /api/memory/rooms/:id/area": "read",
	"GET /api/memory/rooms/:id/conversation": "read",
	"GET /api/memory/rooms/:id/conversations": "read",
	"GET /api/memory/rooms/:id/event-diff": "read",
	"GET /api/memory/rooms/:id/snapshot": "read",

	// Rooms: listing and per-room reads.
	"GET /api/persistent-agents": "read",
	"GET /api/persistent-agents/archived": "read",
	"GET /api/persistent-agents/:id/status": "read",
	"GET /api/persistent-agents/:id/runtime": "read",
	"GET /api/persistent-agents/:id/lifecycle-counts": "read",
	"GET /api/persistent-agents/:id/background-runs": "read",
	"GET /api/persistent-agents/:id/reattach-buffer-stats": "read",
	"GET /api/persistent-agents/:id/absorb/status": "read",
	// A Memorize run is progress and numbers about the room's own memory, so
	// watching one is a read like any other room read; changing or approving it
	// is a write.
	"GET /api/persistent-agents/:id/absorb/runs/:runId": "read",
	// The same for a Review run: what it costs and what it changed are numbers
	// about the room's own memory, so watching one is a read; changing or
	// approving it is a write.
	"GET /api/persistent-agents/:id/review/status": "read",
	"GET /api/persistent-agents/:id/review/runs/:runId": "read",
	"GET /api/persistent-agents/:id/files": "read",
	"GET /api/persistent-agents/:id/files/:name": "read",
	// A Word, Excel or PowerPoint file's view is what the download gives, drawn: a read as the download is.
	"GET /api/persistent-agents/:id/files/:name/view": "read",
	"GET /api/persistent-agents/:id/tasks": "read",
	"GET /api/persistent-agents/:id/threads/:threadId": "read",
	"GET /api/persistent-agents/:id/threads/:threadId/model-options": "read",
	"GET /api/persistent-agents/:id/threads/:threadId/earlier": "read",
	"GET /api/persistent-agents/:id/schedules": "read",
	"GET /api/persistent-agents/:id/scheduled-questions": "read",
	"GET /api/persistent-agents/:id/maintenance-settings": "read",
	// Numbers about this room's maintenance runs — no prompt, reply or memory
	// text — so a read-only device may look at them like any other room read.
	"GET /api/persistent-agents/:id/maintenance-diagnostics": "read",
	"GET /api/persistent-agents/:id/maintenance-diagnostics/export": "read",
	"GET /api/persistent-agents/:id/memory/entries": "read",
	"GET /api/persistent-agents/:id/memory/archive": "read",
	"GET /api/persistent-agents/:id/memory/history": "read",
	"GET /api/persistent-agents/:id/memory/entries/:entryId/forget": "read",
	"GET /api/persistent-agents/:id/bash-settings": "read",
	"GET /api/persistent-agents/:id/models": "read",
	"GET /api/persistent-agents/:id/memory-switch": "read",
	// How a Remember would read the open conversation (one pass or N parts):
	// counts and a model name, no transcript text.
	"GET /api/persistent-agents/:id/checkpoint/estimate": "read",
	// How far a running Remember has read: two counts.
	"GET /api/persistent-agents/:id/checkpoint/progress": "read",
	// A finished Remember's proposal (or its notice), for the dialog after a reload.
	"GET /api/persistent-agents/:id/checkpoint/result": "read",
	"GET /api/persistent-agents/:id/instructions": "read",
	"GET /api/settings/instructions": "read",
	// The order of the home screen: every device that sees the rooms sees
	// them in the saved order.
	"GET /api/settings/room-order": "read",
	"GET /api/persistent-agents/:id/mcp-connectors": "read",
	"GET /api/persistent-agents/:id/skill-settings": "read",
	"GET /api/persistent-agents/:id/workspace-default": "read",
	"GET /api/persistent-agents/:id/workspace-policy": "read",
	"GET /api/persistent-agents/:id/prompt-diagnostics": "local",

	// Rooms: interaction (full-capability devices).
	"POST /api/persistent-agents": "write",
	"POST /api/persistent-agents/:id/rename": "write",
	"POST /api/persistent-agents/:id/archive": "write",
	// New room from this room: a phone reads the dialog and makes a room with what a phone may carry (room-from-room.ts, deviceCarries).
	"GET /api/persistent-agents/:id/new-room": "read",
	"GET /api/persistent-agents/:id/new-room/name-taken": "read",
	"POST /api/persistent-agents/:id/new-room": "write",
	"POST /api/persistent-agents/:id/new-room/undo": "write",
	"POST /api/persistent-agents/:id/new-room-card/not-now": "write",
	"POST /api/persistent-agents/:id/restore": "write",
	"POST /api/persistent-agents/:id/purge": "write",
	"POST /api/persistent-agents/:id/memento": "write",
	"POST /api/persistent-agents/:id/threads/:threadId/forget-messages": "write",
	"PUT /api/persistent-agents/:id/cleared-screen": "write",
	"POST /api/persistent-agents/:targetId/consult": "write",
	"POST /api/persistent-agents/:id/absorb/approve": "write",
	"POST /api/persistent-agents/:id/absorb/assess": "write",
	"POST /api/persistent-agents/:id/absorb/discuss": "write",
	"POST /api/persistent-agents/:id/absorb/discuss/signoff": "write",
	"POST /api/persistent-agents/:id/absorb/propose": "write",
	"POST /api/persistent-agents/:id/absorb/runs/:runId/keep": "write",
	"POST /api/persistent-agents/:id/absorb/runs/:runId/edit": "write",
	"POST /api/persistent-agents/:id/absorb/runs/:runId/move": "write",
	"POST /api/persistent-agents/:id/absorb/runs/:runId/beside-choice": "write",
	"POST /api/persistent-agents/:id/absorb/runs/:runId/budget": "write",
	"POST /api/persistent-agents/:id/absorb/runs/:runId/cancel": "write",
	"POST /api/persistent-agents/:id/absorb/runs/:runId/resume": "write",
	"POST /api/persistent-agents/:id/review/runs": "write",
	"POST /api/persistent-agents/:id/review/runs/:runId/keep": "write",
	"POST /api/persistent-agents/:id/review/runs/:runId/budget": "write",
	"POST /api/persistent-agents/:id/review/runs/:runId/edit": "write",
	"POST /api/persistent-agents/:id/review/runs/:runId/cancel": "write",
	"POST /api/persistent-agents/:id/review/runs/:runId/resume": "write",
	"POST /api/persistent-agents/:id/review/runs/:runId/approve": "write",
	"POST /api/persistent-agents/:id/checkpoint/approve": "write",
	"POST /api/persistent-agents/:id/checkpoint/cancel": "write",
	"POST /api/persistent-agents/:id/checkpoint/propose": "write",
	// Review v2: reading the room's notes and talking the tidy over. Both run
	// the model, so both are interaction, exactly like their Memorize twins.
	"POST /api/persistent-agents/:id/review/assess": "write",
	"POST /api/persistent-agents/:id/review/discuss": "write",
	"POST /api/persistent-agents/:id/review/discuss/signoff": "write",
	// Editing entries changes what the room knows, not what it may do: a
	// full-capability phone can fix a memory the same way it can approve one.
	"POST /api/persistent-agents/:id/memory/entries": "write",
	"PUT /api/persistent-agents/:id/memory/entries/:entryId": "write",
	"DELETE /api/persistent-agents/:id/memory/entries/:entryId": "write",
	"POST /api/persistent-agents/:id/memory/archive/:entryId/restore": "write",
	"DELETE /api/persistent-agents/:id/memory/archive/:entryId": "write",
	"POST /api/persistent-agents/:id/memory/archive/delete": "write",
	"POST /api/persistent-agents/:id/memory/entries/:entryId/forget": "write",
	// Taking back the latest save is the same right as approving it.
	"POST /api/persistent-agents/:id/memory/undo": "write",
	// Her pick on a run's change that met her note: the same right as approving the run.
	"POST /api/persistent-agents/:id/memory/held/:heldId": "write",
	"POST /api/persistent-agents/:id/files": "write",
	"POST /api/persistent-agents/:id/files/:name/delete": "write",
	"POST /api/persistent-agents/:id/files/:name/delete/commit": "write",
	"POST /api/persistent-agents/:id/files/:name/delete/undo": "write",
	"POST /api/persistent-agents/:id/files/:name/rename": "write",
	"POST /api/persistent-agents/:id/files/:name/save": "write",
	"PATCH /api/persistent-agents/:id/runtime": "write",
	"POST /api/persistent-agents/:id/runtime/discard-empty-prepared-boundary": "write",
	"POST /api/persistent-agents/:id/schedules": "write",
	"PATCH /api/persistent-agents/:id/schedules/:jobId": "write",
	"DELETE /api/persistent-agents/:id/schedules/:jobId": "write",
	"POST /api/persistent-agents/:id/scheduled-questions/:questionId": "write",
	"DELETE /api/persistent-agents/:id/tasks/:taskId": "write",
	"POST /api/persistent-agents/:id/tasks/:taskId/removed": "write",
	"DELETE /api/persistent-agents/:id/tasks/:taskId/removed": "write",
	"POST /api/persistent-agents/:id/tasks/:taskId/viewed": "write",
	"PUT /api/persistent-agents/:id/threads/:threadId": "write",
	"PUT /api/persistent-agents/:id/models": "write",
	"POST /api/persistent-agents/:id/threads/:threadId/switch-model": "write",
	// The Memory switch decides when the room learns from its chat, and so a
	// learn's spend: a full-capability device may move it, as it picks the model.
	"PUT /api/persistent-agents/:id/memory-switch": "write",
	// The room's standing instructions are prompt text the user owns, like a
	// memory note edited by hand: they change what the room is told, never
	// what it may do, so a full-capability device may save them.
	"PUT /api/persistent-agents/:id/instructions": "write",
	// The global text and a room's switch for it change what rooms are told,
	// never what they may do: the same class as the room's own text.
	"PUT /api/settings/instructions": "write",
	"PUT /api/persistent-agents/:id/instructions/global": "write",
	// The saved order changes how the home screen looks, never what a room is
	// told or may do, so a full-capability device may choose it.
	"PUT /api/settings/room-order": "write",
	"DELETE /api/persistent-agents/:id/threads/:threadId": "write",

	// Rooms: capability-widening settings. Loopback only: a phone must never
	// change a room's tool surface, workspace access, or connector grants.
	"PUT /api/persistent-agents/:id/maintenance-settings": "local",
	// Auto-approving bash removes the per-command consent step entirely, so
	// only the computer's own keyboard may grant it.
	"PUT /api/persistent-agents/:id/bash-settings": "local",
	// Turning a room's protection off lets its commands reach every file: only the computer's own keyboard may.
	"PUT /api/persistent-agents/:id/protection": "local",
	"PUT /api/persistent-agents/:id/mcp-connectors": "local",
	"PUT /api/persistent-agents/:id/skill-settings": "local",
	"PUT /api/persistent-agents/:id/workspace-default": "local",
	"DELETE /api/persistent-agents/:id/workspace-default": "local",
	// The room's Also allowed list: a phone sees its names, and only the computer changes it.
	"GET /api/persistent-agents/:id/also-allowed": "read",
	"POST /api/persistent-agents/:id/also-allowed/folders": "local",
	"POST /api/persistent-agents/:id/also-allowed/access": "local",
	"POST /api/persistent-agents/:id/also-allowed/remove": "local",
	"POST /api/persistent-agents/:id/also-allowed/restore": "local",
	"DELETE /api/persistent-agents/:id/workspace-policy": "local",
	"POST /api/persistent-agents/:id/workspace/validate": "local",

	// Task artifacts: read by URL; export writes into the host workspace.
	"GET /api/artifacts/:taskId/*": "read",
	"POST /api/artifacts/:taskId/export": "local",

	// Skills: installing or editing skills widens what rooms can do.
	"GET /api/skills": "read",
	"GET /api/skills/:id": "read",
	"GET /api/skills/featured": "read",
	"POST /api/skills": "local",
	"PUT /api/skills/:id": "local",
	"DELETE /api/skills/:id": "local",
	"POST /api/skills/accept": "local",
	"POST /api/skills/upload": "local",
	"POST /api/skills/repo/candidate": "local",
	"POST /api/skills/repo/import": "local",
	"POST /api/skills/repo/scan": "local",
	"POST /api/skills/updates/check": "local",
	"POST /api/skills/:id/update": "local",
	"PUT /api/skills/:id/auto-update": "local",
	"POST /api/skills/updates/seen": "local",

	// Knowledge (notes-vault bridge): reading is fine; connecting folders,
	// editing vault files, and reindexing touch the host filesystem.
	"GET /api/knowledge/bases": "read",
	"GET /api/knowledge/tree": "read",
	"GET /api/knowledge/note": "read",
	"GET /api/knowledge/search": "read",
	"POST /api/knowledge/connect-preflight": "local",
	"POST /api/knowledge/connect": "local",
	"POST /api/knowledge/disconnect": "local",
	"POST /api/knowledge/file": "local",
	"PUT /api/knowledge/file": "local",
	"DELETE /api/knowledge/file": "local",
	"POST /api/knowledge/index": "local",

	// Usage reporting.
	"GET /api/scheduled-tasks": "read",
	"GET /api/usage": "read",
	"GET /api/usage/mine": "read",
	"GET /api/usage/sums": "read",
	"GET /api/usage/export.csv": "read",

	// Host-side settings and resources.
	"GET /api/settings/web-search": "read",
	"PUT /api/settings/web-search": "local",
	"GET /api/web-search/searxng/setup": "read",
	"POST /api/web-search/searxng/setup": "local",
	// The what's-new window. Reading it is informative on any device, but
	// the seen record is the computer's: a remote dismissal classified
	// "write" would acknowledge the version machine-wide and the person at
	// the desktop would never see their window. Remote devices suppress a
	// dismissed window per device via localStorage; only the computer
	// records durably.
	"GET /api/whats-new": "read",
	"POST /api/whats-new/seen": "local",
	"GET /api/task-store/gc": "read",
	"POST /api/task-store/gc": "local",
	"POST /api/system/choose-folder": "local",
	// The room's folder on the computer, and its files opened there: the computer's alone.
	"GET /api/persistent-agents/:id/folder": "local",
	"POST /api/persistent-agents/:id/folder/open": "local",
	"GET /api/persistent-agents/:id/folder/file": "local",
	"GET /api/persistent-agents/:id/folder/view": "local",
	// A chat file's copy opened in its program: the computer's too.
	"POST /api/persistent-agents/:id/files/:name/open": "local",
	// Data profiles are the computer's alone: a switch restarts the server and
	// rotates the auth token, which would sever the remote device's own
	// session mid-handshake, and the listing exposes home-directory names.
	"GET /api/settings/state-profile": "local",
	"POST /api/settings/state-profile/create": "local",
	"POST /api/settings/state-profile/delete": "local",
	"POST /api/settings/state-profile/switch": "local",
	"POST /api/settings/state-home/plan": "local",
	"POST /api/settings/state-home/apply": "local",
};

export function classifyRemoteRoute(method: string, routeUrl: string): RemoteRouteClass | null {
	const normalizedMethod = method === "HEAD" ? "GET" : method;
	return POLICY[`${normalizedMethod} ${routeUrl}`] ?? null;
}

/** For the coverage check: the exact keys the policy knows. */
export function remoteRoutePolicyKeys(): string[] {
	return Object.keys(POLICY);
}
