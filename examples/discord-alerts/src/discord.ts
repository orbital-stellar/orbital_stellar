import type { DiscordWebhookPayload } from "./formatter.js";

export interface DiscordLogger {
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export interface SendDiscordOptions {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  logger?: DiscordLogger;
}

export interface SendDiscordResult {
  delivered: boolean;
  retried: boolean;
  status?: number;
  error?: string;
}

const DEFAULT_RETRY_AFTER_MS = 1000;

const defaultLogger: DiscordLogger = {
  warn: (message, meta) => console.warn(`[discord] ${message}`, meta ?? ""),
  error: (message, meta) => console.error(`[discord] ${message}`, meta ?? ""),
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function parseRetryAfterMs(response: Response): Promise<number> {
  try {
    const body = (await response.json()) as { retry_after?: unknown };
    if (typeof body?.retry_after === "number" && Number.isFinite(body.retry_after) && body.retry_after >= 0) {
      return Math.ceil(body.retry_after * 1000);
    }
  } catch {
    // Fall through to the Retry-After header when the body is not JSON.
  }

  const header = response.headers.get("retry-after");
  if (header) {
    const parsed = Number(header);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.ceil(parsed * 1000);
    }
  }

  return DEFAULT_RETRY_AFTER_MS;
}

/**
 * Posts a formatted payload to a Discord incoming webhook.
 *
 * - On HTTP 429 (rate limited), waits `retry_after` and retries once.
 * - All other failures (network errors, non-2xx responses, or a failed retry)
 *   are logged and returned without throwing.
 */
export async function sendToDiscord(
  webhookUrl: string,
  payload: DiscordWebhookPayload,
  options: SendDiscordOptions = {},
): Promise<SendDiscordResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const sleep = options.sleep ?? defaultSleep;
  const logger = options.logger ?? defaultLogger;

  const postOnce = (): Promise<Response> =>
    fetchImpl(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });

  let response: Response;
  try {
    response = await postOnce();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("Failed to reach Discord webhook", { error: message });
    return { delivered: false, retried: false, error: message };
  }

  if (response.ok) {
    return { delivered: true, retried: false, status: response.status };
  }

  if (response.status === 429) {
    const delayMs = await parseRetryAfterMs(response);
    logger.warn("Discord rate limited request; retrying once", { delayMs });
    await sleep(delayMs);

    try {
      const retryResponse = await postOnce();
      if (retryResponse.ok) {
        return { delivered: true, retried: true, status: retryResponse.status };
      }
      logger.error("Discord webhook retry failed", { status: retryResponse.status });
      return {
        delivered: false,
        retried: true,
        status: retryResponse.status,
        error: `HTTP ${retryResponse.status}`,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error("Discord webhook retry threw", { error: message });
      return { delivered: false, retried: true, error: message };
    }
  }

  logger.error("Discord webhook returned non-2xx status", { status: response.status });
  return {
    delivered: false,
    retried: false,
    status: response.status,
    error: `HTTP ${response.status}`,
  };
}
