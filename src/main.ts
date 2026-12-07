/**
 * k9o-people-data-labs — main entry point.
 *
 * Install is not handled here. No extension holds a
 * vendor credential, at install, at rest or at use. The PDL API key is bound
 * by the platform and attached to outbound calls inside the platform
 * boundary; that authenticated-send verb is not extension-callable yet. Until
 * it is, enable/configure refuse rather than store a secret, and the outbound
 * operations (outbound.ts) refuse for the same reason.
 *
 * BFF routes:
 *   POST /enrich/person | /enrich/company | /identify
 *   POST /search/person | /search/company | /bulk/person
 *   POST /hooks/enable | /hooks/configure   -> refuse
 *   POST /hooks/purge                       -> harmless (nothing is held)
 */

import type { BffNamespace, DispatchContext, ExtensionClient } from "@k9o/extension-runtime";
import { PdlExtensionError, PDL_ERROR_CODE } from "./errors.ts";
import type { AuthenticatedSender } from "./outbound.ts";
import {
  handleEnrichPerson,
  handleEnrichCompany,
  handleIdentify,
  handleSearchPerson,
  handleSearchCompany,
  handleBulkPerson,
  type HandlerDeps,
} from "./handlers.ts";

/** Why every credential-handling entry point refuses. */
export const RETIRED_MESSAGE =
  "People Data Labs install is retired until the platform's credential service is available. An extension may not hold a vendor API key, so the key is bound and attached by the platform, which does not offer authenticated send to extensions yet (ruling 2026-10-10).";

export {
  enrichPerson,
  enrichCompany,
  identifyPerson,
  searchPerson,
  searchCompany,
  bulkEnrichPerson,
  refusingSender,
  PDL_API_ROLE,
  type PdlResult,
  type BulkResult,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
} from "./outbound.ts";

function retired(): PdlExtensionError {
  return new PdlExtensionError(PDL_ERROR_CODE.CREDENTIAL_BROKER_UNAVAILABLE, RETIRED_MESSAGE);
}

/** Retired: refuses. See RETIRED_MESSAGE. */
export async function install(..._args: unknown[]): Promise<never> {
  throw retired();
}

/** Retired: refuses. See RETIRED_MESSAGE. */
export async function configure(..._args: unknown[]): Promise<never> {
  throw retired();
}

/** Retired: nothing is held, so there is nothing to clear. */
export function uninstall(): void {}

type Req = { body?: unknown };
const bodyOf = (req: Req) => (req.body ?? null) as Record<string, unknown> | null;

/** The routes this package serves. */
export const ROUTE_PATHS = ["/hooks/enable", "/hooks/configure", "/hooks/purge", "/enrich/person", "/enrich/company", "/identify", "/search/person", "/search/company", "/bulk/person"] as const;

/**
 * Register the BFF routes on a `bff` namespace. Importing this module creates no client and registers nothing; the callback
 * client is built from each request's dispatch context, because the plugin token rides each frame and a load-time client goes
 * stale in a warm sandbox.
 */
export function registerRoutes(
  bff: BffNamespace,
  clientFor: (ctx: DispatchContext) => Pick<ExtensionClient, "tables" | "audit">,
  senderFor?: (ctx: DispatchContext) => AuthenticatedSender,
): void {
  const depsFor = (ctx: DispatchContext): HandlerDeps => {
    const k9o = clientFor(ctx);
    const deps: HandlerDeps = { tables: k9o.tables as unknown as HandlerDeps["tables"], audit: k9o.audit as unknown as HandlerDeps["audit"] };
    if (senderFor !== undefined) deps.sender = senderFor(ctx);
    return deps;
  };

  bff.handle("/hooks/enable", async () => install());
  bff.handle("/hooks/configure", async () => configure());

  bff.handle("/hooks/purge", async (_req, ctx) => {
    await clientFor(ctx).audit.emit("extension.people-data-labs.install.removed", {});
    return { status: 200, body: { ok: true } };
  });

  bff.handle("/enrich/person", async (req, ctx) => handleEnrichPerson(bodyOf(req), depsFor(ctx)));
  bff.handle("/enrich/company", async (req, ctx) => handleEnrichCompany(bodyOf(req), depsFor(ctx)));
  bff.handle("/identify", async (req, ctx) => handleIdentify(bodyOf(req), depsFor(ctx)));
  bff.handle("/search/person", async (req, ctx) => handleSearchPerson(bodyOf(req), depsFor(ctx)));
  bff.handle("/search/company", async (req, ctx) => handleSearchCompany(bodyOf(req), depsFor(ctx)));
  bff.handle("/bulk/person", async (req, ctx) => handleBulkPerson(bodyOf(req), depsFor(ctx)));
}
