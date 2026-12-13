import { fetchJson } from "./api";
import type { PersistentAgentStatus, PersistentAgentCreateRequest, PersistentAgentCreateResponse } from "./types";

function fetchPersistentAgentStatuses(): Promise<PersistentAgentStatus[]> {
	return fetchJson<PersistentAgentStatus[]>("/api/persistent-agents");
}

/** One room's status by its id, for a room no list holds (a linked room, room-additions.ts). */
function fetchPersistentAgentStatus(agentId: string): Promise<PersistentAgentStatus> {
	return fetchJson<PersistentAgentStatus>(`/api/persistent-agents/${encodeURIComponent(agentId)}/status`);
}

function createPersistentAgent(request: PersistentAgentCreateRequest): Promise<PersistentAgentCreateResponse> {
	return fetchJson<PersistentAgentCreateResponse>("/api/persistent-agents", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(request),
	});
}

export { createPersistentAgent, fetchPersistentAgentStatus, fetchPersistentAgentStatuses };
