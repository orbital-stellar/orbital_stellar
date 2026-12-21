import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/hostedRegistryApi", () => ({ getCachedLedgerSequence: vi.fn() }));
vi.mock("@/lib/fireDemoEvent", () => ({ getDemoEmitterConfig: vi.fn() }));
vi.mock("@/lib/upstashRedis", () => ({ getUpstashRedis: vi.fn() }));

import { getDemoEmitterConfig } from "@/lib/fireDemoEvent";
import { getCachedLedgerSequence } from "@/lib/hostedRegistryApi";
import { getSiteStatus } from "@/lib/siteStatus";
import { getUpstashRedis } from "@/lib/upstashRedis";

type RedisClient = NonNullable<ReturnType<typeof getUpstashRedis>>;

async function statusOf(id: string) {
  const entry = (await getSiteStatus()).find((service) => service.id === id);
  if (!entry) throw new Error(`no status entry for ${id}`);
  return entry;
}

beforeEach(() => {
  vi.mocked(getCachedLedgerSequence).mockReset().mockResolvedValue({ value: 123, stale: false });
  vi.mocked(getDemoEmitterConfig).mockReset().mockReturnValue({ configured: true, status: "ok" });
  vi.mocked(getUpstashRedis)
    .mockReset()
    .mockReturnValue({} as RedisClient);
  vi.stubEnv("NEXT_PUBLIC_NETWORK", "testnet");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("getSiteStatus", () => {
  it("returns one ok entry per service when everything works", async () => {
    const services = await getSiteStatus();
    expect(services.map((s) => [s.id, s.state])).toEqual([
      ["registry-api", "ok"],
      ["demo-emitter", "ok"],
      ["rate-limit-store", "ok"],
      ["network", "ok"],
    ]);
  });

  it("reads the ledger once per call", async () => {
    await getSiteStatus();
    expect(getCachedLedgerSequence).toHaveBeenCalledTimes(1);
  });

  it("never throws, even when every source does", async () => {
    vi.mocked(getCachedLedgerSequence).mockRejectedValue("plain string");
    vi.mocked(getDemoEmitterConfig).mockImplementation(() => {
      throw new Error("demo broke");
    });
    vi.mocked(getUpstashRedis).mockImplementation(() => {
      throw new Error("redis broke");
    });

    const services = await getSiteStatus();
    expect(services.slice(0, 3).map((s) => [s.state, s.reason])).toEqual([
      ["degraded", "plain string"],
      ["degraded", "demo broke"],
      ["degraded", "redis broke"],
    ]);
  });
});

describe("registry API", () => {
  it("treats a stale cached ledger as ok", async () => {
    vi.mocked(getCachedLedgerSequence).mockResolvedValue({ value: 123, stale: true });
    expect((await statusOf("registry-api")).state).toBe("ok");
  });

  it("is degraded with the error message when RPC throws", async () => {
    const message = "XDR Read Error: unknown StellarValueType member for value 3";
    vi.mocked(getCachedLedgerSequence).mockRejectedValue(new Error(message));
    expect(await statusOf("registry-api")).toMatchObject({ state: "degraded", reason: message });
  });

  it("is degraded when RPC never answers", async () => {
    vi.useFakeTimers();
    vi.mocked(getCachedLedgerSequence).mockReturnValue(new Promise(() => {}));
    const pending = statusOf("registry-api");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await pending).toMatchObject({
      state: "degraded",
      reason: expect.stringContaining("did not respond"),
    });
  });
});

describe("demo emitter", () => {
  it("is off, naming the missing setting, when unconfigured", async () => {
    const reason = "DEMO_EMITTER_SECRET is not set.";
    vi.mocked(getDemoEmitterConfig).mockReturnValue({
      configured: false,
      status: "unconfigured",
      reason,
    });
    expect(await statusOf("demo-emitter")).toMatchObject({ state: "off", reason });
  });

  it("is degraded when its configuration is unreadable", async () => {
    const reason = "Deployment manifest could not be read or parsed.";
    vi.mocked(getDemoEmitterConfig).mockReturnValue({
      configured: false,
      status: "unreadable",
      reason,
    });
    expect(await statusOf("demo-emitter")).toMatchObject({ state: "degraded", reason });
  });
});

describe("rate-limit store", () => {
  it("is off, naming the missing settings, when unconfigured", async () => {
    vi.mocked(getUpstashRedis).mockReturnValue(null);
    const { state, reason } = await statusOf("rate-limit-store");
    expect(state).toBe("off");
    expect(reason).toContain("UPSTASH_REDIS_REST_URL");
    expect(reason).toContain("UPSTASH_REDIS_REST_TOKEN");
  });
});

describe("network", () => {
  it.each([
    ["testnet", "ok", "Testnet."],
    ["mainnet", "ok", "Mainnet."],
    ["devnet", "degraded", 'NEXT_PUBLIC_NETWORK must be "testnet" or "mainnet".'],
  ])("%s is %s", async (network, state, reason) => {
    vi.stubEnv("NEXT_PUBLIC_NETWORK", network);
    expect(await statusOf("network")).toMatchObject({ state, reason });
  });

  it("is ok on the testnet default when unset, as the demos are", async () => {
    vi.stubEnv("NEXT_PUBLIC_NETWORK", undefined);
    const { state, reason } = await statusOf("network");
    expect(state).toBe("ok");
    expect(reason).toMatch(/testnet.*NEXT_PUBLIC_NETWORK is not set/i);
  });
});

describe("reason redaction", () => {
  async function reasonFor(message: string): Promise<string | undefined> {
    vi.mocked(getCachedLedgerSequence).mockRejectedValue(new Error(message));
    return (await statusOf("registry-api")).reason;
  }

  it("removes configured secrets, private RPC hosts, URLs and secret seeds", async () => {
    const seed = `S${"A".repeat(55)}`;
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "tok-abc123");
    vi.stubEnv("ORBITAL_REGISTRY_TESTNET_RPC_URL", "https://key-xyz.rpc.example/v1/key-path");

    const reason = await reasonFor(
      `ENOTFOUND key-xyz.rpc.example via https://key-xyz.rpc.example/v1/key-path ` +
        `and https://other.example/?apiKey=zzz with tok-abc123 ${seed}`,
    );
    for (const secret of ["key-xyz", "key-path", "zzz", "tok-abc123", seed]) {
      expect(reason).not.toContain(secret);
    }
    expect(reason).toContain("ENOTFOUND");
  });

  it("keeps the reason to one bounded line", async () => {
    const reason = await reasonFor(`first\nsecond ${"x".repeat(500)}`);
    expect(reason).toMatch(/^first second x+…$/);
    expect(reason).toHaveLength(200);
  });

  it("still gives a reason when the error has no message", async () => {
    expect(await reasonFor("")).toBe("The check failed without an error message.");
  });
});
