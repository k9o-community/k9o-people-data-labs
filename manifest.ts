/**
 * k9o-people-data-labs — B2B enrichment Circuit connector.
 *
 * Outbound-only lookups: person enrichment, company enrichment, Identify API,
 * Elasticsearch-DSL person/company search, and bulk person enrichment (up to
 * 100 records per call). Credit-based pricing — balance tracked in sync_state;
 * warns at configurable threshold. Broader international coverage than Clearbit
 * (EMEA/APAC). No inbound webhooks.
 *
 * This package holds NO vendor credential. The
 * PDL API host is a destination the platform binds at install; the extension
 * never names it. Outbound calls (src/outbound.ts) build a path-relative
 * request and hand it to an injected AuthenticatedSender, and refuse with
 * PDL_CREDENTIAL_BROKER_UNAVAILABLE until the platform's authenticated-send
 * verb is extension-callable. Install/configure are retired.
 *
 * CREDENTIAL: `requires` declares the role `people-data-labs-api` (issuer `people-data-labs`, shape `bearer`, host
 * `api.peopledatalabs.com`). The platform places the key in the `x-api-key` header from its issuer registry and sends the
 * request; the extension sends a path only (src/route-sender.ts, built per request in src/background.ts) and never holds or
 * places the key: no header, no `api_key` query option, no body field. Every operation (enrichPerson POST /v5/person/enrich,
 * enrichCompany /v5/company/enrich, identifyPerson /v5/person/identify, searchPerson /v5/person/search, searchCompany
 * /v5/company/search, bulkEnrichPerson /v5/person/bulk) sends under this role.
 *
 * No `hooks` declared. The routes are served by the sandbox function `bff` (src/background.ts), named as runtime_api.function.
 *
 * Schema (k9o_<proj_id>_ext_people_data_labs):
 *   - pdl_enrichments:  cached enrichment results + TTL: person lookups only when made by email (email column), company lookups with email NULL
 *   - pdl_sync_state:   install timestamp, credit balance, API counters
 */

import type { Manifest, Permission, FeatureFlagDeclaration } from "@k9o/extension-manifest";
import { MANIFEST_VERSION_V2_LAUNCH } from "@k9o/extension-manifest";

type SecretsPermission = {
  readonly resource: "secrets";
  readonly action: "read";
  readonly qualifier: string;
};

type ExtendedPermission = Permission | SecretsPermission;

type NumericFeatureFlag = {
  readonly key: string;
  readonly default: number;
  readonly description: string;
  readonly scope: "project" | "extension" | "runtime";
};

type AnyFeatureFlag = FeatureFlagDeclaration | NumericFeatureFlag;

type PdlManifest = Omit<Manifest, "permissions" | "feature_flags"> & {
  readonly permissions: readonly ExtendedPermission[];
  readonly feature_flags?: readonly AnyFeatureFlag[];
};

export const manifest: PdlManifest = {
  manifest_version: MANIFEST_VERSION_V2_LAUNCH,
  slug: "people-data-labs",
  name: "People Data Labs",
  version: "1.2.0",

  publisher: {
    name: "Kilimanjaro",
    url: "https://kilimanjaro.dev"
  },

  description:
    "People Data Labs: enrich contacts and companies with employment history, skills, firmographics, and funding data — broader international coverage for EMEA and APAC sales motions.",

  permissions: [
    { domain: "egress", action: "authenticated_send", qualifier: ["people-data-labs-api"] },
    { domain: "tables", action: "read", qualifier: "_self" },
    { domain: "tables", action: "write", qualifier: "_self" },
  ],

  requires: [
    {
      role: "people-data-labs-api",
      issuer: "people-data-labs",
      shape: "bearer",
      destination_hosts: ["api.peopledatalabs.com"],
    },
  ],

  surfaces: {
    console: null,
    runtime_api: { function: "bff" },
    background_logic: {
      runtime_tier: "wasm",
      functions: [
        {
          name: "bff",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Serves the enrich, identify, search and bulk routes and their cache and quota tables.",
        },
      ],
    },
  },

  schema: {
    tables: ["pdl_enrichments", "pdl_sync_state"],
    migrations: "./migrations/",
  },

  // Non-boolean settings are install configuration, not feature flags.
  // They are read from the request body by the handlers, which carry the defaults:
  //   default_person_min_likelihood = 6
  //   enrichment_cache_ttl_hours = 168
  feature_flags: [
    {
      key: "audit_api_calls_enabled",
      default: false,
      description: "Emit extension.people-data-labs.api.called audit events per outbound call.",
      scope: "project",
    },
    {
      key: "bulk_enrichment_enabled",
      default: true,
      description: "Enable bulk person enrichment endpoint (up to 100 records per call).",
      scope: "project",
    },
    {
      key: "search_enabled",
      default: false,
      description: "Enable Person Search and Company Search endpoints.",
      scope: "project",
    },
  ] satisfies readonly AnyFeatureFlag[],

  // caches keyed by email are contact on the email; company caches carry email NULL. Name- or profile-only person lookups are never cached.
  personal_data: [
    {
      table: "pdl_enrichments",
      subject_kind: "contact",
      subject_column: "email",
      subject_identifier: "email",
      columns: [
        { name: "email", class: "contact" },
        { name: "cache_key", class: "content" },
        { name: "result", class: "content" },
      ],
    },
    { table: "pdl_sync_state", no_personal_data: true },
  ],
  attribution: {
    built_by: "kilimanjaro",
    function_category: "data-enrichment",
  },

};
