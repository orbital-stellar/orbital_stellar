import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { checkWebhookCooldown } = vi.hoisted(() => ({
  checkWebhookCooldown: vi.fn(),
}));

vi.mock("@/lib/demo-limits", () => ({
  checkWebhookCooldown,
  clientIp: () => "203.0.113.9",
}));

import { GET, type SearchResult } from "@/app/api/docs/search/route";

function search(q?: string) {
  const url =
    q === undefined
      ? "http://localhost/api/docs/search"
      : `http://localhost/api/docs/search?q=${encodeURIComponent(q)}`;
  return GET(new NextRequest(url));
}

beforeEach(() => {
  checkWebhookCooldown.mockReset();
  checkWebhookCooldown.mockResolvedValue({ ok: true });
});

describe("/api/docs/search route (#1543)", () => {
  it("returns 429 with ceil(retryAfterMs / 1000) Retry-After header when rate-limited", async () => {
    checkWebhookCooldown.mockResolvedValue({
      ok: false,
      status: 429,
      body: { error: "Rate limit exceeded", retryAfterMs: 2501 },
    });

    const res = await search("installation");

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("3");
    const body = (await res.json()) as { error: string; retryAfterMs: number };
    expect(body.retryAfterMs).toBe(2501);
  });

  it("falls through and runs search when checkWebhookCooldown returns 503", async () => {
    checkWebhookCooldown.mockResolvedValue({
      ok: false,
      status: 503,
      body: { error: "Redis unconfigured" },
    });

    const res = await search("Installation");

    expect(res.status).toBe(200);
    const results = (await res.json()) as SearchResult[];
    expect(results.length).toBeGreaterThan(0);
    expect(results.some((r) => r.title.toLowerCase().includes("installation"))).toBe(true);
  });

  it("returns [] for missing, empty, or one-character trimmed queries", async () => {
    for (const q of [undefined, "", "   ", "a", "  x  "]) {
      const res = await search(q);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual([]);
    }
  });

  it("truncates queries longer than 128 characters before matching", async () => {
    // Leading spaces are trimmed before slicing to 128 chars; a 128-char query
    // that doesn't match anything returns [], whereas a 128-char prefix that
    // matches (padded beyond 128 chars with garbage) still matches.
    const base = "Installation";
    const resNormal = await search(base);
    const normalResults = (await resNormal.json()) as SearchResult[];
    expect(normalResults.length).toBeGreaterThan(0);

    // Build a >128 char string whose first 128 chars are a known phrase in a doc
    // by using the snippet of the first match (stripped of ellipsis).
    const cleanSnippet = normalResults[0]!.snippet.replace(/^…|…$/g, "");
    if (cleanSnippet.length >= 128) {
      const prefix128 = cleanSnippet.slice(0, 128);
      const padded = prefix128 + "ZZZZZ_BEYOND_128_CHARS_SHOULD_BE_IGNORED";
      const resPadded = await search(padded);
      const paddedResults = (await resPadded.json()) as SearchResult[];
      expect(paddedResults.length).toBeGreaterThan(0);
    } else {
      const longNoMatch = "a".repeat(200);
      const resLong = await search(longNoMatch);
      expect(resLong.status).toBe(200);
      expect(await resLong.json()).toEqual([]);
    }
  });

  it("ranks title matches above content-only matches and sets matchInTitle: true", async () => {
    const res = await search("Installation");
    expect(res.status).toBe(200);
    const results = (await res.json()) as SearchResult[];

    expect(results.length).toBeGreaterThan(0);
    expect(results[0]!.matchInTitle).toBe(true);
    expect(results[0]!.title.toLowerCase()).toContain("installation");

    // Once a non-title match appears, no title match may follow it.
    let seenNonTitle = false;
    for (const r of results) {
      if (!r.matchInTitle) {
        seenNonTitle = true;
      } else {
        expect(seenNonTitle).toBe(false);
      }
    }
  });

  it("returns at most 8 results and strips the internal score field", async () => {
    const res = await search("stellar");
    expect(res.status).toBe(200);
    const results = (await res.json()) as Record<string, unknown>[];

    expect(results.length).toBeGreaterThan(0);
    expect(results.length).toBeLessThanOrEqual(8);
    for (const r of results) {
      expect(r).not.toHaveProperty("score");
    }
  });

  it("builds snippets with ellipsis around content matches and first 140 chars + ellipsis for title-only matches", async () => {
    const res = await search("Installation");
    const results = (await res.json()) as SearchResult[];
    expect(results.length).toBeGreaterThan(0);

    for (const r of results) {
      expect(r.snippet.length).toBeGreaterThan(0);
      expect(r.snippet.endsWith("…") || r.snippet.startsWith("…") || r.snippet.length <= 180).toBe(
        true,
      );
    }

    // Verify title-only snippet rule: if any result matches title without containing the query in snippet,
    // its snippet is <= 141 chars (140 + '…') and ends with '…'.
    const titleOnly = results.find(
      (r) => r.matchInTitle && !r.snippet.toLowerCase().includes("installation"),
    );
    if (titleOnly) {
      expect(titleOnly.snippet.endsWith("…")).toBe(true);
      expect(titleOnly.snippet.length).toBeLessThanOrEqual(141);
    }
  });

  it("matches case-insensitively", async () => {
    const lowerRes = await search("installation");
    const upperRes = await search("INSTALLATION");
    const mixedRes = await search("InStAlLaTiOn");

    const lower = (await lowerRes.json()) as SearchResult[];
    const upper = (await upperRes.json()) as SearchResult[];
    const mixed = (await mixedRes.json()) as SearchResult[];

    expect(lower.length).toBeGreaterThan(0);
    expect(upper).toEqual(lower);
    expect(mixed).toEqual(lower);
  });
});
