import { render, act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  __getConnectionPoolSizeForTests,
  __resetConnectionPoolForTests,
} from "../src/connectionPool.ts";
import {
  useStellarAddresses,
  useStellarEvent,
  type EventState,
  type UseAddressesOptions,
} from "../src/index.ts";

// Same stub as useStellarAddresses.test.tsx, plus helpers for raw
// (unparseable) messages.
class MockEventSource {
  static instances: MockEventSource[] = [];

  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  closeCount = 0;

  constructor(public url: string) {
    MockEventSource.instances.push(this);
    setTimeout(() => this.onopen?.(), 0);
  }

  close() {
    this.closeCount++;
  }

  emit(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }

  emitRaw(data: string) {
    this.onmessage?.({ data });
  }
}

globalThis.EventSource = MockEventSource as unknown as typeof EventSource;

const SERVER = "https://events.example.com";
const A = "GADDRA";
const B = "GADDRB";

const payment = {
  type: "payment.received",
  to: A,
  from: "GSENDER",
  amount: "10",
  asset: "XLM",
  timestamp: "2026-06-26T17:29:03Z",
};

let latest: Record<string, EventState>;

function Watcher({
  addresses = [A, B],
  options,
}: {
  addresses?: string[];
  options?: UseAddressesOptions;
}) {
  latest = useStellarAddresses(SERVER, addresses, options);
  return null;
}

/** The newest stub for an address (a token refresh opens a second one). */
function sourceFor(address: string): MockEventSource {
  const matches = MockEventSource.instances.filter((s) => s.url.includes(address));
  return matches[matches.length - 1]!;
}

async function opened() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const untouched = { connected: true, error: null, event: null };

afterEach(() => {
  __resetConnectionPoolForTests();
  MockEventSource.instances = [];
  cleanup();
});

describe("useStellarAddresses: setup", () => {
  test("opens no connection for an empty address list", async () => {
    render(<Watcher addresses={[]} />);
    await opened();

    expect(MockEventSource.instances).toHaveLength(0);
    expect(__getConnectionPoolSizeForTests()).toBe(0);
    expect(latest).toEqual({});
  });

  test("marks an address connected at once when the pool already holds its open connection", async () => {
    function Existing() {
      useStellarEvent(SERVER, A);
      return null;
    }
    render(<Existing />);
    await opened();
    expect(MockEventSource.instances).toHaveLength(1);

    // No timers run here: A is connected because acquire found an open
    // connection, B is still waiting for its own stream to open.
    render(<Watcher />);

    expect(MockEventSource.instances).toHaveLength(2);
    expect(latest[A]).toMatchObject({ connected: true, error: null });
    expect(latest[B]).toMatchObject({ connected: false });

    await opened();
    expect(latest[B]).toMatchObject({ connected: true });
  });
});

describe("useStellarAddresses: filters", () => {
  test.each([
    ["a string", "payment.sent"],
    ["an array", ["payment.sent", "trustline.created"]],
  ])(
    "drops an event not in the event filter given as %s, for that address only",
    async (_kind, event) => {
      render(<Watcher options={{ event }} />);
      await opened();

      const sent = { ...payment, type: "payment.sent" };
      act(() => sourceFor(B).emit(sent));
      act(() => sourceFor(A).emit(payment));

      expect(latest[A]).toMatchObject(untouched);
      expect(latest[B]).toMatchObject({ connected: true, event: sent });
    },
  );

  test("drops an event the user filter rejects, and onEvent still gets (address, event)", async () => {
    const onEvent = vi.fn();
    const filter = vi.fn((ev: { amount?: string }) => ev.amount !== "999");
    render(<Watcher options={{ onEvent, filter: filter as UseAddressesOptions["filter"] }} />);
    await opened();

    const kept = { ...payment, to: B };
    const rejected = { ...payment, amount: "999" };
    act(() => sourceFor(B).emit(kept));
    act(() => sourceFor(A).emit(rejected));

    // onEvent runs before the filters.
    expect(onEvent).toHaveBeenNthCalledWith(1, B, kept);
    expect(onEvent).toHaveBeenNthCalledWith(2, A, rejected);
    expect(latest[A]).toMatchObject(untouched);
    expect(latest[B]).toMatchObject({ event: kept, lastEventAt: kept.timestamp });
  });
});

describe("useStellarAddresses: failures stay on their own address", () => {
  test("a parse error on A sets A's error only", async () => {
    render(<Watcher />);
    await opened();
    act(() => sourceFor(A).emit(payment));

    act(() => sourceFor(A).emitRaw("{not json"));

    expect(latest[A]).toMatchObject({
      connected: true,
      error: "Failed to parse event",
      event: payment,
    });
    expect(latest[B]).toMatchObject(untouched);
  });

  test("a connection error on A disconnects A only", async () => {
    render(<Watcher />);
    await opened();

    act(() => sourceFor(A).onerror?.());

    expect(latest[A]).toMatchObject({ connected: false, error: "Connection lost - retrying..." });
    expect(latest[B]).toMatchObject(untouched);
  });

  test("auth expiry on A with a resolving provider reconnects with the new token", async () => {
    const tokenProvider = vi.fn(async () => "fresh-token");
    render(<Watcher options={{ token: "old-token", tokenProvider }} />);
    await opened();

    await act(async () => {
      sourceFor(A).emit({ type: "auth_expired" });
    });
    await opened();

    expect(tokenProvider).toHaveBeenCalledTimes(1);
    // The token is shared by the whole call, so both addresses move to it.
    expect(sourceFor(A).url).toContain("token=fresh-token");
    expect(sourceFor(B).url).toContain("token=fresh-token");
    expect(latest[A]).toMatchObject({ connected: true, error: null });
    expect(latest[B]).toMatchObject({ connected: true, error: null });
  });

  test("auth expiry on A with a rejecting provider sets 'Token refresh failed' on A only", async () => {
    const tokenProvider = vi.fn(async () => {
      throw new Error("refresh endpoint down");
    });
    render(<Watcher options={{ token: "old-token", tokenProvider }} />);
    await opened();

    await act(async () => {
      sourceFor(A).emit({ type: "auth_expired" });
    });

    expect(tokenProvider).toHaveBeenCalledTimes(1);
    expect(latest[A]).toMatchObject({ error: "Token refresh failed" });
    expect(latest[B]).toMatchObject(untouched);
    expect(MockEventSource.instances).toHaveLength(2);
  });

  test("auth expiry on A with no provider sets 'Token expired' and disconnects A only", async () => {
    render(<Watcher options={{ token: "old-token" }} />);
    await opened();

    act(() => sourceFor(A).emit({ type: "auth_expired" }));

    expect(latest[A]).toMatchObject({ connected: false, error: "Token expired" });
    expect(latest[B]).toMatchObject(untouched);
  });
});
