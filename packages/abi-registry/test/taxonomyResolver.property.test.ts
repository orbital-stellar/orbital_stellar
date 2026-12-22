/**
 * Property-based tests for the taxonomy resolver and the collision policy
 * (#1508). `taxonomyResolver.test.ts` and `taxonomy.test.ts` pin the same rules
 * with fixed examples; these hold them over generated entries and events.
 *
 * The vocabularies below are deliberately tiny. Overlap is where the rules
 * bite, and unconstrained strings would almost never produce two entries that
 * cover the same event.
 */
import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import {
  AmbiguousTaxonomyError,
  TaxonomyResolver,
  type ResolvableEvent,
  type ResolvableTopic,
  type TaxonomyResolution,
} from "../src/taxonomyResolver.js";
import {
  findTaxonomyConflicts,
  validateTaxonomyEntry,
  type TaxonomyConflict,
  type TaxonomyEntry,
  type TaxonomyMatch,
  type TaxonomyNetwork,
  type TaxonomyScope,
  type TopicMatcher,
} from "../src/taxonomy.js";
import type { PrimitiveType } from "../src/spec.js";

const RUN = { seed: 1508, numRuns: 500 } as const;

const CONTRACTS = [`C${"A".repeat(55)}`, `C${"B".repeat(55)}`] as const;
const WASM_HASHES = ["a".repeat(64), "b".repeat(64)] as const;
const INTERFACES = ["SEP-41", "SEP-50"] as const;
const NETWORKS: ReadonlyArray<TaxonomyNetwork> = ["mainnet", "testnet", "futurenet"];
const SYMBOLS = ["transfer", "mint", "swap"] as const;
const NAMES = ["payment.sent", "swap.executed", "loan.position.liquidated"] as const;
const DATA_SHAPES = ["void", "scalar", "map", "vec"] as const;
const TYPES: ReadonlyArray<PrimitiveType> = [
  "bool",
  "u32",
  "i32",
  "u64",
  "i64",
  "u128",
  "i128",
  "u256",
  "i256",
  "bytes",
  "string",
  "symbol",
  "address",
  "void",
  "error",
  "val",
];

// ── Generators ────────────────────────────────────────────────────────────────

const symbolArb = fc.constantFrom(...SYMBOLS);
/** Weighted towards two types so that typed slots regularly line up. */
const typeArb = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom<PrimitiveType>("address", "i128") },
  { weight: 1, arbitrary: fc.constantFrom(...TYPES) },
);

const symbolMatcherArb: fc.Arbitrary<TopicMatcher> = symbolArb.map((symbol) => ({
  kind: "symbol",
  symbol,
}));
const anyMatcherArb: fc.Arbitrary<TopicMatcher> = fc.oneof(
  fc.constant<TopicMatcher>({ kind: "any" }),
  typeArb.map((type): TopicMatcher => ({ kind: "any", type })),
);
const matcherArb = fc.oneof(symbolMatcherArb, anyMatcherArb);

function matchArb(slot0: fc.Arbitrary<TopicMatcher>): fc.Arbitrary<TaxonomyMatch> {
  return fc
    .record(
      {
        first: slot0,
        rest: fc.array(matcherArb, { maxLength: 2 }),
        trailingTopics: fc.constantFrom("forbidden" as const, "allowed" as const),
        dataShape: fc.constantFrom(...DATA_SHAPES),
      },
      { requiredKeys: ["first", "rest"] },
    )
    .map(({ first, rest, ...constraints }) => ({ topics: [first, ...rest], ...constraints }));
}

/** Slot 0 is conventionally the event-name symbol, but the format allows `any` there. */
const anyMatchArb = matchArb(
  fc.oneof({ weight: 4, arbitrary: symbolMatcherArb }, { weight: 1, arbitrary: anyMatcherArb }),
);

const networksArb = fc.uniqueArray(fc.constantFrom(...NETWORKS), { minLength: 1 });

const contractScopeArb: fc.Arbitrary<TaxonomyScope> = fc.record(
  {
    kind: fc.constant("contract" as const),
    contractIds: fc.uniqueArray(fc.constantFrom(...CONTRACTS), { minLength: 1 }),
    networks: networksArb,
  },
  { requiredKeys: ["kind", "contractIds"] },
);
const wasmScopeArb: fc.Arbitrary<TaxonomyScope> = fc.record(
  {
    kind: fc.constant("wasmHash" as const),
    wasmHashes: fc.uniqueArray(fc.constantFrom(...WASM_HASHES), { minLength: 1 }),
    networks: networksArb,
  },
  { requiredKeys: ["kind", "wasmHashes"] },
);
const interfaceScopeArb: fc.Arbitrary<TaxonomyScope> = fc.record(
  {
    kind: fc.constant("interface" as const),
    interface: fc.constantFrom(...INTERFACES),
    networks: networksArb,
  },
  { requiredKeys: ["kind", "interface"] },
);
const scopeArb = fc.oneof(contractScopeArb, wasmScopeArb, interfaceScopeArb);

function entryArb(
  id: string,
  over: {
    readonly match?: fc.Arbitrary<TaxonomyMatch>;
    readonly scope?: fc.Arbitrary<TaxonomyScope>;
    readonly name?: string;
  } = {},
): fc.Arbitrary<TaxonomyEntry> {
  return fc.record(
    {
      id: fc.constant(id),
      version: fc.tuple(fc.nat(9), fc.nat(9), fc.nat(9)).map((v) => v.join(".")),
      name: over.name === undefined ? fc.constantFrom(...NAMES) : fc.constant(over.name),
      match: over.match ?? anyMatchArb,
      scope: over.scope ?? scopeArb,
      provenance: fc.constant({
        submittedBy: "@octocat",
        submittedAt: "2026-09-06T00:00:00Z",
        sources: ["https://example.org/docs"],
      }),
      deprecated: fc.boolean(),
    },
    { requiredKeys: ["id", "version", "name", "match", "scope", "provenance"] },
  );
}

/** Drops any entry the resolver would refuse to load next to the ones before it. */
function loadable(entries: ReadonlyArray<TaxonomyEntry>): TaxonomyEntry[] {
  const kept: TaxonomyEntry[] = [];
  for (const candidate of entries) {
    const conflicts = findTaxonomyConflicts([...kept, candidate]);
    if (conflicts.every((c) => c.kind === "duplicate-mapping")) kept.push(candidate);
  }
  return kept;
}

/** Up to six entries with distinct ids, some superseding others. */
function entrySetArb(
  over: { readonly match?: fc.Arbitrary<TaxonomyMatch>; readonly distinctNames?: boolean } = {},
): fc.Arbitrary<TaxonomyEntry[]> {
  const ids = ["e0", "e1", "e2", "e3", "e4", "e5"];
  return fc
    .tuple(
      ...ids.map((id) =>
        fc.record({
          entry: entryArb(id, {
            match: over.match,
            name: over.distinctNames ? `swap.${id}` : undefined,
          }),
          supersedes: fc.option(fc.constantFrom(...ids.filter((other) => other !== id)), {
            nil: undefined,
            freq: 3,
          }),
        }),
      ),
    )
    .chain((drafts) =>
      fc.subarray(
        drafts.map(({ entry, supersedes }) =>
          supersedes === undefined ? entry : { ...entry, supersedes: [supersedes] },
        ),
        { minLength: 1 },
      ),
    );
}

const topicArb: fc.Arbitrary<ResolvableTopic> = fc.oneof(
  symbolArb.map((symbol): ResolvableTopic => ({ kind: "symbol", symbol })),
  typeArb.map((type): ResolvableTopic => ({ kind: "value", type })),
  fc.constant<ResolvableTopic>({ kind: "value" }),
);

/** An event with no relation to any entry. */
const eventArb: fc.Arbitrary<ResolvableEvent> = fc.record(
  {
    contractId: fc.constantFrom(...CONTRACTS),
    topics: fc.array(topicArb, { maxLength: 4 }),
    dataShape: fc.constantFrom(...DATA_SHAPES),
    network: fc.constantFrom(...NETWORKS),
    wasmHash: fc.constantFrom(...WASM_HASHES),
    interfaces: fc.subarray([...INTERFACES]),
  },
  { requiredKeys: ["contractId", "topics"] },
);

/** A topic that satisfies `matcher`. */
function topicFor(matcher: TopicMatcher): fc.Arbitrary<ResolvableTopic> {
  if (matcher.kind === "symbol") {
    return fc.constant({ kind: "symbol", symbol: matcher.symbol });
  }
  if (matcher.type === undefined) return topicArb;
  return fc.constant({ kind: "value", type: matcher.type });
}

/** An event `entry` covers, on a contract that also has every other known trait. */
function eventFor(entry: TaxonomyEntry): fc.Arbitrary<ResolvableEvent> {
  const { match, scope } = entry;
  return fc.record({
    contractId: fc.constantFrom(...(scope.kind === "contract" ? scope.contractIds : CONTRACTS)),
    topics: fc.tuple(...match.topics.map(topicFor)),
    dataShape: match.dataShape ? fc.constant(match.dataShape) : fc.constantFrom(...DATA_SHAPES),
    network: fc.constantFrom(...(scope.networks ?? NETWORKS)),
    wasmHash: fc.constantFrom(...(scope.kind === "wasmHash" ? scope.wasmHashes : WASM_HASHES)),
    interfaces: fc.constant([...INTERFACES]),
  });
}

/** Mostly events some entry covers, so that `null` is not the usual answer. */
function eventAgainst(entries: ReadonlyArray<TaxonomyEntry>): fc.Arbitrary<ResolvableEvent> {
  return fc.oneof(
    { weight: 4, arbitrary: fc.constantFrom(...entries).chain(eventFor) },
    { weight: 1, arbitrary: eventArb },
  );
}

function shuffled<T>(items: ReadonlyArray<T>): fc.Arbitrary<T[]> {
  return fc.shuffledSubarray([...items], { minLength: items.length, maxLength: items.length });
}

// ── Observations ──────────────────────────────────────────────────────────────

/**
 * What `resolve()` did, including a refusal to choose. The ids and names on the
 * error are a set reported as an array, so they are sorted before comparison.
 */
function outcome(
  entries: ReadonlyArray<TaxonomyEntry>,
  event: ResolvableEvent,
): TaxonomyResolution | null | { ambiguous: string[]; names: string[] } {
  try {
    return new TaxonomyResolver(entries).resolve(event);
  } catch (error) {
    if (!(error instanceof AmbiguousTaxonomyError)) throw error;
    return { ambiguous: [...error.entryIds].sort(), names: [...error.names].sort() };
  }
}

/** {@link outcome} without the fields that say which of several agreeing entries answered. */
function meaning(entries: ReadonlyArray<TaxonomyEntry>, event: ResolvableEvent): unknown {
  const result = outcome(entries, event);
  if (result === null || "ambiguous" in result) return result;
  return { name: result.name, scope: result.scope, deprecated: result.deprecated };
}

/**
 * Conflicts as an order-free set. A conflict is between a pair, so which entry
 * comes first in `entryIds` (and in the prose of `detail`) carries no meaning.
 */
function conflictSet(conflicts: ReadonlyArray<TaxonomyConflict>): string[] {
  return conflicts.map((c) => `${c.kind}:${[...c.entryIds].sort().join("+")}`).sort();
}

// ── Properties ────────────────────────────────────────────────────────────────

describe("taxonomy generators", () => {
  it("only produce entries the validator accepts", () => {
    fc.assert(
      fc.property(entrySetArb(), (entries) => {
        for (const entry of entries) {
          expect(validateTaxonomyEntry(entry)).toEqual({ valid: true });
        }
      }),
      RUN,
    );
  });

  it("produce events that the targeted entry covers", () => {
    fc.assert(
      fc.property(
        entryArb("only").chain((entry) => fc.tuple(fc.constant(entry), eventFor(entry))),
        ([entry, event]) => {
          expect(outcome([entry], event)).toMatchObject({ entryId: "only", name: entry.name });
        },
      ),
      RUN,
    );
  });
});

describe("TaxonomyResolver - properties", () => {
  it("no guessing: a slot-0 symbol no entry names resolves to null", () => {
    // Slot 0 is a symbol matcher in every entry here. An entry that opens with
    // `any` has asked to match every event name, so it is not a guess.
    const setArb = entrySetArb({ match: matchArb(symbolMatcherArb) }).map(loadable);
    const foreignSymbolArb = fc
      .stringMatching(/^[a-zA-Z_][a-zA-Z0-9_]{0,31}$/)
      .filter((s) => !SYMBOLS.some((known) => known === s));

    fc.assert(
      fc.property(
        setArb.chain((entries) => fc.tuple(fc.constant(entries), eventAgainst(entries))),
        foreignSymbolArb,
        ([entries, event], symbol) => {
          const topics: ResolvableTopic[] = [{ kind: "symbol", symbol }, ...event.topics.slice(1)];
          expect(new TaxonomyResolver(entries).resolve({ ...event, topics })).toBeNull();
        },
      ),
      RUN,
    );
  });

  it("scope rank: a contract entry beats an interface entry when both match", () => {
    const pairArb = anyMatchArb.chain((match) =>
      fc.tuple(
        entryArb("by-contract", { match: fc.constant(match), scope: contractScopeArb }),
        entryArb("by-interface", { match: fc.constant(match), scope: interfaceScopeArb }),
      ),
    );

    fc.assert(
      fc.property(
        pairArb.chain((pair) => fc.tuple(shuffled(pair), eventFor(pair[0]))),
        ([entries, event]) => {
          fc.pre(entries.every((e) => new TaxonomyResolver([e]).resolve(event) !== null));
          expect(new TaxonomyResolver(entries).resolve(event)).toMatchObject({
            entryId: "by-contract",
            scope: "contract",
          });
        },
      ),
      RUN,
    );
  });

  it("order independence: shuffling the entries never changes what an event means", () => {
    fc.assert(
      fc.property(
        entrySetArb()
          .map(loadable)
          .chain((entries) =>
            fc.tuple(fc.constant(entries), shuffled(entries), eventAgainst(entries)),
          ),
        ([entries, reordered, event]) => {
          expect(meaning(reordered, event)).toEqual(meaning(entries, event));
        },
      ),
      RUN,
    );
  });

  it("order independence: the whole resolution is stable when no two entries share a name", () => {
    fc.assert(
      fc.property(
        entrySetArb({ distinctNames: true })
          .map(loadable)
          .chain((entries) =>
            fc.tuple(fc.constant(entries), shuffled(entries), eventAgainst(entries)),
          ),
        ([entries, reordered, event]) => {
          expect(outcome(reordered, event)).toEqual(outcome(entries, event));
        },
      ),
      RUN,
    );
  });

  it("arity: an extra topic is null when trailing topics are forbidden", () => {
    fc.assert(
      fc.property(
        entryArb("only").chain((entry) => fc.tuple(fc.constant(entry), eventFor(entry))),
        fc.constantFrom("forbidden" as const, undefined),
        fc.array(topicArb, { minLength: 1, maxLength: 3 }),
        ([entry, event], trailingTopics, extra) => {
          const resolver = new TaxonomyResolver([
            { ...entry, match: { ...entry.match, trailingTopics } },
          ]);
          expect(resolver.resolve(event)).not.toBeNull();
          expect(resolver.resolve({ ...event, topics: [...event.topics, ...extra] })).toBeNull();
        },
      ),
      RUN,
    );
  });

  it("arity: an extra topic changes nothing when trailing topics are allowed", () => {
    fc.assert(
      fc.property(
        entryArb("only").chain((entry) => fc.tuple(fc.constant(entry), eventFor(entry))),
        fc.array(topicArb, { minLength: 1, maxLength: 3 }),
        ([entry, event], extra) => {
          const resolver = new TaxonomyResolver([
            { ...entry, match: { ...entry.match, trailingTopics: "allowed" } },
          ]);
          const answer = resolver.resolve(event);
          expect(answer).not.toBeNull();
          expect(resolver.resolve({ ...event, topics: [...event.topics, ...extra] })).toEqual(
            answer,
          );
        },
      ),
      RUN,
    );
  });

  it("typed slots: a typed `any` never matches a topic of unknown type", () => {
    const typedSlotArb = fc
      .record({ entry: entryArb("only"), type: fc.constantFrom(...TYPES), slot: fc.nat(2) })
      .chain(({ entry, type, slot }) => {
        const index = slot % entry.match.topics.length;
        const topics = entry.match.topics.map((matcher, i): TopicMatcher =>
          i === index ? { kind: "any", type } : matcher,
        );
        const typed: TaxonomyEntry = { ...entry, match: { ...entry.match, topics } };
        return fc.tuple(fc.constant(typed), fc.constant(index), eventFor(typed));
      });

    fc.assert(
      fc.property(typedSlotArb, ([entry, index, event]) => {
        const resolver = new TaxonomyResolver([entry]);
        expect(resolver.resolve(event)).not.toBeNull();

        const topics = event.topics.map((topic, i): ResolvableTopic =>
          i === index ? { kind: "value", type: undefined } : topic,
        );
        expect(resolver.resolve({ ...event, topics })).toBeNull();
      }),
      RUN,
    );
  });
});

/**
 * Rules the resolver does not keep today. Each is asserted as it should hold,
 * so fixing `src/` turns the `it.fails` red and prompts its removal.
 */
describe("TaxonomyResolver - known bugs", () => {
  // https://github.com/orbital-stellar/orbital_stellar/issues/1676
  it.fails("order independence: the answering entry is stable when two entries agree", () => {
    const agreeingArb = fc
      .tuple(anyMatchArb, scopeArb)
      .chain(([match, scope]) => {
        const over = { match: fc.constant(match), scope: fc.constant(scope), name: NAMES[0] };
        return fc.tuple(entryArb("a", over), entryArb("b", over));
      })
      .map(([a, b]) => [a, { ...b, deprecated: a.deprecated }] as const);

    fc.assert(
      fc.property(
        agreeingArb.chain((pair) => fc.tuple(fc.constant(pair), eventFor(pair[0]))),
        ([[a, b], event]) => {
          expect(outcome([b, a], event)).toEqual(outcome([a, b], event));
        },
      ),
      RUN,
    );
  });

  // https://github.com/orbital-stellar/orbital_stellar/issues/1677
  it.fails("scope rank: a replacement that does not match cannot demote a contract entry", () => {
    const setArb = anyMatchArb.chain((match) => {
      const longer: TaxonomyMatch = {
        topics: [...match.topics, { kind: "any" }],
        trailingTopics: "forbidden",
      };
      return fc.tuple(
        entryArb("old", { match: fc.constant(match), scope: contractScopeArb }),
        entryArb("replacement", { match: fc.constant(longer), scope: contractScopeArb }).map(
          (entry): TaxonomyEntry => ({ ...entry, supersedes: ["old"] }),
        ),
        entryArb("by-interface", {
          match: fc.constant(match),
          scope: fc.constant({ kind: "interface", interface: INTERFACES[0] }),
        }),
      );
    });

    fc.assert(
      fc.property(
        setArb.chain((entries) => fc.tuple(fc.constant(entries), eventFor(entries[0]))),
        ([entries, event]) => {
          expect(outcome(entries, event)).toMatchObject({ entryId: "old", scope: "contract" });
        },
      ),
      RUN,
    );
  });
});

describe("findTaxonomyConflicts - properties", () => {
  /** Two entries with one pattern, whose scopes may or may not overlap. */
  const pairArb = anyMatchArb.chain((match) =>
    fc.tuple(
      entryArb("a", { match: fc.constant(match) }),
      fc
        .constantFrom("b", "b", "b", "a")
        .chain((id) => entryArb(id, { match: fc.constant(match) })),
    ),
  );

  /** Two entries that always conflict: one pattern and one scope between them. */
  const conflictingPairArb = fc
    .tuple(anyMatchArb, scopeArb)
    .chain(([match, scope]) =>
      fc.tuple(
        entryArb("a", { match: fc.constant(match), scope: fc.constant(scope) }),
        entryArb("b", { match: fc.constant(match), scope: fc.constant(scope) }),
      ),
    );

  it("order independence: shuffling the entries never changes the set of conflicts", () => {
    const overlappingSetArb = anyMatchArb.chain((shared) =>
      fc
        .tuple(
          entrySetArb({ match: fc.oneof(fc.constant(shared), anyMatchArb) }),
          conflictingPairArb,
        )
        .map(([entries, pair]) => [...entries, ...pair]),
    );

    fc.assert(
      fc.property(
        overlappingSetArb.chain((entries) => fc.tuple(fc.constant(entries), shuffled(entries))),
        ([entries, reordered]) => {
          const found = conflictSet(findTaxonomyConflicts(entries));
          expect(found.length).toBeGreaterThan(0);
          expect(conflictSet(findTaxonomyConflicts(reordered))).toEqual(found);
        },
      ),
      RUN,
    );
  });

  it("symmetry: [a, b] and [b, a] report the same kind", () => {
    fc.assert(
      fc.property(fc.oneof(pairArb, conflictingPairArb), ([a, b]) => {
        const kinds = (entries: TaxonomyEntry[]) =>
          findTaxonomyConflicts(entries).map((c) => c.kind);
        expect(kinds([b, a])).toEqual(kinds([a, b]));
      }),
      RUN,
    );
  });

  it("supersession: superseding the other entry removes the conflict", () => {
    fc.assert(
      fc.property(conflictingPairArb, ([a, b]) => {
        expect(findTaxonomyConflicts([a, b])).toHaveLength(1);

        const superseding: TaxonomyEntry = { ...a, supersedes: [b.id] };
        expect(findTaxonomyConflicts([superseding, b])).toEqual([]);
        expect(findTaxonomyConflicts([b, superseding])).toEqual([]);
      }),
      RUN,
    );
  });
});
