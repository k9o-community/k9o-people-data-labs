import { describe, expect, test } from "bun:test";
import {
  handleEnrichPerson,
  handleEnrichCompany,
  handleIdentify,
  handleSearchPerson,
  handleSearchCompany,
  handleBulkPerson,
  type HandlerDeps,
} from "../src/handlers.ts";
import type { SenderRequest, SenderResponse } from "../src/outbound.ts";
import { PdlExtensionError } from "../src/errors.ts";
import { SPEC_DEFAULT_SETTINGS, effectiveSettings } from "../src/settings.ts";

type Upsert = { table: string; row: Record<string, unknown> };

function harness(res: Partial<SenderResponse> = {}, cachedRows: Record<string, unknown>[] = []) {
  const sent: SenderRequest[] = [];
  const upserts: Upsert[] = [];
  const audits: { event: string; payload: Record<string, unknown> }[] = [];
  const deps: HandlerDeps = {
    tables: {
      async query() {
        return { rows: cachedRows };
      },
      async upsert(table, row) {
        upserts.push({ table, row });
      },
    },
    audit: {
      async emit(event, payload) {
        audits.push({ event, payload });
      },
    },
    sender: {
      async send(_role, request) {
        sent.push(request);
        return { status: 200, headers: {}, body: "{}", ...res };
      },
    },
  };
  return { deps, sent, upserts, audits };
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(PdlExtensionError);
    return (e as PdlExtensionError).code;
  }
  throw new Error("expected rejection");
}

describe("handlers run through the injected sender", () => {
  test("enrich person: validates, calls, caches, stamps last_api_call, audits when enabled", async () => {
    const h = harness({ body: JSON.stringify({ likelihood: 9, full_name: "A" }) });
    h.deps.settings = { audit_api_calls_enabled: true };
    const out = await handleEnrichPerson({ email: "A@B.com" }, h.deps);
    expect(out).toEqual({ status: 200, body: { likelihood: 9, full_name: "A" } });
    expect(h.sent).toHaveLength(1);
    expect(JSON.parse(h.sent[0]!.body!)["email"]).toBe("a@b.com");
    expect(h.upserts.map((u) => u.table)).toEqual(["pdl_enrichments", "pdl_sync_state"]);
    expect(h.upserts[0]!.row["cache_key"]).toBe("person|e:a@b.com");
    expect(h.upserts[0]!.row["email"]).toBe("a@b.com");
    expect(h.audits.map((a) => a.event)).toEqual(["extension.people-data-labs.api.called"]);
  });

  test("enrich person: cache hit makes no call; ttl 0 disables cache", async () => {
    const hit = harness({}, [{ result: JSON.stringify({ cached: true }), expires_at: "2999-01-01T00:00:00Z" }]);
    expect(await handleEnrichPerson({ email: "a@b.com" }, hit.deps)).toEqual({ status: 200, body: { cached: true } });
    expect(hit.sent).toHaveLength(0);

    const off = harness({}, [{ result: JSON.stringify({ cached: true }), expires_at: "2999-01-01T00:00:00Z" }]);
    off.deps.settings = { enrichment_cache_ttl_hours: 0 };
    await handleEnrichPerson({ email: "a@b.com" }, off.deps);
    expect(off.sent).toHaveLength(1);
    expect(off.upserts.map((u) => u.table)).toEqual(["pdl_sync_state"]);
  });

  test("enrich person: lookups with no email (name, profile) are never cached", async () => {
    const h = harness({ body: JSON.stringify({ likelihood: 9, full_name: "A" }) });
    await handleEnrichPerson({ name: "Alex Chen" }, h.deps);
    await handleEnrichPerson({ profile: "https://linkedin.com/in/alex" }, h.deps);
    expect(h.upserts.map((u) => u.table)).toEqual(["pdl_sync_state", "pdl_sync_state"]);
    expect(h.sent).toHaveLength(2);
  });

  test("enrich person: email plus name is cached under the email", async () => {
    const h = harness({ body: JSON.stringify({ likelihood: 9 }) });
    await handleEnrichPerson({ email: "A@B.com", name: "Alex" }, h.deps);
    expect(h.upserts[0]!.table).toBe("pdl_enrichments");
    expect(h.upserts[0]!.row["email"]).toBe("a@b.com");
  });

  test("enrich person: mixed-case, padded email is stored trimmed and lower-cased (value reaching the upsert)", async () => {
    const h = harness({ body: JSON.stringify({ likelihood: 9 }) });
    await handleEnrichPerson({ email: "  Mixed.Case@Example.COM \t" }, h.deps);
    const writes = h.upserts.filter((u) => u.table === "pdl_enrichments");
    expect(writes).toHaveLength(1);
    expect(writes[0]!.row["email"]).toBe("mixed.case@example.com");
  });

  test("enrich company: cached with email NULL", async () => {
    const h = harness({ body: JSON.stringify({ name: "Acme" }) });
    await handleEnrichCompany({ domain: "acme.com" }, h.deps);
    expect(h.upserts[0]!.table).toBe("pdl_enrichments");
    expect(h.upserts[0]!.row["email"]).toBeNull();
  });

  test("validation rejects before any call", async () => {
    const h = harness();
    expect(await code(handleEnrichPerson({}, h.deps))).toBe("PDL_MISSING_MATCH_FIELD");
    expect(await code(handleEnrichCompany({}, h.deps))).toBe("PDL_MISSING_MATCH_FIELD");
    expect(await code(handleEnrichPerson({ email: "a@b.com", minLikelihood: 11 }, h.deps))).toBe(
      "PDL_INVALID_LIKELIHOOD",
    );
    h.deps.settings = { search_enabled: true };
    expect(await code(handleSearchPerson({ query: null }, h.deps))).toBe("PDL_INVALID_QUERY_DSL");
    expect(h.sent).toHaveLength(0);
  });

  test("credit balance below threshold updates sync state and warns", async () => {
    const h = harness({ headers: { "x-rate-limit-remaining": "10" } });
    await handleEnrichCompany({ domain: "acme.com" }, h.deps);
    const bal = h.upserts.find((u) => u.row["credit_balance"] === 10);
    expect(bal).toBeDefined();
    expect(h.audits.map((a) => a.event)).toEqual(["extension.people-data-labs.credits.warning"]);
  });

  test("credit balance is still recorded when likelihood rejects the match", async () => {
    const h = harness({ body: JSON.stringify({ likelihood: 1 }), headers: { "x-rate-limit-remaining": "5000" } });
    expect(await code(handleEnrichPerson({ email: "a@b.com" }, h.deps))).toBe("PDL_PERSON_NOT_FOUND");
    expect(h.upserts.some((u) => u.row["credit_balance"] === 5000)).toBe(true);
  });

  test("identify: empty params -> 400 without a call", async () => {
    const h = harness();
    const out = await handleIdentify({}, h.deps);
    expect(out.status).toBe(400);
    expect(h.sent).toHaveLength(0);
    await handleIdentify({ email: " A@B.com ", phone: " +1 " }, h.deps);
    expect(JSON.parse(h.sent[0]!.body!)).toEqual({ email: "a@b.com", phone: "+1", min_likelihood: 6, pretty: false });
  });

  test("search: feature flag off throws SEARCH_DISABLED; structured query builds DSL", async () => {
    const h = harness();
    expect(await code(handleSearchPerson({ query: {} }, h.deps))).toBe("PDL_SEARCH_DISABLED");
    expect(await code(handleSearchCompany({ query: {} }, h.deps))).toBe("PDL_SEARCH_DISABLED");
    h.deps.settings = { search_enabled: true };
    await handleSearchCompany({ structured: { companyName: "ACME" }, size: 5 }, h.deps);
    expect(h.sent[0]!.url).toBe("/v5/company/search");
    expect(JSON.parse(h.sent[0]!.body!)).toEqual({
      query: { bool: { must: [{ term: { job_company_name: "acme" } }] } },
      size: 5,
      from: 0,
      pretty: false,
    });
  });

  test("bulk: flag off, size cap, results wrapped", async () => {
    const h = harness({ body: JSON.stringify({ items: [{ status: 200 }] }) });
    expect(await code(handleBulkPerson({ records: [{ email: "a@b.com" }] }, { ...h.deps, settings: { bulk_enrichment_enabled: false } }))).toBe("PDL_BULK_DISABLED");
    const many = Array.from({ length: 101 }, (_, i) => ({ email: `u${i}@x.io` }));
    expect(await code(handleBulkPerson({ records: many }, h.deps))).toBe("PDL_BULK_SIZE_EXCEEDED");
    expect(h.sent).toHaveLength(0);
    h.deps.settings = { audit_api_calls_enabled: true };
    const out = await handleBulkPerson({ records: [{ email: "a@b.com" }] }, h.deps);
    expect(out).toEqual({ status: 200, body: { results: [{ status: 200 }] } });
    expect(h.audits[0]!.payload).toEqual({ method: "bulk_enrich_person", record_count: 1 });
  });
});

describe("no deps.sender -> production refusing sender", () => {
  test("every operation handler refuses with PDL_CREDENTIAL_BROKER_UNAVAILABLE", async () => {
    const h = harness();
    const deps: HandlerDeps = { tables: h.deps.tables, audit: h.deps.audit, settings: { search_enabled: true } };
    const D = "PDL_CREDENTIAL_BROKER_UNAVAILABLE";
    expect(await code(handleEnrichPerson({ email: "a@b.com" }, deps))).toBe(D);
    expect(await code(handleEnrichCompany({ domain: "acme.com" }, deps))).toBe(D);
    expect(await code(handleIdentify({ email: "a@b.com" }, deps))).toBe(D);
    expect(await code(handleSearchPerson({ query: {} }, deps))).toBe(D);
    expect(await code(handleSearchCompany({ query: {} }, deps))).toBe(D);
    expect(await code(handleBulkPerson({ records: [{ email: "a@b.com" }] }, deps))).toBe(D);
    expect(h.upserts).toHaveLength(0);
  });
});

describe("settings are never read from the request body", () => {
  test("defaults equal spec section 14 (Feature flags)", () => {
    expect(SPEC_DEFAULT_SETTINGS).toEqual({
      audit_api_calls_enabled: false,
      bulk_enrichment_enabled: true,
      search_enabled: false,
      default_person_min_likelihood: 6,
      enrichment_cache_ttl_hours: 168,
    });
    expect(effectiveSettings()).toEqual(SPEC_DEFAULT_SETTINGS);
  });

  test("search_enabled: a body true changes nothing (spec default off)", async () => {
    const h = harness();
    expect(await code(handleSearchPerson({ search_enabled: true, query: {} }, h.deps))).toBe("PDL_SEARCH_DISABLED");
    expect(await code(handleSearchCompany({ search_enabled: true, query: {} }, h.deps))).toBe("PDL_SEARCH_DISABLED");
    expect(h.sent).toHaveLength(0);
  });

  test("bulk_enrichment_enabled: a body false changes nothing (spec default on)", async () => {
    const h = harness({ body: JSON.stringify({ items: [{ status: 200 }] }) });
    const out = await handleBulkPerson({ bulk_enrichment_enabled: false, records: [{ email: "a@b.com" }] }, h.deps);
    expect(out.status).toBe(200);
  });

  test("audit_api_calls_enabled: a body true emits no audit event (spec default off)", async () => {
    const h = harness({ body: JSON.stringify({ likelihood: 9 }) });
    const flag = { audit_api_calls_enabled: true };
    await handleEnrichPerson({ email: "a@b.com", ...flag }, h.deps);
    await handleEnrichCompany({ domain: "acme.com", ...flag }, h.deps);
    await handleIdentify({ email: "a@b.com", ...flag }, h.deps);
    await handleBulkPerson({ records: [{ email: "a@b.com" }], ...flag }, h.deps);
    expect(h.audits.filter((a) => a.event === "extension.people-data-labs.api.called")).toHaveLength(0);
  });

  test("enrichment_cache_ttl_hours: a body 0 does not disable the cache (spec default 168)", async () => {
    const h = harness({ body: JSON.stringify({ likelihood: 9 }) });
    await handleEnrichPerson({ email: "a@b.com", enrichment_cache_ttl_hours: 0 }, h.deps);
    await handleEnrichCompany({ domain: "acme.com", enrichment_cache_ttl_hours: 0 }, h.deps);
    expect(h.upserts.filter((u) => u.table === "pdl_enrichments")).toHaveLength(2);
    const ttlMs = Date.parse(h.upserts[0]!.row["expires_at"] as string) - Date.now();
    expect(Math.round(ttlMs / 3_600_000)).toBe(168);
  });

  test("default_person_min_likelihood: a body value does not change the default 6", async () => {
    const h = harness({ body: JSON.stringify({ likelihood: 9 }) });
    await handleIdentify({ email: "a@b.com", default_person_min_likelihood: 1 }, h.deps);
    await handleBulkPerson({ records: [{ email: "a@b.com" }], default_person_min_likelihood: 1 }, h.deps);
    expect(JSON.parse(h.sent[0]!.body!)["min_likelihood"]).toBe(6);
    expect(h.sent[1]!.body).toContain('"min_likelihood":6');
    const e = harness({ body: JSON.stringify({ likelihood: 4 }) });
    expect(await code(handleEnrichPerson({ email: "a@b.com", default_person_min_likelihood: 1 }, e.deps))).toBe(
      "PDL_PERSON_NOT_FOUND",
    );
  });
});
