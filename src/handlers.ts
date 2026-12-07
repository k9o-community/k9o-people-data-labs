/**
 * BFF handler logic, dependency-injected so it can be exercised without the
 * extension runtime. main.ts wires the real tables/audit clients and the
 * production (refusing) sender.
 *
 * Nothing here holds a vendor credential: PDL calls go through the
 * AuthenticatedSender seam (outbound.ts).
 */

import { PdlExtensionError, PDL_ERROR_CODE } from "./errors.ts";
import { effectiveSettings, type PdlSettings } from "./settings.ts";
import {
  validatePersonInput,
  validateCompanyInput,
  validateBulkInput,
  validateMinLikelihood,
  validateRawDsl,
  validateSearchSize,
  validateSearchFrom,
  buildSearchDsl,
  personCacheKey,
  normalisedEmail,
  companyCacheKey,
  type StructuredSearchQuery,
} from "./validate.ts";
import {
  enrichPerson,
  enrichCompany,
  identifyPerson,
  searchPerson,
  searchCompany,
  bulkEnrichPerson,
  refusingSender,
  type AuthenticatedSender,
} from "./outbound.ts";

export const ENRICHMENTS_TABLE = "pdl_enrichments";
export const SYNC_TABLE = "pdl_sync_state";
export const CREDIT_WARNING_THRESHOLD = 1000;

export type HandlerResponse = { status: number; body: unknown };

export interface HandlerDeps {
  tables: {
    query(
      table: string,
      where: Record<string, unknown>,
      opts?: { limit?: number },
    ): Promise<{ rows: Record<string, unknown>[] }>;
    upsert(
      table: string,
      row: Record<string, unknown>,
      opts: { conflictTarget: string[] },
    ): Promise<unknown>;
  };
  audit: { emit(event: string, payload: Record<string, unknown>): Promise<unknown> };
  sender?: AuthenticatedSender;
  /** Override for the effective settings (tests); defaults to the spec defaults. Never read from a request body. */
  settings?: Partial<PdlSettings>;
}

type Body = Record<string, unknown> | null | undefined;

const settingsOf = (deps: HandlerDeps): PdlSettings => effectiveSettings(deps.settings);

const senderOf = (deps: HandlerDeps): AuthenticatedSender => deps.sender ?? refusingSender;


// ---------------------------------------------------------------------------
// Cache + credit helpers
// ---------------------------------------------------------------------------

async function cacheGet(
  deps: HandlerDeps,
  cacheKey: string,
  ttlEnabled: boolean,
): Promise<Record<string, unknown> | null> {
  if (!ttlEnabled) return null;
  const { rows } = await deps.tables.query(ENRICHMENTS_TABLE, { cache_key: cacheKey }, { limit: 1 });
  const row = rows[0];
  if (!row) return null;
  const expiresAt = row["expires_at"] as string | undefined;
  if (expiresAt && new Date(expiresAt) < new Date()) return null;
  const result = row["result"];
  if (typeof result === "string") return JSON.parse(result) as Record<string, unknown>;
  return result as Record<string, unknown>;
}

async function cacheSet(
  deps: HandlerDeps,
  cacheKey: string,
  email: string | null,
  result: Record<string, unknown>,
  ttlHours: number,
): Promise<void> {
  const expiresAt = new Date(Date.now() + ttlHours * 3_600_000).toISOString();
  await deps.tables.upsert(
    ENRICHMENTS_TABLE,
    {
      cache_key: cacheKey,
      email: email === null ? null : normalisedEmail(email),
      result: JSON.stringify(result),
      cached_at: new Date().toISOString(),
      expires_at: expiresAt,
    },
    { conflictTarget: ["cache_key"] },
  );
}

async function updateCreditBalance(deps: HandlerDeps, balance: number | undefined): Promise<void> {
  if (balance === undefined) return;
  await deps.tables.upsert(
    SYNC_TABLE,
    { id: "singleton", credit_balance: balance, balance_updated_at: new Date().toISOString() },
    { conflictTarget: ["id"] },
  );
  if (balance < CREDIT_WARNING_THRESHOLD) {
    await deps.audit.emit("extension.people-data-labs.credits.warning", {
      balance,
      threshold: CREDIT_WARNING_THRESHOLD,
    });
  }
}

async function touchLastApiCall(deps: HandlerDeps): Promise<void> {
  await deps.tables.upsert(
    SYNC_TABLE,
    { id: "singleton", last_api_call: new Date().toISOString() },
    { conflictTarget: ["id"] },
  );
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

export async function handleEnrichPerson(body: Body, deps: HandlerDeps): Promise<HandlerResponse> {
  const defaultMinLikelihood = settingsOf(deps).default_person_min_likelihood;
  const ttlHours = settingsOf(deps).enrichment_cache_ttl_hours;
  const auditEnabled = settingsOf(deps).audit_api_calls_enabled;

  const rawPerson: { email?: string; name?: string; profile?: string; minLikelihood?: number } = {};
  if (typeof body?.["email"] === "string") rawPerson.email = body["email"];
  if (typeof body?.["name"] === "string") rawPerson.name = body["name"];
  if (typeof body?.["profile"] === "string") rawPerson.profile = body["profile"];
  if (typeof body?.["minLikelihood"] === "number") rawPerson.minLikelihood = body["minLikelihood"];
  const input = validatePersonInput(rawPerson);

  const minLikelihood = validateMinLikelihood(input.minLikelihood ?? body?.["minLikelihood"], defaultMinLikelihood);
  const cacheKey = personCacheKey(input);
  // Cached only when the lookup carried an email: the row's subject is that email, which erasure matches on.
  // Name-only and profile-only lookups run per call, uncached.
  const cacheEnabled = ttlHours > 0 && typeof input.email === "string" && input.email.length > 0;

  if (cacheEnabled) {
    const cached = await cacheGet(deps, cacheKey, true);
    if (cached) return { status: 200, body: cached };
  }

  let enriched;
  try {
    enriched = await enrichPerson(input, minLikelihood, senderOf(deps));
  } catch (err) {
    // PDL answered but the match was rejected: the balance header still counts.
    if (err instanceof PdlExtensionError) await updateCreditBalance(deps, err.creditBalance);
    throw err;
  }
  const { body: result, creditBalance } = enriched;
  await updateCreditBalance(deps, creditBalance);

  if (cacheEnabled) await cacheSet(deps, cacheKey, normalisedEmail(input.email!), result, ttlHours);
  await touchLastApiCall(deps);

  if (auditEnabled) {
    await deps.audit.emit("extension.people-data-labs.api.called", { method: "enrich_person", cache_miss: true });
  }
  return { status: 200, body: result };
}

export async function handleEnrichCompany(body: Body, deps: HandlerDeps): Promise<HandlerResponse> {
  const ttlHours = settingsOf(deps).enrichment_cache_ttl_hours;
  const cacheEnabled = ttlHours > 0;
  const auditEnabled = settingsOf(deps).audit_api_calls_enabled;

  const rawCompany: { domain?: string; name?: string; ticker?: string } = {};
  if (typeof body?.["domain"] === "string") rawCompany.domain = body["domain"];
  if (typeof body?.["name"] === "string") rawCompany.name = body["name"];
  if (typeof body?.["ticker"] === "string") rawCompany.ticker = body["ticker"];
  const input = validateCompanyInput(rawCompany);

  const cacheKey = companyCacheKey(input);

  if (cacheEnabled) {
    const cached = await cacheGet(deps, cacheKey, true);
    if (cached) return { status: 200, body: cached };
  }

  const { body: result, creditBalance } = await enrichCompany(input, senderOf(deps));
  await updateCreditBalance(deps, creditBalance);

  if (cacheEnabled) await cacheSet(deps, cacheKey, null, result, ttlHours);
  await touchLastApiCall(deps);

  if (auditEnabled) {
    await deps.audit.emit("extension.people-data-labs.api.called", { method: "enrich_company", cache_miss: true });
  }
  return { status: 200, body: result };
}

export async function handleIdentify(body: Body, deps: HandlerDeps): Promise<HandlerResponse> {
  const defaultMinLikelihood = settingsOf(deps).default_person_min_likelihood;
  const auditEnabled = settingsOf(deps).audit_api_calls_enabled;

  const params: Record<string, unknown> = {};
  if (typeof body?.["email"] === "string") params["email"] = (body["email"] as string).trim().toLowerCase();
  if (typeof body?.["name"] === "string") params["name"] = (body["name"] as string).trim();
  if (typeof body?.["phone"] === "string") params["phone"] = (body["phone"] as string).trim();
  if (typeof body?.["profile"] === "string") params["profile"] = (body["profile"] as string).trim();

  if (Object.keys(params).length === 0) {
    return {
      status: 400,
      body: { error: "PDL_MISSING_MATCH_FIELD", message: "At least one identify parameter required." },
    };
  }

  const minLikelihood = validateMinLikelihood(body?.["minLikelihood"], defaultMinLikelihood);
  const { body: result, creditBalance } = await identifyPerson(params, minLikelihood, senderOf(deps));
  await updateCreditBalance(deps, creditBalance);

  if (auditEnabled) {
    await deps.audit.emit("extension.people-data-labs.api.called", { method: "identify" });
  }
  return { status: 200, body: result };
}

async function handleSearch(
  kind: "person" | "company",
  body: Body,
  deps: HandlerDeps,
): Promise<HandlerResponse> {
  const searchEnabled = settingsOf(deps).search_enabled;
  if (!searchEnabled) {
    throw new PdlExtensionError(
      PDL_ERROR_CODE.SEARCH_DISABLED,
      `${kind === "person" ? "Person" : "Company"} search is disabled. Enable via the search_enabled feature flag.`,
    );
  }

  const auditEnabled = settingsOf(deps).audit_api_calls_enabled;
  const size = validateSearchSize(body?.["size"]);
  const from = validateSearchFrom(body?.["from"]);

  let dsl: Record<string, unknown>;
  if (body?.["structured"] && typeof body["structured"] === "object") {
    dsl = buildSearchDsl(body["structured"] as StructuredSearchQuery);
  } else {
    dsl = validateRawDsl(body?.["query"]);
  }

  const run = kind === "person" ? searchPerson : searchCompany;
  const { body: result, creditBalance } = await run(dsl, size, from, senderOf(deps));
  await updateCreditBalance(deps, creditBalance);

  if (auditEnabled) {
    await deps.audit.emit("extension.people-data-labs.api.called", { method: `search_${kind}` });
  }
  return { status: 200, body: result };
}

export const handleSearchPerson = (body: Body, deps: HandlerDeps) => handleSearch("person", body, deps);
export const handleSearchCompany = (body: Body, deps: HandlerDeps) => handleSearch("company", body, deps);

export async function handleBulkPerson(body: Body, deps: HandlerDeps): Promise<HandlerResponse> {
  const bulkEnabled = settingsOf(deps).bulk_enrichment_enabled;
  if (!bulkEnabled) {
    throw new PdlExtensionError(
      PDL_ERROR_CODE.BULK_DISABLED,
      "Bulk enrichment is disabled. Enable via the bulk_enrichment_enabled feature flag.",
    );
  }

  const rawRecords = Array.isArray(body?.["records"]) ? (body["records"] as unknown[]) : [];
  const defaultMinLikelihood = settingsOf(deps).default_person_min_likelihood;
  const perCallMinLikelihood = typeof body?.["minLikelihood"] === "number" ? body["minLikelihood"] : undefined;
  const minLikelihood = validateMinLikelihood(perCallMinLikelihood, defaultMinLikelihood);
  const auditEnabled = settingsOf(deps).audit_api_calls_enabled;

  const records = validateBulkInput(rawRecords);
  const { results, creditBalance } = await bulkEnrichPerson(records, minLikelihood, senderOf(deps));
  await updateCreditBalance(deps, creditBalance);
  await touchLastApiCall(deps);

  if (auditEnabled) {
    await deps.audit.emit("extension.people-data-labs.api.called", {
      method: "bulk_enrich_person",
      record_count: records.length,
    });
  }
  return { status: 200, body: { results } };
}
