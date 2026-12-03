// Per-model API prices in USD per million tokens, used to estimate and cap extraction spend (§4.3).
// Source: Anthropic's published pricing, checked 2026-12-02 (see DECISIONS.md). A model missing
// here has no known price, so the extractor refuses to make paid calls with it.
export interface ModelPrice {
  input: number;
  output: number;
  // Haiku 5.5 bills a higher rate on prompts over 100K tokens.
  longPrompt?: { overTokens: number; input: number; output: number };
}

export const PRICES: Record<string, ModelPrice> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, longPrompt: { overTokens: 100_000, input: 0.5, output: 2.5 } },
};

export function priceFor(model: string): ModelPrice | null {
  return PRICES[model] ?? null;
}

export function costUsd(price: ModelPrice, inputTokens: number, outputTokens: number): number {
  const rate = price.longPrompt && inputTokens > price.longPrompt.overTokens ? price.longPrompt : price;
  return (inputTokens * rate.input + outputTokens * rate.output) / 1_000_000;
}
