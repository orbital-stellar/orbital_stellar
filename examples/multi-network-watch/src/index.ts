import { EventEngine } from "@orbital-stellar/pulse-core";
import { formatEvent, formatStatus, parseEnv, type Watched } from "./lib.js";

let watched: Watched;
try {
  watched = parseEnv(process.env);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const engine = new EventEngine({ network: [{ network: "testnet" }, { network: "mainnet" }] });

// One engine subscribes an address on every network, so filter to the networks
// it was listed under.
for (const address of new Set([...watched.testnet, ...watched.mainnet])) {
  engine.subscribe(address).on("*", (event) => {
    const e = event as Parameters<typeof formatEvent>[0];
    if (e.network === "testnet" || e.network === "mainnet") {
      if (!watched[e.network].includes(address)) return;
    }
    console.log(formatEvent(e));
  });
}
engine.start();

const timer = setInterval(() => console.log(formatStatus(engine.status())), 30_000);
process.once("SIGINT", () => {
  clearInterval(timer);
  void Promise.resolve(engine.stop()).then(() => process.exit(0));
});
