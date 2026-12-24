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
  xdr,
} from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readableError, submit, toCall, toReceiptLine } from "@/lib/rent";
import { cardCheckoutUrl, cardPaymentsEnabled, signMoonPayUrl } from "@/lib/rentCard";
import { priceFor, renewalsCovered, suggestedLimit } from "@/lib/rentPlan";
import { describeDays, formatXlm, parseXlm } from "@/lib/rentShared";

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

  it("only relays calls to the rent contract", async () => {
    const pair = Keypair.random();
    const build = (op: xdr.Operation): string => {
      const tx = new TransactionBuilder(new Account(pair.publicKey(), "1"), {
        fee: BASE_FEE,
        networkPassphrase: Networks.TESTNET,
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
    }
    await expect(submit("not xdr")).rejects.toThrow("could not be read");
  });

  it("tells a missing balance apart from a missing share", () => {
    const error = "HostError: Error(Contract, #10)";
    expect(readableError(error, "pay")).toContain("enough XLM");
    expect(readableError(error, "approve")).toContain("money in this tank");
  });
});

describe("receipts", () => {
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
