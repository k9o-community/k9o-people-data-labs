// Read the stored credit balance with the extension client. Run it inside a function or script that holds a plugin token
// for the project, with the extension's own tables granted to it.

import { createExtensionClient } from "@k9o/extension-runtime";

const k9o = createExtensionClient({
  context: {
    pluginToken: process.env["K9O_PLUGIN_TOKEN"] ?? "",
    baseUrl: "<gateway-url>",
    projectId: "<project-id>",
    projectSlug: "<project-slug>",
  },
});

const { rows } = await k9o.tables.query("pdl_sync_state", { id: "singleton" }, { limit: 1 });
const row = rows[0];
if (row === undefined) {
  console.log("No balance is stored.");
} else {
  console.log(row["credit_balance"], row["balance_updated_at"], row["last_api_call"]);
}
