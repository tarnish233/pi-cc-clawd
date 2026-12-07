import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeClock, findPiInstall, load } from "./helpers.mjs";
const { ClawdAnimation, TOOL_ROTATE_MS } = await load("animation.ts");
const { spriteMetadata, spriteFrameMs } = await load("sprite-catalog.ts");

function setup({ reload = false, motion = true } = {}) {
	const clock = new FakeClock();
	const frames = [];
	const animation = new ClawdAnimation(() => frames.push(animation.getState().clip), clock.schedule, () => 0, { now: () => clock.time });
	animation.setPreferences({ enabled: true, motion });
	animation.start(reload);
	return { animation, clock, frames, clip: () => animation.getState().clip, minis: () => animation.getState().minis };
}

function total(name, through) {
	const metadata = spriteMetadata(name);
	return Array.from({ length: (through ?? metadata.frameCount - 1) + 1 }, (_, i) => spriteFrameMs(metadata, i)).reduce((a, b) => a + b, 0);
}

test("a reload plays Reboot only once after mount; normal startup and paused reload stay still", () => {
	const normal = setup(); assert.equal(normal.clip(), undefined);
	const h = setup({ reload: true }); assert.deepEqual(h.clip(), { name: "Reboot", frame: 0 });
	h.clock.advance(110); const frame = h.clip().frame;
	h.animation.start(true); assert.equal(h.clip().frame, frame);
	h.clock.advance(total("Reboot") - 110); assert.equal(h.clip(), undefined);
	assert.equal(h.animation.getState().activity, "idle"); assert.equal(h.clock.jobs.size, 1);
	const paused = setup({ reload: true, motion: false });
	assert.equal(paused.clip(), undefined); assert.equal(paused.clock.jobs.size, 0);
	paused.animation.setPreferences({ enabled: true, motion: true }); assert.equal(paused.clip(), undefined);
});

test("ordinary reading rotates into the short book-stack scene without needing a tall stage", () => {
	const h = setup(); h.animation.agentStart(); h.animation.toolStart("read", "read", { path: "index.ts" });
	assert.equal(h.clip().name, "Reading");
	h.clock.advance(TOOL_ROTATE_MS + 150);
	assert.equal(h.clip().name, "ReadStack");
});

test("only the real prompt span upgrades Sign to Hourglass and it resumes the latest tool afterward", () => {
	const h = setup(); h.animation.uiPromptStart();
	assert.equal(h.animation.getState().activity, "idle", "unrelated settings dialogs do not put the agent into waiting");
	h.animation.uiPromptEnd();
	h.animation.agentStart(); h.animation.toolStart("ask", "ask_user_question");
	h.clock.advance(1200); assert.equal(h.clip().name, "Sign", "the tool name alone does not imply an open prompt");
	h.animation.uiPromptStart(); assert.equal(h.animation.getState().activity, "waiting");
	assert.equal(h.clip().name, "Sign");
	h.clock.advance(1100); assert.equal(h.clip().name, "Hourglass");
	h.animation.toolStart("read", "read");
	assert.equal(h.clip().name, "Hourglass"); assert.equal(h.minis(), undefined);
	h.animation.setPreferences({ enabled: true, motion: false }); assert.equal(h.clock.jobs.size, 0);
	h.animation.setPreferences({ enabled: true, motion: true }); assert.equal(h.clip().name, "Hourglass");
	h.animation.toolEnd("ask", false); h.animation.uiPromptEnd();
	assert.equal(h.animation.getState().activity, "tools"); assert.equal(h.clip().name, "Reading");
});

test("Pi may deliver a prompt end before its start without leaving Clawd waiting", async () => {
	const { ExtensionRunner } = await load(join(findPiInstall().codingAgent, "dist/core/extensions/runner.js"));
	const h = setup(); h.animation.agentStart(); h.animation.toolStart("ask", "ask_user_question");
	let release;
	const gate = new Promise(resolve => { release = resolve; });
	const order = [];
	const runner = new ExtensionRunner([
		{ path: "prior-async-hook", handlers: new Map([["ui_prompt_start", [() => gate]]]) },
		{ path: "clawd", handlers: new Map([
			["ui_prompt_start", [() => { order.push("start"); h.animation.uiPromptStart(); }]],
			["ui_prompt_end", [() => { order.push("end"); h.animation.uiPromptEnd(); }]],
		]) },
	], {}, process.cwd(), {}, {});
	runner.setUIContext({ select: async () => "yes" }, "tui");
	try {
		assert.equal(await runner.getUIContext().select("Choose", ["yes"]), "yes");
		await new Promise(setImmediate);
		assert.deepEqual(order, ["end"]);
	} finally {
		release();
	}
	await new Promise(setImmediate);
	assert.deepEqual(order, ["end", "start"]);
	h.clock.advance(1500);
	assert.equal(h.animation.getState().activity, "tools");
	assert.equal(h.clip().name, "Sign");
	// A later genuinely open span still takes over and returns normally.
	h.animation.uiPromptStart(); h.clock.advance(1200); assert.equal(h.clip().name, "Hourglass");
	h.animation.uiPromptEnd(); assert.equal(h.clip().name, "Sign");
	h.animation.dispose();
});

test("settling an aborted prompt clears its wait and ignores stale tool ends", () => {
	const h = setup(); h.animation.agentStart(); h.animation.toolStart("ask", "ask_user_question");
	h.animation.uiPromptStart(); h.clock.advance(1200); assert.equal(h.clip().name, "Hourglass");
	h.animation.agentSettled(true); h.animation.uiPromptEnd(); h.animation.toolEnd("ask", false);
	assert.equal(h.animation.getState().activity, "interrupted"); assert.equal(h.clip().name, "Disappointed");
});

test("Codemode delegates to its visible leaves and only real concurrent leaf calls become minis", () => {
	const h = setup(); h.animation.agentStart(); h.animation.toolStart("root", "codemode");
	assert.equal(h.clip().name, "RobotArm");
	h.animation.toolStart("root/1", "codemode", {}, "root");
	h.animation.toolStart("root/1/1", "read", {}, "root/1");
	assert.equal(h.clip().name, "Reading"); assert.equal(h.minis(), undefined);
	h.animation.toolStart("root/2", "bash", { command: "git blame a.ts" }, "root");
	assert.deepEqual(h.minis().map(m => m.name), ["Reading", "GitBlame"]);
	h.animation.toolEnd("root/2", false);
	assert.equal(h.clip().name, "Reading"); assert.equal(h.minis(), undefined);
	h.animation.toolEnd("root/1/1", false);
	assert.equal(h.clip().name, "RobotArm"); assert.equal(h.minis(), undefined);
	h.animation.toolEnd("root/1", false); assert.equal(h.clip().name, "RobotArm");
});

test("a nested save survives successful parent and turn settlement without turning into tool progress", () => {
	const h = setup(); h.animation.agentStart(); h.animation.toolStart("root", "codemode");
	h.animation.toolStart("root/1", "write", { path: "a.ts" }, "root");
	assert.equal(h.clip().name, "Refactor");
	h.clock.advance(100); h.animation.toolEnd("root/1", false, undefined, { ran: true });
	h.animation.toolEnd("root", false); h.animation.agentSettled(false);
	h.clock.advance(1750); assert.equal(h.clip().name, "FileSaved");
	h.clock.advance(1700); assert.equal(h.clip().name, "DancingHappy");
});

test("server startup uses only the unplugged-to-spark span; manual playback shows the complete clip", () => {
	const h = setup(); h.animation.agentStart(); h.animation.toolStart("server", "bash", { command: "npm run dev" });
	const intro = total("CablePlug", 10);
	assert.deepEqual(h.clip(), { name: "CablePlug", frame: 0 });
	h.clock.advance(intro - 1); assert.deepEqual(h.clip(), { name: "CablePlug", frame: 10 });
	h.clock.advance(1); assert.deepEqual(h.clip(), { name: "Desktop", frame: 2 });
	assert(h.frames.filter(frame => frame?.name === "CablePlug").every(frame => frame.frame <= 10));
	h.animation.playClip("CablePlug"); h.clock.advance(intro);
	assert.deepEqual(h.clip(), { name: "CablePlug", frame: 11 });
});

test("a mini server switches to Desktop without ever drawing the green-light frames", () => {
	const h = setup(); h.animation.agentStart(); h.animation.toolStart("read", "read");
	h.animation.toolStart("server", "bash", { command: "docker compose up" });
	const intro = total("CablePlug", 10);
	h.clock.advance(intro - 1); assert.deepEqual(h.minis()[1], { name: "CablePlug", frame: 10 });
	h.clock.advance(1); assert.equal(h.minis()[1].name, "Desktop");
});

test("a held read cannot consume the next server's intro before its first displayed frame", () => {
	const h = setup(); h.animation.agentStart(); h.animation.toolStart("read", "read");
	h.clock.advance(50); h.animation.toolEnd("read", false);
	h.animation.toolStart("server", "bash", { command: "npm run dev" });
	h.clock.advance(1699); assert.equal(h.clip().name, "Reading");
	h.clock.advance(1); assert.deepEqual(h.clip(), { name: "CablePlug", frame: 0 });
	h.clock.advance(total("CablePlug", 10) - 1); assert.deepEqual(h.clip(), { name: "CablePlug", frame: 10 });
	h.clock.advance(1); assert.deepEqual(h.clip(), { name: "Desktop", frame: 2 });
});

test("a server hidden behind two minis starts its safe intro when its slot appears", () => {
	const h = setup(); h.animation.agentStart();
	h.animation.toolStart("read", "read"); h.animation.toolStart("find", "find");
	h.animation.toolStart("server", "bash", { command: "vite preview" });
	h.clock.advance(3000);
	assert.deepEqual(h.minis().map(mini => mini.name), ["Reading", "LookingAround"]);
	h.animation.toolEnd("read", false);
	assert.deepEqual(h.minis()[1], { name: "CablePlug", frame: 0 });
	h.clock.advance(total("CablePlug", 10)); assert.equal(h.minis()[1].name, "Desktop");
});

test("a completed batch waits for a sibling tool and its test badge, then plays once", () => {
	const h = setup(); h.animation.agentStart(); h.animation.toolStart("todo", "todo");
	h.animation.toolStart("test", "bash", { command: "npm test" });
	h.animation.toolEnd("todo", false, undefined, { cue: "Kanban" });
	h.clock.advance(4000); assert.equal(h.clip().name, "TestTubes");
	assert(!h.frames.some(frame => frame?.name === "Kanban"));
	h.animation.toolEnd("test", false, 0); h.animation.agentSettled(false);
	assert.equal(h.clip().name, "TestPassed");
	h.clock.advance(total("TestPassed")); assert.deepEqual(h.clip(), { name: "Kanban", frame: 0 });
	h.clock.advance(total("Kanban")); assert.equal(h.clip().name, "DancingHappy");
	assert.equal(h.frames.filter(frame => frame?.name === "Kanban" && frame.frame === 0).length, 1);
});

test("a deferred batch cue does not leak into the next run after abort", () => {
	const h = setup(); h.animation.agentStart(); h.animation.toolStart("todo", "todo"); h.animation.toolStart("read", "read");
	h.animation.toolEnd("todo", false, undefined, { cue: "Kanban" });
	h.animation.agentSettled(true); h.animation.toolEnd("read", false);
	assert.equal(h.clip().name, "Disappointed");
	h.animation.agentStart(); h.clock.advance(4300); assert.equal(h.clip().name, "LaptopFront");
	assert(!h.frames.some(frame => frame?.name === "Kanban"));
});

test("a completed patch cuts before the crack reappears, even though manual playback retains it", () => {
	const h = setup(); h.animation.agentStart(); h.animation.toolStart("patch", "bash", { command: "git apply test.patch" });
	h.clock.advance(1800); h.animation.toolEnd("patch", false, 0);
	const span = total("PatchCrack", 12);
	h.clock.advance(span - 1); assert.deepEqual(h.clip(), { name: "PatchCrack", frame: 12 });
	h.clock.advance(1); assert.equal(h.clip().name, "LaptopFront");
	h.animation.playClip("PatchCrack"); h.clock.advance(span);
	assert.deepEqual(h.clip(), { name: "PatchCrack", frame: 13 });
});

test("a single completed todo renders only its movement and holds the destination frame", () => {
	const h = setup(); h.animation.agentStart(); h.animation.toolStart("todo", "todo");
	h.clock.advance(1800); h.animation.toolEnd("todo", false, undefined, { cue: { name: "Kanban", from: 3, through: 6, lastFrameMs: 450 } });
	assert.deepEqual(h.clip(), { name: "Kanban", frame: 3 });
	h.clock.advance(390 + 449); assert.deepEqual(h.clip(), { name: "Kanban", frame: 6 });
	h.clock.advance(1); assert.equal(h.clip().name, "LaptopFront");
});
