import { readFileSync } from "node:fs";
import type officialPack from "./assets/official-sprites.json";
import type communityPack from "./assets/community-sprites.json";
import type originalPack from "./assets/original-sprites.json";
import type { Rgba } from "./png.ts";

export type OfficialSpriteName = keyof typeof officialPack;
export type CommunitySpriteName = keyof typeof communityPack;
export type OriginalSpriteName = keyof typeof originalPack;
export type SpriteName = OfficialSpriteName | CommunitySpriteName | OriginalSpriteName;
export type SpriteOrigin = "official" | "community" | "original";

interface Timing {
	readonly fps?: number;
	readonly durationsMs?: readonly number[];
	/** Inclusive loop range; manual playback still shows the intro and outro. */
	readonly loop?: readonly [number, number];
}

interface SpriteData extends Timing {
	w: number;
	h: number;
	cat: string;
	url?: string;
	palette: string[];
	base: string;
	deltas: string[];
}

export interface SpriteMetadata extends Timing {
	readonly name: SpriteName;
	readonly origin: SpriteOrigin;
	readonly category: string;
	readonly width: number;
	readonly height: number;
	readonly frameCount: number;
	readonly url?: string;
	readonly clawd400?: { readonly id: number; readonly slug: string };
}

export interface SpriteFrame {
	name: SpriteName;
	index: number;
	width: number;
	height: number;
	pixels: (Rgba | null)[][];
}

interface Entry {
	data: SpriteData;
	metadata: SpriteMetadata;
	decoded?: { frames: Uint8Array[]; colors: Rgba[] };
}

const catalogue = new Map<string, Entry>();
const TRANSPARENT = 255;
// The importer builds this canonical gallery path from the pinned manifest.
const CLAWD_400_ENTRY = /^https:\/\/khiqwq\.github\.io\/clawd-400\/g\/(\d{3})-([a-z0-9_]+)\.html$/;

function loadPack<Name extends SpriteName>(origin: SpriteOrigin): readonly Name[] {
	const data = JSON.parse(readFileSync(new URL("./assets/" + origin + "-sprites.json", import.meta.url), "utf8")) as Record<Name, SpriteData>;
	const names = Object.keys(data).sort() as Name[];
	for (const name of names) {
		if (catalogue.has(name)) throw new Error("Duplicate Clawd animation: " + name);
		const { w, h, fps, cat, durationsMs, loop, url, deltas } = data[name];
		const frameCount = deltas.length + 1;
		if (durationsMs ? (durationsMs.length !== frameCount || durationsMs.some(ms => !Number.isFinite(ms) || ms <= 0))
			: (!Number.isFinite(fps) || fps! <= 0)) throw new Error("Invalid Clawd timing: " + name);
		if (loop && (!loop.every(Number.isInteger) || loop[0] < 0 || loop[1] < loop[0] || loop[1] >= frameCount)) {
			throw new Error("Invalid Clawd loop range: " + name);
		}
		const source = origin === "community" ? url?.match(CLAWD_400_ENTRY) : undefined;
		catalogue.set(name, {
			data: data[name],
			metadata: { name, origin, category: cat, width: w, height: h, frameCount,
				...(fps !== undefined ? { fps } : {}), ...(durationsMs ? { durationsMs } : {}),
				...(loop ? { loop } : {}), ...(url ? { url } : {}),
				...(source ? { clawd400: { id: Number(source[1]), slug: source[2]! } } : {}) },
		});
	}
	return names;
}

export const OFFICIAL_SPRITE_NAMES = loadPack<OfficialSpriteName>("official");
export const COMMUNITY_SPRITE_NAMES = loadPack<CommunitySpriteName>("community");
export const ORIGINAL_SPRITE_NAMES = loadPack<OriginalSpriteName>("original");
export const SPRITE_NAMES: readonly SpriteName[] = [...OFFICIAL_SPRITE_NAMES, ...COMMUNITY_SPRITE_NAMES, ...ORIGINAL_SPRITE_NAMES].sort();

/** Canvases at or below this height keep the original footer-only framing. */
export const FOOTER_MAX_CANVAS_ROWS = 18;
export function isFooterSprite(name: SpriteName): boolean {
	return spriteMetadata(name).height <= FOOTER_MAX_CANVAS_ROWS;
}
export const FOOTER_SPRITE_NAMES = SPRITE_NAMES.filter(isFooterSprite);
export const STAGE_SPRITE_NAMES = SPRITE_NAMES.filter(name => !isFooterSprite(name));

export function isSpriteName(value: string): value is SpriteName {
	return catalogue.has(value);
}

function entryFor(name: SpriteName): Entry {
	const entry = catalogue.get(name);
	if (!entry) throw new Error("Unknown Clawd animation: " + name);
	return entry;
}

export function spriteMetadata(name: SpriteName): SpriteMetadata {
	return entryFor(name).metadata;
}

function checkFrame(metadata: SpriteMetadata, frame: number): void {
	if (!Number.isInteger(frame) || frame < 0 || frame >= metadata.frameCount) throw new RangeError("Invalid " + metadata.name + " frame: " + frame);
}

export function spriteFrameMs(metadata: SpriteMetadata, frame: number): number {
	checkFrame(metadata, frame);
	return metadata.durationsMs?.[frame] ?? 1000 / metadata.fps!;
}

function rgba(hex: string): Rgba {
	if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error("Invalid Clawd colour");
	return [Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16), 255];
}

function decode({ metadata: { name }, data }: Entry): NonNullable<Entry["decoded"]> {
	const size = data.w * data.h;
	if (!Number.isInteger(data.w) || data.w <= 0 || !Number.isInteger(data.h) || data.h <= 0 || data.base.length !== size) {
		throw new Error("Invalid Clawd base: " + name);
	}
	const colors = data.palette.map(rgba);
	const state = Uint8Array.from(data.base, value => {
		if (value === ".") return TRANSPARENT;
		if (!/^[0-9a-z]$/i.test(value)) throw new Error("Invalid Clawd base: " + name);
		const color = Number.parseInt(value, 36);
		if (color >= colors.length) throw new Error("Invalid Clawd palette: " + name);
		return color;
	});
	const frames = [state.slice()];
	for (const delta of data.deltas) {
		if (delta) for (const change of delta.split(",")) {
			if (!/^[0-9a-z]+[0-9a-z.]$/i.test(change)) throw new Error("Invalid Clawd delta: " + name);
			const position = Number.parseInt(change.slice(0, -1), 36);
			const value = change.at(-1)!;
			const color = value === "." ? TRANSPARENT : Number.parseInt(value, 36);
			if (!Number.isInteger(position) || position >= size || (color !== TRANSPARENT && color >= colors.length)) {
				throw new Error("Invalid Clawd delta: " + name);
			}
			state[position] = color;
		}
		frames.push(state.slice());
	}
	return { frames, colors };
}

/** Expand the current indexed frame; all preceding deltas are decoded only once per clip. */
export function spriteFrame(name: SpriteName, index: number): SpriteFrame {
	const entry = entryFor(name);
	const { width, height } = entry.metadata;
	checkFrame(entry.metadata, index);
	const { frames, colors } = entry.decoded ??= decode(entry);
	const frame = frames[index]!;
	const pixels: (Rgba | null)[][] = [];
	for (let y = 0; y < height; y++) {
		const row: (Rgba | null)[] = [];
		for (let x = 0; x < width; x++) {
			const color = frame[y * width + x];
			row.push(color === TRANSPARENT ? null : colors[color]!);
		}
		pixels.push(row);
	}
	return { name, index, width, height, pixels };
}
