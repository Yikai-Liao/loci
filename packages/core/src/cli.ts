#!/usr/bin/env bun
/**
 * Command-line runner for `loci check`, mapping verification outcomes to exit codes without calling `process.exit` inside `runCli`.
 */

import { checkWorkspace } from "./check.ts";
import type { CheckOptions } from "./types.ts";

const usage = "Usage: loci check [--root <dir>] [--base <git-ref>] [--no-drift] [--merge-gate] [--strict-warnings] [--json]";

/**
 * Executes the `loci` CLI with explicit argument and output streams.
 *
 * @returns Exit code `0` on pass or `--help`, `1` on check errors (or warnings under `--strict-warnings`),
 *   or `2` on invalid flags, config errors, or Git execution failures.
 */
export function runCli(argv: string[], io: { stdout: (msg: string) => void; stderr: (msg: string) => void } = {
  stdout: (msg) => console.log(msg),
  stderr: (msg) => console.error(msg),
}): number {
  const [command, ...args] = argv;
  const fail = (message: string) => {
    io.stderr(message);
    return 2;
  };
  if (command === undefined || command === "-h" || command === "--help") {
    io.stdout(usage);
    return 0;
  }
  if (command !== "check") return fail(`Unknown command "${command}". ${usage}`);

  const options: CheckOptions = {};
  let repoRoot: string | undefined;
  let json = false;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    switch (flag) {
      case "-h":
      case "--help":
        io.stdout(usage);
        return 0;
      case "--root":
      case "--base": {
        const value = args[++i];
        if (!value || value.startsWith("-")) return fail(`Flag ${flag} requires a value.`);
        if (flag === "--root") repoRoot = value;
        else options.base = value;
        break;
      }
      case "--no-drift": options.noDrift = true; break;
      case "--merge-gate": options.mergeGate = true; break;
      case "--strict-warnings": options.strictWarnings = true; break;
      case "--json": json = true; break;
      default: return fail(`Unknown flag "${flag}". ${usage}`);
    }
  }

  try {
    const result = checkWorkspace({ repoRoot }, options);
    if (json) {
      io.stdout(JSON.stringify(result, null, 2));
    } else {
      for (const issue of [...result.errors, ...result.warnings]) {
        const location = `${issue.sourcePath}${issue.line === undefined ? "" : `:${issue.line}`}`;
        io.stderr(`[${issue.severity}] (${issue.kind}) ${location}: ${issue.detail}`);
      }
      io.stdout(`loci check ${result.ok ? "passed" : "failed"} (${result.checkedDocs} docs, ${result.checkedViews} views, ${result.checkedDecisions} decisions, ${result.errors.length} errors, ${result.warnings.length} warnings)`);
    }
    return result.ok ? 0 : 1;
  } catch (error) {
    return fail(`loci check could not run. ${error instanceof Error ? error.message : error}`);
  }
}

if (import.meta.main) {
  process.exit(runCli(process.argv.slice(2)));
}
