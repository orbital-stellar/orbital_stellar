import { StrKey } from "@stellar/stellar-sdk";

export const USAGE =
  "usage: contract-tail <contractId> [--network testnet|mainnet] [--rpc-url <url>] [--lookback <ledgers>]";

const RPC_URLS = {
  testnet: "https://soroban-testnet.stellar.org",
  mainnet: "https://mainnet.sorobanrpc.com",
};

export type Args = {
  contractId: string;
  network: "testnet" | "mainnet";
  rpcUrl: string;
  lookback: number;
};

/** Throws on anything it does not understand, before any network call. */
export function parseArgs(argv: string[]): Args {
  let contractId: string | undefined;
  let network: Args["network"] = "testnet";
  let rpcUrl: string | undefined;
  let lookback = 0;

  // pnpm forwards the "--" separator to the script.
  const rest = argv.filter((a) => a !== "--");
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (!arg.startsWith("--")) {
      if (contractId) throw new Error(`unexpected argument: ${arg}`);
      contractId = arg;
      continue;
    }
    const value = rest[++i];
    if (value === undefined) throw new Error(`missing value for ${arg}`);
    if (arg === "--network" && (value === "testnet" || value === "mainnet")) network = value;
    else if (arg === "--rpc-url") rpcUrl = value;
    else if (arg === "--lookback" && /^\d+$/.test(value)) lookback = Number(value);
    else throw new Error(`bad option: ${arg} ${value}`);
  }

  if (!contractId || !StrKey.isValidContract(contractId)) {
    throw new Error(`invalid contract ID: ${contractId ?? "(none)"}`);
  }
  return { contractId, network, rpcUrl: rpcUrl ?? RPC_URLS[network], lookback };
}
