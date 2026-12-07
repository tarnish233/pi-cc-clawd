import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { load, root } from "./helpers.mjs";
const {
	SPRITE_NAMES, OFFICIAL_SPRITE_NAMES, COMMUNITY_SPRITE_NAMES, ORIGINAL_SPRITE_NAMES,
	FOOTER_SPRITE_NAMES, STAGE_SPRITE_NAMES, isSpriteName, spriteMetadata, spriteFrame, spriteFrameMs,
} = await load("sprite-catalog.ts");
const { drawClawd } = await load("sprite.ts");

const packs = ["official", "community", "original"];
const packFile = pack => `assets/${pack}-sprites.json`;

test("the original pack is byte-for-byte unchanged and the catalog keeps the three origins separate", () => {
	const official = fs.readFileSync(path.join(root, packFile("official")));
	assert.equal(createHash("sha256").update(official).digest("hex"), "21fe0c314861b769f3532389ced58dde489449bf7630264254c91704fdeec4de");
	assert.equal(OFFICIAL_SPRITE_NAMES.length, 25);
	assert.equal(COMMUNITY_SPRITE_NAMES.length, 90);
	assert.equal(ORIGINAL_SPRITE_NAMES.length, 7);
	assert.equal(new Set(SPRITE_NAMES).size, 122);
	for (const [source, names] of [["official", OFFICIAL_SPRITE_NAMES], ["community", COMMUNITY_SPRITE_NAMES], ["original", ORIGINAL_SPRITE_NAMES]]) {
		for (const name of names) {
			assert(isSpriteName(name));
			assert.equal(spriteMetadata(name).origin, source);
			if (source === "community") assert.match(spriteMetadata(name).url, /^https:\/\/(github\.com|khiqwq\.github\.io)\//);
		}
	}
	assert.equal(isSpriteName("desktop"), false);
	assert.equal(isSpriteName("__proto__"), false);
});

test("Clawd 400 clips expose the pinned source number and slug independently of display names", () => {
	const sources = SPRITE_NAMES.map(name => spriteMetadata(name).clawd400).filter(Boolean);
	assert.equal(sources.length, 88);
	assert.equal(new Set(sources.map(source => source.id)).size, sources.length);
	assert.equal(new Set(sources.map(source => source.slug)).size, sources.length);
	for (const [name, id, slug] of [["LaptopFront", 173, "dev_laptop_front"], ["GitGraph", 182, "dev_git_graph"],
		["DevThinking", 190, "dev_thinking"], ["DocsScroll", 192, "dev_docs_scroll"],
		["TodoChecklist", 200, "dev_todo"], ["TeaSip", 35, "tea_sip"], ["ReadStack", 24, "read_stack"],
		["RobotArm", 209, "dev_robot_arm"], ["GitBlame", 211, "dev_git_blame"], ["Kanban", 214, "dev_kanban"],
		["CablePlug", 220, "dev_cable_plug"], ["PatchCrack", 225, "dev_patch_crack"], ["FileSaved", 227, "dev_ctrl_s"], ["Reboot", 229, "dev_reboot"]]) {
		const metadata = spriteMetadata(name);
		assert.deepEqual(metadata.clawd400, { id, slug });
		assert(metadata.url.endsWith(`/g/${String(id).padStart(3, "0")}-${slug}.html`));
	}
	for (const name of ["Reading", "Desktop", "Talking"]) assert.equal(spriteMetadata(name).clawd400, undefined);
});

test("every clip decodes within the stage budget with valid opacity and timing", () => {
	for (const name of SPRITE_NAMES) {
		const metadata = spriteMetadata(name);
		assert(metadata.frameCount > 1, name);
		assert(metadata.width <= 41 && metadata.height <= 40, name);
		let changed = false;
		let previous;
		for (let index = 0; index < metadata.frameCount; index++) {
			const frame = spriteFrame(name, index);
			assert.equal(frame.width, metadata.width, name);
			assert.equal(frame.height, metadata.height, name);
			assert.equal(frame.pixels.length, metadata.height, name);
			assert(frame.pixels.every(row => row.length === metadata.width), name);
			const flat = frame.pixels.flat();
			assert(flat.every(pixel => pixel === null || (pixel.length === 4 && pixel[3] === 255)), name);
			assert(flat.some(pixel => pixel !== null), `${name} frame ${index} has no visible content`);
			assert(spriteFrameMs(metadata, index) > 0, name);
			if (previous && flat.some((pixel, column) => pixel !== previous[column])) changed = true;
			previous = flat;
		}
		assert(changed, `${name} should contain actual animation deltas`);
	}
});

test("short clips use the footer while taller ones leave the same official stage assignments intact", () => {
	assert.equal(FOOTER_SPRITE_NAMES.filter(name => OFFICIAL_SPRITE_NAMES.includes(name)).length, 15);
	assert.deepEqual(STAGE_SPRITE_NAMES.filter(name => OFFICIAL_SPRITE_NAMES.includes(name)), [
		"BreakDancing", "Confetti", "Jumping", "JumpingHappy", "Laptop", "Lightbulb", "Pointing", "Spark", "Thinking", "Waving",
	]);
	for (const name of SPRITE_NAMES) {
		assert.equal(FOOTER_SPRITE_NAMES.includes(name), spriteMetadata(name).height <= 18);
		assert.equal(STAGE_SPRITE_NAMES.includes(name), spriteMetadata(name).height > 18);
	}
	assert(FOOTER_SPRITE_NAMES.includes("Reading"));
	assert(FOOTER_SPRITE_NAMES.includes("ReadStack"));
	assert(FOOTER_SPRITE_NAMES.includes("TeaSip"));
	assert(STAGE_SPRITE_NAMES.includes("Sign"));
	assert(STAGE_SPRITE_NAMES.includes("DeployRocket"));
});

test("the official standing base preserves the canonical body and eyes", () => {
	const official = spriteFrame("LookingAroundEyesOnly", 0).pixels;
	const builtIn = drawClawd("standing");
	assert.equal(official.length, builtIn.length);
	for (let y = 0; y < builtIn.length; y++) {
		for (let x = 0; x < builtIn[y].length; x++) {
			const pixel = official[y][x];
			if (builtIn[y][x] === null) assert.equal(pixel, null);
			else if (builtIn[y][x] === "body") assert.deepEqual(pixel, [217, 119, 87, 255]);
			else assert.deepEqual(pixel, [20, 20, 19, 255]);
		}
	}
});

test("imported time maps preserve longer GIF holds and Tespera's loop and mixed-rate exit", () => {
	const tea = spriteMetadata("TeaSip");
	assert.deepEqual([tea.width, tea.height, tea.frameCount], [32, 18, 10]);
	assert.deepEqual(tea.durationsMs, [170, 170, 170, 170, 340, 170, 340, 170, 170, 170]);
	assert.equal(tea.durationsMs.reduce((sum, ms) => sum + ms), 2040);
	const read = spriteMetadata("Reading");
	assert.deepEqual([read.width, read.height, read.frameCount, read.fps, read.loop], [24, 18, 38, 8, [3, 34]]);
	const sign = spriteMetadata("Sign");
	assert.deepEqual(sign.loop, [3, 14]);
	assert.equal(spriteFrameMs(sign, 12), 167);
	assert.equal(spriteFrameMs(sign, 15), 125);
	assert(spriteFrame("Sign", 12).pixels.flat().some(pixel => pixel?.join(",") === "250,247,229,255"), "the plaque isn't just a pair of sticks");
	assert.equal(spriteMetadata("Desktop").frameCount, 88);
	assert.throws(() => spriteFrame("Desktop", -1), /Invalid Desktop frame/);
	assert.throws(() => spriteFrame("Desktop", 88), /Invalid Desktop frame/);
	assert.throws(() => spriteFrameMs(tea, 10), /Invalid TeaSip frame/);
});

test("malformed bases and deltas and invalid timings fail validation", async () => {
	for (const [kind, expected] of [["base", /Invalid Clawd base/], ["delta", /Invalid Clawd delta/], ["timing", /Invalid Clawd timing/], ["loop", /Invalid Clawd loop/]]) {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-cc-clawd-invalid-sprite-"));
		try {
			fs.mkdirSync(path.join(dir, "assets"));
			const mod = path.join(dir, "sprite-catalog.ts");
			fs.copyFileSync(path.join(root, "sprite-catalog.ts"), mod);
			for (const source of packs) fs.copyFileSync(path.join(root, packFile(source)), path.join(dir, packFile(source)));
			const file = path.join(dir, packFile("community"));
			const data = JSON.parse(fs.readFileSync(file, "utf8"));
			const raw = data.Reading;
			if (kind === "base") raw.base = "$" + raw.base.slice(1);
			else if (kind === "delta") raw.deltas[0] = "0?";
			else if (kind === "timing") raw.durationsMs = [0];
			else raw.loop = [3, 38];
			fs.writeFileSync(file, JSON.stringify(data));
			if (kind === "timing" || kind === "loop") await assert.rejects(load(mod), expected);
			else {
				const mutated = await load(mod);
				assert.throws(() => mutated.spriteFrame("Reading", 1), expected);
			}
		} finally { fs.rmSync(dir, { recursive: true, force: true }); }
	}
});
