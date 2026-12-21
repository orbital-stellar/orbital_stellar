import { existsSync, readFileSync } from "node:fs";
import { isAccountAddress, type AccountAddress, type Network } from "@orbital-stellar/pulse-core";

export interface DiscordAlertsConfig {
  addresses: AccountAddress[];
  network: Network;
  webhookSecret: string;
  discordWebhookUrl: string;
  port: number;
  cursorFile: string;
}

export class ConfigValidationError extends Error {
  readonly variable: string;

  constructor(variable: string, message: string) {
    super(`Invalid ${variable}: ${message}`);
    this.name = "ConfigValidationError";
    this.variable = variable;
  }
}

/**
 * Loads key=value pairs from a local `.env` file into `target` without
 * overwriting variables already present in the environment.
 */
export function loadDotEnv(filePath = ".env", target: NodeJS.ProcessEnv = process.env): void {
  if (!existsSync(filePath)) return;
  const content = readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (target[key] === undefined) {
      target[key] = value;
    }
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): DiscordAlertsConfig {
  const rawAddresses = (env.STELLAR_ADDRESSES ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (rawAddresses.length === 0) {
    throw new ConfigValidationError(
      "STELLAR_ADDRESSES",
      "must contain at least one comma-separated Stellar G-address.",
    );
  }

  const addresses: AccountAddress[] = [];
  for (const addr of rawAddresses) {
    if (!isAccountAddress(addr)) {
      throw new ConfigValidationError(
        "STELLAR_ADDRESSES",
        `"${addr}" is not a valid Stellar Ed25519 public key (G-address).`,
      );
    }
    addresses.push(addr);
  }

  const rawNetwork = (env.STELLAR_NETWORK ?? "testnet").trim();
  if (rawNetwork !== "testnet" && rawNetwork !== "mainnet") {
    throw new ConfigValidationError(
      "STELLAR_NETWORK",
      `expected "testnet" or "mainnet", received "${rawNetwork}".`,
    );
  }
  const network: Network = rawNetwork;

  const webhookSecret = (env.WEBHOOK_SECRET ?? "").trim();
  if (webhookSecret.length === 0) {
    throw new ConfigValidationError(
      "WEBHOOK_SECRET",
      "must be a non-empty secret string.",
    );
  }

  const discordWebhookUrl = (env.DISCORD_WEBHOOK_URL ?? "").trim();
  if (discordWebhookUrl.length === 0) {
    throw new ConfigValidationError(
      "DISCORD_WEBHOOK_URL",
      "must be a valid https:// Discord webhook URL.",
    );
  }
  let parsedDiscordUrl: URL;
  try {
    parsedDiscordUrl = new URL(discordWebhookUrl);
  } catch {
    throw new ConfigValidationError(
      "DISCORD_WEBHOOK_URL",
      `"${discordWebhookUrl}" is not a valid URL.`,
    );
  }
  if (parsedDiscordUrl.protocol !== "https:" || !parsedDiscordUrl.hostname) {
    throw new ConfigValidationError(
      "DISCORD_WEBHOOK_URL",
      `must use the https:// scheme, received "${parsedDiscordUrl.protocol}".`,
    );
  }

  const rawPort = (env.PORT ?? "3000").trim();
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigValidationError(
      "PORT",
      `expected an integer between 1 and 65535, received "${rawPort}".`,
    );
  }

  return {
    addresses,
    network,
    webhookSecret,
    discordWebhookUrl: parsedDiscordUrl.toString(),
    port,
    cursorFile: env.CURSOR_FILE?.trim() || ".orbital-cursor.json",
  };
}
