import { describe, it, expect, vi, afterEach } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import {
  toAccountAddress,
  toStellarAmount,
  type NormalizedEvent,
  type PaymentEvent,
  type TrustlineEvent,
} from "@orbital-stellar/pulse-core";
import { signWebhookPayload } from "@orbital-stellar/pulse-webhooks";
import { ConfigValidationError, loadConfig } from "../src/config.js";
import { formatDiscordMessage } from "../src/formatter.js";
import { sendToDiscord, type DiscordLogger } from "../src/discord.js";
import {
  createReceiverServer,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
} from "../src/receiver.js";

const VALID_G_1 = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const VALID_G_2 = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const WEBHOOK_SECRET = "discord-alerts-test-secret-0123456789";
const DISCORD_URL = "https://discord.com/api/webhooks/1234567890/test-token";

function makePaymentEvent(type: "payment.received" | "payment.sent"): PaymentEvent {
  return {
    type,
    from: toAccountAddress(VALID_G_1),
    to: toAccountAddress(VALID_G_2),
    amount: toStellarAmount("125.5000000"),
    asset: "USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    timestamp: "2026-12-20T12:00:00.000Z",
    get timestampDate() {
      return new Date(this.timestamp);
    },
    ledger: 55123456,
    txHash: "a1b2c3d4e5f6",
    memo: "treasury-topup",
  };
}

describe("loadConfig env validation", () => {
  const baseEnv: NodeJS.ProcessEnv = {
    STELLAR_ADDRESSES: VALID_G_1,
    STELLAR_NETWORK: "testnet",
    WEBHOOK_SECRET,
    DISCORD_WEBHOOK_URL: DISCORD_URL,
    PORT: "3000",
  };

  it("accepts a valid configuration", () => {
    const cfg = loadConfig(baseEnv);
    expect(cfg.addresses).toEqual([VALID_G_1]);
    expect(cfg.network).toBe("testnet");
    expect(cfg.webhookSecret).toBe(WEBHOOK_SECRET);
    expect(cfg.discordWebhookUrl).toBe(DISCORD_URL);
    expect(cfg.port).toBe(3000);
  });

  it("rejects empty WEBHOOK_SECRET and names the variable", () => {
    expect(() => loadConfig({ ...baseEnv, WEBHOOK_SECRET: "   " })).toThrowError(
      ConfigValidationError,
    );
    expect(() => loadConfig({ ...baseEnv, WEBHOOK_SECRET: "" })).toThrow(/WEBHOOK_SECRET/);
  });

  it("rejects an invalid G-address in STELLAR_ADDRESSES and names the variable", () => {
    expect(() =>
      loadConfig({ ...baseEnv, STELLAR_ADDRESSES: `${VALID_G_1},NOT_A_STELLAR_KEY` }),
    ).toThrow(/STELLAR_ADDRESSES/);
    expect(() => loadConfig({ ...baseEnv, STELLAR_ADDRESSES: "" })).toThrow(/STELLAR_ADDRESSES/);
  });

  it("rejects a non-https DISCORD_WEBHOOK_URL and names the variable", () => {
    expect(() =>
      loadConfig({
        ...baseEnv,
        DISCORD_WEBHOOK_URL: "http://discord.com/api/webhooks/123/abc",
      }),
    ).toThrow(/DISCORD_WEBHOOK_URL/);
    expect(() =>
      loadConfig({ ...baseEnv, DISCORD_WEBHOOK_URL: "not-a-url" }),
    ).toThrow(/DISCORD_WEBHOOK_URL/);
  });

  it("rejects invalid STELLAR_NETWORK and PORT", () => {
    expect(() => loadConfig({ ...baseEnv, STELLAR_NETWORK: "futurenet" })).toThrow(
      /STELLAR_NETWORK/,
    );
    expect(() => loadConfig({ ...baseEnv, PORT: "0" })).toThrow(/PORT/);
  });
});

describe("formatDiscordMessage", () => {
  it("formats payment.received using exact event amount and asset", () => {
    const event = makePaymentEvent("payment.received");
    const payload = formatDiscordMessage(event);
    const embed = payload.embeds[0];

    expect(embed.title).toBe("Payment Received");
    expect(payload.content).toContain("125.5000000");
    expect(payload.content).toContain("USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN");
    expect(embed.fields).toContainEqual({
      name: "Amount",
      value: "125.5000000 USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
      inline: true,
    });
    expect(embed.fields).toContainEqual({ name: "Memo", value: "treasury-topup", inline: true });
    expect(embed.timestamp).toBe("2026-12-20T12:00:00.000Z");
  });

  it("formats payment.sent using exact event amount and asset", () => {
    const event: PaymentEvent = {
      ...makePaymentEvent("payment.sent"),
      amount: toStellarAmount("10.0000000"),
      asset: "XLM",
      memo: undefined,
    };
    const payload = formatDiscordMessage(event);
    const embed = payload.embeds[0];

    expect(embed.title).toBe("Payment Sent");
    expect(embed.fields).toContainEqual({
      name: "Amount",
      value: "10.0000000 XLM",
      inline: true,
    });
    expect(embed.fields.some((f) => f.name === "Memo")).toBe(false);
  });

  it("formats any other NormalizedEvent via the generic fallback without inventing amounts", () => {
    const event: TrustlineEvent = {
      type: "trustline.added",
      account: toAccountAddress(VALID_G_1),
      asset: "USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
      limit: "1000000",
      timestamp: "2026-12-20T12:05:00.000Z",
      get timestampDate() {
        return new Date(this.timestamp);
      },
      ledger: 55123460,
    };

    const payload = formatDiscordMessage(event as NormalizedEvent);
    const embed = payload.embeds[0];

    expect(embed.title).toBe("Stellar Event: trustline.added");
    expect(embed.fields).toContainEqual({
      name: "Event Type",
      value: "`trustline.added`",
      inline: true,
    });
    expect(embed.fields).toContainEqual({
      name: "Asset",
      value: "USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
      inline: true,
    });
    expect(embed.fields.some((f) => f.name === "Amount")).toBe(false);
  });
});

describe("sendToDiscord retry & error handling", () => {
  it("retries once after retry_after on HTTP 429 and succeeds", async () => {
    const payload = formatDiscordMessage(makePaymentEvent("payment.received"));
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "You are being rate limited.", retry_after: 1.5 }), {
          status: 429,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const sleepMock = vi.fn(async (_ms: number) => {});
    const logger: DiscordLogger = { warn: vi.fn(), error: vi.fn() };

    const result = await sendToDiscord(DISCORD_URL, payload, {
      fetchImpl: fetchMock,
      sleep: sleepMock,
      logger,
    });

    expect(result).toEqual({ delivered: true, retried: true, status: 204 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleepMock).toHaveBeenCalledWith(1500);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("logs non-429 HTTP errors and network failures without throwing", async () => {
    const payload = formatDiscordMessage(makePaymentEvent("payment.sent"));
    const logger: DiscordLogger = { warn: vi.fn(), error: vi.fn() };

    const serverErrFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("bad gateway", { status: 502 }));
    const serverErrResult = await sendToDiscord(DISCORD_URL, payload, {
      fetchImpl: serverErrFetch,
      logger,
    });
    expect(serverErrResult.delivered).toBe(false);
    expect(serverErrResult.retried).toBe(false);
    expect(serverErrResult.status).toBe(502);
    expect(serverErrFetch).toHaveBeenCalledTimes(1);

    const netErrFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("ECONNRESET"));
    const netErrResult = await sendToDiscord(DISCORD_URL, payload, {
      fetchImpl: netErrFetch,
      logger,
    });
    expect(netErrResult.delivered).toBe(false);
    expect(netErrResult.error).toContain("ECONNRESET");
    expect(logger.error).toHaveBeenCalledTimes(2);
  });
});

describe("local /hooks/stellar receiver signature enforcement", () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  async function startReceiver(fetchMock: typeof fetch): Promise<string> {
    server = createReceiverServer({
      secret: WEBHOOK_SECRET,
      discordWebhookUrl: DISCORD_URL,
      discordOptions: {
        fetchImpl: fetchMock,
        sleep: async () => {},
        logger: { warn: vi.fn(), error: vi.fn() },
      },
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    const { port } = server.address() as AddressInfo;
    return `http://127.0.0.1:${port}/hooks/stellar`;
  }

  it("rejects bad or missing signatures with 401 and never calls Discord", async () => {
    const discordFetch = vi.fn<typeof fetch>();
    const url = await startReceiver(discordFetch);
    const body = JSON.stringify(makePaymentEvent("payment.received"));

    // Missing headers
    const missingRes = await fetch(url, { method: "POST", body });
    expect(missingRes.status).toBe(401);

    // Wrong secret
    const ts = String(Date.now());
    const badSig = signWebhookPayload(body, ts, "wrong-secret");
    const badRes = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [SIGNATURE_HEADER]: badSig,
        [TIMESTAMP_HEADER]: ts,
      },
      body,
    });
    expect(badRes.status).toBe(401);

    // Tampered body with previously valid signature
    const validSig = signWebhookPayload(body, ts, WEBHOOK_SECRET);
    const tamperedRes = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [SIGNATURE_HEADER]: validSig,
        [TIMESTAMP_HEADER]: ts,
      },
      body: body.replace("125.5000000", "999999.0000000"),
    });
    expect(tamperedRes.status).toBe(401);

    expect(discordFetch).not.toHaveBeenCalled();
  });

  it("verifies a valid signed delivery and forwards the formatted payload to Discord", async () => {
    const discordFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const url = await startReceiver(discordFetch);

    const event = makePaymentEvent("payment.received");
    const body = JSON.stringify(event);
    const ts = String(Date.now());
    const sig = signWebhookPayload(body, ts, WEBHOOK_SECRET);

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [SIGNATURE_HEADER]: sig,
        [TIMESTAMP_HEADER]: ts,
      },
      body,
    });

    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ received: "payment.received" });
    expect(discordFetch).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = discordFetch.mock.calls[0]!;
    expect(calledUrl).toBe(DISCORD_URL);
    const sent = JSON.parse(String(init?.body)) as {
      content: string;
      embeds: Array<{ title: string }>;
    };
    expect(sent.embeds[0]?.title).toBe("Payment Received");
    expect(sent.content).toContain("125.5000000");
  });
});
