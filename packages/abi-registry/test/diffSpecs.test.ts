import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { diffSpecs } from "../src/diffSpecs.js";
import type { ContractSpec } from "../src/spec.js";

type Surface = Pick<ContractSpec, "functions" | "events" | "types">;

const base: Surface = {
  functions: [
    {
      name: "deposit",
      params: [
        { name: "user", type: "address" },
        { name: "amount", type: "i128" },
      ],
      returns: { type: "named", name: "Receipt" },
    },
    { name: "status", params: [], returns: { type: "named", name: "Status" } },
  ],
  events: [
    {
      name: "swap",
      topics: [{ name: "user", type: "address" }],
      data: [
        { name: "amount", type: "i128" },
        { name: "fee", type: "i128" },
      ],
    },
  ],
  types: {
    Receipt: { kind: "struct", name: "Receipt", fields: [{ name: "shares", type: "i128" }] },
    Status: {
      kind: "enum",
      name: "Status",
      variants: [
        { name: "Open", discriminant: 0 },
        { name: "Closed", discriminant: 1 },
      ],
    },
    VaultError: {
      kind: "enum",
      name: "VaultError",
      variants: [{ name: "Empty", discriminant: 1 }],
    },
    DataKey: { kind: "union", name: "DataKey", cases: [{ name: "Admin", fields: [] }] },
  },
};

function upgraded(edit: (draft: any) => void): Surface {
  const draft = structuredClone(base);
  edit(draft);
  return draft;
}

describe("diffSpecs", () => {
  it("reports nothing for the same interface", () => {
    expect(diffSpecs(base, structuredClone(base))).toEqual({ impact: "compatible", changes: [] });
  });

  it("ignores documentation and JSON key order", () => {
    const after = upgraded((d) => {
      d.functions[0].doc = "new docs";
      d.functions[0].returns = { name: "Receipt", type: "named" };
      d.types.Receipt.fields[0].doc = "new docs";
    });
    expect(diffSpecs(base, after).changes).toEqual([]);
  });

  it.each<[string, (d: any) => void, string, string]>([
    ["function removed", (d) => d.functions.shift(), "breaking", "function deposit was removed"],
    [
      "argument retyped",
      (d) => (d.functions[0].params[1].type = "u128"),
      "breaking",
      "deposit() takes different arguments",
    ],
    [
      "argument appended",
      (d) => d.functions[0].params.push({ name: "min", type: "i128" }),
      "breaking",
      "deposit() takes different arguments",
    ],
    [
      "argument renamed",
      (d) => (d.functions[0].params[1].name = "assets"),
      "review",
      "deposit() renamed an argument; generated clients pass arguments by name",
    ],
    [
      "return type changed",
      (d) => (d.functions[0].returns = "i128"),
      "breaking",
      "deposit() returns a different type",
    ],
    ["event removed", (d) => d.events.pop(), "breaking", "event swap was removed"],
    [
      "event field renamed",
      (d) => (d.events[0].data[0].name = "amount_in"),
      "breaking",
      'event swap: field "amount" is now "amount_in"',
    ],
    [
      "event field retyped",
      (d) => (d.events[0].data[1].type = "u32"),
      "breaking",
      'event swap: field "fee" changed type',
    ],
    [
      "event field dropped",
      (d) => d.events[0].data.pop(),
      "breaking",
      'event swap: field "fee" was removed',
    ],
    [
      "event fields reordered",
      (d) => d.events[0].data.reverse(),
      "breaking",
      "event swap: its fields were reordered",
    ],
    [
      "event topic added",
      (d) => d.events[0].topics.push({ name: "pool", type: "address" }),
      "breaking",
      "event swap: a topic was added, so existing topic filters stop matching",
    ],
    [
      "event data appended",
      (d) => d.events[0].data.push({ name: "price", type: "i128" }),
      "review",
      "event swap carries new data fields",
    ],
    [
      "used struct gains a field",
      (d) => d.types.Receipt.fields.push({ name: "at", type: "u64" }),
      "breaking",
      "Receipt gained a required field",
    ],
    [
      "used enum gains a variant",
      (d) => d.types.Status.variants.push({ name: "Paused", discriminant: 2 }),
      "review",
      "Status gained a new case",
    ],
    [
      "used enum renumbered",
      (d) => (d.types.Status.variants[1].discriminant = 9),
      "breaking",
      "Status.Closed was removed or changed",
    ],
    [
      "error code renumbered",
      (d) => (d.types.VaultError.variants[0].discriminant = 2),
      "review",
      'VaultError renumbered or removed "Empty"',
    ],
    [
      "storage-only type changed",
      (d) => (d.types.DataKey.cases = []),
      "compatible",
      "DataKey changed, but no function or event uses it",
    ],
    [
      "function added",
      (d) => d.functions.push({ name: "pause", params: [], returns: "void" }),
      "compatible",
      "function pause was added",
    ],
  ])("%s", (_name, edit, impact, detail) => {
    const diff = diffSpecs(base, upgraded(edit));
    expect(diff.impact).toBe(impact);
    expect(diff.changes[0]!.detail).toBe(detail);
  });

  it("lists the most severe change first", () => {
    const after = upgraded((d) => {
      d.functions.push({ name: "pause", params: [], returns: "void" });
      d.types.Status.variants.push({ name: "Paused", discriminant: 2 });
      d.events.pop();
    });
    expect(diffSpecs(base, after).changes.map((c) => c.impact)).toEqual([
      "breaking",
      "review",
      "compatible",
    ]);
  });

  it("follows types nested inside other types", () => {
    const nested = upgraded((d) => {
      d.types.Receipt.fields.push({
        name: "leg",
        type: { type: "vec", item: { type: "named", name: "Leg" } },
      });
      d.types.Leg = { kind: "struct", name: "Leg", fields: [{ name: "a", type: "i128" }] };
    });
    const after = structuredClone(nested) as any;
    after.types.Leg.fields[0].type = "u128";
    expect(diffSpecs(nested, after).impact).toBe("breaking");
  });
});

describe("diffSpecs on real mainnet upgrades", () => {
  const load = (name: string): { before: Surface; after: Surface } =>
    JSON.parse(readFileSync(new URL(`./fixtures/upgrades/${name}.json`, import.meta.url), "utf8"));

  it("calls the Aquarius router upgrade compatible: it only added an error enum", () => {
    const { before, after } = load("aquarius-router-2026-12-21");
    expect(diffSpecs(before, after)).toEqual({
      impact: "compatible",
      changes: [
        {
          path: "types.MathError",
          kind: "added",
          impact: "compatible",
          detail: "type MathError was added",
        },
      ],
    });
  });

  it("calls the Aquarius pool cleanup compatible: it dropped unused storage types", () => {
    const { before, after } = load("aquarius-stableswap-2026-12-22");
    const diff = diffSpecs(before, after);
    expect(diff.impact).toBe("compatible");
    expect(diff.changes.every((c) => c.kind === "removed")).toBe(true);
  });

  it("sees the functions the November Aquarius pool upgrade added", () => {
    const { before, after } = load("aquarius-stableswap-2026-11-24");
    const diff = diffSpecs(before, after);
    expect(diff.changes.map((c) => c.path)).toContain("functions.get_reward_destination");
    expect(diff.impact).not.toBe("breaking");
  });
});
