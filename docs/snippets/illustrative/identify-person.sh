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
