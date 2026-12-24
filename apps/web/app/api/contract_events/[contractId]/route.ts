// `useContractEvent` in @orbital-stellar/pulse-notify connects to
// `{serverUrl}/contract_events/{contractId}`; `/api/contracts/{contractId}` is
// the older path this site's own playground uses. Same stream, both paths.
export { GET } from "../../contracts/[contractId]/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
