import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useStellarEvent } from "../src/index.ts";
import { __resetConnectionPoolForTests } from "../src/connectionPool.ts";
import type { NormalizedEvent } from "@orbital-stellar/pulse-core";

class MockEventSource {
  static instances: MockEventSource[] = [];

  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string; lastEventId?: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closeCount = 0;

  constructor(readonly url: string) {
    MockEventSource.instances.push(this);
  }

  close() {
    this.closeCount += 1;
  }

  emit(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  emitRaw(raw: string) {
    this.onmessage?.({ data: raw });
  }
}

const SERVER = "https://events.example.com";
const ADDRESS = "GABC123";

function makeEvent(type: string): NormalizedEvent {
  return {
    type,
    timestamp: "2026-12-20T00:00:00.000Z",
  } as unknown as NormalizedEvent;
}

function setDocumentVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", {
    value: state,
    writable: true,
    configurable: true,
  });
}

describe("useStellarEvent callbacks, error handling, token refresh, and visibility state", () => {
  let originalEventSource: typeof globalThis.EventSource;
  let originalVisibilityState: DocumentVisibilityState;

  beforeEach(() => {
    originalEventSource = globalThis.EventSource;
    originalVisibilityState = document.visibilityState;
    globalThis.EventSource = MockEventSource as unknown as typeof EventSource;
    MockEventSource.instances = [];
    setDocumentVisibility("visible");
    __resetConnectionPoolForTests();
  });

  afterEach(() => {
    __resetConnectionPoolForTests();
    globalThis.EventSource = originalEventSource;
    setDocumentVisibility(originalVisibilityState);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("ignores disallowed event types for a single event string and does not change state", () => {
    const { result } = renderHook(() =>
      useStellarEvent(SERVER, ADDRESS, { event: "payment.received" }),
    );
    const src = MockEventSource.instances[0]!;

    act(() => src.onopen?.());
    const snapshot = result.current;

    act(() => src.emit(makeEvent("account.created")));

    expect(result.current.event).toBeNull();
    expect(result.current.lastEventAt).toBeNull();
    expect(result.current).toEqual(snapshot);
  });

  it("ignores disallowed event types for an array of event types and allows listed types", () => {
    const { result } = renderHook(() =>
      useStellarEvent(SERVER, ADDRESS, { event: ["payment.received", "payment.sent"] }),
    );
    const src = MockEventSource.instances[0]!;

    act(() => src.onopen?.());
    act(() => src.emit(makeEvent("offer.created")));

    expect(result.current.event).toBeNull();
    expect(result.current.lastEventAt).toBeNull();

    act(() => src.emit(makeEvent("payment.sent")));
    expect(result.current.event?.type).toBe("payment.sent");
  });

  it("does not update state when user filter returns false", () => {
    const filter = vi.fn(() => false);
    const { result } = renderHook(() =>
      useStellarEvent(SERVER, ADDRESS, { event: "payment.received", filter }),
    );
    const src = MockEventSource.instances[0]!;

    act(() => src.onopen?.());
    const snapshot = result.current;

    act(() => src.emit(makeEvent("payment.received")));

    expect(filter).toHaveBeenCalledOnce();
    expect(result.current).toEqual(snapshot);
    expect(result.current.event).toBeNull();
  });

  it("sets error to 'Failed to parse event' when onParseError fires", () => {
    const { result } = renderHook(() => useStellarEvent(SERVER, ADDRESS));
    const src = MockEventSource.instances[0]!;

    act(() => src.onopen?.());
    expect(result.current.connected).toBe(true);
    expect(result.current.error).toBeNull();

    act(() => src.emitRaw("{not valid json"));

    expect(result.current.error).toBe("Failed to parse event");
    expect(result.current.connected).toBe(true);
  });

  it("sets connected false and error 'Connection lost - retrying...' when onError fires", () => {
    const { result } = renderHook(() => useStellarEvent(SERVER, ADDRESS));
    const src = MockEventSource.instances[0]!;

    act(() => src.onopen?.());
    expect(result.current.connected).toBe(true);

    act(() => src.onerror?.());

    expect(result.current.connected).toBe(false);
    expect(result.current.error).toBe("Connection lost - retrying...");
  });

  it("reconnects with the new token URL when onAuthExpired fires and tokenProvider resolves", async () => {
    const tokenProvider = vi.fn(async () => "fresh-token-456");
    const { result } = renderHook(() =>
      useStellarEvent(SERVER, ADDRESS, { token: "old-token-123", tokenProvider }),
    );

    expect(MockEventSource.instances).toHaveLength(1);
    expect(MockEventSource.instances[0]!.url).toContain("token=old-token-123");

    act(() => MockEventSource.instances[0]!.onopen?.());
    expect(result.current.connected).toBe(true);

    await act(async () => {
      MockEventSource.instances[0]!.emit({ type: "auth_expired" });
      await Promise.resolve();
    });

    expect(tokenProvider).toHaveBeenCalledOnce();
    expect(MockEventSource.instances).toHaveLength(2);
    expect(MockEventSource.instances[1]!.url).toContain("token=fresh-token-456");

    act(() => MockEventSource.instances[1]!.onopen?.());
    expect(result.current.connected).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it("sets error 'Token refresh failed' when onAuthExpired fires and tokenProvider rejects", async () => {
    const tokenProvider = vi.fn(async () => {
      throw new Error("refresh endpoint unreachable");
    });
    const { result } = renderHook(() =>
      useStellarEvent(SERVER, ADDRESS, { token: "old-token-123", tokenProvider }),
    );

    act(() => MockEventSource.instances[0]!.onopen?.());
    expect(result.current.connected).toBe(true);

    await act(async () => {
      MockEventSource.instances[0]!.emit({ type: "auth_expired" });
      await Promise.resolve();
    });

    expect(tokenProvider).toHaveBeenCalledOnce();
    expect(result.current.error).toBe("Token refresh failed");
    expect(result.current.connected).toBe(true);
    expect(MockEventSource.instances).toHaveLength(1);
  });

  it("sets connected false and error 'Token expired' when onAuthExpired fires with no tokenProvider", () => {
    const { result } = renderHook(() =>
      useStellarEvent(SERVER, ADDRESS, { token: "expired-token" }),
    );
    const src = MockEventSource.instances[0]!;

    act(() => src.onopen?.());
    expect(result.current.connected).toBe(true);

    act(() => src.emit({ type: "auth_expired" }));

    expect(result.current.connected).toBe(false);
    expect(result.current.error).toBe("Token expired");
    expect(MockEventSource.instances).toHaveLength(1);
  });

  it("starts hide timer immediately when the document is already hidden at mount", () => {
    vi.useFakeTimers();
    setDocumentVisibility("hidden");

    const { result } = renderHook(() => useStellarEvent(SERVER, ADDRESS, { hideAfterMs: 4000 }));

    expect(MockEventSource.instances).toHaveLength(1);
    act(() => MockEventSource.instances[0]!.onopen?.());
    expect(result.current.connected).toBe(true);

    // Still connected before hideAfterMs elapses
    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(result.current.connected).toBe(true);
    expect(MockEventSource.instances[0]!.closeCount).toBe(0);

    // Once hideAfterMs elapses, hook deactivates and closes the stream
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.connected).toBe(false);
    expect(MockEventSource.instances[0]!.closeCount).toBe(1);
  });

  it("clears the pending hide timer when the document switches from hidden back to visible", () => {
    vi.useFakeTimers();
    setDocumentVisibility("hidden");

    const { result } = renderHook(() => useStellarEvent(SERVER, ADDRESS, { hideAfterMs: 4000 }));

    act(() => MockEventSource.instances[0]!.onopen?.());
    expect(result.current.connected).toBe(true);

    // Advance partway through the mount-time hide timer, then become visible
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    act(() => {
      setDocumentVisibility("visible");
      document.dispatchEvent(new Event("visibilitychange"));
    });

    // Advancing well past the original hideAfterMs must NOT disconnect
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(result.current.connected).toBe(true);
    expect(MockEventSource.instances[0]!.closeCount).toBe(0);
    expect(MockEventSource.instances).toHaveLength(1);
  });
});
