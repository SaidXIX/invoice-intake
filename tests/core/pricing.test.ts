import { describe, expect, it } from "vitest";
import { estimateCost } from "../../src/core/pricing.js";

describe("estimateCost", () => {
  it("prices each token type at its own rate", () => {
    const cost = estimateCost("claude-opus-5-5", {
      inputTokens: 412,
      outputTokens: 690,
      cacheReadInputTokens: 1650,
      cacheCreationInputTokens: 0,
    });
    // 412×4 + 690×20 + 1650×0.20 = 15 778 USD per million tokens
    expect(cost?.costUsd.toFixed(6)).toBe("0.015778");
    // (412 + 1650)×4 + 690×20 = 22 048
    expect(cost?.costWithoutCacheUsd.toFixed(6)).toBe("0.022048");
  });

  it("charges cache writes at the write rate", () => {
    const cost = estimateCost("claude-opus-5-5", { inputTokens: 100, outputTokens: 0, cacheCreationInputTokens: 1000 });
    expect(cost?.costUsd.toFixed(6)).toBe("0.005400");
    expect(cost?.costWithoutCacheUsd.toFixed(6)).toBe("0.004400");
  });

  it("treats missing cache fields as zero", () => {
    const cost = estimateCost("claude-opus-5-5", { inputTokens: 1000, outputTokens: 100 });
    expect(cost?.costUsd.toFixed(6)).toBe("0.006000");
    expect(cost?.costUsd.eq(cost.costWithoutCacheUsd)).toBe(true);
  });

  it("returns null for an unknown model or when no usage was reported", () => {
    expect(estimateCost("unknown-model", { inputTokens: 10, outputTokens: 10 })).toBeNull();
    expect(estimateCost("constructor", { inputTokens: 10, outputTokens: 10 })).toBeNull();
    expect(estimateCost("claude-opus-5-5", {})).toBeNull();
  });

  it("accepts a custom price table", () => {
    const cost = estimateCost(
      "local-model",
      { inputTokens: 1_000_000, outputTokens: 1_000_000 },
      { "local-model": { input: "1", output: "2", cacheWrite: "1", cacheRead: "0.1" } },
    );
    expect(cost?.costUsd.toFixed(2)).toBe("3.00");
  });
});
