# Job Radar design

## Layers
1. Ingestion: EventBridge Scheduler (daily) -> Dispatcher Lambda -> SQS (one message per source/query, DLQ after 3 tries) -> Worker Lambdas (adapter, normalize, dedupe, extract skills) -> DynamoDB.
2. Data: DynamoDB single table; Publisher Lambda (scheduled ~30 min after dispatch) builds static JSON into a versioned S3 bucket.
3. Serving: CloudFront (OAC) serves the React app and the JSON. API Lambda (Function URL) handles saved state only.
4. Platform: CloudWatch logs (7 days) and alarms, AWS Budgets ($1/$5), SSM Parameter Store, GitHub Actions CI.

A picture of all four, with the two paths through them, is in the README's Architecture
section.

## Normalized posting
{ id: "adzuna:12345", source, externalId, title, company, location, city, remote: true|false|null,
  seniority: "junior|mid|senior|staff|unknown", salary: { min, max, currency, period } | null,
  description (truncated to 4000 chars), skills: string[], url, postedAt (ISO), fetchedAt (ISO), expiresAt (epoch s) }

## DynamoDB (table JobRadar, on-demand, TTL on expiresAt)
- Posting:     PK=POSTING#<yyyy-mm-dd of postedAt>   SK=<source>#<externalId>   (stable key => re-fetch is idempotent)
- Skill count: PK=SKILLCOUNT#<skill>                 SK=<yyyy-mm-dd of postedAt>      count (ADD, only when the posting was newly inserted)
  - **Changed from "first fetch" at M3.** Keying on the fetch date makes the series a function
    of when the pipeline ran: an outage carves a false dip and the catch-up run puts a false
    spike beside it, Adzuna's `max_days_old` window smears a week of adverts onto whichever day
    we happened to fetch, and the first run files every backfilled posting under day one.
    Keying on `postedAt` makes the bucket a property of the advert. The cost is that the most
    recent days keep filling in as postings are discovered, so "today" always reads low — a
    visible, explainable artefact rather than a dip that looks like the market moving.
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
  - status is ok | stale | failed | disabled: stale means the last run failed and the data shown is the previous good run's; failed means the source has never succeeded; disabled means it is switched off in `config/sources.json` and was never asked to run.
  - `failedRequests` is published alongside `ok` when the last good run tolerated a failed
    endpoint. Without it, tolerating a dead Greenhouse board — see Adapters — would mean one
    company's jobs quietly vanishing while the panel reported `ok` forever, which is precisely the
    blindness `meta.json` exists to prevent. The status stays `ok` because the source really is
    working; the count is how it says "working, but not whole".
  - `disabled` was added after M3 review. Without it a source you had deliberately switched off was published as `failed` — the same word the panel uses for a broken adapter — which trains you to ignore the panel. It is taken from the config, not the table, so switching a source off shows up on the next publish without it having to run first.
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
- A malformed item is skipped and counted; a malformed *envelope* fails that request. One bad
  record is a feed quirk, a bad envelope means the API changed.
- Where a source is a list of independent endpoints, one dead endpoint does not fail the source.
  Greenhouse is seven company boards; of the fifteen slugs checked while writing the adapter,
  eight already 404ed, so a board being retired is the normal case. A failing board is recorded in
  `stats.reasons`, logged, and skipped. The source fails only when **every** board failed — which
  is a real outage and should go stale and be retried. Adzuna keeps aborting on the first failed
  query on purpose: its failures are the key or the quota, so they affect every query anyway.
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

## Lambdas

- **Dispatcher** (scheduled): one SQS message per enabled source, carrying the source *name*
  only. The worker loads `config/sources.json` itself, so a config change takes effect on the
  next run with no message format to version, and a message that sits in the DLQ overnight
  cannot resurrect a stale board list. SQS reports per-entry failures in the response rather
  than throwing, so those are checked and raised — otherwise a source is silently dropped.
- **Worker** (SQS): one message is one source. Failures are returned as
  `batchItemFailures`, so only the failing source is retried and the healthy sources in the
  same batch are not re-fetched. An unparseable message is reported as failed without being
  retried, since it will never parse. The body is validated with zod, not just JSON-parsed: a
  message naming no source, or a non-string source, used to become the string `"null"`, run the
  whole failure path and leave a permanent `SOURCE#null` row behind. A source that is disabled by
  the time its message arrives does nothing and reports success.
- **Publisher** (scheduled, ~30 min later): reads only. It never writes to the table, so
  re-running it is always safe and is the first thing to try when the dashboard looks wrong.
  All three documents are built and validated before any is written: a half-published set —
  new postings beside yesterday's trends — renders without complaint and is worse than none.
- **API** (Function URL): saved state only, and nothing else. It is the one piece of compute
  on the read path, which is why it is four routes and 250 lines. Authentication is the
  Function URL's own `AWS_IAM` type rather than a shared secret in the bundle; see Security.

### API routes

The dashboard reads everything else as static JSON, so this is the entire API surface.

| Method | Path | Body | Success | Failure |
| --- | --- | --- | --- | --- |
| `GET` | `/api/saved` | — | `200 {saved: SavedState[]}` | — |
| `PUT` | `/api/saved/{postingId}` | `{status, note?}` | `200 SavedState` | `400` if the body or the id is unusable |
| `DELETE` | `/api/saved/{postingId}` | — | `204` | `400` if the id is unusable |
| any | any other path | — | — | `404` |
| other | `/api/saved/...` | — | — | `405` |

`status` is one of `saved`, `applied`, `ignored`. `postingId` is `<source>:<externalId>`,
percent-encoded by the browser because it contains a colon, and validated with
`postingIdSchema` after decoding — it becomes a DynamoDB sort key, so the path is as much an
external boundary as the body.

CloudFront forwards the path it matched, so the handler receives `/api/saved` and strips the
prefix itself. Doing it here rather than in a CloudFront Function keeps the routing in one
place, costs nothing, and leaves the handler callable as `/saved` from a test.

Every response carries `cache-control: no-store`, and the `/api/*` behaviour uses CloudFront's
CachingDisabled policy: saved state is per-person and changes on click.

There are no CORS headers, deliberately. Same-origin requests need none, and their absence is
what stops another site writing here — a cross-origin `PUT` carrying JSON always triggers a
preflight, and a preflight with no `access-control-allow-origin` in the reply fails, so the
browser never sends the request.

### Idempotency, concretely

- A posting is written with `ConditionExpression: attribute_not_exists(PK)` under a key derived
  from its own `postedAt`, source and id. Re-running a day inserts nothing.
- Skill counts are incremented **only for postings that write actually inserted**, so a replayed
  SQS batch cannot inflate them.
- Counts are tallied in memory first, then written as one atomic `ADD` per (skill, day) pair.
  One `ADD` per skill per posting would be roughly 20 000 writes a day at full volume — about
  $0.75 a month, on a project whose budget is zero. Tallying makes it a few hundred.
- `ADD` rather than read-then-write because two workers running different sources can touch the
  same skill on the same day, and an atomic counter is the only thing that stays correct
  without a lock.

**Known limitation.** Postings are inserted before their skills are counted. If a counter write
fails partway through a batch — a DynamoDB throttle that outlasts the SDK's own retries — the
postings are already stored, so the SQS retry sees them as existing and counts nothing: the
counts written before the failure stand, the rest are lost. The consequence is that some skills
read low for one day. Accepted for now, and demonstrated by a test named as such in
`store/postings.test.js` so it cannot quietly stop being true. Closing it means marking each
posting as counted and re-reading the ones that are not, which changes the `fetchedAt` and
`expiresAt` semantics above — worth doing deliberately rather than in passing.

### Reads, and why there is no GSI

Every access pattern the application has is a partition read or a point write:

| What needs doing | How | Index needed |
| --- | --- | --- |
| Publish the last 90 days of postings | one Query per `POSTING#<date>` partition | no |
| Draw one skill's trend | Query `SKILLCOUNT#<skill>`, bounded by the window | no |
| List saved state | Query `USER#me`, `begins_with(SK, 'SAVED#')` | no |
| Insert a posting exactly once | PutItem with `attribute_not_exists(PK)` | no |
| Count a skill for a day | UpdateItem `ADD count 1` | no |

That table is the justification for having no GSI, which the project's rules require before
adding one. A GSI would double the write cost of every posting forever and answer nothing the
key schema does not already answer.


- Postings: one Query per day over `POSTING#<date>`, newest day first, stopping once the limit
  is reached. Up to 90 small Queries once a day, against a GSI on `postedAt` that would double
  the write cost of every posting forever.
- Trends: one Query per skill in the dictionary over `SKILLCOUNT#<skill>`, bounded by the
  window. The dictionary is the complete set of names that can ever have been counted, so
  there is nothing to discover and no Scan to run.

### Local runner

`npm run local:ingest` wires the real worker and publisher to an in-memory table and bucket and
writes the three documents to `packages/web/public/sample/`. Offline from recorded fixtures by
default, `--live` against the real APIs. It is how the M5 dashboard's sample data is generated,
and how an adapter change is checked against the JSON it ends up producing.

## Reliability
- Per-source isolation: a failing source never blocks others; retries with backoff; DLQ alarm.
- Isolation goes one level deeper where a source is several independent endpoints: one dead
  Greenhouse board does not take the other six with it. See Adapters.
- AWS clients and the parsed `config/sources.json` are built once per container and reused. Lambda
  keeps a warm container between invocations, and a client owns an HTTPS connection pool, so
  building one per invocation throws the pool away and pays for a fresh TLS handshake each time.
  The cached config is deeply frozen, because it is now shared across invocations.
- Idempotent writes and counts; re-running a day causes no duplicates.
- Reserved concurrency 2-3 on workers (rate limits and cost cap).
- Alarms: DLQ depth > 0, Lambda errors, "no new data in 36 hours".

## Security
- Least-privilege IAM per Lambda (workers: DynamoDB write + SSM read for their keys; publisher: DynamoDB read + S3 write; api: DynamoDB access limited to USER#me).
- Private S3 + CloudFront OAC. The API is behind the **same** distribution at `/api/*`: its
  Function URL is `AWS_IAM`, and the only principal allowed to invoke it is CloudFront,
  restricted to this project's distribution by `SourceArn`. Calling the URL directly gets 403
  from Lambda before any code runs.
  - This replaced the shared-secret header M3 shipped. For a static site the browser has to carry
    such a secret in its bundle, where anyone who loads the page can read it — so it only ever
    guarded against someone finding the Function URL, which is exactly what the auth type now
    does properly. Keeping both would have meant either a secret in the template or a pointless
    one in the bundle, so the secret, its SSM parameter, its IAM grant and its timing-safe
    comparison are all gone.
  - **What this is not: a login.** Anyone who can open the dashboard can change its saved state,
    because nothing here distinguishes one visitor from another. Accepted for a single-person
    radar whose mutable state is "which adverts I marked interesting". A real boundary means
    Cognito or CloudFront signed cookies; both cost more than this project is worth.
- **No CORS headers, deliberately.** Same-origin requests need none, and their absence is what
  stops another site writing here: a cross-origin PUT or DELETE carrying JSON always triggers a
  preflight, and a preflight answered without `access-control-allow-origin` never becomes a
  request. Adding permissive CORS back would open exactly the hole it looks like it closes.
- Same origin also removed the two-pass deploy: nothing needs to be told the dashboard's URL, so
  there is no placeholder-then-real-domain dance.
- **Every write carries `x-amz-content-sha256`.** OAC signs the request but not the body, and AWS
  is explicit in *Restrict access to an AWS Lambda function URL origin*: "If you use PUT or POST
  methods with your Lambda function URL, your users must compute the SHA256 of the body and
  include the payload hash value of the request body in the `x-amz-content-sha256` header when
  sending the request to CloudFront. Lambda doesn't support unsigned payloads." Without the
  header a `PUT` is refused at the authorizer before any of our code runs — so the one feature
  the API exists for would not have worked. `packages/web/src/api/saved.js` computes it with
  `crypto.subtle`; the `/api/*` behaviour already forwards it, since
  AllViewerExceptHostHeader passes every viewer header but `Host`.
  - Found by reading that page, not by deploying. Nothing local reproduces it: the handler tests
    call the function directly, and `sam validate` has no opinion on runtime signing.
  - AWS documents the requirement for PUT and POST and says nothing about DELETE, so `DELETE`
    sends the hash of its own empty body, which is right either way.
  - The browser also rejects a reply whose content type is not JSON. That is what the old error
    rewrite produced, and a wrong content type still means something upstream is answering for
    the API.
- Every value that becomes a key is validated, not just decoded. The posting id in `PUT|DELETE
  /saved/{id}` is checked against `postingIdSchema` (`<source>:<externalId>`, bounded); before
  that, `PUT /saved/../../etc/passwd`, a five-thousand-character id and a single space were all
  accepted and written straight into the user's partition as sort keys.
- No secrets or full posting bodies in logs; structured JSON logs with a run ID. `createLogger`
  wraps a plain string as `{ message }` rather than spreading it: the adapters log prose and the
  Lambda logger takes objects, and spreading a string yields one key per character. Every
  "skipped N of M items" warning was reaching CloudWatch as a 57-key map of single letters. The
  `any` on the adapter `deps` type is why the checker never said so, and `deps` is now typed.

## Frontend

```
main.jsx            QueryClient, StrictMode
 └─ App.jsx         four queries · owns the filter state · lays the page out
     ├─ lib/        pure functions, no React: filtering, ranking, gaps, rolling sums, formatting
     ├─ api/        saved.js — the only code here that writes anything
     └─ components/ presentational: props in, callbacks out
```

Where each piece of state lives, and why there:

| State | Lives in | Why |
| --- | --- | --- |
| Filters | `useState` in `App` | the table and both charts read it |
| Your skills | `localStorage` | survives a reload, needs no backend |
| The three documents | TanStack Query cache | caching, retries and loading states for free |
| Saved / applied / ignored | TanStack Query cache | server state; invalidated after every write |
| Table sort | TanStack Table | nothing outside the table cares |

The bulk of the logic is in `lib/`, which imports no React at all. That is what makes it
testable as plain functions rather than through rendered output, and it is most of why the
component tests are short.

- Vite + React 19, Tailwind 4, visx for charts, TanStack Table for the postings grid, TanStack
  Query for loading. No component library: the dashboard needs selects, checkboxes, a table and
  cards, and native elements styled with Tailwind cover all of them and are accessible by
  default. shadcn/ui stays available if something genuinely needs it.
- **visx 4.0.0 declares `react ^18 || ^19`**, so React 19.3.1 is supported. Checked against the
  registry before installing, as the brief asks.
- **TanStack Table 9.3.3**, a reworked API: features are registered explicitly, `useTable`
  replaces `useReactTable`, and `table.FlexRender` replaces the `flexRender` helper. The package
  ships version-matched guidance for coding agents under `skills/`, which is what this was built
  from rather than from memory of v8. Two consequences in `PostingsTable.jsx`: `features` and
  `columns` live at module scope, because rebuilding either invalidates the row model on every
  render; and comparators are passed as functions rather than registered string names, because
  the function form is type-checked where a misspelled key is not.
- Everything is filtered in the browser. The published set is a couple of thousand rows, which
  is nothing to filter in memory, and it is what keeps the project free of a query API. The
  filter logic lives in `lib/filters.js` as pure functions so it is tested directly rather than
  through the UI.
- Skills are AND-ed; every other filter is OR-ed within its own field. Picking React and AWS
  means "jobs wanting both", which is the question a skills radar exists to answer; picking
  Bangalore and Pune means "either", because nobody works in two cities.
- The trend chart plots a trailing 7-day rolling **sum**, not a daily count or an average. A
  daily count for a market this size is mostly zeros and ones. The first six points are dropped
  rather than drawn low, so the chart does not open with a climb that is only the window
  filling up. Both line and bar charts are anchored at zero.
- Your skills live in `localStorage`, as the brief specifies: one person, one browser, never read
  by a Lambda. Writes are guarded — Safari's private mode and blocked storage both throw — and
  the UI says when the list will not persist rather than failing.
- Unknown skills are dropped on read. The dictionary is the vocabulary postings are matched
  against, so a skill outside it could never match demand and would sit in the gaps panel
  forever looking like a bug.
- **The saved-state API is treated as optional.** It is the one writable thing here and the only
  part that can fail on its own; `npm run dev` has no Lambda and no table at all. When it is
  unreachable the status buttons disable themselves and say why, and the rest of the dashboard
  is unaffected.
- Accessibility is not an afterthought: every status is a word as well as a colour, toggles carry
  `aria-pressed`, the sortable headers carry `aria-sort`, each status button names its posting
  (six identical "Save" buttons tell a screen reader nothing), the filtered count is an
  `aria-live` region, each chart carries a text `aria-label` summarising its data, and every
  `<section>` has `aria-labelledby` — a section is a landmark only when it is named.
- Dark mode follows the system. The theme overrides are plain `:root` custom properties inside a
  media query, **not** a second `@theme` block: `@theme` is a build-time directive that Tailwind
  reads to generate utilities, so nesting one inside `@media` does not make it conditional. The
  first version did that and light mode never rendered at all.
- The bundle is 487 kB raw, 152 kB gzipped. Mostly React, visx and TanStack. Worth splitting if
  it grows; not worth it yet.

## Infrastructure (infra/template.yaml)

- One SAM stack, region `ap-south-1`. Validated offline with `sam validate --lint`; the SAM CLI
  is a tool, not a repository dependency, and is not committed.
- **Nothing here carries a standing charge.** No VPC, no NAT gateway, no API Gateway, no Athena,
  no GSI, no point-in-time recovery, no DynamoDB stream, no SNS topic, no custom domain, no KMS
  customer key. Everything is per-request or free at this volume.
- DynamoDB: on-demand, TTL on `expiresAt`, SSE with the AWS-owned key, `DeletionPolicy: Retain`.
  The skill history is the one thing here that cannot be rebuilt, because the source APIs only
  serve a recent window.
- S3: private, versioned, all public access blocked, readable only by this distribution through
  Origin Access Control with an `AWS:SourceArn` condition. Old versions expire after 30 days, so
  rollback is possible without paying to keep every daily document forever.
- CloudFront: HTTP/2 and 3, the managed CachingOptimized policy on the dashboard, CachingDisabled
  on `/api/*`.
- **Client-side routing is a CloudFront Function, not a `CustomErrorResponses` rule.** Mapping
  403 and 404 onto `index.html` with a 200 is the usual trick and was the first version here. It
  is wrong on a distribution that also serves an API: `CustomErrorResponses` is
  distribution-wide, so the API's own 404, and any 403 from the Function URL's authorizer,
  reached the browser as `200 OK` carrying a page of HTML where the JSON should be. A rejected
  write looked like a successful one. A `viewer-request` function on the default behaviour alone
  rewrites extensionless paths to `/index.html` and leaves `/api/*` untouched, so both sides now
  report their real status. 2M invocations a month are free and this serves a few hundred;
  $0.10/million beyond that. The one metered resource in the stack, approved before adding.
  - The rewrite cannot be dropped instead: the bucket policy grants `s3:GetObject` without
    `s3:ListBucket`, so S3 answers a missing key with 403, and that 403 is what every dashboard
    deep link looks like.
- SQS: an ingest queue with a 14-day dead-letter queue behind it, `maxReceiveCount` 3, and a
  visibility timeout six times the worker's own. `BatchSize: 1`, so one slow source never delays
  another, with `ReportBatchItemFailures` — without which the handler's `batchItemFailures` is
  ignored and a partial failure redelivers the whole batch.
- Four log groups are declared explicitly. Lambda creates its own on first invocation with
  retention set to never expire, and no function property changes that, so without these
  resources the logs accumulate and bill forever.
- Three alarms with no SNS action: DLQ not empty, publisher errors, and no worker invocation in
  36 hours. The last is the one that catches a silent pipeline — the failure mode that looks
  exactly like a quiet job market.
- Reserved concurrency everywhere: dispatcher 1, worker 2, publisher 1, api 5. On the worker it
  is what keeps the per-container rate limiters meaningful; on the api it caps what a flood can
  cost.
- IAM is written per function rather than with SAM's policy templates, because the templates are
  broader than needed:
  - dispatcher: `sqs:SendMessage` on one queue. No DynamoDB access at all, which is why its
    environment carries no `TABLE_NAME`.
  - worker: `PutItem`, `UpdateItem`, `GetItem` on the table — no `Query`, no `Scan`, no
    `DeleteItem` — plus `GetParameters` under the Adzuna prefix and `kms:Decrypt` scoped to SSM
    by a `ViaService` condition.
  - publisher: `Query` and `GetItem` on the table, `PutObject` under `data/*` only, so a bug
    cannot overwrite the dashboard's own HTML in the same bucket.
  - api: `Query`, `PutItem`, `DeleteItem` restricted by `dynamodb:LeadingKeys` to `USER#me`, so
    it cannot read a posting or a skill count even if something else here is wrong. No SSM or
    KMS grant at all, since there is no longer a secret to fetch.
- The SSM parameters are referenced, never created: a SecureString cannot be created by
  CloudFormation without putting its value in the template.
- Lambdas are bundled with esbuild, `@aws-sdk/*` marked external so the runtime's own copy is
  used. `CodeUri` is the workspace root, not `packages/ingest`: SAM copies only the `CodeUri`
  tree and runs `npm install` in it, so a narrower root made npm try to fetch `@job-radar/core`
  from the public registry.
- Each AWS client lives in its own module under `src/aws/`. An external import cannot be
  tree-shaken — the bundler cannot know whether importing it has side effects — so one module
  exporting all four clients put all four into every bundle, and the API loaded the SQS and SSM
  packages at each cold start to use neither. Now each function loads only what it calls:
  dispatcher `client-sqs`; worker `client-dynamodb`, `client-ssm`, `lib-dynamodb`; publisher
  `client-dynamodb`, `client-s3`, `lib-dynamodb`; api `client-dynamodb`, `lib-dynamodb`.
- `config/sources.json` is a static import rather than a file read for the same reason: a path
  relative to `import.meta.url` points outside the deployment package once the handler is
  bundled.

## CI

Three jobs on every push and pull request, all read-only:

| Job | What it runs | Why it is its own job |
| --- | --- | --- |
| Checks | `npm test`, lint, typecheck, `format:check`, build | The four gates `CLAUDE.md` requires, plus the bundle. Finishes in about a minute. |
| Smoke | `local:ingest`, then Playwright against the built bundle | Needs a Chromium download, so keeping it separate means a broken unit test still reports fast. |
| Template | `cfn-lint` on `infra/template.yaml` | cfn-lint understands the SAM transform by itself, so this needs neither the SAM CLI nor AWS credentials. |

Actions are pinned to commit SHAs rather than tags, because a tag can be moved to point at
different code and that is the whole of the supply-chain risk. `permissions: contents: read`,
and `concurrency` cancels a run whose commit has already been superseded.

**Deploying is deliberately not in CI.** The brief's stack line says GitHub Actions with OIDC,
and OIDC is the right answer for a team — but it means creating an IAM role that can deploy
the whole stack, which is a standing credential for a project that deploys perhaps once a
month, from one laptop, by one person. `npm run infra:deploy` is the smaller attack surface.
If this ever gets a second contributor, the role is the first thing to add.

The smoke test ingests from the recorded fixtures, never `--live`: CI must not depend on
Greenhouse being up, and it holds no Adzuna credentials.

## Evolution
- >~20k postings: move filtering to the API or add Athena over Parquet snapshots in S3.
- Resume-to-JD Matcher: separate stack (Bedrock, Haiku for extraction), linked from each posting.
- New source = one new adapter file + an entry in config/sources.json.
