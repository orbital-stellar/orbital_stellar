import { describe, expect, it } from "vitest";

import {
  PostgresDeadLetterStore,
  type PgLike,
  type PgQueryResult,
} from "../src/PostgresDeadLetterStore.js";

const event = {
  type: "payment.received",
  to: "GDEST",
  from: "GSRC",
  amount: "10",
  asset: "XLM",
  timestamp: "2026-04-26T12:00:00.000Z",
  raw: { id: "evt_1" },
} as const;

describe("PostgresDeadLetterStore", () => {
  it("saves dead letters through a Pg-like client", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [
        {
          id: "42",
          url: "https://example.com/webhooks",
          error: "HTTP 500",
          attempts: 3,
          event: JSON.stringify(event),
          failed_at: new Date("2026-04-26T12:00:00.000Z"),
          replayed_at: null,
        },
      ],
    });

    const store = new PostgresDeadLetterStore(pg);
    const record = await store.save({
      url: "https://example.com/webhooks",
      error: "HTTP 500",
      attempts: 3,
      event,
      failedAt: "2026-04-26T12:00:00.000Z",
    });

    expect(record).toEqual({
      id: "42",
      url: "https://example.com/webhooks",
      error: "HTTP 500",
      attempts: 3,
      event,
      failedAt: "2026-04-26T12:00:00.000Z",
      replayedAt: null,
    });
    expect(queries[0]?.sql).toContain(
      'INSERT INTO "pulse_webhook_dead_letters" (url, error, attempts, event, failed_at)',
    );
    expect(queries[0]?.values).toEqual([
      "https://example.com/webhooks",
      "HTTP 500",
      3,
      JSON.stringify(event),
      "2026-04-26T12:00:00.000Z",
    ]);
  });

  it("builds index-backed URL and failed_at filters", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, { rows: [] });
    const store = new PostgresDeadLetterStore(pg);

    await store.list({
      url: "https://example.com/webhooks",
      failedAtFrom: "2026-04-26T10:00:00.000Z",
      failedAtTo: "2026-04-26T12:00:00.000Z",
      limit: 25,
      offset: 10,
    });

    expect(queries[0]?.sql).toContain("WHERE url = $1 AND failed_at >= $2 AND failed_at <= $3");
    expect(queries[0]?.sql).toContain("ORDER BY failed_at ASC, id ASC");
    expect(queries[0]?.sql).toContain("LIMIT $4 OFFSET $5");
    expect(queries[0]?.values).toEqual([
      "https://example.com/webhooks",
      "2026-04-26T10:00:00.000Z",
      "2026-04-26T12:00:00.000Z",
      25,
      10,
    ]);
  });

  it("rejects unsafe table names", () => {
    expect(
      () => new PostgresDeadLetterStore(mockPg([], { rows: [] }), "dlq;DROP TABLE users"),
    ).toThrow("Invalid Postgres identifier");
  });

  it("put delegates to save", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [
        {
          id: "42",
          url: "https://example.com/webhooks",
          error: "HTTP 500",
          attempts: 3,
          event: JSON.stringify(event),
          failed_at: new Date("2026-04-26T12:00:00.000Z"),
          replayed_at: null,
        },
      ],
    });

    const store = new PostgresDeadLetterStore(pg);

    const record = await store.put({
      url: "https://example.com/webhooks",
      error: "HTTP 500",
      attempts: 3,
      event,
      failedAt: "2026-04-26T12:00:00.000Z",
    });

    expect(record.id).toBe("42");
    expect(queries[0]?.sql).toContain("INSERT INTO");
    expect(queries[0]?.values).toEqual([
      "https://example.com/webhooks",
      "HTTP 500",
      3,
      JSON.stringify(event),
      "2026-04-26T12:00:00.000Z",
    ]);
  });

  it("save throws when the insert returns no row", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [],
    });

    const store = new PostgresDeadLetterStore(pg);

    await expect(
      store.save({
        url: "https://example.com/webhooks",
        error: "HTTP 500",
        attempts: 3,
        event: JSON.stringify(event),
        failedAt: "2026-04-26T12:00:00.000Z",
      }),
    ).rejects.toThrow("Postgres dead-letter insert did not return a row");
  });

  it("get(id) maps a row to a record", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [
        {
          id: "42",
          url: "https://example.com/webhooks",
          error: "HTTP 500",
          attempts: 3,
          event: JSON.stringify(event),
          failed_at: new Date("2026-04-26T12:00:00.000Z"),
          replayed_at: null,
        },
      ],
    });

    const store = new PostgresDeadLetterStore(pg);

    const record = await store.get("42");
    expect(record.id).toBe("42");
    expect(record.failedAt).toBe("2026-04-26T12:00:00.000Z");
    expect(record.event).toEqual(event);
    expect(record.replayedAt).toBeNull();
  });

  it("get returns null when no row exists", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [],
    });

    const store = new PostgresDeadLetterStore(pg);

    const record = await store.get("42");
    expect(record).toBeNull();
  });

  it("markReplayed with default clock resolves", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [
        {
          id: "42",
          url: "https://example.com/webhooks",
          error: "HTTP 500",
          attempts: 3,
          event: JSON.stringify(event),
          failed_at: new Date("2026-04-26T12:00:00.000Z"),
          replayed_at: new Date("2026-04-26T12:00:00.000Z"),
        },
      ],
    });

    const store = new PostgresDeadLetterStore(pg);

    const now = new Date("2026-04-26T12:00:00.000Z");
    const record = await store.markReplayed("42", now);
    expect(record.replayedAt).toBe(now.toISOString());
  });

  it("markReplayed with explicit string replayedAt", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [
        {
          id: "42",
          url: "https://example.com/webhooks",
          error: "HTTP 500",
          attempts: 3,
          event: JSON.stringify(event),
          failed_at: new Date("2026-04-26T12:00:00.000Z"),
          replayed_at: "2026-04-26T12:00:00.000Z",
        },
      ],
    });

    const store = new PostgresDeadLetterStore(pg);

    const record = await store.markReplayed("42", "2026-04-26T12:00:00.000Z");
    expect(record.replayedAt).toBe("2026-04-26T12:00:00.000Z");
  });

  it("markReplayed returns null when no row exists", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [],
    });

    const store = new PostgresDeadLetterStore(pg);

    const record = await store.markReplayed("42");
    expect(record).toBeNull();
  });

  it("delete(rowCount 1 -> true)", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [],
      rowCount: 1,
    });

    const store = new PostgresDeadLetterStore(pg);

    const result = await store.delete("42");
    expect(result).toBe(true);
  });

  it("delete(rowCount undefined -> false)", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [],
      rowCount: undefined,
    });

    const store = new PostgresDeadLetterStore(pg);

    const result = await store.delete("nonexistent");
    expect(result).toBe(false);
  });

  it("delete(rowCount 0 -> false)", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [],
      rowCount: 0,
    });

    const store = new PostgresDeadLetterStore(pg);

    const result = await store.delete("nonexistent");
    expect(result).toBe(false);
  });

  it("list filters replayed IS NOT NULL / IS NULL", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [],
    });

    const store = new PostgresDeadLetterStore(pg);

    await store.list({
      url: "https://example.com/webhooks",
      replayed: true,
    });

    expect(queries[0]?.sql).toContain("replayed_at IS NOT NULL");

    queries.length = 0;

    await store.list({
      url: "https://example.com/webhooks",
      replayed: false,
    });

    expect(queries[0]?.sql).toContain("replayed_at IS NULL");
  });

  it("list handles failedAtTo alone", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [],
    });

    const store = new PostgresDeadLetterStore(pg);

    await store.list({
      url: "https://example.com/webhooks",
      failedAtTo: "2026-04-26T10:00:00.000Z",
    });

    expect(queries[0]?.sql).toContain("failed_at <= $2");
  });

  it("clamps limit and offset", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [],
    });

    const store = new PostgresDeadLetterStore(pg);

    await store.list({
      url: "https://example.com/webhooks",
      limit: 0,
      offset: 5000,
    });

    expect(queries[0]?.values).toEqual(["https://example.com/webhooks", 1, 5000]); // clamped
  });

  it("NaN limit falls back to 100", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [],
    });

    const store = new PostgresDeadLetterStore(pg);

    await store.list({
      url: "https://example.com/webhooks",
      limit: NaN,
    });

    expect(queries[0]?.values).toEqual(["https://example.com/webhooks", 100, 0]); // limit falls back to 100
  });

  it("clamps negative offset to 0", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [],
    });

    const store = new PostgresDeadLetterStore(pg);

    await store.list({
      url: "https://example.com/webhooks",
      limit: 25,
      offset: -5,
    });

    expect(queries[0]?.values).toEqual(["https://example.com/webhooks", 25, 0]);
  });

  it("clamps limit above 1000 down to 1000", async () => {
    const queries: QueryCall[] = [];
    const store = new PostgresDeadLetterStore(mockPg(queries, { rows: [] }));

    await store.list({ url: "https://example.com/webhooks", limit: 5000 });

    expect(queries[0]?.values).toEqual(["https://example.com/webhooks", 1000, 0]);
  });

  it("markReplayed without a timestamp uses the current time", async () => {
    const queries: QueryCall[] = [];
    const store = new PostgresDeadLetterStore(mockPg(queries, { rows: [] }));

    const before = Date.now();
    await store.markReplayed("42");

    const sent = queries[0]?.values?.find((v) => v instanceof Date || /^\d{4}-/.test(String(v)));
    const sentAt = new Date(sent as string | Date).getTime();
    expect(sentAt).toBeGreaterThanOrEqual(before);
    expect(sentAt).toBeLessThanOrEqual(Date.now());
  });

  it("quotes schema-qualified table name", async () => {
    const queries: QueryCall[] = [];
    const pg = mockPg(queries, {
      rows: [],
    });

    const store = new PostgresDeadLetterStore(pg, "audit.dead_letters");

    await store.list();

    expect(queries[0]?.sql).toContain('"audit"."dead_letters"');
  });
});

type QueryCall = {
  sql: string;
  values?: readonly unknown[];
};

function mockPg<Row>(queries: QueryCall[], result: PgQueryResult<Row>): PgLike {
  return {
    async query<QueryRow = Record<string, unknown>>(sql: string, values?: readonly unknown[]) {
      queries.push({ sql, values });
      return result as unknown as PgQueryResult<QueryRow>;
    },
  };
}
