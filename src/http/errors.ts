import type { ExtractionFailure } from "../core/processInvoice.js";

/** Error codes of SPEC §7.4, plus NOT_FOUND for an unknown extraction id. */
export type HttpErrorCode =
  | "INVALID_REQUEST"
  | "PAYLOAD_TOO_LARGE"
  | "NOT_FOUND"
  | "LLM_FAILED"
  | "LLM_UNAVAILABLE"
  | "INTERNAL";

export interface HttpErrorBody {
  readonly error: { readonly code: HttpErrorCode; readonly message: string; readonly request_id: string };
}

export function errorBody(code: HttpErrorCode, message: string, requestId: string): HttpErrorBody {
  return { error: { code, message, request_id: requestId } };
}

/** 502 for a failed extraction, 503 when the provider is unavailable (SPEC §7.4). */
export function failureStatus(failure: ExtractionFailure): 502 | 503 {
  return failure.error.code === "LLM_UNAVAILABLE" ? 503 : 502;
}
