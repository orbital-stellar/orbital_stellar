/**
 * Upgrade impact: given a contract's interface before and after an upgrade,
 * decide whether code written against the old one still works.
 *
 * `verifySchema` answers "are these two specs the same?". That is the wrong
 * question for an upgrade alert: most real upgrades change the spec without
 * breaking anyone (Aquarius' December 2026 router upgrade only added an error
 * enum), and an alert that fires on all of them gets muted.
 */

import { canonicalizeJson } from "./canonicalJson.js";
import type {
  ContractSpec,
  EventSpec,
  FieldSpec,
  FunctionSpec,
  TypeSpec,
  UserDefinedType,
} from "./spec.js";

/**
 * How an interface change affects existing callers and event consumers.
 *
 * - `compatible` – nothing an existing integration uses has changed.
 * - `review`     – likely fine, but a human should look (a renamed parameter,
 *                  a new enum variant an exhaustive `switch` would miss).
 * - `breaking`   – an existing call or decoder will fail or misread data.
 *
 * This describes the **interface only**. An upgrade can keep every signature
 * and still change what the code does, so `compatible` never means "safe".
 */
export type SpecImpact = "compatible" | "review" | "breaking";

/** One difference between two versions of a contract's interface. */
export type SpecChange = {
  /** What changed, e.g. `functions.deposit` or `types.PoolError`. */
  readonly path: string;
  readonly kind: "added" | "removed" | "changed";
  readonly impact: SpecImpact;
  /** One plain sentence describing the change. */
  readonly detail: string;
};

/** Result of {@link diffSpecs}: the worst impact found, and every change. */
export type SpecDiff = {
  readonly impact: SpecImpact;
  readonly changes: ReadonlyArray<SpecChange>;
};

type SpecSurface = Pick<ContractSpec, "functions" | "events" | "types">;

const RANK: Record<SpecImpact, number> = { compatible: 0, review: 1, breaking: 2 };

function worst(impacts: Iterable<SpecImpact>): SpecImpact {
  let result: SpecImpact = "compatible";
  for (const impact of impacts) if (RANK[impact] > RANK[result]) result = impact;
  return result;
}

function sameType(a: TypeSpec, b: TypeSpec): boolean {
  return canonicalizeJson(a) === canonicalizeJson(b);
}

type FieldsVerdict = "same" | "renamed" | "appended" | "incompatible";

/** Compares ordered fields, where position and type carry the wire format. */
function compareOrderedFields(
  before: ReadonlyArray<FieldSpec>,
  after: ReadonlyArray<FieldSpec>,
): FieldsVerdict {
  if (after.length < before.length) return "incompatible";
  if (!before.every((field, i) => sameType(field.type, after[i]!.type))) return "incompatible";
  if (!before.every((field, i) => field.name === after[i]!.name)) return "renamed";
  return after.length > before.length ? "appended" : "same";
}

/** Names of every user-defined type reachable from a function or an event. */
function reachableTypes(spec: SpecSurface): Set<string> {
  const seen = new Set<string>();

  const visitFields = (fields: ReadonlyArray<FieldSpec>): void => {
    for (const field of fields) visit(field.type);
  };
  const visit = (type: TypeSpec): void => {
    if (typeof type === "string") return;
    switch (type.type) {
      case "bytes_n":
        return;
      case "option":
        return visit(type.inner);
      case "result":
        visit(type.ok);
        return visit(type.err);
      case "vec":
        return visit(type.item);
      case "map":
        visit(type.key);
        return visit(type.value);
      case "tuple":
        return type.elements.forEach(visit);
      case "named": {
        if (seen.has(type.name)) return;
        seen.add(type.name);
        const definition = spec.types[type.name];
        if (definition?.kind === "struct") visitFields(definition.fields);
        if (definition?.kind === "union") definition.cases.forEach((c) => visitFields(c.fields));
        if (definition?.kind === "enum") {
          for (const variant of definition.variants) if (variant.value) visit(variant.value);
        }
      }
    }
  };

  for (const fn of spec.functions) {
    visitFields(fn.params);
    visit(fn.returns);
  }
  for (const event of spec.events) {
    visitFields(event.topics);
    visitFields(event.data);
  }
  return seen;
}

function diffFunction(before: FunctionSpec, after: FunctionSpec): SpecChange | null {
  const path = `functions.${before.name}`;
  const breaking = (detail: string): SpecChange => ({
    path,
    kind: "changed",
    impact: "breaking",
    detail,
  });

  const params = compareOrderedFields(before.params, after.params);
  // A Soroban call must pass exactly the declared arguments, so an appended
  // parameter breaks existing callers just as a removed one does.
  if (params === "incompatible" || params === "appended") {
    return breaking(`${before.name}() takes different arguments`);
  }
  if (!sameType(before.returns, after.returns)) {
    return breaking(`${before.name}() returns a different type`);
  }
  if (params === "renamed") {
    // Arguments are positional on the wire but named in generated clients.
    return {
      path,
      kind: "changed",
      impact: "review",
      detail: `${before.name}() renamed an argument; generated clients pass arguments by name`,
    };
  }
  return null;
}

/** Names the first field an event consumer would lose, for the alert text. */
function describeEventFieldChange(
  before: ReadonlyArray<FieldSpec>,
  after: ReadonlyArray<FieldSpec>,
): string {
  const next = new Map(after.map((field) => [field.name, field]));
  const previousNames = new Set(before.map((field) => field.name));
  for (const [i, field] of before.entries()) {
    const match = next.get(field.name);
    if (match) {
      if (!sameType(field.type, match.type)) return `field "${field.name}" changed type`;
      continue;
    }
    const replacement = after[i];
    return replacement && !previousNames.has(replacement.name)
      ? `field "${field.name}" is now "${replacement.name}"`
      : `field "${field.name}" was removed`;
  }
  return "its fields were reordered";
}

function diffEvent(before: EventSpec, after: EventSpec): SpecChange | null {
  const path = `events.${before.name}`;
  const topics = compareOrderedFields(before.topics, after.topics);
  if (topics !== "same") {
    const what =
      topics === "appended"
        ? "a topic was added, so existing topic filters stop matching"
        : `in its topics, ${describeEventFieldChange(before.topics, after.topics)}`;
    return { path, kind: "changed", impact: "breaking", detail: `event ${before.name}: ${what}` };
  }
  const data = compareOrderedFields(before.data, after.data);
  if (data === "same") return null;
  if (data === "appended") {
    return {
      path,
      kind: "changed",
      impact: "review",
      detail: `event ${before.name} carries new data fields`,
    };
  }
  return {
    path,
    kind: "changed",
    impact: "breaking",
    detail: `event ${before.name}: ${describeEventFieldChange(before.data, after.data)}`,
  };
}

type Member = { readonly name: string; readonly shape: string };

/** The parts of a type that identify each member on the wire, without docs. */
function membersOf(type: UserDefinedType): Member[] {
  const fieldShape = (fields: ReadonlyArray<FieldSpec>): string =>
    canonicalizeJson(fields.map((field) => [field.name, field.type]));
  switch (type.kind) {
    case "struct":
      return type.fields.map((f) => ({ name: f.name, shape: canonicalizeJson(f.type) }));
    case "enum":
      return type.variants.map((v) => ({
        name: v.name,
        shape: canonicalizeJson([v.discriminant, v.value ?? null]),
      }));
    case "union":
      return type.cases.map((c) => ({ name: c.name, shape: fieldShape(c.fields) }));
  }
}

function diffType(
  name: string,
  before: UserDefinedType,
  after: UserDefinedType,
  reachable: boolean,
): SpecChange | null {
  const next = new Map(after.kind === before.kind ? membersOf(after).map((m) => [m.name, m]) : []);
  const previous = membersOf(before);
  const lost = previous.find((member) => next.get(member.name)?.shape !== member.shape);
  const grew = next.size > previous.length;
  if (!lost && !grew && after.kind === before.kind) return null;

  const change = (impact: SpecImpact, detail: string): SpecChange => ({
    path: `types.${name}`,
    kind: "changed",
    impact,
    detail,
  });

  if (!reachable) {
    // Error enums are never referenced by name (functions return a generic
    // `error`), so a renumbered code is invisible to the reachability check
    // yet still misleads anyone matching on it.
    if (before.kind === "enum" && lost) {
      return change("review", `${name} renumbered or removed "${lost.name}"`);
    }
    return change("compatible", `${name} changed, but no function or event uses it`);
  }
  if (after.kind !== before.kind) {
    return change("breaking", `${name} is now a ${after.kind}, not a ${before.kind}`);
  }
  if (lost) return change("breaking", `${name}.${lost.name} was removed or changed`);
  // A struct argument must carry exactly the declared fields.
  return before.kind === "struct"
    ? change("breaking", `${name} gained a required field`)
    : change("review", `${name} gained a new case`);
}

function diffNamed<T extends { readonly name: string }>(
  section: "functions" | "events",
  before: ReadonlyArray<T>,
  after: ReadonlyArray<T>,
  compare: (before: T, after: T) => SpecChange | null,
): SpecChange[] {
  const label = section === "functions" ? "function" : "event";
  const next = new Map(after.map((item) => [item.name, item]));
  const previous = new Set(before.map((item) => item.name));
  const changes: SpecChange[] = [];
  for (const item of before) {
    const match = next.get(item.name);
    if (!match) {
      changes.push({
        path: `${section}.${item.name}`,
        kind: "removed",
        impact: "breaking",
        detail: `${label} ${item.name} was removed`,
      });
      continue;
    }
    const change = compare(item, match);
    if (change) changes.push(change);
  }
  for (const item of after) {
    if (previous.has(item.name)) continue;
    changes.push({
      path: `${section}.${item.name}`,
      kind: "added",
      impact: "compatible",
      detail: `${label} ${item.name} was added`,
    });
  }
  return changes;
}

/**
 * Compares two versions of a contract's interface and says whether the newer
 * one breaks code written against the older one.
 *
 * Documentation text and JSON key order are ignored. Types that no function or
 * event mentions (typically storage keys) are reported as `compatible`; code
 * that reads those ledger entries directly should check `changes` itself.
 *
 * @param before The interface existing integrations were built against.
 * @param after The interface now deployed.
 * @returns The worst impact, and every change, most severe first.
 *
 * @example
 * const { impact, changes } = diffSpecs(oldSpec, newSpec);
 * if (impact === "breaking") console.error(changes[0].detail);
 */
export function diffSpecs(before: SpecSurface, after: SpecSurface): SpecDiff {
  const changes = [
    ...diffNamed("functions", before.functions, after.functions, diffFunction),
    ...diffNamed("events", before.events, after.events, diffEvent),
  ];

  const reachable = reachableTypes(before);
  for (const [name, type] of Object.entries(before.types)) {
    const next = after.types[name];
    if (next) {
      const change = diffType(name, type, next, reachable.has(name));
      if (change) changes.push(change);
      continue;
    }
    // A removed type that was in use always shows up as a change to the
    // function or event that used it, so the type itself adds no impact.
    changes.push({
      path: `types.${name}`,
      kind: "removed",
      impact: "compatible",
      detail: `type ${name} was removed`,
    });
  }
  for (const name of Object.keys(after.types)) {
    if (name in before.types) continue;
    changes.push({
      path: `types.${name}`,
      kind: "added",
      impact: "compatible",
      detail: `type ${name} was added`,
    });
  }

  changes.sort((a, b) => RANK[b.impact] - RANK[a.impact]);
  return { impact: worst(changes.map((change) => change.impact)), changes };
}
