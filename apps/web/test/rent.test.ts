import {
  Account,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getReceipt,
  prepare,
  readableError,
  submit,
  toCall,
  toExtensionLine,
  toReceiptLine,
} from "@/lib/rent";
import { cardCheckoutUrl, cardPaymentsEnabled, signMoonPayUrl } from "@/lib/rentCard";
import {
  extensionPrice,
  extensionTarget,
  monthlyPrice,
  priceFor,
  renewalsCovered,
  suggestedLimit,
} from "@/lib/rentPlan";
import {
  EARLIER_EXTENDERS,
  MAX_LEDGERS,
  RENT_EXTENDERS,
  describeDays,
  formatXlm,
  parseXlm,
} from "@/lib/rentShared";
import EXTENSION from "./fixtures/rentExtension.json";

const XLM = 10_000_000n;
const ACCOUNT = "GBQ52NQ4SWIX3MH74WVLNY6ACJWFUOWJZX57DPJ3BJYG3GNXOS337LMF";
const TARGET = "CDJGK3KJMLQK6EVGOMIOQT35IFT2BTDVWC4ICEAXR7WBFTDGOP7FGXCV";

describe("XLM amounts", () => {
  it("converts exactly, including the smallest unit", () => {
    expect(parseXlm("0.0000001")).toBe(1n);
    expect(parseXlm(" 12.5 ")).toBe(125_000_000n);
    expect(formatXlm(125_000_000n)).toBe("12.5");
    expect(formatXlm(12_345_678_901n, 7)).toBe("1,234.5678901");
  });

  it("refuses what is not an amount instead of guessing", () => {
    for (const bad of ["", "-1", "1e3", "1,000", "0.00000001", "abc"]) {
      expect(parseXlm(bad)).toBeNull();
    }
  });
});

describe("planning", () => {
  const tank = { usage: 0n, balance: 0n, autopay: 0n, ownerSavings: 0n, period: 30 * 17_280 };

  it("prices any period from the monthly price", () => {
    expect(priceFor(10n * XLM, 90)).toBe(30n * XLM);
    expect(suggestedLimit(10n * XLM, 90)).toBe(60n * XLM);
  });

  it("counts only renewals that can be paid in full", () => {
    expect(renewalsCovered({ ...tank, usage: 15n * XLM, balance: 14n * XLM }, 10n * XLM)).toBe(2);
    expect(renewalsCovered({ ...tank, ownerSavings: 100n * XLM }, 10n * XLM)).toBe(0);
    const saving = { ...tank, autopay: 10n * XLM, ownerSavings: 25n * XLM, usage: 5n * XLM };
    expect(renewalsCovered(saving, 10n * XLM)).toBe(3);
    expect(renewalsCovered({ ...saving, autopay: 4n * XLM }, 10n * XLM)).toBe(0);
  });

  it("adds time to what is left, and stops at the network's limit", () => {
    const day = 17_280;
    expect(extensionTarget([40 * day, 28 * day], 30)).toBe(58 * day);
    expect(extensionTarget([28 * day], 180)).toBe(MAX_LEDGERS);
    expect(extensionTarget([MAX_LEDGERS - day + 1], 30)).toBeNull();
  });

  it("charges only for the entries an extension reaches", () => {
    const day = 17_280;
    const entries = [
      { left: 10 * day, monthly: 3n * XLM },
      { left: 25 * day, monthly: 30n * XLM },
      { left: MAX_LEDGERS, monthly: null },
    ];
    expect(extensionPrice(entries, 20 * day)).toBe(1n * XLM);
    expect(extensionPrice(entries, 40 * day)).toBe(18n * XLM);
    expect(monthlyPrice(entries)).toBeNull();
    expect(monthlyPrice(entries.slice(0, 2))).toBe(33n * XLM);
  });

  it("never rounds the time left up", () => {
    expect(describeDays(17_280 * 2 - 1)).toBe("1 day");
    expect(describeDays(17_279)).toBe("less than a day");
  });
});

describe("rent transactions", () => {
  it("refuses bad input before touching the network", async () => {
    const tooLong = { action: "set_terms", tank: 0, periodDays: 181, maxReward: "1" } as const;
    await expect(toCall(ACCOUNT, tooLong)).rejects.toThrow("between 1 and 180 days");
    await expect(toCall(ACCOUNT, { action: "pay", tank: 0, amount: "-5" })).rejects.toThrow("XLM");
    await expect(toCall(ACCOUNT, { action: "pay", tank: -1, amount: "5" })).rejects.toThrow("tank");
    await expect(toCall(ACCOUNT, { action: "steal" } as never)).rejects.toThrow("Unknown action");
  });

  it("refuses an extension it cannot make sense of", async () => {
    const good = { action: "extend", contract: TARGET, days: 30, network: "mainnet" } as const;
    for (const days of [0, 181, 1.5, "30"]) {
      const bad = { ...good, days } as typeof good;
      await expect(prepare(ACCOUNT, bad)).rejects.toThrow("between 1 and 180 days");
    }
    const elsewhere = { ...good, network: "futurenet" } as never;
    await expect(prepare(ACCOUNT, elsewhere)).rejects.toThrow("Choose a network");
    await expect(prepare(ACCOUNT, { ...good, contract: ACCOUNT })).rejects.toThrow("contract ID");
  });

  it("only relays rent payments", async () => {
    const pair = Keypair.random();
    const build = (op: xdr.Operation, networkPassphrase = Networks.TESTNET): string => {
      const tx = new TransactionBuilder(new Account(pair.publicKey(), "1"), {
        fee: BASE_FEE,
        networkPassphrase,
      })
        .addOperation(op)
        .setTimeout(60)
        .build();
      tx.sign(pair);
      return tx.toXDR();
    };
    const payment = Operation.payment({ destination: ACCOUNT, asset: Asset.native(), amount: "1" });
    for (const op of [payment, new Contract(TARGET).call("renew")]) {
      await expect(submit(build(op))).rejects.toThrow("Only rent transactions");
      const onMainnet = submit(build(op, Networks.PUBLIC), "mainnet");
      await expect(onMainnet).rejects.toThrow("Only rent transactions");
    }
    // The testnet contract means nothing on mainnet.
    const extend = new Contract(RENT_EXTENDERS.testnet!).call("extend");
    const elsewhere = submit(build(extend, Networks.PUBLIC), "mainnet");
    await expect(elsewhere).rejects.toThrow("Only rent transactions");
    await expect(submit("not xdr")).rejects.toThrow("could not be read");
  });

  it("tells a missing balance apart from a missing share", () => {
    const error = "HostError: Error(Contract, #10)";
    expect(readableError(error, "pay")).toContain("enough XLM");
    expect(readableError(error, "approve")).toContain("money in this tank");
  });
});

describe("receipts", () => {
  afterEach(() => vi.restoreAllMocks());

  it("credits Orbital only when Orbital's own contract recorded the extension", async () => {
    const entry = (key: string, value: number) =>
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol(key),
        val: nativeToScVal(value, { type: "u32" }),
      });
    const extendedBy = (contract: string) =>
      new xdr.ContractEvent({
        ext: new xdr.ExtensionPoint(0),
        contractId: new Contract(contract).address().toScAddress().contractId(),
        type: xdr.ContractEventType.contract(),
        body: new xdr.ContractEventBody(
          0,
          new xdr.ContractEventV0({
            topics: [
              xdr.ScVal.scvSymbol("extended"),
              nativeToScVal(TARGET, { type: "address" }),
              nativeToScVal(ACCOUNT, { type: "address" }),
            ],
            data: xdr.ScVal.scvMap([entry("extended_at", 100), entry("live_until", 200)]),
          }),
        ),
      });
    const receiptFor = async (events: xdr.ContractEvent[]) => {
      vi.spyOn(rpc.Server.prototype, "getTransaction").mockResolvedValue({
        status: "SUCCESS",
        ledger: 100,
        createdAt: 0,
        envelopeXdr: xdr.TransactionEnvelope.fromXDR(EXTENSION.envelope, "base64"),
        resultMetaXdr: xdr.TransactionMeta.fromXDR(EXTENSION.meta, "base64"),
        events: { contractEventsXdr: [events] },
      } as never);
      return getReceipt("0".repeat(64), "testnet");
    };

    const ours = await receiptFor([extendedBy(RENT_EXTENDERS.testnet!)]);
    expect(ours?.throughOrbital).toBe(true);
    // Orbital's earlier contract still counts, so its receipts stay valid.
    const earlier = await receiptFor([extendedBy(EARLIER_EXTENDERS.testnet[0]!)]);
    expect(earlier?.throughOrbital).toBe(true);
    expect(ours?.lines).toEqual([
      { kind: "extended", target: TARGET, account: ACCOUNT, renewedAt: 100, liveUntil: 200 },
    ]);
    // A copy of the event from someone else's contract, and no event at all.
    expect((await receiptFor([extendedBy(TARGET)]))?.throughOrbital).toBe(false);
    expect((await receiptFor([]))?.throughOrbital).toBe(false);
  });

  it("shows whose money paid for a renewal", () => {
    const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
    const u32 = (v: number) => nativeToScVal(v, { type: "u32" });
    const entry = (key: string, val: xdr.ScVal) =>
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val });
    const line = toReceiptLine(
      [
        xdr.ScVal.scvSymbol("renewed"),
        nativeToScVal(2n, { type: "u64" }),
        nativeToScVal(TARGET, { type: "address" }),
      ],
      xdr.ScVal.scvMap([
        entry("from_funders", i128(0n)),
        entry("from_savings", i128(95_152_116n)),
        entry("from_usage", i128(5_000_000n)),
        entry("keeper", nativeToScVal(ACCOUNT, { type: "address" })),
        entry("live_until", u32(7_459_859)),
        entry("renewed_at", u32(6_423_059)),
        entry("reward", i128(100_152_116n)),
      ]),
    );
    expect(line).toEqual({
      kind: "renewed",
      tank: 2,
      target: TARGET,
      account: ACCOUNT,
      amount: "100152116",
      sources: { usage: "5000000", funders: "0", savings: "95152116" },
      renewedAt: 6_423_059,
      liveUntil: 7_459_859,
    });
  });

  it("shows the rent really charged for a direct extension", () => {
    // Testnet transaction 3051cd1af7be67387b964f78f677b02d1cdfb7f251f68aaca10645a84986ba40.
    const envelope = xdr.TransactionEnvelope.fromXDR(EXTENSION.envelope, "base64");
    const meta = xdr.TransactionMeta.fromXDR(EXTENSION.meta, "base64");
    expect(toExtensionLine(envelope, meta, 6435597, "testnet")).toEqual({
      kind: "extended",
      target: "CB6OWQZG6MUYGKAVPZ3FSK7KTD4RBIOEBXYKST3QXBEV5CNDLKZZDSIH",
      account: "GDTJGHCBWR4SVYPCTAWFUYTE5GU77G67QIH7GS6XIQH7C4PUGWTQVXIA",
      amount: "431872",
      added: 17_281,
      renewedAt: 6435597,
      liveUntil: 7477465,
    });
  });

  it("ignores events it does not know", () => {
    expect(toReceiptLine([xdr.ScVal.scvSymbol("other")], xdr.ScVal.scvVoid())).toBeNull();
  });
});

describe("card payments", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("signs the way MoonPay's published example does", () => {
    const query =
      "?apiKey=pk_test_DocsVector00&currencyCode=eth&walletAddress=0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe";
    const signed = signMoonPayUrl(`https://buy.moonpay.com/${query}`, "sk_test_DocsVector00");
    expect(new URL(signed).searchParams.get("signature")).toBe(
      "oIJxSghyzll/BLhUFdQZhkxf7DAS8REFaWr/ibO+K8Q=",
    );
  });

  it("buys enough for the costs on top of the amount asked for", () => {
    vi.stubEnv("MOONPAY_PUBLISHABLE_KEY", "pk_test_x");
    vi.stubEnv("MOONPAY_SECRET_KEY", "sk_test_x");
    const url = new URL(cardCheckoutUrl(ACCOUNT, 50, "http://localhost/rent/1/pay")!);
    expect(url.searchParams.get("quoteCurrencyAmount")).toBe("52");
    expect(url.searchParams.get("walletAddress")).toBe(ACCOUNT);
    expect(url.searchParams.has("redirectURL")).toBe(false);
  });

  it("stays off with no keys, or keys that sell real XLM to a testnet tank", () => {
    vi.stubEnv("MOONPAY_PUBLISHABLE_KEY", "");
    vi.stubEnv("MOONPAY_SECRET_KEY", "");
    expect(cardPaymentsEnabled()).toBe(false);
    vi.stubEnv("MOONPAY_PUBLISHABLE_KEY", "pk_live_x");
    vi.stubEnv("MOONPAY_SECRET_KEY", "sk_live_x");
    expect(cardPaymentsEnabled()).toBe(false);
  });
});
