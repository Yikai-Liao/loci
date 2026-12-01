import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { formatContextPointer, isEmptyPointerState, parseContextPointer, parseTargetAnchorSyntax } from "./pointer.ts";
import { countFileLines, countFrontmatterLines, findSymbolLine, parseDecisionFile, parseDocViews, verifyViewTargetsAndAssets } from "./protocol.ts";

let repoRoot: string;
beforeEach(() => { repoRoot = mkdtempSync(join(tmpdir(), "loci-protocol-")); });
afterEach(() => { rmSync(repoRoot, { recursive: true, force: true }); });

function write(path: string, content: string): string {
  const absolute = join(repoRoot, path);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
  return absolute;
}

describe("target and context pointers", () => {
  test("parses file, symbol, and inclusive line anchors", () => {
    expect(parseTargetAnchorSyntax(" src/rev.c ")).toEqual({ ok: true, raw: "src/rev.c", rawPath: "src/rev.c" });
    expect(parseTargetAnchorSyntax("src/rev.c#Room::mix")).toMatchObject({ ok: true, rawPath: "src/rev.c", symbol: "Room::mix" });
    expect(parseTargetAnchorSyntax("src/rev.c:L10")).toMatchObject({ ok: true, startLine: 10, endLine: 10 });
    expect(parseTargetAnchorSyntax("C:\\src\\rev.c:L10-L20")).toMatchObject({ ok: true, rawPath: "C:\\src\\rev.c", startLine: 10, endLine: 20 });

    expect(parseTargetAnchorSyntax("  ")).toEqual({ ok: false, raw: "", error: "Target anchor cannot be empty." });
    for (const invalid of ["src/rev.c:L20-L10", "src/rev.c:L0", "src/rev.c:10-20", "src/rev.c:Labc", "src/rev.c:L3:extra",
      "src/rev.c#123bad", "src/rev.c#", "#mix", "src/rev.c#mix#tail", "src/rev.c:L2#mix", "src/rev.c#mix:L2", "src/rev file.c"]) {
      expect(parseTargetAnchorSyntax(invalid)).toMatchObject({ ok: false, raw: invalid });
    }
  });

  test("round-trips an exact text block with targets and state", () => {
    const payload = {
      repo: "loci @ feat/reverb", doc: "docs/reverb.md", viewId: "reverb/ab", component: "./_views/ReverbAB.tsx",
      targets: ["src/rev.c#mix", "src/rev.c:L10-L20"], state: { range: [2.4, 4.4], step: 12 },
    };
    const text = formatContextPointer(payload);
    expect(text).toBe([
      "[Loci Context Pointer]", "repo: loci @ feat/reverb", "doc: docs/reverb.md", "view: reverb/ab (./_views/ReverbAB.tsx)",
      "targets: src/rev.c#mix, src/rev.c:L10-L20", 'state: {"range":[2.4,4.4],"step":12}',
    ].join("\n"));
    expect(parseContextPointer(`\n${text.replaceAll("\n", "\r\n")}\n`)).toEqual(payload);
  });

  test("omits empty fields and rejects missing fields or invalid JSON", () => {
    const payload = { repo: "loci @ main", doc: "docs/reverb.md", viewId: "ab", component: "./_views/Reverb (A-B).tsx" };
    const text = formatContextPointer(payload);
    expect(formatContextPointer({ ...payload, targets: [], state: {} })).toBe(text);
    expect(parseContextPointer(text)).toEqual(payload);
    expect(parseContextPointer(formatContextPointer({ ...payload, state: [] }))).toEqual({ ...payload, state: [] });
    expect(isEmptyPointerState(null)).toBe(true);
    expect(isEmptyPointerState(false)).toBe(false);
    expect(parseContextPointer(text.replace("doc: docs/reverb.md\n", ""))).toBeNull();
    expect(parseContextPointer(text.replace("[Loci Context Pointer]", "[Other]"))).toBeNull();
    expect(parseContextPointer(`${text}\nstate: {invalid}`)).toBeNull();
  });
});

const viewFields = ["id: reverb/ab", "kind: audio-ab", "component: ./_views/ReverbAB.tsx", "summary: Compare the reverb tails."];

function fence(fields = viewFields, info = "view"): string {
  return [`\`\`\`${info}`, ...fields, "```"].join("\n");
}

function parseViews(bodyMarkdown: string, options?: { lineOffset?: number; viewFenceNames?: string[] }) {
  return parseDocViews({ bodyMarkdown, docPath: "docs/reverb.md", repoRoot, ...options });
}

describe("view contracts", () => {
  test("selects view drivers from the asset type and isolation mode", () => {
    for (const [extension, field, isolation, driverId] of [
      ["tsx", undefined, "none", "dom-module"],
      ["tsx", "none", "none", "dom-module"],
      ["tsx", "shadow", "shadow", "dom-module"],
      ["tsx", "iframe", "iframe", "iframe-sandbox"],
      ["html", undefined, "iframe", "iframe-sandbox"],
      ["svg", undefined, "none", "svg-inline"],
      ["canvas", undefined, "none", "json-canvas"],
    ]) {
      const fields = viewFields.map((line) => line.replace("ReverbAB.tsx", `view.${extension}`));
      if (field) fields.push(`isolation: ${field}`);
      const { views, issues } = parseViews(fence([...fields, "gain: 2"]));
      expect(issues).toEqual([]);
      expect(views[0]).toMatchObject({ isolation, driverId, props: { gain: 2 } });
    }
  });

  test("rejects invalid isolation and iframe isolation for inline assets", () => {
    expect(parseViews(fence([...viewFields, "isolation: opaque"])).issues).toEqual([
      expect.objectContaining({ kind: "invalid-view", detail: 'View field "isolation" must be none, shadow, or iframe.' }),
    ]);
    for (const extension of ["svg", "canvas"]) {
      const fields = viewFields.map((line) => line.replace("ReverbAB.tsx", `view.${extension}`));
      const { views, issues } = parseViews(fence([...fields, "isolation: iframe"]));
      expect(views).toEqual([]);
      expect(issues).toEqual([expect.objectContaining({
        kind: "invalid-view", detail: expect.stringContaining("does not support iframe isolation"),
      })]);
    }
  });

  test("rejects symlinks out of the repository for components, fixtures, and targets", () => {
    const outside = mkdtempSync(join(tmpdir(), "loci-assets-"));
    try {
      const external = join(outside, "external");
      writeFileSync(external, "{}");
      symlinkSync(outside, join(repoRoot, "linked"));
      const assetPaths = ["docs/_views/ReverbAB.tsx", "docs/_views/fixture.json"];
      mkdirSync(join(repoRoot, "docs/_views"), { recursive: true });
      for (const path of assetPaths) symlinkSync(external, join(repoRoot, path));
      const { views: [view] } = parseViews(fence([...viewFields,
        "fixture: ./_views/fixture.json", "targets: [linked/external]",
      ]));
      const issues = verifyViewTargetsAndAssets(view, repoRoot);
      expect(issues.map(({ kind }) => kind)).toEqual(["invalid-view", "invalid-view", "broken-target"]);
      for (const [i, path] of [...assetPaths, "linked/external"].entries()) {
        expect(issues[i].detail).toContain(path);
        expect(issues[i].detail).toContain("symlink that escapes the repository root");
      }
      expect(view.targets[0].resolvedLine).toBeUndefined();
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("resolves assets and jumps to a definition ahead of earlier comment and code occurrences", () => {
    write("docs/_views/ReverbAB.tsx", "export const ReverbAB = {};");
    write("docs/_views/fixture.json", '{"mode":"A"}');
    write("src/rev.c", "// mix\r\nint mixer;\r\n    mix();\r\nvoid mix() {}\r\n");
    const body = `# Reverb\n\n${fence([...viewFields, "fixture: ./_views/fixture.json", "targets: [src/rev.c#mix, ../src/rev.c:L2-L4]", "gain: 0.6"], 'view layout="inline"')}`;
    const frontmatter = "---\r\ntitle: Reverb\r\n---\r\n";
    const result = parseViews(body, { lineOffset: countFrontmatterLines(frontmatter + body) });

    expect(result.issues).toEqual([]);
    expect(result.views).toHaveLength(1);
    const [view] = result.views;
    expect(view).toMatchObject({ id: "reverb/ab", componentPath: "docs/_views/ReverbAB.tsx",
      fixturePath: "docs/_views/fixture.json", layout: "inline", fenceLine: 6, props: { gain: 0.6 } });
    expect(verifyViewTargetsAndAssets(view, repoRoot)).toEqual([]);
    expect(view.targets.map(({ path, resolvedLine }) => [path, resolvedLine])).toEqual([["src/rev.c", 4], ["src/rev.c", 2]]);
  });

  test("counts terminal newlines and finds only whole symbol tokens", () => {
    expect(countFileLines("")).toBe(0);
    expect(countFileLines("\r\n")).toBe(1);
    expect(countFileLines("a\r\n\r\n")).toBe(2);
    expect(countFrontmatterLines("# Title\n---\n")).toBe(0);
    expect(findSymbolLine("// $mix\nconst mixed = 1;\nexport const $mix = 2;", "$mix")).toBe(3);
    expect(findSymbolLine("  return mix();\nconst char *mix() {}", "mix")).toBe(2);
    expect(findSymbolLine("// mix\nreturn mix;", "mix")).toBe(2);
    expect(findSymbolLine("// mix\nreturn mixer;", "mix")).toBe(1);
    expect(findSymbolLine("const mixed = 1;", "mix")).toBeNull();
  });

  test("rejects malformed YAML, missing fields, duplicate IDs, and invalid optional fields", () => {
    const missing = parseViews(fence(viewFields.slice(0, -1)));
    expect(missing.views).toEqual([]);
    expect(missing.issues[0]).toMatchObject({ kind: "invalid-view", detail: expect.stringContaining('"summary"') });

    const duplicate = parseViews(`${fence()}\n\n${fence()}`);
    expect(duplicate.views).toHaveLength(1);
    expect(duplicate.issues[0]).toMatchObject({ kind: "invalid-view", line: 8, detail: expect.stringContaining("Duplicate") });

    for (const fields of [["id: ["], ["- item"], [...viewFields, "targets: [3]"], [...viewFields, "layout: wide"]]) {
      const invalid = parseViews(fence(fields));
      expect(invalid.views).toEqual([]);
      expect(invalid.issues[0].kind).toBe("invalid-view");
    }
  });

  test("requires an explicit fence alias and rejects paths outside the workspace", () => {
    expect(parseViews(fence(viewFields, "figure")).views).toEqual([]);
    expect(parseViews(fence(viewFields, "custom"), { viewFenceNames: ["view", "custom"] }).views).toHaveLength(1);
    for (const component of ["../../outside.ts", "/outside.ts", "https://example.org/view.ts", "C:/outside.ts"]) {
      const invalid = parseViews(fence(viewFields.map((field) => field.startsWith("component:") ? `component: ${component}` : field)));
      expect(invalid.views).toEqual([]);
      expect(invalid.issues[0]).toMatchObject({ kind: "invalid-view", detail: expect.stringContaining('"component"') });
    }
    expect(parseViews(fence([...viewFields, "fixture: ../../outside.json"])).issues[0]).toMatchObject({
      kind: "invalid-view", detail: expect.stringContaining('"fixture"'),
    });

    const result = parseViews(fence([...viewFields, "targets: [../../outside.ts, /outside.ts, src/rev.c:L0, src/rev.c]"]));
    expect(result.views[0].targets.map(({ path }) => path)).toEqual(["src/rev.c"]);
    expect(result.issues.map(({ kind }) => kind)).toEqual(["broken-target", "broken-target", "broken-target"]);
  });

  test("reports invalid JSON fixtures, missing symbols, and line ranges past EOF", () => {
    write("docs/_views/ReverbAB.tsx", "export const ReverbAB = {};");
    write("docs/_views/fixture.json", "{");
    write("src/rev.c", "// reverb\nvoid mix() {}\n");
    const { views: [view] } = parseViews(fence([...viewFields,
      "fixture: ./_views/fixture.json", "targets: [src/rev.c#missing, src/rev.c:L1-L3, src/rev.c/child, src/rev.c]",
    ]));
    expect(verifyViewTargetsAndAssets(view, repoRoot)).toEqual([
      expect.objectContaining({ kind: "missing-fixture", detail: expect.stringContaining("valid JSON") }),
      expect.objectContaining({ kind: "broken-target", detail: expect.stringContaining("#missing") }),
      expect.objectContaining({ kind: "broken-target", detail: expect.stringContaining(":L1-L3") }),
      expect.objectContaining({ kind: "broken-target", detail: expect.stringContaining("src/rev.c/child") }),
    ]);
    expect(view.targets.map(({ resolvedLine }) => resolvedLine)).toEqual([undefined, undefined, undefined, 1]);
  });

  test("requires a regular component file and valid canvas JSON", () => {
    const { views: [missing] } = parseViews(fence());
    expect(verifyViewTargetsAndAssets(missing, repoRoot)[0].kind).toBe("missing-component");
    write("docs/_views/map.canvas", "{");
    const { views: [canvas] } = parseViews(fence(viewFields.map((field) => field.replace("ReverbAB.tsx", "map.canvas"))));
    expect(verifyViewTargetsAndAssets(canvas, repoRoot)[0]).toMatchObject({ kind: "invalid-view", line: 1 });
  });
});

const decisionHeader = "---\nstatus: active\nbranch: feat/reverb\naffects: [./src/rev.c, src/retired.c]\n---\n\n# Reverb boundary";

describe("decision records", () => {
  for (const headings of [
    ["Decision", "Rejected Alternatives", "Obsolete Behavior & Compatibility Boundaries"],
    ["最终决定", "放弃的候选方案", "已作废的旧行为与兼容边界"],
  ]) {
    test(`reads the canonical sections starting with “${headings[0]}”`, () => {
      const boundaries = "- Retire the old entry point.\n\n```md\n## Sample heading\n```";
      const path = write("docs/decisions/reverb.md", [decisionHeader,
        `## ${headings[0]}\nUse one entry point.`, `## ${headings[1]}\nDuplicated entry points.`,
        `## ${headings[2]}\n${boundaries}`, "## References\nInternal notes.",
      ].join("\n\n"));

      expect(parseDecisionFile(path, repoRoot)).toEqual({ issues: [], record: {
        sourcePath: "docs/decisions/reverb.md", status: "active", title: "Reverb boundary", branch: "feat/reverb",
        affects: ["src/rev.c", "src/retired.c"], obsoleteBoundaries: boundaries,
      } });
    });
  }

  test("reports missing sections even when their headings occur in a fence", () => {
    const path = write("docs/decisions/reverb.md", `${decisionHeader}\n\n## Decision\n\n\`\`\`md\n## Rejected Alternatives\n## Obsolete Behavior & Compatibility Boundaries\n\`\`\``);
    const result = parseDecisionFile(path, repoRoot);
    expect(result.record).toBeUndefined();
    const [issue] = result.issues;
    expect(issue.kind).toBe("invalid-decision");
    expect(issue.detail).toContain("Rejected Alternatives");
    expect(issue.detail).toContain("Obsolete Behavior & Compatibility Boundaries");
  });

  test("rejects an invalid status, an escaping affects path, and malformed YAML", () => {
    for (const [before, after, diagnostic] of [
      ["status: active", "status: pending", "status"],
      ["./src/rev.c", "../outside.c", "affects"],
      ["[./src/rev.c, src/retired.c]", "[", "frontmatter"],
    ]) {
      const path = write("docs/decisions/reverb.md", decisionHeader.replace(before, after));
      const result = parseDecisionFile(path, repoRoot);
      expect(result.record).toBeUndefined();
      expect(result.issues[0]).toMatchObject({ kind: "invalid-decision", detail: expect.stringContaining(diagnostic) });
    }
  });
});
