/**
 * Structural SEP interface detection (#909).
 *
 * `interface`-scoped taxonomy entries apply only to contracts known to
 * implement the interface. `ContractSpec` has no field that declares one, so
 * conformance is read off the exported function signatures. Names alone are
 * not enough: every required function must also take the types the SEP gives
 * it, so a contract that merely reuses an event or method name does not match.
 */

import type { ContractSpec, FunctionSpec, PrimitiveType } from "./spec.js";

type Signature = {
  readonly params: ReadonlyArray<PrimitiveType>;
  /** Checked only for the read functions, whose return type is the point. */
  readonly returns?: PrimitiveType;
};

/**
 * The SEP-41 token interface. A muxed `to` argument is already mapped to
 * `address` by spec discovery.
 */
const SEP41_FUNCTIONS: Readonly<Record<string, Signature>> = {
  allowance: { params: ["address", "address"], returns: "i128" },
  approve: { params: ["address", "address", "i128", "u32"] },
  balance: { params: ["address"], returns: "i128" },
  transfer: { params: ["address", "address", "i128"] },
  transfer_from: { params: ["address", "address", "address", "i128"] },
  burn: { params: ["address", "i128"] },
  burn_from: { params: ["address", "address", "i128"] },
  decimals: { params: [], returns: "u32" },
  name: { params: [], returns: "string" },
  symbol: { params: [], returns: "string" },
};

function matches(fn: FunctionSpec, signature: Signature): boolean {
  return (
    fn.params.length === signature.params.length &&
    fn.params.every((param, i) => param.type === signature.params[i]) &&
    (signature.returns === undefined || fn.returns === signature.returns)
  );
}

/**
 * The SEP interfaces `spec` implements, e.g. `["SEP-41"]`, in the form
 * `ResolvableEvent.interfaces` expects.
 *
 * Returns an empty array when nothing can be established, including for a raw
 * XDR spec that carries no parsed `functions`.
 *
 * @param spec - A spec as returned by an ABI registry client.
 */
export function detectSepInterfaces(spec: unknown): string[] {
  const functions = (spec as Partial<ContractSpec> | null | undefined)?.functions;
  if (!Array.isArray(functions)) return [];

  const byName = new Map((functions as FunctionSpec[]).map((fn) => [fn.name, fn]));
  const isSep41 = Object.entries(SEP41_FUNCTIONS).every(([name, signature]) => {
    const fn = byName.get(name);
    return fn !== undefined && matches(fn, signature);
  });

  return isSep41 ? ["SEP-41"] : [];
}
