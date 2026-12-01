import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import { checkWorkspace, createLociHost, loadLociConfig } from "./check.ts";
import { runCli } from "./cli.ts";
import { classifyDocTier, formatSourceHref, joinRoute, resolveRepoRef, toPosix } from "./config.ts";
import type { CheckOptions } from "./types.ts";

let repoRoot: string;
beforeEach(() => { repoRoot = mkdtempSync(join(tmpdir(), "loci-check-")); });
afterEach(() => { rmSync(repoRoot, { recursive: true, force: true }); });

function write(path: string, content: string) {
  const absolute = join(repoRoot, path);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
}

function git(...args: string[]): string {
  return execFileSync("git", ["-C", repoRoot, ...args], { encoding: "utf8" }).trim();
}

function initGit() {
  git("init", "-q", "-b", "main");
  git("config", "--local", "user.name", "Loci Test");
  git("config", "--local", "user.email", "loci-test@example.invalid");
  git("config", "--local", "commit.gpgsign", "false");
}

function commit(message: string) {
  git("add", "-A");
  git("commit", "-qm", message);
}

function check(options?: CheckOptions) {
  return checkWorkspace({ repoRoot }, options);
}

const decisionPath = "docs/decisions/reverb.md";
const decisionIndex = "docs/decisions/index.md";
const retiredPath = "src/retired.c";
const decision = [
  "---", "status: active", `affects: [${retiredPath}]`, "---", "", "# Reverb boundary", "", "## Decision", "Use one entry point.",
  "", "## Rejected Alternatives", "Duplicated entry points.", "", "## Obsolete Behavior & Compatibility Boundaries", "Retire the old entry point.",
].join("\n");
const index = "# Decisions\n\n- [Reverb boundary](./reverb.md#decision)\n";

const docPath = "docs/reverb.md";
const sourcePath = "src/rev.c";
const componentPath = "docs/_views/ReverbAB.tsx";
const fixturePath = "docs/_views/fixture.json";

function viewDoc(target = sourcePath): string {
  return ["# Reverb", "", "```view", "id: reverb-ab", "kind: audio-ab", "component: ./_views/ReverbAB.tsx",
    "fixture: ./_views/fixture.json", `targets: [${target}]`, "summary: Compare the reverb tails.", "```", "",
  ].join("\n");
}

function writeViewFiles(target?: string) {
  write(docPath, viewDoc(target));
  write(componentPath, "export const ReverbAB = {};\n");
  write(fixturePath, '{"mode":"A"}');
}

function writeSource(changedLines: number[] = []) {
  const lines = Array.from({ length: 60 }, (_, i) => {
    const line = i + 1;
    return `int sample_${line} = ${changedLines.includes(line) ? -line : line};`;
  });
  write(sourcePath, `${lines.join("\n")}\n`);
}

describe("workspace integrity", () => {
  test("checks the zero-config layout and excludes view subtrees from document discovery", () => {
    initGit();
    write(decisionPath, decision);
    write(decisionIndex, index);
    writeViewFiles();
    writeSource();
    write("docs/_views/notes.md", "[Omitted](missing.md)");
    write("docs/drafts/reverb/_views/notes.md", "[Omitted](missing.md)");
    write("docs/drafts/reverb/plan.md", "# Plan");
    write("docs/.loci/cached.md", "[Omitted](missing.md)");
    write("README.md", "[Reverb](docs/reverb.md)");
    commit("Add Loci documents and assets");

    expect(check()).toEqual({ repoRoot, ok: true, checkedDocs: 5, checkedViews: 1, checkedDecisions: 1,
      driftStatus: "checked", errors: [], warnings: [] });
  });

  test("merge gate requires settling drafts and their nested view files", () => {
    write("docs/drafts/topic/plan.md", "# Plan");
    write("docs/drafts/topic/_views/prototype.ts", "export {};");
    write("docs/drafts/.gitkeep", "");
    write("docs/drafts/.DS_Store", "");

    expect(check().ok).toBe(true);
    const result = check({ mergeGate: true });
    expect(result.ok).toBe(false);
    expect(result.errors.map(({ kind, sourcePath }) => [kind, sourcePath])).toEqual([
      ["unsettled-draft", "docs/drafts/topic/_views/prototype.ts"],
      ["unsettled-draft", "docs/drafts/topic/plan.md"],
    ]);

    rmSync(join(repoRoot, "docs/drafts/topic"), { recursive: true });
    expect(check({ mergeGate: true }).ok).toBe(true);
  });

  test("requires each active decision to be linked by its index", () => {
    write(decisionPath, decision);
    for (const indexContent of [undefined, "# Decisions\n\n```md\n[Reverb](reverb.md)\n```\n", "[unused]: reverb.md\n"]) {
      if (indexContent !== undefined) write(decisionIndex, indexContent);
      expect(check().errors).toEqual([expect.objectContaining({
        kind: "invalid-decision", sourcePath: decisionPath, detail: expect.stringContaining('is not linked in "docs/decisions/index.md"'),
      })]);
    }
    write(decisionIndex, index);
    expect(check().errors).toEqual([]);
    write(decisionIndex, "[Reverb][boundary]\n\n[boundary]: reverb.md#decision\n");
    expect(check().errors).toEqual([]);
  });

  test("reports relative links, duplicate owners, and canvas file nodes with their source paths", () => {
    write("docs/a.md", "---\r\nowns: [decay]\r\n---\r\n[Missing](gone.md?raw#details)\r\n[Ref][outside]\r\n\r\n[outside]: ../../escape.md\r\n");
    write("docs/b.md", "---\nowns: [decay]\n---\n[Existing](with%20space.md?raw#details)\n[Mail](mailto:info@example.invalid)");
    write("docs/with space.md", "# Present");
    write("docs/drafts/preview.md", "---\nowns: [decay]\n---\n# Preview");
    write("docs/canvases/broken.canvas", "{");
    write("docs/canvases/map.canvas", JSON.stringify({ nodes: [
      { id: "valid", type: "file", file: "docs/a.md" }, { id: "no-path", type: "file" },
      { id: "missing", type: "file", file: "docs/gone.md" },
    ] }));

    expect(check().errors).toEqual([
      expect.objectContaining({ kind: "dead-link", sourcePath: "docs/a.md", line: 4 }),
      expect.objectContaining({ kind: "dead-link", sourcePath: "docs/a.md", line: 7 }),
      expect.objectContaining({ kind: "duplicate-owner", sourcePath: "docs/b.md", detail: expect.stringContaining("decay") }),
      expect.objectContaining({ kind: "dead-link", sourcePath: "docs/canvases/broken.canvas" }),
      expect.objectContaining({ kind: "dead-link", sourcePath: "docs/canvases/map.canvas", detail: expect.stringContaining("no-path") }),
      expect.objectContaining({ kind: "dead-link", sourcePath: "docs/canvases/map.canvas", detail: expect.stringContaining("docs/gone.md") }),
    ]);
  });

  test("rejects non-L0 links and assets in the draft tree, including symlink aliases", () => {
    write("docs/drafts/wip.md", "# Draft");
    write("docs/drafts/_views/proto.ts", "export {}");
    write("docs/drafts/_views/data.json", "{}");
    symlinkSync("drafts/wip.md", join(repoRoot, "docs/wip-alias.md"));
    write("docs/guide.md", viewDoc().replace("./_views/ReverbAB.tsx", "./drafts/_views/proto.ts")
      .replace("./_views/fixture.json", "./drafts/_views/data.json")
      + "\n[Draft](drafts/wip.md) and [Alias](wip-alias.md).\n");
    writeSource();

    expect(check({ noDrift: true }).errors).toEqual([
      expect.objectContaining({ kind: "invalid-view", detail: 'Non-L0 document "docs/guide.md" cannot reference L0 draft component "docs/drafts/_views/proto.ts".' }),
      expect.objectContaining({ kind: "invalid-view", detail: 'Non-L0 document "docs/guide.md" cannot reference L0 draft fixture "docs/drafts/_views/data.json".' }),
      expect.objectContaining({ kind: "dead-link", detail: expect.stringContaining('L0 draft path "docs/drafts/wip.md"') }),
      expect.objectContaining({ kind: "dead-link", detail: expect.stringContaining('L0 draft path "docs/wip-alias.md"') }),
    ]);
  });

  test("rejects local Markdown links that resolve outside the repository", () => {
    const outside = mkdtempSync(join(tmpdir(), "loci-links-"));
    try {
      write("docs/guide.md", "[Outside](external/note.md)\n");
      writeFileSync(join(outside, "note.md"), "# Outside");
      symlinkSync(outside, join(repoRoot, "docs/external"));
      expect(check().errors).toEqual([expect.objectContaining({
        kind: "dead-link", sourcePath: "docs/guide.md", line: 1,
        detail: expect.stringContaining("symlink that escapes the repository root"),
      })]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe("workspace configuration", () => {
  test("merges role and site overrides while using package metadata fallbacks", () => {
    write("package.json", JSON.stringify({ name: "reverb", description: "Audio tools", repository: { url: "git+https://github.com/acme/reverb.git/" },
      loci: { paths: { l1: "./records/" }, site: { base: "guide" }, viewFenceAliases: ["custom", "view", "custom", ""] },
    }));
    const config = loadLociConfig("/ignored", { repoRoot, paths: { l2: "./content\\" }, site: { defaultBranch: " trunk " } });
    expect(config.paths).toMatchObject({ l1: "records", l2: ["content"], views: "docs/_views" });
    expect(config.site).toMatchObject({ title: "reverb", description: "Audio tools", repositoryUrl: "https://github.com/acme/reverb",
      defaultBranch: "trunk", base: "/guide/" });
    expect(config.viewFenceNames).toEqual(["view", "custom"]);
    expect(classifyDocTier("records/note.md", config)).toBe("l1");
    expect(classifyDocTier("content/_views/note.md", config)).toBe("excluded");
    expect(joinRoute(config.site.base, "/room/ab/")).toBe("/guide/room/ab");
    expect(resolveRepoRef(repoRoot, config.site)).toBe("reverb @ trunk");
    expect(formatSourceHref({ repoRoot, site: config.site, isDev: true, relPath: sourcePath })).toBe(`vscode://file/${toPosix(join(repoRoot, sourcePath))}:1`);
    expect(formatSourceHref({ repoRoot, site: config.site, isDev: false, relPath: sourcePath, line: 15 })).toBe("https://github.com/acme/reverb/blob/trunk/src/rev.c#L15");
  });

  test("prefers loci.config.json over package settings and diagnoses invalid config", () => {
    write("package.json", JSON.stringify({ name: "reverb", repository: "github:acme/reverb", loci: { paths: { l0: "scratch" } } }));
    write("loci.config.json", '{"paths":{"l1":"records"},"site":{"title":"  Audio Workbench  "}}');
    const config = loadLociConfig(repoRoot);
    expect(config.paths).toMatchObject({ l0: "docs/drafts", l1: "records" });
    expect(config.site).toMatchObject({ title: "Audio Workbench", repositoryUrl: "https://github.com/acme/reverb" });
    write("loci.config.json", "[]");
    expect(() => loadLociConfig(repoRoot)).toThrow("Expected a JSON object");
    write("loci.config.json", "{");
    expect(() => loadLociConfig(repoRoot)).toThrow("loci.config.json");
  });

  test("normalizes budget paths and rejects invalid budgets from disk", () => {
    expect(loadLociConfig(repoRoot).budgets).toEqual({});
    write("loci.config.json", JSON.stringify({ budgets: { "./docs\\guide.md": { maxLines: 3, maxWords: 4 } } }));
    expect(loadLociConfig(repoRoot).budgets).toEqual({ "docs/guide.md": { maxLines: 3, maxWords: 4 } });
    for (const budgets of [null, [], { "../outside.md": {} }, { "/abs.md": {} },
      { "README.md": [] }, { "README.md": { maxLines: -1 } }, { "README.md": { maxWords: "4" } }]) {
      write("loci.config.json", JSON.stringify({ budgets }));
      expect(() => loadLociConfig(repoRoot)).toThrow(/budget/i);
    }
  });
});

describe("Git drift", () => {
  function initDrift(target?: string) {
    initGit();
    writeViewFiles(target);
    writeSource();
    commit("Add the view and its source");
    write("marker.txt", "Unrelated follow-up\n");
    commit("Add an unrelated file");
  }

  test("warns about uncommitted source edits against an explicit base and honors strict warnings", () => {
    initDrift();
    writeSource([15]);
    const base = "HEAD~1";
    const result = check({ base });
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([expect.objectContaining({ kind: "target-drift", sourcePath: docPath, line: 3 })]);
    for (const path of [sourcePath, docPath, componentPath, fixturePath]) expect(result.warnings[0].detail).toContain(path);
    expect(result.warnings[0].detail).toContain("reverb-ab");
    expect(check({ base, strictWarnings: true }).ok).toBe(false);
    expect(check({ base, noDrift: true })).toMatchObject({ driftStatus: "skipped", warnings: [] });
  });

  test("compares a fork against the merge base and still checks its working-tree changes", () => {
    initDrift();
    git("branch", "feat");
    writeSource([15]);
    commit("Adjust the upstream source after the fork");
    git("switch", "-q", "feat");
    expect(check({ base: "main" })).toMatchObject({ driftStatus: "checked", warnings: [] });

    writeSource([16]);
    expect(check({ base: "main" })).toMatchObject({
      driftStatus: "checked", warnings: [expect.objectContaining({ kind: "target-drift" })],
    });
  });

  test("includes a dirty suffix in the repository ref after an edit", () => {
    initDrift();
    const config = loadLociConfig(repoRoot, { site: { title: "repo" } });
    const rev = git("rev-parse", "--short", "HEAD");
    expect(resolveRepoRef(repoRoot, config.site)).toBe(`repo @ ${rev}`);
    writeSource([15]);
    expect(resolveRepoRef(repoRoot, config.site)).toBe(`repo @ ${rev} (dirty)`);
  });

  test("suppresses drift when the owning Markdown, fixture, or component changes with the source", () => {
    initDrift();
    writeSource([15]);
    const base = "HEAD~1";
    write(docPath, `${viewDoc()}\nUpdated explanation.\n`);
    expect(check({ base }).warnings).toEqual([]);

    write(docPath, viewDoc());
    write(fixturePath, '{"mode":"B"}');
    expect(check({ base }).warnings).toEqual([]);

    write(fixturePath, '{"mode":"A"}');
    write(componentPath, "export const ReverbAB = { mode: 'B' };\n");
    expect(check({ base }).warnings).toEqual([]);
  });

  test("checks line-range overlap on both sides of a diff", () => {
    initDrift(`${sourcePath}:L10-L20`);
    const base = "HEAD~1";
    const original = readFileSync(join(repoRoot, sourcePath), "utf8");
    writeSource([50]);
    expect(check({ base }).warnings).toEqual([]);

    writeSource([15, 50]);
    const warning = expect.objectContaining({ kind: "target-drift", detail: expect.stringContaining(":L10-L20") });
    expect(check({ base }).warnings).toEqual([warning]);

    write(sourcePath, original.split("\n").slice(15).join("\n"));
    expect(check({ base }).warnings).toEqual([warning]);

    write(sourcePath, "// Additional setup\n".repeat(15) + original);
    expect(check({ base }).warnings).toEqual([warning]);
  });

  test("allows deleted affects paths and warns when they are deleted or recreated", () => {
    initGit();
    write(decisionPath, decision);
    write(decisionIndex, index);
    write(retiredPath, "int retired = 1;\n");
    commit("Add a decision and the soon-to-be-retired source");
    rmSync(join(repoRoot, retiredPath));

    const deleted = check();
    expect(deleted.errors).toEqual([]);
    expect(deleted.warnings).toEqual([expect.objectContaining({ kind: "decision-impact", sourcePath: decisionPath })]);
    commit("Retire the source");
    expect(check()).toMatchObject({ ok: true, errors: [], warnings: [] });

    write(retiredPath, "int retired = 2;\n");
    const recreated = check();
    expect(recreated.errors).toEqual([]);
    expect(recreated.warnings).toEqual([expect.objectContaining({ kind: "decision-impact", sourcePath: decisionPath,
      detail: expect.stringContaining(retiredPath) })]);
    expect(recreated.warnings[0].detail).toContain("Reverb boundary");
    write(decisionPath, `${decision}\n\nRecord the source change.\n`);
    expect(check().warnings).toEqual([]);
  });

  test("skips an unborn HEAD and reports an invalid explicit Git base", () => {
    initGit();
    write(decisionPath, decision);
    write(decisionIndex, index);
    expect(check()).toMatchObject({ ok: true, driftStatus: "skipped", warnings: [] });
    expect(resolveRepoRef(repoRoot, loadLociConfig(repoRoot).site)).toEndWith(" @ main");
    expect(() => check({ base: "does-not-exist" })).toThrow("Cannot run git diff --base does-not-exist");
  });
});

describe("Cordis host", () => {
  test("runs synchronous and asynchronous rules and releases them with their Cordis effects", async () => {
    const config = { repoRoot };
    const options = { noDrift: true, strictWarnings: true };
    const sourcePath = "docs/guide.md";
    write(sourcePath, "# Guide");
    let disposeRule: (() => Promise<void>) | undefined;
    const plugin = {
      inject: ["loci"],
      apply(ctx: Context) {
        disposeRule = ctx.loci.registerCheckRule(async (payload) => {
          await Promise.resolve();
          expect(payload.config.repoRoot).toBe(repoRoot);
          expect(payload.options).toEqual(options);
          payload.issues.push({ severity: "warning", kind: "invalid-decision", sourcePath, detail: "Async rule." });
        });
        ctx.loci.registerCheckRule(({ issues }) => {
          issues.push({ severity: "warning", kind: "invalid-decision", sourcePath, detail: "Sync rule." });
        });
      },
    };
    const host = createLociHost(config, [plugin]);
    const [fiber] = host.registry.get(plugin)!.fibers;
    await fiber.await();
    expect(host.loci.checkSync(options)).toMatchObject({ ok: false, warnings: [expect.objectContaining({ detail: "Sync rule." })] });
    expect((await host.loci.check(options)).warnings.map(({ detail }) => detail)).toEqual(["Sync rule.", "Async rule."]);
    await disposeRule!();
    expect((await host.loci.check(options)).warnings.map(({ detail }) => detail)).toEqual(["Sync rule."]);
    await fiber.dispose();
    expect(await host.loci.check(options)).toMatchObject({ ok: true, warnings: [] });
  });

  test("enforces word and line budgets in both check modes and skips missing files", async () => {
    write("docs/guide.md", "# Guide\n\nOne two\tthree\nfour\n");
    write("README.md", "  \n");
    const config = { repoRoot, budgets: {
      "./docs/guide.md": { maxLines: 3, maxWords: 4 },
      "README.md": { maxLines: 1, maxWords: 0 },
      "docs/missing.md": { maxLines: 0, maxWords: 0 },
    } };
    const error = expect.objectContaining({
      kind: "invalid-decision", sourcePath: "docs/guide.md",
      detail: 'Document "docs/guide.md" exceeds budget (4 lines, max 3; 6 words, max 4).',
    });
    expect(checkWorkspace(config)).toMatchObject({ ok: false, errors: [error], driftStatus: "skipped" });
    expect(await createLociHost(config).loci.check()).toMatchObject({ ok: false, errors: [error] });
  });
});

describe("loci check CLI", () => {
  function run(...argv: string[]) {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const exit = runCli(argv, { stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) });
    return { exit, stdout, stderr };
  }

  test("returns 0 and emits only the JSON result in JSON mode", () => {
    write("docs/guide.md", "# Guide");
    const result = run("check", "--root", repoRoot, "--json");
    expect(result).toMatchObject({ exit: 0, stderr: [] });
    expect(JSON.parse(result.stdout.join("\n"))).toMatchObject({ ok: true, repoRoot, checkedDocs: 1, errors: [], warnings: [] });
  });

  test("returns 1 for check failures and prints the diagnostic and summary", () => {
    write("docs/drafts/topic/plan.md", "# Plan");
    const result = run("check", "--root", repoRoot, "--merge-gate");
    expect(result.exit).toBe(1);
    expect(result.stderr[0]).toContain("[error] (unsettled-draft) docs/drafts/topic/plan.md:");
    expect(result.stdout[0]).toStartWith("loci check failed");
  });

  test("returns 2 for bad invocations and Git or config errors, and 0 for help", () => {
    expect(run("--help")).toMatchObject({ exit: 0, stdout: [expect.stringContaining("Usage:")], stderr: [] });
    expect(run("unknown")).toMatchObject({ exit: 2, stderr: [expect.stringContaining("Unknown command")] });
    expect(run("check", "--unknown")).toMatchObject({ exit: 2, stderr: [expect.stringContaining("Unknown flag")] });
    expect(run("check", "--root")).toMatchObject({ exit: 2, stderr: [expect.stringContaining("requires a value")] });
    expect(run("check", "--root", repoRoot, "--base", "main")).toMatchObject({ exit: 2, stderr: [expect.stringContaining("is not a Git repository")] });
    write("loci.config.json", "null");
    expect(run("check", "--root", repoRoot)).toMatchObject({ exit: 2, stderr: [expect.stringContaining("Expected a JSON object")] });
  });
});
