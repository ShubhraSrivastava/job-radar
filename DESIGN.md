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
Every document carries `contractVersion` (= `DATA_CONTRACT_VERSION` in packages/core). The
frontend refuses a document from a newer contract rather than render data it may
misinterpret; an older one is read as-is. Schemas strip unknown keys instead of rejecting
them, so adding a field stays backwards compatible and only a meaning change bumps the version.
- postings.json: { contractVersion, generatedAt, count, postings: [...] } — latest ~2000 postings, descriptions truncated to ~600 chars.
- trends.json: { contractVersion, generatedAt, windowDays, skills: [{ skill, total, change30d, series: [{ date, count }] }] }
  - change30d is a ratio (0.5 = +50%) or null when there is no earlier period; the series is dense, with explicit zeros.
- meta.json: { contractVersion, generatedAt, sources: [{ source, lastSuccessAt, lastRunCount, status, error? }] }
  - status is ok | stale | failed: stale means the last run failed and the data shown is the previous good run's; failed means the source has never succeeded.
- If a source fails, keep its last good data and mark it stale in meta.json.
- All date keys are UTC. A key that shifted with the viewer's offset would file one posting under two days.

## Sources (verify current docs before use)
- Adzuna API (India: country code `in`): needs app_id/app_key, paginated search by keyword/location, supports max_days_old.
- Greenhouse Job Board API: public per-company endpoint (boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true).
- Lever Postings API: public per-company endpoint (api.lever.co/v0/postings/{company}?mode=json).
- Later: Ashby public boards, HN "Who is hiring" via Algolia, Remotive/Arbeitnow for remote trends.
- No official public job-search API exists for LinkedIn or Indeed; do not scrape them.

## Skill extraction
- `skills.json` holds canonical names, aliases and categories; one alias never maps to two skills.
- Matching uses explicit boundary lookarounds, not `\b`, which breaks at both ends of `c++`,
  at the start of `.net` and inside `ci/cd`. A following digit is allowed, so `C++17` and
  `Java8` match; a following letter is not, so `java` is not found inside `javascript`.
- Aliases that are also ordinary English ("go", "rest", "express", "swift", "node", "agents",
  "lambda") are *guarded*: they only count when neighbouring words support it, and a denial
  list overrides. Guard windows stop at sentence boundaries, so "…with Express. Express
  yourself" does not veto itself.
- "R" is deliberately absent: a one-letter alias cannot be disambiguated safely.
- Seniority is read from the title first and only falls back to the description's
  years-of-experience bar. Staff is never inferred from tenure — it is scope, not years.
- Remote is true | false | null, and **hybrid reports false**: the "remote only" filter exists
  to find roles with no office requirement. `workMode: remote | hybrid | onsite | unknown` carries
  the three-way answer alongside it, because Lever states it outright in `workplaceType`;
  `remote` is that field flattened for filtering.
- Salary figures are kept in the currency and period the posting quoted; they are never
  converted. "up to 45 LPA" becomes a max with a null min, not a point figure.

## Adapters

- One file per source under `packages/ingest/src/adapters/`, each exporting
  `fetchPostings(config, deps)`. `deps` carries `fetchJson`, `waitTurn`, `now` and `logger`, so
  tests never open a socket.
- The return is `{ postings, stats }`, not a bare array. `stats` counts requests, items received,
  items skipped (with a reason each) and duplicates, which is what `meta.json` needs to report a
  source as ok, stale or failed.
- A malformed item is skipped and counted; a malformed *envelope* throws. One bad record is a feed
  quirk, a bad envelope means the API changed.
- All three funnel through `normalize/posting.js`, so "normalized" means one thing: one id scheme,
  one set of detectors over the same text, one zod gate.
- Skills, seniority and work mode are read from the **full** description; the 4000-character cap
  applies only to what is stored. The cap is about DynamoDB item size and must not decide what the
  market is asking for — these adverts name the stack near the end.
- Cities are canonicalised (Bangalore to Bengaluru; Gurgaon, Gurugram and Noida to Delhi NCR),
  because the NCR is one job market under several municipal names. An unrecognised place yields
  `city: null` rather than a guess.
- Global boards are filtered to India in the adapter. An excluded posting is not a skipped one:
  a Databricks role in Munich is fine, just not on this radar.
- HTTP: per-attempt `AbortController` timeout, bounded retries with exponential backoff and full
  jitter, `Retry-After` honoured over the computed delay, and a per-source minimum gap between
  requests. Retried: network failures, 429, 5xx. Not retried: every other 4xx.
- Credentials travel as Adzuna query parameters, so every URL is redacted before it reaches a log
  or an error message.

### What the APIs actually do (verified, not assumed)

- **Adzuna** truncates `description` to 500 characters server-side with no way to ask for more, so
  every Adzuna posting carries `descriptionTruncatedBySource: true` and this source under-reports
  skills by construction. `salary_is_predicted` is the string `'1'` and marks an Adzuna estimate,
  not quoted pay, so those figures are dropped. HTTP 410 means "Authorisation failed", not "gone".
  Currency comes from the country queried, since the API sends none.
- **Greenhouse** does not paginate: `page`, `per_page` and `limit` each returned all 152 jobs of a
  live board. One request per board, with `content=true` — roughly 18x the bytes, and the only way
  to get a description at all. `first_published` is the real posting date; `updated_at` moves on any
  edit. Pay is not on the list endpoint: it lives in `pay_input_ranges` (in cents, often several
  zone ranges) on the single-job endpoint, so Greenhouse postings have `salary: null` until one
  request per job is worth making. `content` is escaped HTML and needs more than one unescape pass.
- **Lever** returns a bare top-level array, which its docs omit, and pages properly with
  `skip`/`limit`. `workplaceType` returns `onsite`, though the docs write `on-site`. `createdAt` is
  undocumented but always present, in epoch milliseconds. `salaryRange` is structured, with an
  `interval` such as `per-year-salary`; `one-time` yields no salary, because a fixed payment is not
  a rate. The stack sits in the titled `lists`, not in `descriptionPlain`.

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
