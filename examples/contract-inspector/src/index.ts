import {
  createDefaultAbiRegistryClient,
  discoverContractSpec,
} from "@orbital-stellar/abi-registry";
import { isContractSpec, run } from "./inspect.js";

process.exitCode = await run(
  process.argv.slice(2),
  {
    // The chain is typed `unknown`: only accept an answer shaped like a ContractSpec,
    // and otherwise read the spec from the WASM.
    registry: async ({ contractId, rpcUrl }) => {
      const spec = await createDefaultAbiRegistryClient({ rpcUrl }).getSpec(contractId);
      return isContractSpec(spec) ? spec : null;
    },
    wasm: ({ contractId, rpcUrl, network }) =>
      discoverContractSpec({ contractId, rpcUrl, network }),
  },
  console.log,
  console.error,
);
