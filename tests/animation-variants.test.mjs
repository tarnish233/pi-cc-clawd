import test from "node:test";
import assert from "node:assert/strict";
import { FakeClock, load } from "./helpers.mjs";
const { ClawdAnimation, TOOL_ROTATE_MS, SLEEP_MS } = await load("animation.ts");
const { spriteMetadata } = await load("sprite-catalog.ts");

function setup(roll = 0, now) {
	const clock = new FakeClock();
	const animation = new ClawdAnimation(() => {}, clock.schedule, () => roll, { now: () => (now ?? 0) + clock.time });
	animation.start();
	return { animation, clock, clip: () => animation.getState().clip?.name, roll: value => { roll = value; } };
}

test("interchangeable tool openings give every variant an equal bucket", () => {
	for (const [tool, args, choices] of [
		["read", { path: "index.ts" }, ["Reading", "ReadStack", "ReadingGlasses"]],
		["read", { path: "README.md" }, ["ReadStack", "Reading", "ReadingGlasses"]],
		["find", {}, ["LookingAround", "BugHunt", "Detective"]],
		["edit", {}, ["Refactor", "Laptop"]],
		["web_search", {}, ["WifiSearch", "LookingAroundEyesOnly"]],
		["bash", { command: "lldb -- app" }, ["DebugStep", "RubberDuck"]],
		["subagent", { mode: "review" }, ["CodeReview", "ReadingGlasses"]],
		["mcp__example__tool", {}, ["Spark", "WizardSpell"]],
	]) for (let i = 0; i < choices.length; i++) {
		const h = setup((i + 0.5) / choices.length); h.animation.agentStart();
		h.animation.toolStart("tool", tool, args);
		assert.equal(h.clip(), choices[i], `${tool} variant ${i + 1}`);
		h.animation.dispose();
	}
	for (const name of ["Reading", "ReadStack", "ReadingGlasses"]) assert(spriteMetadata(name).height <= 18, name);
});

test("one tool-family draw is reused across repeated calls, parallel minis and the gap", () => {
	const h = setup(0.5); h.animation.agentStart(); h.animation.toolStart("read", "read");
	assert.equal(h.clip(), "ReadStack");
	h.roll(0.99); h.animation.toolStart("find", "find");
	assert.deepEqual(h.animation.getState().minis.map(clip => clip.name), ["ReadStack", "Detective"]);
	h.clock.advance(400);
	assert.deepEqual(h.animation.getState().minis.map(clip => clip.name), ["ReadStack", "Detective"]);
	h.animation.toolEnd("find", false);
	assert.equal(h.animation.getState().minis, undefined); assert.equal(h.clip(), "ReadStack");
	h.animation.toolEnd("read", false); h.animation.toolStart("again", "read");
	assert.equal(h.clip(), "ReadStack");
	h.animation.toolEnd("again", false); h.animation.agentSettled(false); h.animation.agentStart();
	h.animation.toolStart("fresh", "read"); assert.equal(h.clip(), "ReadingGlasses");
	h.animation.dispose();
});

test("a long tool rotates from its sampled opening without redrawing the pool", () => {
	const h = setup(0.99); h.animation.agentStart(); h.animation.toolStart("edit", "edit");
	assert.equal(h.clip(), "Laptop"); h.roll(0);
	h.clock.advance(TOOL_ROTATE_MS - 300); assert.equal(h.clip(), "Laptop");
	h.clock.advance(900); assert.equal(h.clip(), "Refactor");
	h.clock.advance(TOOL_ROTATE_MS + 200); assert.equal(h.clip(), "Laptop");
	h.animation.dispose();
});

test("reasoning and speech each remember their own selected variant for the run", () => {
	const h = setup(0.99); h.animation.agentStart();
	assert.equal(h.clip(), "Desktop");
	h.animation.setWorkingPhase("thinking"); h.clock.advance(2100);
	assert.equal(h.clip(), "Thinking");
	h.animation.setWorkingPhase("speaking"); h.clock.advance(2100);
	assert.equal(h.clip(), "ChatWindow");
	h.roll(0);
	h.animation.setWorkingPhase("thinking"); h.clock.advance(2100);
	assert.equal(h.clip(), "Thinking");
	h.animation.setWorkingPhase("speaking"); h.clock.advance(2100);
	assert.equal(h.clip(), "ChatWindow");
	h.animation.finishWorkingPhase("speaking"); h.clock.advance(2100);
	assert.equal(h.clip(), "Desktop");
	h.animation.agentSettled(false); h.animation.agentStart();
	h.animation.setWorkingPhase("thinking"); h.clock.advance(2100);
	assert.equal(h.clip(), "DevThinking");
	h.animation.dispose();
});

test("ordinary celebrations have variants, but confirmed test feedback takes precedence", () => {
	for (const [roll, code, badge, celebration] of [
		[0, 0, "TestPassed", "DancingHappy"], [0.5, 1, "TestFailed", "Hula"], [0.99, 0, "TestPassed", "Excited"],
	]) {
		const h = setup(roll); h.animation.agentStart();
		h.animation.toolStart("test", "bash", { command: "npm test" });
		assert.equal(h.clip(), "TestTubes", "an in-progress test does not show success or failure");
		h.clock.advance(1800); h.animation.toolEnd("test", code !== 0, code);
		assert.equal(h.clip(), badge);
		h.animation.agentSettled(false); h.roll(0.99 - roll);
		assert.equal(h.clip(), badge);
		h.clock.advance(880); assert.equal(h.clip(), celebration);
		h.animation.dispose();
	}
});

test("selected sleeping animation loops unchanged until a wake event", () => {
	const noon = new Date(2026, 0, 1, 12).getTime();
	const h = setup(0.99, noon); h.clock.advance(SLEEP_MS + 20_000);
	assert.equal(h.animation.getState().activity, "sleeping"); assert.equal(h.clip(), "TuckedInBed");
	h.roll(0); h.clock.advance(20_000); assert.equal(h.clip(), "TuckedInBed");
	h.animation.agentStart(); assert.equal(h.clip(), "LaptopFront");
	h.animation.dispose();
});

test("explicit prompts, deployment, Git merge and unknown tools retain the fixed opening", () => {
	for (const [tool, args, expected] of [
		["ask_user_question", {}, "Sign"], ["todo", { action: "update" }, "TodoChecklist"],
		["bash", { command: "npm run deploy" }, "DeployRocket"], ["bash", { command: "git merge main" }, "GitMerge"],
		["bash", { command: "echo hello" }, "Running"], ["unknown", {}, "CrabWalking"],
	]) {
		const h = setup(0.99); h.animation.agentStart(); h.animation.toolStart("tool", tool, args);
		assert.equal(h.clip(), expected, tool); h.animation.dispose();
	}
});
