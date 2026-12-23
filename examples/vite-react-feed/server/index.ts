import { EventEngine } from "@orbital-stellar/pulse-core";
import { createFeedServer, type Feed } from "./app.js";

const network = process.env.STELLAR_NETWORK === "mainnet" ? "mainnet" : "testnet";
const port = Number(process.env.PORT ?? 3001);

const engine = new EventEngine({ network });
engine.start();
createFeedServer(engine as unknown as Feed).listen(port, () => {
  console.log(`events server on http://localhost:${port} (${network})`);
});
