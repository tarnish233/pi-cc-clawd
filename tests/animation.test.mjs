import test from "node:test";
import assert from "node:assert/strict";
import { FakeClock, load } from "./helpers.mjs";
const { ClawdAnimation, TOOL_ROTATE_MS } = await load("animation.ts");
const { FOOTER_SPRITE_NAMES, SPRITE_NAMES, isFooterSprite, spriteMetadata } = await load("sprite-catalog.ts");
const { shellGroup, toolScene } = await load("tool-scenes.ts");

function setup(random = () => 0, options = {}) {
	const clock = new FakeClock();
	let changes = 0;
	const animation = new ClawdAnimation(() => changes++, clock.schedule, random, { now: () => clock.time, ...options });
	return { clock, animation, get changes() { return changes; } };
}

test("no resources in constructor; start is idempotent", () => {
	const { clock, animation } = setup();
	assert.equal(clock.jobs.size, 0);
	animation.start(); animation.start();
	assert.equal(clock.jobs.size, 1);
	animation.dispose(); assert.equal(clock.jobs.size, 0);
});

test("blinks run on their own 4-7 second clock", () => {
	const h = setup(); h.animation.start();
	h.clock.advance(3999);
	assert.equal(h.animation.getState().pose, "standing"); assert.equal(h.changes, 0);
	h.clock.advance(1); assert.equal(h.animation.getState().pose, "blink");
	assert.equal(h.clock.jobs.size, 1);
	h.clock.advance(159); assert.equal(h.animation.getState().pose, "blink");
	h.clock.advance(1); assert.equal(h.animation.getState().pose, "standing");
	assert.equal(h.changes, 2); assert.equal(h.clock.jobs.size, 1);
	h.animation.dispose();
});

for (const [choice,pose] of [[0,"look-left"],[0.075,"look-right"]]) {
	test("occasional " + pose + " has a short fixed hold", () => {
		// wake (2), the 4 s blink's next-blink draw (1), the act delay (1), then the pick (1)
		const values = [0,0,0,0,choice]; const h = setup(() => values.shift() ?? 0);
		h.animation.start(); h.clock.advance(6000);
		assert.equal(h.animation.getState().pose, pose);
		h.clock.advance(650); assert.equal(h.animation.getState().pose, "standing");
		assert.equal(h.clock.jobs.size, 1); h.animation.dispose();
	});
}

test("pause mid-blink restores standing and cancels all autonomous timers", () => {
	const h = setup(); h.animation.start(); h.animation.blink();
	h.animation.setPreferences({ enabled:true, motion:false });
	assert.equal(h.animation.getState().pose, "standing"); assert.equal(h.clock.jobs.size, 0);
	const changes = h.changes; h.clock.advance(20000); assert.equal(h.changes, changes);
});

test("a manual blink while paused finishes without starting autonomous motion", () => {
	const h = setup(); h.animation.setPreferences({enabled:true,motion:false}); h.animation.start();
	assert.equal(h.clock.jobs.size, 0); h.animation.blink(); assert.equal(h.clock.jobs.size, 1);
	h.clock.advance(160); assert.equal(h.animation.getState().pose, "standing");
	assert.equal(h.animation.getState().motion, false); assert.equal(h.clock.jobs.size, 0);
});

test("hidden mascot has no timer; re-enabling starts only one", () => {
	const h = setup(); h.animation.start();
	h.animation.setPreferences({ enabled:false, motion:true }); h.animation.blink();
	assert.equal(h.clock.jobs.size, 0); assert.equal(h.animation.getState().enabled, false);
	h.animation.setPreferences({ enabled:true, motion:true }); assert.equal(h.clock.jobs.size, 1);
	h.animation.dispose();
});

test("unchanged preferences don't reset the blink clock", () => {
	const h = setup(); h.animation.start(); h.clock.advance(3999);
	h.animation.setPreferences({ enabled:true, motion:true }); h.clock.advance(1);
	assert.equal(h.animation.getState().pose, "blink"); h.animation.dispose();
});

test("cancelled callbacks cannot reschedule after pause or shutdown", () => {
	for (const stop of [a => a.setPreferences({enabled:true,motion:false}), a => a.dispose()]) {
		const h = setup(); h.animation.start(); const callback = [...h.clock.jobs.values()][0].callback;
		stop(h.animation); const changes = h.changes; callback();
		assert.equal(h.clock.jobs.size, 0); assert.equal(h.changes, changes);
	}
});

test("disposed animation cannot be restarted or manually animated", () => {
	const h = setup(); h.animation.start(); h.animation.dispose(); h.animation.dispose();
	h.animation.start(); h.animation.blink(); h.animation.setPreferences({enabled:true,motion:true});
	assert.equal(h.clock.jobs.size, 0); assert.equal(h.animation.getState().enabled, false);
});

test("agent work loops Clawd 400's front laptop instead of scheduling idle motions", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	assert.deepEqual(h.animation.getState().clip, { name:"LaptopFront", frame:0 });
	assert.equal(h.animation.getState().activity, "working");
	h.clock.advance(100); assert.deepEqual(h.animation.getState().clip, { name:"LaptopFront", frame:1 });
	assert.equal(h.clock.jobs.size, 1);
	h.animation.agentSettled(false);
	assert.deepEqual(h.animation.getState().clip, { name:"JumpingHappy", frame:0 });
	h.clock.advance(1800);assert.equal(h.animation.getState().activity, "idle");
	assert.equal(h.animation.getState().clip, undefined);assert.equal(h.clock.jobs.size, 1);
	h.animation.dispose();
});

test("work picks either desk with equal odds once per Agent run", () => {
	let roll = 0.5;
	const h = setup(() => roll); h.animation.start(); h.animation.agentStart();
	assert.deepEqual(h.animation.getState().clip, { name: "Desktop", frame: 2 });
	roll = 0;
	h.animation.toolStart("r", "Read");
	assert.equal(h.animation.getState().clip.name, "Reading", "Desktop in a model phase yields to a tool immediately");
	h.animation.toolEnd("r", false); h.clock.advance(1800);
	assert.equal(h.animation.getState().clip.name, "Desktop");
	h.animation.setWorkingPhase("speaking"); h.clock.advance(1900);
	assert.equal(h.animation.getState().clip.name, "Talking");
	h.animation.finishWorkingPhase("speaking"); h.clock.advance(1900);
	assert.equal(h.animation.getState().clip.name, "Desktop");
	h.animation.setPreferences({ enabled: true, motion: false });
	h.animation.setPreferences({ enabled: true, motion: true });
	assert.deepEqual(h.animation.getState().clip, { name: "Desktop", frame: 2 });
	roll = 0.499999;
	h.animation.agentSettled(false); h.animation.agentStart();
	assert.deepEqual(h.animation.getState().clip, { name: "LaptopFront", frame: 0 });
	h.animation.dispose();
});

test("parallel tools share CrabWalking and return to the laptop only after the last one", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("a");assert.deepEqual(h.animation.getState().clip,{name:"CrabWalking",frame:0});
	h.clock.advance(84);const frame=h.animation.getState().clip.frame;
	h.animation.toolStart("b");assert.equal(h.animation.getState().clip.frame,frame);
	h.animation.toolEnd("a",false);assert.equal(h.animation.getState().activity,"tools");assert.equal(h.animation.getState().clip.frame,frame);
	h.animation.toolEnd("b",false);
	assert.equal(h.animation.getState().clip.name,"CrabWalking");
	h.clock.advance(17 * 84);
	assert.equal(h.animation.getState().clip.name,"CrabWalking");
	h.clock.advance(2 * 84);
	assert.deepEqual(h.animation.getState().clip,{name:"LaptopFront",frame:0});
	h.animation.dispose();
});

test("compaction and errors use one-shot or looping clips with deterministic recovery", () => {
	const h=setup();h.animation.start();h.animation.compactStart();
	assert.deepEqual(h.animation.getState().clip,{name:"PackingContext",frame:0});
	h.animation.compactFailed(false);assert.deepEqual(h.animation.getState().clip,{name:"Facepalm",frame:0});
	h.clock.advance(3000);assert.equal(h.animation.getState().activity,"idle");assert.equal(h.animation.getState().clip,undefined);
	h.animation.agentStart();h.animation.compactStart();h.animation.compactEnd(true);
	assert.deepEqual(h.animation.getState().clip,{name:"LaptopFront",frame:0});h.animation.dispose();
});

test("pause suppresses autonomous state clips and resume restores the latest agent state", () => {
	const h=setup();h.animation.start();h.animation.agentStart();
	h.animation.setPreferences({enabled:true,motion:false});assert.equal(h.animation.getState().clip,undefined);assert.equal(h.clock.jobs.size,0);
	h.animation.toolStart("a");assert.equal(h.animation.getState().activity,"tools");assert.equal(h.clock.jobs.size,0);
	h.animation.setPreferences({enabled:true,motion:true});assert.deepEqual(h.animation.getState().clip,{name:"CrabWalking",frame:0});
	h.animation.dispose();
});

test("a failed turn is never converted into a success dance by final settlement", () => {
	const h=setup();h.animation.start();h.animation.agentStart();h.animation.turnError();
	h.clock.advance(84);const frame=h.animation.getState().clip.frame;
	h.animation.agentSettled(false);assert.equal(h.animation.getState().activity,"error");
	assert.deepEqual(h.animation.getState().clip,{name:"Facepalm",frame}); // do not restart or celebrate
	h.clock.advance(3000);assert.equal(h.animation.getState().activity,"idle");assert.equal(h.animation.getState().clip,undefined);
	h.animation.compactStart();h.animation.compactEnd(false);assert.equal(h.animation.getState().activity,"success"); // failed was consumed once
	h.animation.agentStart();h.animation.agentSettled(false);assert.equal(h.animation.getState().activity,"success");
	h.animation.dispose();
});

test("threshold compaction during an active run returns to work, not idle or success", () => {
	const h=setup();h.animation.start();h.animation.agentStart();h.animation.compactStart();h.animation.compactEnd(false);
	assert.equal(h.animation.getState().activity,"working");assert.deepEqual(h.animation.getState().clip,{name:"LaptopFront",frame:0});
	h.clock.advance(3400);assert.equal(h.animation.getState().activity,"working");assert.equal(h.animation.getState().clip.name,"LaptopFront");
	h.animation.dispose();
});

test("a same-named manual clip cannot suppress or duplicate a real error transition", () => {
	const h=setup();h.animation.start();h.animation.agentStart();h.animation.turnError();
	h.animation.playClip("Facepalm");h.clock.advance(84);assert.equal(h.animation.getState().clip.frame,1);
	h.animation.agentSettled(false);assert.deepEqual(h.animation.getState().clip,{name:"Facepalm",frame:0});
	h.clock.advance(3000);assert.equal(h.animation.getState().activity,"idle");assert.equal(h.animation.getState().clip,undefined);
	h.animation.dispose();
});

test("manual official clips play any canvas and do not resume motion while paused", () => {
	const h=setup();h.animation.setPreferences({enabled:true,motion:false});h.animation.start();
	assert.equal(h.animation.playClip("Hula"),true);assert.deepEqual(h.animation.getState().clip,{name:"Hula",frame:0});
	assert.equal(h.animation.playClip("Waving"),true);assert.deepEqual(h.animation.getState().clip,{name:"Waving",frame:0});
	h.clock.advance(4600);assert.equal(h.animation.getState().clip,undefined);assert.equal(h.clock.jobs.size,0);
	h.animation.dispose();
});

test("each tool family picks a clip based on its identity and structured mode", () => {
	const cases = [
		["Read", "Reading"], ["Read", "ReadStack", { path: "guide/README.md" }], ["Grep", "LookingAround"], ["Find", "LookingAround"],
		["Edit", "Refactor"], ["Write", "Refactor"],
		["Bash", "Running"], ["WebSearch", "WifiSearch"], ["fetch_content", "WifiSearch"],
		["Agent", "PairProgram"], ["subagent", "CodeReview", { mode: "review" }],
		["subagent", "PairProgram", { mode: "simplify" }], ["code_review", "CodeReview"],
		["AskUserQuestion", "Sign"], ["TodoWrite", "TodoChecklist"], ["todo", "TodoChecklist"],
		["mcp__custom__tool", "Spark"], ["some_unknown_tool", "CrabWalking"],
	];
	for (const [tool, clip, args] of cases) {
		const h = setup(); h.animation.start(); h.animation.agentStart();
		h.animation.toolStart("t", tool, args);
		assert.deepEqual(h.animation.getState().clip, { name: clip, frame: 0 }, `${tool} must run ${clip}`);
		h.animation.dispose();
	}
});

test("shell scenes follow recognized leading commands, not unrelated arguments", () => {
	const cases = [
		["git commit -m ship", "git", "GitGraph"],
		["git push origin main", "git", "GitGraph"],
		["git status --short", "git", "GitGraph"],
		["git -C 'working tree' blame lib.ts", "blame", "GitBlame"],
		["git -C 'working tree' merge main", "merge", "GitMerge"],
		["git merge-tree main fix", "git", "GitGraph"],
		["npm install zod", "install", "Unpacking"],
		["uv add httpx", "install", "Unpacking"],
		["cargo install ripgrep", "install", "Unpacking"],
		["npm run dev", "server", "CablePlug"],
		["uvicorn app:api", "server", "CablePlug"],
		["docker compose logs -f", "logs", "LogScroll"],
		["tail -f app.log", "logs", "LogScroll"],
		["npm run build", "check", "WrenchGear"], ["vite build", "check", "WrenchGear"],
		["pytest -q", "test", "TestTubes"],
		["CI=1 LABEL='test run' pnpm exec vitest run", "test", "TestTubes"],
		["node --test", "test", "TestTubes"],
		["tsc --noEmit", "check", "WrenchGear"],
		["python3 -m pdb main.py", "debug", "DebugStep"],
		["pnpm run deploy:staging", "deploy", "DeployRocket"],
		["cd 'web app' && CI=1 pnpm run build", "check", "WrenchGear"],
		["rg TODO src", "shell", "Running"],
		["echo 'git merge main'", "shell", "Running"],
		["printf '%s' 'npm run deploy'", "shell", "Running"],
		["true && npm run deploy", "shell", "Running"],
		["git\nmerge main", "git", "GitGraph"],
	];
	for (const [command, group, clip] of cases) {
		assert.equal(shellGroup(command), group, command);
		const h = setup(); h.animation.start(); h.animation.agentStart();
		h.animation.toolStart("t", "Bash", { command });
		assert.deepEqual(h.animation.getState().clip, { name: clip, frame: 0 }, command);
		h.animation.dispose();
	}
	assert.equal(toolScene("Bash").group, "shell", "a command is optional");
	assert.equal(toolScene("Read", { command: "git status" }).group, "read", "only shell tools read the command");
	assert.equal(toolScene("PowerShell", { cmd: "git merge main" }).group, "merge", "cmd is also accepted");
});

test("a long build changes scene every fifteen seconds without showing a fake progress bar", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("t", "Bash", { command: "npm run build" });
	assert.equal(h.animation.getState().clip.name, "WrenchGear");
	h.clock.advance(TOOL_ROTATE_MS - 1000);
	assert.equal(h.animation.getState().clip.name, "WrenchGear");
	h.clock.advance(2000);
	assert.equal(h.animation.getState().clip.name, "Running");
	h.clock.advance(TOOL_ROTATE_MS);
	assert.equal(h.animation.getState().clip.name, "WrenchGear");
	h.animation.toolEnd("t", false);
	h.clock.advance(30 * 84);
	assert.equal(h.animation.getState().clip.name, "LaptopFront");
	h.animation.dispose();
});

test("the todo tool stays with its checklist no matter how long it runs", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("t", "TodoWrite");
	assert.equal(h.animation.getState().clip.name, "TodoChecklist");
	h.clock.advance(TOOL_ROTATE_MS * 2);
	assert.equal(h.animation.getState().clip.name, "TodoChecklist");
	h.animation.dispose();
});

test("thanks gets a happy squint instead of the steer hop", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.userInput("谢谢，太好用了");
	assert.deepEqual(h.animation.getState().clip, { name: "Excited", frame: 0 });
	h.clock.advance(23 * 84);
	assert.equal(h.animation.getState().clip.name, "LaptopFront");
	h.animation.userInput("not yet, please also fix the tests");
	assert.equal(h.animation.getState().clip.name, "Jumping");
	h.animation.dispose();
});

test("praise typed while idle opens the next turn with a happy squint", () => {
	const h = setup(); h.animation.start();
	h.animation.userInput("thanks!");
	assert.equal(h.animation.getState().clip, undefined);
	h.animation.agentStart();
	assert.deepEqual(h.animation.getState().clip, { name: "Excited", frame: 0 });
	h.clock.advance(23 * 84);
	assert.equal(h.animation.getState().activity, "working");
	assert.equal(h.animation.getState().clip.name, "LaptopFront");
	h.animation.dispose();
});

test("real thinking and streaming text select separate clips, then return to the laptop", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.setWorkingPhase("thinking");
	h.clock.advance(1699);
	assert.equal(h.animation.getState().clip.name, "LaptopFront", "the laptop keeps its minimum hold");
	h.clock.advance(1);
	assert.deepEqual(h.animation.getState().clip, { name: "DevThinking", frame: 0 });
	h.animation.setWorkingPhase("speaking");
	h.animation.finishWorkingPhase("thinking"); // A late end marker must not cancel speech.
	h.clock.advance(1800);
	assert.equal(h.animation.getState().clip.name, "Talking");
	assert.equal(h.animation.getState().activity, "working");
	h.animation.finishWorkingPhase("speaking");
	h.clock.advance(1900);
	assert.equal(h.animation.getState().clip.name, "LaptopFront");
	h.animation.dispose();
});

test("a brief thinking block does not interrupt or restart the visible laptop loop", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.clock.advance(500); h.animation.setWorkingPhase("thinking");
	h.clock.advance(300); h.animation.finishWorkingPhase("thinking");
	h.clock.advance(1000);
	assert.deepEqual(h.animation.getState().clip, { name: "LaptopFront", frame: 2 });
	h.animation.dispose();
});

test("the current model phase is restored after a pause", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.setPreferences({ enabled: true, motion: false });
	h.animation.setWorkingPhase("thinking"); assert.equal(h.clock.jobs.size, 0);
	h.animation.setPreferences({ enabled: true, motion: true });
	assert.deepEqual(h.animation.getState().clip, { name: "DevThinking", frame: 0 });
	h.animation.dispose();
});

test("streaming updates never take over a running tool or carry over after it", () => {
	const h = setup(); h.animation.start();
	h.animation.setWorkingPhase("speaking"); // idle
	assert.equal(h.animation.getState().clip, undefined);
	h.animation.agentStart(); h.animation.setWorkingPhase("thinking"); h.clock.advance(1700);
	h.animation.toolStart("t", "Read");
	h.animation.setWorkingPhase("thinking");
	h.animation.setWorkingPhase("speaking");
	assert.equal(h.animation.getState().clip.name, "Reading");
	h.animation.toolEnd("t", false);
	h.clock.advance(30 * 84);
	assert.equal(h.animation.getState().clip.name, "LaptopFront");
	h.animation.dispose();
});

test("parallel tools become two mini Clawds with independent frames", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("a", "Read");
	assert.equal(h.animation.getState().minis, undefined, "one tool keeps the full glyph");
	h.animation.toolStart("b", "Bash", { command: "git push" });
	const minis = h.animation.getState().minis;
	assert.equal(minis.length, 2);
	assert.deepEqual(minis.map(mini => mini.name), ["Reading", "GitGraph"]);
	assert.deepEqual(minis.map(mini => mini.frame), [0, 5], "the slot offset desynchronises the pair");
	h.clock.advance(375);
	assert.deepEqual(h.animation.getState().minis.map(mini => mini.frame), [3, 8]);
	h.animation.toolEnd("a", false);
	assert.equal(h.animation.getState().minis, undefined);
	assert.equal(h.animation.getState().activity, "tools");
	h.animation.dispose();
});

test("a paused mascot shows one still Clawd instead of ticking minis", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("a", "Read"); h.animation.toolStart("b", "Bash");
	assert.equal(h.animation.getState().minis.length, 2);
	h.animation.setPreferences({ enabled: true, motion: false });
	assert.equal(h.animation.getState().minis, undefined);
	assert.equal(h.clock.jobs.size, 0);
	h.animation.dispose();
});

test("a tool clip is held before the next tool family replaces it", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("a", "Read");
	assert.equal(h.animation.getState().clip.name, "Reading");
	h.clock.advance(2 * 84);
	h.animation.toolStart("b", "Bash");
	assert.equal(h.animation.getState().clip.name, "Reading");
	h.clock.advance(10 * 84);
	assert.equal(h.animation.getState().clip.name, "Reading");
	h.clock.advance(10 * 84);
	assert.equal(h.animation.getState().clip.name, "Running");
	h.animation.dispose();
});

test("a millisecond read is held for about 1.66s, not 20 of its slower 8fps frames", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("a", "Read"); h.clock.advance(1);
	h.animation.toolEnd("a", false);
	h.clock.advance(1698);
	assert.equal(h.animation.getState().clip.name, "Reading");
	h.clock.advance(51);
	assert.deepEqual(h.animation.getState().clip, { name: "LaptopFront", frame: 0 });
	assert.equal(h.animation.getState().activity, "working");
	h.animation.dispose();
});

test("a tool that already had its hold returns after the one-third second gap", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("a", "Grep"); h.clock.advance(24 * 84);
	assert.equal(h.animation.getState().clip.name, "LookingAround");
	h.animation.toolEnd("a", false);
	assert.equal(h.animation.getState().clip.name, "LookingAround");
	h.clock.advance(3 * 84);
	assert.equal(h.animation.getState().clip.name, "LookingAround");
	h.clock.advance(2 * 84);
	assert.deepEqual(h.animation.getState().clip, { name: "LaptopFront", frame: 0 });
	h.animation.dispose();
});

test("a model update during the gap changes what follows, not when the tool disappears", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("a", "Grep"); h.clock.advance(2016);
	h.animation.toolEnd("a", false); h.animation.setWorkingPhase("thinking");
	h.clock.advance(250); assert.equal(h.animation.getState().clip.name, "LookingAround");
	h.clock.advance(180); assert.equal(h.animation.getState().clip.name, "DevThinking");
	h.animation.dispose();
});

test("Desktop played by a service still keeps its tool gap even if the run picked Desktop too", () => {
	const h = setup(() => 0.5); h.animation.start(); h.animation.agentStart();
	assert.equal(h.animation.getState().clip.name, "Desktop");
	h.animation.toolStart("s", "bash", { command: "npm run dev" });
	assert.equal(h.animation.getState().clip.name, "CablePlug");
	h.clock.advance(3000);
	assert.equal(h.animation.getState().clip.name, "Desktop");
	h.animation.toolEnd("s", false); h.animation.setWorkingPhase("speaking");
	h.clock.advance(332);
	assert.equal(h.animation.getState().clip.name, "Desktop", "the service's gap is not a model-phase transition");
	h.clock.advance(100);
	assert.equal(h.animation.getState().clip.name, "ChatWindow", "the sampled speech scene starts after the gap");
	h.animation.dispose();
});

test("a same-family tool during the gap continues the clip instead of restarting it", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("a", "Grep"); h.clock.advance(10 * 84);
	const frame = h.animation.getState().clip.frame;
	h.animation.toolEnd("a", false);
	h.animation.toolStart("b", "Find");
	assert.deepEqual(h.animation.getState().clip, { name: "LookingAround", frame });
	h.clock.advance(84);
	assert.equal(h.animation.getState().clip.frame, frame + 1);
	h.animation.dispose();
});

test("an aborted turn plays Disappointed instead of dancing or vanishing", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.agentSettled(true);
	assert.equal(h.animation.getState().activity, "interrupted");
	assert.deepEqual(h.animation.getState().clip, { name: "Disappointed", frame: 0 });
	h.clock.advance(44 * 84);
	assert.equal(h.animation.getState().activity, "idle");
	assert.equal(h.animation.getState().clip, undefined);
	assert.equal(h.clock.jobs.size, 1);
	h.animation.dispose();
});

test("a busy turn ends with the confetti scene instead of the usual dance", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	for (let i = 0; i < 12; i++) {
		h.animation.toolStart(`t${i}`, "Read");
		h.animation.toolEnd(`t${i}`, false);
	}
	h.animation.agentSettled(false);
	assert.equal(h.animation.getState().activity, "success");
	h.clock.advance(1800);
	assert.equal(h.animation.getState().clip.name, "Confetti");
	h.animation.dispose();
});

test("petting works while autonomous motion is paused", () => {
	const h = setup(); h.animation.setPreferences({ enabled: true, motion: false }); h.animation.start();
	assert.equal(h.clock.jobs.size, 0);
	assert.equal(h.animation.pet(), true);
	assert.equal(h.animation.getState().clip.name, "Excited");
	h.clock.advance(10_000);
	assert.equal(h.animation.getState().clip, undefined);
	assert.equal(h.clock.jobs.size, 0);
	assert.equal(h.animation.getState().motion, false);
	h.animation.dispose();
});

test("crowded context gives one dizzy reaction when idle", () => {
	const h = setup(() => 0, { contextPercent: () => 90 });
	h.animation.start();
	assert.deepEqual(h.animation.getState().clip, { name: "Dizzy", frame: 0 });
	assert.equal(h.clock.jobs.size, 1);
	h.clock.advance(5000);
	assert.equal(h.clock.jobs.size >= 1, true); // Dizzy ended and the idle timer took over
	h.animation.dispose();
});

test("ten quiet minutes end in the slow sleep loop, and an event wakes it", () => {
	const clock = new FakeClock();
	const noon = new Date(2026, 0, 1, 12, 0, 0).getTime();
	let changes = 0;
	const animation = new ClawdAnimation(() => changes++, clock.schedule, () => 0, { now: () => noon + clock.time });
	animation.start();
	clock.advance(10 * 60_000 + 20_000);
	assert.equal(animation.getState().activity, "sleeping");
	assert.equal(animation.getState().clip.name, "Sleeping");
	animation.toolStart("a", "Read");
	assert.equal(animation.getState().activity, "tools");
	assert.equal(animation.getState().clip.name, "Reading");
	animation.dispose();
});

test("a steer prompt hops only while a turn is streaming", () => {
	const h = setup(); h.animation.start();
	h.animation.userInput("hello"); // idle: agent_start follows, so no lost hop
	assert.equal(h.animation.getState().clip, undefined);
	h.animation.agentStart();
	h.animation.userInput("/clawd"); // commands are not prompts
	assert.deepEqual(h.animation.getState().clip, { name: "LaptopFront", frame: 0 });
	h.animation.userInput("steer this");
	assert.deepEqual(h.animation.getState().clip, { name: "Jumping", frame: 0 });
	h.clock.advance(21 * 84);
	assert.equal(h.animation.getState().activity, "working");
	assert.equal(h.animation.getState().clip.name, "LaptopFront");
	h.animation.dispose();
});

test("a two-minute turn gets tired and sways from either desk", () => {
	for (const [roll, desk] of [[0, "LaptopFront"], [0.5, "Desktop"]]) {
		const h = setup(() => roll); h.animation.start(); h.animation.agentStart();
		assert.equal(h.animation.getState().clip.name, desk);
		h.clock.advance(120_000 + 84);
		assert.equal(h.animation.getState().activity, "working");
		assert.equal(h.animation.getState().clip.name, "Swaying");
		h.animation.dispose();
	}
});

test("pausing or hiding during a tool keeps it still when the tool ends", () => {
	for (const preferences of [{ enabled: true, motion: false }, { enabled: false, motion: true }]) {
		const h = setup(); h.animation.start(); h.animation.agentStart(); h.animation.toolStart("a", "Read");
		h.animation.setPreferences(preferences);
		assert.equal(h.clock.jobs.size, 0);
		h.animation.toolEnd("a", false);
		assert.equal(h.animation.getState().clip, undefined);
		assert.equal(h.clock.jobs.size, 0);
		const changes = h.changes;
		h.clock.advance(60_000);
		assert.equal(h.changes, changes); // no hidden 12 fps loop
		h.animation.dispose();
	}
});

test("a crowded crossing waits while paused and plays after resume", () => {
	const h = setup(() => 0, { contextPercent: () => 90 });
	h.animation.setPreferences({ enabled: true, motion: false });
	h.animation.start();
	assert.equal(h.animation.getState().clip, undefined);
	h.clock.advance(5000);
	assert.equal(h.animation.getState().clip, undefined);
	h.animation.setPreferences({ enabled: true, motion: true });
	assert.equal(h.animation.getState().clip.name, "Dizzy");
	h.animation.dispose();
});

test("unknown tool names never fall through to Object.prototype", () => {
	for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty", "some_unknown_tool"]) {
		const h = setup(); h.animation.start(); h.animation.agentStart();
		h.animation.toolStart("t", name);
		assert.equal(h.animation.getState().clip.name, "CrabWalking", `${name} must use the fallback`);
		h.animation.dispose();
	}
});

test("a manual blink wakes the sleeping mascot", () => {
	const clock = new FakeClock();
	const noon = new Date(2026, 0, 1, 12, 0, 0).getTime();
	const animation = new ClawdAnimation(() => {}, clock.schedule, () => 0, { now: () => noon + clock.time });
	animation.start();
	clock.advance(10 * 60_000 + 20_000);
	assert.equal(animation.getState().activity, "sleeping");
	animation.blink();
	assert.equal(animation.getState().activity, "idle");
	assert.equal(animation.getState().pose, "blink");
	clock.advance(160);
	assert.equal(animation.getState().pose, "standing");
	assert.equal(animation.getState().activity, "idle");
	animation.dispose();
});

test("a quick final tool keeps its hold before the success dance", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("a", "Grep");
	h.clock.advance(2 * 84);
	h.animation.toolEnd("a", false);
	h.clock.advance(84);
	h.animation.agentSettled(false);
	assert.equal(h.animation.getState().activity, "success");
	assert.equal(h.animation.getState().clip.name, "LookingAround");
	h.clock.advance(16 * 84);
	assert.equal(h.animation.getState().clip.name, "LookingAround");
	h.clock.advance(84);
	assert.deepEqual(h.animation.getState().clip, { name: "DancingHappy", frame: 0 });
	h.animation.dispose();
});

test("a success after a tool error is not lost behind the Facepalm one-shot", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("t", "Read");
	h.animation.toolEnd("t", true);
	assert.equal(h.animation.getState().clip.name, "Facepalm");
	h.animation.agentSettled(false);
	assert.equal(h.animation.getState().activity, "success");
	assert.deepEqual(h.animation.getState().clip, { name: "DancingHappy", frame: 0 });
	h.animation.dispose();
});

test("a fourth quick click spins instead of another happy move", () => {
	const h = setup(); h.animation.start();
	assert.equal(h.animation.poke(4), true);
	assert.deepEqual(h.animation.getState().clip, { name: "Dizzy", frame: 0 });
	h.animation.dispose();
});

test("the tenth success gets the breakdance, quick empty turns get a happy hop", () => {
	const h = setup(); h.animation.start();
	for (let i = 0; i < 9; i++) { h.animation.agentStart(); h.animation.agentSettled(false); }
	assert.equal(h.animation.getState().clip.name, "JumpingHappy");
	h.animation.agentStart(); h.animation.agentSettled(false);
	assert.equal(h.animation.getState().clip.name, "BreakDancing");
	h.animation.dispose();
});

test("idle draws the whole catalogue once per round, without resetting at sleep or repeating at the seam", () => {
	const clock = new FakeClock();
	const noon = new Date(2026, 0, 1, 12, 0, 0).getTime();
	const size = SPRITE_NAMES.length;
	const played = [];
	const random = () => {
		if (played.length !== size) return 0.25;
		// Force the next shuffle's first pick to be the previous round's last clip.
		// The boundary guard must move it even if the randomness picks it again.
		return (SPRITE_NAMES.indexOf(played.at(-1)) + 0.5) / size;
	};
	const animation = new ClawdAnimation(() => {
		const { clip, activity } = animation.getState();
		if (activity === "idle" && clip?.frame === 0) played.push(clip.name);
	}, clock.schedule, random, { now: () => noon + clock.time });
	animation.start();
	let sleptMidRound = false;
	for (let i = 0; i < size * 30 && played.length < 2 * size; i++) {
		clock.advance(1000);
		if (animation.getState().activity === "sleeping") {
			if (played.length % size !== 0) sleptMidRound = true;
			animation.agentStart();
			animation.agentSettled(false);
		}
	}
	assert(sleptMidRound, "the test must cross a sleep/wake during a round");
	assert.equal(played.length, 2 * size);
	assert.deepEqual(played.slice(0, size).sort(), SPRITE_NAMES);
	assert.deepEqual(played.slice(size).sort(), SPRITE_NAMES);
	assert.notEqual(played[size - 1], played[size], "consecutive rounds must not share the boundary clip");
	animation.dispose();
});

test("editing defers tall idle clips without consuming them or reshuffling the round", () => {
	const clock = new FakeClock();
	const noon = new Date(2026, 0, 1, 12).getTime();
	let compact = true;
	const played = [];
	const animation = new ClawdAnimation(() => {
		const { activity, clip } = animation.getState();
		if (activity === "idle" && clip?.frame === 0) played.push(clip.name);
	}, clock.schedule, () => 0.25, { now: () => noon + clock.time, compactIdle: () => compact });
	animation.start();
	clock.advance(400_000); // Enough to exhaust the compact portion, but still daytime and awake.
	assert.deepEqual([...played].sort(), FOOTER_SPRITE_NAMES);
	assert.equal(animation.getState().activity, "idle");
	compact = false;
	for (let i = 0; i < SPRITE_NAMES.length * 15 && played.length < SPRITE_NAMES.length; i++) {
		clock.advance(1_000);
		if (animation.getState().activity === "sleeping") animation.blink();
	}
	assert(played.slice(FOOTER_SPRITE_NAMES.length).every(name => !isFooterSprite(name)));
	assert.deepEqual([...played].sort(), SPRITE_NAMES, "all 122 entries still play exactly once in the same round");
	animation.dispose();
});

test("the footer projection never renders tall art and preserves every compact frame", () => {
	const h = setup(); h.animation.start();
	const lookalikes = { LaptopFront: "Desktop", Thinking: "Meditating", ChatWindow: "Talking", TuckedInBed: "Sleeping", ShipIt: "LookingAround" };
	for (const name of SPRITE_NAMES) {
		h.animation.playClip(name);
		const raw = h.animation.getState();
		const shown = h.animation.getState(true).clip;
		assert(isFooterSprite(shown.name), name);
		assert(shown.frame >= 0 && shown.frame < spriteMetadata(shown.name).frameCount, name);
		if (isFooterSprite(name)) assert.deepEqual(shown, raw.clip, name);
		else assert.notEqual(shown.name, raw.clip.name, name);
		if (lookalikes[name]) assert.equal(shown.name, lookalikes[name]);
		assert.deepEqual(h.animation.getState(), raw, "projection does not change playback");
	}
	h.animation.dispose();
});

test("parallel mini slots also keep compact clips and replace only tall ones", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("git", "bash", { command: "git status" });
	h.animation.toolStart("read", "read");
	const raw = h.animation.getState().minis;
	const compact = h.animation.getState(true).minis;
	assert.deepEqual(raw.map(clip => clip.name), ["GitGraph", "Reading"]);
	assert.equal(compact[0].name, "LookingAround");
	assert.deepEqual(compact[1], raw[1]);
	h.animation.dispose();
});

test("Reading enters and loops through the page turn; a manual play includes the exit", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("r", "read");
	h.clock.advance(34 * 125);
	assert.deepEqual(h.animation.getState().clip, { name: "Reading", frame: 34 });
	h.clock.advance(125);
	assert.deepEqual(h.animation.getState().clip, { name: "Reading", frame: 3 });
	h.animation.playClip("Reading"); h.clock.advance(37 * 125);
	assert.deepEqual(h.animation.getState().clip, { name: "Reading", frame: 37 });
	h.animation.dispose();
});

test("paused TeaSip uses each upstream frame duration, including the longer sip", () => {
	const h = setup(); h.animation.setPreferences({ enabled: true, motion: false }); h.animation.start();
	assert(h.animation.playClip("TeaSip")); h.clock.advance(680);
	assert.deepEqual(h.animation.getState().clip, { name: "TeaSip", frame: 4 });
	h.clock.advance(339);
	assert.equal(h.animation.getState().clip.frame, 4);
	h.clock.advance(1);
	assert.equal(h.animation.getState().clip.frame, 5);
	h.clock.advance(1020);
	assert.equal(h.animation.getState().clip, undefined);
	assert.equal(h.clock.jobs.size, 0);
	h.animation.dispose();
});

test("the test result keeps its short one-shot through streaming and successful settlement", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("t", "bash", { command: "npm test" });
	h.animation.toolEnd("t", false, 0);
	h.animation.setWorkingPhase("speaking"); // must not replace the pending feedback
	h.clock.advance(1600);
	assert.equal(h.animation.getState().clip.name, "TestTubes");
	h.clock.advance(100);
	assert.deepEqual(h.animation.getState().clip, { name: "TestPassed", frame: 0 });
	h.animation.agentSettled(false);
	assert.equal(h.animation.getState().clip.name, "TestPassed");
	h.clock.advance(900);
	assert.equal(h.animation.getState().clip.name, "DancingHappy");
	h.animation.dispose();
});

test("a nonzero test exit shows a cross, but other or ambiguous commands have no verdict", () => {
	for (const [command, exit, expected] of [["go test ./...", 1, "TestFailed"], ["npm run build", 0, "LaptopFront"],
		["npm test | tee output.log", 0, "LaptopFront"], ["pytest -q", undefined, "LaptopFront"],
		["printf '%s' 'pytest'", 0, "LaptopFront"], ["npm test; echo done", 0, "LaptopFront"],
		["cd testing && npm test", 1, "LaptopFront"]]) {
		const h = setup(); h.animation.start(); h.animation.agentStart();
		h.animation.toolStart("t", "bash", { command });
		h.animation.toolEnd("t", false, exit);
		h.clock.advance(1800);
		assert.equal(h.animation.getState().clip.name, expected, command);
		h.animation.dispose();
	}
});

test("a new tool and an aborted turn can both override queued test feedback", () => {
	for (const [override, name] of [[a => a.toolStart("next", "Read"), "Reading"], [a => a.agentSettled(true), "Disappointed"]]) {
		const h = setup(); h.animation.start(); h.animation.agentStart();
		h.animation.toolStart("t", "bash", { command: "npm test" }); h.animation.toolEnd("t", true, 1);
		override(h.animation);
		h.clock.advance(1800);
		assert.equal(h.animation.getState().clip.name, name);
		h.animation.dispose();
	}
});

test("a manual community scene takes over parallel minis and restores them when done", () => {
	const h = setup(); h.animation.start(); h.animation.agentStart();
	h.animation.toolStart("a", "Read"); h.animation.toolStart("b", "Bash");
	assert.equal(h.animation.getState().minis.length, 2);
	assert(h.animation.playClip("TeaSip"));
	assert.equal(h.animation.getState().minis, undefined);
	h.clock.advance(2040);
	assert.equal(h.animation.getState().minis.length, 2);
	h.animation.dispose();
});
