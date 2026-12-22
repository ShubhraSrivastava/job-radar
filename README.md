# Job Radar

[![CI](https://github.com/ShubhraSrivastava/job-radar/actions/workflows/ci.yml/badge.svg)](https://github.com/ShubhraSrivastava/job-radar/actions/workflows/ci.yml)

A personal job-market radar. Every day it pulls job postings from official APIs and
public feeds, extracts the skills each one asks for, and turns that into a dashboard
showing what the market actually wants — and where my own skills fall short of it.

Built to run for about **$0/month** on AWS.

> **Status: M7 complete — everything except the deploy.** The ingest pipeline, the
> dashboard, the SAM template and CI all work; `npm run local:ingest && npm run dev`
> runs the whole thing on your machine with no AWS account. Nothing is deployed yet.
> See [Milestones](#milestones) for exactly what works today.

## Contents

- [What it does](#what-it-does)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [Stack](#stack)
- [Repo layout](#repo-layout)
- [Getting started](#getting-started)
- [Scripts](#scripts)
- [Milestones](#milestones)
- [Cost](#cost)
- [Decisions and trade-offs](#decisions-and-trade-offs)
- [Runbook](#runbook)

## What it does

A daily pipeline ingests postings from official sources into DynamoDB, publishes static
JSON to S3, and a React dashboard reads it:

- **Trends** — skill demand over time, top skills this week, sparklines.
- **Postings** — a filterable table (skill, location, remote, seniority, company,
  source, free text) with a detail drawer.
- **Your gaps** — my own skills, held in `localStorage`, compared against market demand.
- **Saved / applied / ignored** — per-posting state, the only feature that needs an API.
- **Source health** — per-source last-updated time and status.

Out of scope for now, but designed for: an LLM resume-to-JD matcher, Athena/Parquet
history, notifications.

## Screenshots

Running on the local sample data — six postings from the recorded fixtures, which is
why the charts are sparse. Regenerate with `npm run local:ingest && npm run screenshots`.

| Light                                                                                                            | Dark                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| [![The dashboard in light mode](./docs/screenshots/dashboard-light.png)](./docs/screenshots/dashboard-light.png) | [![The dashboard in dark mode](./docs/screenshots/dashboard-dark.png)](./docs/screenshots/dashboard-dark.png) |

<p align="center">
  <img src="./docs/screenshots/gaps.png" alt="The gaps panel, comparing your skills against market demand" width="420" />
</p>

## Architecture

Two paths that never meet. **Writing** is a daily pipeline that ends in three JSON
files. **Reading** is a browser fetching those files from a CDN. Only one feature —
marking a posting saved, applied or ignored — needs a server at request time, and it
gets exactly one small Lambda.

```mermaid
flowchart TB
  subgraph ingest["Daily ingest — 02:40 UTC"]
    sched["EventBridge Scheduler"] --> disp["Dispatcher Lambda<br/>concurrency 1"]
    disp -->|one message per source| queue["SQS<br/>batch 1, 3 attempts"]
    queue --> worker["Worker Lambda<br/>concurrency 2<br/>fetch · normalize · dedupe · extract skills"]
    queue -.->|all retries failed| dlq["Dead-letter queue"]
    dlq -.-> alarm["CloudWatch alarm"]
  end

  subgraph sources["Official sources only"]
    adzuna["Adzuna India API"]
    gh["Greenhouse job boards"]
    lever["Lever postings API"]
  end

  worker --> ddb[("DynamoDB<br/>single table, on-demand, TTL")]
  sources --> worker

  subgraph publish["Publish — 03:10 UTC"]
    pub["Publisher Lambda<br/>concurrency 1"]
  end

  ddb --> pub
  pub -->|postings · trends · meta| s3[("S3<br/>private, versioned")]

  subgraph read["Every page load"]
    browser["React dashboard"]
  end

  browser <-->|"/*  ·  OAC"| cf{{"CloudFront<br/>+ SPA router function"}}
  cf --> s3
  cf -->|"/api/*  ·  AWS_IAM"| api["API Lambda<br/>saved · applied · ignored"]
  api --> ddb
```

Three things in that picture are the whole design:

1. **The read path has no compute.** Reading the dashboard is a CDN serving three
   static files. That is what makes it cost nothing and never fall over.
2. **The queue is the retry.** The dispatcher does not call the sources; it posts one
   message per source and stops. A source that is down fails its own message three
   times and lands in the DLQ without touching the others.
3. **Each box has its own IAM role**, scoped to the keys and prefixes it actually
   touches. The publisher can write `data/` in one bucket and nothing else.

Full design, including the DynamoDB key schema, the API routes, the frontend layers and
the JSON contracts: **[DESIGN.md](./DESIGN.md)**. Working rules and conventions:
**[CLAUDE.md](./CLAUDE.md)**.

## Stack

| Layer    | Choice                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------ |
| Language | JavaScript (ESM), Node 22 — no TypeScript; JSDoc types + `// @ts-check`, zod at boundaries             |
| Backend  | Lambda, EventBridge Scheduler, SQS (+DLQ), DynamoDB (on-demand, TTL), S3 (versioned), CloudFront (OAC) |
| Frontend | React 19 + Vite 8, Tailwind 4, visx 4, TanStack Query 5 / Table 9 (no component library yet)           |
| Infra    | AWS SAM (`infra/template.yaml`)                                                                        |
| CI/CD    | GitHub Actions (tests, lint, types, format, build, smoke, template); deploy stays manual               |
| Tests    | Vitest, recorded fixtures, `aws-sdk-client-mock`, Playwright smoke test                                |

## Repo layout

```
packages/core     schemas, skills dictionary, extractors, shared helpers
packages/ingest   Lambda handlers, source adapters, local runner
packages/web      React dashboard
infra/            SAM template, and the one test that runs its CloudFront Function
config/           sources.json (sources, queries, board tokens)
```

## Getting started

Requires **Node 22.13+** and npm 10+.

```bash
npm install
npm test
npm run lint
```

To see the pipeline actually run, with no AWS account and no network:

```bash
npm run local:ingest
```

That wires the real worker and publisher to an in-memory table and writes
`postings.json`, `trends.json` and `meta.json` into `packages/web/public/sample/`.
Those files are generated, so they are not committed. Add `--live` to fetch from
the real APIs instead of the recorded fixtures; Adzuna is skipped unless
`ADZUNA_APP_ID` and `ADZUNA_APP_KEY` are set, since it is the one source that
needs credentials.

Then run the dashboard against it:

```bash
npm run dev
```

**Run `local:ingest` first.** The dashboard reads `public/sample/` in
development, and on a fresh clone that directory does not exist yet — it will
tell you so rather than showing an empty dashboard that looks like a quiet job
market.

Two things are expected to be missing locally. The saved / applied / ignored
buttons are disabled, because that is the one feature backed by a Lambda and a
DynamoDB table and there is neither here; the dashboard says so above the table.
And the charts are sparse, because the recorded fixtures hold a handful of
postings rather than a few thousand.

Nothing here needs AWS credentials or network access: tests run against recorded
fixtures and the dashboard runs on generated sample data until M6.

## Scripts

| Script                   | What it does                                    |
| ------------------------ | ----------------------------------------------- |
| `npm test`               | Run the full Vitest suite once                  |
| `npm run test:watch`     | Watch mode                                      |
| `npm run test:coverage`  | Coverage report (text + lcov)                   |
| `npm run lint`           | ESLint across the monorepo                      |
| `npm run lint:fix`       | ESLint with autofix                             |
| `npm run format`         | Prettier write                                  |
| `npm run format:check`   | Prettier check (what CI runs)                   |
| `npm run typecheck`      | `tsc --noEmit` over the JSDoc-annotated sources |
| `npm run local:ingest`   | Run the whole pipeline locally, no AWS account  |
| `npm run dev`            | Vite dev server for the dashboard               |
| `npm run build`          | Build the dashboard into `packages/web/dist`    |
| `npm run preview`        | Serve the built dashboard locally               |
| `npm run smoke`          | Build, then run the Playwright smoke test       |
| `npm run screenshots`    | Build, then regenerate the README screenshots   |
| `npm run infra:validate` | `sam validate --lint` on the template           |
| `npm run infra:build`    | `sam build` with the pinned esbuild on `PATH`   |
| `npm run infra:deploy`   | `sam deploy` (M6, with an AWS account)          |

## Milestones

| #   | Milestone                                                         | Status  |
| --- | ----------------------------------------------------------------- | ------- |
| M0  | Scaffold: workspaces, ESLint, Prettier, Vitest, type checking     | ✅ Done |
| M1  | Core: zod schemas, skills dictionary, `extractSkills` and helpers | ✅ Done |
| M2  | Adapters: Adzuna (India), Greenhouse, Lever                       | ✅ Done |
| M3  | Lambdas (dispatcher, worker, publisher, api) + local runner       | ✅ Done |
| M4  | Infra: SAM template, validated but not deployed                   | ✅ Done |
| M5  | Frontend on sample data                                           | ✅ Done |
| M7  | Polish: CI, diagram, designs, fixture provenance, screenshots     | ✅ Done |
| M6  | Deploy and connect to real data                                   | ⬜ Next |

## Cost

The target is near-$0/month, treated as a design constraint rather than an afterthought.

**What the stack deliberately does not contain**, because each of these bills whether or
not anything uses it: a VPC, a NAT gateway, API Gateway, Athena, any always-on compute, a
DynamoDB global secondary index, point-in-time recovery, DynamoDB Streams, an SNS topic, a
custom domain, or a KMS customer-managed key.

**What it does contain**, all of it per-request or free at this volume:

| Resource              | Why it should cost nothing here                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| DynamoDB (on-demand)  | Billed per request. Roughly 2–3k writes and ~200 reads a day, with TTL deleting expired items at no charge.             |
| Lambda × 4            | About 10 invocations a day on a schedule, plus whatever the dashboard clicks. Reserved concurrency caps the worst case. |
| SQS + DLQ             | Three messages a day.                                                                                                   |
| S3                    | Three documents a day, a few hundred KB, versions expiring after 30 days.                                               |
| CloudFront            | One reader. Serves the dashboard and keeps the bucket private.                                                          |
| EventBridge Scheduler | Two schedules.                                                                                                          |
| CloudWatch Logs       | Small JSON lines, 7-day retention.                                                                                      |
| CloudWatch alarms × 3 | Three standard alarms.                                                                                                  |
| SSM Parameter Store   | Standard parameters, which is why keys are here and not in Secrets Manager (that charges per secret per month).         |

> **Not verified against current AWS pricing.** This container cannot reach the pricing
> pages, so the reasoning above is about billing _shape_ — what has a standing charge and
> what does not — rather than a quoted figure. Confirm free-tier limits and per-request
> rates for `ap-south-1` before deploying, and set the AWS Budgets alerts at \$1 and \$5
> first so a mistake is cheap.

## Decisions and trade-offs

The short version: almost every choice here was made to keep the read path free of
compute and the monthly bill at zero, and the places where that costs something are
written down rather than hidden.

- **Static JSON instead of an API for reads.** The dashboard reads three files from
  CloudFront rather than querying a backend. Filtering happens in the browser. This
  removes API Gateway and most Lambda invocations from the read path. It stops scaling
  somewhere around 20k postings — see Evolution in [DESIGN.md](./DESIGN.md).
- **JavaScript with JSDoc rather than TypeScript.** Keeps the Lambda bundles and the
  build free of a compile step while still type-checking in CI via `checkJs`.
- **Official sources only.** Adzuna, Greenhouse and Lever publish real APIs. LinkedIn,
  Indeed and Instahyre do not, and are never scraped.
- **Guarded aliases instead of a bare word list.** "Go", "REST", "Express", "Swift",
  "node", "agents" and "Lambda" are ordinary English as well as technologies, and a naive
  word-boundary match turns "go the extra mile" into a Go requirement. Each only counts
  when its neighbouring words support it, with a denial list that overrides, and the window
  stops at sentence boundaries so "…with Express. Express yourself" cannot veto itself. The
  cost is a false negative on terse phrasings; the benefit is that trend lines measure
  demand rather than English.
- **Skill counts are keyed by the day a job was posted, not the day we fetched it.**
  `DESIGN.md` originally said first-fetch. That makes every trend line a function of when the
  pipeline ran: an outage carves a false dip and the catch-up run puts a false spike beside it,
  Adzuna's seven-day window smears a week of adverts onto one day, and the very first run files
  months of backfill under day one. Keying on `postedAt` makes the bucket a property of the
  advert. The cost is that recent days fill in as postings are discovered, so "today" always
  reads low — a visible artefact rather than one that looks like news.
- **Skill counts are tallied in memory before being written.** One atomic `ADD` per skill per
  posting would be roughly 20 000 writes a day at full volume, about $0.75 a month. Tallying
  per (skill, day) first makes it a few hundred. Cost is a feature.
- **No global secondary index.** Postings are read with one Query per day and trends with one
  Query per dictionary skill — around 200 small reads, once a day. A GSI would double the write
  cost of every posting forever to save that.
- **The publisher only reads.** It never writes to the table, so re-running it is always safe
  and is the first thing to try when the dashboard looks wrong. All three documents are built
  and validated before any is written, because a half-published set renders without complaint.
- **Adapters return `{ postings, stats }`, not an array.** A run has to be able to say what
  it skipped and why, because `meta.json` reports each source as ok, stale or failed and a
  silently short day looks identical to a healthy one. A malformed _item_ is skipped and
  counted; a malformed _envelope_ throws, because that means the API changed.
- **Skills are read from the full advert, the 4000-character cap only limits what is
  stored.** Greenhouse adverts run past 14 000 characters of HTML and name the stack in the
  requirements list near the end. Extracting from the truncated copy — which is what the
  first version did — dropped exactly the skills the project exists to count. The cap is a
  DynamoDB item-size decision and must not decide what the market is asking for.
- **Adzuna postings are flagged as truncated at source.** Adzuna cuts descriptions to 500
  characters server-side with no way to ask for more, so it reports fewer skills per posting
  than the boards do. `descriptionTruncatedBySource` records that, so the dashboard can say
  why rather than quietly under-counting one source.
- **Predicted salaries are dropped.** Adzuna's `salary_is_predicted` marks a figure its own
  model inferred from the advert text. Mixing those with pay an employer actually quoted
  would make the salary figures uninterpretable.
- **Cities are canonicalised, and unknown places stay unknown.** Bangalore folds into
  Bengaluru; Gurgaon, Gurugram, Noida and New Delhi all fold into Delhi NCR, because that is
  one job market under several municipal names. Anything unrecognised gets `city: null`: a
  wrong city is worse than no city, since the dashboard filters on it.
- **One request per Greenhouse board, with descriptions included.** `content=true` costs
  roughly 18x the bytes, but the alternative is one request per job — 744 of them for
  Databricks — and without it there is no description to read skills from. Greenhouse does
  not paginate at all, which was verified rather than assumed.
- **Fixtures are real recordings where they can be.** The Greenhouse and Lever fixtures
  are actual responses from public boards; the tests replay them from disk and never call a
  live API. That is how the `GitHub Copilot` → `Git` false positive was found — a fixture
  invented from the docs would have tested the extractor against my own assumptions.
  Provenance for every file is in
  [`packages/ingest/tests/fixtures/README.md`](./packages/ingest/tests/fixtures/README.md).
  The Adzuna fixtures are the exception: they are derived from Adzuna's published OpenAPI
  schema, because the project holds no credentials yet, and that is the weakest spot in the
  ingest tests.
- **One browser test, and only for what jsdom cannot see.** The smoke test checks that the
  production bundle mounts, that Tailwind emitted real CSS, that visx laid the charts out
  with a non-zero size, and that the app reads `/data/` rather than the dev-only `/sample/`.
  Everything else is covered faster in Vitest. It is not part of `npm test`, because needing
  a browser and a build would slow the loop everyone actually uses.
- **CI checks; it does not deploy.** Deploying from GitHub Actions means an IAM role that can
  create the whole stack, standing permanently, for a project that deploys occasionally from
  one laptop. `npm run infra:deploy` is the smaller attack surface. OIDC is the first thing
  to add if this ever gets a second contributor.
- **GitHub Actions are pinned to commit SHAs, not tags.** A tag can be moved to point at
  different code; a SHA cannot.
- **Test files are type-checked too.** They were outside `jsconfig.json`'s `include` until
  M7, which hid 31 real type errors — including four copies of a logger stub whose signature
  did not match the logger it stood in for. They are now one shared helper, and checked.
- **`maxNodeModuleJsDepth: 0` in `jsconfig.json`.** With `checkJs` on, TypeScript
  type-checks untyped JavaScript it resolves out of `node_modules` as well as ours —
  `@types/node` imports `punycode`, which produced 20+ errors from a dependency we do
  not control. `exclude` does not help, because it filters root files rather than
  resolved imports. This setting stops the descent into `node_modules` while leaving our
  own sources fully checked (verified by planting a deliberate type error and watching
  it fail).

## Runbook

### Before the first deploy

The SSM parameters are referenced by the template but never created by it — a SecureString
cannot be created by CloudFormation without putting its value in the template, and that
value would then sit in the repository and in every changeset.

```bash
aws ssm put-parameter --name /job-radar/adzuna/app-id --type SecureString --value "<id>"
```

```bash
aws ssm put-parameter --name /job-radar/adzuna/app-key --type SecureString --value "<key>"
```

### Validating the template without deploying

```bash
npm run infra:validate
```

There is no API secret to create: the saved-state API sits behind the same CloudFront
distribution at `/api/*`, its Function URL accepts only signed requests from that
distribution, and the browser sends nothing of its own.

### Building and deploying (M6, not yet done)

```bash
npm run infra:build
```

```bash
npm run infra:deploy
```

**Run these through npm, not as `cd infra && sam build`.** SAM shells out to whichever
`esbuild` is on `PATH`, and a bare `sam build` fails with _"Cannot find esbuild"_ because the
pinned copy lives in `node_modules/.bin`. npm puts that directory on `PATH` for the duration of
a script, so the build uses exactly the version in `package-lock.json` and nothing has to be
installed globally.

Every parameter has a usable default, and one deploy is enough — the dashboard and the API
share an origin, so nothing needs to be told the distribution's domain after the fact.

### Everyday commands

| I want to...                                   | Run                                                  |
| ---------------------------------------------- | ---------------------------------------------------- |
| See the dashboard with sample data             | `npm run local:ingest && npm run dev`                |
| Check a change to an adapter against real JSON | `npm run local:ingest -- --live --source=greenhouse` |
| Check the whole thing still renders            | `npm run local:ingest && npm run smoke`              |
| Refresh the README pictures                    | `npm run local:ingest && npm run screenshots`        |
| Check the template without an AWS account      | `npm run infra:validate`                             |

### When something breaks

**Locally**

- **The dashboard says "No data published yet".** `public/sample/` is empty. Run
  `npm run local:ingest`. It is a generated directory and is not committed.
- **The save / apply / ignore buttons are disabled.** Expected. That feature is a Lambda and
  a DynamoDB table, and `npm run dev` has neither.
- **`npm run smoke` says "Missing .../dist".** Run `npm run build` first, or just
  `npm run smoke`, which builds for you.
- **Playwright cannot find a browser.** `npx playwright install chromium`. The repo pins the
  runner, not the browser binary.

**Deployed**

- **The dashboard looks wrong.** Re-run the publisher. It only reads the table and writes
  three files, so running it again is always safe and is the first thing to try.
- **A source shows `stale`.** Its last run failed; `meta.json` carries the error. The data
  on screen is the previous good run's.
- **A source shows `ok` with `failedRequests` above zero.** The source ran, but an endpoint
  behind it did not answer — most likely a company retired its Greenhouse board. Check
  `config/sources.json` against the live board.
- **A source shows `disabled`.** It is switched off in `config/sources.json`. Not a fault.
- **The DLQ alarm fired.** A source failed three attempts. The message body is just a
  source name, so the useful detail is in that worker's logs, filtered by `runId`.
- **Marking a job saved or applied returns 403.** The API Lambda is never reached: CloudFront
  signs the request but not its body, and Lambda refuses an unsigned payload. The browser must
  send `x-amz-content-sha256` holding the SHA-256 of the exact body — see
  `packages/web/src/api/saved.js`. If the API's own logs show nothing for the request, this is
  why.
- **A dashboard link returns 403 instead of the app.** The `SpaRouterFunction` CloudFront
  Function rewrites extensionless paths to `/index.html`. Check it is published and associated
  with the default behaviour as a `viewer-request` function; a deep link cannot work without it,
  because S3 answers a missing key with 403.

## License

MIT
