/**
 * A persisted pending retry: the event and URL, the next `attempt` number,
 * when it becomes due (`nextRetryAt`, epoch ms), and the `lastError`.
 */
export type RetryRecord<Event = unknown> = {
  id: string;
  event: Event;
  url: string;
  attempt: number;
  nextRetryAt: number;
  lastError?: string;
  createdAt?: number;
  metadata?: Record<string, unknown>;
};

/**
 * Durable queue for pending webhook retries. `dequeue` returns due records
 * oldest-first; `ack`/`nack` settle them; `evictNewest` sheds load under
 * backpressure. See the adapters (`MemoryRetryQueue`, `RedisRetryQueue`,
 * `PostgresRetryQueue`, `SqsRetryQueue`) for the semantics each guarantees.
 */
export type RetryQueue = {
  /** Stores a record; it becomes due at its `nextRetryAt`. */
  enqueue(record: RetryRecord): Promise<void>;
  /** Claims the earliest record due at `nowMs` (default: now) and hides it from other callers until it is settled or its visibility timeout lapses. Resolves `null` when nothing is due. */
  dequeue(nowMs?: number): Promise<RetryRecord | null>;
  /** Removes a claimed record for good, once it needs no further retry. */
  ack(recordId: string): Promise<void>;
  /** Releases a claimed record so it becomes due again after `requeueDelayMs`. */
  nack(recordId: string, requeueDelayMs: number): Promise<void>;
  /** Removes and returns the waiting record scheduled furthest in the future, to shed load when the queue is full. Resolves `null` when nothing is waiting. */
  evictNewest(): Promise<RetryRecord | null>;
  /** Number of records waiting; claimed records are not counted. */
  size(): Promise<number>;
  /**
   * Optional liveness probe used by {@link WebhookDelivery.healthCheck}. Adapters
   * backed by a network service (Redis, Postgres, SQS) may implement this to
   * verify connectivity; a rejection flips delivery health to unhealthy.
   */
  ping?(): Promise<void>;
};
