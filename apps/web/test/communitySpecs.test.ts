import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  COMMUNITY_SPECS,
  communitySpecUrl,
  communitySpecVerdictUrl,
  getCommunitySpec,
} from "../lib/communitySpecs";
import { GITHUB_REPO } from "../lib/links";

const COMMUNITY_DIR = path.resolve(
  process.cwd(),
  "../../packages/abi-registry/specs/community",
);

describe("communitySpecs static index (#1466)", () => {
  it("matches every <contractId>.json in packages/abi-registry/specs/community/ exactly", () => {
    const files = fs
      .readdirSync(COMMUNITY_DIR)
      .filter((f) => f.endsWith(".json") && !f.endsWith(".verdict.json"))
      .sort();

    const expected: Record<string, { name: string; network: string }> = {};
    for (const file of files) {
      const id = file.slice(0, -".json".length);
      const parsed = JSON.parse(
        fs.readFileSync(path.join(COMMUNITY_DIR, file), "utf8"),
      ) as { name: string; network: string };
      expected[id] = { name: parsed.name, network: parsed.network };
      expect(
        fs.existsSync(path.join(COMMUNITY_DIR, `${id}.verdict.json`)),
        `Missing .verdict.json for ${id}`,
      ).toBe(true);
    }

    expect(Object.keys(COMMUNITY_SPECS).sort()).toEqual(Object.keys(expected).sort());
    expect(COMMUNITY_SPECS).toEqual(expected);
  });

  it("looks up known community specs safely and builds GitHub URLs from GITHUB_REPO", () => {
    const sampleId = Object.keys(COMMUNITY_SPECS)[0]!;
    const entry = getCommunitySpec(sampleId);
    expect(entry).toEqual(COMMUNITY_SPECS[sampleId]);
    expect(getCommunitySpec("CUNKNOWNCONTRACT")).toBeNull();
    expect(getCommunitySpec("toString")).toBeNull();

    expect(communitySpecUrl(sampleId)).toBe(
      `${GITHUB_REPO}/blob/main/packages/abi-registry/specs/community/${sampleId}.json`,
    );
    expect(communitySpecVerdictUrl(sampleId)).toBe(
      `${GITHUB_REPO}/blob/main/packages/abi-registry/specs/community/${sampleId}.verdict.json`,
    );
  });
});
