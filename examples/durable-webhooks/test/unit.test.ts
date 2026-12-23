import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.js";
import { flaky } from "../src/flaky.js";

describe("flaky receiver", () => {
  it("fails the first N requests, then succeeds", () => {
    const status = flaky(2);
    expect([status(), status(), status()]).toEqual([500, 500, 200]);
  });
});

describe("parseConfig", () => {
  const env = { DATABASE_URL: "postgres://x", WEBHOOK_SECRET: "s" };

  it("defaults the failing URL and leaves the webhook URL optional", () => {
    expect(parseConfig(env)).toMatchObject({
      webhookUrl: undefined,
      failingUrl: "https://httpbin.org/status/500",
    });
  });

  it("names what is missing", () => {
    expect(() => parseConfig({})).toThrow("set DATABASE_URL");
  });
});

describe.skipIf(process.env.INTEGRATION_TESTS !== "true")("with Postgres", () => {
  it("stores and lists a dead letter", async () => {
    const { default: pg } = await import("pg");
    const { deadLetters } = await import("../src/deadLetters.js");
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    const store = deadLetters(pool);
    const url = `https://example.org/${Date.now()}`;
    await store.record({ url, error: "boom", attempts: 2, event: { type: "x" } as never });
    expect(await store.list({ url })).toHaveLength(1);
    await pool.end();
  });
});
