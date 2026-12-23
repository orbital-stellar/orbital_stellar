import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
// @ts-expect-error plain JS script without types
import { verify } from "../scripts/verify.mjs";

const env = { CONTRACT_ID: "C", SCHEMA_PATH: "s.json", NETWORK: "mainnet", RPC_URL: "https://r" };

describe("workflow template", () => {
  it("parses and has the expected steps", () => {
    const file = new URL("../workflow/verify-schema.yml", import.meta.url);
    const workflow = parse(readFileSync(file, "utf-8"));
    const names = workflow.jobs.verify.steps.map((s: { name?: string }) => s.name).filter(Boolean);
    expect(names).toEqual(["Install the verifier", "Verify the schema", "Upload the verdict"]);
  });
});

describe("verify.mjs", () => {
  it.each([
    [0, "match"],
    [1, "mismatch"],
    [2, "unverifiable"],
    [3, "error"],
  ])("maps exit code %i to %s", (status, word) => {
    const write = vi.fn();
    const result = verify(env, () => ({ status, stdout: "{}", stderr: "" }), write);
    expect(result.code).toBe(status);
    expect(result.message.startsWith(`${word}:`)).toBe(true);
    expect(write).toHaveBeenCalledWith("verdict.json", "{}");
  });

  it("names missing settings without spawning", () => {
    const spawn = vi.fn();
    expect(verify({}, spawn).message).toContain("CONTRACT_ID");
    expect(spawn).not.toHaveBeenCalled();
  });
});
