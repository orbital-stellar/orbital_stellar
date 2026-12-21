import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

const cliPath = join(dirname(fileURLToPath(import.meta.url)), "../bin/orbital");
const abiRegistryRoot = dirname(
  createRequire(import.meta.url).resolve("@orbital-stellar/abi-registry/package.json"),
);

function orbital(...args: string[]) {
  return spawnSync(process.execPath, [cliPath, ...args], { encoding: "utf8", timeout: 20_000 });
}

describe("orbital command routing", () => {
  it("rejects an unknown command with an error, the help text and a non-zero exit", () => {
    const result = orbital("worker");

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Unknown command: worker");
    expect(result.stderr).toContain("orbital typegen <contractId>");
  });

  it("lists codegen in --help", () => {
    const result = orbital("--help");

    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/orbital codegen\s+Generates TypeScript types/);
  });

  it("still serves typegen --help", () => {
    const result = orbital("typegen", "--help");

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("orbital typegen <contractId>");
    expect(result.stdout).toContain("--rpc-url");
  });
});

describe("orbital codegen", () => {
  beforeAll(() => {
    // bin/orbital-codegen imports abi-registry's dist/ at load time.
    if (!existsSync(join(abiRegistryRoot, "dist", "generate.js"))) {
      throw new Error(
        "@orbital-stellar/abi-registry is not built. Run: pnpm --filter @orbital-stellar/abi-registry build",
      );
    }
  });

  it("passes --help through to orbital-codegen", () => {
    const result = orbital("codegen", "--help");

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      "orbital codegen - Generate TypeScript types from contract specs",
    );
    expect(result.stdout).toContain("--check");
  });

  it("passes the arguments through and exits with orbital-codegen's code", () => {
    const missing = join(abiRegistryRoot, "does-not-exist.config.json");
    const direct = spawnSync(
      process.execPath,
      [join(abiRegistryRoot, "bin", "orbital-codegen"), "--check", "--config", missing],
      { encoding: "utf8", timeout: 20_000 },
    );
    const viaOrbital = orbital("codegen", "--check", "--config", missing);

    expect(direct.status).not.toBe(0);
    expect(viaOrbital.status).toBe(direct.status);
    expect(viaOrbital.stderr).toBe(direct.stderr);
    expect(viaOrbital.stderr).toContain("does-not-exist.config.json");
  });
});
