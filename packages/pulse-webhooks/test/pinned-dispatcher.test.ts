import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Watcher } from "@orbital-stellar/pulse-core";
import { describe, expect, it } from "vitest";
import { WebhookDelivery } from "../src/index.js";

// Real sockets on purpose: a mocked fetch never calls the pinned `lookup`.
describe("pinned dispatcher", () => {
  it("connects to the validated address for a hostname", async () => {
    const server = createServer((_req, res) => res.end("ok"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const delivery = new WebhookDelivery(new Watcher("pinned"), {
      url: "https://example.com/hook",
      secret: "s",
    });
    const dispatcher = (
      delivery as unknown as {
        createPinnedDispatcher(a: { address: string; family: 4 }): { close(): Promise<void> };
      }
    ).createPinnedDispatcher({ address: "127.0.0.1", family: 4 });

    try {
      const port = (server.address() as AddressInfo).port;
      const response = await fetch(`http://pinned.invalid:${port}/`, {
        dispatcher,
      } as RequestInit);
      expect(await response.text()).toBe("ok");
    } finally {
      await dispatcher.close();
      server.close();
    }
  });
});
