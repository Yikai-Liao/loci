/**
 * Cordis-backed browser view runtime (`ViewsService` at `ctx.views`) and `<loci-view>` custom element.
 *
 * Manages driver dispatch (`svg-inline`, `json-canvas`, `dom-module`, `iframe-sandbox`), per-mount
 * `Fiber` resource rollback, `ShadowRoot` / `MessageChannel` sandbox confinement, scrolly/table DOM
 * bindings, and `[Loci Context Pointer]` clipboard handoff.
 */

import { Context, type Effect, type Fiber, type Plugin, Service } from "@deepseek-ai/cordis";
import { formatContextPointer } from "../pointer.ts";
import type { CanvasEdge, CanvasNode, ContextPointerPayload, SerializedViewContract, TargetAnchor, ViewIsolation } from "../types.ts";
import { createInfiniteViewport } from "./viewport.ts";

declare module "@deepseek-ai/cordis" {
  interface Context {
    views: ViewsService;
  }
}

/** Synchronous or asynchronous resource disposer registered during view mount. */
export type ViewCleanup = () => void | Promise<void>;

/** Imperative lifecycle and state-export hooks returned by a mounted view or driver. */
export interface ViewController {
  updateStep?: (stepIndex: number) => void;
  snapshot?: () => unknown;
  destroy?: ViewCleanup;
}

/** Accepted return values from `ViewModule.mount` and `ViewDriver.mount`. */
export type ViewMountResult = void | ViewCleanup | ViewController;

/**
 * Per-mount context passed to view modules and drivers.
 *
 * Resources registered via `signal`, `effect`, or `onDispose` belong to this mount's Cordis `Fiber`
 * and unwind in LIFO order on unmount, element disconnect, or mid-mount failure.
 */
export interface ViewMountContext<TProps = Record<string, unknown>, TFixture = unknown> {
  id: string;
  kind: string;
  driverId: string;
  isolation: ViewIsolation;
  props: TProps;
  fixture: TFixture;
  docPath: string;
  component: string;
  componentPath: string;
  targets: TargetAnchor[];
  step: number | null;
  signal: AbortSignal;
  effect: Fiber["effect"];
  onDispose: (cleanup: ViewCleanup) => void;
}

/** Program payload executed inside an `iframe-sandbox` `<iframe sandbox="allow-scripts">` document. */
export interface SandboxProgram {
  html?: string;
  css?: string;
  script?: string;
}

/** Expected exports of a view module loaded via `ViewRegistry`. */
export interface ViewModule {
  mount?: (stage: HTMLElement, ctx: ViewMountContext) => ViewMountResult | Promise<ViewMountResult>;
  sandbox?: SandboxProgram | ((ctx: Pick<ViewMountContext, "id" | "kind" | "props" | "fixture" | "step">) => SandboxProgram);
  default?: unknown;
  [key: string]: unknown;
}

/** Lazy dynamic-import loader returning a `ViewModule`. */
export type ViewLoader = () => Promise<ViewModule>;
/** Map from repo-relative component path (or view `id`) to its lazy loader. */
export type ViewRegistry = Record<string, ViewLoader>;
/** Lazy dynamic-import loader returning deterministic fixture data. */
export type FixtureLoader = () => Promise<unknown>;
/** Map from repo-relative fixture path to its lazy loader. */
export type FixtureRegistry = Record<string, FixtureLoader>;

/** Framework adapter used by `dom-module` when a `ViewModule` relies on a framework default export instead of `mount()`. */
export interface ViewFrameworkAdapter {
  id: string;
  canMount: (mod: ViewModule) => boolean;
  mount: (mod: ViewModule, stage: HTMLElement, ctx: ViewMountContext) => ViewMountResult | Promise<ViewMountResult>;
}

/** Arguments supplied by `ViewsService` when invoking a registered `ViewDriver`. */
export interface ViewDriverMountArgs {
  contract: SerializedViewContract;
  hostEl: HTMLElement;
  stageEl: HTMLElement;
  ctx: ViewMountContext;
  loadModule: () => Promise<ViewModule | undefined>;
  mountWithFrameworks: (mod: ViewModule, targetRoot: HTMLElement) => Promise<ViewMountResult>;
  reportRuntimeError: (message: string) => void;
}

/**
 * Driver owning stage rendering for its `id` (`svg-inline`, `json-canvas`, `dom-module`, `iframe-sandbox`, or custom).
 *
 * Implementations must acquire DOM, timer, listener, and channel resources through `args.ctx`
 * so partial failures and disconnects roll back cleanly.
 */
export interface ViewDriver {
  id: string;
  mount: (args: ViewDriverMountArgs) => ViewMountResult | Promise<ViewMountResult>;
}

/** Host configuration and extension capabilities passed to `createLociViewer`, `hydrateViewElement`, or `defineViews`. */
export interface DefineViewsOptions {
  fixtures?: FixtureRegistry;
  repoRef?: string;
  plugins?: Plugin[];
  frameworks?: ViewFrameworkAdapter[];
  drivers?: ViewDriver[];
  writeClipboard?: (text: string) => Promise<void> | void;
}

/** Caller handle for a mounted `<loci-view>` instance, safe to invoke during or after async mount teardown. */
export interface MountedViewHandle {
  setStep: (index: number) => void;
  copyContext: () => Promise<{ text: string; payload: ContextPointerPayload }>;
  getSnapshotState: () => unknown;
  destroy: () => Promise<void>;
}

function readContract(raw: string | null): SerializedViewContract | null {
  if (raw === null) return null;
  try {
    const contract = JSON.parse(raw) as Partial<SerializedViewContract> | null;
    if (
      !contract ||
      typeof contract.id !== "string" ||
      typeof contract.kind !== "string" ||
      (contract.driverId !== undefined && (typeof contract.driverId !== "string" || !contract.driverId)) ||
      (contract.isolation !== undefined && contract.isolation !== "none" && contract.isolation !== "shadow" && contract.isolation !== "iframe") ||
      typeof contract.component !== "string" ||
      typeof contract.componentPath !== "string" ||
      typeof contract.componentHref !== "string" ||
      typeof contract.docPath !== "string" ||
      !contract.props || typeof contract.props !== "object" || Array.isArray(contract.props) ||
      !Array.isArray(contract.targets) ||
      !contract.targets.every((target) => typeof target?.raw === "string" && typeof target.path === "string")
    ) return null;

    return contract as SerializedViewContract;
  } catch {
    return null;
  }
}

type ViewErrorKind = "contract" | "missing" | "adapter" | "runtime";

class ViewMountError extends Error {
  constructor(readonly kind: ViewErrorKind, message: string) {
    super(message);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function renderStageError(stage: HTMLElement, kind: ViewErrorKind, message: string): void {
  const error = stage.querySelector<HTMLElement>(":scope > [data-loci-view-error]")
    ?? stage.appendChild(stage.ownerDocument.createElement("div"));
  error.setAttribute("data-loci-view-error", kind);
  error.textContent = message;
}

function targetLabel(target: TargetAnchor): string {
  const fileBase = target.path.split("/").pop() ?? "";
  if (target.symbol) return `${fileBase}#${target.symbol}`;
  if (target.startLine) {
    const end = target.endLine && target.endLine !== target.startLine ? `-L${target.endLine}` : "";
    return `${fileBase}:L${target.startLine}${end}`;
  }
  return fileBase;
}

function installToolbar(hostEl: HTMLElement, stage: HTMLElement, contract: SerializedViewContract): HTMLButtonElement {
  const doc = hostEl.ownerDocument ?? document;
  const toolbar = doc.createElement("div");
  toolbar.setAttribute("data-loci-toolbar", "");

  const component = doc.createElement("a");
  component.setAttribute("data-loci-action", "open-component");
  component.setAttribute("href", contract.componentHref);
  component.setAttribute("data-loci-path", contract.componentPath);
  component.textContent = "Open Component";
  toolbar.appendChild(component);

  contract.targets.forEach((target, index) => {
    const link = doc.createElement("a");
    link.setAttribute("data-loci-action", "open-target");
    link.setAttribute("data-loci-target-index", String(index));
    link.setAttribute("data-loci-target", target.raw);
    link.setAttribute("href", target.href ?? "#");
    link.textContent = targetLabel(target);
    toolbar.appendChild(link);
  });

  const copyBtn = doc.createElement("button");
  copyBtn.setAttribute("type", "button");
  copyBtn.setAttribute("data-loci-action", "copy-context");
  copyBtn.textContent = "Copy Frame for Agent";
  toolbar.appendChild(copyBtn);

  hostEl.querySelector(":scope > [data-loci-toolbar]")?.remove();
  hostEl.insertBefore(toolbar, stage);
  return copyBtn;
}

type CanvasSide = NonNullable<CanvasEdge["fromSide"]>;

function pickCanvasSide(from: CanvasNode, to: CanvasNode, invert = false): CanvasSide {
  const dx = (to.x + to.width / 2 - (from.x + from.width / 2)) * (invert ? -1 : 1);
  const dy = (to.y + to.height / 2 - (from.y + from.height / 2)) * (invert ? -1 : 1);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}

function canvasSideAnchor(node: CanvasNode, side: CanvasSide): { x: number; y: number; nx: number; ny: number } {
  switch (side) {
    case "top":
      return { x: node.x + node.width / 2, y: node.y, nx: 0, ny: -1 };
    case "bottom":
      return { x: node.x + node.width / 2, y: node.y + node.height, nx: 0, ny: 1 };
    case "left":
      return { x: node.x, y: node.y + node.height / 2, nx: -1, ny: 0 };
    case "right":
      return { x: node.x + node.width, y: node.y + node.height / 2, nx: 1, ny: 0 };
  }
}

function mountCanvas(stage: HTMLElement, canvas: unknown, ctx: ViewMountContext): ViewController {
  const doc = stage.ownerDocument ?? document;
  const svgNS = "http://www.w3.org/2000/svg";
  const board = doc.createElementNS(svgNS, "svg");
  board.setAttribute("data-loci-canvas", "");
  const spec = canvas as { nodes?: CanvasNode[]; edges?: CanvasEdge[] } | undefined;
  const nodes = spec?.nodes ?? [];
  const edges = spec?.edges ?? [];
  const renderedNodes = new Map<string, CanvasNode>();
  const cardSlots: Element[] = [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    if (node.type !== "file" && node.type !== "text" && node.type !== "group") continue;
    renderedNodes.set(node.id, node);

    const card = doc.createElement("article");
    card.setAttribute("data-loci-canvas-node", node.type);
    card.setAttribute("data-loci-canvas-node-id", node.id);
    if (node.resolvedTier) card.setAttribute("data-loci-tier", node.resolvedTier);
    if (node.type === "file" && node.resolvedRoute) {
      if (node.resolvedTier) {
        const tierBadge = doc.createElement("span");
        tierBadge.setAttribute("data-loci-canvas-tier", "");
        tierBadge.textContent = node.resolvedTier.toUpperCase();
        card.appendChild(tierBadge);
      }
      const link = doc.createElement("a");
      link.setAttribute("href", node.resolvedRoute);
      link.textContent = node.resolvedTitle ?? node.file ?? "";
      card.appendChild(link);
      if (node.resolvedDescription) {
        const desc = doc.createElement("p");
        desc.setAttribute("data-loci-canvas-desc", "");
        desc.textContent = node.resolvedDescription;
        card.appendChild(desc);
      }
    } else {
      card.textContent = node.text ?? node.label ?? node.resolvedTitle ?? node.file ?? "";
    }

    // SVG geometry keeps the spatial layout independent of shell styles.
    const slot = doc.createElementNS(svgNS, "foreignObject");
    slot.setAttribute("x", String(node.x));
    slot.setAttribute("y", String(node.y));
    slot.setAttribute("width", String(node.width));
    slot.setAttribute("height", String(node.height));
    slot.appendChild(card);
    cardSlots.push(slot);
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + node.width);
    maxY = Math.max(maxY, node.y + node.height);
  }

  const validEdges = edges.filter((edge) => renderedNodes.has(edge.fromNode) && renderedNodes.has(edge.toNode));
  if (validEdges.length > 0) {
    const markerId = `loci-arrow-${ctx.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    const defs = doc.createElementNS(svgNS, "defs");
    const marker = doc.createElementNS(svgNS, "marker");
    marker.setAttribute("id", markerId);
    marker.setAttribute("viewBox", "0 0 10 10");
    marker.setAttribute("refX", "8.5");
    marker.setAttribute("refY", "5");
    marker.setAttribute("markerWidth", "6");
    marker.setAttribute("markerHeight", "6");
    marker.setAttribute("orient", "auto-start-reverse");
    const arrow = doc.createElementNS(svgNS, "path");
    arrow.setAttribute("d", "M 0 1.5 L 8.5 5 L 0 8.5 z");
    arrow.setAttribute("fill", "currentColor");
    marker.appendChild(arrow);
    defs.appendChild(marker);
    board.appendChild(defs);

    const edgeLayer = doc.createElementNS(svgNS, "g");
    edgeLayer.setAttribute("data-loci-canvas-edges", "");
    for (const edge of validEdges) {
      const from = renderedNodes.get(edge.fromNode)!;
      const to = renderedNodes.get(edge.toNode)!;
      const start = canvasSideAnchor(from, edge.fromSide ?? pickCanvasSide(from, to));
      const end = canvasSideAnchor(to, edge.toSide ?? pickCanvasSide(from, to, true));
      const pull = Math.max(28, Math.hypot(end.x - start.x, end.y - start.y) * 0.35);
      const c1x = start.x + start.nx * pull;
      const c1y = start.y + start.ny * pull;
      const c2x = end.x + end.nx * pull;
      const c2y = end.y + end.ny * pull;

      const group = doc.createElementNS(svgNS, "g");
      group.setAttribute("data-loci-canvas-edge", edge.id);
      const path = doc.createElementNS(svgNS, "path");
      path.setAttribute("data-loci-canvas-edge-path", "");
      path.setAttribute("d", `M ${start.x} ${start.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${end.x} ${end.y}`);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "currentColor");
      path.setAttribute("stroke-width", "1.5");
      path.setAttribute("marker-end", `url(#${markerId})`);
      group.appendChild(path);

      if (edge.label) {
        const mx = 0.125 * start.x + 0.375 * c1x + 0.375 * c2x + 0.125 * end.x;
        const my = 0.125 * start.y + 0.375 * c1y + 0.375 * c2y + 0.125 * end.y - 6;
        const label = doc.createElementNS(svgNS, "text");
        label.setAttribute("data-loci-canvas-edge-label", "");
        label.setAttribute("x", String(Math.round(mx)));
        label.setAttribute("y", String(Math.round(my)));
        label.setAttribute("text-anchor", "middle");
        label.textContent = edge.label;
        group.appendChild(label);
      }
      edgeLayer.appendChild(group);
    }
    board.appendChild(edgeLayer);
  }

  for (const slot of cardSlots) board.appendChild(slot);

  const hasCards = cardSlots.length > 0;
  const width = hasCards ? Math.max(1, maxX - minX) : 1;
  const height = hasCards ? Math.max(1, maxY - minY) : 1;
  board.setAttribute("width", String(width));
  board.setAttribute("height", String(height));
  board.setAttribute("viewBox", `${hasCards ? minX : 0} ${hasCards ? minY : 0} ${width} ${height}`);

  const originalStyle = stage.getAttribute("style");
  ctx.onDispose(() => {
    if (originalStyle === null) stage.removeAttribute("style");
    else stage.setAttribute("style", originalStyle);
  });
  stage.style.minHeight = "320px";
  const viewport = createInfiniteViewport(stage);
  ctx.onDispose(viewport.destroy);
  viewport.world.appendChild(board);
  if (hasCards) viewport.fitToBounds({ minX: 0, minY: 0, maxX: width, maxY: height });
  return { snapshot: viewport.getState };
}

async function loadFixture(loader: FixtureLoader | undefined): Promise<unknown> {
  const fixture = await loader?.();
  if (fixture && typeof fixture === "object" && Object.keys(fixture).length === 1 && "default" in fixture) {
    const value = fixture.default;
    if (value !== undefined || Object.prototype.toString.call(fixture) === "[object Module]") return value;
  }
  return fixture;
}

async function quiesceFiber(fiber: Fiber): Promise<void> {
  await Promise.resolve(fiber.dispose());
  while (fiber.inertia !== undefined) await fiber.inertia;
}

async function runCleanup(cleanup: ViewCleanup): Promise<void> {
  try {
    await cleanup();
  } catch (error) {
    console.error("[@loci/core] View cleanup failed:", error);
  }
}

function createMountScope(fiber: Fiber): Pick<ViewMountContext, "signal" | "effect" | "onDispose"> & {
  drain: () => Promise<void>;
} {
  const abortController = new AbortController();
  const { signal } = abortController;
  const disposers = new Set<ViewCleanup>();
  let draining: Promise<void> | undefined;

  const register = (cleanup: ViewCleanup): ViewCleanup => {
    if (signal.aborted) {
      const done = runCleanup(cleanup);
      return () => done;
    }

    const dispose = () => {
      if (disposers.delete(dispose)) return runCleanup(cleanup);
    };
    disposers.add(dispose);
    return dispose;
  };

  const drain = () => {
    if (!draining) {
      draining = Promise.resolve().then(async () => {
        for (const dispose of [...disposers].reverse()) await dispose();
      });
      abortController.abort();
    }
    return draining;
  };
  fiber.ctx.effect(() => drain, "loci:mount-scope");

  // Cordis disposes separate fiber effects concurrently; funnel acquired cleanups into one
  // LIFO stack for ordered unmount while preserving explicit effect disposal while active.
  const collect = (cleanup: ViewCleanup) => {
    const acquiredAfterAbort = signal.aborted;
    const dispose = register(cleanup);
    return () => {
      if (acquiredAfterAbort || (!signal.aborted && fiber.uid !== null)) return dispose();
    };
  };
  function scopeEffect(result: Effect): Effect {
    if (typeof result === "function") return collect(result);
    if (result == null) return result;
    if ("then" in result) return result.then(collect);
    if (Symbol.iterator in result) return mapDisposers(result, collect);
    return (async function* () {
      for await (const cleanup of result) yield collect(cleanup);
    })();
  }

  const effect: Fiber["effect"] = (execute, label) => fiber.ctx.effect(() => {
    signal.throwIfAborted();
    return scopeEffect(execute());
  }, label);

  return { signal, effect, onDispose: register, drain };
}

function* mapDisposers(effect: Iterable<ViewCleanup, void, void>, collect: (cleanup: ViewCleanup) => ViewCleanup) {
  const iterator = effect[Symbol.iterator]();
  let item = iterator.next();
  try {
    while (!item.done) {
      yield collect(item.value);
      item = iterator.next();
    }
    if (typeof item.value === "function") yield collect(item.value);
  } finally {
    if (!item.done) iterator.return?.();
  }
}

const inlineDriver: ViewDriver = { id: "svg-inline", mount() {} };
const canvasDriver: ViewDriver = {
  id: "json-canvas",
  mount: ({ contract, stageEl, ctx }) => mountCanvas(stageEl, contract.props.canvas, ctx),
};

const domDriver: ViewDriver = {
  id: "dom-module",
  async mount({ contract, stageEl, ctx, loadModule, mountWithFrameworks }) {
    if (contract.isolation === "iframe") throw new Error("The dom-module driver cannot mount in iframe isolation.");
    const mod = await loadModule();
    ctx.signal.throwIfAborted();
    if (!mod) throw new ViewMountError("missing", `Unregistered view component: ${contract.componentPath}`);

    let mountRoot = stageEl;
    if (contract.isolation === "shadow" && typeof stageEl.attachShadow === "function") {
      const shadow = stageEl.shadowRoot ?? stageEl.attachShadow({ mode: "open" });
      mountRoot = stageEl.ownerDocument.createElement("div");
      mountRoot.setAttribute("data-loci-shadow-root", "");
      ctx.onDispose(() => { shadow.textContent = ""; });
      shadow.appendChild(mountRoot);
    }

    return typeof mod.mount === "function" ? mod.mount(mountRoot, ctx) : mountWithFrameworks(mod, mountRoot);
  },
};

function sandboxDocument(program: SandboxProgram, nonce: string): string {
  const scriptLiteral = (value: string) => JSON.stringify(value).replaceAll("<", "\\u003c");
  const script = scriptLiteral(`try {
${program.script ?? ""}
} catch (error) {
  window.dispatchEvent(new ErrorEvent("error", { error, message: error?.message ?? String(error) }));
}`);
  const css = program.css?.replace(/<(?=\/style)/gi, "\\3c ") ?? "";

  return `<!doctype html><html><head><meta charset="utf-8">
<script>
(() => {
  const nonce = ${scriptLiteral(nonce)};
  const stepListeners = [];
  let port;
  let startupError;
  const report = (message) => {
    if (port) port.postMessage({ type: "loci:error", nonce, message: String(message) });
    else startupError = message;
  };
  window.addEventListener("error", (event) => report(event.message));
  window.addEventListener("unhandledrejection", (event) => report(event.reason?.message ?? event.reason));

  function init(event) {
    const data = event.data;
    if (event.source !== parent || data?.type !== "loci:init" || data.nonce !== nonce || !event.ports[0]) return;
    window.removeEventListener("message", init);
    port = event.ports[0];
    window.loci = {
      id: data.id,
      kind: data.kind,
      props: data.props,
      fixture: data.fixture,
      step: data.step,
      publishState(state) { port.postMessage({ type: "loci:state", nonce, state }); },
      onStep(fn) { stepListeners.push(fn); },
    };
    port.onmessage = ({ data }) => {
      if (data?.type !== "loci:step" || data.nonce !== nonce) return;
      window.loci.step = data.step;
      for (const listener of stepListeners) {
        try { listener(data.step); }
        catch (error) { report(error?.message ?? error); }
      }
    };
    if (startupError !== undefined) report(startupError);
    const script = document.createElement("script");
    script.textContent = ${script};
    document.head.appendChild(script);
  }

  window.addEventListener("message", init);
  window.addEventListener("DOMContentLoaded", () => {
    parent.postMessage({ type: "loci:boot", nonce }, "*");
  }, { once: true });
})();
</script>${css ? `<style>${css}</style>` : ""}</head>
<body><div id="loci-sandbox-root">${program.html ?? ""}</div></body></html>`;
}

const maxSandboxMessageBytes = 256 * 1024;

function readSandboxMessage(data: unknown, nonce: string): { type: string; state?: unknown; message?: unknown } | undefined {
  if (!data || typeof data !== "object" || !("nonce" in data) || data.nonce !== nonce || !("type" in data)) return;
  if (data.type === "loci:state") {
    if (!Object.hasOwn(data, "state")) return;
  } else if (data.type !== "loci:error" || !("message" in data) || typeof data.message !== "string") {
    return;
  }
  try {
    const json = JSON.stringify(data, (_key, value) => {
      if (value && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) {
        throw new TypeError("Sandbox messages must contain JSON values.");
      }
      return value;
    });
    if (json.length <= maxSandboxMessageBytes && new TextEncoder().encode(json).byteLength <= maxSandboxMessageBytes) {
      return JSON.parse(json);
    }
  } catch {
    // Drop malformed, oversized, or non-JSON structured-clone payloads sent by untrusted iframe code.
  }
}

const sandboxDriver: ViewDriver = {
  id: "iframe-sandbox",
  async mount({ contract, stageEl, ctx, loadModule, reportRuntimeError }) {
    const { __sandboxHtml, ...props } = contract.props;
    let program: SandboxProgram | undefined;
    if (typeof __sandboxHtml === "string") {
      program = { html: __sandboxHtml };
    } else {
      const mod = await loadModule();
      ctx.signal.throwIfAborted();
      program = typeof mod?.sandbox === "function" ? mod.sandbox(ctx) : mod?.sandbox;
      if (!program) throw new ViewMountError("missing", `No sandbox program for ${contract.componentPath}.`);
    }
    if (typeof MessageChannel !== "function") throw new Error("Iframe isolation requires MessageChannel.");

    const doc = stageEl.ownerDocument;
    const parentWindow = doc.defaultView ?? window;
    const frame = doc.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.setAttribute("data-loci-sandbox-frame", "");
    frame.setAttribute("title", contract.id);
    frame.setAttribute("style", "width:100%;border:0;display:block;min-height:240px");

    const nonce = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    const { port1, port2 } = new MessageChannel();
    let initialized = false;
    let step = ctx.step;
    let latestSandboxState: unknown;

    const onBoot = (event: MessageEvent) => {
      const child = frame.contentWindow;
      if (initialized || ctx.signal.aborted || !child || event.source !== child ||
          event.data?.type !== "loci:boot" || event.data.nonce !== nonce) return;
      try {
        child.postMessage({ type: "loci:init", nonce, id: ctx.id, kind: ctx.kind, props, fixture: ctx.fixture, step }, "*", [port2]);
        initialized = true;
        parentWindow.removeEventListener("message", onBoot);
      } catch (error) {
        reportRuntimeError(errorMessage(error));
      }
    };

    ctx.onDispose(() => {
      port1.close();
      if (!initialized) port2.close();
      parentWindow.removeEventListener("message", onBoot);
      frame.remove();
    });
    port1.onmessage = ({ data }) => {
      if (ctx.signal.aborted) return;
      const message = readSandboxMessage(data, nonce);
      if (message?.type === "loci:state") latestSandboxState = message.state;
      if (message?.type === "loci:error" && typeof message.message === "string") reportRuntimeError(message.message);
    };
    parentWindow.addEventListener("message", onBoot);
    frame.srcdoc = sandboxDocument(program, nonce);
    stageEl.appendChild(frame);

    return {
      updateStep(index) {
        step = index;
        if (initialized) port1.postMessage({ type: "loci:step", nonce, step });
      },
      snapshot: () => latestSandboxState,
    };
  },
};

type LoaderRegistration = { views: ViewRegistry; fixtures?: FixtureRegistry };
type ViewerCapabilities = Pick<DefineViewsOptions, "drivers" | "frameworks" | "plugins">;
const mountedViews = new WeakMap<HTMLElement, MountedViewHandle>();
const capabilityScopes = new WeakMap<Context, { fiber: Fiber; previousTeardown?: Promise<void> }>();

function replaceViewerCapabilities(ctx: Context, options: ViewerCapabilities): void {
  const previous = capabilityScopes.get(ctx);
  const previousTeardown = previous && Promise.all([
    previous.previousTeardown,
    quiesceFiber(previous.fiber),
  ]).then(() => {});
  const fiber = ctx.plugin(async (scope) => {
    if (previousTeardown) await previousTeardown;
    if (scope.fiber.uid === null) return;
    for (const driver of options.drivers ?? []) scope.views.registerDriver(driver);
    for (const adapter of options.frameworks ?? []) scope.views.registerFramework(adapter);
    for (const plugin of options.plugins ?? []) scope.plugin(plugin);
  });
  capabilityScopes.set(ctx, { fiber, previousTeardown });
}

/**
 * Cordis `Service` at `ctx.views` owning view drivers, framework adapters, lazy registries,
 * and per-element mount lifecycles.
 */
export class ViewsService extends Service {
  private readonly drivers = new Map<string, ViewDriver>();
  private readonly frameworks = new Set<{ adapter: ViewFrameworkAdapter }>();
  private readonly loaders: LoaderRegistration[] = [];

  constructor(ctx: Context, private readonly options?: DefineViewsOptions) {
    super(ctx, "views");
    for (const driver of options?.drivers ?? []) this.registerDriver(driver);
    for (const adapter of options?.frameworks ?? []) this.registerFramework(adapter);
    if (options?.fixtures) this.registerLoaders({}, options.fixtures);
  }

  /**
   * Registers a `ViewDriver` scoped to the calling Cordis plugin context.
   *
   * @throws {Error} Inside the Cordis effect if `driver.id` is already registered.
   */
  registerDriver(driver: ViewDriver): () => Promise<void> {
    const id = driver.id;
    return this.ctx.effect(() => {
      if (this.drivers.has(id)) throw new Error(`View driver "${id}" is already registered.`);
      this.drivers.set(id, driver);
      return () => {
        if (this.drivers.get(id) === driver) this.drivers.delete(id);
      };
    }, `loci:driver:${id}`);
  }

  /** Registers a `ViewFrameworkAdapter` scoped to the calling Cordis plugin context. */
  registerFramework(adapter: ViewFrameworkAdapter): () => Promise<void> {
    const registration = { adapter };
    return this.ctx.effect(() => {
      this.frameworks.add(registration);
      return () => { this.frameworks.delete(registration); };
    }, `loci:framework:${adapter.id}`);
  }

  /**
   * Prepends view and fixture loader registries so newer registrations (e.g. HMR updates)
   * take lookup precedence until the owning Cordis fiber unloads.
   */
  registerLoaders(views: ViewRegistry, fixtures?: FixtureRegistry): () => Promise<void> {
    const registration = { views, fixtures };
    return this.ctx.effect(() => {
      this.loaders.unshift(registration);
      return () => { this.loaders.splice(this.loaders.indexOf(registration), 1); };
    }, "loci:loaders");
  }

  private findLoader<K extends keyof LoaderRegistration>(kind: K, name: string) {
    for (const registration of this.loaders) {
      const registry = registration[kind];
      if (registry && Object.hasOwn(registry, name)) return registry[name] as NonNullable<LoaderRegistration[K]>[string];
    }
  }

  /**
   * Mounts `hostEl` inside a dedicated child Cordis `Fiber`, registering the handle immediately so
   * element disconnect or re-mount cancels pending module/fixture loads.
   *
   * Installs `[data-loci-toolbar]` outside `[data-loci-stage]`, resolves the view driver, and catches
   * mount failures into `[data-loci-view-error]` after rolling back acquired resources in LIFO order.
   */
  async mountElement(hostEl: HTMLElement): Promise<MountedViewHandle> {
    void mountedViews.get(hostEl)?.destroy();
    const doc = hostEl.ownerDocument;
    const stage = hostEl.querySelector<HTMLElement>(":scope > [data-loci-stage]") ?? doc.createElement("div");
    stage.setAttribute("data-loci-stage", "");
    if (!stage.parentNode) hostEl.appendChild(stage);

    const contract = readContract(hostEl.getAttribute("data-contract"));
    const inlineStage = hostEl.dataset.inlineStage === "true";
    const preserveStage = inlineStage && (contract?.driverId === "svg-inline" || (
      contract?.driverId === undefined && contract?.isolation !== "iframe"
    ));

    const viewerCtx = this.ctx;
    const mountFiber = viewerCtx.plugin(() => {}, undefined);
    const { signal, effect, onDispose, drain } = createMountScope(mountFiber);
    const copyBtn = contract && installToolbar(hostEl, stage, contract);
    const readPendingStep = () => hostEl.dataset.pendingStep === undefined ? null : Number(hostEl.dataset.pendingStep);
    let activeStep = readPendingStep();
    let controller: ViewController | undefined;
    let lastError: string | null = null;
    let copiedTimer: ReturnType<typeof setTimeout> | undefined;
    let disposing: Promise<void> | undefined;

    const isCurrent = () => mountedViews.get(hostEl) === handle;
    const report = (message: string, kind: ViewErrorKind = "runtime") => {
      if (!isCurrent()) return;
      lastError = message;
      renderStageError(stage, kind, message);
    };

    const getSnapshotState = () => {
      const step = activeStep;
      try {
        const raw = controller?.snapshot?.();
        const metadata = { ...(step === null ? {} : { step }), ...(lastError === null ? {} : { error: lastError }) };
        let state: unknown;
        if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
          const snapshot = { ...raw as Record<string, unknown> };
          if (typeof snapshot.toJSON === "function") delete snapshot.toJSON;
          state = {
            ...snapshot,
            ...(step !== null && !("step" in raw) ? { step } : {}),
            ...(lastError === null ? {} : { error: lastError }),
          };
        } else if (raw !== undefined) {
          state = step !== null || lastError !== null ? { value: raw, ...metadata } : raw;
        } else {
          state = metadata;
        }
        const json = JSON.stringify(state);
        if (json === undefined) throw new TypeError("View snapshot must be JSON-serializable.");
        return JSON.parse(json) as unknown;
      } catch (error) {
        report(errorMessage(error));
        return { ...(step === null ? {} : { step }), ...(lastError === null ? {} : { error: lastError }) };
      }
    };

    const copyContext = async () => {
      const payload: ContextPointerPayload = {
        repo: contract?.repoRef || this.options?.repoRef || "repo @ HEAD",
        doc: contract?.docPath ?? "",
        viewId: contract?.id ?? hostEl.dataset.viewId ?? "unknown-view",
        component: contract?.component ?? "unknown",
        targets: contract?.targets.map((target) => target.raw),
        state: getSnapshotState(),
      };
      const text = formatContextPointer(payload);
      if (this.options?.writeClipboard) await this.options.writeClipboard(text);
      else await (doc.defaultView?.navigator ?? navigator).clipboard.writeText(text);

      if (isCurrent() && copyBtn) {
        copyBtn.dataset.copied = "true";
        clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => delete copyBtn.dataset.copied, 1500);
        if (typeof copiedTimer !== "number") (copiedTimer as { unref?: () => void }).unref?.();

        const CopiedEvent = doc.defaultView?.CustomEvent ?? CustomEvent;
        hostEl.dispatchEvent(new CopiedEvent("loci:context-copied", { bubbles: true, detail: { text, payload } }));
      }
      return { text, payload };
    };

    const onCopy = () => {
      void copyContext().catch((error) => console.error("[@loci/core] Could not copy context:", error));
    };
    copyBtn?.addEventListener("click", onCopy);

    const rollback = async () => {
      await drain();
      controller = undefined;
      await quiesceFiber(mountFiber);
    };

    const handle: MountedViewHandle = {
      setStep(index) {
        if (!isCurrent()) return;
        activeStep = index;
        hostEl.dataset.pendingStep = String(index);
        try {
          controller?.updateStep?.(index);
        } catch (error) {
          report(errorMessage(error));
        }
      },
      copyContext,
      getSnapshotState,
      destroy() {
        if (disposing) return disposing;
        disposing = Promise.resolve().then(rollback);
        if (isCurrent()) mountedViews.delete(hostEl);
        copyBtn?.removeEventListener("click", onCopy);
        clearTimeout(copiedTimer);
        if (copyBtn) delete copyBtn.dataset.copied;
        // Async user code may still hold the stage after abort. Detach it before
        // the next mount can acquire a stage, preserving pre-rendered SVG.
        if (!preserveStage) stage.remove();
        void drain();
        return disposing;
      },
    };
    mountedViews.set(hostEl, handle);
    signal.addEventListener("abort", () => {
      if (mountFiber.uid === null && isCurrent()) void handle.destroy();
    }, { once: true });

    try {
      if (!contract) throw new ViewMountError("contract", "Missing or invalid view contract.");
      await mountFiber.await();
      signal.throwIfAborted();
      // Root-scoped mounts await pending HMR capability swaps; plugin-scoped mounts proceed
      // immediately so plugins can mount views during their own setup.
      const viewerRoot = viewerCtx.root;
      let configuration = viewerCtx.fiber === viewerRoot.fiber ? capabilityScopes.get(viewerRoot) : undefined;
      while (configuration) {
        await configuration.fiber.await();
        signal.throwIfAborted();
        const latest = capabilityScopes.get(viewerRoot);
        if (latest === configuration) break;
        configuration = latest;
      }
      const pathLoader = this.findLoader("views", contract.componentPath);
      // Derive default isolation and driverId when a serialized contract omits them.
      contract.isolation ??= contract.driverId === "iframe-sandbox" || contract.componentPath.endsWith(".html") ? "iframe" : "none";
      contract.driverId ??= contract.isolation === "iframe" ? "iframe-sandbox"
        : inlineStage ? "svg-inline"
        : contract.componentPath.endsWith(".canvas") && !pathLoader ? "json-canvas"
        : "dom-module";
      const driver = this.drivers.get(contract.driverId);
      if (!driver) throw new ViewMountError("missing", `Unregistered view driver: ${contract.driverId}`);
      const loader = pathLoader ?? this.findLoader("views", contract.id);
      const fixtureLoader = contract.fixturePath ? this.findLoader("fixtures", contract.fixturePath) : undefined;
      const fixture = fixtureLoader ? await loadFixture(fixtureLoader) : undefined;
      signal.throwIfAborted();

      const ctx: ViewMountContext = {
        id: contract.id,
        kind: contract.kind,
        driverId: contract.driverId,
        isolation: contract.isolation,
        props: contract.props,
        fixture,
        docPath: contract.docPath,
        component: contract.component,
        componentPath: contract.componentPath,
        targets: contract.targets,
        step: readPendingStep(),
        signal,
        effect,
        onDispose,
      };

      const result = await driver.mount({
        contract,
        hostEl,
        stageEl: stage,
        ctx,
        async loadModule() {
          signal.throwIfAborted();
          const mod = await loader?.();
          signal.throwIfAborted();
          return mod;
        },
        mountWithFrameworks: async (mod, root) => {
          signal.throwIfAborted();
          for (const { adapter } of this.frameworks) {
            if (adapter.canMount(mod)) return adapter.mount(mod, root, ctx);
          }
          throw new ViewMountError("adapter", `No mount export or matching framework adapter for ${contract.componentPath}.`);
        },
        reportRuntimeError: (message) => { if (!signal.aborted) report(message); },
      });

      const mounted = typeof result === "function" ? { destroy: result } : result || undefined;
      if (signal.aborted) {
        if (mounted?.destroy) await runCleanup(() => mounted.destroy!());
        return handle;
      }
      if (mounted?.destroy) onDispose(() => mounted.destroy!());
      controller = mounted;
      const step = readPendingStep();
      if (step !== null) handle.setStep(step);
    } catch (error) {
      if (!signal.aborted) {
        await rollback();
        if (isCurrent()) {
          if (!preserveStage) stage.textContent = "";
          report(errorMessage(error), error instanceof ViewMountError ? error.kind : "runtime");
        }
      }
    }
    return handle;
  }
}

/**
 * Creates a Cordis viewer `Context` with `ctx.views`, the four built-in drivers (`svg-inline`,
 * `json-canvas`, `dom-module`, `iframe-sandbox`), `registry`, and optional `options.plugins`.
 */
export function createLociViewer(registry: ViewRegistry = {}, options?: DefineViewsOptions): Context {
  const ctx = new Context();
  new ViewsService(ctx, options);
  for (const driver of [inlineDriver, canvasDriver, domDriver, sandboxDriver]) {
    ctx.plugin((pluginCtx) => { pluginCtx.views.registerDriver(driver); });
  }
  ctx.views.registerLoaders(registry);
  for (const plugin of options?.plugins ?? []) ctx.plugin(plugin);
  return ctx;
}

/** Mounts a single `<loci-view>` host element using an existing viewer `Context` or a fresh one. */
export async function hydrateViewElement(
  hostEl: HTMLElement,
  registryOrCtx: ViewRegistry | Context,
  options?: DefineViewsOptions,
): Promise<MountedViewHandle> {
  const ctx = Context.is(registryOrCtx) ? registryOrCtx : createLociViewer(registryOrCtx, options);
  return ctx.views.mountElement(hostEl);
}

interface ScrollyTarget extends HTMLElement {
  setStep?: (index: number) => void;
}

function bindActivation(element: HTMLElement, activate: () => void, ignoreLinks = false): void {
  const insideLink = (event: Event) => ignoreLinks && (event.target as Element | null)?.closest?.("a");
  element.addEventListener("click", (event) => {
    if (!insideLink(event)) activate();
  });
  element.addEventListener("keydown", (event) => {
    if ((event.key === "Enter" || event.key === " ") && !insideLink(event)) {
      event.preventDefault();
      activate();
    }
  });
}

/**
 * Binds click, keyboard, and `IntersectionObserver` step synchronization for `[data-loci-scrolly]`
 * sections under `root`. Idempotent per section via `data-loci-scrolly-bound`.
 */
export function bindScrollySections(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("[data-loci-scrolly]").forEach((section) => {
    if (section.hasAttribute("data-loci-scrolly-bound")) return;
    const target = section.querySelector<ScrollyTarget>("loci-view[data-scrolly-target]");
    const steps = Array.from(section.querySelectorAll<HTMLElement>("[data-scrolly-step]"));
    if (!target || steps.length === 0) return;
    section.setAttribute("data-loci-scrolly-bound", "");

    let currentStep: number;
    const activate = (index: number) => {
      currentStep = index;
      steps.forEach((step, i) => step.setAttribute("data-loci-active", String(i === index)));
      if (typeof target.setStep === "function") {
        target.setStep(index);
      } else {
        target.dataset.pendingStep = String(index);
      }
    };

    steps.forEach((step, index) => bindActivation(step, () => activate(index), true));
    activate(0);

    if (typeof IntersectionObserver === "function") {
      const visible = new Map<number, number>();
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const index = steps.indexOf(entry.target as HTMLElement);
            if (entry.isIntersecting) visible.set(index, entry.intersectionRatio);
            else visible.delete(index);
          }

          let bestIndex = currentStep;
          let bestRatio = -1;
          for (const [index, ratio] of visible) {
            if (ratio > bestRatio) {
              bestIndex = index;
              bestRatio = ratio;
            }
          }
          if (bestIndex !== currentStep) activate(bestIndex);
        },
        { rootMargin: "-22% 0px -42% 0px", threshold: [0.15, 0.4, 0.7] },
      );
      steps.forEach((step) => observer.observe(step));
    }
  });
}

/**
 * Enables ascending/descending column sorting on `table[data-table-sortable="true"]` elements under
 * `root`, preferring `data-sort-value` with natural text fallback. Idempotent via `data-loci-sort-bound`.
 */
export function bindSortableTables(root: ParentNode = document): void {
  root.querySelectorAll<HTMLTableElement>('table[data-table-sortable="true"]').forEach((table) => {
    if (table.hasAttribute("data-loci-sort-bound")) return;
    const headers = Array.from(table.querySelectorAll<HTMLTableCellElement>("thead th"));
    if (table.tBodies.length === 0 || headers.length === 0) return;
    table.setAttribute("data-loci-sort-bound", "");

    for (const header of headers) {
      const col = Number(header.dataset.sortCol ?? header.cellIndex);
      if (!Number.isInteger(col) || col < 0) continue;
      if (!header.hasAttribute("tabindex")) header.setAttribute("tabindex", "0");
      bindActivation(header, () => {
        const ascending = header.getAttribute("aria-sort") !== "ascending";
        for (const other of headers) other.removeAttribute("aria-sort");
        header.setAttribute("aria-sort", ascending ? "ascending" : "descending");

        for (const body of table.tBodies) {
          const rows = Array.from(body.rows);
          rows.sort((a, b) => {
            const ca = a.cells[col];
            const cb = b.cells[col];
            const na = Number(ca?.dataset.sortValue ?? NaN);
            const nb = Number(cb?.dataset.sortValue ?? NaN);
            const comparison = Number.isFinite(na) && Number.isFinite(nb)
              ? na - nb
              : (ca?.textContent ?? "").trim().localeCompare((cb?.textContent ?? "").trim(), undefined, { numeric: true });
            return ascending ? comparison : -comparison;
          });
          for (const row of rows) body.appendChild(row);
        }
      });
    }
  });
}

let activeViewer: { ctx: Context; options: DefineViewsOptions; unregisterLoaders?: () => Promise<void> } | undefined;

/**
 * Browser entrypoint creating or updating the singleton Cordis viewer `Context` across HMR reloads,
 * registering `<loci-view>` with lazy `IntersectionObserver` hydration, and binding scrolly/table controls.
 *
 * When invoked in SSR (`typeof window === "undefined"`), returns an isolated viewer `Context`
 * without touching DOM globals.
 */
export function defineViews(registry: ViewRegistry, options?: DefineViewsOptions): Context {
  if (typeof window === "undefined") return createLociViewer(registry, options);

  if (!activeViewer) {
    const settings: DefineViewsOptions = {};
    activeViewer = { ctx: createLociViewer({}, settings), options: settings };
  }
  const { ctx, options: settings } = activeViewer;
  if (settings.plugins !== options?.plugins || settings.drivers !== options?.drivers || settings.frameworks !== options?.frameworks) {
    const capabilities = { plugins: options?.plugins, drivers: options?.drivers, frameworks: options?.frameworks };
    replaceViewerCapabilities(ctx, capabilities);
    Object.assign(settings, capabilities);
  }
  settings.repoRef = options?.repoRef;
  settings.writeClipboard = options?.writeClipboard;
  void activeViewer.unregisterLoaders?.();
  activeViewer.unregisterLoaders = ctx.views.registerLoaders(registry, options?.fixtures);

  if (!customElements.get("loci-view")) {
    class LociViewElement extends HTMLElement {
      private observer?: IntersectionObserver;

      setStep(index: number): void {
        const handle = mountedViews.get(this);
        if (handle) handle.setStep(index);
        else this.dataset.pendingStep = String(index);
      }

      connectedCallback(): void {
        if (mountedViews.has(this) || this.observer) return;
        if (typeof IntersectionObserver === "function") {
          const observer = new IntersectionObserver((entries) => {
            if (this.observer !== observer || !entries.some((entry) => entry.isIntersecting)) return;
            observer.disconnect();
            this.observer = undefined;
            this.hydrate();
          }, { rootMargin: "240px 0px" });
          this.observer = observer;
          observer.observe(this);
        } else {
          this.hydrate();
        }
      }

      disconnectedCallback(): void {
        this.observer?.disconnect();
        this.observer = undefined;
        void mountedViews.get(this)?.destroy();
      }

      private hydrate(): void {
        if (this.isConnected && !mountedViews.has(this)) {
          void activeViewer!.ctx.views.mountElement(this).catch((error) => {
            console.error("[@loci/core] Could not start view mount:", error);
          });
        }
      }
    }

    customElements.define("loci-view", LociViewElement);
  }

  const bindAll = () => {
    bindScrollySections();
    bindSortableTables();
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindAll, { once: true });
  } else {
    bindAll();
  }
  return ctx;
}
