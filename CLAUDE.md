# Job Radar

Personal job-market radar. Daily ingest of job postings from official sources -> DynamoDB + static JSON on S3 -> React dashboard on CloudFront.

## Stack
- JavaScript (ES modules, "type": "module"), Node 22. No TypeScript: JSDoc types + `// @ts-check`, zod at boundaries.
- Backend: Lambda (Node), EventBridge Scheduler, SQS (+DLQ), DynamoDB single table (on-demand, TTL), S3 (versioned), CloudFront (OAC).
- Frontend: React + Vite, Tailwind + shadcn/ui, visx, TanStack Query/Table. (M5: shadcn/ui not used yet — native elements + Tailwind cover what the dashboard needs; add it when a component genuinely requires it.)
- Infra: AWS SAM (infra/template.yaml). CI: GitHub Actions. (M7: CI checks only — tests, lint,
  types, format, build, smoke, template. Deploying stays manual; OIDC would mean a standing
  deploy role for a one-person project. Add it if there is ever a second contributor.)
- Tests: Vitest, recorded fixtures, aws-sdk-client-mock, Playwright smoke test.

## Layout (npm workspaces)
- packages/core    schemas, skills dictionary, extractors, shared helpers
- packages/ingest  lambdas (dispatcher, worker, publisher, api), adapters, local runner
- packages/web     React app
- infra/           SAM template
- config/          sources.json (sources, queries, board tokens)

## Rules
- Cost is a feature: no VPC/NAT/API Gateway/Athena/GSIs/PITR/Streams without asking. 7-day log retention. Reserved concurrency on workers.
- No secrets in repo or logs. Keys live in SSM Parameter Store.
- Ingestion is idempotent: deterministic keys, conditional writes, skill counts only on first insert.
- One adapter file per source, same normalized output.
- Official APIs and public feeds only. Never scrape LinkedIn/Indeed/Instahyre.
- Never call live APIs in tests; use fixtures.
- Before saying a task is done: `npm test`, `npm run lint`, `npm run format:check` and `npm run typecheck` pass.
- Ask before adding dependencies or any AWS resource that costs money.
- Stop for review after each milestone.
