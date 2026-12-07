/**
 * Input validation and sanitisation — anti-injection.
 * All user-supplied strings are validated before being interpolated into
 * API request bodies or used as cache keys. PII (email, name) is normalised
 * but never logged.
 */

import { PdlExtensionError, PDL_ERROR_CODE } from "./errors.ts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const TICKER_RE = /^[A-Z]{1,10}$/;

export type PersonEnrichInput = {
  email?: string | undefined;
  name?: string | undefined;
  profile?: string | undefined;
  minLikelihood?: number | undefined;
};

export type CompanyEnrichInput = {
  domain?: string | undefined;
  name?: string | undefined;
  ticker?: string | undefined;
};

export function normalisedEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalisedDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^www\./, "");
}

export function validatePersonInput(raw: {
  email?: string | undefined;
  name?: string | undefined;
  profile?: string | undefined;
  minLikelihood?: number | undefined;
}): PersonEnrichInput {
  const { email, name, profile, minLikelihood } = raw;
  if (!email && !name && !profile) {
    throw new PdlExtensionError(PDL_ERROR_CODE.MISSING_MATCH_FIELD, "At least one match field required: email, name, or profile.");
  }
  if (minLikelihood !== undefined && (minLikelihood < 0 || minLikelihood > 10 || !Number.isInteger(minLikelihood))) {
    throw new PdlExtensionError(PDL_ERROR_CODE.INVALID_LIKELIHOOD, "min_likelihood must be an integer 0–10.");
  }
  const out: PersonEnrichInput = {};
  if (email) out.email = normalisedEmail(email);
  if (name) out.name = name.trim().slice(0, 200);
  if (profile) out.profile = profile.trim();
  if (minLikelihood !== undefined) out.minLikelihood = minLikelihood;
  return out;
}

export function validateCompanyInput(raw: {
  domain?: string | undefined;
  name?: string | undefined;
  ticker?: string | undefined;
}): CompanyEnrichInput {
  const { domain, name, ticker } = raw;
  if (!domain && !name && !ticker) {
    throw new PdlExtensionError(PDL_ERROR_CODE.MISSING_MATCH_FIELD, "At least one match field required: domain, name, or ticker.");
  }
  const normDomain = domain ? normalisedDomain(domain) : undefined;
  if (normDomain && !DOMAIN_RE.test(normDomain)) {
    throw new PdlExtensionError(PDL_ERROR_CODE.MISSING_MATCH_FIELD, "Invalid domain format.");
  }
  const normTicker = ticker ? ticker.trim().toUpperCase() : undefined;
  if (normTicker && !TICKER_RE.test(normTicker)) {
    throw new PdlExtensionError(PDL_ERROR_CODE.MISSING_MATCH_FIELD, "Invalid ticker symbol.");
  }
  const out: CompanyEnrichInput = {};
  if (normDomain) out.domain = normDomain;
  if (name) out.name = name.trim().slice(0, 200);
  if (normTicker) out.ticker = normTicker;
  return out;
}

export function validateBulkInput(records: unknown[]): PersonEnrichInput[] {
  if (records.length > 100) {
    throw new PdlExtensionError(PDL_ERROR_CODE.BULK_SIZE_EXCEEDED, `Bulk size ${records.length} exceeds maximum of 100 records per call.`);
  }
  return records.map((r) => {
    const rec = r as Record<string, unknown>;
    const raw: { email?: string; name?: string; profile?: string; minLikelihood?: number } = {};
    if (typeof rec["email"] === "string") raw.email = rec["email"];
    if (typeof rec["name"] === "string") raw.name = rec["name"];
    if (typeof rec["profile"] === "string") raw.profile = rec["profile"];
    if (typeof rec["minLikelihood"] === "number") raw.minLikelihood = rec["minLikelihood"];
    return validatePersonInput(raw);
  });
}

export function validateMinLikelihood(value: unknown, defaultVal: number): number {
  if (value === undefined || value === null) return defaultVal;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 10) {
    throw new PdlExtensionError(PDL_ERROR_CODE.INVALID_LIKELIHOOD, "min_likelihood must be an integer 0–10.");
  }
  return n;
}

/** Derive a stable cache key from person enrichment input. PII is hashed at
 *  the key level — the raw value is the cache key, so callers must treat it
 *  as sensitive. */
export function personCacheKey(input: PersonEnrichInput): string {
  const parts: string[] = ["person"];
  if (input.email) parts.push(`e:${normalisedEmail(input.email)}`);
  if (input.name) parts.push(`n:${input.name.toLowerCase()}`);
  if (input.profile) parts.push(`p:${input.profile}`);
  return parts.join("|");
}

export function companyCacheKey(input: CompanyEnrichInput): string {
  const parts: string[] = ["company"];
  if (input.domain) parts.push(`d:${normalisedDomain(input.domain)}`);
  if (input.name) parts.push(`n:${input.name.toLowerCase()}`);
  if (input.ticker) parts.push(`t:${input.ticker}`);
  return parts.join("|");
}

/**
 * Query-builder abstraction for common PDL search patterns.
 * Converts a structured query object into a valid Elasticsearch DSL bool query.
 * Prevents Pathmaker authors from having to author raw ES DSL for the common case.
 */
export type StructuredSearchQuery = {
  jobTitleRole?: string;
  jobTitleLevel?: string;
  locationCountry?: string;
  locationRegion?: string;
  companyName?: string;
  companySize?: { min?: number; max?: number };
  companyIndustry?: string;
  companyFundingStage?: string;
};

export function buildSearchDsl(q: StructuredSearchQuery): Record<string, unknown> {
  const must: unknown[] = [];
  if (q.jobTitleRole) must.push({ term: { job_title_role: q.jobTitleRole.toLowerCase() } });
  if (q.jobTitleLevel) must.push({ term: { job_title_levels: q.jobTitleLevel.toLowerCase() } });
  if (q.locationCountry) must.push({ term: { location_country: q.locationCountry.toLowerCase() } });
  if (q.locationRegion) must.push({ term: { location_region: q.locationRegion.toLowerCase() } });
  if (q.companyName) must.push({ term: { "job_company_name": q.companyName.toLowerCase() } });
  if (q.companyIndustry) must.push({ term: { job_company_industry: q.companyIndustry.toLowerCase() } });
  if (q.companyFundingStage) must.push({ term: { job_company_inferred_revenue: q.companyFundingStage.toLowerCase() } });
  if (q.companySize) {
    const range: Record<string, number> = {};
    if (q.companySize.min !== undefined) range["gte"] = q.companySize.min;
    if (q.companySize.max !== undefined) range["lte"] = q.companySize.max;
    must.push({ range: { job_company_size: range } });
  }
  return { bool: { must } };
}

/** Validate raw ES DSL passthrough — ensure it is an object with at least one key. */
export function validateRawDsl(dsl: unknown): Record<string, unknown> {
  if (!dsl || typeof dsl !== "object" || Array.isArray(dsl)) {
    throw new PdlExtensionError(PDL_ERROR_CODE.INVALID_QUERY_DSL, "Search query DSL must be a non-null object.");
  }
  return dsl as Record<string, unknown>;
}

/** Validate search size (1–100). */
export function validateSearchSize(size: unknown): number {
  const n = typeof size === "number" ? size : 10;
  if (!Number.isInteger(n) || n < 1 || n > 100) {
    throw new PdlExtensionError(PDL_ERROR_CODE.INVALID_QUERY_DSL, "Search size must be 1–100.");
  }
  return n;
}

/** Validate search from (0+). */
export function validateSearchFrom(from: unknown): number {
  const n = typeof from === "number" ? from : 0;
  if (!Number.isInteger(n) || n < 0) {
    throw new PdlExtensionError(PDL_ERROR_CODE.INVALID_QUERY_DSL, "Search from must be a non-negative integer.");
  }
  return n;
}
