# People Data Labs

People Data Labs serves six routes that enrich a person or a company, identify a person, search people or companies, and enrich up to 100 people in one call through the People Data Labs API, with a per-key result cache and a stored credit balance. It connects to People Data Labs in one direction: the extension hands a path-relative request to the platform's authenticated sender and returns the parsed response.

## Contents

1. [Quick start](#1-quick-start)
2. [What it does and does not do](#2-what-it-does-and-does-not-do)
3. [Requirements](#3-requirements)
4. [Install and configure](#4-install-and-configure)
5. [Troubleshooting](#5-troubleshooting)
6. [What it stores and where it sends data](#6-what-it-stores-and-where-it-sends-data)
7. [Limits](#7-limits)
8. [Placeholders](#8-placeholders)
9. [Where to go next](#9-where-to-go-next)

## 1. Quick start

Before you start, you need the extension installed, a People Data Labs key bound to the role `people-data-labs-api` and a token the gateway accepts for its routes. There is no SDK method for these routes; call them over HTTP.

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/people-data-labs/api/people-data-labs/enrich/person" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "email": "<person-email>"
}'
```

The longer example is [enrich-person.sh](snippets/illustrative/enrich-person.sh).

## 2. What it does and does not do

People Data Labs:

- Serves `POST /enrich/person` and `POST /enrich/company`. Each validates and normalises its input, looks in the result cache, and on a miss builds a request for People Data Labs and hands it to the platform's authenticated sender under the role `people-data-labs-api`.
- Serves `POST /identify`, which hands an Identify request to the sender. It does not use the cache.
- Serves `POST /search/person` and `POST /search/company`, which accept either a raw Elasticsearch-style query or a structured query of eight fields that the extension turns into one.
- Serves `POST /bulk/person`, which validates up to 100 person records and hands them to the sender as one request.
- Caches a successful person or company enrichment result per key in `pdl_enrichments` (for 168 hours).
- Stores the remaining credit balance, read from the response headers `x-rate-limit-remaining` or `ratelimit-remaining`, in `pdl_sync_state`, and writes the audit event `extension.people-data-labs.credits.warning` when the balance is below 1000.
- Serves `POST /hooks/purge`, which writes one audit event and returns `{ "ok": true }`.

People Data Labs does not:

- Hold a People Data Labs API key. The platform attaches the key bound to the role `people-data-labs-api`. `POST /hooks/enable` and `POST /hooks/configure` always return `503 PDL_CREDENTIAL_BROKER_UNAVAILABLE`.
- Complete a call when the platform's authenticated send does not complete. The call returns `503 PDL_CREDENTIAL_BROKER_UNAVAILABLE`.
- Run a search. `POST /search/person` and `POST /search/company` always return `403 PDL_SEARCH_DISABLED`: search is off, and no request value and no install turns it on.
- Validate the key or fetch the credit balance at install. No call is made at install.
- Read settings from the install or from a request. The platform offers an extension no install-settings reader, so the defaults in section 4 always apply. A `search_enabled`, `bulk_enrichment_enabled`, `audit_api_calls_enabled`, `default_person_min_likelihood` or `enrichment_cache_ttl_hours` in a request body is ignored.
- Write the audit event `extension.people-data-labs.api.called`. It is off by default and nothing turns it on.
- Cache identify, search or bulk results.
- Show a Console page, a settings page or a balance display. It declares no Console surface. The balance is a row in `pdl_sync_state`.
- Notify anyone of a low balance beyond the audit event `credits.warning`.
- Receive webhooks. It declares no webhook ingress path and no hook.
- Write to a CRM, score a lead or call another extension.

### Routes

The routes are served at `<gateway-url>/@<project-slug>/extensions/people-data-labs/api/people-data-labs<path>`. Every route is a `POST`. All of them run in the sandbox function `bff`.

| Route | What it does | Result |
|---|---|---|
| `/enrich/person` | Enriches a person | 200, from the cache or from People Data Labs |
| `/enrich/company` | Enriches a company | 200, from the cache or from People Data Labs |
| `/identify` | Identifies a person from partial details | 200, or an error in section 5 |
| `/search/person` | Searches people | Always 403 |
| `/search/company` | Searches companies | Always 403 |
| `/bulk/person` | Enriches up to 100 people | 200 with `results`, or an error in section 5 |
| `/hooks/purge` | Writes the removal audit event | 200 |
| `/hooks/enable` | Always refuses | 503 |
| `/hooks/configure` | Always refuses | 503 |

The full request, response and error of each route is in the [API reference](api-reference.md).

## 3. Requirements

- A project with the extension installed and consent given for the permissions in section 4.
- To call the routes: a token the gateway accepts for the extension's runtime API in the project.
- To read the tables from your own code: a plugin token for the project with the extension's own tables granted to it.
- A People Data Labs API key bound to the role `people-data-labs-api` (issuer `people-data-labs`, shape `bearer`, host `api.peopledatalabs.com`).

The extension declares no scope, Vault secret or plan feature of its own. The code does not state which role a route needs; the gateway applies its own rule for the runtime API.

## 4. Install and configure

Permissions the install asks you to consent to:

| Permission | Why |
|---|---|
| Authenticated send for the role `people-data-labs-api` (`egress.authenticated_send`) | Every People Data Labs request is sent through the platform under this role. |
| Read and write its own tables (`tables.read`, `tables.write`) | The extension uses the two tables in section 6. |

The extension declares no webhook ingress, no Vault secret and no schedule.

Settings. The manifest declares three feature flags, scope `project`. Two more settings have their defaults in the code. The extension reads no install setting, so the default below is the value in force. Setting a value on the install, or sending one in a request, changes nothing.

| Name | Type | Default | Range | Effect of the default |
|---|---|---|---|---|
| `audit_api_calls_enabled` | boolean | `false` | `true`, `false` | No `extension.people-data-labs.api.called` event is written. |
| `bulk_enrichment_enabled` | boolean | `true` | `true`, `false` | `POST /bulk/person` is open. |
| `search_enabled` | boolean | `false` | `true`, `false` | The two search routes return `403 PDL_SEARCH_DISABLED`. |
| `default_person_min_likelihood` | integer | `6` | 0 to 10 | A person, identify or bulk call that sends no `minLikelihood` uses 6. |
| `enrichment_cache_ttl_hours` | integer | `168` | 0 or more (0 turns the cache off) | A cached person or company result lives 168 hours (7 days). |

The per-call field `minLikelihood` is an input, not a setting: a value sent in a call changes that call only.

## 5. Troubleshooting

| You see | Cause | Fix |
|---|---|---|
| `503 PDL_CREDENTIAL_BROKER_UNAVAILABLE` from an enrichment, identify or bulk route | The platform's authenticated send did not complete. No People Data Labs response was received. | Check the binding of the role `people-data-labs-api`, then retry. |
| `503 PDL_CREDENTIAL_BROKER_UNAVAILABLE` from `/hooks/enable` or `/hooks/configure` | The routes always refuse. | Do not call them. |
| `403 PDL_SEARCH_DISABLED` | Search is off and no request value or install turns it on. | None. |
| `400 PDL_MISSING_MATCH_FIELD` | Person: no `email`, `name` or `profile`. Company: no `domain`, `name` or `ticker`, or the domain or ticker is not valid. Bulk: a record has none of the three person fields. | Send the fields named in the API reference. |
| `400 PDL_INVALID_LIKELIHOOD` | `minLikelihood` is not an integer from 0 to 10. | Send an integer from 0 to 10. |
| `400 PDL_BULK_SIZE_EXCEEDED` | More than 100 records. | Split the list into calls of 100 or fewer. |
| `400 PDL_INVALID_QUERY_DSL` | `size` or `from` is out of range, the query is not an object, or the sender returned a 400. | Correct the field named in the message. |
| A person call with a different `minLikelihood` returns the same result | The cache key does not contain `minLikelihood`. A live row is returned whatever the call asks for. | Wait for the row to expire (168 hours), or call with different match fields. |
| A 200 whose body carries a People Data Labs error | The extension returns the parsed body of any sender status other than 400, 401, 402 and 429 as a success, and caches it for person and company calls. | Check the body for People Data Labs' own error fields before you use it. |
| No row in `pdl_sync_state` | The row is written after People Data Labs responds. | Make a call that completes. |
| `credits.warning` events are missing | Written only when a response carries a balance below 1000. | None. |
| `api.called` events are missing | The event is off and nothing turns it on. | None. |
| `401 PDL_API_KEY_INVALID` | People Data Labs answered 401. | Replace the bound key. |
| `402 PDL_INSUFFICIENT_CREDITS` | People Data Labs answered 402. | Add credits. |
| `429 PDL_API_RATE_LIMITED` | People Data Labs answered 429. | Retry after a pause. |
| `404 PDL_PERSON_NOT_FOUND` | The match likelihood of a person is below `minLikelihood`. | Send more match fields or a lower value. |
| `502 PDL_UPSTREAM_ERROR` | The response is not a JSON object. | Retry. |

## 6. What it stores and where it sends data

Tables, in the schema `k9o_<proj_id>_ext_people_data_labs`:

**`pdl_enrichments`**: one row per cache key. It holds the full People Data Labs response object for that key, the time it was cached and the time it expires. Keys contain the lower-case email, the lower-case name, the profile, the domain, or the ticker that the caller sent, so a key is personal data. An expired row is not served and is not deleted; the next successful call for the same key replaces it. There is no retention job; rows stay until the tables are dropped. A row is written only after the sender returns a response.

**`pdl_sync_state`**: one row, `id` `singleton`. It holds the time the row was created, the last call time, the credit balance and the time the balance was read. It holds no personal data. The row is written only after the sender returns a response. The column `api_call_count` is never written; it holds its default, 0.

The extension's down migration drops both tables.

Where it sends data: the extension makes no network request itself. Calls go to the platform's authenticated send as path-relative `POST` requests, under the role `people-data-labs-api`, to the paths `/v5/person/enrich`, `/v5/company/enrich`, `/v5/person/identify`, `/v5/person/search`, `/v5/company/search` and `/v5/person/bulk`. The body carries the email, name, profile URL, phone number, ticker, domain or query that the caller sent. The platform sends the request to `api.peopledatalabs.com` and attaches the credential.

Audit events the extension writes are listed in the [API reference](api-reference.md#6-events-the-extension-writes). A `/hooks/purge` call does not delete any table row.

## 7. Limits

| Limit | Value |
|---|---|
| Cache lifetime | 168 hours (7 days) |
| Records in one bulk call | 100 |
| Search `size` | 1 to 100, default 10 |
| Search `from` | 0 or more, default 0 |
| `minLikelihood` | integer, 0 to 10, default 6 |
| Person `name`, company `name` | 200 characters, longer values are cut |
| Email | stored lower case; no length limit in the extension |
| Domain | the pattern in the API reference; a leading `www.` is removed |
| Ticker | upper-cased, 1 to 10 letters `A` to `Z` |
| Credit warning threshold | balance below 1000 |

The extension sets no rate limit or payload cap of its own. A read of its tables returns what the platform's table API returns.

## 8. Placeholders

| Placeholder | Meaning |
|---|---|
| `<gateway-url>` | The base URL of the project's gateway. |
| `<project-slug>` | The project's slug. |
| `<project-id>` | The project's id. |
| `<operator-token>` | A token the gateway accepts for the extension's routes, read from the environment (`K9O_OPERATOR_TOKEN`). |
| `<contact-email>` | An email address of the person to enrich. |
| `<person-name>` | A person's full name. |
| `<phone-number>` | A person's phone number. |
| `<company-domain>` | A company domain such as a host name with no scheme. |
| `<path>` | A route path from section 2. |
| `<person-email>` | The email address of the person. |

## 9. Where to go next

- [Usage guide](usage-guide.md): enrich a person and a company, identify, search, bulk, read the balance, remove the extension.
- [API reference](api-reference.md): every route, table, setting, event and error.
