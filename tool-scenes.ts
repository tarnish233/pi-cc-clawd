import type { SpriteName } from "./sprite-catalog.ts";

export type ClawdToolGroup =
	| "read" | "docs" | "scan" | "edit" | "shell" | "git" | "merge" | "blame" | "install" | "server" | "logs"
	| "test" | "check" | "debug" | "deploy" | "search" | "agent" | "review" | "ask" | "todo" | "codemode" | "magic" | "other";

/** A one-shot may use a safe span without changing the full catalogue clip. */
export type ClipCue = SpriteName | { name: SpriteName; from: number; through: number; lastFrameMs?: number };
type ResultScene = "test" | "save" | "undo" | "patch" | "publish" | "npm-publish" | "npm-approve";

export interface ToolScene {
	group: ClawdToolGroup;
	result?: ResultScene;
}

export type ToolPlaylist = readonly [SpriteName, ...SpriteName[]];
interface ToolAnimation {
	/** Interchangeable openings; pick one once per tool family per Agent run. */
	readonly choices: ToolPlaylist;
	/** Scenes that only enter the rotation while a tool keeps running. */
	readonly later?: readonly SpriteName[];
}

export const TOOL_ANIMATIONS: Readonly<Record<ClawdToolGroup, ToolAnimation>> = {
	read: { choices: ["Reading", "ReadStack", "ReadingGlasses"], later: ["DocsScroll"] },
	docs: { choices: ["ReadStack", "Reading", "ReadingGlasses"], later: ["DocsScroll"] },
	scan: { choices: ["LookingAround", "BugHunt", "Detective"], later: ["Turning"] },
	edit: { choices: ["Refactor", "Laptop"] }, // #183 dev_refactor
	shell: { choices: ["Running"], later: ["CrabWalking"] },
	git: { choices: ["GitGraph"] }, // #182 dev_git_graph
	merge: { choices: ["GitMerge"] }, // #181 dev_git_merge
	blame: { choices: ["GitBlame"] }, // #211 dev_git_blame
	install: { choices: ["Unpacking"], later: ["HeavyDependencies"] },
	server: { choices: ["Desktop"], later: ["LogScroll"] },
	logs: { choices: ["LogScroll"] }, // #175 dev_log_scroll
	test: { choices: ["TestTubes"], later: ["LookingAroundEyesOnly"] },
	check: { choices: ["WrenchGear"], later: ["Running"] }, // #191 dev_wrench_gear
	debug: { choices: ["DebugStep", "RubberDuck"] }, // #223 dev_step_debug / #184 dev_rubber_duck
	deploy: { choices: ["DeployRocket"] }, // #180 dev_deploy_rocket
	search: { choices: ["WifiSearch", "LookingAroundEyesOnly"] },
	agent: { choices: ["PairProgram"], later: ["Waving"] }, // #194 dev_pair_program
	review: { choices: ["CodeReview", "ReadingGlasses"] }, // #195 dev_red_pen, not #193 LGTM
	ask: { choices: ["Sign"], later: ["Pointing"] },
	todo: { choices: ["TodoChecklist"] }, // #200 dev_todo
	codemode: { choices: ["RobotArm"] }, // #209 dev_robot_arm
	magic: { choices: ["Spark", "WizardSpell"] },
	other: { choices: ["CrabWalking"], later: ["Running"] },
};

const TOOL_GROUPS: ReadonlyMap<string, ClawdToolGroup> = new Map([
	["read", "read"], ["notebookread", "read"], ["grep", "scan"], ["find", "scan"], ["ls", "scan"],
	["edit", "edit"], ["write", "edit"], ["multiedit", "edit"], ["notebookedit", "edit"],
	["bash", "shell"], ["powershell", "shell"], ["bashoutput", "shell"], ["killshell", "shell"],
	["web_search", "search"], ["websearch", "search"], ["fetch_content", "search"], ["webfetch", "search"],
	["agent", "agent"], ["task", "agent"], ["subagent", "agent"], ["sendmessage", "agent"],
	["review", "review"], ["code_review", "review"], ["review_subagent", "review"],
	["ask_user_question", "ask"], ["askuserquestion", "ask"],
	["todo", "todo"], ["todo_write", "todo"], ["todowrite", "todo"], ["codemode", "codemode"],
]);

const WORKDIR_PREFIX = /^cd[ \t]+(?:--[ \t]+)?(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s;&|'"\\<>`]+)[ \t]*&&\s*/;
const ENV_PREFIX = /^(?:[A-Za-z_]\w*=(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s;&|'"\\]*)[ \t]+)+/;
const GIT_VERB = /^git[ \t]+(?:(?:-C|-c)[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s;&|'"\\]+)[ \t]+)*([a-z-]+)(?=$|[\s;&|])/i;
const GIT_COMMAND = /^git(?=$|[\s;&|])/i;
const INSTALL_COMMAND = /^(?:(?:npm|pnpm|yarn|bun)[ \t]+(?:i|install|add|remove|rm|uninstall|up|update)|(?:pip3?|uv|poetry|conda)[ \t]+(?:install|add|sync|remove|uninstall|update)|(?:cargo|go|brew|apt|apt-get|dnf|pacman|winget|choco|gem|composer)[ \t]+(?:install|add|get|upgrade|update))(?=$|[\s;&|])/i;
const SERVER_COMMAND = /^(?:(?:npm|pnpm|yarn|bun)[ \t]+(?:run[ \t]+)?(?:dev|start|serve)|vite|next[ \t]+dev|nuxt[ \t]+dev|nodemon|uvicorn|gunicorn|flask[ \t]+run|python3?[ \t]+-m[ \t]+http\.server|docker[ \t]+compose[ \t]+up)(?=$|[:\s;&|])/i;
const LOG_COMMAND = /^(?:tail|journalctl|(?:docker(?:[ \t]+compose)?|kubectl)[ \t]+logs)(?=$|[\s;&|])/i;
const TEST_COMMAND = /^(?:(?:npm|pnpm|yarn|bun)[ \t]+(?:run[ \t]+)?test(?=$|[:\s;&|])|(?:(?:npx|pnpm[ \t]+exec|bunx|uv[ \t]+run)[ \t]+)?(?:(?:python3?[ \t]+-m[ \t]+)?(?:pytest|unittest)|jest|vitest|mocha)(?=$|[\s;&|])|(?:(?:cargo|go|swift|deno)[ \t]+test|node[ \t]+--test)(?=$|[\s;&|]))/i;
const CHECK_COMMAND = /^(?:(?:npm|pnpm|yarn|bun)[ \t]+(?:run[ \t]+)?(?:build|lint|typecheck|check|fmt|format)|(?:vite|next|swift)[ \t]+build|tsc|make|cargo[ \t]+(?:build|check|clippy)|go[ \t]+(?:build|vet)|xcodebuild|gradle|mvn)(?=$|[:\s;&|])/i;
const DEBUG_COMMAND = /^(?:gdb|lldb|dlv[ \t]+(?:debug|test|exec|attach)|(?:python3?[ \t]+-m[ \t]+)?pdb)(?=$|[\s;&|])/i;
const DEPLOY_COMMAND = /^(?:(?:npm|pnpm|yarn|bun)[ \t]+(?:run[ \t]+)?deploy|(?:vercel|netlify|firebase|fly|flyctl)[ \t]+deploy)(?=$|[:\s;&|])/i;

function invocationOf(trimmed: string): string {
	return trimmed.replace(WORKDIR_PREFIX, "").replace(ENV_PREFIX, "");
}

/** Match the first work command, not words found in arguments or later segments. */
function classifyInvocation(invocation: string, gitVerb?: string): ClawdToolGroup {
	if (gitVerb === "merge" || gitVerb === "blame") return gitVerb;
	if (GIT_COMMAND.test(invocation)) return "git";
	if (INSTALL_COMMAND.test(invocation)) return "install";
	if (CHECK_COMMAND.test(invocation)) return "check";
	if (SERVER_COMMAND.test(invocation)) return "server";
	if (LOG_COMMAND.test(invocation)) return "logs";
	if (TEST_COMMAND.test(invocation)) return "test";
	if (DEBUG_COMMAND.test(invocation)) return "debug";
	if (DEPLOY_COMMAND.test(invocation)) return "deploy";
	return "shell";
}

export function shellGroup(command: string): ClawdToolGroup {
	const invocation = invocationOf(command.trim());
	return classifyInvocation(invocation, invocation.match(GIT_VERB)?.[1]?.toLowerCase());
}

const BARE_NON_LITERAL = /[\s\\$*?\[\]#~{}!]/;
const separator = (c: string) => c === " " || c === "\t";

/** Scan literal shell words in one pass. Ambiguous syntax never produces a result cue. */
function literalArgs(input: string): string[] | undefined {
	const args: string[] = [];
	let i = 0;
	while (i < input.length) {
		if (separator(input[i]!)) { i++; continue; }
		let word = "";
		while (i < input.length && !separator(input[i]!)) {
			const c = input[i]!;
			if (c === "'" || c === '"') {
				const end = input.indexOf(c, i + 1);
				if (end < 0) return undefined;
				const part = input.slice(i + 1, end);
				if (c === '"' && /[\\$]/.test(part)) return undefined;
				word += part;
				i = end + 1;
			} else {
				const start = i;
				do {
					if (BARE_NON_LITERAL.test(input[i]!)) return undefined;
					i++;
				} while (i < input.length && !separator(input[i]!) && input[i] !== "'" && input[i] !== '"');
				word += input.slice(start, i);
			}
		}
		args.push(word);
	}
	return args;
}

/** Git and npm may accept abbreviated long options; exclude ambiguous modes too. */
function longMode(value: string, modes: readonly string[]): boolean {
	const flag = value.split("=", 1)[0]!;
	return flag.startsWith("--") && flag.length > 2 && modes.some(mode => mode.startsWith(flag));
}

const RELEASE_OR_PATCH = /^(?:patch|gh[ \t]+release[ \t]+create|npm[ \t]+(?:publish|stage[ \t]+approve))(?=$|[ \t])/;
const STAGE_ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const INFO_MODES = ["--help", "--version", "--versions", "--usage"];
/** Informational, collection-only or "no tests, still exit 0" modes run no tests. */
const NON_RUNNING_TEST_MODES = [
	"--list", "--list-tests", "--listTests", "--collect-only", "--collectonly", "--dry-run", "--no-run",
	// npm/pnpm/yarn skip a missing test script and exit 0; jest/vitest pass with no tests.
	"--if-present", "--passWithNoTests", "--pass-with-no-tests",
];
const DRY_MODES = ["--dry-run", "--no-dry-run"];

function infoOnly(arg: string): boolean {
	return /^(?:-h|-\?|-V|-help|-version)(?:$|=)/.test(arg) || longMode(arg, INFO_MODES);
}

function shellResult(command: string, invocation: string, git: RegExpMatchArray | null, group: ClawdToolGroup): ResultScene | undefined {
	const verb = git?.[1];
	if (group !== "test" && verb !== "apply" && verb !== "restore" && verb !== "revert" && !RELEASE_OR_PATCH.test(invocation)) return undefined;
	// A pipeline or compound command can return the status of an unrelated command.
	if (/[;&|\r\n`<>]|\$\(/.test(command)) return undefined;
	const words = literalArgs(git ? invocation.slice(git[0].length) : invocation);
	if (!words) return undefined;
	const stop = words.indexOf("--");
	const options = stop < 0 ? words : words.slice(0, stop);
	if (group === "test") {
		// npm test -- --help forwards the option to the runner, so check both sides of --.
		if (words.some(arg => infoOnly(arg) || /^-list(?:$|=)/.test(arg) || longMode(arg, NON_RUNNING_TEST_MODES))) return undefined;
		// pytest/go test -v is verbose, not a version query.
		return (words[0] === "node" || words[0] === "npm") && options.includes("-v") ? undefined : "test";
	}
	if (options.some(infoOnly)) return undefined;
	if (verb === "apply" || !git && words[0] === "patch") {
		return options.some(arg => longMode(arg, ["--check", "--stat", "--numstat", "--summary", "--dry-run", "--no-run", "--no-apply", "--merge", "--allow-empty"])
			|| !git && /^-[^-]*[CSv]/.test(arg)) ? undefined : "patch";
	}
	if (verb === "restore" || verb === "revert") {
		return options.some(arg => longMode(arg, ["--abort", "--quit", "--skip", "--continue", "--patch", "--dry-run"])
			|| /^-[^-]*p/.test(arg)) ? undefined : "undo";
	}
	if (words[0] === "gh" && words[3] && !words[3].startsWith("-")) {
		return options.some(arg => longMode(arg, ["--draft", "--dry-run"]) || /^-[^-]*d/.test(arg)) ? undefined : "publish";
	}
	if (words[0] !== "npm" || options.includes("-v")) return undefined;
	if (words[1] === "stage" && words[2] === "approve" && STAGE_ID.test(words[3] ?? "")) {
		return options.some(arg => longMode(arg, ["--dry-run"])) ? undefined : "npm-approve";
	}
	// npm's configured dry-run can exit zero and emit the same receipt as a publish.
	const dryOptions = options.filter(arg => longMode(arg, DRY_MODES));
	if (words[1] === "publish" && dryOptions.length > 0 && dryOptions.every(arg => arg === "--dry-run=false" || arg === "--no-dry-run")) return "npm-publish";
	return undefined;
}

const PUBLISHED_PACKAGE = /^\+[ \t]+(?:@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+(?:[-+][\w.+-]+)?[ \t]*$/m;
const APPROVED_STAGE = /^Staged package [\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12} approved and published successfully\.[ \t]*$/im;

function isNpmReceipt(value: unknown): boolean {
	if (!value || typeof value !== "object") return false;
	const { id, name, version, integrity, stageId } = value as Record<string, unknown>;
	return typeof name === "string" && typeof version === "string" && id === `${name}@${version}`
		&& typeof integrity === "string" && /^(?:sha1|sha512)-/.test(integrity) && stageId === undefined;
}

function npmPublished(output: string | undefined): boolean {
	if (!output) return false;
	if (PUBLISHED_PACKAGE.test(output)) return true;
	const text = output.trimStart();
	if (text[0] !== "{" && text[0] !== "[") return false;
	try {
		const json: unknown = JSON.parse(text);
		// npm may return one receipt or key receipts by package name.
		return isNpmReceipt(json) || !!json && typeof json === "object" && Object.values(json).some(isNpmReceipt);
	} catch {
		return false;
	}
}

export function toolScene(name: string, args: unknown): ToolScene {
	const key = name.toLowerCase();
	const input = args && typeof args === "object" ? args as Record<string, unknown> : {};
	if (key === "subagent" && input.mode === "review") return { group: "review" };
	if (key === "write") return { group: "edit", result: "save" };
	const group = key.startsWith("mcp__") ? "magic" : TOOL_GROUPS.get(key) ?? "other";
	if (group === "read" && typeof input.path === "string" && /(?:\.(?:md|mdx|rst|adoc)|(?:^|[\\/])(?:README|CHANGELOG))$/i.test(input.path)) return { group: "docs" };
	if (group !== "shell") return { group };
	const command = [input.command, input.cmd].find((value): value is string => typeof value === "string" && value.trim() !== "");
	if (!command) return { group };
	const trimmed = command.trim();
	const invocation = invocationOf(trimmed);
	const git = invocation.match(GIT_VERB);
	const shell = classifyInvocation(invocation, git?.[1]?.toLowerCase());
	return { group: shell, result: shellResult(trimmed, invocation, git, shell) };
}

export function toolResultCue(scene: ToolScene, isError: boolean, exitCode?: number, ran?: boolean, shellOutput?: string): ClipCue | undefined {
	if (scene.result === "test" && exitCode !== undefined) return isError || exitCode !== 0 ? "TestFailed" : "TestPassed";
	if (isError) return undefined;
	if (scene.result === "save") return ran ? "FileSaved" : undefined;
	if (exitCode !== 0) return undefined;
	switch (scene.result) {
		case "undo": return "Undo";
		case "patch": return { name: "PatchCrack", from: 0, through: 12 }; // before the crack reappears
		case "publish": return "ShipIt";
		case "npm-publish": return npmPublished(shellOutput) ? "ShipIt" : undefined;
		case "npm-approve": return shellOutput && APPROVED_STAGE.test(shellOutput) ? "ShipIt" : undefined;
	}
}
