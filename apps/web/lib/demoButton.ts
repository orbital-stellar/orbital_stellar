/** What the "Fire test event" button shows for the demo config request. */
export type DemoConfigState = "loading" | "configured" | "unconfigured" | "failed";

export function demoButtonState(
  config: DemoConfigState,
  firing: boolean,
): { disabled: boolean; label: string; note: string | null } {
  const quickPicks = "Pick USDC, EURC or AQUA above to watch live events instead.";
  if (config === "loading") return { disabled: true, label: "Checking…", note: null };
  if (config === "unconfigured") {
    return {
      disabled: true,
      label: "Test events are off on this site",
      note: `Test events are off on this site. ${quickPicks}`,
    };
  }
  if (config === "failed") {
    return {
      disabled: true,
      label: "Test events are unavailable",
      note: `We could not check whether test events work right now. ${quickPicks}`,
    };
  }
  return { disabled: firing, label: firing ? "Firing…" : "🔥 Fire test event", note: null };
}
