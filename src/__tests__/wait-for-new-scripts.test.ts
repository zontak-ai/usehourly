import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { scriptPathsOf, waitForNewScripts } from "../../scripts/wait-for-new-scripts.mjs";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(__dirname, "../..");
const BASE_URL = "https://app.example";
const NEW_CHUNK = "/_next/static/chunks/new.js";
const OLD_CHUNK = "/_next/static/chunks/old.js";

const pageWith = (...paths: string[]) => paths.map((path) => `<script src="${path}" async=""></script>`).join("");

/**
 * A live site where `pageScripts(pageTry)` says which chunks every page asks for (pageTry counts fetches of `/`),
 * and `chunkStatus(path, call)` answers a chunk (call counts that chunk's fetches, from 1).
 */
function fakeSite(options: {
  pageScripts: (pageTry: number) => string[];
  chunkStatus: (path: string, call: number) => number;
}) {
  const urls: string[] = [];
  const chunkCalls = new Map<string, number>();
  let pageTry = 0;
  const fetch: typeof globalThis.fetch = async (input) => {
    const url = input.toString();
    urls.push(url);
    const path = new URL(url).pathname;
    if (!path.startsWith("/_next/")) {
      if (path === "/") pageTry += 1;
      return new Response(`<html><body>${pageWith(...options.pageScripts(pageTry))}</body></html>`);
    }
    const call = (chunkCalls.get(path) ?? 0) + 1;
    chunkCalls.set(path, call);
    return new Response("", { status: options.chunkStatus(path, call) });
  };
  const sleeps: number[] = [];
  const sleep = async (ms: number) => {
    sleeps.push(ms);
  };
  return { fetch, sleep, sleeps, urls };
}

let builtAssetsDir = "";
beforeEach(() => {
  builtAssetsDir = mkdtempSync(join(tmpdir(), "new-scripts-"));
  mkdirSync(join(builtAssetsDir, "_next/static/chunks"), { recursive: true });
  writeFileSync(join(builtAssetsDir, NEW_CHUNK), "// this build");
});
afterEach(() => rmSync(builtAssetsDir, { recursive: true, force: true }));

describe("after a deploy, the release waits for the new version's script files before the smoke test", () => {
  it("reads the same-site script paths of a page, once each and without their query", () => {
    const html =
      '<script src="/_next/static/chunks/a.js"></script><script src="/_next/static/chunks/a.js"></script>' +
      '<script src="/_next/static/chunks/b.js?dpl=x" async=""></script><script src="https://other.example/x.js"></script>';
    expect(scriptPathsOf(html)).toEqual(["/_next/static/chunks/a.js", "/_next/static/chunks/b.js"]);
    expect(scriptPathsOf("<html><body><p>No scripts</p></body></html>")).toEqual([]);
  });

  it("waits while this build's file answers 404 (new file not served yet), then is ready", async () => {
    const site = fakeSite({ pageScripts: () => [NEW_CHUNK], chunkStatus: (_, call) => (call < 3 ? 404 : 200) });
    const result = await waitForNewScripts({ baseUrl: BASE_URL, builtAssetsDir, ...site });
    expect(result).toMatchObject({ isReady: true, tries: 3 });
    expect(site.sleeps).toEqual([10000, 10000]);
    expect(result.lines).toContain(
      `try 1: /help asks for ${NEW_CHUNK}: in this build, answered 404 (new file not served yet)`,
    );
  });

  it("names an old page asking for an old file, and is ready once the page asks for this build's file", async () => {
    const site = fakeSite({
      pageScripts: (pageTry) => [pageTry === 1 ? OLD_CHUNK : NEW_CHUNK],
      chunkStatus: (path) => (path === OLD_CHUNK ? 404 : 200),
    });
    const result = await waitForNewScripts({ baseUrl: BASE_URL, builtAssetsDir, ...site });
    expect(result).toMatchObject({ isReady: true, tries: 2 });
    expect(result.lines).toContain(`try 1: / asks for ${OLD_CHUNK}: not in this build (old page), answered 404`);
    expect(site.sleeps).toEqual([10000]);
  });

  it("is not ready while an old page's old file still answers 200: the new version must be served", async () => {
    const site = fakeSite({ pageScripts: (pageTry) => [pageTry < 4 ? OLD_CHUNK : NEW_CHUNK], chunkStatus: () => 200 });
    const result = await waitForNewScripts({ baseUrl: BASE_URL, builtAssetsDir, ...site });
    expect(result).toMatchObject({ isReady: true, tries: 4 });
    expect(result.lines).toContain(`try 3: /privacy asks for ${OLD_CHUNK}: not in this build (old page), answered 200`);
  });

  it("gives up after 30 tries without throwing, and fetches only the given site", async () => {
    const site = fakeSite({ pageScripts: () => [NEW_CHUNK], chunkStatus: () => 404 });
    const result = await waitForNewScripts({ baseUrl: BASE_URL, builtAssetsDir, ...site });
    expect(result).toMatchObject({ isReady: false, tries: 30 });
    expect(site.sleeps).toHaveLength(29);
    expect(site.urls.length).toBeGreaterThan(0);
    expect(site.urls.filter((url) => !url.startsWith(`${BASE_URL}/`))).toEqual([]);
  });
});

/** The text of one step of ci.yml, from its `- name:` line to the next step. */
function stepOf(workflow: string, name: string) {
  const start = workflow.indexOf(`      - name: ${name}\n`);
  const next = workflow.indexOf("\n      - ", start + 1);
  return start < 0 ? "" : workflow.slice(start, next < 0 ? undefined : next);
}

describe("the deploy job and its runbook", () => {
  const workflow = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");

  it("the deploy job waits for the new script files before the smoke test", () => {
    const health = workflow.indexOf("- name: Wait for the new version to answer");
    const scripts = workflow.indexOf("- name: Wait for the new version's script files");
    const smoke = workflow.indexOf("- name: Smoke test the live site");
    expect(health).toBeGreaterThan(-1);
    expect(scripts).toBeGreaterThan(health);
    expect(smoke).toBeGreaterThan(scripts);
    const step = stepOf(workflow, "Wait for the new version's script files");
    expect(step).toContain("run: node scripts/wait-for-new-scripts.mjs");
    expect(step).not.toContain("CLOUDFLARE_API_TOKEN");
    expect(step).not.toContain("if:");
  });

  it("keeps the rollback step and its switch as they were", () => {
    const rollback = stepOf(workflow, "Roll back to the previous version");
    expect(rollback).toContain("if: failure() && steps.deploy.outcome == 'success'");
    expect(rollback).toContain("node scripts/rollback-previous.mjs");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, matched as written in ci.yml
    expect(workflow.slice(workflow.indexOf("\n  deploy:"))).toContain("SMOKE_ROLLBACK: ${{ vars.SMOKE_ROLLBACK }}");
  });

  it("docs/operations.md describes the wait in place, without gaining a line", () => {
    const docs = readFileSync(join(ROOT, "docs/operations.md"), "utf8");
    expect(docs).toContain(
      "then waits (up to 5 minutes) until the public pages ask for this build's script files and each answers 200",
    );
    expect(docs).toContain("then for this build's script files, and runs the smoke test");
    expect(docs.split("\n").length).toBe(347);
  });
});
