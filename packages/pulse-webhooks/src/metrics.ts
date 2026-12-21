import type { WebhookAttemptStatus, WebhookMetrics, WebhookTerminalOutcome } from "./types.js";

/** No-op {@link WebhookMetrics} used when no metrics recorder is configured. */
export const NOOP_WEBHOOK_METRICS: WebhookMetrics = {
  recordAttempt: () => undefined,
  recordTerminal: () => undefined,
};

/**
 * In-memory {@link WebhookMetrics} that records per-URL attempts and terminal
 * outcomes for inspection in tests and local development. Read back with
 * `getAttempts` / `getTerminalOutcome`.
 */
export class CountingWebhookMetrics implements WebhookMetrics {
  private readonly attemptsByUrl = new Map<
    string,
    Array<{
      attempt: number;
      durationMs: number;
      status: WebhookAttemptStatus;
    }>
  >();
  private readonly terminalOutcomes = new Map<string, WebhookTerminalOutcome>();

  /** Records a delivery attempt for `url` with its 1-based attempt number, duration, and status. */
  recordAttempt(
    url: string,
    attempt: number,
    durationMs: number,
    status: WebhookAttemptStatus,
  ): void {
    const existing = this.attemptsByUrl.get(url) ?? [];
    existing.push({ attempt, durationMs, status });
    this.attemptsByUrl.set(url, existing);
  }

  /** Records the final {@link WebhookTerminalOutcome} for `url`. */
  recordTerminal(url: string, outcome: WebhookTerminalOutcome): void {
    this.terminalOutcomes.set(url, outcome);
  }

  /** Returns a shallow copy of recorded attempts for `url`, or `[]` if `url` was never seen. */
  getAttempts(url: string): Array<{
    attempt: number;
    durationMs: number;
    status: WebhookAttemptStatus;
  }> {
    return [...(this.attemptsByUrl.get(url) ?? [])];
  }

  /** Returns the recorded terminal outcome for `url`, or `undefined` if `url` was never seen. */
  getTerminalOutcome(url: string): WebhookTerminalOutcome | undefined {
    return this.terminalOutcomes.get(url);
  }
}
