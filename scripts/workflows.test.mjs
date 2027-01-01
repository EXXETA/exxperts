// What GitHub's runs may do, here and in the public repository.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

const folder = new URL("../.github/workflows/", import.meta.url);
const read = (name) => parse(fs.readFileSync(new URL(name, folder), "utf8"));
const files = fs.readdirSync(folder);

test("the public repository's rule finds its three checks, and every pushed change of main is tried", () => {
	const { on, jobs } = read("ci.yml");
	assert.deepEqual(on.push, { branches: ["main"] }, "a version's tag is on a commit of main, which had its run");
	assert.ok("pull_request" in on && !("pull_request_target" in on), "a stranger's change never runs with this repository's rights");
	assert.deepEqual(Object.keys(jobs), ["build-and-smoke"]);
	assert.match(jobs["build-and-smoke"].strategy.matrix.os, /'\["ubuntu-latest","macos-latest","windows-latest"\]'/);
	assert.equal(jobs["build-and-smoke"].name, undefined, "its name is the job's and the system's");
});

test("actions are fixed to one commit, and only the signing job may ask for a sign-in", () => {
	for (const file of fs.readdirSync(new URL("../.github/workflows/", import.meta.url))) {
		const workflow = read(file);
		assert.deepEqual(workflow.permissions, { contents: "read" }, file);
		for (const [name, job] of Object.entries(workflow.jobs)) {
			for (const { uses } of [job, ...(job.steps ?? [])]) if (uses) assert.match(uses, /@[0-9a-f]{40}$/, `${file}, ${name}`);
			assert.equal(Boolean(job.permissions?.["id-token"]), file === "release.yml" && name === "desktop-app-windows", `${file}, ${name}`);
		}
	}
});

test("a release waits for a green run of every check on its own commit", () => {
	const { jobs } = read("release.yml"), gate = jobs["all-checks-green"];
	assert.ok(jobs.publish.needs.includes("all-checks-green"));
	assert.match(jobs.publish.if, /&& needs\.all-checks-green\.result == 'success'/, "publish runs on after a failure further up, so it has to ask");
	assert.match(gate.steps[0].run, /full\.yml\/runs\?head_sha=\$GITHUB_SHA&status=success/);
	assert.match(gate.steps[0].run, /display_title == "All checks"/);
	assert.match(read("full.yml")["run-name"], /inputs\.systems == 'all' && !inputs\.words && 'All checks'/);
});

test("a private repository can rehearse a release, but never sign or make one", () => {
	const { jobs } = read("release.yml");
	assert.match(jobs.publish.if, /&& !github\.event\.repository\.private/);
	assert.match(jobs["desktop-app-windows"].environment, /!github\.event\.repository\.private && 'production-signing'/);
	for (const step of jobs["desktop-app-windows"].steps) if (/azure\/login/.test(step.uses ?? "") || /--sign-windows/.test(step.run ?? "")) assert.equal(step.if, "${{ !github.event.repository.private }}", step.name);
	for (const step of jobs["desktop-app-windows"].steps) if (/npm (?:ci|install)/.test(step.run ?? "")) assert.match(step.run, /--ignore-scripts/, "no package's install script runs beside the right to sign");
	const guard = jobs["tag-version-guard"].steps.find(({ name }) => /only in the public repository/.test(name ?? ""));
	assert.match(guard.run, /merge-base --is-ancestor "\$GITHUB_SHA" origin\/main/);
	assert.ok(jobs.build.needs.includes("tag-version-guard"));
});
