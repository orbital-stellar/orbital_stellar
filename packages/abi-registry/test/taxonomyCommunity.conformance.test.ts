/**
 * Checks the community taxonomy files as a set (#1507): no collisions, evidence
 * on every entry, and never the broad `interface` scope.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { StrKey } from "@stellar/stellar-sdk";
import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { validateTaxonomyEntry, type TaxonomyEntry } from "../src/taxonomy.js";
import { TaxonomyResolver } from "../src/taxonomyResolver.js";
import { SEP41_TAXONOMY } from "../src/wellKnownTaxonomy.js";

const DIR = fileURLToPath(new URL("../taxonomy/community/", import.meta.url));
const SCHEMA = fileURLToPath(new URL("../schema/taxonomy.schema.json", import.meta.url));
const TX_LINK = "https://stellar.expert/explorer/public/tx/";

const ajv = new Ajv2020({ allErrors: true });
ajv.addFormat("date-time", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/);
const matchesSchema = ajv.compile(JSON.parse(readFileSync(SCHEMA, "utf-8")));

// No mainnet transaction emitting these has been captured yet. Cite one in the
// entry and drop it from this list; do not add new entries here lightly.
const NOT_YET_OBSERVED = new Set(["slender-repay", "slender-liquidation"]);

/** Every rule an entry breaks, each message naming the file and entry id. */
function problemsIn(file: string, entry: TaxonomyEntry): string[] {
  const where = `${file} ${entry.id}:`;
  const problems: string[] = [];
  const valid = validateTaxonomyEntry(entry);
  if (!valid.valid) problems.push(...valid.errors.map((e) => `${where} ${e}`));
  if (!matchesSchema(entry)) problems.push(`${where} ${ajv.errorsText(matchesSchema.errors)}`);

  const prefix = `${file.split(/[-.]/)[0]}-`;
  if (!entry.id?.startsWith(prefix)) problems.push(`${where} id must start with "${prefix}"`);

  const scope = entry.scope;
  if (scope?.kind !== "contract" && scope?.kind !== "wasmHash") {
    problems.push(`${where} scope must be contract or wasmHash`);
  }
  if (scope?.kind === "contract") {
    for (const id of scope.contractIds) {
      if (!StrKey.isValidContract(id)) problems.push(`${where} invalid contract ID ${id}`);
    }
  }

  const sources = entry.provenance?.sources ?? [];
  if (!NOT_YET_OBSERVED.has(entry.id) && !sources.some((s) => s.startsWith(TX_LINK))) {
    problems.push(`${where} needs a stellar.expert transaction link`);
  }
  if (!sources.some((s) => !s.startsWith(TX_LINK))) {
    problems.push(`${where} needs a source or docs link`);
  }
  return problems;
}

const files = existsSync(DIR)
  ? readdirSync(DIR)
      .filter((f) => f.endsWith(".json") && !f.endsWith(".verdict.json"))
      .sort()
  : [];
const loaded = files.map((file) => ({
  file,
  entries: JSON.parse(readFileSync(`${DIR}${file}`, "utf-8")) as TaxonomyEntry[],
}));

describe("taxonomy/community conformance", () => {
  it("has a readable set of files (none is fine)", () => {
    expect(loaded.every((f) => Array.isArray(f.entries) && f.entries.length > 0)).toBe(true);
  });

  it("every entry follows the community rules", () => {
    expect(loaded.flatMap((f) => f.entries.flatMap((e) => problemsIn(f.file, e)))).toEqual([]);
  });

  it("has unique ids across files", () => {
    const ids = loaded.flatMap((f) => f.entries.map((e) => `${e.id}`));
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });

  it("loads together with SEP41_TAXONOMY", () => {
    const all = loaded.flatMap((f) => f.entries);
    expect(() => new TaxonomyResolver([...SEP41_TAXONOMY, ...all])).not.toThrow();
  });

  const good: TaxonomyEntry = {
    id: "demo-swap",
    version: "1.0.0",
    name: "swap.executed",
    match: { topics: [{ kind: "symbol", symbol: "swap" }] },
    scope: {
      kind: "contract",
      contractIds: ["CAS3FL6TLZKDGGSISDBWGGPXT3NRR4DYTZD7YOD3HMYO6LTJUVGRVEAM"],
    },
    provenance: {
      submittedBy: "@octocat",
      submittedAt: "2026-09-06T00:00:00Z",
      sources: [`${TX_LINK}${"a".repeat(64)}`, "https://example.org/docs"],
    },
  };
  const withSources = (sources: string[]) => ({
    ...good,
    provenance: { ...good.provenance, sources },
  });

  it.each([
    ["the validator", { ...good, version: "one" }],
    ["the JSON schema", { ...good, extra: true }],
    ["id must start with", { ...good, id: "other-swap" }],
    ["scope must be", { ...good, scope: { kind: "interface", interface: "SEP-41" } }],
    [
      "invalid contract ID",
      { ...good, scope: { kind: "contract", contractIds: ["C".repeat(56)] } },
    ],
    ["transaction link", withSources(["https://example.org/docs"])],
    ["source or docs link", withSources([`${TX_LINK}${"a".repeat(64)}`])],
  ])("rejects a bad entry: %s", (rule, entry) => {
    const problems = problemsIn("demo.json", entry as TaxonomyEntry);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.every((p) => p.startsWith("demo.json "))).toBe(true);
    if (!rule.startsWith("the ")) expect(problems.join("\n")).toContain(rule);
  });

  it("accepts the baseline entry the negative cases are built from", () => {
    expect(problemsIn("demo.json", good)).toEqual([]);
  });
});
