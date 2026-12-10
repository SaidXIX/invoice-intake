import { Decimal } from "decimal.js";

/** Token usage as reported by a provider; every field is optional (SPEC §7.2, §11.1). */
export interface TokenUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cacheReadInputTokens?: number;
  readonly cacheCreationInputTokens?: number;
}

/** USD per million tokens. Cache writes are the 5-minute TTL rate. */
export interface ModelPrice {
  readonly input: string;
  readonly output: string;
  readonly cacheWrite: string;
  readonly cacheRead: string;
}

/**
 * Price table (SPEC §11.1). Configuration, not truth: check it against the provider's
 * pricing page when setting up. A model missing here gets no cost estimate.
 */
export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  "claude-opus-5-5": { input: "4.00", output: "20.00", cacheWrite: "5.00", cacheRead: "0.20" },
  "claude-sonnet-5-5": { input: "2.00", output: "10.00", cacheWrite: "2.50", cacheRead: "0.10" },
  "claude-haiku-5-5": { input: "0.10", output: "0.50", cacheWrite: "0.125", cacheRead: "0.01" },
};

export interface CostEstimate {
  readonly costUsd: Decimal;
  /** The same tokens priced as if nothing had been cached (SPEC §13.4). */
  readonly costWithoutCacheUsd: Decimal;
}

const TOKENS_PER_UNIT = 1_000_000;

export function estimateCost(
  model: string,
  usage: TokenUsage,
  prices: Readonly<Record<string, ModelPrice>> = MODEL_PRICES,
): CostEstimate | null {
  if (!Object.hasOwn(prices, model)) return null;
  const price = prices[model];
  if (price === undefined) return null;
  if (usage.inputTokens === undefined && usage.outputTokens === undefined) return null;

  const tokens = (count: number | undefined): Decimal => new Decimal(count ?? 0);
  const at = (count: number | undefined, rate: string): Decimal =>
    tokens(count).times(rate).dividedBy(TOKENS_PER_UNIT);

  const output = at(usage.outputTokens, price.output);
  const costUsd = at(usage.inputTokens, price.input)
    .plus(at(usage.cacheCreationInputTokens, price.cacheWrite))
    .plus(at(usage.cacheReadInputTokens, price.cacheRead))
    .plus(output);

  const allInputTokens = tokens(usage.inputTokens)
    .plus(tokens(usage.cacheCreationInputTokens))
    .plus(tokens(usage.cacheReadInputTokens));
  const costWithoutCacheUsd = allInputTokens.times(price.input).dividedBy(TOKENS_PER_UNIT).plus(output);

  return { costUsd, costWithoutCacheUsd };
}
