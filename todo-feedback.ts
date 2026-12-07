import type { ClipCue } from "./tool-scenes.ts";

function record(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** pi-cc-todo adds this to the result of the exact call that committed the change. */
export function todoResultCue(result: unknown): ClipCue | undefined {
	const details = record(record(result)?.details);
	if (!details || details.error !== undefined) return undefined;
	const transition = record(details.piCcTodoTransition);
	if (!transition || transition.version !== 1 || typeof transition.id !== "number" || !Number.isSafeInteger(transition.id)
		|| transition.id <= 0 || typeof transition.batchCompleted !== "boolean") return undefined;
	const { fromStatus, toStatus, batchCompleted } = transition;
	// Only the first card moves for a single task. No guess from older snapshots or inputs.
	if (fromStatus === "pending" && toStatus === "in_progress" && !batchCompleted) {
		return { name: "Kanban", from: 0, through: 3, lastFrameMs: 450 };
	}
	if ((fromStatus === "pending" || fromStatus === "in_progress") && toStatus === "completed") {
		return batchCompleted ? "Kanban" : { name: "Kanban", from: 3, through: 6, lastFrameMs: 450 };
	}
	return undefined;
}
