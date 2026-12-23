import { NoEmbeddedSpecError, type ContractSpec } from "@orbital-stellar/abi-registry";
import { StrKey } from "@stellar/stellar-sdk";

export const USAGE =
  "usage: contract-inspector <contractId> [--network testnet|mainnet] [--rpc-url <url>] [--json]";

const RPC_URLS = {
  testnet: "https://soroban-testnet.stellar.org",
  mainnet: "https://mainnet.sorobanrpc.com",
};

export type Args = {
  contractId: string;
  network: "testnet" | "mainnet";
  rpcUrl: string;
  json: boolean;
};

export type Sources = {
  registry: (args: Args) => Promise<ContractSpec | null>;
  wasm: (args: Args) => Promise<ContractSpec>;
};

export function isContractSpec(value: unknown): value is ContractSpec {
  const spec = value as Partial<ContractSpec> | null;
  return Array.isArray(spec?.functions) && Array.isArray(spec?.events);
}

export function parseArgs(argv: string[]): Args {
  let contractId: string | undefined;
  let network: Args["network"] = "testnet";
  let rpcUrl: string | undefined;
  let json = false;

  const rest = argv.filter((a) => a !== "--");
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "--json") json = true;
    else if (arg === "--network") {
      const value = rest[++i];
      if (value !== "testnet" && value !== "mainnet") throw new Error(`bad network: ${value}`);
      network = value;
    } else if (arg === "--rpc-url") rpcUrl = rest[++i];
    else if (!arg.startsWith("--") && !contractId) contractId = arg;
    else throw new Error(`unexpected argument: ${arg}`);
  }

  if (!contractId || !StrKey.isValidContract(contractId)) {
    throw new Error(`invalid contract ID: ${contractId ?? "(none)"}`);
  }
  return { contractId, network, rpcUrl: rpcUrl ?? RPC_URLS[network], json };
}

function typeName(type: unknown): string {
  if (typeof type === "string") return type;
  const t = type as Record<string, unknown>;
  if (t.type === "named") return String(t.name);
  if (t.type === "bytes_n") return `bytes${String(t.size)}`;
  if (t.type === "vec") return `vec<${typeName(t.item)}>`;
  if (t.type === "option") return `option<${typeName(t.inner)}>`;
  if (t.type === "map") return `map<${typeName(t.key)}, ${typeName(t.value)}>`;
  if (t.type === "result") return `result<${typeName(t.ok)}, ${typeName(t.err)}>`;
  return `(${(t.elements as unknown[]).map(typeName).join(", ")})`;
}

const fields = (list: ReadonlyArray<{ name: string; type: unknown }>) =>
  list.map((f) => `${f.name}: ${typeName(f.type)}`).join(", ");

export function render(spec: ContractSpec, source: string): string {
  return [
    `${spec.name} (from ${source})`,
    "",
    `Functions (${spec.functions.length})`,
    ...spec.functions.map((f) => `  ${f.name}(${fields(f.params)}) -> ${typeName(f.returns)}`),
    "",
    `Events (${spec.events.length})`,
    ...spec.events.map((e) => `  ${e.name}  topics[${fields(e.topics)}]  data[${fields(e.data)}]`),
  ].join("\n");
}

/** Returns the exit code instead of exiting, so tests can call it. */
export async function run(
  argv: string[],
  sources: Sources,
  out: (line: string) => void,
  err: (line: string) => void,
): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    err(`${(error as Error).message}\n${USAGE}`);
    return 1;
  }

  try {
    let source = "registry";
    let spec = await sources.registry(args).catch((error: Error) => {
      err(`registry lookup failed: ${error.message}`);
      return null;
    });
    if (!spec) {
      source = "wasm";
      spec = await sources.wasm(args);
    }
    out(args.json ? JSON.stringify({ source, spec }, null, 2) : render(spec, source));
    return 0;
  } catch (error) {
    if (error instanceof NoEmbeddedSpecError) {
      err(`${args.contractId} has no embedded spec`);
      return 2;
    }
    err((error as Error).message);
    return 1;
  }
}
