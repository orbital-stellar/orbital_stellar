import { render, act, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  __getConnectionPoolSizeForTests,
  __resetConnectionPoolForTests,
} from "../src/connectionPool.ts";
import { useContractEvent, type EventState, type UseContractEventConfig } from "../src/index.ts";

// Same stub as useContractEvent.test.tsx, plus lastEventId on messages and
// helpers for raw (unparseable) messages and errors.
class MockEventSource {
  static instances: MockEventSource[] = [];

  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: string; lastEventId?: string }) => void) | null = null;
  closeCount = 0;

  constructor(public url: string) {
    MockEventSource.instances.push(this);
    setTimeout(() => this.onopen?.(), 0);
  }

  close() {
    this.closeCount++;
  }

  emit(data: unknown, lastEventId?: string) {
    this.onmessage?.({ data: JSON.stringify(data), lastEventId });
  }

  emitRaw(data: string) {
    this.onmessage?.({ data });
  }
}

globalThis.EventSource = MockEventSource as unknown as typeof EventSource;

const SERVER = "https://events.example.com";
const CONTRACT = "C123";

function emitted(overrides: Record<string, unknown> = {}) {
  return {
    type: "contract.emitted",
    contractId: CONTRACT,
    topics: ["transfer", "owner"],
    data: "payload",
    timestamp: "2026-06-26T17:29:03Z",
    ...overrides,
  };
}

const invoked = {
  type: "contract.invoked",
  contractId: CONTRACT,
  function: "hello",
  args: [],
  timestamp: "2026-06-26T17:30:00Z",
};

let latest: EventState<any>;

function Harness(props: Partial<UseContractEventConfig>) {
  latest = useContractEvent({ serverUrl: SERVER, contractId: CONTRACT, ...props });
  return null;
}

const source = (i = 0) => MockEventSource.instances[i]!;

async function opened() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

afterEach(() => {
  __resetConnectionPoolForTests();
  MockEventSource.instances = [];
  cleanup();
});

describe("useContractEvent: event filtering", () => {
  test("drops a contract.emitted event missing a requested topic, and onEvent still sees it", async () => {
    const onEvent = vi.fn();
    render(<Harness topics={["transfer", "burn"]} onEvent={onEvent} />);
    await opened();

    act(() => source().emit(emitted({ topics: ["transfer"] })));

    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(latest.event).toBeNull();
  });

  test("matches topics regardless of order and allows extra topics", async () => {
    render(<Harness topics={["owner", "transfer"]} />);
    await opened();

    const event = emitted({ topics: ["transfer", "extra", "owner"] });
    act(() => source().emit(event));

    expect(latest.event).toEqual(event);
  });

  test("drops an event the user filter rejects and keeps the previous one", async () => {
    const filter = vi.fn((ev: { data?: unknown }) => ev.data !== "reject-me");
    render(<Harness filter={filter as UseContractEventConfig["filter"]} />);
    await opened();

    const first = emitted({ data: "keep" });
    act(() => source().emit(first));
    act(() => source().emit(emitted({ data: "reject-me" })));

    expect(filter).toHaveBeenCalledTimes(2);
    expect(latest.event).toEqual(first);
  });

  test("drops an event whose data fails the schema and keeps the previous one", async () => {
    const schema = {
      safeParse: (data: unknown) =>
        data === "valid" ? { success: true as const, data } : { success: false as const },
    };
    render(<Harness schema={schema} />);
    await opened();

    const valid = emitted({ data: "valid" });
    act(() => source().emit(valid));
    expect(latest.event).toEqual(valid);

    act(() => source().emit(emitted({ data: "invalid" })));
    expect(latest.event).toEqual(valid);
  });

  test("updates state when the schema passes, with lastEventAt from the event", async () => {
    const safeParse = vi.fn((data: unknown) => ({ success: true as const, data }));
    render(<Harness schema={{ safeParse }} />);
    await opened();

    const event = emitted({ data: { amount: "10" }, timestamp: "2026-06-27T00:00:00Z" });
    act(() => source().emit(event));

    expect(safeParse).toHaveBeenCalledWith({ amount: "10" });
    expect(latest.event).toEqual(event);
    expect(latest.lastEventAt).toBe("2026-06-27T00:00:00Z");
  });

  test("applies the topic check and schema to contract.emitted only", async () => {
    // Order on main: onEvent, topics, user filter, schema. The topic and
    // schema checks are both scoped to contract.emitted, so another event
    // type reaches state even when neither would pass it.
    const safeParse = vi.fn(() => ({ success: false as const }));
    render(<Harness topics={["transfer"]} schema={{ safeParse }} />);
    await opened();

    act(() => source().emit(invoked));

    expect(safeParse).not.toHaveBeenCalled();
    expect(latest.event).toEqual(invoked);
  });
});

describe("useContractEvent: connection lifecycle", () => {
  test("reports caughtUp: false when the stream reopens after an event id was seen", async () => {
    render(<Harness />);
    await opened();
    expect(latest).toMatchObject({ connected: true, caughtUp: true });

    act(() => source().emit(emitted(), "42"));
    act(() => source().onerror?.());
    expect(latest).toMatchObject({ connected: false, error: "Connection lost - retrying..." });

    // EventSource reconnects on its own and resumes from Last-Event-ID.
    act(() => source().onopen?.());
    expect(latest).toMatchObject({ connected: true, error: null, caughtUp: false });

    act(() => source().emit(emitted({ data: "next" }), "43"));
    expect(latest.caughtUp).toBe(true);
  });

  test("reports caughtUp: true on a reopen when no event id was seen", async () => {
    render(<Harness />);
    await opened();

    act(() => source().emit(emitted()));
    act(() => source().onerror?.());
    act(() => source().onopen?.());

    expect(latest).toMatchObject({ connected: true, caughtUp: true });
  });

  test("sets an error on an unparseable message and keeps the previous event", async () => {
    render(<Harness />);
    await opened();
    const event = emitted();
    act(() => source().emit(event));

    act(() => source().emitRaw("{not json"));

    expect(latest.error).toBe("Failed to parse event");
    expect(latest.event).toEqual(event);
  });

  test("reconnects with the new token when tokenProvider resolves", async () => {
    const tokenProvider = vi.fn(async () => "fresh-token");
    render(<Harness token="old-token" tokenProvider={tokenProvider} />);
    await opened();
    expect(source(0).url).toContain("token=old-token");

    await act(async () => {
      source(0).emit({ type: "auth_expired" });
    });
    await opened();

    expect(tokenProvider).toHaveBeenCalledTimes(1);
    expect(source(0).closeCount).toBe(1);
    expect(MockEventSource.instances).toHaveLength(2);
    expect(source(1).url).toContain("token=fresh-token");
    expect(latest).toMatchObject({ connected: true, error: null });
  });

  test("sets 'Token refresh failed' when tokenProvider rejects", async () => {
    const tokenProvider = vi.fn(async () => {
      throw new Error("refresh endpoint down");
    });
    render(<Harness token="old-token" tokenProvider={tokenProvider} />);
    await opened();

    await act(async () => {
      source().emit({ type: "auth_expired" });
    });

    expect(tokenProvider).toHaveBeenCalledTimes(1);
    expect(latest.error).toBe("Token refresh failed");
    expect(MockEventSource.instances).toHaveLength(1);
  });

  test("sets 'Token expired' and disconnects when there is no tokenProvider", async () => {
    render(<Harness token="old-token" />);
    await opened();

    act(() => source().emit({ type: "auth_expired" }));

    expect(latest).toMatchObject({ connected: false, error: "Token expired" });
    expect(MockEventSource.instances).toHaveLength(1);
  });
});

describe("useContractEvent: paused by visibility", () => {
  let originalVisibilityState: DocumentVisibilityState;

  beforeEach(() => {
    vi.useFakeTimers();
    originalVisibilityState = document.visibilityState;
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, "visibilityState", {
      value: originalVisibilityState,
      writable: true,
      configurable: true,
    });
  });

  test("goes to connected: false and releases the connection once hidden past hideAfterMs", async () => {
    render(<Harness hideAfterMs={5000} />);
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(latest.connected).toBe(true);
    expect(__getConnectionPoolSizeForTests()).toBe(1);

    act(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "hidden",
        writable: true,
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(latest.connected).toBe(false);
    expect(__getConnectionPoolSizeForTests()).toBe(0);
    expect(source(0).closeCount).toBe(1);
    // Paused, so no new connection is acquired.
    expect(MockEventSource.instances).toHaveLength(1);
  });
});
