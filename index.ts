import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ClawdAnimation, type Schedule } from "./animation.ts";
import { FooterPlacement } from "./footer-adapter.ts";
import { SPRITE_NAMES, spriteMetadata } from "./sprite-catalog.ts";
import { PREFERENCES_ENTRY, readPreferences } from "./preferences.ts";
import { todoResultCue } from "./todo-feedback.ts";

export interface ClawdExtensionOptions {
	schedule?: Schedule;
	random?: () => number;
	now?: () => number;
}

const PLAY_OPTIONS = SPRITE_NAMES.map(name => {
	const keys = [name.toLowerCase()];
	const source = spriteMetadata(name).clawd400;
	if (source) {
		const id = String(source.id);
		const padded = id.padStart(3, "0");
		keys.push(source.slug, id, `#${id}`);
		if (padded !== id) keys.push(padded, `#${padded}`);
	}
	return { name, keys };
});

function playTerm(value: string): string {
	return value.trim().toLowerCase();
}

/** Only the shell's structured result can produce an exit verdict or publish receipt. */
function shellOutcome(result: unknown): { exitCode?: number; output?: string } {
	if (!result || typeof result !== "object" || !("structuredContent" in result)) return {};
	const data = result.structuredContent;
	if (!data || typeof data !== "object") return {};
	return {
		exitCode: "exit_code" in data && typeof data.exit_code === "number" && Number.isInteger(data.exit_code) ? data.exit_code : undefined,
		output: "output" in data && typeof data.output === "string" ? data.output : undefined,
	};
}

/** Export the factory for lifecycle tests without a terminal or a model request. */
export function createClawdExtension(options: ClawdExtensionOptions = {}) {
	return function clawdExtension(pi: ExtensionAPI): void {
		let animation: ClawdAnimation | undefined;
		let placement: FooterPlacement | undefined;
		let mountedAnimation: ClawdAnimation | undefined;
		let reloaded = false;

		const dispose = (): void => {
			animation?.dispose();
			placement?.dispose();
			animation = undefined;
			placement = undefined;
			mountedAnimation = undefined;
		};

		pi.registerShortcut("ctrl+alt+c", {
			description: "Pet Clawd",
			handler: () => { animation?.pet(); },
		});

		pi.on("session_start", (event, ctx) => {
			dispose();
			if (ctx.mode !== "tui") return;
			reloaded = event.reason === "reload";
			const next = new ClawdAnimation(() => placement?.refresh(), options.schedule, options.random, {
				now: options.now,
				compactIdle: () => placement?.editorLimitsClips() ?? false,
				contextPercent: () => {
					try {
						return ctx.getContextUsage()?.percent ?? null;
					} catch {
						return null;
					}
				},
			});
			next.setPreferences(readPreferences(ctx.sessionManager.getBranch()));
			animation = next;
			// Capture only a later custom footer factory. pi-cc-clawd must precede
			// pi-cc-extensions for this native integration; otherwise we use a widget.
			placement = new FooterPlacement(ctx, next, options.now);
			placement.prepare();
		});

		// All session_start handlers have finished: integrate without rebuilding
		// the prompt editor or replacing another extension's footer factory.
		pi.on("resources_discover", (_event, ctx) => {
			const next = animation;
			if (ctx.mode !== "tui" || !next || !placement || mountedAnimation === next) return;
			placement.mountDefault();
			mountedAnimation = next;
			next.start(reloaded);
		});

		pi.on("agent_start", () => animation?.agentStart());
		pi.on("agent_settled", event => {
			animation?.refreshContext();
			animation?.agentSettled(event.aborted);
		});
		pi.on("ui_prompt_start", () => animation?.uiPromptStart());
		pi.on("ui_prompt_end", () => animation?.uiPromptEnd());
		pi.on("tool_execution_start", event => animation?.toolStart(event.toolCallId, event.toolName, event.args, event.parentToolCallId));
		pi.on("tool_execution_end", event => {
			if (!animation) return;
			const ran = typeof event.durationMs === "number" && Number.isFinite(event.durationMs) && event.durationMs >= 0;
			const cue = !event.isError && event.toolName?.toLowerCase() === "todo" ? todoResultCue(event.result) : undefined;
			const { exitCode, output } = shellOutcome(event.result);
			animation.toolEnd(event.toolCallId, event.isError, exitCode, { ran, cue, shellOutput: output });
		});
		pi.on("message_update", event => {
			switch (event.assistantMessageEvent?.type) {
				case "thinking_start":
				case "thinking_delta": animation?.setWorkingPhase("thinking"); break;
				case "text_delta": animation?.setWorkingPhase("speaking"); break;
				case "thinking_end": animation?.finishWorkingPhase("thinking"); break;
				case "text_end": animation?.finishWorkingPhase("speaking"); break;
			}
		});
		pi.on("message_end", event => {
			if (event.message.role === "assistant") animation?.setWorkingPhase("generating");
		});
		pi.on("input", event => animation?.userInput(event.text));
		pi.on("turn_end", event => {
			animation?.refreshContext();
			if (event.outcome === "error") animation?.turnError();
		});
		pi.on("session_before_compact", () => animation?.compactStart());
		pi.on("session_compact", event => animation?.compactEnd(event.willRetry));
		pi.on("session_compact_failed", event => animation?.compactFailed(event.aborted));

		pi.on("session_tree", (_event, ctx) => {
			if (ctx.mode === "tui") {
				animation?.setPreferences(readPreferences(ctx.sessionManager.getBranch()));
			}
		});
		pi.on("session_shutdown", dispose);

		pi.registerCommand("clawd", {
			description: "Control Clawd: on, off, pause, resume, blink, pet, or play a bundled animation",
			getArgumentCompletions: (prefix) => {
				if (prefix.startsWith("play ")) {
					const term = playTerm(prefix.slice(5));
					const items = PLAY_OPTIONS.filter(({ keys }) => keys.some(key => key.startsWith(term)));
					return items.length ? items.map(({ name }) => ({ value: "play " + name, label: name })) : null;
				}
				const items = ["on", "off", "pause", "resume", "blink", "pet", "play"].filter((value) => value.startsWith(prefix));
				return items.length ? items.map((value) => ({ value, label: value })) : null;
			},
			handler: async (args, ctx) => {
				if (ctx.mode !== "tui" || !animation) return;
				const state = animation.getState();
				const preferences = { enabled: state.enabled, motion: state.motion };
				const input = args.trim();
				if (/^play(?:\s|$)/.test(input)) {
					const requested = playTerm(input.slice(4));
					const name = PLAY_OPTIONS.find(({ keys }) => keys.includes(requested))?.name;
					if (!name) {
						ctx.ui.notify("Usage: /clawd play <name, Clawd 400 slug, or #ID>; e.g. /clawd play dev_todo", "info");
					} else if (!animation.playClip(name)) {
						ctx.ui.notify(animation.getState().enabled ? "Clawd is not ready yet; try again after startup." : "Enable Clawd before playing an animation.", "info");
					}
					return;
				}
				switch (input) {
					case "": preferences.enabled = !preferences.enabled; break;
					case "on": preferences.enabled = true; break;
					case "off": preferences.enabled = false; break;
					case "pause": preferences.motion = false; break;
					case "resume": preferences.motion = true; preferences.enabled = true; break;
					case "blink": animation.blink(); return;
					case "pet": if (!animation.pet()) ctx.ui.notify("Enable Clawd before petting it.", "info"); return;
					default:
						ctx.ui.notify("Usage: /clawd [on|off|pause|resume|blink|pet|play <animation>]", "info");
						return;
				}
				if (preferences.enabled === state.enabled && preferences.motion === state.motion) return;
				animation.setPreferences(preferences);
				// Custom entries are local preferences, not messages or model context.
				pi.appendEntry(PREFERENCES_ENTRY, preferences);
			},
		});
	};
}

export default createClawdExtension();
