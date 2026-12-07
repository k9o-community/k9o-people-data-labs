import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { manifest } from "../manifest.ts";

import * as main from "../src/main.ts";
const { install, configure, uninstall, RETIRED_MESSAGE } = main;

describe("people-data-labs manifest", () => {
  test("slug is 'people-data-labs'", () => {
    expect(manifest.slug).toBe("people-data-labs");
  });

  test("declares no hooks and no webhookIngress", () => {
    expect((manifest as Record<string, unknown>)["hooks"]).toBeUndefined();
    expect((manifest as Record<string, unknown>)["webhookIngress"]).toBeUndefined();
  });

  test("declares the people-data-labs credential role (see test/credential-route.test.ts for the exact pins)", () => {
    expect((manifest as Record<string, unknown>)["requires"]).toHaveLength(1);
  });
});

describe("people-data-labs install/configure (retired)", () => {
  test("refuse with PDL_CREDENTIAL_BROKER_UNAVAILABLE whatever they are given", async () => {
    for (const fn of [install, configure]) {
      for (const args of [[], [{ api_key: "pdl_live_abc123" }], [{}, {}]]) {
        let e: unknown;
        try {
          await fn(...args);
        } catch (x) {
          e = x;
        }
        expect((e as { code?: string }).code).toBe("PDL_CREDENTIAL_BROKER_UNAVAILABLE");
        expect((e as Error).message).toBe(RETIRED_MESSAGE);
      }
    }
  });

  test("uninstall is a harmless no-op", () => {
    expect(uninstall()).toBeUndefined();
  });

  test("main.ts re-exports the outbound seam", () => {
    for (const k of [
      "enrichPerson",
      "enrichCompany",
      "identifyPerson",
      "searchPerson",
      "searchCompany",
      "bulkEnrichPerson",
      "refusingSender",
      "PDL_API_ROLE",
    ]) {
      expect((main as Record<string, unknown>)[k]).toBeDefined();
    }
  });
});

describe("no vendor-credential custody in src", () => {
  const srcDir = join(import.meta.dir, "..", "src");
  const files = readdirSync(srcDir).filter((f) => f.endsWith(".ts"));

  test("src has files to check and no credential module remains", () => {
    expect(files).toContain("outbound.ts");
    expect(files).not.toContain("auth.ts");
  });

  test("no src file mentions kibo, client_secret, refresh_token, Authorization or process.env", () => {
    const offenders: string[] = [];
    for (const f of files) {
      const text = readFileSync(join(srcDir, f), "utf8");
      const needles = f === "route-sender.ts" ? [/kibo/i, /client_secret/i, /refresh_token/i, /process\.env/] : [/kibo/i, /client_secret/i, /refresh_token/i, /authorization/i, /process\.env/];
      for (const needle of needles) {
        if (needle.test(text)) offenders.push(`${f}: ${needle}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test("outbound.ts and handlers.ts do not import the extension client or call fetch", () => {
    for (const f of ["outbound.ts", "handlers.ts"]) {
      const text = readFileSync(join(srcDir, f), "utf8");
      expect(text).not.toContain("@k9o/extension-runtime");
      expect(/\bfetch\s*\(/.test(text)).toBe(false);
    }
  });
});

describe("no module-load client, and per-request wiring", () => {
  test("main.ts never builds a client at import (it needs no K9O_PLUGIN_TOKEN)", () => {
    const src = readFileSync(join(import.meta.dir, "..", "src", "main.ts"), "utf8");
    expect(src).not.toMatch(/createExtensionClient\s*\(/);
  });

  test("registerRoutes registers every route and builds a client from each request's dispatch context", async () => {
    const registered = new Map<string, (req: { body?: unknown }, ctx: { client: { tag: string } }) => Promise<unknown>>();
    const bff = { handle: (p: string, h: never) => void registered.set(p, h) };
    const built: string[] = [];
    main.registerRoutes(bff as never, (ctx) => {
      built.push((ctx as unknown as { client: { tag: string } }).client.tag);
      const rows = async () => ({ rows: [] });
      return { tables: { query: rows, insert: rows, upsert: rows, update: rows, delete: rows }, audit: { emit: async () => {} }, workflow: { trigger: async () => {} } } as never;
    });
    expect([...registered.keys()]).toEqual([...main.ROUTE_PATHS]);
    for (const tag of ["frame-1", "frame-2"]) {
      for (const h of registered.values()) await h({ body: {} }, { client: { tag } }).catch(() => undefined);
    }
    expect(built).toContain("frame-1");
    expect(built).toContain("frame-2");
  });

  test("the manifest names the host function and grants table read and write on its own tables", () => {
    const m = manifest as unknown as Record<string, any>;
    expect(m.surfaces.runtime_api.function).toBe("bff");
    expect(m.surfaces.background_logic.functions.map((f: { name: string; tier: string }) => [f.name, f.tier])).toEqual([["bff", "sandbox"]]);
    expect(m.permissions).toContainEqual({ domain: "tables", action: "read", qualifier: "_self" });
    expect(m.permissions).toContainEqual({ domain: "tables", action: "write", qualifier: "_self" });
  });
});
