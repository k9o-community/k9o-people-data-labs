/**
 * k9o-people-data-labs — outbound PDL REST operations behind the credential
 * seam.
 *
 * No code in this file reads, stores, decrypts or forwards a vendor
 * credential. Every request is handed to an injected `AuthenticatedSender`
 * which mirrors the platform oracle verb `authenticated_send(role, request)`:
 * the extension builds the canonical request (method, path-relative url,
 * non-secret headers, body); the platform attaches the credential inside its
 * own boundary, sends the request to the destination the install's descriptor
 * binds (never one the extension names), and returns only the downstream
 * response.
 *
 * That verb is not extension-callable yet, so the production default
 * (`refusingSender`) refuses every call with
 * PDL_CREDENTIAL_BROKER_UNAVAILABLE. It performs no network I/O.
 *
 * Operations (all POST):
 *   enrichPerson     /v5/person/enrich
 *   enrichCompany    /v5/company/enrich
 *   identifyPerson   /v5/person/identify
 *   searchPerson     /v5/person/search
 *   searchCompany    /v5/company/search
 *   bulkEnrichPerson /v5/person/bulk
 */

import { PdlExtensionError, PDL_ERROR_CODE } from "./errors.ts";
import type { PersonEnrichInput, CompanyEnrichInput } from "./validate.ts";

// ---------------------------------------------------------------------------
// Seam
// ---------------------------------------------------------------------------

/** Credential role the operator binds for PDL calls (issuer `people-data-labs`, shape bearer; the platform places the key in `x-api-key`). */
export const PDL_API_ROLE = "people-data-labs-api";

export type SenderRequest = {
  method: string;
  /**
   * Path-relative request target (e.g. `/v5/person/enrich`). The destination
   * host is bound by the install; a sender must ignore any host.
   */
  url: string;
  headers?: Record<string, string>;
  body?: string;
};

export type SenderResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

/** Mirrors the oracle verb `authenticated_send(role, request)`. */
export interface AuthenticatedSender {
  send(role: string, request: SenderRequest): Promise<SenderResponse>;
}

/** Production default: refuses until the platform verb exists. */
export const refusingSender: AuthenticatedSender = {
  async send(): Promise<SenderResponse> {
    throw new PdlExtensionError(
      PDL_ERROR_CODE.CREDENTIAL_BROKER_UNAVAILABLE,
      "People Data Labs calls require the platform's authenticated-send verb, which is not available yet. " +
        "No request was made.",
    );
  },
};

// ---------------------------------------------------------------------------
// Request + response mapping
// ---------------------------------------------------------------------------

/** Result of one PDL call: the parsed body plus the remaining-credit header, if any. */
export type PdlResult = {
  body: Record<string, unknown>;
  creditBalance?: number;
};

function headerOf(headers: Record<string, string> | undefined, name: string): string | undefined {
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (k.toLowerCase() === want) return v;
  }
  return undefined;
}

/** Remaining PDL credits from the rate-limit headers, when present and numeric. */
export function extractCreditBalance(headers: Record<string, string> | undefined): number | undefined {
  const raw = headerOf(headers, "x-rate-limit-remaining") ?? headerOf(headers, "ratelimit-remaining");
  if (!raw) return undefined;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? n : undefined;
}

function tryParse(text: string | undefined): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function pdlPost(
  sender: AuthenticatedSender,
  path: string,
  payload: Record<string, unknown>,
): Promise<PdlResult> {
  const res = await sender.send(PDL_API_ROLE, {
    method: "POST",
    url: path,
    // The key is placed by the platform (`x-api-key`); no header, query option or body field here carries it.
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (res.status === 401) {
    throw new PdlExtensionError(PDL_ERROR_CODE.API_KEY_INVALID, "PDL API key rejected.");
  }
  if (res.status === 402) {
    throw new PdlExtensionError(PDL_ERROR_CODE.INSUFFICIENT_CREDITS, "PDL account credit balance exhausted.");
  }
  if (res.status === 429) {
    throw new PdlExtensionError(PDL_ERROR_CODE.API_RATE_LIMITED, "PDL API rate limit exceeded.");
  }

  const parsed = tryParse(res.body);

  if (res.status === 400) {
    const err = parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>)["error"] : "";
    throw new PdlExtensionError(PDL_ERROR_CODE.INVALID_QUERY_DSL, `PDL bad request: ${String(err ?? "")}`);
  }

  if (parsed === null || typeof parsed !== "object") {
    throw new PdlExtensionError(
      PDL_ERROR_CODE.UPSTREAM_ERROR,
      `PDL returned an unexpected response (${res.status}).`,
    );
  }

  const creditBalance = extractCreditBalance(res.headers);
  return creditBalance === undefined
    ? { body: parsed as Record<string, unknown> }
    : { body: parsed as Record<string, unknown>, creditBalance };
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

/** POST /v5/person/enrich */
export async function enrichPerson(
  input: PersonEnrichInput,
  minLikelihood: number,
  sender: AuthenticatedSender = refusingSender,
): Promise<PdlResult> {
  const payload: Record<string, unknown> = {
    min_likelihood: minLikelihood,
    pretty: false,
  };
  if (input.email) payload["email"] = input.email;
  if (input.name) payload["name"] = input.name;
  if (input.profile) payload["profile"] = input.profile;

  const result = await pdlPost(sender, "/v5/person/enrich", payload);

  const likelihood = result.body["likelihood"] as number | undefined;
  if (likelihood !== undefined && likelihood < minLikelihood) {
    const err = new PdlExtensionError(
      PDL_ERROR_CODE.PERSON_NOT_FOUND,
      "Person match likelihood below threshold.",
    );
    if (result.creditBalance !== undefined) err.creditBalance = result.creditBalance;
    throw err;
  }
  return result;
}

/** POST /v5/company/enrich */
export async function enrichCompany(
  input: CompanyEnrichInput,
  sender: AuthenticatedSender = refusingSender,
): Promise<PdlResult> {
  const payload: Record<string, unknown> = { pretty: false };
  if (input.domain) payload["website"] = input.domain;
  if (input.name) payload["name"] = input.name;
  if (input.ticker) payload["ticker"] = input.ticker;
  return pdlPost(sender, "/v5/company/enrich", payload);
}

/** POST /v5/person/identify */
export async function identifyPerson(
  params: Record<string, unknown>,
  minLikelihood: number,
  sender: AuthenticatedSender = refusingSender,
): Promise<PdlResult> {
  const payload: Record<string, unknown> = {
    ...params,
    min_likelihood: minLikelihood,
    pretty: false,
  };
  return pdlPost(sender, "/v5/person/identify", payload);
}

async function search(
  path: "/v5/person/search" | "/v5/company/search",
  dsl: Record<string, unknown>,
  size: number,
  from: number,
  sender: AuthenticatedSender,
): Promise<PdlResult> {
  return pdlPost(sender, path, { query: dsl, size, from, pretty: false });
}

/** POST /v5/person/search */
export function searchPerson(
  dsl: Record<string, unknown>,
  size: number,
  from: number,
  sender: AuthenticatedSender = refusingSender,
): Promise<PdlResult> {
  return search("/v5/person/search", dsl, size, from, sender);
}

/** POST /v5/company/search */
export function searchCompany(
  dsl: Record<string, unknown>,
  size: number,
  from: number,
  sender: AuthenticatedSender = refusingSender,
): Promise<PdlResult> {
  return search("/v5/company/search", dsl, size, from, sender);
}

export type BulkResult = {
  results: Record<string, unknown>[];
  creditBalance?: number;
};

/** POST /v5/person/bulk */
export async function bulkEnrichPerson(
  records: PersonEnrichInput[],
  minLikelihood: number,
  sender: AuthenticatedSender = refusingSender,
): Promise<BulkResult> {
  const requests = records.map((r) => {
    const params: Record<string, unknown> = { min_likelihood: minLikelihood };
    if (r.email) params["email"] = r.email;
    if (r.name) params["name"] = r.name;
    if (r.profile) params["profile"] = r.profile;
    return { params };
  });

  const { body, creditBalance } = await pdlPost(sender, "/v5/person/bulk", { requests });
  const items = (body as Record<string, unknown>)["items"] ?? body;
  const results = Array.isArray(items) ? (items as Record<string, unknown>[]) : [];
  return creditBalance === undefined ? { results } : { results, creditBalance };
}
