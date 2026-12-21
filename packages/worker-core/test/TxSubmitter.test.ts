import { describe, expect, it, vi } from "vitest";
import {
  Account,
  Keypair,
  Networks,
  SorobanDataBuilder,
  StrKey,
  Transaction,
  nativeToScVal,
} from "@stellar/stellar-sdk";
import { SorobanRpcError } from "@orbital-stellar/pulse-core";
import type {
  SorobanGetTransactionResult,
  SorobanRpcClient,
  SorobanSendTransactionResult,
  SorobanSimulateTransactionResult,
} from "@orbital-stellar/pulse-core";

import { TxSubmitter } from "../src/TxSubmitter.js";
import { OperatorSigner } from "../src/OperatorSigner.js";
import { BASE_FEE_STROOPS } from "../src/fees.js";
import type { SubmissionOutcome } from "../src/TxSubmitter.js";
import type { WorkerDefinition } from "../src/types.js";

const CONTRACT_ID = StrKey.encodeContract(Buffer.alloc(32, 9));
const OPERATOR = Keypair.random();

const worker: WorkerDefinition = {
  id: "worker-1",
  operator: OPERATOR.publicKey(),
  targetContractId: CONTRACT_ID,
  functionName: "disburse",
  buildArgs: () => [1],
  trigger: { kind: "time", schedule: { kind: "interval", everyMs: 60_000, timezone: "UTC" } },
  network: "testnet",
};

/**
 * Args reach the submitter already encoded, not off the definition:
 * `buildArgs` is a pure `ChainState -> TArgs` builder owned by the worker
 * author, and encoding belongs with whoever defined the worker.
 */
const ARGS = [nativeToScVal(1, { type: "u32" })];

/** A simulation the assembler will accept: real (empty) footprint, one result. */
function simulationSuccess(
  overrides: Partial<SorobanSimulateTransactionResult> = {},
): SorobanSimulateTransactionResult {
  return {
    id: "1",
    latestLedger: 100,
    minResourceFee: "1000",
    transactionData: new SorobanDataBuilder().build().toXDR("base64"),
    results: [{ xdr: nativeToScVal(null).toXDR("base64"), auth: [] }],
    ...overrides,
  };
}

type FakeCalls = {
  simulate: SorobanSimulateTransactionResult | Error;
  send?: SorobanSendTransactionResult | Error;
  poll?: Array<SorobanGetTransactionResult> | Error;
};

function fakeClient(calls: FakeCalls) {
  const sendTransaction = vi.fn(async (xdr: string) => {
    if (calls.send instanceof Error) throw calls.send;
    submittedXdr.push(xdr);
    return calls.send ?? { status: "PENDING" as const, hash: "tx-hash" };
  });

  const submittedXdr: string[] = [];
  let pollIndex = 0;

  const client = {
    simulateTransaction: vi.fn(async () => {
      if (calls.simulate instanceof Error) throw calls.simulate;
      return calls.simulate;
    }),
    sendTransaction,
    pollTransaction: vi.fn(async () => {
      if (calls.poll instanceof Error) throw calls.poll;
      const results = calls.poll ?? [{ status: "SUCCESS" as const, ledger: 42 }];
      const result = results[Math.min(pollIndex, results.length - 1)]!;
      pollIndex += 1;
      return result;
    }),
  } as unknown as SorobanRpcClient;

  return { client, submittedXdr, sendTransaction };
}

function buildSubmitter(
  calls: FakeCalls,
  options: { feeMultiplier?: number; maxFeeStroops?: number } = {},
) {
  const fake = fakeClient(calls);
  const submitter = new TxSubmitter({
    client: fake.client,
    signer: OperatorSigner.fromSecret(OPERATOR.secret(), {
      networkPassphrase: Networks.TESTNET,
    }),
    networkPassphrase: Networks.TESTNET,
    loadAccount: async (accountId) => new Account(accountId, "7"),
    ...options,
  });
  return { submitter, ...fake };
}

/**
 * The retry policy reads status, retryable and reason together, so every
 * failure assertion checks all three (and the hash, which is set only once a
 * send was accepted).
 */
function expectFailed(
  outcome: SubmissionOutcome,
  expected: { reason: string | RegExp; retryable: boolean; hash?: string },
) {
  expect(outcome.status).toBe("failed");
  if (outcome.status !== "failed") return;
  expect(outcome.retryable).toBe(expected.retryable);
  if (typeof expected.reason === "string") expect(outcome.reason).toBe(expected.reason);
  else expect(outcome.reason).toMatch(expected.reason);
  expect(outcome.hash).toBe(expected.hash);
}

describe("TxSubmitter", () => {
  it("simulates, prices from the simulation, signs and confirms", async () => {
    const { submitter, submittedXdr, client } = buildSubmitter({
      simulate: simulationSuccess({ minResourceFee: "1000" }),
    });

    const outcome = await submitter.submit(worker, ARGS);

    expect(outcome.status).toBe("submitted");
    if (outcome.status !== "submitted") return;

    expect(outcome.hash).toBe("tx-hash");
    expect(outcome.ledger).toBe(42);
    // 1000 * 1.5 default multiplier, plus the classic base fee.
    expect(outcome.fee.totalStroops).toBe(1500 + BASE_FEE_STROOPS);

    // Simulation happens before anything is signed or sent.
    expect(client.simulateTransaction).toHaveBeenCalledTimes(1);
    expect(submittedXdr).toHaveLength(1);

    const submitted = new Transaction(submittedXdr[0]!, Networks.TESTNET);
    expect(submitted.fee).toBe(String(1500 + BASE_FEE_STROOPS));
    expect(submitted.signatures).toHaveLength(1);
    expect(submitted.source).toBe(OPERATOR.publicKey());
  });

  it("confirms by polling rather than assuming a successful send", async () => {
    const { submitter, client } = buildSubmitter({
      simulate: simulationSuccess(),
      poll: [{ status: "SUCCESS", ledger: 51 }],
    });

    await submitter.submit(worker, ARGS);

    expect(client.pollTransaction).toHaveBeenCalledTimes(1);
  });

  it("reports an on-chain failure as failed, not submitted", async () => {
    const { submitter } = buildSubmitter({
      simulate: simulationSuccess(),
      poll: [{ status: "FAILED", resultXdr: "AAAA" }],
    });

    const outcome = await submitter.submit(worker, ARGS);

    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.retryable).toBe(false);
    expect(outcome.hash).toBe("tx-hash");
  });

  it("classifies a contract rejection separately from a failure", async () => {
    const { submitter, submittedXdr } = buildSubmitter({
      simulate: simulationSuccess({
        error: "HostError: Error(Contract, #4) - not yet due",
      }),
    });

    const outcome = await submitter.submit(worker, ARGS);

    // A permissionless disburse() refusing an early call is the design working.
    expect(outcome.status).toBe("contract_rejected");
    if (outcome.status !== "contract_rejected") return;
    expect(outcome.reason).toContain("not yet due");
    // Nothing was signed or sent.
    expect(submittedXdr).toHaveLength(0);
  });

  it("classifies an infrastructure failure as retryable", async () => {
    const { submitter } = buildSubmitter({
      simulate: new SorobanRpcError("rpc unavailable", { code: "server", retryable: true }),
    });

    const outcome = await submitter.submit(worker, ARGS);

    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.retryable).toBe(true);
    expect(outcome.reason).toContain("rpc unavailable");
  });

  it("treats a simulation error that is not a contract rejection as retryable infrastructure", async () => {
    const { submitter } = buildSubmitter({
      simulate: simulationSuccess({ error: "connection reset by peer" }),
    });

    const outcome = await submitter.submit(worker, ARGS);

    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.retryable).toBe(true);
  });

  it("never signs or sends a transaction whose fee breaches the cap", async () => {
    const { submitter, submittedXdr } = buildSubmitter(
      { simulate: simulationSuccess({ minResourceFee: "9000" }) },
      { maxFeeStroops: 5_000 },
    );

    const outcome = await submitter.submit(worker, ARGS);

    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.reason).toContain("exceeds the configured cap");
    expect(outcome.retryable).toBe(true);
    expect(submittedXdr).toHaveLength(0);
  });

  it("surfaces a send-side rejection as terminal", async () => {
    const { submitter } = buildSubmitter({
      simulate: simulationSuccess(),
      send: { status: "ERROR", hash: "tx-hash", errorResultXdr: "AAAA" },
    });

    const outcome = await submitter.submit(worker, ARGS);

    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.retryable).toBe(false);
  });

  it("treats TRY_AGAIN_LATER as retryable", async () => {
    const { submitter } = buildSubmitter({
      simulate: simulationSuccess(),
      send: { status: "TRY_AGAIN_LATER", hash: "tx-hash" },
    });

    const outcome = await submitter.submit(worker, ARGS);

    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.retryable).toBe(true);
  });

  it("reports an unconfirmed transaction as retryable rather than lost", async () => {
    const { submitter } = buildSubmitter({
      simulate: simulationSuccess(),
      poll: new SorobanRpcError("transaction tx-hash was not confirmed within 60000ms", {
        code: "server",
        retryable: true,
      }),
    });

    const outcome = await submitter.submit(worker, ARGS);

    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.retryable).toBe(true);
    expect(outcome.hash).toBe("tx-hash");
  });

  it("exposes a dry-run path that never reaches signing", async () => {
    const { submitter, submittedXdr } = buildSubmitter({ simulate: simulationSuccess() });

    const built = await submitter.build(worker, ARGS);

    expect(built.status).toBe("built");
    expect(submittedXdr).toHaveLength(0);
  });
});

describe("TxSubmitter: build aborts and infrastructure failures", () => {
  it("throws the documented error when constructed without loadAccount", async () => {
    const { client, sendTransaction } = fakeClient({ simulate: simulationSuccess() });
    const submitter = new TxSubmitter({
      client,
      signer: OperatorSigner.fromSecret(OPERATOR.secret(), { networkPassphrase: Networks.TESTNET }),
      networkPassphrase: Networks.TESTNET,
    });

    // A missing account source is a programming error, so it throws instead of
    // coming back as an outcome.
    await expect(submitter.submit(worker, ARGS)).rejects.toThrow(
      "[worker-core] TxSubmitter needs a loadAccount source for the operator's sequence number.",
    );
    expect(client.simulateTransaction).not.toHaveBeenCalled();
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it("applies a given feeMultiplier and allows a fee exactly at a given maxFeeStroops", async () => {
    const { submitter, submittedXdr } = buildSubmitter(
      { simulate: simulationSuccess({ minResourceFee: "1000" }) },
      { feeMultiplier: 2, maxFeeStroops: 2_100 },
    );

    const outcome = await submitter.submit(worker, ARGS);

    expect(outcome.status).toBe("submitted");
    if (outcome.status !== "submitted") return;
    // 1000 * 2, plus the base fee, lands exactly on the 2_100 cap. The cap
    // tests below cover a given maxFeeStroops that is breached.
    expect(outcome.fee).toEqual({
      totalStroops: 2_000 + BASE_FEE_STROOPS,
      resourceFeeStroops: 2_000,
      simulatedResourceFeeStroops: 1000,
      multiplier: 2,
    });
    expect(new Transaction(submittedXdr[0]!, Networks.TESTNET).fee).toBe(String(2_100));
  });

  it("uses the default multiplier and cap when neither is given", async () => {
    // The default cap (10,000,000) is far above what the default multiplier
    // makes of this fee, so only an omitted maxFeeStroops lets it through.
    const { submitter } = buildSubmitter({
      simulate: simulationSuccess({ minResourceFee: "6000000" }),
    });

    const outcome = await submitter.submit(worker, ARGS);

    expect(outcome.status).toBe("submitted");
    if (outcome.status !== "submitted") return;
    expect(outcome.fee.multiplier).toBe(1.5);
    expect(outcome.fee.totalStroops).toBe(9_000_000 + BASE_FEE_STROOPS);
  });

  it("treats a missing minResourceFee as 0", async () => {
    const simulation = simulationSuccess();
    delete simulation.minResourceFee;
    const { submitter, submittedXdr } = buildSubmitter({ simulate: simulation });

    const outcome = await submitter.submit(worker, ARGS);

    expect(outcome.status).toBe("submitted");
    if (outcome.status !== "submitted") return;
    expect(outcome.fee.simulatedResourceFeeStroops).toBe(0);
    expect(outcome.fee.totalStroops).toBe(BASE_FEE_STROOPS);
    expect(new Transaction(submittedXdr[0]!, Networks.TESTNET).fee).toBe(String(BASE_FEE_STROOPS));
  });

  it("reports a capped-out fee as retryable, with resolveFee's reason, and sends nothing", async () => {
    const { submitter, sendTransaction } = buildSubmitter(
      { simulate: simulationSuccess({ minResourceFee: "9000" }) },
      { maxFeeStroops: 5_000 },
    );

    const outcome = await submitter.submit(worker, ARGS);

    expectFailed(outcome, {
      reason:
        "[worker-core] fee 13600 stroops exceeds the configured cap of 5000. " +
        "Raise maxFeeStroops deliberately, or let the submission wait for a cheaper ledger.",
      retryable: true,
    });
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it("keeps retryable: false from a SorobanRpcError thrown by simulateTransaction", async () => {
    const { submitter, sendTransaction } = buildSubmitter({
      simulate: new SorobanRpcError("unauthorized: bad api key", {
        code: "auth",
        retryable: false,
      }),
    });

    const outcome = await submitter.submit(worker, ARGS);

    expectFailed(outcome, { reason: "unauthorized: bad api key", retryable: false });
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it("reports a plain string thrown by sendTransaction as a retryable failure", async () => {
    const { submitter, client } = buildSubmitter({ simulate: simulationSuccess() });
    vi.mocked(client.sendTransaction).mockImplementationOnce(async () => {
      throw "socket hang up";
    });

    const outcome = await submitter.submit(worker, ARGS);

    expectFailed(outcome, { reason: "socket hang up", retryable: true });
    expect(client.pollTransaction).not.toHaveBeenCalled();
  });

  it("reports an ERROR send with no errorResultXdr as terminal, keeping the hash", async () => {
    const { submitter, client } = buildSubmitter({
      simulate: simulationSuccess(),
      send: { status: "ERROR", hash: "tx-hash" },
    });

    const outcome = await submitter.submit(worker, ARGS);

    expectFailed(outcome, {
      reason: "sendTransaction rejected the transaction (no result xdr)",
      retryable: false,
      hash: "tx-hash",
    });
    expect(client.pollTransaction).not.toHaveBeenCalled();
  });

  it("aborts a simulation with no transactionData as retryable, before signing", async () => {
    const simulation = simulationSuccess();
    delete simulation.transactionData;
    const { submitter, sendTransaction } = buildSubmitter({ simulate: simulation });

    const outcome = await submitter.submit(worker, ARGS);

    expectFailed(outcome, {
      reason: "simulation returned no transactionData, so the footprint is unknown",
      retryable: true,
    });
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it("reports a simulation error that matches the contract-rejection pattern as contract_rejected", async () => {
    const error = "HostError: Error(Contract, #4)";
    const simulation = simulationSuccess({ error });
    const { submitter, sendTransaction } = buildSubmitter({ simulate: simulation });

    const outcome = await submitter.submit(worker, ARGS);

    expect(outcome).toEqual({ status: "contract_rejected", reason: error, simulation });
    expect(outcome).not.toHaveProperty("retryable");
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it("reports a simulation error that does not match the pattern as a retryable failure", async () => {
    // No "HostError" anywhere in the message: the pattern matches that word
    // anywhere, so it is the word to leave out to reach the failed branch.
    const error = "transaction simulation failed: invalid account sequence";
    const { submitter, sendTransaction } = buildSubmitter({
      simulate: simulationSuccess({ error }),
    });

    const outcome = await submitter.submit(worker, ARGS);

    expectFailed(outcome, { reason: error, retryable: true });
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it("pins today's result for a host budget error: contract_rejected, not retryable", async () => {
    // Soroban prefixes every host failure with "HostError", including budget
    // and storage errors that are not the contract saying no. CONTRACT_REJECTION
    // matches the prefix, so these are classified as contract_rejected and
    // never retried. Pinned here as current behavior, not endorsed.
    const error = "HostError: Error(Budget, ExceededLimit)";
    const simulation = simulationSuccess({ error });
    const { submitter } = buildSubmitter({ simulate: simulation });

    const outcome = await submitter.submit(worker, ARGS);

    expect(outcome).toEqual({ status: "contract_rejected", reason: error, simulation });
  });
});
