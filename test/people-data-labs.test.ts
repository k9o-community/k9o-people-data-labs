import { describe, expect, test } from "bun:test";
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
  companyCacheKey,
  normalisedEmail,
  normalisedDomain,
} from "../src/validate.ts";
import { PdlExtensionError, PDL_ERROR_CODE } from "../src/errors.ts";

describe("validatePersonInput", () => {
  test("accepts email-only input", () => {
    const result = validatePersonInput({ email: "Alex@ACME.com" });
    expect(result.email).toBe("alex@acme.com");
  });

  test("normalises email to lowercase", () => {
    const result = validatePersonInput({ email: "USER@Example.COM" });
    expect(result.email).toBe("user@example.com");
  });

  test("trims name whitespace", () => {
    const result = validatePersonInput({ name: "  Alex Chen  " });
    expect(result.name).toBe("Alex Chen");
  });

  test("throws MISSING_MATCH_FIELD when no match param supplied", () => {
    expect(() => validatePersonInput({})).toThrow(PdlExtensionError);
    let err: PdlExtensionError | null = null;
    try { validatePersonInput({}); } catch (e) { err = e as PdlExtensionError; }
    expect(err?.code).toBe(PDL_ERROR_CODE.MISSING_MATCH_FIELD);
  });

  test("throws INVALID_LIKELIHOOD for out-of-range value", () => {
    expect(() => validatePersonInput({ email: "a@b.com", minLikelihood: 11 })).toThrow(PdlExtensionError);
    let err: PdlExtensionError | null = null;
    try { validatePersonInput({ email: "a@b.com", minLikelihood: 11 }); } catch (e) { err = e as PdlExtensionError; }
    expect(err?.code).toBe(PDL_ERROR_CODE.INVALID_LIKELIHOOD);
  });

  test("accepts minLikelihood at boundary values 0 and 10", () => {
    expect(() => validatePersonInput({ email: "a@b.com", minLikelihood: 0 })).not.toThrow();
    expect(() => validatePersonInput({ email: "a@b.com", minLikelihood: 10 })).not.toThrow();
  });
});

describe("validateCompanyInput", () => {
  test("accepts domain-only input and normalises it", () => {
    const result = validateCompanyInput({ domain: "WWW.ACME.COM" });
    expect(result.domain).toBe("acme.com");
  });

  test("throws MISSING_MATCH_FIELD when no field supplied", () => {
    let err: PdlExtensionError | null = null;
    try { validateCompanyInput({}); } catch (e) { err = e as PdlExtensionError; }
    expect(err?.code).toBe(PDL_ERROR_CODE.MISSING_MATCH_FIELD);
  });

  test("normalises ticker to uppercase", () => {
    const result = validateCompanyInput({ ticker: "aapl" });
    expect(result.ticker).toBe("AAPL");
  });
});

describe("validateBulkInput", () => {
  test("accepts up to 100 records", () => {
    const records = Array.from({ length: 100 }, (_, i) => ({ email: `user${i}@example.com` }));
    expect(() => validateBulkInput(records)).not.toThrow();
  });

  test("throws BULK_SIZE_EXCEEDED for 101 records", () => {
    const records = Array.from({ length: 101 }, (_, i) => ({ email: `user${i}@example.com` }));
    let err: PdlExtensionError | null = null;
    try { validateBulkInput(records); } catch (e) { err = e as PdlExtensionError; }
    expect(err?.code).toBe(PDL_ERROR_CODE.BULK_SIZE_EXCEEDED);
  });
});

describe("validateMinLikelihood", () => {
  test("returns default when value is null", () => {
    expect(validateMinLikelihood(null, 6)).toBe(6);
  });

  test("returns provided valid value", () => {
    expect(validateMinLikelihood(8, 6)).toBe(8);
  });

  test("throws INVALID_LIKELIHOOD for non-integer", () => {
    let err: PdlExtensionError | null = null;
    try { validateMinLikelihood(5.5, 6); } catch (e) { err = e as PdlExtensionError; }
    expect(err?.code).toBe(PDL_ERROR_CODE.INVALID_LIKELIHOOD);
  });
});

describe("validateRawDsl", () => {
  test("accepts valid object DSL", () => {
    const dsl = { bool: { must: [{ term: { job_title_role: "engineering" } }] } };
    expect(validateRawDsl(dsl)).toEqual(dsl);
  });

  test("throws INVALID_QUERY_DSL for array input", () => {
    let err: PdlExtensionError | null = null;
    try { validateRawDsl([]); } catch (e) { err = e as PdlExtensionError; }
    expect(err?.code).toBe(PDL_ERROR_CODE.INVALID_QUERY_DSL);
  });

  test("throws INVALID_QUERY_DSL for null", () => {
    let err: PdlExtensionError | null = null;
    try { validateRawDsl(null); } catch (e) { err = e as PdlExtensionError; }
    expect(err?.code).toBe(PDL_ERROR_CODE.INVALID_QUERY_DSL);
  });
});

describe("validateSearchSize", () => {
  test("accepts 1", () => { expect(validateSearchSize(1)).toBe(1); });
  test("accepts 100", () => { expect(validateSearchSize(100)).toBe(100); });
  test("defaults to 10 when undefined", () => { expect(validateSearchSize(undefined)).toBe(10); });
  test("throws for 101", () => {
    let err: PdlExtensionError | null = null;
    try { validateSearchSize(101); } catch (e) { err = e as PdlExtensionError; }
    expect(err?.code).toBe(PDL_ERROR_CODE.INVALID_QUERY_DSL);
  });
});

describe("validateSearchFrom", () => {
  test("accepts 0", () => { expect(validateSearchFrom(0)).toBe(0); });
  test("accepts positive integer", () => { expect(validateSearchFrom(50)).toBe(50); });
  test("throws for negative", () => {
    let err: PdlExtensionError | null = null;
    try { validateSearchFrom(-1); } catch (e) { err = e as PdlExtensionError; }
    expect(err?.code).toBe(PDL_ERROR_CODE.INVALID_QUERY_DSL);
  });
});

describe("buildSearchDsl", () => {
  test("produces bool.must array from structured query", () => {
    const dsl = buildSearchDsl({ jobTitleRole: "engineering", jobTitleLevel: "vp", locationCountry: "united states" });
    const must = (dsl["bool"] as Record<string, unknown>)["must"] as unknown[];
    expect(must).toHaveLength(3);
  });

  test("empty structured query produces empty must array", () => {
    const dsl = buildSearchDsl({});
    const must = (dsl["bool"] as Record<string, unknown>)["must"] as unknown[];
    expect(must).toHaveLength(0);
  });

  test("company size range produces range clause", () => {
    const dsl = buildSearchDsl({ companySize: { min: 50, max: 200 } });
    const must = (dsl["bool"] as Record<string, unknown>)["must"] as Record<string, unknown>[];
    const rangeClause = must.find((c) => "range" in c);
    expect(rangeClause).toBeDefined();
  });
});

describe("personCacheKey", () => {
  test("is stable for same normalised email", () => {
    const k1 = personCacheKey({ email: "Alex@Acme.com" });
    const k2 = personCacheKey({ email: "alex@acme.com" });
    expect(k1).toBe(k2);
  });

  test("differs for different inputs", () => {
    expect(personCacheKey({ email: "a@b.com" })).not.toBe(personCacheKey({ email: "c@d.com" }));
  });
});

describe("companyCacheKey", () => {
  test("is stable for same normalised domain", () => {
    const k1 = companyCacheKey({ domain: "WWW.acme.com" });
    const k2 = companyCacheKey({ domain: "acme.com" });
    expect(k1).toBe(k2);
  });
});

describe("normalisedEmail", () => {
  test("lowercases and trims", () => {
    expect(normalisedEmail("  ALEX@ACME.COM  ")).toBe("alex@acme.com");
  });
});

describe("normalisedDomain", () => {
  test("strips www prefix and lowercases", () => {
    expect(normalisedDomain("WWW.ACME.COM")).toBe("acme.com");
  });

  test("leaves non-www domain unchanged", () => {
    expect(normalisedDomain("ACME.COM")).toBe("acme.com");
  });
});
