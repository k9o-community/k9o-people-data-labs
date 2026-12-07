/**
 * The packaged sandbox function for people-data-labs: one invoke server hosting the BFF routes (`k9o.bff.dispatch`).
 * `bun run build:function` bundles it to dist/function/background.js. The callback client is built per frame from the dispatch
 * context; the registry client is built from an inert boot context and does no I/O.
 *
 * The plugin token rides each frame, so each request builds its own route sender. The API key is bound to
 * the `people-data-labs-api` role by the platform; this code never holds it, and the host is the operator's binding.
 */
import { createExtensionClient, startInvokeServer } from "@k9o/extension-runtime";
import { registerRoutes } from "./main.ts";
import { createRouteSender } from "./route-sender.ts";

/** The one host the `people-data-labs` issuer pins. */
const PDL_API_ORIGIN = "https://api.peopledatalabs.com";

const EXTENSION_SLUG = "people-data-labs";

const registry = createExtensionClient({
  context: { pluginToken: "boot-inert", baseUrl: "http://127.0.0.1:0", projectId: "boot", projectSlug: "boot" },
});

registerRoutes(
  registry.bff,
  (ctx) => createExtensionClient({ context: ctx.client }),
  (ctx) => {
    const { baseUrl, projectSlug, pluginToken } = ctx.client;
    if (baseUrl === undefined || projectSlug === undefined || pluginToken === undefined) {
      throw new Error("dispatch context incomplete: the frame carries no baseUrl, projectSlug or pluginToken");
    }
    return createRouteSender({ baseUrl, projectSlug, extensionSlug: ctx.client.extensionSlug ?? EXTENSION_SLUG, pluginToken }, PDL_API_ORIGIN);
  },
);

startInvokeServer(registry.functions, { bff: registry.bff, hooks: registry.hooks, webhookIngress: registry.webhookIngress });
