import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";
const { todoResultCue } = await load("todo-feedback.ts");

const startCue = { name: "Kanban", from: 0, through: 3, lastFrameMs: 450 };
const doneCue = { name: "Kanban", from: 3, through: 6, lastFrameMs: 450 };
const signal = (fromStatus, toStatus, batchCompleted = false) => ({ version: 1, id: 1, fromStatus, toStatus, batchCompleted });
const result = transition => ({ details: { piCcTodoTransition: transition } });

test("only the exact changed task status selects a slice; completed batches get the full scene", () => {
	assert.deepEqual(todoResultCue(result(signal("pending", "in_progress"))), startCue);
	assert.deepEqual(todoResultCue(result(signal("in_progress", "completed"))), doneCue);
	assert.deepEqual(todoResultCue(result(signal("pending", "completed"))), doneCue);
	assert.equal(todoResultCue(result(signal("in_progress", "completed", true))), "Kanban");
});

test("legacy, failed, unchanged or malformed results are never guessed from a snapshot", () => {
	for (const bad of [
		undefined, { details: { action: "update", params: { id: 1, status: "completed" }, tasks: [{ id: 1, status: "completed" }], nextId: 2 } },
		{ details: { ...result(signal("pending", "completed", true)).details, error: "rejected" } },
		result(signal("in_progress", "in_progress")), result(signal("deleted", "completed", true)), result(signal("pending", "in_progress", true)),
		result({ ...signal("pending", "completed", true), version: 2 }), result({ ...signal("pending", "completed", true), id: 0 }),
		result({ ...signal("pending", "completed", true), batchCompleted: "yes" }),
	]) assert.equal(todoResultCue(bad), undefined);
});
