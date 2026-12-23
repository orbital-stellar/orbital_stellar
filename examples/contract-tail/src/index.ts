import { EventEngine, toContractAddress } from "@orbital-stellar/pulse-core";
import { parseArgs, USAGE, type Args } from "./args.js";
import { formatEvent, type TailEvent } from "./format.js";

let args: Args;
try {
  args = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(`${(error as Error).message}\n${USAGE}`);
  process.exit(1);
}

const engine = new EventEngine({
  network: args.network,
  soroban: { rpcUrl: args.rpcUrl, startLedgerLookback: args.lookback },
});
const watcher = engine.subscribeContract("tail", {
  filters: [{ contractIds: [toContractAddress(args.contractId)] }],
});
watcher.on("contract.emitted", (event) => {
  console.log(formatEvent(event as unknown as TailEvent));
});
engine.start();
console.error(`tailing ${args.contractId} on ${args.network} (Ctrl-C to stop)`);

process.once("SIGINT", () => {
  void Promise.resolve(engine.stop()).then(() => process.exit(0));
});
