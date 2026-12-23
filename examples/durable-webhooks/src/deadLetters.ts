import { PostgresDeadLetterStore, type DeadLetterStore } from "@orbital-stellar/pulse-webhooks";
import type pg from "pg";

/** Presents the Postgres store through the interface `WebhookDelivery` writes to. */
export function deadLetters(pool: pg.Pool): DeadLetterStore {
  const store = new PostgresDeadLetterStore(pool);
  return {
    record: async ({ failedAt, ...failure }) =>
      (await store.save({ ...failure, failedAt: failedAt ? new Date(failedAt) : undefined })).id,
    list: async (filter) =>
      (await store.list({ url: filter?.url, limit: filter?.limit })).map((r) => ({
        ...r,
        timestamp: Date.parse(r.failedAt),
        replayedAt: r.replayedAt ? Date.parse(r.replayedAt) : null,
      })),
    replay: async () => {
      throw new Error("replay is not wired up in this example");
    },
    failureRate: async () => 0,
  };
}
