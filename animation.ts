import { DEFAULT_PREFERENCES, type ClawdPreferences } from "./preferences.ts";
import { SPRITE_NAMES, spriteFrameMs, spriteMetadata, type SpriteName } from "./sprite-catalog.ts";

export type ClawdPose = "standing" | "blink" | "look-left" | "look-right";
export type ClawdActivity =
	| "idle"
	| "working"
	| "tools"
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
}

/** What a tool call looks like while it runs. */
export type ClawdToolGroup =
	| "read" | "scan" | "edit" | "shell" | "git" | "install" | "server" | "test" | "check"
	| "search" | "agent" | "ask" | "todo" | "magic" | "other";

/** The first scene in each rotation is also used for that tool's mini Clawd. */
export const TOOL_ROTATE_MS = 15_000;
export const TOOL_ROTATION: Readonly<Record<ClawdToolGroup, readonly [SpriteName, ...SpriteName[]]>> = {
	read: ["Reading", "ReadingGlasses"],
	scan: ["LookingAround", "BugHunt", "Turning"],
	edit: ["Laptop", "Refactor", "Desktop"],
	shell: ["Running", "CrabWalking"],
	git: ["Laptop", "Desktop"],
	install: ["Unpacking", "HeavyDependencies"],
	server: ["Desktop", "LogScroll"],
	test: ["TestTubes", "LookingAroundEyesOnly"],
	check: ["Running", "WrenchGear"],
	search: ["LookingAroundEyesOnly", "WifiSearch"],
	agent: ["Waving", "PairProgram"],
	ask: ["Sign", "Pointing"],
	todo: ["Thinking"],
	magic: ["Spark", "WizardSpell"],
	other: ["CrabWalking", "Running"],
};

const TOOL_GROUPS: ReadonlyMap<string, ClawdToolGroup> = new Map([
	["read", "read"], ["notebookread", "read"], ["grep", "scan"], ["find", "scan"], ["ls", "scan"],
	["edit", "edit"], ["write", "edit"], ["multiedit", "edit"], ["notebookedit", "edit"],
	["bash", "shell"], ["powershell", "shell"], ["bashoutput", "shell"], ["killshell", "shell"],
	["web_search", "search"], ["websearch", "search"], ["fetch_content", "search"], ["webfetch", "search"],
	["agent", "agent"], ["task", "agent"], ["subagent", "agent"], ["sendmessage", "agent"],
	["ask_user_question", "ask"], ["askuserquestion", "ask"],
	["todo", "todo"], ["todo_write", "todo"], ["todowrite", "todo"],
]);

export function toolGroup(name: string, command?: string): ClawdToolGroup {
	const key = name.toLowerCase();
	if (key.startsWith("mcp__")) return "magic";
	const group = TOOL_GROUPS.get(key) ?? "other";
	return group === "shell" && command ? shellGroup(command) : group;
}

const GIT_COMMAND = /\bgit\s+(?:commit|push|pull|fetch|merge|rebase|cherry-pick|tag|stash|reset|revert|switch|checkout|clone|am|apply)\b/i;
const INSTALL_COMMAND = /(?:\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|add|remove|rm|uninstall|up|update)\b)|(?:\b(?:pip3?|uv|poetry|conda)\s+(?:install|add|sync|remove|uninstall|update)\b)|(?:\b(?:cargo|go|brew|apt|apt-get|dnf|pacman|winget|choco|gem|composer)\s+(?:install|add|get|upgrade|update)\b)/i;
const SERVER_COMMAND = /(?:\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve)\b)|(?:\b(?:vite|next\s+dev|nuxt\s+dev|nodemon|uvicorn|gunicorn|flask\s+run|python3?\s+-m\s+http\.server|docker\s+compose\s+up)\b)/i;
const TEST_COMMAND = /^\s*(?:\w+=\S+\s+)*(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test(?=[:\s]|$)|(?:(?:npx|pnpm\s+exec|bunx|uv\s+run)\s+)?(?:(?:python3?\s+-m\s+)?(?:pytest|unittest)|jest|vitest|mocha)\b|(?:cargo|go|swift)\s+test\b)/i;
const CHECK_COMMAND = /(?:\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:build|lint|typecheck|check|fmt|format)\b)|(?:\b(?:tsc|make|cargo\s+(?:build|check|clippy)|go\s+(?:build|vet)|swift\s+build|xcodebuild|gradle|mvn)\b)/i;

/** Classify a shell command line; exported so the mapping stays testable. */
export function shellGroup(command: string): ClawdToolGroup {
	if (GIT_COMMAND.test(command)) return "git";
	if (INSTALL_COMMAND.test(command)) return "install";
	if (SERVER_COMMAND.test(command)) return "server";
	if (TEST_COMMAND.test(command)) return "test";
	if (CHECK_COMMAND.test(command)) return "check";
	return "shell";
}

interface LoopSpec {
	name: SpriteName;
	/** First frame shown when the clip starts. */
	start: number;
	/** Frame the loop returns to after `loopTo`. */
	loopFrom: number;
	loopTo: number;
}

function loopOf(name: SpriteName): LoopSpec {
	const { frameCount, loop } = spriteMetadata(name);
	return { name, start: 0, loopFrom: loop?.[0] ?? 0, loopTo: loop?.[1] ?? frameCount - 1 };
}

/** The working loop skips the intro and the settling tail of the 88-frame Desktop clip. */
const DESKTOP: LoopSpec = { name: "Desktop", start: 2, loopFrom: 15, loopTo: 75 };
const SPEAKING = loopOf("Talking");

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

type TestFeedback = "TestPassed" | "TestFailed";

/** One cancellable timer drives idle delays, time-based holds and clip playback. */
export class ClawdAnimation {
	private preferences: ClawdPreferences = { ...DEFAULT_PREFERENCES };
	private pose: ClawdPose = "standing";
	private activity: ClawdActivity = "idle";
	private clip: ClawdClip | undefined;
	private clipOwner: "activity" | "manual" | "test" | undefined;
	/** True while the current clip is a one-shot; loops are safe places to defer an ending. */
	private clipOnce = false;
	private clipStartedAt = 0;
	private pending: { dueAt: number; run: () => void } | undefined;
	private testFeedback: TestFeedback | undefined;
	private agentActive = false;
	private failed = false;
	private readonly tools = new Map<string, { group: ClawdToolGroup; startedAt: number; reportsTestExit: boolean }>();
	private turnTools = 0;
	private turnStartedAt = 0;
	private idleSince = 0;
	private nextBlinkAt = 0;
	private nextActionAt = 0;
	private idleBag: SpriteName[] = [];
	private lastIdleClip: SpriteName | undefined;
	private successes = 0;
	private context = 0;
	private crowdedShown = false;
	private speaking = false;
	private praisePending = false;
	private praiseAt = 0;
	private rotationGroup: ClawdToolGroup | undefined;
	private rotationIndex = 0;
	private rotateAt = 0;
	private readonly now: () => number;
	private readonly contextPercent: (() => number | null) | undefined;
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
	}

	getState(): ClawdState {
		const minis = this.miniClips();
		return {
			...this.preferences,
			enabled: this.preferences.enabled && !this.disposed,
			pose: this.pose,
			activity: this.activity,
			...(this.clip ? { clip: { ...this.clip } } : {}),
			...(minis.length ? { minis } : {}),
		};
	}

	/** Two parallel tools become two half-size Clawds, stepped from the wall clock. */
	private miniClips(): ClawdMini[] {
		if (!this.ready || this.clipOwner === "manual" || this.activity !== "tools" || this.tools.size < 2) return [];
		const now = this.now();
		const frameMs = 1000 / MINI_FPS;
		return [...this.tools.values()].slice(0, 2).map((tool, slot) => {
			const name = TOOL_ROTATION[tool.group][0];
			const { loopFrom, loopTo } = loopOf(name);
			// Keep the intro once, then cycle the main pose without its outro.
			const step = Math.max(0, Math.floor((now - tool.startedAt) / frameMs) + slot * 5);
			const frame = step <= loopTo ? step : loopFrom + (step - loopFrom) % (loopTo - loopFrom + 1);
			return { name, frame };
		});
	}

	start(): void {
		if (this.started || this.disposed) return;
		this.started = true;
		this.refreshContext();
		this.wake();
		this.turnStartedAt = this.now();
		// The footer already paints its initial standing frame; do not redraw it twice.
		// A crowded-context reaction may already own the clip, so only queue when idle and still.
		if (this.activity === "idle" && !this.clip) this.queueIdle();
		else if (this.activity !== "idle") this.enterActivity(true);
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
		this.testFeedback = undefined;
		this.tools.clear();
		this.resetRotation();
		this.turnTools = 0;
		this.turnStartedAt = this.now();
		this.speaking = false;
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
		this.speaking = false;
		this.praisePending = false;
		this.tools.clear();
		// The error one-shot is already playing; do not restart it or turn it into a success.
		if (failed && this.activity === "error" && this.clip?.name === "Facepalm" && this.clipOwner === "activity") return;
		this.activity = aborted ? "interrupted" : failed ? "error" : "success";
		if (this.activity === "success") {
			this.successes += 1;
			// Let a test's actual exit result finish before the turn's separate dance.
			if (this.clipOwner === "test") return;
		} else this.testFeedback = undefined;
		this.enterActivity(true);
	}

	/** The tool name selects the clip; a shell command refines the family; the id keeps parallel tools apart. */
	toolStart(id: string, name = "", command?: string): void {
		this.wake();
		if (this.tools.size === 0) this.resetRotation();
		// A new tool wins over speech or a pending reaction to a previous test.
		this.speaking = false;
		this.testFeedback = undefined;
		const group = toolGroup(name, command);
		// With compound commands the shell exit code can be the status of an
		// unrelated command. Only show a verdict for a standalone test runner.
		const reportsTestExit = group === "test" && command !== undefined && !/[;&|\r\n`<>]|\$\(/.test(command.trim());
		this.tools.set(id, { group, startedAt: this.now(), reportsTestExit });
		this.turnTools += 1;
		this.activity = "tools";
		this.showTools(false);
	}

	toolEnd(id: string, isError: boolean, exitCode?: number): void {
		this.wake();
		const tool = this.tools.get(id);
		this.tools.delete(id);
		if (tool?.reportsTestExit && exitCode !== undefined && this.tools.size === 0 && this.ready) {
			this.testFeedback = isError || exitCode !== 0 ? "TestFailed" : "TestPassed";
			this.activity = this.resumeTarget();
			this.enterActivity(true);
			return;
		}
		if (isError) {
			this.activity = "error";
			this.enterActivity(true);
			return;
		}
		if (!this.agentActive) {
			this.activity = "idle";
			this.enterActivity(true);
			return;
		}
		if (this.tools.size) {
			this.activity = "tools";
			this.showTools(false);
			return;
		}
		this.queueWorkingAfterGap();
	}

	compactStart(): void {
		this.wake();
		this.speaking = false;
		this.testFeedback = undefined;
		this.activity = "compacting";
		this.enterActivity(true);
	}

	compactEnd(willRetry: boolean): void {
		this.wake();
		this.activity = willRetry || this.agentActive ? "working" : "success";
		this.enterActivity(true);
	}

	compactFailed(aborted: boolean): void {
		this.wake();
		this.activity = aborted ? this.resumeTarget() : "error";
		this.enterActivity(true);
	}

	turnError(): void {
		this.wake();
		this.speaking = false;
		this.testFeedback = undefined;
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

	/** Assistant text is streaming: Clawd turns from the desk and talks instead of typing. */
	speechDelta(): void {
		if (!this.agentActive || this.tools.size > 0 || this.activity !== "working") return;
		if (!this.started || this.disposed || !this.preferences.enabled || !this.preferences.motion) return;
		if (this.speaking) return;
		this.speaking = true;
		// A one-shot or a pending test result can finish before speech takes over.
		if (!this.testFeedback && !this.clipOnce) this.switchTo(SPEAKING, false);
	}

	/** The answer stopped streaming: back to the desk (or the tired sway). */
	speechEnd(): void {
		if (!this.speaking) return;
		this.speaking = false;
		if (this.activity !== "working" || !this.ready) return;
		if (!this.testFeedback && !this.clipOnce) this.switchTo(this.workingSpec(), false);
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
		if (this.activity === "idle") this.showCrowded();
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
		if (this.testFeedback) {
			const name = this.testFeedback;
			const show = () => this.playOnce(name, () => this.enterActivity(true), "test");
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
				const name = this.successClip();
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
				this.startLoop(loopOf("Sleeping"));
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
		this.clip = undefined;
		this.clipOwner = undefined;
		this.clipOnce = false;
		this.pending = undefined;
		this.testFeedback = undefined;
		this.pose = "standing";
	}

	private heldLongEnough(): boolean {
		return this.now() >= this.clipStartedAt + HOLD_MS;
	}

	/** Play a one-shot only after the current activity clip has had its hold. */
	private deferOneShot(run: () => void): boolean {
		if (this.turnTools === 0 || this.clipOnce || this.clipOwner !== "activity" || !this.clip || this.heldLongEnough()) return false;
		this.pending = { dueAt: this.clipStartedAt + HOLD_MS, run };
		return true;
	}

	private resumeTarget(): ClawdActivity {
		return this.agentActive ? (this.tools.size ? "tools" : "working") : "idle";
	}

	private successClip(): SpriteName {
		if (this.turnTools >= MILESTONE_TOOLS) return "Confetti";
		if (this.successes % 10 === 0) return "BreakDancing";
		if (this.turnTools === 0 && this.now() - this.turnStartedAt < QUICK_TURN_MS) return "JumpingHappy";
		return "DancingHappy";
	}

	private workingSpec(): LoopSpec {
		// While text streams, Clawd speaks instead of typing.
		if (this.speaking) return SPEAKING;
		return this.tired() ? loopOf("Swaying") : DESKTOP;
	}

	private tired(): boolean {
		return this.now() - this.turnStartedAt >= TIRED_MS;
	}

	private toolsSpec(): LoopSpec {
		const group = [...this.tools.values()].at(-1)?.group ?? "other";
		if (this.rotationGroup !== group) {
			this.rotationGroup = group;
			this.rotationIndex = 0;
			this.rotateAt = this.now() + TOOL_ROTATE_MS;
		}
		const names = TOOL_ROTATION[group];
		const name = names[this.rotationIndex % names.length]!;
		return name === "Desktop" ? DESKTOP : loopOf(name);
	}

	/** Advance a long tool to the next scene in its family, once per rotation window. */
	private advanceRotation(): boolean {
		if (this.activity !== "tools" || this.now() < this.rotateAt) return false;
		const group = [...this.tools.values()].at(-1)?.group;
		if (!group || group !== this.rotationGroup) return false;
		if (TOOL_ROTATION[group].length < 2) return false;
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
		if (!this.ready) {
			this.leaveClip();
			this.changed();
			return;
		}
		const spec = this.toolsSpec();
		// A tool of the same family (or another one during the gap) keeps the running
		// loop; restarting it at frame 0 would look like a flicker.
		if (this.clip?.name === spec.name && this.clipOwner === "activity") {
			this.pending = undefined;
			return;
		}
		// Entering work is immediate; the hold only protects tool-to-tool switches.
		const holdingWorking = this.clip?.name === DESKTOP.name || this.clip?.name === "Swaying" || this.clip?.name === SPEAKING.name;
		if (immediate || !this.clip || this.clipOnce || holdingWorking || this.clipOwner !== "activity" || this.heldLongEnough()) {
			this.startLoop(spec);
			return;
		}
		this.pending = { dueAt: this.clipStartedAt + HOLD_MS, run: () => this.startLoop(spec) };
	}

	/** After the last tool, a short gap keeps the tool clip on screen before the working loop returns. */
	private queueWorkingAfterGap(): void {
		// The activity is already the model's; only the clip waits out the gap, so a
		// pause or reload during it resumes the working loop instead of a stale tool.
		this.activity = "working";
		if (!this.ready) {
			this.leaveClip();
			this.changed();
			return;
		}
		const run = () => this.startLoop(this.workingSpec());
		if (!this.clip || this.clipOwner !== "activity") {
			run();
			return;
		}
		// Respect both the minimum visibility and the short between-tools gap.
		this.pending = { dueAt: Math.max(this.clipStartedAt + HOLD_MS, this.now() + TOOL_GAP_MS), run };
	}

	private switchTo(spec: LoopSpec, immediate: boolean): void {
		if (immediate || !this.clip || this.clipOwner !== "activity" || this.heldLongEnough()) {
			this.startLoop(spec);
			return;
		}
		this.pending = { dueAt: this.clipStartedAt + HOLD_MS, run: () => this.startLoop(spec) };
	}

	private startLoop(spec: LoopSpec): void {
		if (!this.ready) {
			this.leaveClip();
			this.changed();
			return;
		}
		this.clipOnce = false;
		this.clearTimer();
		this.pending = undefined;
		this.clipStartedAt = this.now();
		const metadata = spriteMetadata(spec.name);
		const show = (frame: number): void => {
			this.clip = { name: spec.name, frame };
			this.clipOwner = "activity";
			this.changed();
			this.after(spriteFrameMs(metadata, frame), () => {
				if (this.applyPending()) return;
				if (this.advanceRotation()) return;
				if (this.checkTired()) return;
				show(frame >= spec.loopTo ? spec.loopFrom : frame + 1);
			});
		};
		show(spec.start);
	}

	private checkTired(): boolean {
		if (this.activity !== "working" || this.clip?.name !== "Desktop" || !this.tired()) return false;
		this.startLoop(loopOf("Swaying"));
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
		if (roll < GLANCE_CHANCE) {
			this.playBuiltin(roll < GLANCE_CHANCE / 2 ? "look-left" : "look-right", 650);
			return;
		}
		this.playOnce(this.drawIdleClip(), () => this.enterActivity(true));
	}

	/** One entry per bundled clip, without replacement until the round ends. */
	private drawIdleClip(): SpriteName {
		if (this.idleBag.length === 0) {
			const bag = [...SPRITE_NAMES];
			const first = bag.length - 1; // pop() plays this one first.
			for (let i = first; i > 0; i--) {
				const j = Math.floor(this.random() * (i + 1));
				[bag[i], bag[j]] = [bag[j]!, bag[i]!];
			}
			// The last clip of the previous round must not immediately play again.
			if (first > 0 && bag[first] === this.lastIdleClip) {
				const j = Math.floor(this.random() * first);
				[bag[first], bag[j]] = [bag[j]!, bag[first]!];
			}
			this.idleBag = bag;
		}
		const clip = this.idleBag.pop()!;
		this.lastIdleClip = clip;
		return clip;
	}

	private playBuiltin(pose: ClawdPose, durationMs: number): void {
		this.clipOnce = false;
		this.clearTimer();
		this.pending = undefined;
		this.testFeedback = undefined;
		this.clip = undefined;
		this.clipOwner = undefined;
		this.pose = pose;
		this.changed();
		this.after(durationMs, () => {
			this.pose = "standing";
			this.enterActivity(true);
		});
	}

	private playOnce(name: SpriteName, done: () => void, owner: "activity" | "manual" | "test" = "activity"): void {
		this.clipOnce = true;
		this.clearTimer();
		this.pending = undefined;
		this.testFeedback = undefined;
		const metadata = spriteMetadata(name);
		const show = (frame: number): void => {
			this.clip = { name, frame };
			this.clipOwner = owner;
			this.changed();
			this.after(spriteFrameMs(metadata, frame), () => {
				if (frame + 1 < metadata.frameCount) show(frame + 1);
				else {
					this.clip = undefined;
					this.clipOwner = undefined;
					this.pose = "standing";
					this.changed();
					done();
				}
			});
		};
		show(0);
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