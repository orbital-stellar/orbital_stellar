import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";

import { SorobanRpcError } from "@orbital-stellar/pulse-core";

import {
  classifySubmissionError,
  isRetryableSubmissionFailure,
  RetryPolicy,
  MemoryWorkerRetryQueue,
  FileWorkerRetryQueue,
  MemoryWorkerDeadLetterStore,
  makeRetryRecord,
  type RetryPolicyConfig,
  type SubmissionHandle,
  type WorkerDeadLetterInput,
  type WorkerRetryRecord,
} from "../src/index.js";

function submission(overrides: Partial<SubmissionHandle> = {}): SubmissionHandle {
  return {
    submissionId: "payroll-aug-2026",
    windowDeadlineMs: Date.now() + 60_000,
    ...overrides,
  };
}

function retryRecord(overrides: Partial<WorkerRetryRecord> = {}): WorkerRetryRecord {
  return {
    id: "s1",
    submission: submission(),
    attempt: 2,
    nextRetryAt: 1_000,
    failures: [],
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

describe("18.5 classification: retryable vs terminal", () => {
  it("treats infrastructure failures as retryable", () => {
    expect(classifySubmissionError(new Error("rpc timeout")).retryable).toBe(true);
    expect(classifySubmissionError(new Error("ETIMEDOUT")).retryable).toBe(true);
    expect(classifySubmissionError(new Error("tx bad seq")).retryable).toBe(true);
    expect(classifySubmissionError(new Error("tx_too_late")).retryable).toBe(true);
    expect(classifySubmissionError(new Error("tx_insufficient_fee")).retryable).toBe(true);
    expect(classifySubmissionError(new Error("rate limit exceeded")).retryable).toBe(true);
  });

  it("treats contract rejections as terminal", () => {
    const rejection = classifySubmissionError(
      new Error("contract invocation rejected: op_invalid"),
    );
    expect(rejection.retryable).toBe(false);
    expect(rejection.kind).toBe("contract_rejection");

    const auth = classifySubmissionError(new Error("unauthorized"));
    expect(auth.retryable).toBe(false);

    const unknown = classifySubmissionError(new Error("some opaque failure"));
    expect(unknown.retryable).toBe(false);
    expect(unknown.kind).toBe("unknown");
  });

  it("honors the SorobanRpcError retryable flag", () => {
    const retryable = new SorobanRpcError("boom", { code: "server", retryable: true });
    expect(isRetryableSubmissionFailure(retryable)).toBe(true);

    const terminal = new SorobanRpcError("nope", { code: "auth", retryable: false });
    expect(classifySubmissionError(terminal).retryable).toBe(false);
  });
});

describe("RetryPolicy", () => {
  it("schedules a retry on a retryable error using the shared pulse-core backoff", () => {
    const now = 1_000_000;
    const policy = new RetryPolicy({
      maxAttempts: 5,
      initialDelayMs: 100,
      maxDelayMs: 10_000,
      jitter: false,
      now: () => now,
    });
    // Delay for attempt 1 -> 2 is min(100 * 2^0, 10000) = 100.
    const decision = policy.decide(1, new Error("rpc timeout"), submission());
    expect(decision).toMatchObject({ action: "retry", attempt: 2, nextRetryAt: now + 100 });
  });

  it("dead-letters immediately on a terminal (contract rejection) failure", () => {
    const policy = new RetryPolicy({
      maxAttempts: 5,
      initialDelayMs: 100,
      maxDelayMs: 10_000,
      jitter: false,
    });
    const decision = policy.decide(1, new Error("contract rejected"), submission());
    expect(decision).toMatchObject({ action: "deadletter", reason: "terminal" });
    if (decision.action === "deadletter") {
      expect(decision.failure.kind).toBe("contract_rejection");
    }
  });

  it("dead-letters once attempts are exhausted", () => {
    const policy = new RetryPolicy({
      maxAttempts: 3,
      initialDelayMs: 100,
      maxDelayMs: 10_000,
      jitter: false,
    });
    const decision = policy.decide(3, new Error("rpc timeout"), submission());
    expect(decision).toMatchObject({ action: "deadletter", reason: "max_attempts" });
  });

  it("stops retrying at the window boundary even when attempts remain", () => {
    const now = 1_000_000;
    const windowDeadlineMs = now + 50; // next retry (100ms out) would exceed it
    const policy = new RetryPolicy({
      maxAttempts: 10,
      initialDelayMs: 100,
      maxDelayMs: 10_000,
      jitter: false,
      now: () => now,
    });
    const decision = policy.decide(1, new Error("rpc timeout"), submission({ windowDeadlineMs }));
    expect(decision).toMatchObject({ action: "deadletter", reason: "window_expired" });
  });

  it("uses full jitter from pulse-core when enabled", () => {
    const policy = new RetryPolicy({
      maxAttempts: 5,
      initialDelayMs: 1000,
      maxDelayMs: 10_000,
      jitter: true,
      now: () => 0,
    });
    const delays = new Set<number>();
    for (let i = 0; i < 50; i++) {
      const d = policy.decide(1, new Error("rpc timeout"), submission({ windowDeadlineMs: 1e12 }));
      if (d.action === "retry") delays.add(d.nextRetryAt); // now=0 so nextRetryAt == delay
    }
    // Full jitter must be non-deterministic across runs.
    expect(delays.size).toBeGreaterThan(1);
  });
});

describe("WorkerDeadLetterStore records the full failure chain", () => {
  it("stores every failure and marks the entry as a miss", async () => {
    const store = new MemoryWorkerDeadLetterStore();
    const failures = [
      classifySubmissionError(new Error("rpc timeout")),
      classifySubmissionError(new Error("tx bad seq")),
      classifySubmissionError(new Error("rate limit")),
    ];
    const id = await store.record({
      submissionId: "payroll-aug-2026",
      error: "rate limit",
      attempts: 3,
      failures,
      outcome: "max_attempts",
      windowDeadlineMs: 1_000,
      miss: true,
    } satisfies WorkerDeadLetterInput);

    const entry = await store.get(id);
    expect(entry).not.toBeNull();
    expect(entry!.miss).toBe(true);
    expect(entry!.attempts).toBe(3);
    expect(entry!.failures).toHaveLength(3);
    expect(entry!.failures.map((f) => f.kind)).toEqual([
      "rpc_timeout",
      "ledger_contention",
      "rate_limit",
    ]);
    // Visible as a miss to 19.1.
    const misses = await store.list({ miss: true });
    expect(misses).toHaveLength(1);
  });
});

describe("Retry state survives process restart", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "worker-retry-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("resumes a pending retry chain after the queue is reloaded from disk", async () => {
    const now = 1_000_000;
    const clock = vi.fn(() => now);

    // First "process": enqueue a pending retry.
    const queue1 = new FileWorkerRetryQueue({ dir, now: clock });
    await queue1.enqueue({
      id: "payroll-aug-2026",
      submission: submission({ windowDeadlineMs: now + 1_000_000 }),
      attempt: 2,
      nextRetryAt: now + 5_000,
      failures: [classifySubmissionError(new Error("rpc timeout"))],
      createdAt: now,
      updatedAt: now,
    });
    expect(await queue1.size()).toBe(1);

    // Simulate a restart: a brand new queue instance reads the same file.
    const queue2 = new FileWorkerRetryQueue({ dir, now: clock });
    expect(await queue2.size()).toBe(1);

    const due = await queue2.dequeue(now + 5_001);
    expect(due).not.toBeNull();
    expect(due!.attempt).toBe(2);
    expect(due!.failures).toHaveLength(1);

    // Acknowledge success and it is gone after reload too.
    await queue2.ack(due!.id);
    const queue3 = new FileWorkerRetryQueue({ dir, now: clock });
    expect(await queue3.size()).toBe(0);
  });

  it("MemoryWorkerRetryQueue behaves as the same contract reference", async () => {
    const now = 1_000_000;
    const q = new MemoryWorkerRetryQueue({ now: () => now });
    await q.enqueue({
      id: "s1",
      submission: submission(),
      attempt: 2,
      nextRetryAt: now + 1,
      failures: [],
      createdAt: now,
      updatedAt: now,
    });
    const rec = await q.dequeue(now + 1);
    expect(rec?.id).toBe("s1");
    await q.ack("s1");
    expect(await q.size()).toBe(0);
  });
});

describe("RetryPolicy config validation and defaults", () => {
  const valid: RetryPolicyConfig = { maxAttempts: 3, initialDelayMs: 100, maxDelayMs: 1_000 };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects maxAttempts %s", (maxAttempts) => {
    expect(() => new RetryPolicy({ ...valid, maxAttempts })).toThrow(
      "RetryPolicy.maxAttempts must be a positive integer",
    );
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects initialDelayMs %s",
    (initialDelayMs) => {
      expect(() => new RetryPolicy({ ...valid, initialDelayMs })).toThrow(
        "RetryPolicy.initialDelayMs must be a non-negative number",
      );
    },
  );

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])("rejects maxDelayMs %s", (maxDelayMs) => {
    expect(() => new RetryPolicy({ ...valid, maxDelayMs })).toThrow(
      "RetryPolicy.maxDelayMs must be a non-negative number",
    );
  });

  it("accepts zero delays", () => {
    expect(() => new RetryPolicy({ ...valid, initialDelayMs: 0, maxDelayMs: 0 })).not.toThrow();
  });

  it("applies jitter when the option is omitted", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const policy = new RetryPolicy({ ...valid, now: () => 0 });
    // Attempt 1 -> 2 without jitter would be 100; full jitter halves it here.
    expect(policy.delayForAttempt(1)).toBe(50);
  });

  it("reads Date.now when no clock is injected", () => {
    vi.spyOn(Date, "now").mockReturnValue(5_000);
    const policy = new RetryPolicy({ ...valid, jitter: false });
    const decision = policy.decide(
      1,
      new Error("rpc timeout"),
      submission({ windowDeadlineMs: 1e12 }),
    );
    expect(decision).toEqual({ action: "retry", attempt: 2, nextRetryAt: 5_100 });
  });
});

describe("MemoryWorkerRetryQueue edge cases", () => {
  it("dequeues the lower id first when nextRetryAt ties", async () => {
    const q = new MemoryWorkerRetryQueue({ now: () => 0 });
    await q.enqueue(retryRecord({ id: "b", nextRetryAt: 100 }));
    await q.enqueue(retryRecord({ id: "a", nextRetryAt: 100 }));

    expect((await q.dequeue(100))?.id).toBe("a");
    expect((await q.dequeue(100))?.id).toBe("b");
  });

  it.each([
    [0, 1],
    [-50, 1],
    [0.5, 1],
    [2.9, 2],
  ])("clamps visibilityTimeoutMs %s to %s", async (visibilityTimeoutMs, effective) => {
    const q = new MemoryWorkerRetryQueue({ now: () => 0, visibilityTimeoutMs });
    await q.enqueue(retryRecord({ nextRetryAt: 0 }));
    expect(await q.dequeue(0)).not.toBeNull();

    // Still in flight one millisecond before the clamped timeout, back after it.
    expect(await q.dequeue(effective - 1)).toBeNull();
    expect((await q.dequeue(effective))?.id).toBe("s1");
  });

  it("returns an un-acked record after the visibility timeout, due at the reclaim time", async () => {
    let now = 1_000;
    const q = new MemoryWorkerRetryQueue({ now: () => now, visibilityTimeoutMs: 500 });
    await q.enqueue(retryRecord({ nextRetryAt: 1_000 }));

    expect(await q.dequeue(1_000)).not.toBeNull();
    expect(await q.size()).toBe(0);
    expect(await q.dequeue(1_499)).toBeNull();

    now = 1_700;
    const reclaimed = await q.dequeue(1_700);
    expect(reclaimed).toMatchObject({ id: "s1", nextRetryAt: 1_700, updatedAt: 1_700 });
  });

  it("does not return a record that was acked while in flight", async () => {
    const q = new MemoryWorkerRetryQueue({ now: () => 0, visibilityTimeoutMs: 10 });
    await q.enqueue(retryRecord({ nextRetryAt: 0 }));
    await q.dequeue(0);
    await q.ack("s1");

    expect(await q.dequeue(100)).toBeNull();
  });
});

describe("FileWorkerRetryQueue edge cases", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "worker-retry-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const stateFile = () => path.join(dir, "retry-queue.json");

  it("dequeues the lower id first when nextRetryAt ties", async () => {
    const q = new FileWorkerRetryQueue({ dir, now: () => 0 });
    await q.enqueue(retryRecord({ id: "b", nextRetryAt: 100 }));
    await q.enqueue(retryRecord({ id: "a", nextRetryAt: 100 }));

    expect((await q.dequeue(100))?.id).toBe("a");
    expect((await q.dequeue(100))?.id).toBe("b");
  });

  it("replaces a record enqueued again under the same id", async () => {
    const q = new FileWorkerRetryQueue({ dir, now: () => 0 });
    await q.enqueue(retryRecord({ attempt: 2 }));
    await q.enqueue(retryRecord({ attempt: 3 }));

    expect(await q.size()).toBe(1);
    const onDisk = JSON.parse(await readFile(stateFile(), "utf8")) as WorkerRetryRecord[];
    expect(onDisk.map((r) => r.attempt)).toEqual([3]);
  });

  it("does not rewrite the file when acking an unknown id", async () => {
    const q = new FileWorkerRetryQueue({ dir, now: () => 0 });
    await q.enqueue(retryRecord());
    const before = await stat(stateFile());

    // persist() writes a temp file and renames it over the state file, so a
    // rewrite would give the state file a new inode.
    await q.ack("missing");

    const after = await stat(stateFile());
    expect(after.ino).toBe(before.ino);
    expect(after.mtimeMs).toBe(before.mtimeMs);
    expect(await q.size()).toBe(1);
  });

  it("removes a dequeued record from disk immediately, with no in-flight state", async () => {
    // Unlike MemoryWorkerRetryQueue there is no visibility timeout: a crash
    // between dequeue and ack loses the record. Pinned as today's behavior.
    const q = new FileWorkerRetryQueue({ dir, now: () => 0 });
    await q.enqueue(retryRecord({ nextRetryAt: 0 }));
    expect(await q.dequeue(0)).not.toBeNull();

    const reloaded = new FileWorkerRetryQueue({ dir, now: () => 0 });
    expect(await reloaded.size()).toBe(0);
    expect(await reloaded.dequeue(Number.MAX_SAFE_INTEGER)).toBeNull();
  });

  it("treats valid JSON that is not an array as an empty queue", async () => {
    await writeFile(stateFile(), JSON.stringify({ id: "s1" }), "utf8");
    const q = new FileWorkerRetryQueue({ dir, now: () => 0 });

    expect(await q.size()).toBe(0);
    expect(await q.dequeue(Number.MAX_SAFE_INTEGER)).toBeNull();
  });

  it("throws on a state file that is not valid JSON", async () => {
    // A corrupt file is not treated as empty: every call rethrows the parse error.
    await writeFile(stateFile(), "{not json", "utf8");
    const q = new FileWorkerRetryQueue({ dir, now: () => 0 });

    await expect(q.size()).rejects.toBeInstanceOf(SyntaxError);
    await expect(q.enqueue(retryRecord())).rejects.toBeInstanceOf(SyntaxError);
  });

  it("rethrows a read error other than ENOENT", async () => {
    await mkdir(stateFile());
    const q = new FileWorkerRetryQueue({ dir, now: () => 0 });

    await expect(q.size()).rejects.toMatchObject({ code: "EISDIR" });
  });
});

describe("makeRetryRecord", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts a chain from the failure, stamped with Date.now by default", () => {
    vi.spyOn(Date, "now").mockReturnValue(7_000);
    const failure = classifySubmissionError(new Error("rpc timeout"));
    const handle = submission();

    expect(makeRetryRecord(handle, 2, 9_000, failure)).toEqual({
      id: handle.submissionId,
      submission: handle,
      attempt: 2,
      nextRetryAt: 9_000,
      lastError: failure.message,
      failures: [failure],
      createdAt: 7_000,
      updatedAt: 7_000,
    });
  });

  it("appends the new failure after the prior ones without mutating them", () => {
    const first = classifySubmissionError(new Error("rpc timeout"));
    const second = classifySubmissionError(new Error("tx bad seq"));
    const prior = [first];

    const record = makeRetryRecord(submission(), 3, 9_000, second, prior, 4_000);

    expect(record.failures).toEqual([first, second]);
    expect(record.lastError).toBe(second.message);
    expect(record).toMatchObject({ createdAt: 4_000, updatedAt: 4_000 });
    expect(prior).toEqual([first]);
  });
});
