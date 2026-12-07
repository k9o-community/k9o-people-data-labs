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
