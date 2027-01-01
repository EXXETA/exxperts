// A rename as every version before 23 December 2026 made it: the new name written over the old one wherever the memory
// said it, in one save of the kind "rename". Import it after the smoke set its temporary home.

import { restoreMemoryFile, type MemoryEditEventRecord } from "../src/memory-entries-store.js";
import { renamePersistentAgent } from "../src/persistent-agent-rename.js";
import { createPersistentAgentInstance } from "../src/persistent-agent-store.js";

export function renameTheOldWay(agentId: string, from: string, to: string): void {
	const instance = createPersistentAgentInstance(agentId);
	restoreMemoryFile(agentId, {
		restoredL1b: instance.readL1b(instance.readAgentJson()!).split(from).join(to),
		snapshotLabel: "rename",
		duringTurn: true,
		eventRecord: (input) => {
			const eventRecordPath = instance.memoryEditEventRecordPath(input.writeId);
			const record: MemoryEditEventRecord = {
				schemaVersion: 1,
				operation: "memory_edit",
				kind: "rename",
				agentId: input.agentId,
				memoryEditId: input.writeId,
				approvedAt: input.now.toISOString(),
				paths: {
					archivedL1bRelPath: instance.rootRelativePath(input.archivedL1bPath),
					updatedL1bRelPath: instance.rootRelativePath(input.updatedL1bPath),
					eventRelPath: instance.rootRelativePath(eventRecordPath),
				},
				budget: {
					budgetTokens: input.budgetAfter.budgetTokens,
					reviewTargetTokensBefore: input.budgetBefore.reviewTargetTokens,
					reviewTargetTokensAfter: input.budgetAfter.reviewTargetTokens,
					overBudgetBefore: input.budgetBefore.overBudget,
					overBudgetAfter: input.budgetAfter.overBudget,
				},
			};
			return { eventRecordPath, record };
		},
	});
	renamePersistentAgent(agentId, to);
}
