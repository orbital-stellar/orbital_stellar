// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Feed } from "../src/Feed.js";

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 0;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Feed", () => {
  it("shows the connection state and then a payment", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const address = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
    render(<Feed serverUrl="http://server" address={address} />);
    expect(screen.getByRole("status").textContent).toBe("Connecting…");

    const source = FakeEventSource.instances[0]!;
    expect(source.url).toBe(`http://server/events/${address}`);
    act(() => {
      source.onopen?.();
      source.onmessage?.({
        data: JSON.stringify({
          type: "payment.received",
          amount: "5",
          asset: "XLM",
          from: "GA",
          to: address,
          timestamp: "2026-12-23T00:00:00Z",
        }),
      });
    });
    expect(screen.getByText(`5 XLM from GA to ${address}`)).toBeTruthy();
  });
});
