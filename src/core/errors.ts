/** Typed errors (SPEC §7.4, §11.2). Messages must never contain secrets or invoice text. */

/** The caller's input is unusable (SPEC §4, §7.4): empty, wrong shape, or too large. */
export class InvalidInputError extends Error {
  readonly code = "INVALID_REQUEST";
  readonly reason: "invalid" | "too_large";
  readonly issues: readonly string[];

  constructor(reason: "invalid" | "too_large", issues: readonly string[]) {
    super(`Invalid input: ${issues.join("; ")}`);
    this.name = "InvalidInputError";
    this.reason = reason;
    this.issues = issues;
  }
}

/** The provider cannot be used right now: not configured, rejected credentials, or rate-limited. */
export type LlmUnavailableReason = "not_configured" | "authentication" | "rate_limited";

export class LlmUnavailableError extends Error {
  readonly code = "LLM_UNAVAILABLE";
  readonly reason: LlmUnavailableReason;

  constructor(reason: LlmUnavailableReason, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "LlmUnavailableError";
    this.reason = reason;
  }
}

/** The provider call failed after the SDK's own retries. */
export type LlmFailureReason = "timeout" | "connection" | "aborted" | "bad_request" | "provider_error";

export class LlmFailedError extends Error {
  readonly code = "LLM_FAILED";
  readonly reason: LlmFailureReason;
  readonly status: number | undefined;

  constructor(reason: LlmFailureReason, message: string, options?: ErrorOptions & { status?: number }) {
    super(message, options);
    this.name = "LlmFailedError";
    this.reason = reason;
    this.status = options?.status;
  }
}
