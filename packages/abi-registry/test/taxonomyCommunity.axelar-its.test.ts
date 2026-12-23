import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  SEP41_TAXONOMY,
  TaxonomyResolver,
  projectTaxonomyParameters,
  resolvableTopicFromXdr,
  validateTaxonomyEntry,
} from "../src/index.js";
import type { TaxonomyEntry } from "../src/taxonomy.js";

const ITS = "CBDBMIOFHGWUFRYH3D3STI2DHBOWGDDBCRKQEUB4RGQEBVG74SEED6C6";
const entries = JSON.parse(
  readFileSync(new URL("../taxonomy/community/axelar-its.json", import.meta.url), "utf-8"),
) as TaxonomyEntry[];
const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);

// Real mainnet events captured with getEvents on 2026-12-23.
const CAPTURED = [
  // tx 058085f5f7b9b28d791d3cec3f9ce4a807e190511c192d3650b6fc640e7581c4
  {
    name: "bridge.transfer.sent",
    chain: "solana",
    topics: [
      "AAAADwAAABhpbnRlcmNoYWluX3RyYW5zZmVyX3NlbnQ=",
      "AAAADQAAACCR4QTYZIPwVjXg27OpAWZ34Ap1BFcuoYkMpHjrh1C8/g==",
      "AAAAEgAAAAAAAAAAGLBEj0LHS1tOWGp++DAUQ42STUz7r3BYVx1uLFgjSKE=",
      "AAAADgAAAAZzb2xhbmEAAA==",
      "AAAADQAAACCLrkGXjK8L0RfNJ8Dmt2AO0oBTsoIgR2kYXqNHKdIKVQ==",
      "AAAACgAAAAAAAAAAAAAAc3uGCrA=",
    ],
    data: "AAAAEAAAAAEAAAABAAAAAQ==",
  },
  // tx 45ca92aa242fccb325aa6204cd3dfe08cad1e880e336f07c1d88bf439f38d70f
  {
    name: "bridge.transfer.sent",
    chain: "xrpl",
    topics: [
      "AAAADwAAABhpbnRlcmNoYWluX3RyYW5zZmVyX3NlbnQ=",
      "AAAADQAAACCR4QTYZIPwVjXg27OpAWZ34Ap1BFcuoYkMpHjrh1C8/g==",
      "AAAAEgAAAAAAAAAAGvvE3iBCvZCFGH6fy1tdcu6jRAT0gXnYIJ2+QXzt6ao=",
      "AAAADgAAAAR4cnBs",
      "AAAADQAAACJyTTNmQmZOZTg0b3Z5MURqc29WNjZ4RVhtYWFidjJvb0o4AAA=",
      "AAAACgAAAAAAAAAAAAAAG//DSz4=",
    ],
    data: "AAAAEAAAAAEAAAABAAAAAQ==",
  },
  // tx 5fdd646315c2dc1672a6e460db42749299424776090146fa21dac6fea7ee4146
  {
    name: "bridge.transfer.received",
    chain: "xrpl",
    topics: [
      "AAAADwAAABxpbnRlcmNoYWluX3RyYW5zZmVyX3JlY2VpdmVk",
      "AAAADgAAAAR4cnBs",
      "AAAADQAAACCR4QTYZIPwVjXg27OpAWZ34Ap1BFcuoYkMpHjrh1C8/g==",
      "AAAADQAAACJyTTNmQmZOZTg0b3Z5MURqc29WNjZ4RVhtYWFidjJvb0o4AAA=",
      "AAAAEgAAAAAAAAAAGvvE3iBCvZCFGH6fy1tdcu6jRAT0gXnYIJ2+QXzt6ao=",
      "AAAACgAAAAAAAAAAAAAAC4fIn74=",
    ],
    data: "AAAAEAAAAAEAAAABAAAAAQ==",
  },
  // tx 1dac65f11c900f0e5968c3067414b883977075b41b68f04cedcf3d4caf277076
  {
    name: "bridge.transfer.received",
    chain: "solana",
    topics: [
      "AAAADwAAABxpbnRlcmNoYWluX3RyYW5zZmVyX3JlY2VpdmVk",
      "AAAADgAAAAZzb2xhbmEAAA==",
      "AAAADQAAACCR4QTYZIPwVjXg27OpAWZ34Ap1BFcuoYkMpHjrh1C8/g==",
      "AAAADQAAACC+iAbhA42+fQnAzZwW05DQQ+sz4vQfmRHbne7wakzD6g==",
      "AAAAEgAAAAAAAAAA6O+1/OSn6rZerr85CpLUF3QJTcPPDJio3qeSerA5RWU=",
      "AAAACgAAAAAAAAAAAAABR1whbAA=",
    ],
    data: "AAAAEAAAAAEAAAABAAAAAQ==",
  },
];

describe("taxonomy/community/axelar-its.json", () => {
  it("has only valid entries", () => {
    for (const entry of entries) expect(validateTaxonomyEntry(entry)).toEqual({ valid: true });
  });

  it.each(CAPTURED)("resolves a real $name event for $chain", (event) => {
    const match = resolver.resolve({
      contractId: ITS,
      topics: event.topics.map(resolvableTopicFromXdr),
      dataShape: "vec",
    });
    expect(match?.name).toBe(event.name);

    const entry = entries.find((e) => e.id === match?.entryId)!;
    const projected = projectTaxonomyParameters(entry, event);
    expect(projected).toMatchObject({
      values: { remote_chain: event.chain, account: expect.stringMatching(/^[CG][A-Z2-7]{55}$/) },
    });
  });
});
