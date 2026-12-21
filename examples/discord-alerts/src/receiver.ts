import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { NormalizedEvent } from "@orbital-stellar/pulse-core";
import { verifyWebhook } from "@orbital-stellar/pulse-webhooks";
import { formatDiscordMessage } from "./formatter.js";
import { sendToDiscord, type SendDiscordOptions } from "./discord.js";

export const SIGNATURE_HEADER = "x-orbital-signature";
export const TIMESTAMP_HEADER = "x-orbital-timestamp";
const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB

export interface ReceiverOptions {
  secret: string;
  discordWebhookUrl: string;
  discordOptions?: SendDiscordOptions;
  onEvent?: (event: NormalizedEvent) => void;
  onRejected?: (reason: string) => void;
}

function sendJson(res: ServerResponse, statusCode: number, body: Record<string, unknown>): void {
  const encoded = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(encoded),
  });
  res.end(encoded);
}

function getHeaderString(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

function readRawBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    req.on("data", (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        reject(new Error("payload_too_large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * Creates the local `/hooks/stellar` HTTP receiver.
 *
 * Follows the verify-then-handle pattern:
 * 1. Reads the exact raw UTF-8 body before parsing.
 * 2. Verifies `x-orbital-signature` and `x-orbital-timestamp` with `verifyWebhook`.
 * 3. Rejects missing or invalid signatures with 401 and never calls Discord.
 * 4. Formats and forwards verified events to Discord.
 */
export function createReceiverServer(options: ReceiverOptions): Server {
  return createServer(async (req, res) => {
    const pathname = (req.url ?? "/").split("?")[0];

    if (pathname === "/healthz") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: "method_not_allowed" });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (pathname !== "/hooks/stellar") {
      sendJson(res, 404, { error: "not_found" });
      return;
    }

    if (req.method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed" });
      return;
    }

    const signature = getHeaderString(req, SIGNATURE_HEADER);
    const timestamp = getHeaderString(req, TIMESTAMP_HEADER);
    if (!signature || !timestamp) {
      options.onRejected?.("missing signature headers");
      sendJson(res, 401, { error: "missing_signature" });
      return;
    }

    let rawBody: string;
    try {
      rawBody = await readRawBody(req);
    } catch (err) {
      if (err instanceof Error && err.message === "payload_too_large") {
        sendJson(res, 413, { error: "payload_too_large" });
        return;
      }
      sendJson(res, 400, { error: "invalid_body" });
      return;
    }

    const event = verifyWebhook(rawBody, signature, options.secret, timestamp);
    if (!event) {
      options.onRejected?.("signature verification failed");
      sendJson(res, 401, { error: "invalid_signature" });
      return;
    }

    options.onEvent?.(event);
    const payload = formatDiscordMessage(event);
    await sendToDiscord(options.discordWebhookUrl, payload, options.discordOptions);

    sendJson(res, 202, { received: event.type });
  });
}
