/**
 * Zero-dependency headless Infinite Pan/Zoom Viewport engine.
 *
 * Powers both Heptabase-style JSON Canvas spatial maps and Figma-style
 * read-only layered SVG + Motion boards at 60–120fps using GPU-composited
 * CSS transforms. Zero heavy canvas editor dependencies, MIT-clean.
 */

export interface ViewportBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface InfiniteViewportOptions {
  minScale?: number;
  maxScale?: number;
  initialBounds?: ViewportBounds;
  padding?: number;
  onChange?: (state: { x: number; y: number; scale: number }) => void;
}

export interface InfiniteViewportHandle {
  world: HTMLDivElement;
  getState: () => { x: number; y: number; scale: number };
  setTransform: (x: number, y: number, scale: number, animate?: boolean) => void;
  fitToBounds: (bounds?: ViewportBounds, animate?: boolean) => void;
  zoomBy: (factor: number, cx?: number, cy?: number) => void;
  focusRect: (x: number, y: number, w: number, h: number) => void;
  destroy: () => void;
}

export function createInfiniteViewport(
  host: HTMLElement,
  opts: InfiniteViewportOptions = {},
): InfiniteViewportHandle {
  const minScale = opts.minScale ?? 0.22;
  const maxScale = opts.maxScale ?? 2.4;
  const padding = opts.padding ?? 64;
  let savedBounds = opts.initialBounds;

  host.style.position = "relative";
  host.style.overflow = "hidden";
  host.style.touchAction = "none";
  host.style.userSelect = "none";
  host.style.cursor = "grab";

  const world = document.createElement("div");
  world.style.position = "absolute";
  world.style.left = "0";
  world.style.top = "0";
  world.style.transformOrigin = "0 0";
  world.style.willChange = "transform";
  host.appendChild(world);

  let x = 0;
  let y = 0;
  let scale = 1;
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let originX = 0;
  let originY = 0;
  let rafId = 0;

  const apply = (animate = false) => {
    world.style.transition = animate
      ? "transform 280ms cubic-bezier(0.22, 1, 0.36, 1)"
      : "none";
    world.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
    opts.onChange?.({ x, y, scale });
  };

  const clampScale = (s: number) => Math.max(minScale, Math.min(maxScale, s));

  const setTransform = (nx: number, ny: number, ns: number, animate = false) => {
    x = nx;
    y = ny;
    scale = clampScale(ns);
    apply(animate);
  };

  const zoomBy = (factor: number, cx?: number, cy?: number) => {
    const rect = host.getBoundingClientRect();
    const px = cx ?? rect.width / 2;
    const py = cy ?? rect.height / 2;
    const nextScale = clampScale(scale * factor);
    const ratio = nextScale / scale;
    x = px - (px - x) * ratio;
    y = py - (py - y) * ratio;
    scale = nextScale;
    apply(false);
  };

  const fitToBounds = (bounds?: ViewportBounds, animate = false) => {
    const b = bounds ?? savedBounds;
    if (!b) return;
    savedBounds = b;
    const rect = host.getBoundingClientRect();
    const vw = Math.max(240, rect.width);
    const vh = Math.max(200, rect.height);
    const bw = Math.max(100, b.maxX - b.minX);
    const bh = Math.max(100, b.maxY - b.minY);
    const nextScale = clampScale(
      Math.min((vw - padding * 2) / bw, (vh - padding * 2) / bh, 1.05),
    );
    const nx = (vw - bw * nextScale) / 2 - b.minX * nextScale;
    const ny = (vh - bh * nextScale) / 2 - b.minY * nextScale;
    setTransform(nx, ny, nextScale, animate);
  };

  const focusRect = (rx: number, ry: number, rw: number, rh: number) => {
    const rect = host.getBoundingClientRect();
    const targetScale = clampScale(
      Math.min((rect.width * 0.55) / Math.max(120, rw), (rect.height * 0.55) / Math.max(120, rh), 1.15),
    );
    const nx = rect.width / 2 - (rx + rw / 2) * targetScale;
    const ny = rect.height / 2 - (ry + rh / 2) * targetScale;
    setTransform(nx, ny, targetScale, true);
  };

  const onWheel = (ev: WheelEvent) => {
    ev.preventDefault();
    const rect = host.getBoundingClientRect();
    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;
    // Trackpad pinch sets ctrlKey; regular wheel also zooms smoothly like Figma/Heptabase
    const sensitivity = ev.ctrlKey ? 0.01 : 0.0018;
    const factor = Math.exp(-ev.deltaY * sensitivity);
    zoomBy(factor, px, py);
  };

  const onPointerDown = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    const target = ev.target as HTMLElement | null;
    if (target?.closest("button, a, input, [data-no-pan]")) return;
    dragging = true;
    startX = ev.clientX;
    startY = ev.clientY;
    originX = x;
    originY = y;
    host.style.cursor = "grabbing";
    host.setPointerCapture(ev.pointerId);
  };

  const onPointerMove = (ev: PointerEvent) => {
    if (!dragging) return;
    x = originX + (ev.clientX - startX);
    y = originY + (ev.clientY - startY);
    if (!rafId) {
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        apply(false);
      });
    }
  };

  const onPointerUp = (ev: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    host.style.cursor = "grab";
    if (host.hasPointerCapture(ev.pointerId)) {
      host.releasePointerCapture(ev.pointerId);
    }
  };

  host.addEventListener("wheel", onWheel, { passive: false });
  host.addEventListener("pointerdown", onPointerDown);
  host.addEventListener("pointermove", onPointerMove);
  host.addEventListener("pointerup", onPointerUp);
  host.addEventListener("pointercancel", onPointerUp);

  if (savedBounds) {
    window.requestAnimationFrame(() => fitToBounds(savedBounds, false));
  }

  return {
    world,
    getState: () => ({ x, y, scale }),
    setTransform,
    fitToBounds,
    zoomBy,
    focusRect,
    destroy() {
      if (rafId) window.cancelAnimationFrame(rafId);
      host.removeEventListener("wheel", onWheel);
      host.removeEventListener("pointerdown", onPointerDown);
      host.removeEventListener("pointermove", onPointerMove);
      host.removeEventListener("pointerup", onPointerUp);
      host.removeEventListener("pointercancel", onPointerUp);
    },
  };
}
