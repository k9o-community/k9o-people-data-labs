/**
 * PDL_* extension-typed-binding error codes per spec §10.
 * Rule 1: extension-emitted errors in extension namespace.
 * Rule 2: PDL_* SCREAMING_SNAKE prefix.
 *
 * Platform errors (K9O_UNAUTHORIZED, K9O_FORBIDDEN, K9O_BFF_INTERNAL_ERROR)
 * are substrate-emitted and NOT redeclared here.
 */

export const PDL_ERROR_CODE = {
  /** PDL API key was rejected (401 from PDL). */
  API_KEY_INVALID: "PDL_API_KEY_INVALID",

  /** PDL API rate limit exceeded (429 from PDL). */
  API_RATE_LIMITED: "PDL_API_RATE_LIMITED",

  /** Person match likelihood below configured threshold — no record returned (no credits consumed). */
  PERSON_NOT_FOUND: "PDL_PERSON_NOT_FOUND",

  /** PDL account credit balance exhausted. */
  INSUFFICIENT_CREDITS: "PDL_INSUFFICIENT_CREDITS",

  /** Elasticsearch DSL query syntax error (400 from PDL). */
  INVALID_QUERY_DSL: "PDL_INVALID_QUERY_DSL",

  /** Search disabled via feature flag. */
  SEARCH_DISABLED: "PDL_SEARCH_DISABLED",

  /** Bulk enrichment disabled via feature flag. */
  BULK_DISABLED: "PDL_BULK_DISABLED",

  /** Bulk payload exceeds 100 records per call. */
  BULK_SIZE_EXCEEDED: "PDL_BULK_SIZE_EXCEEDED",

  /** At least one match field is required (email, name, or profile). */
  MISSING_MATCH_FIELD: "PDL_MISSING_MATCH_FIELD",

  /** min_likelihood must be 0–10. */
  INVALID_LIKELIHOOD: "PDL_INVALID_LIKELIHOOD",

  /** PDL returned a body that is not a JSON object. */
  UPSTREAM_ERROR: "PDL_UPSTREAM_ERROR",

  /** The platform's authenticated-send verb is not extension-callable yet. */
  CREDENTIAL_BROKER_UNAVAILABLE: "PDL_CREDENTIAL_BROKER_UNAVAILABLE",
} as const;

export type PdlErrorCode = (typeof PDL_ERROR_CODE)[keyof typeof PDL_ERROR_CODE];

export const PDL_ERROR_HTTP_STATUS: Record<PdlErrorCode, number> = {
  PDL_API_KEY_INVALID: 401,
  PDL_API_RATE_LIMITED: 429,
  PDL_PERSON_NOT_FOUND: 404,
  PDL_INSUFFICIENT_CREDITS: 402,
  PDL_INVALID_QUERY_DSL: 400,
  PDL_SEARCH_DISABLED: 403,
  PDL_BULK_DISABLED: 403,
  PDL_BULK_SIZE_EXCEEDED: 400,
  PDL_MISSING_MATCH_FIELD: 400,
  PDL_INVALID_LIKELIHOOD: 400,
  PDL_UPSTREAM_ERROR: 502,
  PDL_CREDENTIAL_BROKER_UNAVAILABLE: 503,
};

export class PdlExtensionError extends Error {
  readonly code: PdlErrorCode;
  readonly httpStatus: number;
  /**
   * Remaining PDL credits read from the response that produced this error,
   * when one was received. Lets callers keep the stored balance current even
   * when the call is rejected after PDL answered.
   */
  creditBalance?: number;
  /** The platform's status and code on a refused authenticated send; never a message or a request value. */
  readonly details?: Record<string, unknown>;

  constructor(code: PdlErrorCode, message: string, options?: { details?: Record<string, unknown> }) {
    super(message);
    this.name = "PdlExtensionError";
    this.code = code;
    this.httpStatus = PDL_ERROR_HTTP_STATUS[code];
    if (options?.details !== undefined) this.details = options.details;
  }
}
