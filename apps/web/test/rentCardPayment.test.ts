import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as cards from "@/components/rent/cardAccount";
import { settleCardPayment } from "@/components/rent/client";

vi.mock("@/components/rent/cardAccount");

const SENT = { hash: "ab".repeat(32), xdr: "signed", expiresAt: 1_000 };
const account = (sent?: typeof SENT) => ({ address: "GTEST", key: {} as CryptoKey, sent });

/** Answers the site's API by path, and records what was asked for. */
function api(answers: Record<string, unknown>): string[] {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
    const path = url.replace("/api/rent/", "").split("/")[0]!;
    asked.push(init?.body ? `${path} ${init.body}` : path);
    if (!(path in answers)) return Response.json({ message: `no ${path}` }, { status: 400 });
    return Response.json(answers[path]);
  });
  return asked;
}

beforeEach(() => {
  vi.stubGlobal("navigator", {
    locks: { request: (_: string, __: unknown, run: (lock: object) => unknown) => run({}) },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("a card payment after the page was reopened", () => {
  it("waits quietly while no money has arrived", async () => {
    vi.mocked(cards.savedCardAccount).mockResolvedValue(account());
    api({ account: { balance: "0" } });
    expect(await settleCardPayment(3)).toBeNull();
  });

  it("goes to the receipt of a payment that went through, keeping it until shown", async () => {
    vi.mocked(cards.savedCardAccount).mockResolvedValue(account(SENT));
    const asked = api({ transaction: { status: "success", networkTime: 900 } });
    expect(await settleCardPayment(3)).toBe(SENT.hash);
    expect(asked).toEqual(["transaction"]);
    expect(cards.forgetCardAccount).not.toHaveBeenCalled();
  });

  it("sends the same transaction again while it can still go through, never a second", async () => {
    vi.mocked(cards.savedCardAccount).mockResolvedValue(account(SENT));
    const asked = api({
      transaction: { status: "unknown", networkTime: 1_000 },
      submit: { hash: SENT.hash, result: null },
    });
    expect(await settleCardPayment(3)).toBe(SENT.hash);
    expect(asked).toEqual(["transaction", 'submit {"xdr":"signed"}']);
  });

  it("starts a new payment only once the first one failed or expired", async () => {
    vi.mocked(cards.savedCardAccount).mockResolvedValue(account(SENT));
    for (const transaction of [
      { status: "failed", networkTime: 900 },
      { status: "unknown", networkTime: 1_001 },
    ]) {
      const asked = api({ transaction, account: { balance: "520000000" } });
      await expect(settleCardPayment(3)).rejects.toThrow("no prepare");
      expect(asked.at(-1)).toContain("prepare");
    }
  });

  it("still finds the payment after the network has dropped its details", async () => {
    vi.mocked(cards.savedCardAccount).mockResolvedValue(account(SENT));
    api({
      transaction: { status: "unknown", networkTime: 9_999 },
      account: { balance: "14990951" },
    });
    expect(await settleCardPayment(3)).toBe(SENT.hash);
    expect(cards.forgetCardAccount).toHaveBeenCalledWith(3);
  });
});
