/**
 * Pure codec for `targets` anchor syntax and `[Loci Context Pointer]` handoff blocks.
 *
 * Keeps zero Node.js imports so both Host verification and Browser view hosts share one parser.
 */

import type { ContextPointerPayload } from "./types.ts";

/** Result of parsing `<path>[#<symbol> | :L<start>[-L<end>]]` anchor syntax. */
export type ParsedTargetSyntax =
  | { ok: true; raw: string; rawPath: string; symbol?: string; startLine?: number; endLine?: number }
  | { ok: false; raw: string; error: string };

/**
 * Parses a target anchor without resolving its path or reading the target file.
 *
 * Accepts `<path>`, `<path>#<symbol>`, or `<path>:L<start>[-L<end>]` (1-based inclusive lines).
 * Rejects whitespace, empty input, combined symbol/line selectors, or invalid line bounds.
 */
export function parseTargetAnchorSyntax(raw: string): ParsedTargetSyntax {
  raw = raw.trim();
  if (!raw) return { ok: false, raw, error: "Target anchor cannot be empty." };
  const invalid = (reason: string): ParsedTargetSyntax => ({
    ok: false,
    raw,
    error: `Invalid target "${raw}". ${reason}`,
  });
  if (/\s/.test(raw)) return invalid("Target anchors cannot contain whitespace.");

  const [rawPath, symbol, extra] = raw.split("#");
  const pathStart = /^[A-Za-z]:[\\/]/.test(rawPath) ? 2 : 0;
  const colon = rawPath.indexOf(":", pathStart);
  if (symbol !== undefined) {
    if (raw.slice(pathStart).includes(":L")) return invalid("Use either a symbol or a line range.");
    if (!rawPath || colon !== -1 || extra !== undefined || !/^[A-Za-z_$][A-Za-z0-9_$:.-]*$/.test(symbol)) {
      return invalid("Expected a path followed by # and a valid symbol.");
    }
    return { ok: true, raw, rawPath, symbol };
  }

  if (colon === -1) return { ok: true, raw, rawPath };

  const range = /^:L(\d+)(?:-L(\d+))?$/.exec(rawPath.slice(colon));
  if (!range || colon === 0) return invalid("Expected :L<start> or :L<start>-L<end> after the path.");
  const startLine = Number(range[1]);
  const endLine = Number(range[2] ?? range[1]);
  if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) || startLine < 1 || endLine < startLine) {
    return invalid("Expected positive line numbers with the end at or after the start.");
  }
  return { ok: true, raw, rawPath: rawPath.slice(0, colon), startLine, endLine };
}

/** Returns `true` for `undefined`, `null`, or empty plain objects omitted from `state:` lines. */
export function isEmptyPointerState(state: unknown): boolean {
  if (state === undefined || state === null) return true;
  if (typeof state !== "object" || Array.isArray(state)) return false;
  const proto = Object.getPrototypeOf(state);
  return (proto === Object.prototype || proto === null) && Object.keys(state).length === 0;
}

/**
 * Formats a `[Loci Context Pointer]` block with a single-line JSON `state:` field when non-empty.
 *
 * Omits `targets:` when empty and `state:` when `isEmptyPointerState(payload.state)` holds.
 *
 * @throws {TypeError} If `payload.state` is not JSON-serializable.
 */
export function formatContextPointer(payload: ContextPointerPayload): string {
  const lines = [
    "[Loci Context Pointer]",
    `repo: ${payload.repo}`,
    `doc: ${payload.doc}`,
    `view: ${payload.viewId} (${payload.component})`,
  ];
  if (payload.targets?.length) lines.push(`targets: ${payload.targets.join(", ")}`);
  if (!isEmptyPointerState(payload.state)) lines.push(`state: ${JSON.stringify(payload.state)}`);
  return lines.join("\n");
}

/**
 * Decodes a `[Loci Context Pointer]` block.
 *
 * @returns Parsed payload, or `null` when required lines, field order, or JSON `state:` are invalid.
 */
export function parseContextPointer(text: string): ContextPointerPayload | null {
  const [header, repoLine, docLine, viewLine, ...optional] = text.trim().split(/\r?\n/);
  const repo = repoLine?.match(/^repo:\s*(.*)$/);
  const doc = docLine?.match(/^doc:\s*(.*)$/);
  const view = viewLine?.match(/^view:\s*(\S+)\s+\((.+)\)$/);
  if (header !== "[Loci Context Pointer]" || !repo || !doc || !view) return null;

  const payload: ContextPointerPayload = { repo: repo[1], doc: doc[1], viewId: view[1], component: view[2] };
  if (optional[0]?.startsWith("targets:")) {
    const targets = optional.shift()!.slice("targets:".length).trim();
    payload.targets = targets ? targets.split(",").map((target) => target.trim()) : [];
  }
  if (optional.length === 0) return payload;
  if (optional.length !== 1 || !optional[0].startsWith("state:")) return null;

  try {
    payload.state = JSON.parse(optional[0].slice("state:".length));
    return payload;
  } catch {
    return null;
  }
}
