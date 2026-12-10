import type { TokenUsage } from "../core/pricing.js";
import { parseJsonOutput, type LlmExtractionRequest, type LlmProvider, type LlmResult, type LlmStopReason } from "./provider.js";

/** One scripted reply: model output (object or raw text), or an error to throw. */
export type FakeStep =
  | {
      readonly output?: unknown;
      readonly rawText?: string;
      readonly stopReason?: LlmStopReason;
      readonly usage?: TokenUsage;
      readonly model?: string;
    }
  | Error;

/**
 * Offline provider for tests only (SPEC §11.1). Replays scripted steps in order and
 * records every request. The eval command must refuse to run with it.
 */
export class FakeLlmProvider implements LlmProvider {
  readonly name = "fake";
  readonly requests: LlmExtractionRequest[] = [];
  private readonly steps: FakeStep[];

  constructor(steps: readonly FakeStep[]) {
    this.steps = [...steps];
  }

  async extract(request: LlmExtractionRequest): Promise<LlmResult> {
    this.requests.push(request);
    const step = this.steps.shift();
    if (step === undefined) throw new Error("FakeLlmProvider: no scripted step left");
    if (step instanceof Error) throw step;

    const rawText = step.rawText ?? JSON.stringify(step.output);
    return {
      output: parseJsonOutput(rawText),
      rawText,
      stopReason: step.stopReason ?? "complete",
      provider: this.name,
      model: step.model ?? "fake-model",
      usage: step.usage ?? {},
      latencyMs: 0,
    };
  }
}
