import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE_SDK_VERSION } from "@/lib/siteVersion";

const HERE = dirname(fileURLToPath(import.meta.url));
const PULSE_CORE_PKG = JSON.parse(
  readFileSync(resolve(HERE, "../../../packages/pulse-core/package.json"), "utf-8"),
) as { version: string };

describe("siteVersion (#1462)", () => {
  it("matches packages/pulse-core/package.json version and semver format", () => {
    expect(SITE_SDK_VERSION).toBe(PULSE_CORE_PKG.version);
    expect(SITE_SDK_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
