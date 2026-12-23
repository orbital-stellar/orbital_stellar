/** Per-network defaults for `orbital typegen`. */
export type TypegenNetwork = "mainnet" | "testnet" | "futurenet";

const RPC_URLS: Record<TypegenNetwork, string> = {
  mainnet: "https://mainnet.sorobanrpc.com",
  testnet: "https://soroban-testnet.stellar.org",
  futurenet: "https://rpc-futurenet.stellar.org",
};

/**
 * Picks the RPC endpoint and registry contract to resolve against. The default
 * registry lives on testnet, so other networks only use a registry when one is
 * passed explicitly.
 */
export function resolveTypegenTarget(options: {
  network: TypegenNetwork;
  rpcUrl?: string;
  registryContractId?: string;
  testnetRegistryContractId?: string;
}): { rpcUrl: string; registryContractId: string | undefined } {
  return {
    rpcUrl: options.rpcUrl || RPC_URLS[options.network],
    registryContractId:
      options.registryContractId ||
      (options.network === "testnet" ? options.testnetRegistryContractId : undefined),
  };
}
