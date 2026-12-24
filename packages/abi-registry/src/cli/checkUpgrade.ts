/**
 * CLI surface for {@link diffSpecs}: compares a WASM build on disk against the
 * code a contract runs today, so a pull request can be stopped before it ships
 * an upgrade that breaks callers.
 *
 * Like `verify`, this returns its streams and exit code rather than touching
 * the process, so it can be tested without spawning one.
 */

import { readFileSync } from "node:fs";
import { diffSpecs } from "../diffSpecs.js";
import type { SpecDiff, SpecImpact } from "../diffSpecs.js";
import { fetchContractWasm } from "../discovery/fetchContractCode.js";
import { NoEmbeddedSpecError, parseWasmSpec } from "../discovery/parseContractSpec.js";
import { defaultRpcUrl } from "../registryConstants.js";

/** Distinct per outcome, matching `verify` where the meanings overlap. */
export const CHECK_UPGRADE_EXIT_CODES = {
  /** The impact is below the `--fail-on` level. */
  ok: 0,
  /** The impact reaches the `--fail-on` level. */
  blocked: 1,
  /** One side has no embedded spec, so nothing could be compared. */
  unverifiable: 2,
  /** Unreadable WASM file, or an RPC failure. */
  error: 3,
} as const;

/** Options accepted by {@link runCheckUpgrade}, mirroring the CLI flags. */
export type CheckUpgradeOptions = {
  /** Deployed contract that would be upgraded (C...). */
  contractId: string;
  /** Path to the WASM build that would replace its code. */
  wasmPath: string;
  rpcUrl?: string;
  network?: "mainnet" | "testnet" | "futurenet";
  /** Lowest impact that fails the check. Defaults to `breaking`. */
  failOn?: Exclude<SpecImpact, "compatible">;
  json?: boolean;
};

/** What {@link runCheckUpgrade} decided, without having touched the process. */
export type CheckUpgradeResult = { exitCode: number; stdout: string; stderr: string };

/** Seams to the outside world, injectable for tests. */
export type CheckUpgradeDeps = {
  readWasm?: (path: string) => Uint8Array;
  fetchWasm?: (rpcUrl: string, contractId: string) => Promise<Uint8Array>;
};

const SYMBOL: Record<SpecImpact, string> = { compatible: "✓", review: "?", breaking: "✗" };

function format(contractId: string, diff: SpecDiff): string {
  const lines = [`${SYMBOL[diff.impact]} ${diff.impact}  ${contractId}`];
  if (diff.changes.length === 0) lines.push("  The interface is unchanged.");
  for (const change of diff.changes) lines.push(`  ${SYMBOL[change.impact]} ${change.detail}`);
  return lines.join("\n");
}

/**
 * Runs `abi-registry check-upgrade`. Expected failures come back as an exit
 * code with the reason on stderr; this never throws for them.
 */
export async function runCheckUpgrade(
  options: CheckUpgradeOptions,
  deps: CheckUpgradeDeps = {},
): Promise<CheckUpgradeResult> {
  const readWasm = deps.readWasm ?? ((path: string) => readFileSync(path));
  const fetchWasm = deps.fetchWasm ?? fetchContractWasm;

  let diff: SpecDiff;
  try {
    const next = parseWasmSpec(readWasm(options.wasmPath));
    const rpcUrl = options.rpcUrl ?? defaultRpcUrl(options.network ?? "testnet");
    diff = diffSpecs(parseWasmSpec(await fetchWasm(rpcUrl, options.contractId)), next);
  } catch (error) {
    return {
      exitCode:
        error instanceof NoEmbeddedSpecError
          ? CHECK_UPGRADE_EXIT_CODES.unverifiable
          : CHECK_UPGRADE_EXIT_CODES.error,
      stdout: "",
      stderr: `Could not check the upgrade: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const blocked =
    diff.impact === "breaking" || (options.failOn === "review" && diff.impact === "review");
  return {
    exitCode: blocked ? CHECK_UPGRADE_EXIT_CODES.blocked : CHECK_UPGRADE_EXIT_CODES.ok,
    stdout: options.json
      ? JSON.stringify({ contractId: options.contractId, ...diff }, null, 2)
      : format(options.contractId, diff),
    stderr: "",
  };
}
