import { describe, expect, it } from "vitest";
import { demoButtonState } from "../lib/demoButton";

describe("demoButtonState (#1463)", () => {
  it("is disabled and neutral while loading", () => {
    expect(demoButtonState("loading", false)).toEqual({
      disabled: true,
      label: "Checking…",
      note: null,
    });
  });

  it("is enabled when configured, and disabled while firing", () => {
    expect(demoButtonState("configured", false).disabled).toBe(false);
    expect(demoButtonState("configured", true)).toMatchObject({ disabled: true, label: "Firing…" });
  });

  it.each(["unconfigured", "failed"] as const)("explains itself when %s", (state) => {
    const button = demoButtonState(state, false);
    expect(button.disabled).toBe(true);
    expect(button.note).toContain("USDC, EURC or AQUA");
    expect(button.note).not.toMatch(/[A-Z]+_[A-Z_]+/);
  });
});
