# Job Radar design

## Layers
1. Ingestion: EventBridge Scheduler (daily) -> Dispatcher Lambda -> SQS (one message per source/query, DLQ after 3 tries) -> Worker Lambdas (adapter, normalize, dedupe, extract skills) -> DynamoDB.
2. Data: DynamoDB single table; Publisher Lambda (scheduled ~30 min after dispatch) builds static JSON into a versioned S3 bucket.
3. Serving: CloudFront (OAC) serves the React app and the JSON. API Lambda (Function URL) handles saved state only.
4. Platform: CloudWatch logs (7 days) and alarms, AWS Budgets ($1/$5), SSM Parameter Store, GitHub Actions CI/CD with OIDC.

## Normalized posting
{ id: "adzuna:12345", source, externalId, title, company, location, city, remote: true|false|null,
  seniority: "junior|mid|senior|staff|unknown", salary: { min, max, currency, period } | null,
  description (truncated to 4000 chars), skills: string[], url, postedAt (ISO), fetchedAt (ISO), expiresAt (epoch s) }

## DynamoDB (table JobRadar, on-demand, TTL on expiresAt)
- Posting:     PK=POSTING#<yyyy-mm-dd of postedAt>   SK=<source>#<externalId>   (stable key => re-fetch is idempotent)
- Skill count: PK=SKILLCOUNT#<skill>                 SK=<yyyy-mm-dd of first fetch>   count (ADD, only when the posting was newly inserted)
- Source state:PK=SOURCE#<source>                    SK=STATE   lastSuccessAt, lastRunCount, lastError
- Saved state: PK=USER#me                            SK=SAVED#<postingId>   status: saved|applied|ignored, note, updatedAt
- TTL: postings 90 days, skill counts 400 days.
- Writes use ConditionExpression attribute_not_exists(PK) for postings.

## Static JSON (S3, versioned; served via CloudFront)
- postings.json: latest ~2000 postings, descriptions truncated to ~600 chars.
- trends.json: { generatedAt, windowDays, skills: [{ skill, total, change30d, series: [{ date, count }] }] }
- meta.json: { generatedAt, sources: [{ source, lastSuccessAt, lastRunCount, status, error? }] }
- If a source fails, keep its last good data and mark it stale in meta.json.

## Sources (verify current docs before use)
- Adzuna API (India: country code `in`): needs app_id/app_key, paginated search by keyword/location, supports max_days_old.
- Greenhouse Job Board API: public per-company endpoint (boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true).
- Lever Postings API: public per-company endpoint (api.lever.co/v0/postings/{company}?mode=json).
- Later: Ashby public boards, HN "Who is hiring" via Algolia, Remotive/Arbeitnow for remote trends.
- No official public job-search API exists for LinkedIn or Indeed; do not scrape them.

## Reliability
- Per-source isolation: a failing source never blocks others; retries with backoff; DLQ alarm.
- Idempotent writes and counts; re-running a day causes no duplicates.
- Reserved concurrency 2-3 on workers (rate limits and cost cap).
- Alarms: DLQ depth > 0, Lambda errors, "no new data in 36 hours".

## Security
- Least-privilege IAM per Lambda (workers: DynamoDB write + SSM read for their keys; publisher: DynamoDB read + S3 write; api: DynamoDB access limited to USER#me).
- Private S3 + CloudFront OAC. API protected by IAM or a shared-secret header.
- No secrets or full posting bodies in logs; structured JSON logs with a run ID.

## Frontend
- Loads static JSON via TanStack Query (long staleTime); filtering and sorting in the browser.
- Filters in URL search params; profile skills in localStorage; saved state via API Lambda.
- Charts with visx: skill trend lines, top-skills bars, sparklines, gap bars.

## Evolution
- >~20k postings: move filtering to the API or add Athena over Parquet snapshots in S3.
- Resume-to-JD Matcher: separate stack (Bedrock, Haiku for extraction), linked from each posting.
- New source = one new adapter file + an entry in config/sources.json.
