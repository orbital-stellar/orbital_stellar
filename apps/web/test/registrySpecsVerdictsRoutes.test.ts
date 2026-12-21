import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  validateSpec,
  wellKnownToContractSpec,
  type ContractSpec,
  type InMemorySpecStore,
  type InMemoryVerdictStore,
  type VerdictRecord,
  type WellKnownSpecRaw,
} from "@orbital-stellar/abi-registry";
import usdcRaw from "@orbital-stellar/abi-registry/specs/well-known/usdc.json";
import eurcRaw from "@orbital-stellar/abi-registry/specs/well-known/eurc.json";

import { GET as getSpecs, POST as postSpec } from "@/app/api/registry/specs/route";
import { GET as getVerdicts } from "@/app/api/registry/verdicts/route";
import { getSpecStore, getVerdictStore } from "@/lib/registry";
import {
  __expireRegistryCacheForTests,
  __resetRegistryReadPolicyForTests,
} from "@/lib/registryReadPolicy";

// lib/registry.ts keeps both stores on globalThis so they survive Next's
// module reloads. Deleting them gives each test fresh, empty stores.
const g = globalThis as unknown as {
  __orbitalSpecStore?: InMemorySpecStore;
  __orbitalVerdictStore?: InMemoryVerdictStore;
};

const usdc = wellKnownToContractSpec(usdcRaw as WellKnownSpecRaw);
const eurc = wellKnownToContractSpec(eurcRaw as WellKnownSpecRaw);
const USDC_ID = usdc.contractId!;
const EURC_ID = eurc.contractId!;

function get(path: string): Request {
  return new Request(`https://orbital.example${path}`, {
    headers: { "x-vercel-forwarded-for": "198.51.100.10" },
  });
}

function post(body: string | Record<string, unknown>): Request {
  return new Request("https://orbital.example/api/registry/specs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function verdict(contractId: string, overrides: Partial<VerdictRecord> = {}): VerdictRecord {
  return { contractId, status: "verified", verifiedAt: "2026-12-01T00:00:00.000Z", ...overrides };
}

beforeEach(() => {
  delete g.__orbitalSpecStore;
  delete g.__orbitalVerdictStore;
  __resetRegistryReadPolicyForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/registry/specs", () => {
  it("returns every spec with its latest verdict, or null where there is none", async () => {
    await getSpecStore().register({
      contractId: USDC_ID,
      spec: usdc,
      submittedAt: "2026-12-01T00:00:00.000Z",
    });
    await getSpecStore().register({
      contractId: EURC_ID,
      spec: eurc,
      submittedAt: "2026-12-02T00:00:00.000Z",
    });
    await getVerdictStore().record(verdict(USDC_ID, { status: "mismatch" }));
    await getVerdictStore().record(verdict(USDC_ID, { verifiedAt: "2026-12-03T00:00:00.000Z" }));

    const res = await getSpecs(get("/api/registry/specs"));

    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{
      contractId: string;
      latestVerdict: VerdictRecord | null;
    }>;
    expect(body).toHaveLength(2);
    expect(body.find((s) => s.contractId === USDC_ID)?.latestVerdict).toEqual(
      verdict(USDC_ID, { verifiedAt: "2026-12-03T00:00:00.000Z" }),
    );
    expect(body.find((s) => s.contractId === EURC_ID)?.latestVerdict).toBeNull();
  });

  it("goes through registryRead: an ETag, and a 30 s cache that a new spec waits out", async () => {
    const first = await getSpecs(get("/api/registry/specs"));
    expect(first.headers.get("etag")).toBeTruthy();
    expect(await first.json()).toEqual([]);

    await getSpecStore().register({
      contractId: USDC_ID,
      spec: usdc,
      submittedAt: "2026-12-01T00:00:00.000Z",
    });

    const cached = await getSpecs(get("/api/registry/specs"));
    expect(await cached.json()).toEqual([]);

    __expireRegistryCacheForTests();
    const fresh = await getSpecs(get("/api/registry/specs"));
    expect(await fresh.json()).toHaveLength(1);
  });
});

describe("POST /api/registry/specs", () => {
  it.each([
    ["contractId", { spec: usdc }],
    ["spec", { contractId: USDC_ID }],
  ])("rejects a body with no %s as invalid_request", async (_missing, body) => {
    const res = await postSpec(post(body));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "invalid_request",
      message: "contractId and spec are required",
    });
    expect(await getSpecStore().getAll()).toEqual([]);
  });

  it("rejects a spec that fails validateSpec with its errors joined by '; '", async () => {
    const spec = { version: "one", name: "" };
    const validation = validateSpec(spec);
    if (validation.valid) throw new Error("expected this spec to fail validation");
    const { errors } = validation;
    expect(errors.length).toBeGreaterThan(1);

    const res = await postSpec(post({ contractId: USDC_ID, spec }));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_spec", message: errors.join("; ") });
    expect(await getSpecStore().getAll()).toEqual([]);
  });

  it("stores a valid spec and answers 201 with the record", async () => {
    expect(validateSpec(usdc).valid).toBe(true);
    const before = Date.now();

    const res = await postSpec(post({ contractId: USDC_ID, spec: usdc, publisher: "GPUBLISHER" }));

    expect(res.status).toBe(201);
    const body = (await res.json()) as { submittedAt: string };
    expect(body).toEqual({
      contractId: USDC_ID,
      spec: JSON.parse(JSON.stringify(usdc)) as ContractSpec,
      publisher: "GPUBLISHER",
      submittedAt: expect.any(String),
    });
    expect(new Date(body.submittedAt).toISOString()).toBe(body.submittedAt);
    expect(Date.parse(body.submittedAt)).toBeGreaterThanOrEqual(before - 1);

    expect(await getSpecStore().get(USDC_ID)).toMatchObject({
      contractId: USDC_ID,
      publisher: "GPUBLISHER",
      submittedAt: body.submittedAt,
    });
  });

  it("stores a valid spec without a publisher", async () => {
    const res = await postSpec(post({ contractId: USDC_ID, spec: usdc }));

    expect(res.status).toBe(201);
    expect(await res.json()).not.toHaveProperty("publisher");
    expect((await getSpecStore().get(USDC_ID))?.publisher).toBeUndefined();
  });

  it("answers a body that is not JSON with 500 registration_failed (current behavior)", async () => {
    const res = await postSpec(post("{not json"));

    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe("registration_failed");
    expect(body.message).toEqual(expect.any(String));
  });

  it("answers 500 registration_failed with the message when the store throws", async () => {
    vi.spyOn(getSpecStore(), "register").mockRejectedValueOnce(new Error("spec store unavailable"));

    const res = await postSpec(post({ contractId: USDC_ID, spec: usdc }));

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "registration_failed",
      message: "spec store unavailable",
    });
  });
});

describe("GET /api/registry/verdicts", () => {
  it("returns the latest verdict for ?contractId=", async () => {
    await getVerdictStore().record(verdict(USDC_ID, { status: "mismatch" }));
    await getVerdictStore().record(verdict(USDC_ID, { verifiedAt: "2026-12-03T00:00:00.000Z" }));

    const res = await getVerdicts(get(`/api/registry/verdicts?contractId=${USDC_ID}`));

    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBeTruthy();
    expect(await res.json()).toEqual(verdict(USDC_ID, { verifiedAt: "2026-12-03T00:00:00.000Z" }));
  });

  it("answers 404 not_found for a contract with no verdict, without caching the miss", async () => {
    const res = await getVerdicts(get(`/api/registry/verdicts?contractId=${USDC_ID}`));

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: "not_found",
      message: "No verdict for this contract",
    });

    // A handler that returns a Response is passed through, not cached, so a
    // verdict recorded right after the 404 is served straight away.
    await getVerdictStore().record(verdict(USDC_ID));
    const after = await getVerdicts(get(`/api/registry/verdicts?contractId=${USDC_ID}`));
    expect(after.status).toBe(200);
  });

  it("returns every contract's latest verdict with no query", async () => {
    await getVerdictStore().record(verdict(USDC_ID));
    await getVerdictStore().record(verdict(EURC_ID, { status: "unverifiable", reason: "no wasm" }));

    const res = await getVerdicts(get("/api/registry/verdicts"));

    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBeTruthy();
    expect(await res.json()).toEqual([
      verdict(USDC_ID),
      verdict(EURC_ID, { status: "unverifiable", reason: "no wasm" }),
    ]);
  });
});
