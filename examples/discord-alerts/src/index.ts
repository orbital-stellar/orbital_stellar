import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";
import { EventEngine, FileCursorStore } from "@orbital-stellar/pulse-core";
import { WebhookDelivery } from "@orbital-stellar/pulse-webhooks";
import { loadConfig, loadDotEnv, type DiscordAlertsConfig } from "./config.js";
import { createReceiverServer } from "./receiver.js";

export interface DiscordAlertsService {
  port: number;
  stop: () => Promise<void>;
}

export async function startService(config: DiscordAlertsConfig): Promise<DiscordAlertsService> {
  const server = createReceiverServer({
    secret: config.webhookSecret,
    discordWebhookUrl: config.discordWebhookUrl,
    onEvent: (event) => {
      console.log(`[receiver] verified ${event.type} at ${event.timestamp}`);
    },
    onRejected: (reason) => {
      console.warn(`[receiver] rejected delivery: ${reason}`);
    },
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address() as AddressInfo;
  const boundPort = address.port;
  const webhookUrl = `http://127.0.0.1:${boundPort}/hooks/stellar`;

  const cursorStore = new FileCursorStore(config.cursorFile);
  const engine = new EventEngine({
    network: config.network,
    cursorStore,
  });

  for (const stellarAddress of config.addresses) {
    const watcher = engine.subscribe(stellarAddress);
    new WebhookDelivery(watcher, {
      url: webhookUrl,
      secret: config.webhookSecret,
      retries: 3,
    });
  }

  engine.start();
  console.log(
    `[discord-alerts] watching ${config.addresses.length} address(es) on ${config.network}; receiver listening on ${webhookUrl}`,
  );

  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    await engine.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    console.log("[discord-alerts] stopped cleanly");
  };

  return { port: boundPort, stop };
}

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig(process.env);
  const service = await startService(config);

  const shutdown = (signal: NodeJS.Signals) => () => {
    console.log(`[discord-alerts] ${signal} received, shutting down`);
    void service.stop().then(
      () => process.exit(0),
      (err) => {
        console.error("[discord-alerts] shutdown failed:", err);
        process.exit(1);
      },
    );
  };

  process.on("SIGINT", shutdown("SIGINT"));
  process.on("SIGTERM", shutdown("SIGTERM"));
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main().catch((err: unknown) => {
    console.error("[discord-alerts] startup failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
