import { describe, expect, test } from "bun:test";
import {
  enrichPerson,
  enrichCompany,
  identifyPerson,
  searchPerson,
  searchCompany,
  bulkEnrichPerson,
  extractCreditBalance,
  refusingSender,
  PDL_API_ROLE,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
} from "../src/outbound.ts";
import { PdlExtensionError } from "../src/errors.ts";

type Call = { role: string; request: SenderRequest };

function fakeSender(
  res: Partial<SenderResponse> | ((r: SenderRequest) => Partial<SenderResponse>),
): { sender: AuthenticatedSender; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    sender: {
      async send(role, request) {
        calls.push({ role, request });
        const r = typeof res === "function" ? res(request) : res;
        return { status: 200, headers: {}, body: "{}", ...r };
      },
    },
  };
}

async function err(p: Promise<unknown>): Promise<PdlExtensionError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(PdlExtensionError);
    return e as PdlExtensionError;
  }
  throw new Error("expected rejection");
}

function expectNoCredentialHeaders(r: SenderRequest) {
  expect(r.headers).toEqual({ "Content-Type": "application/json" });
  const names = Object.keys(r.headers!).map((h) => h.toLowerCase());
  expect(names).not.toContain("authorization");
  expect(names.some((n) => n.includes("api-key"))).toBe(false);
  expect(names.some((n) => n.includes("signature"))).toBe(false);
  expect(r.url.includes("://")).toBe(false);
}

describe("request shape", () => {
  test("enrichPerson: POST /v5/person/enrich", async () => {
    const { sender, calls } = fakeSender({ body: JSON.stringify({ likelihood: 8, full_name: "A" }) });
    const out = await enrichPerson({ email: "a@b.com", name: "A B", profile: "linkedin.com/in/a" }, 6, sender);
    expect(out.body).toEqual({ likelihood: 8, full_name: "A" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.role).toBe(PDL_API_ROLE);
    expect(PDL_API_ROLE).toBe("people-data-labs-api");
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/v5/person/enrich");
    expectNoCredentialHeaders(r);
    expect(JSON.parse(r.body!)).toEqual({
      min_likelihood: 6,
      pretty: false,
      email: "a@b.com",
      name: "A B",
      profile: "linkedin.com/in/a",
    });
  });

  test("enrichPerson omits absent match fields", async () => {
    const { sender, calls } = fakeSender({});
    await enrichPerson({ email: "a@b.com" }, 3, sender);
    expect(JSON.parse(calls[0]!.request.body!)).toEqual({ min_likelihood: 3, pretty: false, email: "a@b.com" });
  });

  test("enrichCompany: POST /v5/company/enrich, domain -> website", async () => {
    const { sender, calls } = fakeSender({});
    await enrichCompany({ domain: "acme.com", name: "Acme", ticker: "ACME" }, sender);
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/v5/company/enrich");
    expectNoCredentialHeaders(r);
    expect(JSON.parse(r.body!)).toEqual({ pretty: false, website: "acme.com", name: "Acme", ticker: "ACME" });
  });

  test("identifyPerson: POST /v5/person/identify", async () => {
    const { sender, calls } = fakeSender({});
    await identifyPerson({ email: "a@b.com", phone: "+1555" }, 7, sender);
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/v5/person/identify");
    expectNoCredentialHeaders(r);
    expect(JSON.parse(r.body!)).toEqual({ email: "a@b.com", phone: "+1555", min_likelihood: 7, pretty: false });
  });

  test("searchPerson / searchCompany: paths and body", async () => {
    const dsl = { bool: { must: [] } };
    const p = fakeSender({});
    await searchPerson(dsl, 25, 50, p.sender);
    expect(p.calls[0]!.request.method).toBe("POST");
    expect(p.calls[0]!.request.url).toBe("/v5/person/search");
    expectNoCredentialHeaders(p.calls[0]!.request);
    expect(JSON.parse(p.calls[0]!.request.body!)).toEqual({ query: dsl, size: 25, from: 50, pretty: false });

    const c = fakeSender({});
    await searchCompany(dsl, 10, 0, c.sender);
    expect(c.calls[0]!.request.url).toBe("/v5/company/search");
    expect(JSON.parse(c.calls[0]!.request.body!)).toEqual({ query: dsl, size: 10, from: 0, pretty: false });
  });

  test("bulkEnrichPerson: POST /v5/person/bulk wraps each record in params", async () => {
    const { sender, calls } = fakeSender({ body: JSON.stringify({ items: [{ status: 200 }, { status: 404 }] }) });
    const out = await bulkEnrichPerson([{ email: "a@b.com" }, { name: "N", profile: "p" }], 5, sender);
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/v5/person/bulk");
    expectNoCredentialHeaders(r);
    expect(JSON.parse(r.body!)).toEqual({
      requests: [
        { params: { min_likelihood: 5, email: "a@b.com" } },
        { params: { min_likelihood: 5, name: "N", profile: "p" } },
      ],
    });
    expect(out.results).toEqual([{ status: 200 }, { status: 404 }]);
  });
});

describe("response and error mapping", () => {
  const person = (res: Partial<SenderResponse>) => enrichPerson({ email: "a@b.com" }, 6, fakeSender(res).sender);

  test("401 -> PDL_API_KEY_INVALID, 402 -> PDL_INSUFFICIENT_CREDITS, 429 -> PDL_API_RATE_LIMITED", async () => {
    expect((await err(person({ status: 401 }))).code).toBe("PDL_API_KEY_INVALID");
    expect((await err(person({ status: 402 }))).code).toBe("PDL_INSUFFICIENT_CREDITS");
    expect((await err(person({ status: 429 }))).code).toBe("PDL_API_RATE_LIMITED");
  });

  test("400 -> PDL_INVALID_QUERY_DSL with the error field, tolerant of non-JSON", async () => {
    const e = await err(person({ status: 400, body: JSON.stringify({ error: "bad dsl" }) }));
    expect(e.code).toBe("PDL_INVALID_QUERY_DSL");
    expect(e.message).toBe("PDL bad request: bad dsl");
    expect((await err(person({ status: 400, body: "<html>" }))).message).toBe("PDL bad request: ");
  });

  test("likelihood below threshold -> PDL_PERSON_NOT_FOUND carrying the credit balance", async () => {
    const e = await err(
      person({
        body: JSON.stringify({ likelihood: 3 }),
        headers: { "X-Rate-Limit-Remaining": "42" },
      }),
    );
    expect(e.code).toBe("PDL_PERSON_NOT_FOUND");
    expect(e.creditBalance).toBe(42);
  });

  test("likelihood at threshold passes", async () => {
    const out = await person({ body: JSON.stringify({ likelihood: 6 }) });
    expect(out.body).toEqual({ likelihood: 6 });
  });

  test("non-JSON or non-object 2xx -> PDL_UPSTREAM_ERROR", async () => {
    expect((await err(person({ body: "<html>" }))).code).toBe("PDL_UPSTREAM_ERROR");
    expect((await err(person({ body: "" }))).code).toBe("PDL_UPSTREAM_ERROR");
    expect((await err(person({ body: "null" }))).code).toBe("PDL_UPSTREAM_ERROR");
  });

  test("other statuses keep the legacy behaviour: parsed body is returned (404 no-match)", async () => {
    const out = await person({ status: 404, body: JSON.stringify({ status: 404, error: { type: "not_found" } }) });
    expect(out.body["status"]).toBe(404);
  });

  test("credit balance read case-insensitively from either header", () => {
    expect(extractCreditBalance({ "X-Rate-Limit-Remaining": "900" })).toBe(900);
    expect(extractCreditBalance({ "RateLimit-Remaining": "5" })).toBe(5);
    expect(extractCreditBalance({ "x-rate-limit-remaining": "7", "ratelimit-remaining": "9" })).toBe(7);
    expect(extractCreditBalance({ "x-rate-limit-remaining": "abc" })).toBeUndefined();
    expect(extractCreditBalance({})).toBeUndefined();
  });

  test("creditBalance surfaces on results", async () => {
    const out = await enrichCompany(
      { domain: "acme.com" },
      fakeSender({ headers: { "x-rate-limit-remaining": "12" } }).sender,
    );
    expect(out.creditBalance).toBe(12);
    const bulk = await bulkEnrichPerson(
      [{ email: "a@b.com" }],
      6,
      fakeSender({ body: "[]", headers: { "ratelimit-remaining": "3" } }).sender,
    );
    expect(bulk).toEqual({ results: [], creditBalance: 3 });
  });

  test("bulk accepts a bare array body and ignores non-array items", async () => {
    const arr = await bulkEnrichPerson([{ email: "a@b.com" }], 6, fakeSender({ body: '[{"status":200}]' }).sender);
    expect(arr.results).toEqual([{ status: 200 }]);
    const none = await bulkEnrichPerson([{ email: "a@b.com" }], 6, fakeSender({ body: '{"items":"x"}' }).sender);
    expect(none.results).toEqual([]);
  });
});

describe("refusingSender (production default)", () => {
  test("rejects with PDL_CREDENTIAL_BROKER_UNAVAILABLE and makes no fetch", async () => {
    const realFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response("{}");
    }) as unknown as typeof fetch;
    try {
      const direct = await err(refusingSender.send(PDL_API_ROLE, { method: "POST", url: "/v5/person/enrich" }));
      expect(direct.code).toBe("PDL_CREDENTIAL_BROKER_UNAVAILABLE");
      expect(direct.message).toContain("authenticated-send");

      const D = "PDL_CREDENTIAL_BROKER_UNAVAILABLE";
      expect((await err(enrichPerson({ email: "a@b.com" }, 6, refusingSender))).code).toBe(D);
      // Default argument is the refusing sender too.
      expect((await err(enrichPerson({ email: "a@b.com" }, 6))).code).toBe(D);
      expect((await err(enrichCompany({ domain: "acme.com" }))).code).toBe(D);
      expect((await err(identifyPerson({ email: "a@b.com" }, 6))).code).toBe(D);
      expect((await err(searchPerson({}, 1, 0))).code).toBe(D);
      expect((await err(searchCompany({}, 1, 0))).code).toBe(D);
      expect((await err(bulkEnrichPerson([{ email: "a@b.com" }], 6))).code).toBe(D);
      expect(fetchCalls).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
