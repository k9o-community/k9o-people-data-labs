# People Data Labs API reference

Every function, route, table, setting, event and error of People Data Labs. For orientation, see the [README](README.md).

URL of every route: `<gateway-url>/@<project-slug>/extensions/people-data-labs/api/people-data-labs<path>`. Every route is a `POST` that takes a JSON body and `Authorization: Bearer <operator-token>`.

## Contents

1. [Functions](#1-functions)
2. [Routes and webhooks](#2-routes-and-webhooks)
3. [Tables](#3-tables)
4. [Schedules](#4-schedules)
5. [Settings](#5-settings)
6. [Events the extension writes](#6-events-the-extension-writes)
7. [Errors](#7-errors)

## 1. Functions

The extension runs one sandbox function, `bff` (runtime `bun`, tier `sandbox`, entry point `src/background.ts`). It serves every route below. It has no schedule, no webhook ingress and no event subscription.

## 2. Routes and webhooks

The extension declares no webhook. The routes are below.

Every route that reaches People Data Labs hands a request to the platform's authenticated send under the role `people-data-labs-api`. When the send does not complete, the route returns `503 PDL_CREDENTIAL_BROKER_UNAVAILABLE`. The "Output" tables describe the body a 200 carries.

### `POST /enrich/person`

Enriches one person: from the cache when a row is live, otherwise from People Data Labs.

| | |
|---|---|
| Called by | any caller the gateway admits to the runtime API |
| Needs | a token the gateway accepts for the project of the URL; the extension names no role |
| Idempotent | no: a miss replaces the cache row and the stored balance |
| Limits | field lengths below; cache lifetime 168 hours; no rate limit in the extension |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `email` | string | one of `email`, `name`, `profile` | | Trimmed, lower-cased. Not checked for format. |
| `name` | string | see above | | Trimmed, cut at 200 characters. |
| `profile` | string | see above | | Trimmed. A social profile URL. |
| `minLikelihood` | integer | no | `6` | 0 to 10. A numeric string such as `"5"` is also accepted on this route. |

Fields of another type are ignored. An empty string counts as not sent. Checks run in this order: match fields, `minLikelihood`, cache, send.

Cache key: `person` followed by `|e:<email>`, `|n:<name>` (lower case) and `|p:<profile>` for each field present. The key does not contain `minLikelihood`. The cache is read and written only when the lookup carries an `email`.

The request the extension sends: `POST /v5/person/enrich`, header `Content-Type: application/json`, body `{ "min_likelihood", "pretty": false, "email", "name", "profile" }` with only the match fields present. When the response carries a `likelihood` below `minLikelihood`, the route returns `PDL_PERSON_NOT_FOUND`.

**Output**

| Field | Type | Notes |
|---|---|---|
| (the object) | object | The People Data Labs response object, parsed and returned unchanged. A cache hit returns the stored object. |

On a miss that returns, the extension stores the result in `pdl_enrichments` (when the lookup carries an `email`, or for a company), updates `pdl_sync_state` (last call time, and the balance when a header carries one), and writes the audit events in section 6 when their conditions hold. A cache hit writes nothing.

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| `PDL_MISSING_MATCH_FIELD` | 400 | No `email`, `name` or `profile`. | Send one. |
| `PDL_INVALID_LIKELIHOOD` | 400 | `minLikelihood` is not an integer from 0 to 10. | Send an integer from 0 to 10. |
| `PDL_CREDENTIAL_BROKER_UNAVAILABLE` | 503 | No live cache row, and the platform's authenticated send did not complete. | Check the binding of `people-data-labs-api`, then retry. |
| `PDL_PERSON_NOT_FOUND` | 404 | The response `likelihood` is below `minLikelihood`. | Lower `minLikelihood` or send more match fields. |
| `PDL_API_KEY_INVALID` | 401 | People Data Labs returned 401. | Check the key bound to `people-data-labs-api`. |
| `PDL_INSUFFICIENT_CREDITS` | 402 | People Data Labs returned 402. | Raise the People Data Labs allocation. |
| `PDL_API_RATE_LIMITED` | 429 | People Data Labs returned 429. | Retry after a pause. |
| `PDL_INVALID_QUERY_DSL` | 400 | People Data Labs returned 400. The message carries People Data Labs' `error` field. | Correct the input. |
| `PDL_UPSTREAM_ERROR` | 502 | People Data Labs returned a body that is not a JSON object. | Retry. |

**Example**: `snippets/illustrative/enrich-person.sh`

### `POST /enrich/company`

Enriches one company by domain, name or ticker, with the same cache and send path as `/enrich/person`.

| | |
|---|---|
| Called by | any caller the gateway admits to the runtime API |
| Needs | a token the gateway accepts for the project of the URL; the extension names no role |
| Idempotent | no: a miss replaces the cache row and the stored balance |
| Limits | field lengths below; cache lifetime 168 hours |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `domain` | string | one of `domain`, `name`, `ticker` | | Trimmed, lower-cased, a leading `www.` removed, then matched against `^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$` (case-insensitive). |
| `name` | string | see above | | Trimmed, cut at 200 characters. |
| `ticker` | string | see above | | Trimmed, upper-cased, matched against `^[A-Z]{1,10}$`. |

Cache key: `company` followed by `|d:<domain>`, `|n:<name>` (lower case) and `|t:<ticker>` for each field present.

Request: `POST /v5/company/enrich`, body `{ "pretty": false, "website": <domain>, "name": <name>, "ticker": <ticker> }` with only the fields present.

**Output**: as for `/enrich/person`.

**Errors**: as for `/enrich/person`, except that `PDL_INVALID_LIKELIHOOD` and `PDL_PERSON_NOT_FOUND` do not occur. `PDL_MISSING_MATCH_FIELD` (400) is returned when none of the three fields is sent, when `domain` is not a valid host name, and when `ticker` is not 1 to 10 letters.

**Example**: `snippets/illustrative/enrich-company.sh`

### `POST /identify`

Looks a person up from partial details through the People Data Labs Identify call. It does not read or write the cache.

| | |
|---|---|
| Called by | any caller the gateway admits to the runtime API |
| Needs | a token the gateway accepts for the project of the URL; the extension names no role |
| Idempotent | no |
| Limits | none in the extension |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `email` | string | one of the four | | Trimmed, lower-cased. |
| `name` | string | see above | | Trimmed. |
| `phone` | string | see above | | Trimmed. |
| `profile` | string | see above | | Trimmed. |
| `minLikelihood` | integer | no | `6` | 0 to 10. A numeric string is also accepted. |

An empty string counts as a parameter that was sent. When no string field is present, the route answers 400 with the body `{ "error": "PDL_MISSING_MATCH_FIELD", "message": "At least one identify parameter required." }`. That body carries the code in `error`; every other error carries it in `code`.

Request: `POST /v5/person/identify`, body is the parameters sent, plus `min_likelihood` and `"pretty": false`.

**Output**: as for `/enrich/person`. The route updates the stored balance when a header carries one, and writes `api.called` when it is on (never, by default). It does not set the last call time.

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| `PDL_MISSING_MATCH_FIELD` | 400 | No string field among the four. | Send one. |
| `PDL_INVALID_LIKELIHOOD` | 400 | `minLikelihood` is not an integer from 0 to 10. | Send an integer from 0 to 10. |
| `PDL_CREDENTIAL_BROKER_UNAVAILABLE` | 503 | The platform's authenticated send did not complete. | Check the binding of `people-data-labs-api`, then retry. |
| `PDL_API_KEY_INVALID`, `PDL_INSUFFICIENT_CREDITS`, `PDL_API_RATE_LIMITED`, `PDL_INVALID_QUERY_DSL`, `PDL_UPSTREAM_ERROR` | 401, 402, 429, 400, 502 | As for `/enrich/person`. | As there. |

**Example**: `snippets/illustrative/identify-person.sh`

### `POST /search/person` and `POST /search/company`

Refuse every request: search is off. The checks that follow the first one describe what each route reads if search were on; no request reaches them.

| | |
|---|---|
| Called by | any caller the gateway admits to the runtime API |
| Needs | a token the gateway accepts for the project of the URL; the extension names no role |
| Idempotent | yes |
| Limits | none |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `structured` | object | no | | A structured query; takes precedence over `query`. Fields below. |
| `query` | object | when `structured` is absent | | A raw Elasticsearch-style query. Must be a non-null object that is not an array. |
| `size` | integer | no | `10` | 1 to 100. A value that is not a number gives 10. |
| `from` | integer | no | `0` | 0 or more. A value that is not a number gives 0. |

The route ignores the body's `search_enabled`. It answers `403 PDL_SEARCH_DISABLED` before it reads `size`, `from`, `structured` or `query`, and makes no request.

Structured fields, each a lower-cased `term` in a `bool.must` list, with the People Data Labs field each maps to: `jobTitleRole` to `job_title_role`, `jobTitleLevel` to `job_title_levels`, `locationCountry` to `location_country`, `locationRegion` to `location_region`, `companyName` to `job_company_name`, `companyIndustry` to `job_company_industry`, `companyFundingStage` to `job_company_inferred_revenue`, and `companySize` (`{ min, max }`) to a `range` on `job_company_size`. The same builder serves both routes and writes these person field names for both.

Request (not reached): `POST /v5/person/search` or `POST /v5/company/search`, body `{ "query", "size", "from", "pretty": false }`.

**Output**: none. Every request returns the error below.

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| `PDL_SEARCH_DISABLED` | 403 | Every request. | None; a retry returns the same error. |

**Example**: `snippets/illustrative/search-person.sh`

### `POST /bulk/person`

Enriches up to 100 people in one request. It does not read or write the cache.

| | |
|---|---|
| Called by | any caller the gateway admits to the runtime API |
| Needs | a token the gateway accepts for the project of the URL; the extension names no role |
| Idempotent | no |
| Limits | 100 records a call |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `records` | array of object | no | `[]` | At most 100. Each has `email`, `name` or `profile` (strings), validated and normalised as for `/enrich/person`. |
| `minLikelihood` | integer | no | `6` | 0 to 10, applied to every record. A value that is not a number gives 6. |

A record's own `minLikelihood` is validated (0 to 10, integer) but the outgoing request uses the call-level value for every record. A record with none of the three match fields returns `PDL_MISSING_MATCH_FIELD`. A missing or empty `records` passes validation and is sent. Checks run in this order: `minLikelihood`, record count, records, send.

Request: `POST /v5/person/bulk`, body `{ "requests": [ { "params": { "min_likelihood", "email", "name", "profile" } } ] }`.

**Output**

| Field | Type | Notes |
|---|---|---|
| `results` | array of object | The `items` array of the People Data Labs response, or the response itself when it is an array; an empty array otherwise. |

The route updates the stored balance and the last call time, and writes `api.called` with the record count when it is on (never, by default).

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| `PDL_BULK_DISABLED` | 403 | The setting `bulk_enrichment_enabled` is `false`. It is `true` and nothing changes it, so the route does not return this code. | None. |
| `PDL_BULK_SIZE_EXCEEDED` | 400 | More than 100 records. | Split the list. |
| `PDL_MISSING_MATCH_FIELD` | 400 | A record has no `email`, `name` or `profile`. | Fix the record. |
| `PDL_INVALID_LIKELIHOOD` | 400 | A `minLikelihood` is not an integer from 0 to 10. | Correct it. |
| `PDL_CREDENTIAL_BROKER_UNAVAILABLE` | 503 | The platform's authenticated send did not complete. | Check the binding of `people-data-labs-api`, then retry. |
| `PDL_API_KEY_INVALID`, `PDL_INSUFFICIENT_CREDITS`, `PDL_API_RATE_LIMITED`, `PDL_INVALID_QUERY_DSL`, `PDL_UPSTREAM_ERROR` | 401, 402, 429, 400, 502 | As for `/enrich/person`. | As there. |

**Example**: `snippets/illustrative/bulk-enrich-person.sh`

### `POST /hooks/purge`

Writes the removal audit event.

| | |
|---|---|
| Called by | the platform on removal, or a caller the gateway admits |
| Needs | a token the gateway accepts for the project of the URL |
| Idempotent | no: each call writes one event |
| Limits | none |

**Input**: none read.

**Output**

| Field | Type | Notes |
|---|---|---|
| `ok` | boolean | `true`. |

The route writes `extension.people-data-labs.install.removed` with an empty payload, regardless of any flag. It deletes no table row and holds no credential to remove.

**Errors**: none from the extension.

**Example**: `snippets/illustrative/purge-install.sh`

### `POST /hooks/enable` and `POST /hooks/configure`

Each route ignores its input and always returns `503 PDL_CREDENTIAL_BROKER_UNAVAILABLE`. The message says that install and configuration need the platform's credential service, because an extension may not hold a People Data Labs API key.

## 3. Tables

Both are created by migration `001_init` in the schema `k9o_<proj_id>_ext_people_data_labs`. The extension's function reads and writes them; an operator with table access can read them. No table has a retention job. The down migration `001_init.down` drops both. The extension sets no read page size; the platform's table API sets it.

### `pdl_enrichments`

One row per cache key.

| Column | Type | Null | Default | Meaning |
|---|---|---|---|---|
| `cache_key` | text | no | | Primary key; the key forms above. |
| `email` | text | yes | | The lower-case email of a person lookup; `NULL` for a company row. |
| `result` | jsonb | no | | The People Data Labs response object, stored as a JSON string. |
| `cached_at` | timestamptz | no | `now()` | Time of the write. |
| `expires_at` | timestamptz | no | | `cached_at` plus 168 hours. A row past it is not served. |

Index: `idx_pdl_enrichments_expires` on `expires_at`.

### `pdl_sync_state`

One row, with `id` `singleton`, created by the first write.

| Column | Type | Null | Default | Meaning |
|---|---|---|---|---|
| `id` | text | no | `singleton` | Primary key. |
| `installed_at` | timestamptz | no | `now()` | Time the row was created. |
| `api_call_count` | bigint | no | `0` | The extension never writes it. |
| `last_api_call` | timestamptz | yes | | Set after a person enrichment, company enrichment or bulk call returns. |
| `credit_balance` | bigint | yes | | The number in the response header `x-rate-limit-remaining`, or `ratelimit-remaining` when that is absent, when it parses as an integer. |
| `balance_updated_at` | timestamptz | yes | | Time `credit_balance` was written. |

A cache hit and a refused call write nothing.

## 4. Schedules

None.

## 5. Settings

The manifest declares three feature flags, scope `project`. `default_person_min_likelihood` and `enrichment_cache_ttl_hours` are not manifest flags; the code holds their defaults. The platform offers an extension no install-settings reader, so the extension applies the defaults below, and a value in a request body changes nothing.

| Name | Type | Default | Range | Takes effect | Who changes it |
|---|---|---|---|---|---|
| `audit_api_calls_enabled` | boolean | `false` | `true`, `false` | The default is in force; no value is read. | nobody |
| `bulk_enrichment_enabled` | boolean | `true` | `true`, `false` | The default is in force; no value is read. | nobody |
| `search_enabled` | boolean | `false` | `true`, `false` | The default is in force; no value is read. | nobody |
| `default_person_min_likelihood` | integer | `6` | 0 to 10 | The default is in force; no value is read. | nobody |
| `enrichment_cache_ttl_hours` | integer | `168` | 0 or more; 0 turns the cache off | The default is in force; no value is read. | nobody |

## 6. Events the extension writes

| Event | When | Payload |
|---|---|---|
| `extension.people-data-labs.api.called` | After a successful call, when `audit_api_calls_enabled` is `true`. It is `false`, so the event is not written. | `{ "method": "enrich_person" \| "enrich_company", "cache_miss": true }`, `{ "method": "identify" }`, `{ "method": "search_person" \| "search_company" }` or `{ "method": "bulk_enrich_person", "record_count": integer }` |
| `extension.people-data-labs.credits.warning` | A response carries a balance below 1000. The flag `audit_api_calls_enabled` does not gate it. Every such response writes one event; none is skipped for a repeat. | `{ "balance": integer, "threshold": 1000 }` |
| `extension.people-data-labs.install.removed` | `POST /hooks/purge`, every call. | `{}` |

## 7. Errors

The extension raises the codes below with the status shown. The platform raises its own errors (for example `K9O_VALIDATION_ERROR`, `K9O_UNAUTHORIZED`, `K9O_FORBIDDEN`, `K9O_BFF_INTERNAL_ERROR`); the extension does not redeclare them. An error carries no `reason` field.

| Code | Status | Where | Retry can succeed |
|---|---|---|---|
| `PDL_MISSING_MATCH_FIELD` | 400 | `/enrich/person`, `/enrich/company`, `/identify`, `/bulk/person`: missing fields, or an invalid domain or ticker | after correction |
| `PDL_INVALID_LIKELIHOOD` | 400 | `minLikelihood` outside 0 to 10 or not an integer | after correction |
| `PDL_BULK_SIZE_EXCEEDED` | 400 | `/bulk/person`: more than 100 records | after correction |
| `PDL_INVALID_QUERY_DSL` | 400 | a People Data Labs 400; also `size` or `from` out of range, or a `query` that is not an object (search routes) | after correction |
| `PDL_API_KEY_INVALID` | 401 | People Data Labs returned 401 | after the key is fixed |
| `PDL_INSUFFICIENT_CREDITS` | 402 | People Data Labs returned 402 | after the allocation is raised |
| `PDL_SEARCH_DISABLED` | 403 | `/search/person`, `/search/company`, every request | no |
| `PDL_BULK_DISABLED` | 403 | `/bulk/person` when `bulk_enrichment_enabled` is `false`; no route returns it | no |
| `PDL_PERSON_NOT_FOUND` | 404 | `/enrich/person`: `likelihood` below `minLikelihood` | with a lower `minLikelihood` |
| `PDL_API_RATE_LIMITED` | 429 | People Data Labs returned 429 | yes |
| `PDL_UPSTREAM_ERROR` | 502 | People Data Labs returned a body that is not a JSON object | yes |
| `PDL_CREDENTIAL_BROKER_UNAVAILABLE` | 503 | uncached enrichment, identify and bulk when the send does not complete; `/hooks/enable` and `/hooks/configure` always | for the first group, after the binding is corrected |

The `PDL_MISSING_MATCH_FIELD` answer of `/identify` carries the code in `error`, not in `code`. The error body shape on the wire is otherwise the gateway's; the snippets read `code` and `message` from it.
