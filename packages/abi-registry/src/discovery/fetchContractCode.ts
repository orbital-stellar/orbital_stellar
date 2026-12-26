import { rpc as SorobanRpc } from "@stellar/stellar-sdk";

/**
 * Fetches a deployed contract's WASM bytecode via Soroban RPC's
 * `getContractWasmByContractId`, which resolves `ContractInstance` →
 * `ContractExecutable::Wasm(hash)` → `ContractCode` internally. Throws if
 * the contract or its WASM can't be found on the network.
 *
 * The SDK rejects with a plain `{ code, message }` object for those cases.
 * That is turned into an `Error` here, so callers can read it as one.
 */
export async function fetchContractWasm(rpcUrl: string, contractId: string): Promise<Buffer> {
  const server = new SorobanRpc.Server(rpcUrl);
  try {
    return await server.getContractWasmByContractId(contractId);
  } catch (error) {
    if (error instanceof Error) throw error;
    const message = (error as { message?: unknown } | null)?.message;
    throw new Error(typeof message === "string" ? message : String(error), { cause: error });
  }
}
