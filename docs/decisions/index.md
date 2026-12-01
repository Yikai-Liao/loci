---
cover: ../_views/covers/decisions-ledger.cover.svg
---

# Active Decisions & Obsolete Constraints Index

Incoming coding agents MUST read this index before planning or modifying code so rejected designs and deleted legacy paths are never reintroduced.

## Active Decisions (`status: active`)

- [Pure v0.1 Protocol Without Legacy Compatibility Shims](./pure-v0.1-protocol.md) — Standardizes Loci on `docs/drafts` (`L0`), `docs/decisions` (`L1`), `docs/_views`, the ` ```view ` contract, `<loci-view>`, and `loci check`; retires pre-v0.1 `doc-kit` / `figure` / `_playground` / `docs/working` concepts without shims.
- [Cordis Plugin Kernel & Multi-Rung View Stage Isolation](./cordis-plugin-and-sandbox-kernel.md) — Adopts `@deepseek-ai/cordis` (`ctx.loci` and `ctx.views`), per-mount `Fiber` acquire-time effect rollback, `none | shadow | iframe` (`sandbox="allow-scripts"`) stage isolation, and single-source `snapshot()` frame export; retires `mountAdapter` callbacks and `ctx.setState` / `getState`.
