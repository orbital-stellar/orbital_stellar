import type { PgLike } from "./PostgresWorkerStateStore.js";

/**
 * Identity of one fire attempt: the worker and the window it fires for.
 * Two processes computing the same key are trying to do the same work -
 * which is exactly what the claim store exists to serialize.
 */
export type FireKey = {
  workerId: string;
  windowStartLedger: number;
};

/**
 * Canonical string form of a {@link FireKey} (`workerId:windowStartLedger`),
 * used as the claim-store key.
 *
 * @param k - The fire key to serialize.
 * @returns The canonical `workerId:windowStartLedger` string.
 */
export function fireKeyToString(k: FireKey): string {
  return `${k.workerId}:${k.windowStartLedger}`;
}

/** A held claim: who owns it and when it expires (epoch ms). */
export interface ClaimRecord {
  owner: string;
  expiresAt: number; // epoch ms
}

/**
 * Mutual exclusion for fire attempts. `claim` atomically takes the key for
 * `owner` with a TTL and reports whether it won; `get` inspects the current
 * holder; `release` frees it (optionally only when still held by `owner`).
 * The TTL bounds how long a crashed owner can block the key.
 */
export interface ClaimStore {
  claim(key: string, owner: string, ttlMs: number): Promise<boolean>;
  get(key: string): Promise<ClaimRecord | null>;
  release(key: string, owner?: string): Promise<void>;
}

/** Simple in-memory claim store for tests and single-process usage. */
export class InMemoryClaimStore implements ClaimStore {
  private map = new Map<string, ClaimRecord>();

  /**
   * Attempts to acquire a fire-once claim for `key` on behalf of `owner` for `ttlMs` milliseconds.
   *
   * Returns `true` for the first caller (or after an existing claim has expired) and `false` for
   * any subsequent caller within the same active TTL window.
   */
  async claim(key: string, owner: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    const existing = this.map.get(key);
    if (existing) {
      if (existing.expiresAt <= now) {
        // expired - take over
        this.map.set(key, { owner, expiresAt: now + ttlMs });
        return true;
      }
      return false;
    }
    this.map.set(key, { owner, expiresAt: now + ttlMs });
    return true;
  }

  /** Returns the active {@link ClaimRecord} for `key`, or `null` if absent or expired. */
  async get(key: string): Promise<ClaimRecord | null> {
    const now = Date.now();
    const r = this.map.get(key) ?? null;
    if (r && r.expiresAt <= now) return null;
    return r;
  }

  /**
   * Releases the claim for `key` (optionally scoped to `owner` so a stale worker cannot delete
   * another owner's takeover). Callers should release after a failed submit when a retry is safe;
   * otherwise the claim remains held until its TTL expires.
   */
  async release(key: string, owner?: string): Promise<void> {
    const existing = this.map.get(key);
    if (existing && (owner === undefined || existing.owner === owner)) {
      this.map.delete(key);
    }
  }
}

/** PostgreSQL-backed claims shared by worker processes and restarts. */
export class PostgresClaimStore implements ClaimStore {
  constructor(private readonly pg: PgLike) {}

  /**
   * Atomically acquires a fire-once claim for `key` on behalf of `owner` for `ttlMs` milliseconds
   * using a single `INSERT ... ON CONFLICT (fire_key) DO UPDATE ... WHERE expires_at <= NOW() RETURNING fire_key`.
   *
   * Returns `true` for the first caller (or when taking over an expired row) and `false` for any
   * later caller within the same active TTL window.
   */
  async claim(key: string, owner: string, ttlMs: number): Promise<boolean> {
    const result = await this.pg.query(
      `INSERT INTO worker_fire_claims (fire_key, owner, expires_at)
       VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 millisecond'))
       ON CONFLICT (fire_key) DO UPDATE
       SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at
       WHERE worker_fire_claims.expires_at <= NOW()
       RETURNING fire_key`,
      [key, owner, ttlMs],
    );
    return result.rows.length > 0;
  }

  /** Returns the unexpired {@link ClaimRecord} for `key`, or `null` if missing or expired. */
  async get(key: string): Promise<ClaimRecord | null> {
    const result = await this.pg.query(
      `SELECT owner, EXTRACT(EPOCH FROM expires_at) * 1000 AS expires_at
       FROM worker_fire_claims
       WHERE fire_key = $1 AND expires_at > NOW()`,
      [key],
    );
    const row = result.rows[0];
    if (row === undefined) return null;
    return {
      owner: row.owner as string,
      expiresAt: Number(row.expires_at),
    };
  }

  /**
   * Releases the claim for `key` (or only if held by `owner` when provided). Callers should release
   * after a failed submit so another attempt can proceed immediately; if omitted, the row blocks
   * new claims until `expires_at` passes.
   */
  async release(key: string, owner?: string): Promise<void> {
    if (owner === undefined) {
      await this.pg.query("DELETE FROM worker_fire_claims WHERE fire_key = $1", [key]);
      return;
    }
    await this.pg.query("DELETE FROM worker_fire_claims WHERE fire_key = $1 AND owner = $2", [
      key,
      owner,
    ]);
  }
}

/**
 * Manager that claims a fire key before running a submission.
 *
 * - The default `claimTtlMs` is five minutes, deliberately exceeding a
 *   worst-case confirmation window with a wide operational margin.
 * - `chainCheck` is called to see whether submission already reached chain
 *   and should be checked before re-submitting after a restart.
 */
export class IdempotencyManager {
  constructor(
    private readonly store: ClaimStore,
    private readonly chainCheck: (windowStartLedger: number) => Promise<boolean>,
    private readonly claimTtlMs = 5 * 60_000,
  ) {
    if (!Number.isFinite(claimTtlMs) || claimTtlMs <= 0) {
      throw new Error(`claimTtlMs must be positive, got ${claimTtlMs}`);
    }
  }

  /** Attempt to claim and, if claimed, run `submitFn`. Returns true when a submit happened. */
  async claimThenSubmit(
    key: FireKey,
    ownerId: string,
    submitFn: () => Promise<void>,
  ): Promise<boolean> {
    const ks = fireKeyToString(key);

    const claimed = await this.store.claim(ks, ownerId, this.claimTtlMs);
    if (!claimed) {
      // Someone else holds an unexpired claim; do nothing.
      return false;
    }

    // We hold (or refreshed) the claim. Before submitting, check chain to
    // ensure the target action hasn't already executed (recovery case).
    const executed = await this.chainCheck(key.windowStartLedger);
    if (executed) {
      // nothing to do; release claim
      await this.store.release(ks, ownerId);
      return false;
    }

    // Safe to submit.
    await submitFn();

    // Keep the claim until its TTL covers the lag between submission and chain
    // visibility. The next attempt checks chain state after the claim expires.
    return true;
  }
}
