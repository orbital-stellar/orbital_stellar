import { expect, describe, it, vi, beforeEach } from "vitest";
import { normalizeContractEvent } from "../src/EventEngine.js";

describe("Soroban Event Normalizer Utility Suite", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("should process a representative testnet event sample into a typed ContractEmittedEvent", () => {
    const mockTestnetEvent = {
      type: "contract",
      ledger: 485921,
      ledgerClosedAt: "2026-05-31T09:00:00Z",
      contractId: "CBB76TESTNETCONTRACTIDXXXXXXXXXXXXXXXYZZZZZZZZZZ",
      id: "000000123456789-00001",
      pagingToken: "000000123456789-00001",
      topic: ["transfer", "G...", "G..."],
      value: "AAAAEAAAAA5VbW91bnQAAAAAAA==",
      inSuccessfulContractCall: true,
      txHash: "f1a2b3c4d5e6f7a8b9c0f1a2b3c4d5e6f7a8b9c0f1a2b3c4d5e6f7a8b9c01234",
    };

    const result = normalizeContractEvent(mockTestnetEvent);

    expect(result).not.toBeNull();
    expect(result!.type).toBe("contract.emitted");
    expect(result!.id).toBe("000000123456789-00001");
    expect(result!.pagingToken).toBe("000000123456789-00001");
    expect(result!.contractId).toBe("CBB76TESTNETCONTRACTIDXXXXXXXXXXXXXXXYZZZZZZZZZZ");

    const emittedEvent = result as any;
    expect(emittedEvent.topics).toEqual(["transfer", "G...", "G..."]);
    expect(emittedEvent.value).toBe("AAAAEAAAAA5VbW91bnQAAAAAAA==");
    expect(emittedEvent.raw).toStrictEqual(mockTestnetEvent);
  });

  it("does not call an event failed when the RPC did not say", () => {
    const event = {
      type: "contract",
      ledger: 6449532,
      ledgerClosedAt: "2026-12-26T07:48:40Z",
      contractId: "CBGPM7FULEXM2WO4USIPC6XDJXKFUODU3EFAOVUZTJRAW4EJ2ZUA7PBJ",
      id: "0027700529014542336-0000000000",
      pagingToken: "0027700529014542336-0000000000",
      topic: ["AAAADwAAAARwaW5n"],
      value: "AAAAAwAAABM=",
      txHash: "16b7fc46666b9412a1f76ce86e6301ca54125d038b632531036d1108ac2d1219",
    };
    expect(normalizeContractEvent(event)).not.toHaveProperty("inSuccessfulContractCall");
    for (const reported of [true, false]) {
      const result = normalizeContractEvent({ ...event, inSuccessfulContractCall: reported });
      expect(result).toHaveProperty("inSuccessfulContractCall", reported);
    }
  });

  it("should output null and log a warning for broken payloads instead of throwing", () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    const brokenPayload = {
      type: "contract",
      ledger: 485921,
    };

    const result = normalizeContractEvent(brokenPayload, logger);

    expect(result).toBeNull();
    expect(logger.warn).toHaveBeenCalled();
  });
});
