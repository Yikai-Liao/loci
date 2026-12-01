/**
 * Synchronous workspace verification entrypoint and host protocol re-exports.
 */

import { createLociHost } from "./kernel.ts";
import type { CheckOptions, CheckResult, LociConfig } from "./types.ts";

export { loadLociConfig } from "./config.ts";
export { createLociHost, LociHostService, type CheckHookPayload } from "./kernel.ts";
export { parseDocViews, parseDecisionFile, verifyViewTargetsAndAssets } from "./protocol.ts";
export { formatContextPointer, parseContextPointer, parseTargetAnchorSyntax } from "./pointer.ts";

/**
 * Verifies workspace integrity, document budgets, and Git diff drift synchronously.
 *
 * @throws {Error} When `configInput` is invalid or an explicit `options.base` cannot be resolved in Git.
 */
export function checkWorkspace(configInput?: LociConfig, options?: CheckOptions): CheckResult {
  return createLociHost(configInput).loci.checkSync(options);
}
