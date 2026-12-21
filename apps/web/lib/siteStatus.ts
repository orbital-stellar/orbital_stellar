import "server-only";

import { getDemoEmitterConfig } from "@/lib/fireDemoEvent";
import { getCachedLedgerSequence } from "@/lib/hostedRegistryApi";
import { getUpstashRedis } from "@/lib/upstashRedis";

export type ServiceState = "ok" | "degraded" | "off";

export type ServiceStatus = {
  id: string;
  name: string;
  state: ServiceState;
  /** One line, safe to show publicly. Never contains a secret value. */
  reason?: string;
};

type CheckResult = Pick<ServiceStatus, "state" | "reason">;

/** An RPC endpoint that accepts the connection but never answers must not hang the page. */
const RPC_TIMEOUT_MS = 5_000;

const MAX_REASON_LENGTH = 200;

/**
 * Every setting whose value could surface in an upstream error message. RPC
 * URLs count: private endpoints carry their API key in the path or hostname.
 */
const SENSITIVE_ENV_VARS = [
  "DEMO_EMITTER_SECRET",
  "UPSTASH_REDIS_REST_TOKEN",
  "UPSTASH_REDIS_REST_URL",
  "ORBITAL_REGISTRY_TESTNET_RPC_URL",
  "DEMO_EMITTER_RPC_URL",
] as const;

function sensitiveValues(): string[] {
  const values: string[] = [];
  for (const name of SENSITIVE_ENV_VARS) {
    const value = process.env[name]?.trim();
    if (!value) continue;
    values.push(value);
    // Network errors such as "getaddrinfo ENOTFOUND <host>" quote only the host.
    if (URL.canParse(value)) {
      const { hostname } = new URL(value);
      if (hostname) values.push(hostname);
    }
  }
  // Longest first, so a URL is removed whole before its hostname is.
  return values.sort((a, b) => b.length - a.length);
}

/** Reduces an error message to one line that is safe to publish. */
function publicReason(message: string): string {
  let text = message;
  for (const value of sensitiveValues()) {
    text = text.replaceAll(value, "[redacted]");
  }
  text = text
    .replace(/\bhttps?:\/\/\S+/gi, "[url]")
    .replace(/\bS[A-Z2-7]{55}\b/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "The check failed without an error message.";
  return text.length > MAX_REASON_LENGTH ? `${text.slice(0, MAX_REASON_LENGTH - 1)}…` : text;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Soroban RPC did not respond within ${ms / 1000}s.`)),
      ms,
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function checkRegistryApi(): Promise<CheckResult> {
  // A `stale` value is normal cache operation, not degradation - the same
  // reading /api/v1/registry/health applies.
  await withTimeout(getCachedLedgerSequence(), RPC_TIMEOUT_MS);
  return { state: "ok" };
}

function checkDemoEmitter(): CheckResult {
  const { status, reason } = getDemoEmitterConfig();
  if (status === "ok") return { state: "ok" };
  return {
    state: status === "unconfigured" ? "off" : "degraded",
    reason: reason && publicReason(reason),
  };
}

function checkRateLimitStore(): CheckResult {
  if (getUpstashRedis()) return { state: "ok" };
  return {
    state: "off",
    reason: "UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must both be set.",
  };
}

function checkNetwork(): CheckResult {
  const network = process.env.NEXT_PUBLIC_NETWORK;
  // Unset is not "off": LiveDemo falls back to testnet and keeps working.
  if (network === undefined) {
    return { state: "ok", reason: "Testnet (default, NEXT_PUBLIC_NETWORK is not set)." };
  }
  if (network === "testnet") return { state: "ok", reason: "Testnet." };
  if (network === "mainnet") return { state: "ok", reason: "Mainnet." };
  return { state: "degraded", reason: 'NEXT_PUBLIC_NETWORK must be "testnet" or "mainnet".' };
}

async function runCheck(
  id: string,
  name: string,
  check: () => CheckResult | Promise<CheckResult>,
): Promise<ServiceStatus> {
  try {
    return { id, name, ...(await check()) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { id, name, state: "degraded", reason: publicReason(message) };
  }
}

/**
 * State of each hosted service, for `/status`. Never throws: a failing check
 * is reported as `degraded`. Makes at most one RPC call, through the ledger
 * cache shared with /api/v1/registry/health.
 */
export async function getSiteStatus(): Promise<ServiceStatus[]> {
  return Promise.all([
    runCheck("registry-api", "Hosted registry read API", checkRegistryApi),
    runCheck("demo-emitter", '"Fire test event" demo', checkDemoEmitter),
    runCheck("rate-limit-store", "Shared rate-limit store", checkRateLimitStore),
    runCheck("network", "Demo network", checkNetwork),
  ]);
}
