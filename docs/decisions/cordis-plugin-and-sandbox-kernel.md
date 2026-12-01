---
status: active
branch: main
cover: ../_views/covers/decisions-ledger.cover.svg
affects:
  - packages/core/src/kernel.ts
  - packages/core/src/client/view-host.ts
  - packages/core/src/types.ts
---

# Cordis Plugin Kernel & Multi-Rung View Stage Isolation

## Decision

Loci adopts `@deepseek-ai/cordis` (`4.1.0`) across both Host and Browser Client runtimes as its single plugin, service, and reversible-effect lifecycle kernel:

- **Host (`LociHostService` at `ctx.loci`):** Static verification (`loci check`) runs over a shared repository fact scanner and dispatches typed `"loci/check"` events so built-in gates (such as standing-document word/line budgets) and repository-specific rules attach via reversible `ctx.effect` registrations.
- **Client (`ViewsService` at `ctx.views`):** View rendering dispatches by `driverId` (`svg-inline`, `json-canvas`, `dom-module`, `iframe-sandbox`, plus plugin-registered drivers and framework adapters) rather than central file-extension branches or ad-hoc mount callbacks.
- **Acquire-time per-view `Fiber` scopes:** Every mounted `<loci-view>` runs inside its own child Cordis `Fiber` paired with an `AbortSignal` (`ctx.signal`) and LIFO `ctx.onDispose` / `ctx.effect` stack. Partial throws inside `mount()`, disconnected elements during async module loading, and HMR replacements unwind all acquired timers, listeners, ports, and frames in reverse order while isolating individual disposer exceptions.
- **Three-rung stage confinement (`isolation: "none" | "shadow" | "iframe"`):** `shadow` isolates agent-authored `<style>` rules inside an open `ShadowRoot`; `iframe` executes untrusted or experimental HTML/script views inside an opaque `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` communicating exclusively over a `MessageChannel` bound to a per-mount nonce.
- **Single pull snapshot (`controller.snapshot?()`):** Frame export reads one synchronous `snapshot()` source composed with the host-owned scrolly `step` and any captured runtime/sandbox `error`.

## Rejected Alternatives

- **Direct `npm` dependencies on `@deepseek-ai/dsh-*` alpha subpackages (`0.2.3-alpha.*`):** Those packages carry unstable internal APIs, whereas `@deepseek-ai/cordis@4.1.0` provides the stable MIT-licensed `Context`/`Service`/`Fiber.effect` foundation directly.
- **Return-only `destroy?()` cleanup without acquire-time scope registration:** An experimental agent view that throws halfway through `mount()` after starting timers, `AudioContext` nodes, or global event listeners never reaches its `return` statement and leaks resources across HMR reloads.
- **Dual state authorities (`ctx.setState()` alongside `controller.getState()`):** Maintaining both push state in the host and pull state in the controller permits stale snapshots when a component updates one channel without the other.

## Obsolete Behavior & Compatibility Boundaries

- `DefineViewsOptions.mountAdapter` is retired in favor of `ViewFrameworkAdapter` registrations (`ctx.views.registerFramework` / `options.frameworks`); do not reintroduce callback-typed adapter options on public entry points.
- `ctx.setState()`, `ctx.getState()`, and `ViewController.getState()` are retired in favor of `ViewController.snapshot?()`; do not reintroduce dual push/pull state APIs.
