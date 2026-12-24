import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useContractHealth } from "../src/contractHealth.ts";
import {
  __getConnectionPoolSizeForTests,
  __resetConnectionPoolForTests,
} from "../src/connectionPool.ts";

class MockEventSource {
  static instances: MockEventSource[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string; lastEventId: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    MockEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
  send(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame), lastEventId: "" });
  }
}

const A = "CAS3FL6TLZKDGGSISDBWGGPXT3NRR4DYTZD7YOD3HMYO6LTJUVGRVEAM";
const B = "CBGPM7FULEXM2WO4USIPC6XDJXKFUODU3EFAOVUZTJRAW4EJ2ZUA7PBJ";
const health = { type: "contract.health", contractId: A, status: "live", ledger: 10 };
const upgrade = { type: "contract.upgraded", contractId: A, impact: "breaking", changes: [] };

const source = (i = 0) => MockEventSource.instances[i]!;
let original: typeof globalThis.EventSource;

beforeEach(() => {
  original = globalThis.EventSource;
  globalThis.EventSource = MockEventSource as unknown as typeof EventSource;
  MockEventSource.instances = [];
});

afterEach(() => {
  globalThis.EventSource = original;
  __resetConnectionPoolForTests();
});

describe("useContractHealth", () => {
  it("connects to the contract's health stream", () => {
    renderHook(() =>
      useContractHealth({ serverUrl: "/api", contractId: A, network: "testnet", token: "a b" }),
    );
    expect(source().url).toBe(`/api/contract_health/${A}?network=testnet&token=a%20b`);
  });

  it("keeps the snapshot and the last event separately", () => {
    const onEvent = vi.fn();
    const { result } = renderHook(() =>
      useContractHealth({ serverUrl: "/api", contractId: A, onEvent }),
    );
    act(() => {
      source().onopen?.();
      source().send(health);
    });
    expect(result.current).toEqual({ health, lastEvent: null, connected: true, error: null });
    expect(onEvent).not.toHaveBeenCalled();

    act(() => source().send(upgrade));
    expect(result.current.health).toEqual(health);
    expect(result.current.lastEvent).toEqual(upgrade);
    expect(onEvent).toHaveBeenCalledExactlyOnceWith(upgrade);
  });

  it("keeps the last snapshot while reconnecting", () => {
    const { result } = renderHook(() => useContractHealth({ serverUrl: "/api", contractId: A }));
    act(() => {
      source().send(health);
      source().onerror?.();
    });
    expect(result.current).toMatchObject({
      health,
      connected: false,
      error: "Connection lost - retrying...",
    });
  });

  it("clears the previous contract's data when the contract changes", () => {
    const { result, rerender } = renderHook(
      ({ id }) => useContractHealth({ serverUrl: "/api", contractId: id }),
      { initialProps: { id: A } },
    );
    act(() => source().send(health));
    rerender({ id: B });
    expect(result.current.health).toBeNull();
    expect(source(0).closed).toBe(true);
    expect(source(1).url).toContain(B);
  });

  it("stays disconnected without a contract", () => {
    renderHook(() => useContractHealth({ serverUrl: "/api", contractId: null }));
    expect(MockEventSource.instances).toHaveLength(0);
  });

  it("shares one connection between components and closes it with the last", () => {
    const first = renderHook(() => useContractHealth({ serverUrl: "/api", contractId: A }));
    const second = renderHook(() => useContractHealth({ serverUrl: "/api", contractId: A }));
    expect(__getConnectionPoolSizeForTests()).toBe(1);
    first.unmount();
    expect(source().closed).toBe(false);
    second.unmount();
    expect(source().closed).toBe(true);
  });
});
