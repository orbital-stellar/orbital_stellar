import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  acquireWsConnection,
  __getWsPoolSizeForTests,
  __resetWsPoolForTests,
} from "../src/wsTransport.js";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  closeCount = 0;
  constructor(readonly url: string) {
    MockWebSocket.instances.push(this);
  }
  close() {
    this.closeCount++;
  }
}

(globalThis as unknown as { WebSocket: typeof MockWebSocket }).WebSocket = MockWebSocket;

const SERVER = "https://events.example.com";
const ADDRESS = "GABC123";

function makeSubscriber() {
  const opens: number[] = [];
  const events: unknown[] = [];
  const parseErrors: number[] = [];
  const errors: number[] = [];
  const authExpired: number[] = [];
  return {
    opens,
    events,
    parseErrors,
    errors,
    authExpired,
    sub: {
      onOpen: () => opens.push(1),
      onEvent: (e: unknown) => events.push(e),
      onParseError: () => parseErrors.push(1),
      onError: () => errors.push(1),
      onAuthExpired: () => authExpired.push(1),
    },
  };
}

describe("wsTransport auth expiry, parse errors, URL building, and reconnect guards", () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    __resetWsPoolForTests();
    vi.useFakeTimers();
  });

  afterEach(() => {
    __resetWsPoolForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("handles auth_expired message: sets connected false, notifies all subscribers' onAuthExpired, and skips onEvent", () => {
    const s1 = makeSubscriber();
    const s2 = makeSubscriber();
    const handle1 = acquireWsConnection({ serverUrl: SERVER, address: ADDRESS }, s1.sub);
    const handle2 = acquireWsConnection({ serverUrl: SERVER, address: ADDRESS }, s2.sub);

    const ws = MockWebSocket.instances[0]!;
    ws.onopen!();
    expect(handle1.connected).toBe(true);
    expect(handle2.connected).toBe(true);

    ws.onmessage!({ data: JSON.stringify({ type: "auth_expired" }) });

    expect(handle1.connected).toBe(false);
    expect(handle2.connected).toBe(false);
    expect(s1.authExpired).toHaveLength(1);
    expect(s2.authExpired).toHaveLength(1);
    expect(s1.events).toHaveLength(0);
    expect(s2.events).toHaveLength(0);
  });

  it("calls every subscriber's onParseError on invalid JSON message", () => {
    const s1 = makeSubscriber();
    const s2 = makeSubscriber();
    acquireWsConnection({ serverUrl: SERVER, address: ADDRESS }, s1.sub);
    acquireWsConnection({ serverUrl: SERVER, address: ADDRESS }, s2.sub);

    const ws = MockWebSocket.instances[0]!;
    ws.onmessage!({ data: "{not valid json" });

    expect(s1.parseErrors).toHaveLength(1);
    expect(s2.parseErrors).toHaveLength(1);
    expect(s1.events).toHaveLength(0);
    expect(s2.events).toHaveLength(0);
  });

  it("does not schedule a second reconnect timer when scheduleReconnect is triggered twice", () => {
    const { sub } = makeSubscriber();
    acquireWsConnection({ serverUrl: SERVER, address: ADDRESS }, sub);
    expect(MockWebSocket.instances).toHaveLength(1);

    const ws = MockWebSocket.instances[0]!;
    // Two back-to-back onclose events while a reconnect timer is already pending
    ws.onclose!();
    ws.onclose!();

    vi.advanceTimersByTime(5_000);
    expect(MockWebSocket.instances).toHaveLength(2);
  });

  it("clears the pending reconnect timer and empties the pool when the last subscriber unsubscribes", () => {
    const s1 = makeSubscriber();
    const s2 = makeSubscriber();
    const h1 = acquireWsConnection({ serverUrl: SERVER, address: ADDRESS }, s1.sub);
    const h2 = acquireWsConnection({ serverUrl: SERVER, address: ADDRESS }, s2.sub);
    expect(__getWsPoolSizeForTests()).toBe(1);

    // Drop the socket so a reconnect timer is pending
    MockWebSocket.instances[0]!.onclose!();

    // First unsubscribe leaves one subscriber; pool stays alive
    h1.unsubscribe();
    expect(__getWsPoolSizeForTests()).toBe(1);

    // Last subscriber unsubscribes while reconnect timer is pending
    h2.unsubscribe();
    expect(__getWsPoolSizeForTests()).toBe(0);

    vi.advanceTimersByTime(60_000);
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(__getWsPoolSizeForTests()).toBe(0);
  });

  it("does not open a new WebSocket if a reconnect timer fires after closedByClient was set", () => {
    const scheduledCallbacks: Array<() => void> = [];
    const origSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
      scheduledCallbacks.push(fn);
      return origSetTimeout(fn, ms);
    }) as typeof setTimeout);

    const { sub } = makeSubscriber();
    const handle = acquireWsConnection({ serverUrl: SERVER, address: ADDRESS }, sub);
    expect(MockWebSocket.instances).toHaveLength(1);

    // Trigger scheduleReconnect to capture the reconnect callback
    MockWebSocket.instances[0]!.onclose!();
    expect(scheduledCallbacks).toHaveLength(1);

    // Client intentionally closes the connection (sets closedByClient = true)
    handle.unsubscribe();
    expect(__getWsPoolSizeForTests()).toBe(0);

    // Even if the captured timer callback still runs afterward, closedByClient guards against opening a socket
    scheduledCallbacks[0]!();
    expect(MockWebSocket.instances).toHaveLength(1);

    // And a late onclose fired after unsubscribe also must not schedule a reconnect
    MockWebSocket.instances[0]!.onclose!();
    vi.advanceTimersByTime(60_000);
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it("reflects onopen and onerror via the handle's connected getter", () => {
    const { sub, errors } = makeSubscriber();
    const handle = acquireWsConnection({ serverUrl: SERVER, address: ADDRESS }, sub);

    expect(handle.connected).toBe(false);

    const ws = MockWebSocket.instances[0]!;
    ws.onopen!();
    expect(handle.connected).toBe(true);

    ws.onerror!();
    expect(handle.connected).toBe(false);
    expect(errors).toHaveLength(1);
  });

  it("converts http->ws, https->wss, and URL-encodes the token in ?token=", () => {
    const s1 = makeSubscriber();
    const s2 = makeSubscriber();
    const s3 = makeSubscriber();

    acquireWsConnection({ serverUrl: "http://localhost:4000", address: "GHTTP1" }, s1.sub);
    acquireWsConnection({ serverUrl: "https://events.example.com", address: "GHTTPS1" }, s2.sub);
    acquireWsConnection(
      {
        serverUrl: "https://events.example.com",
        address: "GTOKEN1",
        token: "tok+en/with=special&chars 123",
      },
      s3.sub,
    );

    expect(MockWebSocket.instances[0]!.url).toBe("ws://localhost:4000/events/GHTTP1");
    expect(MockWebSocket.instances[1]!.url).toBe("wss://events.example.com/events/GHTTPS1");
    expect(MockWebSocket.instances[2]!.url).toBe(
      `wss://events.example.com/events/GTOKEN1?token=${encodeURIComponent("tok+en/with=special&chars 123")}`,
    );
  });
});
