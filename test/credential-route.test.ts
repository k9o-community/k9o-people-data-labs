import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { manifest } from "../manifest.ts";
import {
  handleBulkPerson,
  handleEnrichCompany,
  handleEnrichPerson,
  handleIdentify,
  handleSearchCompany,
  handleSearchPerson,
  type HandlerDeps,
} from "../src/handlers.ts";
import { createRouteSender } from "../src/route-sender.ts";
import { PDL_API_ROLE } from "../src/outbound.ts";

const m = manifest as unknown as Record<string, any>;

describe("people-data-labs credential role and grants", () => {
  test("requires is exactly one vendor role on the people-data-labs issuer, bearer, api.peopledatalabs.com, no purpose", () => {
    expect(m.requires).toEqual([
      { role: "people-data-labs-api", issuer: "people-data-labs", shape: "bearer", destination_hosts: ["api.peopledatalabs.com"] },
    ]);
    expect(m.requires[0]).not.toHaveProperty("purpose");
    expect(PDL_API_ROLE).toBe("people-data-labs-api");
  });

  test("the egress grants are exactly one authenticated_send on that role, and no other egress grant", () => {
    const egress = m.permissions.filter((p: { domain: string }) => p.domain === "egress");
    expect(egress).toEqual([{ domain: "egress", action: "authenticated_send", qualifier: ["people-data-labs-api"] }]);
  });

  test("the full permission list is the egress grant and tables read/write on _self", () => {
    expect(m.permissions).toEqual([
      { domain: "egress", action: "authenticated_send", qualifier: ["people-data-labs-api"] },
      { domain: "tables", action: "read", qualifier: "_self" },
      { domain: "tables", action: "write", qualifier: "_self" },
    ]);
  });

  test("one sandbox function `bff`, entry point src/background.ts, named as the runtime_api function", () => {
    expect(m.surfaces.runtime_api).toEqual({ function: "bff" });
    expect(m.surfaces.background_logic.functions.map((f: any) => [f.name, f.tier, f.entry_point])).toEqual([["bff", "sandbox", "src/background.ts"]]);
  });
});

describe("no request carries the key", () => {
  const ORIGIN = "https://api.peopledatalabs.com";
  /** The target the sender posted: it must be `url` on the pinned origin, never `path`. */
  const rel = (sent: Record<string, any>): string => {
    expect(sent).not.toHaveProperty("path");
    expect(sent.url.startsWith(ORIGIN + "/")).toBe(true);
    return sent.url.slice(ORIGIN.length);
  };
  const CTX = { baseUrl: "https://gw.example.test", projectSlug: "proj", extensionSlug: "people-data-labs", pluginToken: "tok-plugin-abc" };
  function harness() {
    const calls: { url: string; init: { method: string; headers: Record<string, string>; body: string } }[] = [];
    const f = async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
      calls.push({ url, init });
      return { ok: true, status: 200, text: async () => JSON.stringify({ data: { status: 200, headers: {}, body: JSON.stringify({ likelihood: 9, items: [] }) } }) };
    };
    const deps: HandlerDeps = {
      sender: createRouteSender(CTX, ORIGIN, f),
      tables: { async query() { return { rows: [] }; }, async upsert() {} },
      audit: { async emit() {} },
      settings: { search_enabled: true },
    };
    return { deps, calls };
  }

  test("every operation goes to the credential route for the role; the forwarded request has no key in URL, header or body", async () => {
    const h = harness();
    // Hostile request fields: the handlers read none of them.
    const extra = { api_key: "k-secret-1", apiKey: "k-secret-2", "x-api-key": "k-secret-3" };
    await handleEnrichPerson({ ...extra, email: "a@b.com" }, h.deps);
    await handleEnrichCompany({ ...extra, domain: "acme.com" }, h.deps);
    await handleIdentify({ ...extra, email: "a@b.com" }, h.deps);
    await handleSearchPerson({ ...extra, structured: { companyName: "ACME" } }, h.deps);
    await handleSearchCompany({ ...extra, structured: { companyName: "ACME" } }, h.deps);
    await handleBulkPerson({ ...extra, records: [{ email: "a@b.com" }] }, h.deps);
    expect(h.calls).toHaveLength(6);
    expect(h.calls.map((c) => rel(JSON.parse(c.init.body)))).toEqual([
      "/v5/person/enrich", "/v5/company/enrich", "/v5/person/identify", "/v5/person/search", "/v5/company/search", "/v5/person/bulk",
    ]);
    for (const c of h.calls) {
      expect(c.url).toBe("https://gw.example.test/@proj/extensions/people-data-labs/credentials/people-data-labs-api/send");
      expect(c.init.headers).toEqual({ authorization: "Bearer tok-plugin-abc", "content-type": "application/json" });
      const sent = JSON.parse(c.init.body);
      expect(rel(sent).includes("?")).toBe(false);
      expect(sent.headers).toEqual({ "Content-Type": "application/json" });
      expect(c.url + JSON.stringify(sent)).not.toMatch(/k-secret|x-api-key|api[-_]?key/i);
    }
  });

  test("the source places no key: no x-api-key header, no api_key option", () => {
    for (const f of ["outbound.ts", "handlers.ts", "validate.ts", "main.ts", "background.ts", "route-sender.ts"]) {
      const src = readFileSync(join(import.meta.dir, "..", "src", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(src).not.toMatch(/x-api-key|["'`]api_?key["'`]|[?&]api_key=/i);
    }
  });
});
