# People Data Labs usage guide

Tasks in the order you do them. For orientation, see the [README](README.md); for every field and error, see the [API reference](api-reference.md). Placeholders are listed in the README.

For: integrators and operators.

## Contents

1. [Enrich a person](#1-enrich-a-person)
2. [Enrich a company](#2-enrich-a-company)
3. [Identify a person](#3-identify-a-person)
4. [Enrich people in bulk](#4-enrich-people-in-bulk)
5. [Search for people](#5-search-for-people)
6. [Read the stored credit balance](#6-read-the-stored-credit-balance)
7. [Check the audit events](#7-check-the-audit-events)
8. [Stop it and remove its data](#8-stop-it-and-remove-its-data)
9. [Follow the data end to end](#9-follow-the-data-end-to-end)

## 1. Enrich a person

**Goal**: Request the People Data Labs record of a person and see what the extension returns.

**Before you start**: The extension is installed in the project you hold a token the gateway accepts for its routes, and a People Data Labs key is bound to `people-data-labs-api` for the host `api.peopledatalabs.com`.

1. Send the request. It needs an `email`, a `name` or a `profile`. The extension trims and lower-cases the email, builds the cache key `person|e:<email>`, and reads the cache. A lookup without an email is not cached. Set `minLikelihood` (0 to 10, default 6) to raise or lower the match quality the call accepts.

`snippets/illustrative/enrich-person.sh`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Enrich one person by email. Reads the access token from K9O_OPERATOR_TOKEN.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/people-data-labs/api/people-data-labs/enrich/person" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "email": "<contact-email>",
  "minLikelihood": 6
}'

# Status 200: The body is the People Data Labs response object, unchanged.
# Code PDL_CREDENTIAL_BROKER_UNAVAILABLE: The platform's authenticated send did not complete. Check the binding of people-data-labs-api, then retry.
# Code PDL_PERSON_NOT_FOUND: The match likelihood is below minLikelihood.
```

**Check**: The call returns the People Data Labs object with status 200, from the cache or from People Data Labs. A cache hit writes nothing. A refusal returns the code and status in the API reference and writes no row.

**When it goes wrong**:

- `503 PDL_CREDENTIAL_BROKER_UNAVAILABLE`: the platform's authenticated send did not complete. Check the binding of `people-data-labs-api`.
- `400 PDL_MISSING_MATCH_FIELD`: send an `email`, a `name` or a `profile`.
- `400 PDL_INVALID_LIKELIHOOD`: send an integer from 0 to 10.

**Next**: enrich a company (task 2).

## 2. Enrich a company

**Goal**: Request the People Data Labs record of a company.

**Before you start**: As for task 1.

1. Send the request with a `domain`, a `name` or a `ticker`. A leading `www.` is removed from the domain, and an invalid host name or a ticker that is not 1 to 10 letters returns `400 PDL_MISSING_MATCH_FIELD`.

`snippets/illustrative/enrich-company.sh`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Enrich one company by domain. Reads the access token from K9O_OPERATOR_TOKEN.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/people-data-labs/api/people-data-labs/enrich/company" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "domain": "<company-domain>"
}'

# Code PDL_MISSING_MATCH_FIELD: No domain, name or ticker was sent, or the domain or ticker is not valid.
```

**Check**: As for task 1. The cache key is `company|d:<domain>`.

**When it goes wrong**:

- `503 PDL_CREDENTIAL_BROKER_UNAVAILABLE`: the platform's authenticated send did not complete. Check the binding of `people-data-labs-api`.
- `400 PDL_MISSING_MATCH_FIELD`: send the fields named in the API reference.

**Next**: identify a person (task 3).

## 3. Identify a person

**Goal**: Look a person up from partial details, such as a name and a phone number.

**Before you start**: As for task 1. The route does not use the cache, so every call that passes validation goes to People Data Labs.

1. Send at least one of `email`, `name`, `phone` and `profile`.

`snippets/illustrative/identify-person.sh`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Look up a person from partial details with the Identify route. Reads the access token from K9O_OPERATOR_TOKEN.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/people-data-labs/api/people-data-labs/identify" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "name": "<person-name>",
  "phone": "<phone-number>"
}'

# Error PDL_MISSING_MATCH_FIELD: This refusal carries the code in `error`, not in `code`.
```

**Check**: The answer is 200 with the People Data Labs object. The only table that changes is `pdl_sync_state`, when the response carries a balance.

**When it goes wrong**:

- A 400 whose body has `error` set to `PDL_MISSING_MATCH_FIELD`: this route returns the code in `error`. Send one of the four fields.
- `400 PDL_INVALID_LIKELIHOOD`: send an integer from 0 to 10.

**Next**: enrich in bulk (task 4).

## 4. Enrich people in bulk

**Goal**: Send a list of people in one call.

**Before you start**: As for task 1. A call takes at most 100 records and does not use the cache.

1. Send `records`, each with an `email`, a `name` or a `profile`. The extension validates every record, then sends one request. The `minLikelihood` of the call applies to every record.

`snippets/illustrative/bulk-enrich-person.sh`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Enrich up to 100 people in one call. Reads the access token from K9O_OPERATOR_TOKEN.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/people-data-labs/api/people-data-labs/bulk/person" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "records": [
    {
      "email": "<contact-email>"
    },
    {
      "name": "<person-name>"
    }
  ],
  "minLikelihood": 6
}'

# Status 200: One element of `results` per item that People Data Labs returned.
# Code PDL_BULK_SIZE_EXCEEDED: Send 100 records or fewer.
```

**Check**: The answer is 200 with `results` for a list that passes validation. A list that fails validation returns its 400 first.

**When it goes wrong**:

- `400 PDL_BULK_SIZE_EXCEEDED`: more than 100 records. Split the list.
- `400 PDL_MISSING_MATCH_FIELD`: a record has none of the three fields.

**Next**: search (task 5).

## 5. Search for people

**Goal**: Send a search and handle the answer.

**Before you start**: As for task 1.

1. Send a `structured` query or a raw `query`, with `size` and `from`. Search is off: the route returns `403 PDL_SEARCH_DISABLED` for every request, before it reads the body. No request value turns search on, and nothing is sent to People Data Labs.

`snippets/illustrative/search-person.sh`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Search for people with the structured query. Reads the access token from K9O_OPERATOR_TOKEN.
# The route answers 403 PDL_SEARCH_DISABLED for every request: search is off and no request value turns it on.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/people-data-labs/api/people-data-labs/search/person" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "structured": {
    "jobTitleRole": "engineering",
    "jobTitleLevel": "vp",
    "locationCountry": "germany"
  },
  "size": 10,
  "from": 0
}'

# Code PDL_SEARCH_DISABLED: Search is off for the install; a retry returns the same error.
```

**Check**: The status is 403 and the body's `code` is `PDL_SEARCH_DISABLED`. No table changes.

**When it goes wrong**: A body field such as `search_enabled` does not change the answer. `POST /search/company` answers the same.

**Next**: read the balance (task 6).

## 6. Read the stored credit balance

**Goal**: Read the credit balance that the extension stored from a People Data Labs response.

**Before you start**: You have a plugin token for the project with the extension's own tables granted. The balance row exists only after People Data Labs returned a response.

1. Fill the placeholders and run the snippet. It reads the row `singleton` in `pdl_sync_state` and prints the balance, the time it was read and the last call time.

`snippets/illustrative/read-credit-balance.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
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
```

**Check**: The output shows the balance, or `No balance is stored.` when no response has returned.

**When it goes wrong**:

- `No balance is stored.`: no response carrying a balance header has arrived. The extension writes no balance without one.
- A table access error: the token does not hold read access to the extension's tables.

**Next**: check the audit events (task 7).

## 7. Check the audit events

**Goal**: Know which audit events the extension writes.

**Before you start**: The extension is installed.

1. Call `POST /hooks/purge` only when you remove the extension (task 8). It writes `extension.people-data-labs.install.removed`.
2. The event `extension.people-data-labs.credits.warning` is written when a response carries a balance below 1000.
3. The event `extension.people-data-labs.api.called` is not written: `audit_api_calls_enabled` is `false`, and no install or request value changes it.

**Check**: The audit record shows no `api.called` event after a call.

**When it goes wrong**: You expect an event after a call: the extension writes none for a refused call. Read the stored rows instead (task 6).

**Next**: stop it (task 8).

## 8. Stop it and remove its data

**Goal**: Stop using the extension and remove the stored data.

**Before you start**: You know whether you need the cached rows: removal drops them.

1. Stop calling the routes.
2. Call `POST /hooks/purge`. It writes `extension.people-data-labs.install.removed` and returns `{ "ok": true }`. It deletes no row.
3. Uninstall the extension. The extension's down migration drops `pdl_enrichments` and `pdl_sync_state`.

**Check**: The audit record shows the removal event, and the two tables are absent after uninstall.

**When it goes wrong**: Rows remain after `POST /hooks/purge`: the route does not delete rows; the down migration does.

**Next**: none.

## 9. Follow the data end to end

**Goal**: Know what arrives, where it is stored and what leaves.

**Arrives**:

- A request on `/enrich/person`, `/enrich/company`, `/identify` or `/bulk/person` with match fields: emails, names, profile URLs, phone numbers, domains, tickers.
- A request on `/search/person` or `/search/company`, which is refused with 403.

**Stored**:

- `pdl_enrichments`: a People Data Labs response object per key, written after People Data Labs returns a result, for company lookups and for person lookups that carry an email. The key holds the match fields.
- `pdl_sync_state`: the balance and the last call time, written only after People Data Labs returns a response.

**Leaves**:

- A `POST` (for example `/v5/person/enrich`) carrying the match fields, sent by the platform to `api.peopledatalabs.com` under the role `people-data-labs-api` with the key attached.
- Audit events, as listed in the API reference.

**Check**: After a cache hit or a refused call, no table changes.
