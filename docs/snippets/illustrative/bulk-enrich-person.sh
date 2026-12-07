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
