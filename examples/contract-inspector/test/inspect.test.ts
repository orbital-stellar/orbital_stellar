import { readFileSync } from "node:fs";
import { NoEmbeddedSpecError, type ContractSpec } from "@orbital-stellar/abi-registry";
import { describe, expect, it } from "vitest";
import { run, type Sources } from "../src/inspect.js";

const ID = "CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV";
const spec = JSON.parse(
  readFileSync(new URL("./fixtures/message-transmitter.json", import.meta.url), "utf-8"),
) as ContractSpec;

async function call(argv: string[], sources: Partial<Sources>) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(
    argv,
    { registry: async () => null, wasm: async () => spec, ...sources },
    (l) => out.push(l),
    (l) => err.push(l),
  );
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("contract-inspector", () => {
  it("renders functions and events, naming the source", async () => {
    const { code, out } = await call([ID], {});
    expect(code).toBe(0);
    expect(out).toContain("(from wasm)");
    expect(out).toContain(`  ${spec.functions[0]!.name}(`);
    expect(out).toContain(`  ${spec.events[0]!.name}  topics[`);
  });

  it("prints only JSON with --json, preferring the registry", async () => {
    const { out } = await call([ID, "--json"], { registry: async () => spec });
    expect(JSON.parse(out)).toMatchObject({ source: "registry", spec: { contractId: ID } });
  });

  it("exits 1 on a bad ID without touching the network", async () => {
    const fail = async (): Promise<never> => {
      throw new Error("network used");
    };
    const { code, err } = await call(["nope"], { registry: fail, wasm: fail });
    expect(code).toBe(1);
    expect(err).toContain("usage:");
  });

  it("exits 2 when the contract has no spec", async () => {
    const { code, err } = await call([ID], {
      wasm: async () => {
        throw Object.create(NoEmbeddedSpecError.prototype) as Error;
      },
    });
    expect(code).toBe(2);
    expect(err).toContain("no embedded spec");
  });
});
