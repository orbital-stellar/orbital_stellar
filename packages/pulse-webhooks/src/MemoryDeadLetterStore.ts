import type { NormalizedEvent } from "@orbital-stellar/pulse-core";

import type {
  DeadLetterEntry,
  DeadLetterFailure,
  DeadLetterFilter,
  DeadLetterStore,
  ReplayHandler,
} from "./DeadLetterStore.js";

export type { DeadLetterEntry, DeadLetterFilter } from "./DeadLetterStore.js";

/**
 * Per-URL delivery health snapshot: whether the URL currently receives
 * events, the last success/failure timestamps, and the failure rate over
 * the last hour as a percentage (0-100).
 */
export interface DeliveryHealth {
  healthy: boolean;
  lastSuccess?: number;
  lastFailure?: number;
  /** Failure rate over the last hour, as a percentage (0-100). */
  failureRate: number;
}

export type MemoryDeadLetterStoreOptions = {
  /** Maximum stored failures before FIFO eviction. Defaults to 1000. */
  maxEntries?: number;
  replay?: ReplayHandler;
};

interface UrlMetrics {
  lastSuccess?: number;
  lastFailure?: number;
  successCount: number;
  failureCount: number;
  successes: number[];
  failures: number[];
}

let counter = 0;

const DEFAULT_MAX_ENTRIES = 1000;

/**
 * In-memory dead-letter store with FIFO eviction and per-URL health tracking.
 *
 * {@link WebhookDelivery} populates terminal failures automatically when this
 * store is passed as the configured dead-letter dependency.
 */
export class MemoryDeadLetterStore implements DeadLetterStore {
  private readonly maxEntries: number;
  private replayHandler?: ReplayHandler;
  private entries: Map<string, DeadLetterEntry> = new Map();
  private metrics: Map<string, UrlMetrics> = new Map();

  constructor(options: MemoryDeadLetterStoreOptions = {}) {
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.replayHandler = options.replay;
  }

  /**
   * Sets the handler {@link replay} calls, replacing any handler passed to the
   * constructor as `replay`.
   */
  setReplayHandler(handler: ReplayHandler): void {
    this.replayHandler = handler;
  }

  /**
   * Stores a terminal failure and resolves to its new id. The entry's
   * `timestamp` is `failure.failedAt` when given, otherwise `Date.now()`, and
   * the oldest entry is evicted once there are more than `maxEntries`. This is
   * the method {@link configureDeadLetterStore} calls.
   */
  async record(failure: DeadLetterFailure): Promise<string> {
    const timestamp = failure.failedAt ?? Date.now();
    const id = `dlq_${++counter}_${timestamp}_${Math.random().toString(36).slice(2)}`;
    this.entries.set(id, {
      id,
      url: failure.url,
      event: failure.event,
      error: failure.error,
      attempts: failure.attempts,
      timestamp,
      replayedAt: null,
    });
    this.evictOldestIfNeeded();
    return id;
  }

  /**
   * Returns stored entries oldest first. `url` must match exactly, `since` and
   * `until` are epoch ms and both inclusive, and `limit` keeps the oldest
   * matches.
   */
  async list(filter: DeadLetterFilter = {}): Promise<DeadLetterEntry[]> {
    let results = [...this.entries.values()];

    if (filter.url !== undefined) results = results.filter((e) => e.url === filter.url);
    if (filter.since !== undefined) results = results.filter((e) => e.timestamp >= filter.since!);
    if (filter.until !== undefined) results = results.filter((e) => e.timestamp <= filter.until!);

    results.sort((a, b) => a.timestamp - b.timestamp);

    if (filter.limit !== undefined) results = results.slice(0, filter.limit);
    return results;
  }

  /**
   * Passes the stored entry to the replay handler and, once the handler
   * resolves, sets its `replayedAt` to `Date.now()`. If the handler rejects,
   * the rejection propagates and `replayedAt` is left as it was. The entry stays
   * in the store either way.
   *
   * @throws Error `Unknown dead-letter failure: <id>` when no entry has this id.
   * This is checked first, so it is thrown even when no handler is set.
   * @throws Error `Dead-letter replay handler is not configured` when the id is
   * known but no handler was passed to the constructor or {@link setReplayHandler}.
   */
  async replay(failureId: string): Promise<void> {
    const entry = this.entries.get(failureId);
    if (!entry) {
      throw new Error(`Unknown dead-letter failure: ${failureId}`);
    }
    if (!this.replayHandler) {
      throw new Error("Dead-letter replay handler is not configured");
    }

    await this.replayHandler(entry);
    entry.replayedAt = Date.now();
  }

  /**
   * Percentage (0-100, rounded to two decimals) of delivery attempts to `url`
   * in the last `windowMs` milliseconds that failed: failures over failures
   * plus successes, as counted by {@link recordFailure} and
   * {@link recordSuccess}, or 0 for an unknown URL or an empty window. Each
   * recorded attempt prunes timestamps older than an hour, so a window longer
   * than an hour gives at most the last hour's rate.
   */
  async failureRate(url: string, windowMs: number): Promise<number> {
    const metrics = this.metrics.get(url);
    if (!metrics) return 0;

    const cutoff = Date.now() - windowMs;
    const recentFailures = metrics.failures.filter((ts) => ts > cutoff);
    const recentSuccesses = metrics.successes.filter((ts) => ts > cutoff);
    const totalEvents = recentFailures.length + recentSuccesses.length;

    if (totalEvents === 0) return 0;
    return Math.round((recentFailures.length / totalEvents) * 10000) / 100;
  }

  /**
   * Synchronous form of {@link record}: stores a failure stamped with
   * `Date.now()` and returns its id directly instead of a Promise. Unlike
   * `record` it takes no `failedAt`. {@link configureDeadLetterStore} does not
   * call it.
   *
   * @deprecated Use {@link record} instead.
   */
  add(url: string, event: NormalizedEvent, error: string, attempts: number): string {
    const id = `dlq_${++counter}_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    this.entries.set(id, {
      id,
      url,
      event,
      error,
      attempts,
      timestamp: Date.now(),
      replayedAt: null,
    });
    this.evictOldestIfNeeded();
    return id;
  }

  /** Returns the stored entry with this id, or `undefined`. */
  get(id: string): DeadLetterEntry | undefined {
    return this.entries.get(id);
  }

  /** Deletes the entry with this id. Returns `true` if it existed. */
  remove(id: string): boolean {
    return this.entries.delete(id);
  }

  /**
   * Deletes every stored entry and also resets per-URL health tracking, so
   * {@link failureRate} and {@link getHealth} start from nothing.
   */
  clear(): void {
    this.entries.clear();
    this.metrics.clear();
  }

  /** Number of stored entries. Health tracking is not counted. */
  size(): number {
    return this.entries.size;
  }

  /** Record a successful delivery to a URL (health tracking). */
  recordSuccess(url: string, timestamp: number = Date.now()): void {
    const metrics = this.getOrCreateMetrics(url);
    metrics.lastSuccess = timestamp;
    metrics.successCount++;
    metrics.successes.push(timestamp);
    this.pruneOldEntries(metrics);
  }

  /** Record a failed delivery attempt for a URL (health tracking). */
  recordFailure(url: string, timestamp: number = Date.now()): void {
    const metrics = this.getOrCreateMetrics(url);
    metrics.lastFailure = timestamp;
    metrics.failureCount++;
    metrics.failures.push(timestamp);
    this.pruneOldEntries(metrics);
  }

  /**
   * Get health metrics for a URL.
   *
   * Healthy when failure rate is below 5% over the last hour AND there was at
   * least one success in the last 15 minutes.
   */
  getHealth(url: string): DeliveryHealth {
    const metrics = this.metrics.get(url);
    if (!metrics) {
      return { healthy: false, failureRate: 0 };
    }

    const now = Date.now();
    const oneHourAgo = now - 60 * 60 * 1000;
    const fifteenMinutesAgo = now - 15 * 60 * 1000;

    const recentFailures = metrics.failures.filter((ts) => ts > oneHourAgo);
    const recentSuccesses = metrics.successes.filter((ts) => ts > oneHourAgo);

    const totalEvents = recentFailures.length + recentSuccesses.length;
    const rate = totalEvents > 0 ? recentFailures.length / totalEvents : 0;
    const recentSuccessExists = recentSuccesses.some((ts) => ts > fifteenMinutesAgo);

    return {
      healthy: rate < 0.05 && recentSuccessExists,
      lastSuccess: metrics.lastSuccess,
      lastFailure: metrics.lastFailure,
      failureRate: Math.round(rate * 10000) / 100,
    };
  }

  /** All URLs with tracked health metrics. */
  getAllUrls(): string[] {
    return [...this.metrics.keys()];
  }

  private evictOldestIfNeeded(): void {
    while (this.entries.size > this.maxEntries) {
      const oldestId = this.entries.keys().next().value;
      if (oldestId === undefined) break;
      this.entries.delete(oldestId);
    }
  }

  private getOrCreateMetrics(url: string): UrlMetrics {
    let metrics = this.metrics.get(url);
    if (!metrics) {
      metrics = {
        lastSuccess: undefined,
        lastFailure: undefined,
        successCount: 0,
        failureCount: 0,
        successes: [],
        failures: [],
      };
      this.metrics.set(url, metrics);
    }
    return metrics;
  }

  /** Drop health timestamps older than the window to bound memory. */
  private pruneOldEntries(metrics: UrlMetrics, windowMs: number = 60 * 60 * 1000): void {
    const cutoff = Date.now() - windowMs;
    metrics.successes = metrics.successes.filter((ts) => ts > cutoff);
    metrics.failures = metrics.failures.filter((ts) => ts > cutoff);
  }
}
