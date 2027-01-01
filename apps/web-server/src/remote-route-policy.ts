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
//            It is what docs/phone.md promises of Viewing only: the rooms,
//            their chats and their memory, and never a file, whether shown,
//            looked into or downloaded.
// - "write": reachable by full-capability devices only. Room interaction in
//            the widest sense: prompting, approvals, files (reading them
//            too), the room's browser, lifecycle.
// - "local": never reachable remotely, any capability. The computer's own
//            surface: provider credentials, connectors, skills install,
//            capability/exposure flags (a phone must never widen its own
//            access), host resources, and remote administration itself.

export type RemoteRouteClass = "read" | "write" | "local";

const POLICY: Record<string, RemoteRouteClass> = {
	// Infrastructure and static app surface.
	"GET /": "read",
	// The desktop app's small window: no other device has one.
	"GET /ask.html": "local",
	"GET /assets/*": "read",
	"GET /brand/*": "read",
	"GET /fonts/*": "read",
	"GET /pdf-tools/*": "read",
	"GET /manifest.webmanifest": "read",
	"GET /phone-sw.js": "read",
	"GET /healthz": "read",
	"GET /ws": "read",
	// Unreachable on the tunnel (the guard's branch 404s it before routing);
	// classified local so the table is total.
	"GET /auth/session": "local",
	"POST /auth/page-key": "local",
	// The tunnel's pre-auth enrollment surface (self-gating handlers).
	"GET /remote/enroll": "read",
	"GET /remote/enroll.js": "read",
	"GET /remote/enroll/status": "read",
	"POST /remote/enroll/exchange": "read",
	// The app on a phone's home screen: its first opening, as open as pairing
	// and as self-gating. The pass behind it is the asking device's own, with
	// the capability it has, so a viewing-only device may ask for one too.
	"GET /remote/open": "read",
	"GET /remote/open.js": "read",
	"GET /remote/open/app.webmanifest": "read",
	"POST /remote/open/exchange": "read",
	"POST /api/remote/install-pass": "read",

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
	"POST /api/remote/devices/rename": "local",
	"POST /api/remote/enroll-code": "local",
	"GET /api/remote/enroll-pending": "local",
	"POST /api/remote/enroll-approve": "local",
	"POST /api/remote/enroll-deny": "local",
	"GET /api/remote/rooms": "local",
	"POST /api/remote/rooms/exposure": "local",
	"POST /api/remote/test/drop-listener": "local",
	"POST /api/remote/test/recheck": "local",
	"GET /api/remote/test/routes": "local",

	// Notifications on the phone. Whether this computer calls a push service is decided at the computer; that a phone
	// asks for them changes nothing in a room, so one that may only look may ask too.
	"GET /api/phone/notifications": "read",
	"PUT /api/phone/notifications": "local",
	"PUT /api/phone/notifications/address": "read",
	"DELETE /api/phone/notifications/address": "read",
	"GET /api/phone/notices": "read",

	// Whether the computer stays awake for its rooms: said on a phone too, chosen at the computer.
	"GET /api/keep-awake": "read",
	"PUT /api/keep-awake": "local",

	// A font of this computer for a file open in the panel, which only a device with full access may open.
	"GET /api/computer-fonts": "write",
	"GET /api/computer-fonts/face": "write",

	// Provider auth and credentials: the computer's own keys.
	"GET /api/account-name": "local",
	// A phone that may make a room is not asked for the name the rooms already use. The computer's own account stays its own.
	"GET /api/your-name": "write",
	"PUT /api/your-name": "local",
	"GET /api/auth/providers": "read",
	"GET /api/auth/status": "read",
	"GET /api/auth/login/status": "local",
	"POST /api/auth/login": "local",
	"POST /api/auth/login/cancel": "local",
	"POST /api/auth/logout": "local",
	"POST /api/auth/open-saved": "local",
	"POST /api/auth/api-key": "local",
	"DELETE /api/auth/api-key/:provider": "local",

	// AI profiles and gateways: configuration stays local, but switching
	// among already-configured profiles is room use, not configuration.
	// Without it, rooms whose model lives in a standby profile are dead
	// ends from a full-access device.
	"GET /api/persistent-agent-ai-profile": "read",
	"PUT /api/persistent-agent-ai-profile": "write",
	"GET /api/ai/defaults": "read",
	"GET /api/notes-by": "read",
	"PUT /api/ai/defaults": "write",
	"PUT /api/notes-by": "write",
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
	"GET /api/persistent-agent-room/model-status": "read",
	"GET /api/web-chat/model-status": "read",

	// MCP connectors: credentials and host-side admin.
	"GET /api/mcp/status": "read",
	"POST /api/mcp/servers": "local",
	"DELETE /api/mcp/servers/:name": "local",
	"POST /api/mcp/connector-files": "local",
	"POST /api/mcp/connector-files/:token/add": "local",
	"DELETE /api/mcp/connector-files/:token": "local",
	"GET /api/plugins": "local",
	"POST /api/plugins/look": "local",
	"POST /api/plugins/add": "local",
	"DELETE /api/plugins/:id": "local",
	"PUT /api/mcp/servers/:name/address": "local",
	"PUT /api/mcp/servers/:name/tools": "local",
	"POST /api/mcp/tool-choices/reset": "local",
	"GET /api/mcp/servers/:name/login": "local",
	"POST /api/mcp/servers/:name/login": "local",
	"DELETE /api/mcp/servers/:name/login": "local",
	"POST /api/mcp/servers/:name/logout": "local",
	"POST /api/mcp/servers/:name/test": "local",
	"GET /api/everyday-apps": "local",
	"POST /api/everyday-apps/find-mail": "local",
	"POST /api/everyday-apps/mail": "local",
	"POST /api/everyday-apps/calendar": "local",
	"POST /api/everyday-apps/slack": "local",
	"GET /api/everyday-apps/google": "local",
	"POST /api/everyday-apps/google": "local",
	"GET /api/everyday-apps/microsoft": "local",
	"POST /api/everyday-apps/microsoft": "local",
	"POST /api/everyday-apps/notion": "local",
	"POST /api/everyday-apps/linear": "local",
	"PUT /api/everyday-apps/:name": "local",
	"PUT /api/everyday-apps/:name/sign-in": "local",
	"GET /api/everyday-apps/reader/:room": "local",
	// The rooms' chats, which it is read from, can be read there too.
	"GET /api/everyday-apps/:name/did": "read",

	// Memory surfaces. Reads (aggregations are additionally filtered for
	// hidden rooms at the route); ask runs the model, so it is interaction.
	"GET /api/home": "read",
	"GET /api/report-offers": "read",
	"POST /api/report-offers/:id": "write",
	"GET /api/find": "read",
	"POST /api/memory/ask": "write",
	"POST /api/round-table": "write",
	"POST /api/round-table/stop": "write",
	// The person's kept Ask your rooms chat is the computer's own: a remote device
	// neither reads nor clears it, and its asks keep nothing.
	"GET /api/memory/ask/model": "read",
	"PUT /api/memory/ask/model": "write",
	"GET /api/memory/ask/chat": "local",
	"DELETE /api/memory/ask/chat": "local",
	"POST /api/memory/ask/chat/undo-clear": "local",

	// Rooms: listing and per-room reads.
	"GET /api/persistent-agents": "read",
	"GET /api/persistent-agents/archived": "read",
	"GET /api/persistent-agents/:id/status": "read",
	// What runs on the screen that took the room, and its Stop: for a device that can use rooms.
	"GET /api/persistent-agents/:id/beside": "write",
	"POST /api/persistent-agents/:id/beside/stop": "write",
	"POST /api/persistent-agents/:id/side": "write",
	"POST /api/persistent-agents/:id/call-title": "write",
	// Notes from a recording are made, read and saved at the computer that reads it, never from a phone.
	"GET /api/persistent-agents/:id/call-notes": "local",
	"POST /api/persistent-agents/:id/call-notes/:nid/write": "local",
	"POST /api/persistent-agents/:id/call-notes/:nid/people": "local",
	"PUT /api/persistent-agents/:id/call-notes/:nid": "local",
	"POST /api/persistent-agents/:id/call-notes/:nid/save": "local",
	"DELETE /api/persistent-agents/:id/call-notes/:nid": "local",
	"GET /ws/call-notes": "local",
	"GET /api/persistent-agents/:id/runtime": "read",
	"GET /api/persistent-agents/:id/lifecycle-counts": "read",
	"GET /api/persistent-agents/:id/spending": "read",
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
	// Files, the list of them too: a viewing-only device is shown none.
	"GET /api/persistent-agents/:id/files": "write",
	"GET /api/persistent-agents/:id/files/:name": "write",
	// A Word, Excel or PowerPoint file's view is what the download gives, drawn: the same right as the download.
	"GET /api/persistent-agents/:id/files/:name/view": "write",
	"GET /api/persistent-agents/:id/files/:name/peek": "write",
	// A chat file changed beside the chat, and its earlier versions: the same right as adding or deleting one.
	"GET /api/persistent-agents/:id/files/:name/text": "write",
	"GET /api/persistent-agents/:id/files/:name/versions": "write",
	"GET /api/persistent-agents/:id/files/:name/version": "write",
	"GET /api/persistent-agents/:id/files/:name/place": "write",
	"GET /api/persistent-agents/:id/tasks": "read",
	"GET /api/persistent-agents/:id/threads/:threadId": "read",
	"GET /api/persistent-agents/:id/threads/:threadId/model-options": "read",
	"GET /api/persistent-agents/:id/threads/:threadId/earlier": "read",
	"GET /api/persistent-agents/:id/schedules": "read",
	"GET /api/persistent-agents/:id/scheduled-questions": "read",
	"GET /api/persistent-agents/:id/scheduled-sites": "read",
	"GET /api/persistent-agents/:id/maintenance-settings": "read",
	// Numbers about this room's maintenance runs — no prompt, reply or memory
	// text — so a read-only device may look at them like any other room read;
	// the export is a file.
	"GET /api/persistent-agents/:id/maintenance-diagnostics": "read",
	"GET /api/persistent-agents/:id/maintenance-diagnostics/export": "write",
	"GET /api/persistent-agents/:id/memory/entries": "read",
	"GET /api/persistent-agents/:id/memory/archive": "read",
	"GET /api/persistent-agents/:id/memory/history": "read",
	"GET /api/persistent-agents/:id/memory/import": "read",
	"GET /api/persistent-agents/:id/memory/learn-model": "read",
	"GET /api/persistent-agents/:id/memory/sensitive-topics": "read",
	"GET /api/persistent-agents/:id/memory/learning": "read",
	"GET /api/persistent-agents/:id/memory/entries/:entryId/forget": "read",
	"GET /api/persistent-agents/:id/memory/entries/:entryId/message": "read",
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
	"GET /api/settings/instructions/notes": "read",
	// The order of the home screen: every device that sees the rooms sees
	// them in the saved order.
	"GET /api/settings/room-order": "read",
	"GET /api/settings/room-colours": "read",
	"GET /api/settings/language": "read",
	"GET /api/settings/new-rooms": "read",
	"GET /api/saved-prompts": "read",
	"POST /api/saved-prompts": "write",
	"DELETE /api/saved-prompts/:id": "write",
	"GET /api/persistent-agents/:id/mcp-connectors": "read",
	"GET /api/persistent-agents/:id/skill-settings": "read",
	"GET /api/persistent-agents/:id/workspace-default": "read",
	"GET /api/persistent-agents/:id/workspace-policy": "read",
	"GET /api/persistent-agents/:id/prompt-diagnostics": "local",

	// Rooms: interaction (full-capability devices).
	"POST /api/persistent-agents": "write",
	"POST /api/persistent-agents/:id/rename": "write",
	"POST /api/persistent-agents/:id/look": "write",
	"POST /api/persistent-agents/:id/look/draw": "write",
	"GET /api/persistent-agents/:id/look/picture": "read",
	"POST /api/persistent-agents/:id/archive": "write",
	// A copy of a room: a phone reads the dialog and makes a room with what a phone may carry (room-from-room.ts, deviceCarries).
	"GET /api/persistent-agents/:id/new-room": "read",
	"GET /api/persistent-agents/:id/new-room/name-taken": "read",
	"GET /api/persistent-agents/:id/new-room/card": "read",
	"POST /api/persistent-agents/:id/new-room": "write",
	"POST /api/persistent-agents/:id/new-room/undo": "write",
	"POST /api/persistent-agents/:id/restore": "write",
	// Ends a temporary chat only, which is made to go: every other room is refused.
	"POST /api/persistent-agents/:id/end-temporary": "write",
	// Nothing brings a deleted room back: only at the computer itself.
	"POST /api/persistent-agents/:id/purge": "local",
	"POST /api/persistent-agents/:id/memento": "write",
	"POST /api/persistent-agents/:id/threads/:threadId/forget-messages": "write",
	"POST /api/persistent-agents/:id/threads/:threadId/call-ended": "write",
	"PUT /api/persistent-agents/:id/cleared-screen": "write",
	"POST /api/persistent-agents/:id/stopped-question/dismiss": "write",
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
	"PUT /api/persistent-agents/:id/memory/learn-model": "write",
	"PUT /api/persistent-agents/:id/memory/sensitive-topics": "write",
	"PUT /api/persistent-agents/:id/memory/entries/:entryId": "write",
	"DELETE /api/persistent-agents/:id/memory/entries/:entryId": "write",
	"POST /api/persistent-agents/:id/memory/archive/:entryId/restore": "write",
	"DELETE /api/persistent-agents/:id/memory/archive/:entryId": "write",
	"POST /api/persistent-agents/:id/memory/archive/delete": "write",
	"POST /api/persistent-agents/:id/memory/entries/:entryId/forget": "write",
	// Taking back the latest save is the same right as approving it.
	"POST /api/persistent-agents/:id/memory/import": "write",
	"POST /api/persistent-agents/:id/memory/learning": "write",
	"POST /api/persistent-agents/:id/memory/import/check": "write",
	"POST /api/persistent-agents/:id/memory/undo": "write",
	// Her pick on a run's change that met her note: the same right as approving the run.
	"POST /api/persistent-agents/:id/memory/held/:heldId": "write",
	"POST /api/persistent-agents/:id/files": "write",
	"POST /api/persistent-agents/:id/files/:name/delete": "write",
	"POST /api/persistent-agents/:id/files/:name/delete/commit": "write",
	"POST /api/persistent-agents/:id/files/:name/delete/undo": "write",
	"POST /api/persistent-agents/:id/files/:name/rename": "write",
	"POST /api/persistent-agents/:id/files/:name/unlock": "write",
	"POST /api/persistent-agents/:id/files/:name/text": "write",
	"POST /api/persistent-agents/:id/files/:name/version": "write",
	"POST /api/persistent-agents/:id/files/:name/save": "write",
	"PATCH /api/persistent-agents/:id/runtime": "write",
	"POST /api/persistent-agents/:id/runtime/discard-empty-prepared-boundary": "write",
	"POST /api/persistent-agents/:id/schedules": "write",
	"PATCH /api/persistent-agents/:id/schedules/:jobId": "write",
	"DELETE /api/persistent-agents/:id/schedules/:jobId": "write",
	"POST /api/persistent-agents/:id/scheduled-questions/:questionId": "write",
	"POST /api/persistent-agents/:id/schedules/:jobId/run": "write",
	"POST /api/persistent-agents/:id/schedules/:jobId/reminder": "write",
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

	// A room's long jobs: what each does and found, as its chat says it.
	"GET /api/room-jobs": "read",
	"GET /api/persistent-agents/:id/jobs": "read",
	"POST /api/persistent-agents/:id/jobs": "write",
	"POST /api/persistent-agents/:id/jobs/:jobId": "write",
	"DELETE /api/persistent-agents/:id/jobs/:jobId": "write",
	"POST /api/persistent-agents/:id/background-runs/:runId/stop": "write",
	// The room's browser. What it has open can be a file, or a page signed in to, so looking on is room use, as the
	// person's own hand on it, their how-tos and their watches are. A step's picture stands in the chat and is read with
	// it. Turning it on widens what the room can reach, so that stays at the computer.
	"GET /api/persistent-agents/:id/browser": "write",
	"GET /api/persistent-agents/:id/browser/live": "write",
	"GET /api/persistent-agents/:id/browser/receipts/:item": "read",
	"PUT /api/persistent-agents/:id/browser": "local",
	"POST /api/persistent-agents/:id/browser/program": "local",
	"POST /api/persistent-agents/:id/browser/input": "write",
	"POST /api/persistent-agents/:id/browser/open": "write",
	"POST /api/persistent-agents/:id/browser/do": "write",
	// Which addresses in the person's own network a room may open: decided at the computer alone.
	"POST /api/persistent-agents/:id/browser/company": "local",
	"DELETE /api/persistent-agents/:id/browser/company/:item": "local",
	"PUT /api/persistent-agents/:id/browser/how-tos": "write",
	"DELETE /api/persistent-agents/:id/browser/how-tos/:item": "write",
	"POST /api/persistent-agents/:id/browser/watches": "write",
	"PATCH /api/persistent-agents/:id/browser/watches/:item": "write",
	"DELETE /api/persistent-agents/:id/browser/watches/:item": "write",
	// What a room does when a mail comes, as a scheduled task does at its time. The accounts themselves stay on the computer.
	"POST /api/persistent-agents/:id/mail-waits": "write",
	"PATCH /api/persistent-agents/:id/mail-waits/:item": "write",
	"DELETE /api/persistent-agents/:id/mail-waits/:item": "write",
	// What a room does when a file arrives. Which folder is watched, and what is done with a file in it, is said at the computer it is on.
	"POST /api/persistent-agents/:id/folder-waits": "local",
	"PUT /api/persistent-agents/:id/folder-waits/:item": "local",
	"PATCH /api/persistent-agents/:id/folder-waits/:item": "write",
	"DELETE /api/persistent-agents/:id/folder-waits/:item": "write",
	"GET /api/folder-waits/usual": "local",
	"POST /api/folder-waits/look": "local",
	"DELETE /api/persistent-agents/:id/browser/sites/:item": "write",
	"DELETE /api/persistent-agents/:id/browser/receipts": "write",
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
	// The same for the colour inside rooms and the language of the app's own words.
	"PUT /api/settings/room-colours": "write",
	"PUT /api/settings/language": "write",
	"DELETE /api/persistent-agents/:id/threads/:threadId": "write",

	// Rooms: capability-widening settings. Loopback only: a phone must never
	// change a room's tool surface, workspace access, or connector grants.
	"PUT /api/persistent-agents/:id/maintenance-settings": "local",
	// Auto-approving bash removes the per-command consent step entirely, so
	// only the computer's own keyboard may grant it.
	"PUT /api/persistent-agents/:id/bash-settings": "local",
	// The same for every room made from now on.
	"PUT /api/settings/new-rooms": "local",
	// Turning a room's protection off lets its commands reach every file: only the computer's own keyboard may.
	"PUT /api/persistent-agents/:id/protection": "local",
	"PUT /api/persistent-agents/:id/mcp-connectors": "local",
	"PUT /api/persistent-agents/:id/skill-settings": "local",
	"PUT /api/persistent-agents/:id/workspace-default": "local",
	"DELETE /api/persistent-agents/:id/workspace-default": "local",
	// The room's Also allowed list: a phone sees its names, and only the computer changes it.
	"GET /api/persistent-agents/:id/also-allowed": "read",
	"GET /api/persistent-agents/:id/search-asks": "read",
	"PUT /api/persistent-agents/:id/search-asks": "local",
	"GET /api/persistent-agents/:id/picture-asks": "read",
	"PUT /api/persistent-agents/:id/picture-asks": "local",
	"POST /api/persistent-agents/:id/also-allowed/access": "local",
	"POST /api/persistent-agents/:id/also-allowed/remove": "local",
	"POST /api/persistent-agents/:id/also-allowed/restore": "local",
	"POST /api/persistent-agents/:id/scheduled-runs/:runId/allow-sites": "local",
	"DELETE /api/persistent-agents/:id/workspace-policy": "local",
	"POST /api/persistent-agents/:id/workspace/validate": "local",

	// Task artifacts are files too; export writes into the host workspace.
	"GET /api/artifacts/:taskId/*": "write",
	"POST /api/artifacts/:taskId/export": "local",

	// Skills: installing or editing skills widens what rooms can do.
	"GET /api/skills": "read",
	"GET /api/skills/:id": "read",
	"GET /api/skills/featured": "read",
	"POST /api/skills": "local",
	"PUT /api/skills/:id": "local",
	"DELETE /api/skills/:id": "local",
	"POST /api/skills/:id/copy": "local",
	"GET /api/skills/:id/edit": "local",
	"POST /api/skills/:id/edit": "local",
	"DELETE /api/skills/:id/edit": "local",
	"GET /api/skills/:id/versions": "local",
	"GET /api/skills/:id/versions/:version": "local",
	"POST /api/skills/:id/versions/back": "local",
	"POST /api/skills/accept": "local",
	"POST /api/skills/upload": "local",
	"POST /api/skills/repo/candidate": "local",
	"POST /api/skills/repo/import": "local",
	"POST /api/skills/repo/scan": "local",
	"POST /api/skills/updates/check": "local",
	"POST /api/skills/:id/update": "local",
	"PUT /api/skills/:id/auto-update": "local",
	"POST /api/skills/updates/seen": "local",

	// Usage reporting.
	"GET /api/scheduled-tasks": "read",
	"GET /api/scheduled-tasks/past": "read",
	"GET /api/page-watches": "read",
	"GET /api/mail-waits": "read",
	"GET /api/persistent-agents/:id/mail-waits": "read",
	"GET /api/folder-waits": "read",
	"GET /api/persistent-agents/:id/folder-waits": "read",
	"GET /api/usage": "read",
	"GET /api/usage/mine": "read",
	"GET /api/usage/sums": "read",
	// The same numbers as a file to download.
	"GET /api/usage/export.csv": "write",
	"GET /api/usage/limit": "read",
	"GET /api/usage/plans": "read",
	// What may be spent is decided at the computer.
	"PUT /api/usage/limit": "local",
	"PUT /api/usage/hidden": "local",

	// Host-side settings and resources.
	"GET /api/settings/web-search": "read",
	"PUT /api/settings/web-search": "local",
	"GET /api/web-search/searxng/setup": "read",
	"POST /api/web-search/searxng/setup": "local",
	// Voice: models and the speaker's settings are the computer's own; hearing a
	// sentence is a read; the microphone stream is room interaction.
	"GET /api/voice/settings": "read",
	"PUT /api/voice/settings": "local",
	"POST /api/voice/models/:id/download": "local",
	"DELETE /api/voice/models/:id/download": "local",
	"DELETE /api/voice/models/:id": "local",
	"POST /api/voice/tts": "read",
	"GET /ws/voice": "write",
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
	"GET /api/persistent-agents/:id/computer": "local",
	// Where the room's commands run, and a download that fills this computer's disk: only at the computer.
	"POST /api/persistent-agents/:id/computer/linux": "local",
	"POST /api/persistent-agents/:id/folder/open": "local",
	"GET /api/persistent-agents/:id/folder/file": "local",
	"GET /api/persistent-agents/:id/folder/view": "local",
	"GET /api/persistent-agents/:id/folder/place": "local",
	"GET /api/persistent-agents/:id/folder/versions": "local",
	"GET /api/persistent-agents/:id/folder/version": "local",
	"POST /api/persistent-agents/:id/folder/version": "local",
	"GET /api/persistent-agents/:id/folder/text": "local",
	"POST /api/persistent-agents/:id/folder/text": "local",
	"POST /api/persistent-agents/:id/folder/rename": "local",
	"POST /api/persistent-agents/:id/folder/unlock": "local",
	"POST /api/persistent-agents/:id/folder/delete": "local",
	"GET /api/persistent-agents/:id/folder/changes": "local",
	"GET /api/persistent-agents/:id/folder/changes/words": "local",
	"POST /api/persistent-agents/:id/folder/changes": "local",
	"GET /api/persistent-agents/:id/folder/deleted": "local",
	"POST /api/persistent-agents/:id/folder/deleted": "local",
	// A chat file's copy opened in its program: the computer's too.
	"POST /api/persistent-agents/:id/files/:name/open": "local",
	"POST /api/persistent-agents/:id/jobs/:jobId/report": "local",
	// Data profiles are the computer's alone: a switch restarts the server and
	// rotates the auth token, which would sever the remote device's own
	// session mid-handshake, and the listing exposes home-directory names.
	// A copy of every room, to keep or to carry off, and one that comes in: at the computer only.
	"GET /api/copy": "local",
	"GET /api/copy/what": "local",
	"POST /api/copy/save": "local",
	"GET /api/copy/save/:id": "local",
	"POST /api/copy/save/:id/ended": "local",
	"POST /api/copy/in": "local",
	"POST /api/copy/in/:id/bring": "local",
	"DELETE /api/copy/in/:id": "local",
	"GET /api/settings/state-profile": "local",
	"GET /api/settings/state-profile/files": "local",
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
