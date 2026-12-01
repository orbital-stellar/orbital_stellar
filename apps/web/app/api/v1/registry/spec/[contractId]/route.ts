import { NextRequest, NextResponse } from "next/server";
import {
  getCachedLedgerSequence,
  getCachedResolvedSpec,
  getCachedSpecVersion,
  specHashOf,
} from "@/lib/hostedRegistryApi";
import type { HostedApiEnvelope } from "@/lib/hostedRegistryApi";
import type { ContractSpec } from "@orbital-stellar/abi-registry";

const CONTRACT_ID_RE = /^C[A-Z2-7]{55}$/;
const VERSION_RE = /^[0-9A-Za-z.+-]{1,32}$/;

type SpecResponseData = {
  spec: ContractSpec;
  specHash: string;
};

/** The latest spec from the default chain, or exactly `version` from the registry. */
async function resolveSpec(
  contractId: string,
  version: string | null,
): Promise<{ spec: ContractSpec | undefined; source: string; stale: boolean }> {
  if (version === null) {
    const { value, stale } = await getCachedResolvedSpec(contractId);
    return { spec: value?.spec, source: value?.specSource ?? "", stale };
  }
  const { value, stale } = await getCachedSpecVersion(contractId, version);
  return { spec: value ?? undefined, source: "registry", stale };
}

/**
 * GET /api/v1/registry/spec/:contractId - hosted read API for a resolved
 * contract spec (issue #915). Resolves through the same default chain as
 * the rest of the SDK (SEP-48 embedded, bundled well-known, on-chain
 * registry), read through a stale-while-revalidate cache so repeat lookups
 * for the same contract don't each cost an RPC round trip.
 *
 * `?version=` returns exactly that published version. Only the on-chain
 * registry keeps version history, so it is read from there rather than from
 * the default chain; a version that was never published is a 404, never the
 * latest spec in its place.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ contractId: string }> },
) {
  const { contractId } = await params;
  if (!CONTRACT_ID_RE.test(contractId)) {
    return NextResponse.json(
      {
        error: "invalid_contract_id",
        message: "contractId must be a C-prefixed 56-character Stellar strkey",
      },
      { status: 400 },
    );
  }

  const version = request.nextUrl.searchParams.get("version");
  if (version !== null && !VERSION_RE.test(version)) {
    return NextResponse.json(
      { error: "invalid_version", message: "version must be a published spec version, e.g. 1.0.0" },
      { status: 400 },
    );
  }

  try {
    const [{ spec, source, stale }, { value: asOfLedger }] = await Promise.all([
      resolveSpec(contractId, version),
      getCachedLedgerSequence(),
    ]);

    if (!spec) {
      return NextResponse.json(
        {
          error: "not_found",
          message:
            version === null
              ? "No resolved spec for this contract"
              : `Version ${version} has not been published for this contract`,
        },
        { status: 404 },
      );
    }

    const body: HostedApiEnvelope<SpecResponseData> = {
      data: { spec, specHash: specHashOf(spec) },
      servedFrom: source,
      asOfLedger,
      stale,
    };
    return NextResponse.json(body);
  } catch (error) {
    return NextResponse.json(
      {
        error: "resolution_failed",
        message: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}
