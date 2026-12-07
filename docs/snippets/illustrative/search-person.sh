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
