import test from "node:test";
import assert from "node:assert/strict";
import { FakeClock,extensionHarness,load } from "./helpers.mjs";
import { decodePng } from "./png-helpers.mjs";
const {createClawdExtension}=await load("index.ts");
const {PREFERENCES_ENTRY}=await load("preferences.ts");
const {CLAWD_PLACEHOLDER}=await load("footer-adapter.ts");
const {TEXT_ROWS,CLAWD_COLUMNS,OVERLAY_ROWS}=await load("sprite.ts");
const {visibleWidth}=await load("@earendil-works/pi-tui");
const {SPRITE_NAMES,spriteMetadata,spriteFrameMs}=await load("sprite-catalog.ts");

async function setup(mode="tui",withFooter=false) {
	const h=await extensionHarness(mode);const clock=new FakeClock();
	createClawdExtension({schedule:clock.schedule,random:()=>0,now:()=>clock.time})(h.pi);
	if(withFooter)h.pi.on("session_start",(_event,ctx)=>ctx.ui.setFooter((tui,theme,data)=>({
		render(width){return ["model",theme.fg("dim","cwd · main · "+(data.getExtensionStatuses().get("pi-cc-clawd")??""))];},
		invalidate(){},
	})));
	return {h,clock};
}

function imageUpload(h) {
	h.tui.terminal.output = "";
	h.footer.render(80);
	const png = h.tui.terminal.output.match(/\x1b_G[^;]*;([A-Za-z0-9+/=]+)\x1b\\/)?.[1];
	assert(png, "the rendered frame must upload a Kitty PNG");
	return png;
}

test("factory only registers hooks; startup captures later footer without changing the editor",async()=>{
	const {h,clock}=await setup("tui",true);assert.equal(clock.jobs.size,0);assert.equal(h.footerSets,0);
	await h.emit("session_start");assert.equal(clock.jobs.size,1);assert.equal(h.footerSets,1);assert.equal(h.editorSets,0);
	assert.equal(h.terminalInputs.size,1);
	assert.equal(h.editor.render(80).length,3);assert.equal(h.widget,undefined);
	const lines=h.footer.render(80);assert.equal(lines.length,2);assert(lines[0].startsWith("model"));
	assert(lines[0].includes("\u{10eeee}"));assert(lines.every(line=>!line.includes("\x1b_G")));assert(!lines[1].includes(CLAWD_PLACEHOLDER));const {visibleWidth}=await load("@earendil-works/pi-tui");
	assert.equal(visibleWidth(lines[0].slice(0,lines[0].indexOf("\u{10eeee}"))),71);
	assert.match(h.tui.terminal.output,/a=T,U=1/);
	await h.emit("session_shutdown");assert.equal(clock.jobs.size,0);assert.equal(h.statuses.size,0);assert.equal(h.terminalInputs.size,0);
});

for(const mode of ["rpc","print","json"]) {
	test(mode+" mode has no rendering, timers, footer or editor changes",async()=>{
		const {h,clock}=await setup(mode);await h.emit("session_start");await h.command("on");await h.emit("session_shutdown");
		assert.equal(h.footerSets,0);assert.equal(clock.jobs.size,0);assert.equal(h.entries.length,0);assert.equal(h.tui.renders,0);assert.equal(h.widget,undefined);assert.equal(h.terminalInputs.size,0);
	});
}

test("without a captured footer the glyph sits over the native footer and reserves no row",async()=>{
	const {h,clock}=await setup();await h.emit("session_start");
	assert.equal(h.editorSets,0);assert.equal(h.editor.render(80).length,3);assert.equal(h.footerSets,0);
	assert.equal(h.widget.placement,"belowEditor");
	assert.equal(h.widget.component.render(80).length,0); // zero rows: the overlay owns the pixels
	assert.equal(h.statuses.size,0);
	await Promise.resolve();
	assert.equal(h.tui.overlays.length,1);
	const overlay=h.tui.overlays[0];
	assert.equal(overlay.options.anchor,"bottom-center");
	assert.equal(overlay.options.width,8);
	assert.equal(overlay.options.maxHeight,2);
	assert.equal(overlay.options.nonCapturing,true);
	assert.equal(overlay.options.margin,undefined);
	const inline=overlay.component.render(8);
	assert.equal(inline.length,2);
	assert(inline.every(line=>visibleWidth(line)===8));
	assert(inline.every(line=>line.includes("\u{10eeee}")));
	assert(!inline[1].includes("─")); // the footer middle has no border to preserve
	h.editor.setText("x".repeat(80));assert.equal(overlay.component.render(8).length,2);
	await h.emit("session_shutdown");assert.equal(clock.jobs.size,0);assert.equal(h.widget,undefined);assert.equal(overlay.removed,true);
});

test("a terminal without Kitty keeps the chunky four-row text widget",async()=>{
	const {h,clock}=await setup();
	const {setCapabilities}=await load("@earendil-works/pi-tui");
	setCapabilities({images:null,trueColor:true,hyperlinks:true});
	await h.emit("session_start");
	assert.equal(h.widget.placement,"belowEditor");
	assert.equal(h.widget.component.render(80).length,TEXT_ROWS);
	assert.equal(h.tui.overlays.length,0);
	await h.emit("session_shutdown");
	assert.equal(clock.jobs.size,0);
});

test("on/off/pause/resume preserve the editor, footer factory and input draft",async()=>{
	const {h,clock}=await setup("tui",true);await h.emit("session_start");const footer=h.footer;
	h.editor.setText("draft");
	for(const command of ["off","on","pause","resume",""]) {
		await h.command(command);assert.equal(h.footer,footer);assert.equal(h.footerSets,1);assert.equal(h.editorSets,0);
		assert.equal(h.editor.getText(),"draft");
	}
	await h.command("off");assert.equal(h.statuses.size,0);assert(!h.footer.render(80)[1].includes("\u{10eeee}"));
	h.tui.terminal.output="";await h.command("on");assert(h.footer.render(80)[0].includes("\u{10eeee}"));
	assert(h.tui.terminal.output.includes("a=T,U=1")); // re-upload even if a redraw discarded data while hidden
	h.editor.handleInput("\x1f");assert.equal(h.editor.getText(),"");
	assert(h.entries.every(entry=>entry.type==="custom"&&entry.customType===PREFERENCES_ENTRY));
	await h.emit("session_shutdown");assert.equal(clock.jobs.size,0);
});

test("clearing the custom footer removes the marker and restores the native fallback",async()=>{
	const {h,clock}=await setup("tui",true);await h.emit("session_start");
	assert(h.footer.render(80)[0].includes("\u{10eeee}"));assert.equal(h.widget,undefined);
	h.ctx.ui.setFooter(undefined);
	assert.equal(h.footer,undefined);assert.equal(h.statuses.size,0);
	assert.equal(h.widget.placement,"belowEditor");assert.equal(h.widget.component.render(80).length,0);
	await Promise.resolve();assert.equal(h.tui.overlays.length,1);
	assert.equal(h.editorSets,0);assert.equal(clock.jobs.size,1);
	await h.emit("session_shutdown");assert.equal(clock.jobs.size,0);
});

test("paused mascot stays in footer with no autonomous redraws; manual blink is transient",async()=>{
	const {h,clock}=await setup("tui",true);await h.emit("session_start");await h.command("pause");
	assert.equal(h.footer.render(80).length,2);assert.equal(clock.jobs.size,0);
	const renders=h.tui.renders;clock.advance(20000);assert.equal(h.tui.renders,renders);
	await h.command("blink");assert.equal(clock.jobs.size,1);clock.advance(160);assert.equal(clock.jobs.size,0);
	await h.emit("session_shutdown");
});

test("reload restores preferences and doesn't duplicate timers or wrappers",async()=>{
	const {h,clock}=await setup("tui",true);await h.emit("session_start");await h.command("pause");
	await h.emit("session_shutdown");assert.equal(h.terminalInputs.size,0);h.resetEditor();await h.emit("session_start",{reason:"reload"});
	assert.equal(h.footer.render(80).length,2);assert.equal(clock.jobs.size,0);assert.equal(h.editorSets,0);assert.equal(h.terminalInputs.size,1);
	await h.command("off");await h.emit("session_shutdown");h.resetEditor();await h.emit("session_start");
	assert.equal(h.statuses.size,0);assert.equal(clock.jobs.size,0);assert(!h.footer.render(80)[1].includes(CLAWD_PLACEHOLDER));
	await h.emit("session_shutdown");
});

test("tree navigation restores the selected branch's preferences without rebuilding the editor",async()=>{
	const {h,clock}=await setup("tui",true);await h.emit("session_start");await h.command("off");assert.equal(h.statuses.size,0);
	h.entries.length=0;await h.emit("session_tree");assert.equal(h.footer.render(80).length,2);assert.equal(clock.jobs.size,1);assert.equal(h.editorSets,0);
	await h.emit("session_shutdown");
});

test("agent events and play commands render bundled frames without touching the editor",async()=>{
	const {h,clock}=await setup("tui",true);await h.emit("session_start");
	const standing=h.tui.terminal.output;h.tui.terminal.output="";
	await h.emitRaw("agent_start");h.footer.render(80);const laptop=h.tui.terminal.output;
	assert(laptop.includes("a=T,U=1"));assert.notEqual(laptop,standing);
	h.tui.terminal.output="";await h.emitRaw("tool_execution_start",{toolCallId:"tool-1"});h.footer.render(80);
	assert.notEqual(h.tui.terminal.output,laptop);
	await h.emitRaw("tool_execution_end",{toolCallId:"tool-1",isError:false});
	await h.emitRaw("agent_settled",{aborted:false});clock.advance(3400);
	await h.command("play Waving");assert.equal(h.notices.length,0);assert.equal(clock.jobs.size,1);
	clock.advance(900);
	const active=h.tui.overlays.filter(candidate=>!candidate.removed);
	assert.equal(active.length,1);
	const overlay=active[0];
	assert.equal(overlay.options.anchor,"bottom-right");
	assert.equal(overlay.options.width,CLAWD_COLUMNS);
	assert.equal(overlay.options.maxHeight,OVERLAY_ROWS);
	assert.equal(overlay.options.nonCapturing,true);
	assert.deepEqual(overlay.options.margin,{right:1});
	assert.equal(typeof overlay.options.row,"number");
	const stage=overlay.component.render(CLAWD_COLUMNS);
	assert.equal(stage.length,1);assert(stage[0].includes("\u{10eeee}"));assert(stage[0].includes("─"));
	await h.command("play Hula");assert.equal(h.notices.length,0);assert.equal(clock.jobs.size,1);
	assert.equal(overlay.removed,true);
	assert.equal(h.editorSets,0);assert(h.entries.every(entry=>entry.customType!=="clawd-animation"));
	await h.emit("session_shutdown");assert.equal(clock.jobs.size,0);
});

test("tree preference restores do not reset live agent activity or tool tracking",async()=>{
	const {h,clock}=await setup("tui",true);await h.emit("session_start");
	await h.emitRaw("agent_start");await h.emitRaw("tool_execution_start",{toolCallId:"live"});h.footer.render(80);
	h.tui.terminal.output="";await h.emitRaw("session_tree");h.footer.render(80);
	assert.equal(h.tui.terminal.output,""); // same CrabWalking frame, not an artificial idle settlement
	await h.emitRaw("tool_execution_end",{toolCallId:"live",isError:false});assert.equal(clock.jobs.size,1);
	await h.emit("session_shutdown");
});

test("bad arguments and no-op controls don't persist entries or disturb other UI",async()=>{
	const {h,clock}=await setup("tui",true);await h.emit("session_start");await h.command("on");assert.equal(h.entries.length,0);
	await h.command("unknown");assert.equal(h.notices.length,1);assert.equal(h.entries.length,0);assert.equal(h.footerSets,1);
	const completions=h.commands.get("clawd").getArgumentCompletions("p");assert.deepEqual(completions,[{value:"pause",label:"pause"},{value:"pet",label:"pet"},{value:"play",label:"play"}]);
	assert.deepEqual(h.commands.get("clawd").getArgumentCompletions("play Dan"),[{value:"play DancingHappy",label:"DancingHappy"}]);
	assert.deepEqual(h.commands.get("clawd").getArgumentCompletions("play  Dan"),[{value:"play DancingHappy",label:"DancingHappy"}]);
	assert.equal(h.commands.get("clawd").getArgumentCompletions("play ").length,SPRITE_NAMES.length);
	assert.deepEqual(h.commands.get("clawd").getArgumentCompletions("play tea"),[{value:"play TeaSip",label:"TeaSip"}]);
	assert.deepEqual(h.commands.get("clawd").getArgumentCompletions("play DEV_TO"),[{value:"play TodoChecklist",label:"TodoChecklist"}]);
	assert.deepEqual(h.commands.get("clawd").getArgumentCompletions("play #173"),[{value:"play LaptopFront",label:"LaptopFront"}]);
	await h.emit("session_shutdown");clock.advance(20000);assert.equal(clock.jobs.size,0);
});

test("standalone Kitty animations ask Pi to redraw", async () => {
	const { h } = await setup(); await h.emit("session_start"); await Promise.resolve();
	assert.equal(h.tui.overlays.length, 1);
	const before = h.tui.renders;
	await h.command("pet");
	assert(h.tui.renders > before);
	await h.emit("session_shutdown");
});

test("the stage hides while the footer input line reaches its columns", async () => {
	const { h, clock } = await setup("tui", true); await h.emit("session_start");
	await h.command("play Confetti");
	for (let i = 0; i < 9; i++) clock.advance(84);
	const footer = h.footer.render(80);
	const lines = Array.from({ length: h.tui.terminal.rows }, () => "");
	lines[lines.length - 2] = footer[0]; lines[lines.length - 1] = footer[1];
	h.tui.getScreenLines = () => lines;
	lines[lines.length - 4] = "x".repeat(78);
	clock.advance(84);
	assert.equal(h.tui.overlays.filter(candidate => !candidate.removed).length, 0);
	lines[lines.length - 4] = "x".repeat(71) + "\x1b[7m \x1b[27m";
	clock.advance(84);
	assert.equal(h.tui.overlays.filter(candidate => !candidate.removed).length, 0); // the cursor cell counts
	lines[lines.length - 4] = "x".repeat(70) + "\x1b[7m你\x1b[27m";
	clock.advance(84);
	assert.equal(h.tui.overlays.filter(candidate => !candidate.removed).length, 0); // a wide cursor counts two cells
	lines[lines.length - 4] = "x".repeat(10);
	clock.advance(84);
	const active = h.tui.overlays.filter(candidate => !candidate.removed);
	assert.equal(active.length, 1);
	assert.equal(active[0].options.row, lines.length - 4);
	await h.emit("session_shutdown");
});

test("editing changes no idle or sleeping animation timer", async () => {
	const { h, clock } = await setup("tui", true); await h.emit("session_start");
	for (const elapsed of [0, 10 * 60_000 + 20_000]) {
		clock.advance(elapsed); h.footer.render(80);
		h.tui.terminal.output = "";
		const timers = [...clock.jobs.keys()];
		h.key("你"); await Promise.resolve();
		h.footer.render(80);
		assert.equal(h.tui.terminal.output, "", "the same frame remains visible");
		assert.deepEqual([...clock.jobs.keys()], timers);
	}
	assert.equal(h.editor.getText(), "你你");
	await h.emit("session_shutdown");
});

test("Clawd 400 previews and real agent events select the same frames", async () => {
	const { h, clock } = await setup("tui", true); await h.emit("session_start");
	await h.emitRaw("agent_start"); const laptop = imageUpload(h);
	await h.emitRaw("message_update", { message: { role: "assistant" }, assistantMessageEvent: { type: "thinking_delta", delta: "working" } });
	clock.advance(1700); const thinking = imageUpload(h);
	assert.notEqual(thinking, laptop);
	await h.emitRaw("tool_execution_start", { toolCallId: "todos", toolName: "todo", args: { action: "list" } });
	const todo = imageUpload(h);
	assert.notEqual(todo, thinking);
	await h.command("off"); await h.command("on"); await h.command("pause");
	for (const [term, expected] of [["173", laptop], ["dev_thinking", thinking], ["DEV_TODO", todo], ["#200", todo]]) {
		await h.command("play #035"); const tea = imageUpload(h);
		assert.notEqual(tea, expected);
		await h.command("play " + term);
		assert.equal(imageUpload(h), expected, term);
	}
	assert.equal(h.notices.length, 0);
	await h.emit("session_shutdown");
});

test("a real Pi UI prompt opens and closes the wait scene", async () => {
	const { h, clock } = await setup("tui", true); await h.emit("session_start");
	await h.emitRaw("agent_start");
	await h.emitRaw("tool_execution_start", { toolCallId: "ask", toolName: "ask_user_question", args: {} });
	const sign = imageUpload(h);
	await h.emitRaw("ui_prompt_start", { reason: "ui_prompt", kind: "custom" });
	const metadata = spriteMetadata("Sign");
	clock.advance(Array.from({ length: 5 }, (_, frame) => spriteFrameMs(metadata, frame)).reduce((a, b) => a + b));
	const waiting = imageUpload(h); assert.notEqual(waiting, sign);
	await h.emitRaw("ui_prompt_end", { reason: "ui_prompt", kind: "custom" });
	assert.equal(imageUpload(h), sign);
	await h.command("play #189"); assert.equal(imageUpload(h), waiting);
	await h.emit("session_shutdown");
});

test("a Codemode nested tool gets a single full mascot, not a parent plus a mini", async () => {
	const { h } = await setup("tui", true); await h.emit("session_start");
	await h.emitRaw("agent_start");
	await h.emitRaw("tool_execution_start", { toolCallId: "parent", toolName: "codemode" });
	await h.emitRaw("tool_execution_start", { toolCallId: "parent/1", parentToolCallId: "parent", toolName: "read", args: { path: "README.md" } });
	const docs = imageUpload(h);
	assert.match(h.tui.terminal.output, /,c=8,/);
	assert.doesNotMatch(h.tui.terminal.output, /,c=4,/);
	await h.command("play TeaSip"); imageUpload(h);
	await h.command("play #024"); assert.equal(imageUpload(h), docs);
	await h.emit("session_shutdown");
});

test("Pi write duration and a committed todo receipt select their real feedback frames", async () => {
	const { h, clock } = await setup("tui", true); await h.emit("session_start");
	await h.emitRaw("agent_start");
	await h.emitRaw("tool_execution_start", { toolCallId: "write", toolName: "write", args: { path: "src.ts" } });
	clock.advance(1800);
	await h.emitRaw("tool_execution_end", { toolCallId: "write", isError: false, durationMs: 0 });
	const saved = imageUpload(h);
	const args = { action: "update", id: 1, status: "in_progress" };
	await h.emitRaw("tool_execution_start", { toolCallId: "todo", toolName: "todo", args });
	clock.advance(1800);
	const piCcTodoTransition = { version: 1, id: 1, fromStatus: "pending", toStatus: "in_progress", batchCompleted: false };
	await h.emitRaw("tool_execution_end", { toolCallId: "todo", toolName: "todo", isError: false, result: { details: { piCcTodoTransition } } });
	const kanban = imageUpload(h);
	await h.command("play dev_ctrl_s"); assert.equal(imageUpload(h), saved);
	await h.command("play #214"); assert.equal(imageUpload(h), kanban);
	await h.emit("session_shutdown");
});

test("only a structured shell publish receipt drives the npm ShipIt scene", async () => {
	const { h, clock } = await setup("tui", true); await h.emit("session_start");
	await h.emitRaw("agent_start");
	const args = { command: "npm publish --dry-run=false" };
	const output = "+ @example/bundle@1.2.3";
	await h.emitRaw("tool_execution_start", { toolCallId: "unconfirmed", toolName: "bash", args });
	clock.advance(1800);
	await h.emitRaw("tool_execution_end", { toolCallId: "unconfirmed", toolName: "bash", isError: false,
		result: { content: [{ type: "text", text: output }], structuredContent: { exit_code: 0 } } });
	clock.advance(500); const unconfirmed = imageUpload(h);
	await h.emitRaw("tool_execution_start", { toolCallId: "confirmed", toolName: "bash", args });
	clock.advance(1800);
	await h.emitRaw("tool_execution_end", { toolCallId: "confirmed", toolName: "bash", isError: false,
		result: { structuredContent: { exit_code: 0, output } } });
	const confirmed = imageUpload(h);
	assert.notEqual(unconfirmed, confirmed);
	await h.command("play TeaSip"); imageUpload(h);
	await h.command("play ShipIt"); assert.equal(imageUpload(h), confirmed);
	await h.emit("session_shutdown");
});

test("reload dispatch plays the startup one-shot once after mounting", async () => {
	const { h, clock } = await setup("tui", true); await h.emit("session_start");
	await h.emit("session_shutdown"); h.resetEditor();
	await h.emit("session_start", { reason: "reload" });
	const reboot = imageUpload(h); const timer = [...clock.jobs.keys()];
	await h.emitRaw("resources_discover", { reason: "startup" });
	assert.deepEqual([...clock.jobs.keys()], timer);
	await h.command("play TeaSip"); imageUpload(h);
	await h.command("play dev_reboot"); assert.equal(imageUpload(h), reboot);
	await h.emit("session_shutdown"); assert.equal(clock.jobs.size, 0);
});

test("streaming text talks, and parallel tools split the footer into minis", async () => {
	const { h, clock } = await setup("tui", true); await h.emit("session_start");
	await h.emitRaw("agent_start");
	await h.emitRaw("message_update", { message: { role: "assistant" }, assistantMessageEvent: { type: "text_delta", delta: "hello" } });
	for (let i = 0; i < 30; i++) { clock.advance(84); h.footer.render(80); }
	assert.equal(h.tui.overlays.filter(candidate => !candidate.removed).length, 0, "the new talking loop stays inside the footer");
	await h.emitRaw("message_end", { message: { role: "assistant" } });
	for (let i = 0; i < 20; i++) clock.advance(84);
	assert.equal(h.tui.overlays.filter(candidate => !candidate.removed).length, 1, "the front laptop returns to its stage");

	h.tui.terminal.output = "";
	await h.emitRaw("tool_execution_start", { toolCallId: "a", toolName: "Read", args: {} });
	await h.emitRaw("tool_execution_start", { toolCallId: "b", toolName: "Bash", args: { command: "git commit -m ship" } });
	for (let i = 0; i < 2; i++) clock.advance(84);
	const lines = h.footer.render(80);
	assert.equal(lines.length, 2);
	assert((h.tui.terminal.output.match(/,c=4,/g) ?? []).length >= 2, "both minis upload their own half-width image");
	assert.equal(h.tui.overlays.filter(candidate => !candidate.removed).length, 0, "two minis never borrow the stage");

	for (const id of ["a", "b"]) await h.emitRaw("tool_execution_end", { toolCallId: id, isError: false });
	for (let i = 0; i < 30; i++) clock.advance(84);
	h.tui.terminal.output = "";
	h.footer.render(80);
	assert.match(h.tui.terminal.output, /,c=8,/, "the full glyph returns once one tool is left");
	await h.emit("session_shutdown");
});

test("community clips are playable by name while paused, in both footer and stage", async () => {
	const { h, clock } = await setup("tui", true); await h.emit("session_start");
	await h.command("pause");
	await h.command("play tEasIp");
	assert.equal(h.notices.length, 0);
	clock.advance(600);
	assert.equal(h.footer.render(80).length, 2);
	assert.equal(h.tui.overlays.filter(candidate => !candidate.removed).length, 0);
	await h.command("play sIGN");
	clock.advance(600);
	const overlay = h.tui.overlays.find(candidate => !candidate.removed);
	assert(overlay);
	assert.equal(overlay.options.width, CLAWD_COLUMNS);
	assert(overlay.component.render(CLAWD_COLUMNS).some(line => line.includes("\u{10eeee}")));
	clock.advance(3000);
	assert.equal(overlay.removed, true);
	assert.equal(clock.jobs.size, 0);
	await h.emit("session_shutdown");
});

test("a structured bash test exit draws the failure badge, not a generic facepalm", async () => {
	const { h, clock } = await setup("tui", true); await h.emit("session_start");
	await h.emitRaw("agent_start");
	await h.emitRaw("tool_execution_start", { toolCallId: "test", toolName: "Bash", args: { command: "npm test" } });
	clock.advance(1900);
	await h.emitRaw("tool_execution_end", { toolCallId: "test", isError: true, result: { structuredContent: { exit_code: 1 } } });
	clock.advance(180);
	h.tui.terminal.output = "";
	assert.equal(h.footer.render(80).length, 2);
	const data = h.tui.terminal.output.match(/;([A-Za-z0-9+/=]+)\x1b\\/)?.[1];
	assert(data, "Kitty receives the feedback frame");
	const png = decodePng(Buffer.from(data, "base64"));
	let red = false;
	for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) {
		if (png.pixel(x, y).join(",") === "236,119,116,255") red = true;
	}
	assert(red, "the output contains the original red cross pixels");
	await h.emit("session_shutdown");
});

test("a praised prompt is remembered across the input and agent_start events", async () => {
	const { h, clock } = await setup("tui", true); await h.emit("session_start");
	await h.emitRaw("input", { text: "谢谢，Clawd" });
	await h.emitRaw("agent_start");
	h.tui.terminal.output = "";
	h.footer.render(80);
	assert(h.tui.terminal.output.includes("a=T,U=1"), "the happy squint paints on the first frame");
	assert.equal(h.tui.overlays.filter(candidate => !candidate.removed).length, 0, "the squint fits in the footer");
	for (let i = 0; i < 24; i++) clock.advance(84);
	assert.equal(h.tui.overlays.filter(candidate => !candidate.removed).length, 1, "the front laptop follows the squint");
	assert.equal(h.editorSets, 0);
	await h.emit("session_shutdown");
});


test("a clipped or hidden footer never moves the stage above it", async () => {
	const { h, clock } = await setup("tui", true); await h.emit("session_start");
	const footer = h.footer.render(80);
	const lines = Array.from({ length: h.tui.terminal.rows }, () => "");
	lines[lines.length - 1] = footer[1]; // one visible footer row
	h.tui.getScreenLines = () => lines;
	await h.command("play Confetti");
	for (let i = 0; i < 9; i++) clock.advance(84);
	const active = h.tui.overlays.filter(candidate => !candidate.removed);
	assert.equal(active.length, 1);
	assert.equal(active[0].options.row, lines.length - 3);
	lines.fill("");
	clock.advance(84);
	assert.equal(h.tui.overlays.filter(candidate => !candidate.removed).length, 0);
	await h.emit("session_shutdown");
});
