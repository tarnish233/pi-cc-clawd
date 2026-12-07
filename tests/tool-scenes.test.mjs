import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";
const { toolScene, toolResultCue } = await load("tool-scenes.ts");

function result(command, exitCode = 0, isError = false, output) {
	return toolResultCue(toolScene("bash", { command }), isError, exitCode, undefined, output);
}

const stageId = "12345678-1234-4abc-8def-1234567890ab";
const stageReceipt = `Staged package ${stageId} approved and published successfully.`;
const publishReceipt = "+ @example/bundle@1.2.3";

test("shell completion cues require a supported standalone mutation and a real zero exit", () => {
	for (const [command, expected, output] of [
		["git restore -- src/index.ts", "Undo"], ["git -C 'work tree' revert HEAD", "Undo"],
		["git apply change.patch", { name: "PatchCrack", from: 0, through: 12 }],
		["patch -p1 -i change.patch", { name: "PatchCrack", from: 0, through: 12 }],
		["npm publish --dry-run=false", "ShipIt", publishReceipt], ["npm publish './bundle.tgz' --no-dry-run --tag beta", "ShipIt", publishReceipt],
		[`npm stage approve ${stageId}`, "ShipIt", stageReceipt], ["gh release create v1.2.3 --generate-notes", "ShipIt"],
	]) {
		assert.deepEqual(result(command, 0, false, output), expected, command);
		const scene = toolScene("bash", { command });
		assert.equal(toolResultCue(scene, false, undefined, undefined, output), undefined, `${command}: unknown exit`);
		assert.equal(result(command, 1, false, output), undefined, `${command}: nonzero exit`);
		assert.equal(result(command, 0, true, output), undefined, `${command}: tool error`);
	}
});

test("drafts, staging, dry runs, previews and ambiguous commands never report a completed mutation", () => {
	for (const command of [
		"git push", "git restore -p src/index.ts", "git restore -qp src/index.ts", "git revert --abort", "git revert --continue",
		"git apply --check change.patch", "git apply '--check' change.patch", "git apply --st change.patch", "git apply --no-apply change.patch",
		"git apply --stat change.patch", "patch -C -p1 -i change.patch", "patch --dry-run -i change.patch", "git apply --allow-empty change.patch",
		"git apply change.patch && printf done", "echo 'git revert HEAD'", "cd project && git restore -- index.ts",
		"npm publish", "npm publish --dry-run", "npm_config_dry_run=true npm publish --json", "npm publish -- --dry-run=false", "npm publish --no-dry-run --dry-run=true",
		"npm publish --dry-run=false --dry-r", "npm publish --dry-run=false --help", "npm stage publish", "npm stage approve not-a-uuid",
		`npm stage approve ${stageId} --dry-run`, "gh release create v1.2.3 --draft", "gh release create v1.2.3 -d", "gh release upload v1.2.3 bundle.tgz",
	]) assert.equal(result(command, 0, false, `${publishReceipt}\n${stageReceipt}`), undefined, command);
});

test("npm requires a positive publish receipt as well as an executing command", () => {
	const publish = "npm publish --dry-run=false";
	const approve = `npm stage approve ${stageId}`;
	for (const flag of ["--versions", "--usage", "--version", "-v"]) {
		assert.equal(result(`${publish} ${flag}`, 0, false, publishReceipt), undefined, flag);
		assert.equal(result(`${approve} ${flag}`, 0, false, stageReceipt), undefined, flag);
	}
	assert.equal(result(publish), undefined);
	assert.equal(result(approve, 0, false, publishReceipt), undefined);
	assert.equal(result(publish, 0, false, "Usage: npm publish <package-spec>"), undefined);
	assert.equal(result(publish, 0, false, '{"npm":"11.20.0","node":"26.13.1"}'), undefined);
	const json = { id: "@example/bundle@1.2.3", name: "@example/bundle", version: "1.2.3", integrity: "sha512-AbCdEf=" };
	assert.equal(result(`${publish} --json`, 0, false, JSON.stringify({ [json.name]: json })), "ShipIt");
	assert.equal(result(`${publish} --json`, 0, false, JSON.stringify({ ...json, stageId })), undefined);
});

test("help, versions and list-only test invocations cannot produce a passing badge", () => {
	for (const command of ["node --test --help", "node --test --version", "node --test -v", "npm test -- --help",
		"npm test --usage", "go test -list=.", "pnpm exec vitest --help", "pytest --collect-only", "jest --listTests"]) {
		assert.equal(toolScene("bash", { command }).group, "test", command);
		assert.equal(result(command), undefined, command);
	}
	for (const command of ["node --test", "npm test", "go test -v", "pytest -v"]) assert.equal(result(command), "TestPassed", command);
});

test("a missing test script or an empty run cannot produce a passing badge", () => {
	for (const command of [
		"npm test --if-present", "npm run test --if-present", "pnpm test --if-present", "yarn test --if-present",
		"npm test -- --if-present", "jest --passWithNoTests", "vitest run --passWithNoTests", "vitest run --pass-with-no-tests",
	]) {
		assert.equal(toolScene("bash", { command }).group, "test", command);
		assert.equal(result(command, 0, false, ""), undefined, command);
	}
});

test("general URL arguments are not parsed for receipts and direct Vite builds are not servers", () => {
	assert.deepEqual(toolScene("bash", { command: "curl https://example.org/v1/items?tag=docs" }), { group: "shell", result: undefined });
	for (const [command, group] of [["vite build", "check"], ["vite", "server"], ["vite dev", "server"], ["vite preview", "server"]]) {
		assert.equal(toolScene("bash", { command }).group, group, command);
	}
});

test("only the canonical write tool can report a save, and only if it executed successfully", () => {
	const write = toolScene("Write", { path: "README.md" });
	assert.equal(toolResultCue(write, false, undefined, true), "FileSaved");
	assert.equal(toolResultCue(write, false, undefined, false), undefined);
	assert.equal(toolResultCue(write, true, undefined, true), undefined);
	assert.equal(toolResultCue(toolScene("edit"), false, undefined, true), undefined);
});
