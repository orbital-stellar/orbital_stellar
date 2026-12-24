import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { CHECK_UPGRADE_EXIT_CODES, runCheckUpgrade } from "../src/cli/checkUpgrade.js";

const wasm = (name: string) => readFileSync(new URL(`./fixtures/${name}.wasm`, import.meta.url));
const EMITTER = wasm("demo-emitter");
const REGISTRY = wasm("registry");
const NO_SPEC = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
const ID = "CBGPM7FULEXM2WO4USIPC6XDJXKFUODU3EFAOVUZTJRAW4EJ2ZUA7PBJ";

const check = (deployed: Buffer, next: Buffer, options = {}) =>
  runCheckUpgrade(
    { contractId: ID, wasmPath: "next.wasm", ...options },
    { readWasm: () => next, fetchWasm: async () => deployed },
  );

describe("runCheckUpgrade", () => {
  it("passes an unchanged interface", async () => {
    const result = await check(EMITTER, EMITTER);
    expect(result.exitCode).toBe(CHECK_UPGRADE_EXIT_CODES.ok);
    expect(result.stdout).toContain("The interface is unchanged.");
  });

  it("blocks a breaking upgrade and says what breaks", async () => {
    const result = await check(EMITTER, REGISTRY);
    expect(result.exitCode).toBe(CHECK_UPGRADE_EXIT_CODES.blocked);
    expect(result.stdout).toMatch(/✗ function \w+ was removed/);
  });

  it("prints machine-readable output", async () => {
    const { stdout } = await check(EMITTER, REGISTRY, { json: true });
    expect(JSON.parse(stdout)).toMatchObject({ contractId: ID, impact: "breaking" });
  });

  it("does not call a contract without a spec compatible", async () => {
    const result = await check(NO_SPEC, EMITTER);
    expect(result.exitCode).toBe(CHECK_UPGRADE_EXIT_CODES.unverifiable);
    expect(result.stdout).toBe("");
  });

  it("reports an RPC failure as an error, not a verdict", async () => {
    const result = await runCheckUpgrade(
      { contractId: ID, wasmPath: "next.wasm" },
      { readWasm: () => EMITTER, fetchWasm: vi.fn().mockRejectedValue(new Error("rpc down")) },
    );
    expect(result).toMatchObject({ exitCode: CHECK_UPGRADE_EXIT_CODES.error, stdout: "" });
    expect(result.stderr).toContain("rpc down");
  });

  it("reads the deployed code from the chosen network", async () => {
    const fetchWasm = vi.fn().mockResolvedValue(EMITTER);
    await runCheckUpgrade(
      { contractId: ID, wasmPath: "next.wasm", network: "mainnet" },
      { readWasm: () => EMITTER, fetchWasm },
    );
    expect(fetchWasm).toHaveBeenCalledWith("https://mainnet.sorobanrpc.com", ID);
  });
});
