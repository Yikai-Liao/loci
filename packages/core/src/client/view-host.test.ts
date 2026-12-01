import { expect, spyOn, test } from "bun:test";
import { formatContextPointer, isEmptyPointerState, parseContextPointer, parseTargetAnchorSyntax } from "../pointer.ts";
import type { ContextPointerPayload, SerializedViewContract } from "../types.ts";
import { bindScrollySections, bindSortableTables, createLociViewer, defineViews, hydrateViewElement } from "./view-host.ts";
import type { ViewController, ViewMountContext } from "./view-host.ts";

class TestElement extends EventTarget {
  readonly children: TestElement[] = [];
  readonly style: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = new Proxy({}, {
    get: (_, key: string) => this.getAttribute(this.dataAttribute(key)) ?? undefined,
    set: (_, key: string, value: string) => {
      this.setAttribute(this.dataAttribute(key), value);
      return true;
    },
    deleteProperty: (_, key: string) => {
      this.removeAttribute(this.dataAttribute(key));
      return true;
    },
  });
  readonly ownerDocument: TestDocument;
  readonly tag: string;
  parent?: TestElement;
  shadowRoot: TestElement | null = null;
  isConnected = true;
  private content = "";

  constructor(tag = "loci-view", ownerDocument = new TestDocument()) {
    super();
    this.tag = tag;
    this.ownerDocument = ownerDocument;
  }

  attachShadow({ mode }: ShadowRootInit): TestElement {
    expect(mode).toBe("open");
    if (this.shadowRoot) throw new Error("Shadow root already attached");
    return this.shadowRoot = new TestElement("#shadow-root", this.ownerDocument);
  }

  private dataAttribute(key: string): string {
    return "data-" + key.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
  }

  get parentNode() {
    return this.parent;
  }

  get childElementCount(): number {
    return this.children.length;
  }

  get tBodies(): TestElement[] {
    return this.children.filter((child) => child.tag === "tbody");
  }

  get rows(): TestElement[] {
    return this.children;
  }

  get cells(): TestElement[] {
    return this.children;
  }

  get cellIndex(): number {
    return this.parent?.children.indexOf(this) ?? -1;
  }

  get textContent(): string {
    return this.content + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value: string) {
    for (const child of this.children) child.parent = undefined;
    this.children.length = 0;
    this.content = value;
  }

  get innerHTML(): string {
    return this.content;
  }

  set innerHTML(value: string) {
    this.textContent = value;
  }

  setAttribute(key: string, value: string): void {
    this.attributes.set(key, value);
  }

  getAttribute(key: string): string | null {
    return this.attributes.get(key) ?? null;
  }

  hasAttribute(key: string): boolean {
    return this.attributes.has(key);
  }

  removeAttribute(key: string): void {
    this.attributes.delete(key);
  }

  appendChild(child: TestElement): TestElement {
    return this.insertBefore(child, null);
  }

  insertBefore(child: TestElement, before: TestElement | null): TestElement {
    child.remove();
    const index = before ? this.children.indexOf(before) : this.children.length;
    this.children.splice(index, 0, child);
    child.parent = this;
    return child;
  }

  remove(): void {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = undefined;
  }

  private matches(selector: string): boolean {
    const [, tag, attr, value] = selector.match(/^([\w-]+)?(?:\[([\w-]+)(?:="([^"]+)")?\])?$/)!;
    return (!tag || this.tag === tag) && (!attr || (
      value === undefined ? this.hasAttribute(attr) : this.getAttribute(attr) === value
    ));
  }

  querySelectorAll(selector: string): TestElement[] {
    if (selector.startsWith(":scope > ")) {
      return this.children.filter((child) => child.matches(selector.slice(":scope > ".length)));
    }

    const [first, ...rest] = selector.split(" ");
    return this.children.flatMap((child) => {
      const descendants = child.querySelectorAll(selector);
      if (!child.matches(first)) return descendants;
      const matched = rest.length ? child.querySelectorAll(rest.join(" ")) : [child];
      return [...matched, ...descendants];
    });
  }

  querySelector(selector: string): TestElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  getBoundingClientRect() {
    return { width: 640, height: 480, left: 0, top: 0 };
  }
}

class TestDocument {
  documentElement = new TestElement("html", this);
  readyState = "complete";

  createElement(tag: string): TestElement {
    return new TestElement(tag, this);
  }

  createElementNS(_namespace: string, tag: string): TestElement {
    return this.createElement(tag);
  }

  createTextNode(text: string): TestElement {
    const node = this.createElement("#text");
    node.textContent = text;
    return node;
  }

  querySelectorAll(selector: string): TestElement[] {
    return this.documentElement.querySelectorAll(selector);
  }
}

const serialized: SerializedViewContract = {
  id: "reverb-tail-ab",
  kind: "audio-ab",
  driverId: "dom-module",
  isolation: "none",
  component: "./_views/ReverbAB.tsx",
  componentPath: "docs/_views/ReverbAB.tsx",
  componentHref: "vscode://file/repo/docs/_views/ReverbAB.tsx:1",
  targets: [
    {
      raw: "src/rvoice/fluid_rev.c#fluid_revmodel_process",
      path: "src/rvoice/fluid_rev.c",
      symbol: "fluid_revmodel_process",
      href: "vscode://file/repo/src/rvoice/fluid_rev.c:52",
    },
    {
      raw: "src/rvoice/fluid_rev.h:L18-L42",
      path: "src/rvoice/fluid_rev.h",
      startLine: 18,
      endLine: 42,
    },
  ],
  summary: "Compare reverb tails on identical MIDI input.",
  layout: "scrolly",
  props: { range: [2.4, 4.4] },
  docPath: "docs/reverb.md",
  repoRef: "loci @ a654e50",
};

function setupHost(overrides: Partial<SerializedViewContract> = {}, host = new TestElement()): TestElement & HTMLElement {
  host.setAttribute("data-contract", JSON.stringify({ ...serialized, ...overrides }));
  return host as TestElement & HTMLElement;
}

function keydown(key: string): Event {
  return Object.assign(new Event("keydown", { cancelable: true }), { key });
}

function replaceGlobals(globals: Record<string, unknown>): () => void {
  const original = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  return () => {
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
}

test("mounts into an isolated stage with exact component, target, and copy controls", async () => {
  const host = setupHost();
  const oldToolbar = host.ownerDocument.createElement("div");
  oldToolbar.setAttribute("data-loci-toolbar", "");
  host.appendChild(oldToolbar);

  const handle = await hydrateViewElement(host, {
    [serialized.componentPath]: async () => ({
      mount(stage, ctx) {
        expect(ctx.props).toEqual({ range: [2.4, 4.4] });
        expect(ctx.targets).toEqual(serialized.targets);
        stage.innerHTML = "<p>Mounted reverb comparison</p>";
      },
    }),
    [serialized.id]: async () => {
      throw new Error("Path registry entry should take precedence");
    },
  }, {
    frameworks: [{
      id: "test",
      canMount: () => true,
      mount() { throw new Error("Native mount should take precedence"); },
    }],
  });

  const [toolbar, stage] = host.children;
  expect(host.children).toHaveLength(2);
  expect(toolbar).not.toBe(oldToolbar);
  expect(toolbar.getAttribute("data-loci-toolbar")).toBe("");
  expect(stage.getAttribute("data-loci-stage")).toBe("");
  expect(stage.innerHTML).toBe("<p>Mounted reverb comparison</p>");

  const [component, symbol, lines, copy] = toolbar.children;
  expect(component.tag).toBe("a");
  expect(component.getAttribute("data-loci-action")).toBe("open-component");
  expect(component.getAttribute("href")).toBe(serialized.componentHref);
  expect(component.getAttribute("data-loci-path")).toBe(serialized.componentPath);
  expect(component.textContent).toBe("Open Component");

  expect([symbol.textContent, lines.textContent]).toEqual(["fluid_rev.c#fluid_revmodel_process", "fluid_rev.h:L18-L42"]);
  [symbol, lines].forEach((target, index) => {
    expect(target.tag).toBe("a");
    expect(target.getAttribute("data-loci-action")).toBe("open-target");
    expect(target.getAttribute("data-loci-target-index")).toBe(String(index));
    expect(target.getAttribute("data-loci-target")).toBe(serialized.targets[index].raw);
    expect(target.getAttribute("href")).toBe(serialized.targets[index].href ?? "#");
  });

  expect(copy.tag).toBe("button");
  expect(copy.getAttribute("type")).toBe("button");
  expect(copy.getAttribute("data-loci-action")).toBe("copy-context");
  expect(copy.textContent).toBe("Copy Frame for Agent");
  await handle.destroy();
});

test("copies a state snapshot with the active scrolly step from the handle and button", async () => {
  const host = setupHost();
  host.dataset.pendingStep = "1";
  const writes: string[] = [];
  const steps: number[] = [];

  const handle = await hydrateViewElement(host, {
    [serialized.id]: async () => ({
      mount(_stage, ctx) {
        expect(ctx.step).toBe(1);
        return {
          snapshot: () => ({ mode: "A-B-A", selected: 2 }),
          updateStep: (index) => steps.push(index),
        };
      },
    }),
  }, {
    repoRef: "option @ HEAD",
    writeClipboard: async (text) => { writes.push(text); },
  });

  const button = host.querySelector('[data-loci-action="copy-context"]')!;
  handle.setStep(12);
  expect(steps).toEqual([1, 12]);
  const state = { mode: "A-B-A", selected: 2, step: 12 };
  expect(handle.getSnapshotState()).toEqual(state);
  const expected = [
    "[Loci Context Pointer]",
    "repo: loci @ a654e50",
    "doc: docs/reverb.md",
    "view: reverb-tail-ab (./_views/ReverbAB.tsx)",
    "targets: src/rvoice/fluid_rev.c#fluid_revmodel_process, src/rvoice/fluid_rev.h:L18-L42",
    'state: {"mode":"A-B-A","selected":2,"step":12}',
  ].join("\n");

  const copied = await handle.copyContext();
  expect(copied).toEqual({
    text: expected,
    payload: {
      repo: serialized.repoRef,
      doc: serialized.docPath,
      viewId: serialized.id,
      component: serialized.component,
      targets: serialized.targets.map((target) => target.raw),
      state,
    },
  });
  const event = Promise.withResolvers<CustomEvent<typeof copied>>();
  host.addEventListener("loci:context-copied", (e) => event.resolve(e as CustomEvent<typeof copied>), { once: true });
  button.dispatchEvent(new Event("click"));
  const dispatched = await event.promise;
  expect(dispatched.bubbles).toBe(true);
  expect(dispatched.detail).toEqual(copied);
  expect(writes).toEqual([expected, expected]);
  expect(button.getAttribute("data-copied")).toBe("true");
  await handle.destroy();
  expect(button.hasAttribute("data-copied")).toBe(false);
  button.dispatchEvent(new Event("click"));
  expect(writes).toHaveLength(2);
});

test("pulls every controller snapshot and preserves explicit steps and scalar values", async () => {
  const host = setupHost();
  let custom: unknown = { selected: "B" };
  let destroyed = 0;
  const handle = await hydrateViewElement(host, {
    [serialized.id]: async () => ({
      mount() {
        return {
          snapshot: () => custom,
          destroy: () => { destroyed += 1; },
        };
      },
    }),
  });

  expect(handle.getSnapshotState()).toEqual({ selected: "B" });
  handle.setStep(3);
  expect(handle.getSnapshotState()).toEqual({ selected: "B", step: 3 });
  expect(custom).toEqual({ selected: "B" });
  custom = { selected: "B", step: 9 };
  expect(handle.getSnapshotState()).toEqual(custom);
  custom = null;
  expect(handle.getSnapshotState()).toEqual({ value: null, step: 3 });
  custom = ["B"];
  expect(handle.getSnapshotState()).toEqual({ value: ["B"], step: 3 });
  custom = false;
  expect(handle.getSnapshotState()).toEqual({ value: false, step: 3 });
  const disposing = handle.destroy();
  expect(handle.destroy()).toBe(disposing);
  await disposing;
  expect(destroyed).toBe(1);
});

test("a framework adapter receives the TSX default export and the unwrapped fixture", async () => {
  const fixturePath = "docs/_views/fixtures/reverb-tail.json";
  const fixture = { sampleRate: 48000 };
  const host = setupHost({ fixturePath });
  const FakeReactComponent = () => null;
  const loaded: string[] = [];
  let cleanupCalled = false;

  const handle = await hydrateViewElement(host, {
    [serialized.componentPath]: async () => {
      loaded.push("component");
      return { default: FakeReactComponent };
    },
  }, {
    fixtures: {
      [fixturePath]: async () => {
        loaded.push("fixture");
        return { default: fixture };
      },
    },
    frameworks: [{
      id: "react",
      canMount: (mod) => mod.default === FakeReactComponent,
      async mount(mod, stage, ctx) {
        expect(mod.default).toBe(FakeReactComponent);
        expect(ctx.fixture).toBe(fixture);
        expect(ctx.id).toBe(serialized.id);
        expect(ctx.docPath).toBe(serialized.docPath);
        stage.textContent = "Mounted by adapter";
        return () => { cleanupCalled = true; };
      },
    }],
  });

  expect(loaded).toEqual(["fixture", "component"]);
  expect(host.querySelector("[data-loci-stage]")?.textContent).toBe("Mounted by adapter");
  await handle.destroy();
  expect(cleanupCalled).toBe(true);
});

test("preserves an inline SVG and copies its pointer without a registered component", async () => {
  const host = setupHost({
    component: "./_views/diagram.svg",
    componentPath: "docs/_views/diagram.svg",
    kind: "diagram",
    driverId: "svg-inline",
    targets: [],
    repoRef: "",
  });
  host.dataset.inlineStage = "true";
  const preRendered = host.ownerDocument.createElement("div");
  preRendered.setAttribute("data-loci-stage", "");
  const svg = host.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
  preRendered.appendChild(svg);
  host.appendChild(preRendered);
  const writes: string[] = [];

  const handle = await hydrateViewElement(host, {}, {
    repoRef: "option @ HEAD",
    writeClipboard: (text) => { writes.push(text); },
  });

  expect(host.children[0].querySelector('[data-loci-action="copy-context"]')).not.toBeNull();
  expect(host.children[1]).toBe(preRendered);
  expect(preRendered.children[0]).toBe(svg);
  const { text } = await handle.copyContext();
  expect(text).toBe("[Loci Context Pointer]\nrepo: option @ HEAD\ndoc: docs/reverb.md\nview: reverb-tail-ab (./_views/diagram.svg)");
  expect(writes).toEqual([text]);
  await handle.destroy();
  expect(preRendered.children[0]).toBe(svg);
});

test("renders contract, missing component, adapter, and runtime errors inside the stage", async () => {
  for (const raw of [null, "{broken", "null", '{"targets":[null]}']) {
    const invalid = new TestElement();
    if (raw !== null) invalid.setAttribute("data-contract", raw);
    const noOp = await hydrateViewElement(invalid as unknown as HTMLElement, {}, { writeClipboard() {} });
    expect(invalid.querySelector("[data-loci-stage]")?.querySelector('[data-loci-view-error="contract"]')).not.toBeNull();
    noOp.setStep(2);
    expect(noOp.getSnapshotState()).toEqual({ step: 2, error: "Missing or invalid view contract." });
    expect((await noOp.copyContext()).text).toContain('"error":"Missing or invalid view contract."');
    await noOp.destroy();
  }

  const componentPath = "docs/_views/<demo>.tsx";
  for (const kind of ["missing", "adapter", "runtime"]) {
    const host = setupHost({ componentPath });
    const handle = await hydrateViewElement(host, kind === "missing" ? {} : {
      [componentPath]: async () => {
        if (kind === "runtime") throw new Error("Load failed");
        return { default: () => null };
      },
    });
    const stage = host.querySelector("[data-loci-stage]");
    const error = stage?.querySelector(`[data-loci-view-error="${kind}"]`);
    expect(error).not.toBeNull();
    if (kind === "runtime") expect(error?.textContent).toBe("Load failed");
    else expect(error?.textContent).toContain(componentPath);
    expect(host.querySelector('[data-loci-action="copy-context"]')).not.toBeNull();
    await handle.destroy();
  }
});

test("delivers the latest pending step after an asynchronous mount", async () => {
  const host = setupHost();
  const mountStarted = Promise.withResolvers<void>();
  const mountFinished = Promise.withResolvers<void>();
  const steps: number[] = [];
  const pending = hydrateViewElement(host, {
    [serialized.id]: async () => ({
      async mount(_stage, ctx: ViewMountContext) {
        expect(ctx.step).toBeNull();
        mountStarted.resolve();
        await mountFinished.promise;
        return { updateStep: (index) => steps.push(index) };
      },
    }),
  });

  await mountStarted.promise;
  host.dataset.pendingStep = "2";
  mountFinished.resolve();
  const handle = await pending;
  expect(steps).toEqual([2]);
  expect(handle.getSnapshotState()).toEqual({ step: 2 });
  await handle.destroy();
});

test("renders Canvas cards, snapshots live zoom, and removes viewport listeners on destroy", async () => {
  const host = setupHost({
    componentPath: "docs/_views/workflow.canvas",
    driverId: "json-canvas",
    props: {
      canvas: { nodes: [
        { id: "group", type: "group", label: "Related steps", x: -20, y: -30, width: 500, height: 300 },
        { id: "intro", type: "file", file: "docs/intro.md", resolvedTitle: "Intro", resolvedRoute: "/intro/", x: 0, y: 0, width: 120, height: 80 },
        { id: "note", type: "text", text: "Try this first", x: 140, y: 0, width: 100, height: 60 },
      ] },
    },
  });
  const restore = replaceGlobals({ document: host.ownerDocument });
  try {
    const handle = await hydrateViewElement(host, {}, { writeClipboard: () => {} });
    const stage = host.querySelector("[data-loci-stage]")!;
    const board = stage.querySelector("[data-loci-canvas]")!;
    expect(board.getAttribute("viewBox")).toBe("-20 -30 500 300");
    expect(board.children.map((slot) => [slot.getAttribute("x"), slot.getAttribute("y")])).toEqual([
      ["-20", "-30"], ["0", "0"], ["140", "0"],
    ]);
    expect(board.querySelector('[data-loci-canvas-node="group"]')?.textContent).toBe("Related steps");
    expect(board.querySelector('[data-loci-canvas-node="file"]')?.querySelector("a")?.getAttribute("href")).toBe("/intro/");
    expect(board.querySelector('[data-loci-canvas-node="text"]')?.textContent).toBe("Try this first");

    const beforeZoom = handle.getSnapshotState() as { scale: number };
    const wheel = () => Object.assign(new Event("wheel", { cancelable: true }), { deltaY: -70, clientX: 320, clientY: 240 });
    stage.dispatchEvent(wheel());
    const zoomed = (await handle.copyContext()).payload.state as { x: number; y: number; scale: number };
    expect(zoomed.scale).toBeGreaterThan(beforeZoom.scale);
    expect(Number.isFinite(zoomed.x) && Number.isFinite(zoomed.y)).toBe(true);
    await handle.destroy();
    expect(stage.dispatchEvent(wheel())).toBe(true);
  } finally {
    restore();
  }
});

test("renders directed JSON Canvas edges and labels behind node cards", async () => {
  const host = setupHost({
    id: "arch-map",
    componentPath: "docs/_views/arch.canvas",
    driverId: "json-canvas",
    props: {
      canvas: {
        nodes: [
          { id: "a", type: "file", file: "AGENTS.md", resolvedTitle: "AGENTS", resolvedRoute: "/harness/agents", x: 0, y: 0, width: 120, height: 60 },
          { id: "b", type: "file", file: "docs/design/architecture.md", resolvedTitle: "Architecture", resolvedRoute: "/design/architecture", x: 240, y: 0, width: 140, height: 60 },
        ],
        edges: [
          { id: "e1", fromNode: "a", toNode: "b", label: "governs" },
          { id: "dangling", fromNode: "a", toNode: "missing", label: "ignored" },
        ],
      },
    },
  });
  const restore = replaceGlobals({ document: host.ownerDocument });
  try {
    const handle = await hydrateViewElement(host, {}, { writeClipboard: () => {} });
    const board = host.querySelector("[data-loci-canvas]")!;
    expect(board.children.map((el) => el.tag)).toEqual(["defs", "g", "foreignObject", "foreignObject"]);
    const edges = board.querySelectorAll("[data-loci-canvas-edge]");
    expect(edges.length).toBe(1);
    expect(edges[0].getAttribute("data-loci-canvas-edge")).toBe("e1");
    expect(edges[0].querySelector("[data-loci-canvas-edge-path]")?.getAttribute("d")).toStartWith("M 120 30 C");
    expect(edges[0].querySelector("[data-loci-canvas-edge-label]")?.textContent).toBe("governs");
    await handle.destroy();
  } finally {
    restore();
  }
});

test("scrolly binding queues clicks, forwards keyboard steps, and follows intersection visibility", () => {
  let onIntersect!: IntersectionObserverCallback;
  class Observer {
    constructor(callback: IntersectionObserverCallback) { onIntersect = callback; }
    observe() {}
  }
  const restore = replaceGlobals({ IntersectionObserver: Observer });
  try {
    const doc = new TestDocument();
    const section = doc.createElement("section");
    section.setAttribute("data-loci-scrolly", "");
    doc.documentElement.appendChild(section);
    const target = section.appendChild(doc.createElement("loci-view")) as TestElement & { setStep?: (index: number) => void };
    target.setAttribute("data-scrolly-target", "");
    const steps = [0, 1, 2].map((index) => {
      const step = section.appendChild(doc.createElement("div"));
      step.dataset.scrollyStep = String(index);
      return step;
    });
    const root = doc as unknown as ParentNode;
    bindScrollySections(root);
    bindScrollySections(root);
    expect(target.dataset.pendingStep).toBe("0");
    steps[1].dispatchEvent(new Event("click"));
    expect(target.dataset.pendingStep).toBe("1");

    const active: number[] = [];
    target.setStep = (index) => active.push(index);
    const enter = keydown("Enter");
    steps[2].dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    onIntersect([
      { target: steps[0], isIntersecting: true, intersectionRatio: 0.6 },
      { target: steps[1], isIntersecting: true, intersectionRatio: 0.3 },
    ] as unknown as IntersectionObserverEntry[], {} as IntersectionObserver);
    expect(active).toEqual([2, 0]);
    expect(steps.map((step) => step.getAttribute("data-loci-active"))).toEqual(["true", "false", "false"]);
  } finally {
    restore();
  }
});

test("sorts by numeric cell metadata and falls back to natural text order", () => {
  const doc = new TestDocument();
  const table = doc.documentElement.appendChild(doc.createElement("table"));
  table.dataset.tableSortable = "true";
  const headings = table.appendChild(doc.createElement("thead")).appendChild(doc.createElement("tr"));
  const duration = headings.appendChild(doc.createElement("th"));
  duration.dataset.sortCol = "0";
  const name = headings.appendChild(doc.createElement("th"));
  const body = table.appendChild(doc.createElement("tbody"));
  for (const [durationValue, label] of [["8", "Take 10"], ["3", "Take 2"], ["40", "Take 1"]]) {
    const row = body.appendChild(doc.createElement("tr"));
    const cell = row.appendChild(doc.createElement("td"));
    cell.textContent = "Same display text";
    cell.dataset.sortValue = durationValue;
    row.appendChild(doc.createElement("td")).textContent = label;
  }
  const values = (col: number) => body.rows.map((row) => row.cells[col].dataset.sortValue ?? row.cells[col].textContent);

  const root = doc as unknown as ParentNode;
  bindSortableTables(root);
  bindSortableTables(root);
  duration.dispatchEvent(new Event("click"));
  expect(values(0)).toEqual(["3", "8", "40"]);
  duration.dispatchEvent(keydown(" "));
  expect(values(0)).toEqual(["40", "8", "3"]);
  name.dispatchEvent(keydown("Enter"));
  expect(values(1)).toEqual(["Take 1", "Take 2", "Take 10"]);
  expect(name.getAttribute("aria-sort")).toBe("ascending");
});

test("defineViews lazy-hydrates with the most recent registry and cleans up on disconnect", async () => {
  const doc = new TestDocument();
  type ViewElement = TestElement & { connectedCallback(): void; disconnectedCallback(): void; setStep(index: number): void };
  let registered!: new () => ViewElement;
  const observed: { callback: IntersectionObserverCallback; options: IntersectionObserverInit }[] = [];
  class Observer {
    constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
      observed.push({ callback, options });
    }
    observe() {}
    disconnect() {}
  }

  const restore = replaceGlobals({
    window: {},
    document: doc,
    HTMLElement: TestElement,
    IntersectionObserver: Observer,
    customElements: {
      get: () => registered,
      define(name: string, cls: typeof registered) {
        expect(name).toBe("loci-view");
        registered = cls;
      },
    },
  });

  try {
    let mounts = 0;
    let destroyed = 0;
    let staleMounts = 0;
    const loaderStarted = Promise.withResolvers<void>();
    const slowModule = Promise.withResolvers<{ mount(): void }>();
    const mountedStep = Promise.withResolvers<number>();
    const disposed = Promise.withResolvers<void>();
    const copied = Promise.withResolvers<string>();
    const viewer = defineViews({
      [serialized.componentPath]: async () => {
        loaderStarted.resolve();
        return slowModule.promise;
      },
    });
    const host = new registered();
    setupHost({}, host);
    host.connectedCallback();
    host.setStep(4);
    const intersect = (index: number) => observed[index].callback(
      [{ isIntersecting: true }] as IntersectionObserverEntry[],
      {} as IntersectionObserver,
    );
    expect(observed[0].options.rootMargin).toBe("240px 0px");
    intersect(0);
    await loaderStarted.promise;
    host.isConnected = false;
    host.disconnectedCallback();

    const updatedViewer = defineViews({
      [serialized.id]: async () => ({
        mount() {
          mounts += 1;
          return {
            updateStep: (index) => mountedStep.resolve(index),
            destroy: () => {
              destroyed += 1;
              disposed.resolve();
            },
          };
        },
      }),
    }, { writeClipboard: copied.resolve });
    expect(updatedViewer).toBe(viewer);
    expect(mounts).toBe(0);
    host.isConnected = true;
    host.connectedCallback();
    intersect(1);
    expect(await mountedStep.promise).toBe(4);
    slowModule.resolve({ mount() { staleMounts += 1; } });
    host.querySelector('[data-loci-action="copy-context"]')!.dispatchEvent(new Event("click"));
    expect(await copied.promise).toContain('state: {"step":4}');
    host.isConnected = false;
    host.disconnectedCallback();
    await disposed.promise;
    expect(mounts).toBe(1);
    expect(destroyed).toBe(1);
    expect(staleMounts).toBe(0);
  } finally {
    restore();
  }
});

test("round-trips context pointers and recognizes the three target anchor forms", () => {
  const payload: ContextPointerPayload = {
    repo: "repo @ HEAD",
    doc: "docs/reverb.md",
    viewId: "reverb-tail",
    component: "./_views/Reverb (demo).tsx",
    targets: ["src/file.c", "src/file.c#process", "src/file.h:L18-L42"],
    state: [],
  };
  const text = formatContextPointer(payload);
  expect(parseContextPointer(text.replaceAll("\n", "\r\n"))).toEqual(payload);
  expect(parseContextPointer(text.replace("state: []", "state: invalid"))).toBeNull();
  for (const state of [undefined, null, {}]) {
    expect(isEmptyPointerState(state)).toBe(true);
    expect(formatContextPointer({ ...payload, targets: [], state })).not.toContain("state:");
  }
  for (const state of [[], false, 0, "", new Date(0)]) expect(isEmptyPointerState(state)).toBe(false);
  expect(parseTargetAnchorSyntax("./src/file.c")).toEqual({ ok: true, raw: "./src/file.c", rawPath: "./src/file.c" });
  expect(parseTargetAnchorSyntax("src/file.c#process")).toEqual({ ok: true, raw: "src/file.c#process", rawPath: "src/file.c", symbol: "process" });
  expect(parseTargetAnchorSyntax("src/file.h:L18")).toEqual({ ok: true, raw: "src/file.h:L18", rawPath: "src/file.h", startLine: 18, endLine: 18 });
  expect(parseTargetAnchorSyntax("src/file.h:L18-L42")).toEqual({ ok: true, raw: "src/file.h:L18-L42", rawPath: "src/file.h", startLine: 18, endLine: 42 });
  expect(parseTargetAnchorSyntax("src/file.h:L42-L18").ok).toBe(false);
});

test("aborts and rolls back acquired resources in LIFO order when mount throws", async () => {
  const host = setupHost();
  const released: number[] = [];
  let signal!: AbortSignal;
  let aborted = false;
  const handle = await hydrateViewElement(host, {
    [serialized.id]: async () => ({
      mount(stage, ctx) {
        signal = ctx.signal;
        signal.addEventListener("abort", () => { aborted = true; });
        ctx.onDispose(() => {
          expect(aborted).toBe(true);
          released.push(1);
        });
        ctx.effect(() => async () => {
          await Promise.resolve();
          expect(aborted).toBe(true);
          released.push(2);
        }, "test:audio");
        stage.textContent = "Partial mount";
        throw new Error("WebAudio FFT buffer overflow");
      },
    }),
  }, { writeClipboard() {} });

  expect(signal.aborted).toBe(true);
  expect(released).toEqual([2, 1]);
  expect(host.querySelector("[data-loci-toolbar]")).not.toBeNull();
  expect(host.querySelector("[data-loci-stage]")?.textContent).toBe("WebAudio FFT buffer overflow");
  expect(host.querySelector('[data-loci-view-error="runtime"]')?.textContent).toBe("WebAudio FFT buffer overflow");
  const { text } = await handle.copyContext();
  expect(text).toStartWith("[Loci Context Pointer]");
  expect(text).toContain('"error":"WebAudio FFT buffer overflow"');
  await handle.destroy();
  expect(released).toEqual([2, 1]);
});

test("contains throwing disposers and awaits asynchronous cleanup in acquisition order", async () => {
  const host = setupHost();
  const released: number[] = [];
  const finishDestroy = Promise.withResolvers<void>();
  const destroyStarted = Promise.withResolvers<void>();
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    const handle = await hydrateViewElement(host, {
      [serialized.id]: async () => ({
        mount(_stage, ctx) {
          ctx.effect(() => () => { released.push(1); });
          ctx.onDispose(() => {
            released.push(2);
            throw new Error("Timer cleanup failed");
          });
          return {
            async destroy() {
              expect(ctx.signal.aborted).toBe(true);
              destroyStarted.resolve();
              await finishDestroy.promise;
              released.push(3);
            },
          };
        },
      }),
    });

    const disposing = handle.destroy();
    expect(handle.destroy()).toBe(disposing);
    await destroyStarted.promise;
    expect(released).toEqual([]);
    finishDestroy.resolve();
    await disposing;
    expect(released).toEqual([3, 2, 1]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.[1]).toEqual(new Error("Timer cleanup failed"));
  } finally {
    log.mockRestore();
  }
});

test("joins async Cordis effects whose cleanup arrives after abort", async () => {
  const effectReady = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  const finishCleanup = Promise.withResolvers<void>();
  const handle = await hydrateViewElement(setupHost(), {
    [serialized.id]: async () => ({
      mount(_stage, ctx) {
        ctx.effect(async () => {
          await effectReady.promise;
          return async () => {
            expect(ctx.signal.aborted).toBe(true);
            released.resolve();
            await finishCleanup.promise;
          };
        });
      },
    }),
  });
  let destroyed = false;
  const disposing = handle.destroy().then(() => { destroyed = true; });
  effectReady.resolve();
  await released.promise;
  await Bun.sleep(0);
  expect(destroyed).toBe(false);
  finishCleanup.resolve();
  await disposing;
  expect(destroyed).toBe(true);
});

test("drains mounts in order when the owning Cordis viewer is disposed", async () => {
  const host = setupHost();
  const released: number[] = [];
  const viewer = createLociViewer({
    [serialized.id]: async () => ({
      mount(_stage, ctx) {
        ctx.effect(() => () => { released.push(1); });
        ctx.onDispose(async () => {
          await Promise.resolve();
          expect(ctx.signal.aborted).toBe(true);
          released.push(2);
        });
      },
    }),
  });
  const handle = await hydrateViewElement(host, viewer);
  await viewer.fiber.dispose();
  await handle.destroy();
  expect(released).toEqual([2, 1]);
  expect(host.querySelector("[data-loci-stage]")).toBeNull();
});

test("a superseded async mount disposes late resources on its detached stage", async () => {
  const host = setupHost();
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const disposed: string[] = [];
  let oldSignal!: AbortSignal;
  const first = hydrateViewElement(host, {
    [serialized.id]: async () => ({
      async mount(stage, ctx) {
        oldSignal = ctx.signal;
        ctx.onDispose(() => { disposed.push("acquired"); });
        started.resolve();
        await resume.promise;
        ctx.onDispose(() => { disposed.push("late registration"); });
        stage.textContent = "stale content";
        return () => { disposed.push("late controller"); };
      },
    }),
  });
  await started.promise;
  const current = await hydrateViewElement(host, {
    [serialized.id]: async () => ({ mount(stage) { stage.textContent = "current content"; } }),
  });
  expect(oldSignal.aborted).toBe(true);
  resume.resolve();
  const stale = await first;
  await stale.destroy();
  stale.setStep(9);
  expect(host.dataset.pendingStep).toBeUndefined();
  expect(disposed).toEqual(["acquired", "late registration", "late controller"]);
  expect(host.querySelector("[data-loci-stage]")?.textContent).toBe("current content");
  await current.destroy();
});

test("captures step, snapshot, and serialization failures in the context pointer", async () => {
  const host = setupHost();
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  let snapshot: ViewController["snapshot"] = () => ({ gain: 3, error: "user state" });
  const handle = await hydrateViewElement(host, {
    [serialized.id]: async () => ({
      mount() {
        return {
          updateStep() { throw new Error("Step failed"); },
          snapshot: () => snapshot?.(),
        };
      },
    }),
  }, { writeClipboard() {} });

  handle.setStep(2);
  expect((await handle.copyContext()).payload.state).toEqual({ gain: 3, step: 2, error: "Step failed" });
  snapshot = () => { throw new Error("Snapshot failed"); };
  expect(handle.getSnapshotState()).toEqual({ step: 2, error: "Snapshot failed" });
  expect(host.querySelector('[data-loci-view-error="runtime"]')?.textContent).toBe("Snapshot failed");
  snapshot = () => cycle;
  expect((await handle.copyContext()).text).toContain('"error":');
  expect(host.querySelectorAll("[data-loci-view-error]")).toHaveLength(1);
  expect(host.querySelector("[data-loci-toolbar]")).not.toBeNull();
  await handle.destroy();
});

test("shadow isolation mounts inside an open shadow root and confines styles there", async () => {
  const host = setupHost({ isolation: "shadow" });
  const handle = await hydrateViewElement(host, {
    [serialized.id]: async () => ({
      mount(root, ctx) {
        expect(ctx.isolation).toBe("shadow");
        expect(root.hasAttribute("data-loci-shadow-root")).toBe(true);
        root.appendChild(root.ownerDocument.createElement("style")).textContent = "div { display: none }";
      },
    }),
  });

  const stage = host.querySelector("[data-loci-stage]")!;
  const shadow = stage.shadowRoot!;
  expect(shadow.querySelector("[data-loci-shadow-root]")?.querySelector("style")?.textContent).toBe("div { display: none }");
  expect(host.querySelector("style")).toBeNull();
  expect(host.querySelector("[data-loci-toolbar]")).not.toBeNull();
  expect(shadow.querySelector("[data-loci-toolbar]")).toBeNull();
  await handle.destroy();
  expect(shadow.children).toHaveLength(0);
});

test("iframe bootstrap authenticates its channel, forwards steps, rejects invalid messages, and captures errors", async () => {
  class Port {
    peer?: Port;
    closed = false;
    onmessage?: (message: { data: unknown }) => void;
    postMessage(data: unknown) {
      if (!this.closed && !this.peer?.closed) this.peer?.onmessage?.({ data });
    }
    close() { this.closed = true; }
  }

  let channel!: Channel;
  class Channel {
    port1 = new Port();
    port2 = new Port();
    constructor() {
      this.port1.peer = this.port2;
      this.port2.peer = this.port1;
      channel = this;
    }
  }

  const parentWindow = new EventTarget();
  const childWindow = new EventTarget();
  const send = (target: EventTarget, source: unknown, data: unknown, ports: Port[] = []) => {
    target.dispatchEvent(Object.assign(new Event("message"), { data, source, ports }));
  };
  let initialization: { nonce: string; type: string; props: unknown; step: number } | undefined;
  Object.assign(childWindow, {
    postMessage(data: typeof initialization, target: string, ports: Port[]) {
      expect(target).toBe("*");
      expect(ports).toEqual([channel.port2]);
      initialization = data;
      send(childWindow, parentBridge, data, ports);
    },
  });

  const parentBridge = {
    postMessage(data: { nonce: string; type: string }) {
      send(parentWindow, new EventTarget(), data);
      send(parentWindow, childWindow, { ...data, nonce: "wrong nonce" });
      expect(initialization).toBeUndefined();
      send(parentWindow, childWindow, data);
    },
  };
  class Iframe extends TestElement {
    srcdoc = "";
    contentWindow = childWindow;
  }
  class SandboxDocument extends TestDocument {
    defaultView = parentWindow;
    createElement(tag: string): TestElement {
      return tag === "iframe" ? new Iframe(tag, this) : super.createElement(tag);
    }
  }

  class SandboxErrorEvent extends Event {
    message: string;
    constructor(type: string, { message }: { message: string }) {
      super(type);
      this.message = message;
    }
  }
  const runScript = (text: string) => Function("window", "document", "parent", "ErrorEvent", text)(
    childWindow,
    {
      createElement: () => ({ textContent: "" }),
      head: { appendChild: (script: { textContent: string }) => runScript(script.textContent) },
    },
    parentBridge,
    SandboxErrorEvent,
  );

  const restore = replaceGlobals({ MessageChannel: Channel });
  try {
    const host = setupHost({ driverId: "iframe-sandbox", isolation: "iframe" }, new TestElement("loci-view", new SandboxDocument()));
    const handle = await hydrateViewElement(host, {
      [serialized.id]: async () => ({
        mount() { throw new Error("Sandbox must never call mount"); },
        sandbox: () => ({
          html: "<p>Sandbox contents</p>",
          css: "p { color: red }",
          script: `
            window.loci.publishState({ view: window.loci.id, step: window.loci.step, marker: "</script>" });
            window.loci.onStep((step) => window.loci.publishState({ received: step, current: window.loci.step }));
            throw new Error("Sandbox crash");
          `,
        }),
      }),
    }, { writeClipboard() {} });

    const frame = host.querySelector("[data-loci-sandbox-frame]") as Iframe;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(frame.srcdoc).toContain('<div id="loci-sandbox-root"><p>Sandbox contents</p></div>');
    expect(frame.srcdoc).toContain("<style>p { color: red }</style>");
    const bootstrap = frame.srcdoc.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    expect(bootstrap).toBeDefined();

    runScript(bootstrap!);
    send(childWindow, new EventTarget(), { type: "loci:init", nonce: "forged" }, [channel.port2]);
    handle.setStep(1);
    childWindow.dispatchEvent(new Event("DOMContentLoaded"));
    expect(initialization).toMatchObject({ type: "loci:init", props: serialized.props, step: 1 });
    expect(handle.getSnapshotState()).toEqual({ view: serialized.id, step: 1, marker: "</script>", error: "Sandbox crash" });
    expect(host.querySelector('[data-loci-view-error="runtime"]')?.textContent).toBe("Sandbox crash");

    const nonce = initialization!.nonce;
    handle.setStep(2);
    for (let i = 0; i < 20; i++) {
      channel.port2.postMessage({ type: "loci:state", nonce: "stale", state: i });
    }
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    for (const state of ["x".repeat(256 * 1024), "é".repeat(150 * 1024), cycle, new Map([["bad", true]])]) {
      channel.port2.postMessage({ type: "loci:state", nonce, state });
    }
    channel.port2.postMessage({ type: "loci:state", nonce });
    channel.port2.postMessage({ type: "loci:error", nonce, message: { bad: true } });
    expect((await handle.copyContext()).payload.state).toEqual({ received: 2, current: 2, step: 2, error: "Sandbox crash" });
    childWindow.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("Async sandbox crash") }));
    expect((await handle.copyContext()).text).toContain('"error":"Async sandbox crash"');
    expect(host.querySelector("[data-loci-toolbar]")).not.toBeNull();

    await handle.destroy();
    expect(frame.parent).toBeUndefined();
    expect(host.querySelector("[data-loci-sandbox-frame]")).toBeNull();
    expect(channel.port1.closed).toBe(true);

    initialization = undefined;
    const inlineHost = setupHost({
      driverId: "iframe-sandbox",
      isolation: "iframe",
      props: { __sandboxHtml: "<p>Inline contents</p>", publicValue: 3 },
    }, new TestElement("loci-view", new SandboxDocument()));
    let loaderCalled = false;
    const inline = await hydrateViewElement(inlineHost, {
      [serialized.id]: async () => {
        loaderCalled = true;
        return {};
      },
    });
    const inlineFrame = inlineHost.querySelector("[data-loci-sandbox-frame]") as Iframe;
    expect(inlineFrame.srcdoc).toContain("<p>Inline contents</p>");
    runScript(inlineFrame.srcdoc.match(/<script>([\s\S]*?)<\/script>/)![1]);
    childWindow.dispatchEvent(new Event("DOMContentLoaded"));
    expect(initialization).toMatchObject({ props: { publicValue: 3 } });
    expect(initialization!.props).not.toHaveProperty("__sandboxHtml");
    expect(loaderCalled).toBe(false);
    await inline.destroy();
  } finally {
    restore();
  }
});

test("plugin-scoped drivers, adapters, and loaders unregister when their Cordis fiber unloads", async () => {
  const ctx = createLociViewer({
    [serialized.id]: async () => ({ default: "TSX component" }),
  });
  const driverId = "test-tsx";
  const fiber = ctx.plugin((pluginCtx) => {
    pluginCtx.views.registerDriver({
      id: driverId,
      async mount({ ctx, stageEl, loadModule, mountWithFrameworks }) {
        expect(ctx.driverId).toBe(driverId);
        const mod = await loadModule();
        return mountWithFrameworks(mod!, stageEl);
      },
    });
    pluginCtx.views.registerFramework({
      id: "tsx",
      canMount: (mod) => mod.default === "TSX component",
      mount(_mod, stage) { stage.textContent = "Adapted"; },
    });
    pluginCtx.views.registerLoaders({
      [serialized.componentPath]: async () => ({ mount(stage) { stage.textContent = "Plugin loader"; } }),
    });
  });
  await fiber.await();
  expect(() => ctx.views.registerDriver({ id: driverId, mount() {} })).toThrow("already registered");

  // Query the adapter via id while the plugin's path loader is also active.
  const custom = setupHost({ componentPath: "docs/_views/alternate.tsx", kind: "test-tsx", driverId });
  const builtIn = setupHost();
  const customHandle = await hydrateViewElement(custom, ctx);
  const builtInHandle = await hydrateViewElement(builtIn, ctx);
  expect(custom.querySelector("[data-loci-stage]")?.textContent).toBe("Adapted");
  expect(builtIn.querySelector("[data-loci-stage]")?.textContent).toBe("Plugin loader");

  await fiber.dispose();
  const missingDriver = await hydrateViewElement(custom, ctx);
  const missingAdapter = await hydrateViewElement(builtIn, ctx);
  expect(custom.querySelector('[data-loci-view-error="missing"]')?.textContent).toContain(driverId);
  expect(builtIn.querySelector('[data-loci-view-error="adapter"]')?.textContent).toContain("framework adapter");

  const unregister = ctx.views.registerDriver({ id: driverId, mount() {} });
  await unregister();
  await Promise.all([customHandle.destroy(), builtInHandle.destroy(), missingDriver.destroy(), missingAdapter.destroy()]);
});

test("HMR keeps the viewer and waits for old plugin teardown before installing replacement capabilities", async () => {
  const restore = replaceGlobals({
    window: {},
    document: new TestDocument(),
    customElements: { get: () => TestElement },
  });
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const driverId = "refreshable";
  try {
    const viewer = defineViews({}, {
      plugins: [(ctx) => {
        ctx.views.registerDriver({ id: driverId, mount() {} });
        ctx.effect(() => () => release.promise);
        started.resolve();
      }],
    });
    await started.promise;

    let replacementMounted = false;
    const updated = defineViews({}, {
      drivers: [{
        id: driverId,
        mount({ stageEl }) {
          stageEl.textContent = "Replacement";
          replacementMounted = true;
        },
      }],
    });
    expect(updated).toBe(viewer);
    const host = setupHost({ driverId });
    const mounting = hydrateViewElement(host, updated);
    await Bun.sleep(0);
    expect(replacementMounted).toBe(false);
    release.resolve();
    const handle = await mounting;
    expect(replacementMounted).toBe(true);
    expect(host.querySelector("[data-loci-stage]")?.textContent).toBe("Replacement");
    await handle.destroy();
  } finally {
    release.resolve();
    defineViews({});
    restore();
  }
});
