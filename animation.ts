import { DEFAULT_PREFERENCES, type ClawdPreferences } from "./preferences.ts";
import { SPRITE_NAMES, isFooterSprite, spriteFrameMs, spriteMetadata, type SpriteName } from "./sprite-catalog.ts";
import { TOOL_ANIMATIONS, toolResultCue, toolScene, type ClawdToolGroup, type ClipCue, type ToolPlaylist, type ToolScene } from "./tool-scenes.ts";

export type ClawdPose = "standing" | "blink" | "look-left" | "look-right";
export type ClawdActivity =
	| "idle"
	| "working"
	| "tools"
	| "waiting"
	| "compacting"
	| "success"
	| "error"
	| "interrupted"
	| "sleeping";
export interface ClawdClip {
	name: SpriteName;
	frame: number;
}
/** A half-size Clawd for a parallel tool: one of the two minis in the footer. */
export type ClawdMini = ClawdClip;
export interface ClawdState extends ClawdPreferences {
	pose: ClawdPose;
	activity: ClawdActivity;
	clip?: ClawdClip;
	/** Present while two or more tools run at once; the footer splits into two minis. */
	minis?: ClawdMini[];
}

/** Scheduling returns cancellation, making lifecycle tests independent of real time. */
export type Schedule = (callback: () => void, delayMs: number) => () => void;

export const scheduleTimeout: Schedule = (callback, delayMs) => {
	const timer = setTimeout(callback, delayMs);
	timer.unref();
	return () => clearTimeout(timer);
};

export interface ClawdAnimationOptions {
	/** Wall clock, injected by tests. */
	now?: () => number;
	/** Context window percent (0-100), supplied by the Pi session. */
	contextPercent?: () => number | null;
	/** Use only native footer clips for new idle draws while the editor is active. */
	compactIdle?: () => boolean;
}

export const TOOL_ROTATE_MS = 15_000;

type WorkingPhase = "generating" | "thinking" | "speaking";

interface LoopSpec {
	name: SpriteName;
	/** First frame shown when the clip starts. */
	start: number;
	/** Frame the loop returns to after `loopTo`. */
	loopFrom: number;
	loopTo: number;
	/** Identifies a model phase even when a tool uses the same artwork. */
	model?: true;
	/** The service whose startup frames this loop is showing. */
	serverIntro?: string;
}

type OneShotOwner = "activity" | "manual" | "result";
type LoopPlayback = { kind: "loop"; spec: LoopSpec; frame: number; startedAt: number };
type OneShotPlayback = ClawdClip & { kind: "once"; owner: OneShotOwner };
type Playback = LoopPlayback | OneShotPlayback;

function loopOf(name: SpriteName): LoopSpec {
	const { frameCount, loop } = spriteMetadata(name);
	return { name, start: 0, loopFrom: loop?.[0] ?? 0, loopTo: loop?.[1] ?? frameCount - 1 };
}

/** The Desktop loop skips the intro and the settling tail of the 88-frame clip. */
const DESKTOP: LoopSpec = { name: "Desktop", start: 2, loopFrom: 15, loopTo: 75 };

/** Reuse semantically similar compact art; the default never claims a tool result. */
const FOOTER_ALTERNATIVES: Partial<Record<SpriteName, SpriteName>> = {
	LaptopFront: "Desktop", Laptop: "Desktop", Refactor: "Desktop", PairProgram: "Desktop", CablePlug: "Desktop",
	DevThinking: "Meditating", Thinking: "Meditating", ChatWindow: "Talking",
	DocsScroll: "Reading", LogScroll: "Reading", CodeReview: "ReadingGlasses", GitBlame: "ReadingGlasses",
	HeavyDependencies: "Unpacking", WrenchGear: "Running", TuckedInBed: "Sleeping",
	JumpingHappy: "Excited", Confetti: "DancingHappy", BreakDancing: "DancingHappy",
};
const footerLoops = new Map<SpriteName, { from: number; ends: number[]; duration: number }>();

/** A display-only fallback samples its native loop without owning a timer. */
function footerClip(clip: ClawdClip, now: number): ClawdClip {
	if (isFooterSprite(clip.name)) return clip;
	const name = FOOTER_ALTERNATIVES[clip.name] ?? "LookingAround";
	let timeline = footerLoops.get(name);
	if (!timeline) {
		const { loopFrom, loopTo } = name === DESKTOP.name ? DESKTOP : loopOf(name);
		const metadata = spriteMetadata(name);
		let duration = 0;
		const ends = Array.from({ length: loopTo - loopFrom + 1 }, (_, index) => duration += spriteFrameMs(metadata, loopFrom + index));
		timeline = { from: loopFrom, ends, duration };
		footerLoops.set(name, timeline);
	}
	const elapsed = ((now % timeline.duration) + timeline.duration) % timeline.duration;
	return { name, frame: timeline.from + timeline.ends.findIndex(end => elapsed < end) };
}

// #220: cut before the first green light; the desktop that follows does not claim readiness.
const CABLE: LoopSpec = { name: "CablePlug", start: 0, loopFrom: 10, loopTo: 10 };
const CABLE_FRAME_ENDS: readonly number[] = (() => {
	const metadata = spriteMetadata(CABLE.name);
	let elapsed = 0;
	return Array.from({ length: CABLE.loopTo + 1 }, (_, i) => elapsed += spriteFrameMs(metadata, i));
})();
const CABLE_MS = CABLE_FRAME_ENDS[CABLE.loopTo]!;
const SIGN = loopOf("Sign");
const HOURGLASS = loopOf("Hourglass");
const ASK_SIGN_MS = 800;
function modelLoop(name: SpriteName): LoopSpec {
	return { ...loopOf(name), model: true };
}
const WORKING_VARIANTS: Readonly<Record<WorkingPhase, readonly [LoopSpec, ...LoopSpec[]]>> = {
	generating: [modelLoop("LaptopFront"), { ...DESKTOP, model: true }],
	thinking: [modelLoop("DevThinking"), modelLoop("Thinking")],
	speaking: [modelLoop("Talking"), modelLoop("ChatWindow")],
};
const TIRED = modelLoop("Swaying");
const SLEEP_LOOPS = [loopOf("Sleeping"), loopOf("TuckedInBed")] as const;
const SUCCESS_VARIANTS = ["DancingHappy", "Hula", "Excited"] as const;

/** Parallel tools get half-size companions, stepped at a calmer 8 fps. */
const MINI_FPS = 8;
/** A praised prompt may be followed by the turn a moment later. */
const PRAISE_TTL_MS = 15_000;
const PRAISE_PATTERN = /(?:谢谢|多谢|感谢|辛苦|干得漂亮|干得好|太棒了|厉害|\b(?:thanks|thank\s*you|thx|ty|good\s+job|great\s+job|nice\s+work|well\s+done|awesome|love\s+it)\b)/i;

/**
 * Blinking is an ambient tic, not one of the idle acts: it runs on its own
 * 4-7 s clock and never competes with a clip for the same slot.
 */
const BLINK_MIN_MS = 4_000;
const BLINK_JITTER_MS = 3_000;
/** An idle act (look or clip) plays every 6-10 s, or 4-6 s when the context is crowded. */
const ACTION_MIN_MS = 6_000;
const ACTION_JITTER_MS = 4_000;
const CROWDED_ACTION_MIN_MS = 4_000;
const CROWDED_ACTION_JITTER_MS = 2_000;
/** An occasional built-in glance doesn't consume a clip from the idle bag. */
const GLANCE_CHANCE = 0.1;

/** Preserve the old 20-/4-frame budgets for both steady and irregular clips. */
const HOLD_MS = Math.floor(20 * 1000 / 12);
const TOOL_GAP_MS = Math.floor(4 * 1000 / 12);
/** A turn this long changes the working loop to a tired sway. */
export const TIRED_MS = 120_000;
export const SLEEP_MS = 10 * 60_000;
export const NIGHT_SLEEP_MS = 3 * 60_000;
/** Tools in one turn before success ends with the confetti scene instead of a dance. */
export const MILESTONE_TOOLS = 12;
/** A tool-free turn faster than this ends with the happy hop instead of the dance. */
export const QUICK_TURN_MS = 15_000;
export const CROWDED_PERCENT = 85;

interface ActiveTool extends ToolScene {
	id: string;
	ancestors: readonly string[];
	startedAt: number;
	playlist: ToolPlaylist;
	introStartedAt?: number;
}

function cableAge(tool: ActiveTool, now: number): number {
	return Math.max(0, now - (tool.introStartedAt ?? now));
}

function cableFrameAt(elapsed: number): number | undefined {
	const index = CABLE_FRAME_ENDS.findIndex(end => elapsed < end);
	return index < 0 ? undefined : index;
}

interface ToolEndOptions {
	/** Pi only supplies a duration when the tool really executed. */
	ran?: boolean;
	cue?: ClipCue;
	shellOutput?: string;
}

/** One cancellable timer drives idle delays, time-based holds and clip playback. */
export class ClawdAnimation {
	private preferences: ClawdPreferences = { ...DEFAULT_PREFERENCES };
	private pose: ClawdPose = "standing";
	// A blocking prompt temporarily owns the display, not the underlying activity.
	private activity: Exclude<ClawdActivity, "waiting"> = "idle";
	private promptSince: number | undefined;
	// Pi coalesces prompts into pairs but may deliver an end before its start.
	private promptBalance = 0;
	private playback: Playback | undefined;
	private pending: { dueAt: number; run: () => void } | undefined;
	private resultFeedback: ClipCue | undefined;
	private kanbanQueued = false;
	private agentActive = false;
	private failed = false;
	private readonly tools = new Map<string, ActiveTool>();
	private leaves: readonly ActiveTool[] = [];
	private readonly toolPlaylists = new Map<ClawdToolGroup, ToolPlaylist>();
	private turnTools = 0;
	private turnStartedAt = 0;
	private idleSince = 0;
	private nextBlinkAt = 0;
	private nextActionAt = 0;
	private idleBag: SpriteName[] = [];
	private lastIdleClip: SpriteName | undefined;
	private successes = 0;
	private celebration: SpriteName = SUCCESS_VARIANTS[0];
	private sleepLoop = SLEEP_LOOPS[0];
	private context = 0;
	private crowdedShown = false;
	private phase: WorkingPhase = "generating";
	private workLoops: Partial<Record<WorkingPhase, LoopSpec>> = {};
	private praisePending = false;
	private praiseAt = 0;
	private rotationGroup: ClawdToolGroup | undefined;
	private rotationIndex = 0;
	private rotateAt = 0;
	private readonly now: () => number;
	private readonly contextPercent: (() => number | null) | undefined;
	private readonly compactIdle: (() => boolean) | undefined;
	private started = false;
	private disposed = false;
	private cancelTimer: (() => void) | undefined;
	private generation = 0;

	constructor(
		private readonly changed: () => void,
		private readonly schedule: Schedule = scheduleTimeout,
		private readonly random: () => number = Math.random,
		options: ClawdAnimationOptions = {},
	) {
		this.now = options.now ?? Date.now;
		this.contextPercent = options.contextPercent;
		this.compactIdle = options.compactIdle;
	}

	/** By default this is the actual playback; renderers can request a compact projection. */
	getState(compact = false): ClawdState {
		const minis = this.miniClips();
		const playing = this.playback;
		const clip = playing && { name: playing.kind === "loop" ? playing.spec.name : playing.name, frame: playing.frame };
		const now = compact ? this.now() : 0;
		return {
			...this.preferences,
			enabled: this.preferences.enabled && !this.disposed,
			pose: this.pose,
			activity: this.promptSince === undefined ? this.activity : "waiting",
			...(clip ? { clip: compact ? footerClip(clip, now) : clip } : {}),
			...(minis.length ? { minis: compact ? minis.map((mini, slot) => footerClip(mini, now + slot * 5_000 / MINI_FPS)) : minis } : {}),
		};
	}

	private get activeLoop(): LoopPlayback | undefined {
		return this.playback?.kind === "loop" ? this.playback : undefined;
	}

	private get oneShot(): OneShotPlayback | undefined {
		return this.playback?.kind === "once" ? this.playback : undefined;
	}

	/** A running descendant stands in for its orchestrator. Recompute only on tool changes. */
	private updateLeaves(): void {
		const tools = [...this.tools.values()];
		const ancestors = new Set(tools.flatMap(tool => tool.ancestors));
		this.leaves = tools.filter(tool => !ancestors.has(tool.id));
	}

	private clearTools(): void {
		this.tools.clear();
		this.leaves = [];
	}

	/** Two independent tools become two half-size Clawds, stepped from the wall clock. */
	private miniClips(): ClawdMini[] {
		const shot = this.oneShot;
		if (!this.ready || (shot && shot.owner !== "activity")
			|| this.promptSince !== undefined || this.activity !== "tools" || this.leaves.length < 2) return [];
		const now = this.now();
		const frameMs = 1000 / MINI_FPS;
		return this.leaves.slice(0, 2).map((tool, slot) => {
			let elapsed = Math.max(0, now - tool.startedAt);
			if (tool.group === "server") {
				const age = cableAge(tool, now);
				const frame = cableFrameAt(age);
				if (frame !== undefined) return { name: CABLE.name, frame };
				elapsed = age - CABLE_MS;
			}
			const name = tool.playlist[0];
			const { start, loopFrom, loopTo } = name === DESKTOP.name ? DESKTOP : loopOf(name);
			// Keep the intro once, then cycle the main pose without its outro.
			const step = start + Math.floor(elapsed / frameMs) + slot * 5;
			const frame = step <= loopTo ? step : loopFrom + (step - loopFrom) % (loopTo - loopFrom + 1);
			return { name, frame };
		});
	}

	start(reloaded = false): void {
		if (this.started || this.disposed) return;
		this.refreshContext(); // Read the window without starting a reaction before mount.
		this.started = true;
		this.wake();
		this.turnStartedAt = this.now();
		if (this.activity !== "idle") this.enterActivity(true);
		else if (reloaded && this.ready) this.playOnce("Reboot", () => this.enterActivity(true));
		else if (this.crowded && !this.crowdedShown) this.showCrowded();
		// The footer already paints its initial standing frame; do not redraw it twice.
		else this.queueIdle();
	}

	setPreferences(preferences: ClawdPreferences): void {
		if (this.disposed) return;
		const wasMotion = this.preferences.motion;
		const wasEnabled = this.preferences.enabled;
		if (preferences.enabled === this.preferences.enabled && preferences.motion === this.preferences.motion) return;
		this.preferences = { ...preferences };
		this.wake();
		if (!this.preferences.enabled || !this.preferences.motion) {
			this.leaveClip();
			this.changed();
			return;
		}
		if (!wasMotion || !wasEnabled) this.enterActivity(true);
	}

	agentStart(): void {
		this.wake();
		this.agentActive = true;
		this.failed = false;
		this.promptSince = undefined;
		this.resultFeedback = undefined;
		this.kanbanQueued = false;
		this.clearTools();
		this.toolPlaylists.clear();
		this.resetRotation();
		this.turnTools = 0;
		this.turnStartedAt = this.now();
		this.phase = "generating";
		this.workLoops = { generating: this.pick(WORKING_VARIANTS.generating) };
		this.activity = "working";
		const praised = this.praisePending && this.now() - this.praiseAt <= PRAISE_TTL_MS;
		this.praisePending = false;
		if (praised && this.ready) {
			// A praised prompt opens with a happy squint before the desk loop.
			this.playOnce("Excited", () => this.enterActivity(true));
			return;
		}
		this.enterActivity(true);
	}

	agentSettled(aborted: boolean): void {
		this.wake();
		const failed = this.failed;
		this.failed = false;
		this.agentActive = false;
		this.promptSince = undefined;
		this.phase = "generating";
		this.praisePending = false;
		this.clearTools();
		if (aborted || failed) {
			this.resultFeedback = undefined;
			this.kanbanQueued = false;
		}
		const shot = this.oneShot;
		// The error one-shot is already playing; do not restart it or turn it into a success.
		if (!aborted && failed && this.activity === "error" && shot?.name === "Facepalm" && shot.owner === "activity") return;
		this.activity = aborted ? "interrupted" : failed ? "error" : "success";
		if (this.activity === "success") {
			this.successes += 1;
			this.celebration = this.successClip();
			// Let the last operation's actual result finish before the turn's separate dance.
			if (shot?.owner === "result") return;
		}
		this.enterActivity(true);
	}

	/** Tool identity and structured arguments choose the scene; ancestry separates nesting from parallelism. */
	toolStart(id: string, name = "", args?: unknown, parentId?: string): void {
		this.wake();
		if (this.tools.size === 0) {
			this.resetRotation();
			if (!this.agentActive) this.toolPlaylists.clear();
		}
		const previousLead = this.leaves.at(-1);
		const ancestors = parentId ? [parentId, ...(this.tools.get(parentId)?.ancestors ?? [])] : [];
		// A new tool wins over the model phase or a pending reaction to a previous result.
		this.phase = "generating";
		this.resultFeedback = undefined;
		const scene = toolScene(name, args);
		this.tools.set(id, { id, ...scene, ancestors, startedAt: this.now(), playlist: this.playlistFor(scene.group) });
		this.updateLeaves();
		this.turnTools += 1;
		this.activity = "tools";
		this.showTools(previousLead !== undefined && ancestors.includes(previousLead.id));
	}

	toolEnd(id: string, isError: boolean, exitCode?: number, options: ToolEndOptions = {}): void {
		const tool = this.tools.get(id);
		if (!tool) return; // A late end notification after settlement must not reopen the turn.
		this.wake();
		this.tools.delete(id);
		this.updateLeaves();
		const remaining = this.leaves;
		const cue = toolResultCue(tool, isError, exitCode, options.ran, options.shellOutput) ?? (isError ? undefined : options.cue);
		// A completed batch is a milestone. Keep it across sibling calls, but don't
		// interrupt a live tool or replace a more immediate result (e.g. a test badge).
		if (cue === "Kanban" && this.ready) this.kanbanQueued = true;
		if (cue && this.ready && remaining.every(active => tool.ancestors.includes(active.id))) {
			this.resultFeedback = cue;
			this.activity = this.resumeTarget();
			this.enterActivity(true);
			return;
		}
		if (isError) {
			this.resultFeedback = undefined;
			this.activity = "error";
			this.enterActivity(true);
			return;
		}
		if (this.resultFeedback || this.oneShot?.owner === "result") {
			// An orchestrator reporting its own successful exit is not a new operation.
			this.activity = this.resumeTarget();
			if (this.resultFeedback) this.enterActivity(true);
			return;
		}
		if (remaining.length) {
			this.activity = "tools";
			this.showTools(tool.ancestors.includes(remaining.at(-1)!.id));
			return;
		}
		if (this.kanbanQueued) {
			this.activity = this.resumeTarget();
			this.enterActivity(true);
			return;
		}
		if (!this.agentActive) {
			this.activity = "idle";
			this.enterActivity(true);
			return;
		}
		this.queueWorkingAfterGap();
	}

	uiPromptStart(): void {
		if (++this.promptBalance !== 1 || (!this.agentActive && this.tools.size === 0)) return;
		this.promptSince = this.now();
		this.wake();
		this.enterActivity(true);
	}

	uiPromptEnd(): void {
		if (--this.promptBalance !== 0 || this.promptSince === undefined) return;
		this.promptSince = undefined;
		this.wake();
		this.enterActivity(true);
	}

	private promptSpec(): LoopSpec {
		return this.now() - this.promptSince! >= ASK_SIGN_MS ? HOURGLASS : SIGN;
	}

	compactStart(): void {
		this.wake();
		this.phase = "generating";
		this.resultFeedback = undefined;
		this.activity = "compacting";
		this.enterActivity(true);
	}

	compactEnd(willRetry: boolean): void {
		this.wake();
		this.activity = willRetry || this.agentActive ? "working" : "success";
		if (this.activity === "success") this.celebration = this.successClip();
		this.enterActivity(true);
	}

	compactFailed(aborted: boolean): void {
		this.wake();
		this.activity = aborted ? this.resumeTarget() : "error";
		this.enterActivity(true);
	}

	turnError(): void {
		this.wake();
		this.phase = "generating";
		this.resultFeedback = undefined;
		this.failed = true;
		this.activity = "error";
		this.enterActivity(true);
	}

	/** A steer or follow-up prompt during a turn gets a hop; thanks gets a happy squint. */
	userInput(text: string): void {
		if (!this.started || this.disposed || !this.preferences.enabled || !this.preferences.motion) return;
		const trimmed = text.trim();
		if (trimmed.length === 0 || trimmed.startsWith("/")) return;
		const praise = PRAISE_PATTERN.test(trimmed);
		if (this.promptSince !== undefined) return;
		if (!this.agentActive) {
			// The turn starts right after this event: remember the praise for agentStart.
			this.praisePending = praise;
			this.praiseAt = this.now();
			return;
		}
		this.wake();
		this.praisePending = false;
		this.playOnce(praise ? "Excited" : "Jumping", () => this.enterActivity(true));
	}

	/** Model streaming changes the work loop, but never steals the screen from a live tool. */
	setWorkingPhase(phase: WorkingPhase): void {
		if (!this.agentActive || this.tools.size > 0 || this.activity !== "working" || this.phase === phase) return;
		this.phase = phase;
		if (!this.ready || this.promptSince !== undefined || this.resultFeedback || this.oneShot) return;
		const current = this.activeLoop?.spec;
		// The between-tools gap already resumes with the latest phase.
		if (this.pending && current && !current.model) return;
		const spec = this.workingSpec();
		if (current === spec) {
			// A short streaming block can end before the next clip has appeared.
			this.pending = undefined;
			return;
		}
		this.switchTo(spec, false);
	}

	finishWorkingPhase(phase: Exclude<WorkingPhase, "generating">): void {
		if (this.phase === phase) this.setWorkingPhase("generating");
	}

	/** A one-shot blink also works while autonomous motion is paused. */
	blink(): void {
		if (!this.started || this.disposed || !this.preferences.enabled) return;
		this.wake();
		this.playBuiltin("blink", 160);
	}

	/** Petting reacts with a happy one-shot, even while autonomous motion is paused. */
	pet(): boolean {
		return this.poke(1);
	}

	/** A click: one happy move, or a dizzy spin when clicked four times quickly. */
	poke(clickCount = 1): boolean {
		if (!this.started || this.disposed || !this.preferences.enabled) return false;
		this.wake();
		const clips: SpriteName[] = ["Excited", "Hula", "Waving", "DancingHappy", "WinkSpark", "ThumbsUp", "BlowKiss", "Sneeze"];
		this.playOnce(clickCount >= 4 ? "Dizzy" : this.pick(clips), () => this.enterActivity(true), "manual");
		return true;
	}

	/** Play a bundled clip once, including while paused. */
	playClip(name: SpriteName): boolean {
		if (!this.started || this.disposed || !this.preferences.enabled) return false;
		this.wake();
		this.playOnce(name, () => this.enterActivity(true), "manual");
		return true;
	}

	/** Re-read the context window; the session calls this after replies and turns. */
	refreshContext(): void {
		const percent = this.contextPercent?.();
		this.context = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent as number)) : 0;
		if (this.context < CROWDED_PERCENT) {
			this.crowdedShown = false;
			return;
		}
		if (this.crowdedShown) return;
		// React once per crossing; while a turn runs, the reaction waits for idle.
		if (this.activity === "idle" && this.promptSince === undefined && !this.oneShot) this.showCrowded();
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.clearTimer();
	}

	private get ready(): boolean {
		return this.started && !this.disposed && this.preferences.enabled && this.preferences.motion;
	}

	private get crowded(): boolean {
		return this.context >= CROWDED_PERCENT;
	}

	private wake(): void {
		const now = this.now();
		this.idleSince = now;
		this.nextBlinkAt = now + BLINK_MIN_MS + Math.floor(this.random() * BLINK_JITTER_MS);
		this.nextActionAt = now + this.actionDelay();
		if (this.activity === "sleeping") this.activity = "idle";
	}

	private enterActivity(immediate: boolean): void {
		this.pending = undefined;
		if (!this.ready) {
			this.leaveClip();
			this.changed();
			return;
		}
		if (this.promptSince !== undefined) {
			const spec = this.promptSpec();
			if (this.activeLoop?.spec !== spec) this.startLoop(spec);
			return;
		}
		const kanbanReady = this.kanbanQueued && this.tools.size === 0
			&& (this.activity === "working" || this.activity === "success" || this.activity === "idle");
		const cue = this.resultFeedback ?? (kanbanReady ? "Kanban" : undefined);
		if (cue) {
			const show = () => {
				if (cue === "Kanban") this.kanbanQueued = false;
				this.playOnce(cue, () => this.enterActivity(true), "result");
			};
			if (!this.deferOneShot(show)) show();
			return;
		}
		switch (this.activity) {
			case "working":
				this.switchTo(this.workingSpec(), immediate);
				break;
			case "tools":
				this.switchTo(this.toolsSpec(), immediate);
				break;
			case "compacting":
				this.switchTo(loopOf("PackingContext"), immediate);
				break;
			case "success": {
				const name = this.celebration;
				const dance = () => this.playOnce(name, () => {
					this.activity = "idle";
					this.enterActivity(true);
				});
				// A quick final tool keeps its minimum hold before the dance starts.
				if (this.deferOneShot(dance)) break;
				dance();
				break;
			}
			case "error":
				this.playOnce("Facepalm", () => {
					this.activity = this.resumeTarget();
					this.enterActivity(true);
				});
				break;
			case "interrupted":
				this.playOnce("Disappointed", () => {
					this.activity = "idle";
					this.enterActivity(true);
				});
				break;
			case "sleeping":
				this.startLoop(this.sleepLoop);
				break;
			case "idle":
				this.enterIdle();
				break;
		}
	}

	private enterIdle(): void {
		this.leaveClip();
		if (this.crowded && !this.crowdedShown) {
			this.showCrowded();
			return;
		}
		this.changed();
		this.queueIdle();
	}

	/** One dizzy reaction per crowded crossing, so it never turns into a tic. */
	private showCrowded(): void {
		// Leave the crossing pending while hidden or paused; enterIdle retries it.
		if (!this.ready) return;
		this.crowdedShown = true;
		this.playOnce("Dizzy", () => this.enterActivity(true));
	}

	private leaveClip(): void {
		this.clearTimer();
		this.playback = undefined;
		this.pending = undefined;
		this.resultFeedback = undefined;
		this.kanbanQueued = false;
		this.pose = "standing";
	}

	/** Play a one-shot only after the current activity loop has had its hold. */
	private deferOneShot(run: () => void): boolean {
		const loop = this.activeLoop;
		if (!loop || this.turnTools === 0 || this.now() >= loop.startedAt + HOLD_MS) return false;
		this.pending = { dueAt: loop.startedAt + HOLD_MS, run };
		return true;
	}

	private resumeTarget(): Exclude<ClawdActivity, "waiting"> {
		return this.tools.size ? "tools" : this.agentActive ? "working" : "idle";
	}

	private successClip(): SpriteName {
		if (this.turnTools >= MILESTONE_TOOLS) return "Confetti";
		if (this.successes % 10 === 0) return "BreakDancing";
		if (this.turnTools === 0 && this.now() - this.turnStartedAt < QUICK_TURN_MS) return "JumpingHappy";
		return this.pick(SUCCESS_VARIANTS);
	}

	private workingSpec(): LoopSpec {
		if (this.phase === "generating" && this.tired()) return TIRED;
		return this.workLoops[this.phase] ??= this.pick(WORKING_VARIANTS[this.phase]);
	}

	private tired(): boolean {
		return this.now() - this.turnStartedAt >= TIRED_MS;
	}

	private playlistFor(group: ClawdToolGroup): ToolPlaylist {
		const cached = this.toolPlaylists.get(group);
		if (cached) return cached;
		const { choices, later } = TOOL_ANIMATIONS[group];
		const first = choices.length === 1 ? choices[0] : this.pick(choices);
		const playlist: ToolPlaylist = [first, ...choices.filter(clip => clip !== first), ...(later ?? [])];
		this.toolPlaylists.set(group, playlist);
		return playlist;
	}

	private toolsSpec(): LoopSpec {
		const tool = this.leaves.at(-1);
		const now = this.now();
		const group = tool?.group ?? "other";
		if (this.rotationGroup !== group) {
			this.rotationGroup = group;
			this.rotationIndex = 0;
			this.rotateAt = now + TOOL_ROTATE_MS;
		}
		if (this.leaves.length > 1) {
			// The two minis take over immediately; a third, invisible tool hasn't played its intro.
			for (const mini of this.leaves.slice(0, 2)) if (mini.group === "server") mini.introStartedAt ??= now;
		} else if (tool?.group === "server") {
			const frame = cableFrameAt(cableAge(tool, now));
			if (frame !== undefined) return { ...CABLE, start: frame, serverIntro: tool.id };
		}
		const names = tool?.playlist ?? TOOL_ANIMATIONS.other.choices;
		const name = names[this.rotationIndex % names.length]!;
		return name === DESKTOP.name ? DESKTOP : loopOf(name);
	}

	/** Finish a startup intro, or rotate within the family of a long tool. */
	private advanceTools(): boolean {
		if (this.activity !== "tools") return false;
		const now = this.now();
		const intro = this.activeLoop?.spec.serverIntro;
		if (intro === undefined && now < this.rotateAt) return false;
		const tool = this.leaves.at(-1);
		if (!tool || tool.group !== this.rotationGroup) return false;
		if (intro === tool.id) {
			if (cableAge(tool, now) < CABLE_MS) return false;
			this.rotationIndex = 0;
			this.rotateAt = now + TOOL_ROTATE_MS;
			this.startLoop(DESKTOP);
			return true;
		}
		if (now < this.rotateAt) return false;
		if (tool.playlist.length < 2) return false;
		this.rotationIndex += 1;
		this.rotateAt = this.now() + TOOL_ROTATE_MS;
		this.startLoop(this.toolsSpec());
		return true;
	}

	private resetRotation(): void {
		this.rotationGroup = undefined;
		this.rotationIndex = 0;
		this.rotateAt = 0;
	}

	/**
	 * Keep the current clip until it has had its minimum screen time; the latest
	 * tool that arrives during the hold wins when the hold ends.
	 */
	private showTools(immediate: boolean): void {
		if (this.promptSince !== undefined) return;
		if (!this.ready) {
			this.leaveClip();
			this.changed();
			return;
		}
		const spec = this.toolsSpec();
		const current = this.activeLoop;
		// Keep the running loop for same-family calls without flickering back to frame zero.
		if (current?.spec.name === spec.name && !current.spec.model && current.spec.serverIntro === spec.serverIntro) {
			this.pending = undefined;
			this.changed(); // A leaf may have appeared/disappeared without changing the scene.
			return;
		}
		// Starting a tool can replace any model phase immediately; tools hold against one another.
		if (immediate || !current || current.spec.model || this.now() >= current.startedAt + HOLD_MS) {
			this.startLoop(spec);
			return;
		}
		this.pending = { dueAt: current.startedAt + HOLD_MS, run: () => this.startLoop(this.toolsSpec()) };
		this.changed();
	}

	/** After the last tool, a short gap keeps the tool clip on screen before the working loop returns. */
	private queueWorkingAfterGap(): void {
		// The activity is already the model's; only the clip waits out the gap, so a
		// pause or reload during it resumes the working loop instead of a stale tool.
		this.activity = "working";
		if (this.promptSince !== undefined) return;
		if (!this.ready) {
			this.leaveClip();
			this.changed();
			return;
		}
		const run = () => this.startLoop(this.workingSpec());
		if (this.oneShot?.owner === "activity") return; // Its completion already restores the current activity.
		const current = this.activeLoop;
		if (!current) {
			run();
			return;
		}
		// Respect both the minimum visibility and the short between-tools gap.
		this.pending = { dueAt: Math.max(current.startedAt + HOLD_MS, this.now() + TOOL_GAP_MS), run };
	}

	private switchTo(spec: LoopSpec, immediate: boolean): void {
		const current = this.activeLoop;
		if (immediate || !current || this.now() >= current.startedAt + HOLD_MS) {
			this.startLoop(spec);
			return;
		}
		this.pending = { dueAt: current.startedAt + HOLD_MS, run: () => this.startLoop(spec) };
	}

	private startLoop(spec: LoopSpec): void {
		if (!this.ready) {
			this.leaveClip();
			this.changed();
			return;
		}
		this.clearTimer();
		this.pending = undefined;
		const playback: LoopPlayback = { kind: "loop", spec, frame: spec.start, startedAt: this.now() };
		this.playback = playback;
		if (spec.serverIntro !== undefined) {
			const tool = this.tools.get(spec.serverIntro);
			if (tool) tool.introStartedAt ??= playback.startedAt;
		}
		const metadata = spriteMetadata(spec.name);
		const show = (frame: number): void => {
			playback.frame = frame;
			this.changed();
			if (this.playback !== playback || !this.ready) return;
			this.after(spriteFrameMs(metadata, frame), () => {
				if (this.promptSince !== undefined) {
					const prompt = this.promptSpec();
					if (prompt.name !== spec.name) {
						this.startLoop(prompt);
						return;
					}
				} else if (this.applyPending() || this.advanceTools() || this.checkTired()) return;
				show(frame >= spec.loopTo ? spec.loopFrom : frame + 1);
			});
		};
		show(spec.start);
	}

	private checkTired(): boolean {
		if (this.activity !== "working" || this.phase !== "generating" || this.activeLoop?.spec !== this.workLoops.generating || !this.tired()) return false;
		this.startLoop(TIRED);
		return true;
	}

	private applyPending(): boolean {
		if (!this.pending || this.now() < this.pending.dueAt) return false;
		const run = this.pending.run;
		this.pending = undefined;
		run();
		return true;
	}

	private queueIdle(): void {
		if (!this.ready || this.activity !== "idle") return;
		const idleMs = this.now() - this.idleSince;
		const sleepAfter = this.isNight() ? NIGHT_SLEEP_MS : SLEEP_MS;
		if (idleMs >= sleepAfter) {
			this.sleepLoop = this.pick(SLEEP_LOOPS);
			this.activity = "sleeping";
			this.enterActivity(true);
			return;
		}
		const due = Math.min(this.nextBlinkAt, this.nextActionAt);
		this.after(Math.max(0, due - this.now()), () => this.idleTick());
	}

	/** Blink and act on separate clocks, so the act pool is not diluted by blinks. */
	private idleTick(): void {
		if (!this.ready || this.activity !== "idle") return;
		const now = this.now();
		if (now >= this.nextBlinkAt) {
			this.nextBlinkAt = now + BLINK_MIN_MS + Math.floor(this.random() * BLINK_JITTER_MS);
			this.playBuiltin("blink", 160);
			return;
		}
		if (now >= this.nextActionAt) {
			this.nextActionAt = now + this.actionDelay();
			this.idleAction();
			return;
		}
		this.queueIdle();
	}

	private actionDelay(): number {
		const min = this.crowded ? CROWDED_ACTION_MIN_MS : ACTION_MIN_MS;
		const jitter = this.crowded ? CROWDED_ACTION_JITTER_MS : ACTION_JITTER_MS;
		return min + Math.floor(this.random() * jitter);
	}

	private idleAction(): void {
		if (!this.ready || this.activity !== "idle") return;
		const roll = this.random();
		const clip = roll < GLANCE_CHANCE ? undefined : this.drawIdleClip();
		if (clip) {
			this.playOnce(clip, () => this.enterActivity(true));
			return;
		}
		// If only deferred tall clips remain, use a glance without spending a draw.
		const direction = roll < GLANCE_CHANCE ? roll / GLANCE_CHANCE : this.random();
		this.playBuiltin(direction < 0.5 ? "look-left" : "look-right", 650);
	}

	/** Draw the next eligible clip, leaving tall entries in the same round. */
	private drawIdleClip(): SpriteName | undefined {
		if (this.idleBag.length === 0) {
			const bag = [...SPRITE_NAMES];
			for (let i = bag.length - 1; i > 0; i--) {
				const j = Math.floor(this.random() * (i + 1));
				[bag[i], bag[j]] = [bag[j]!, bag[i]!];
			}
			this.idleBag = bag;
		}
		const compact = this.compactIdle?.() ?? false;
		const eligible = (name: SpriteName) => !compact || isFooterSprite(name);
		const bag = this.idleBag;
		let index = bag.length - 1;
		while (index >= 0 && !eligible(bag[index]!)) index--;
		if (index < 0) return undefined;
		// Apply the seam guard to the first eligible clip, not just the top of the bag.
		if (bag[index] === this.lastIdleClip) {
			const others = bag.flatMap((name, i) => i !== index && eligible(name) ? [i] : []);
			if (others.length) {
				const other = this.pick(others);
				[bag[index], bag[other]] = [bag[other]!, bag[index]!];
			}
		}
		const [clip] = bag.splice(index, 1);
		this.lastIdleClip = clip;
		return clip;
	}

	private playBuiltin(pose: ClawdPose, durationMs: number): void {
		this.clearTimer();
		this.pending = undefined;
		this.resultFeedback = undefined;
		this.playback = undefined;
		this.pose = pose;
		this.changed();
		this.after(durationMs, () => {
			this.pose = "standing";
			this.enterActivity(true);
		});
	}

	private playOnce(cue: ClipCue, done: () => void, owner: OneShotOwner = "activity"): void {
		this.clearTimer();
		this.pending = undefined;
		this.resultFeedback = undefined;
		const name = typeof cue === "string" ? cue : cue.name;
		const metadata = spriteMetadata(name);
		const from = typeof cue === "string" ? 0 : cue.from;
		const through = typeof cue === "string" ? metadata.frameCount - 1 : cue.through;
		const playback: OneShotPlayback = { kind: "once", name, frame: from, owner };
		this.playback = playback;
		const show = (frame: number): void => {
			playback.frame = frame;
			this.changed();
			if (this.playback !== playback || this.disposed) return;
			const duration = spriteFrameMs(metadata, frame);
			const lastHold = typeof cue !== "string" && frame === through ? cue.lastFrameMs ?? 0 : 0;
			this.after(Math.max(duration, lastHold), () => {
				if (frame < through) show(frame + 1);
				else {
					this.playback = undefined;
					this.pose = "standing";
					this.changed();
					done();
				}
			});
		};
		show(from);
	}

	private isNight(): boolean {
		const hour = new Date(this.now()).getHours();
		return hour >= 22 || hour < 6;
	}

	private pick<T>(values: readonly T[]): T {
		return values[Math.min(values.length - 1, Math.floor(this.random() * values.length))]!;
	}

	private clearTimer(): void {
		this.generation++;
		this.cancelTimer?.();
		this.cancelTimer = undefined;
	}

	private after(delayMs: number, callback: () => void): void {
		this.clearTimer();
		const generation = this.generation;
		this.cancelTimer = this.schedule(() => {
			if (this.disposed || generation !== this.generation) return;
			this.cancelTimer = undefined;
			callback();
		}, delayMs);
	}
}