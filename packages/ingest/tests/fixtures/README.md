# Fixtures: where each one came from

Tests in this repository never call a live API. Every adapter test replays one of
the files in this directory. That makes the suite fast, offline and repeatable —
but it also means a fixture can quietly go stale while the tests stay green, so
each one's provenance is written down here.

**The Greenhouse and Lever fixtures are real recorded responses.** That matters:
the `GitHub Copilot` → `Git` false positive fixed in `3c84347` came out of a real
Twilio advert. A fixture invented from the docs would have tested the extractor
against my own assumptions instead of against reality.

**The Adzuna fixtures are not recorded.** They are built from Adzuna's published
OpenAPI schema, because the project holds no Adzuna credentials yet. This is the
weakest spot in the ingest tests and is tracked as an open decision in the README.

## How to re-record

```bash
npm run local:ingest -- --live --source=greenhouse
```

Then copy the raw response out of the run and replace the file. A row marked
**shape only** below was written by hand to match what the endpoint returns, not
captured verbatim; re-recording one is the way to be sure it still matches. Only official,
public, credential-free endpoints are ever recorded; see `CLAUDE.md` for the
sources that are off limits.

## The files

| File | Origin | Recorded | What it is for |
| --- | --- | --- | --- |
| `greenhouse-jobs.json` | `boards-api.greenhouse.io` — **Figma** board, `?content=true` | 2026-12-21 | The ordinary case: 4 real adverts with full HTML descriptions. |
| `greenhouse-engineering.json` | `boards-api.greenhouse.io` — **Twilio** board, `?content=true` | 2026-12-21 | 5 real adverts, several of them Indian. The source of the Copilot false positive. |
| `greenhouse-empty.json` | Written to match the live shape | shape only | A board that exists but currently lists nothing. Must not be read as a failure. |
| `greenhouse-404.json` | Written to match the live 404 body | shape only | A retired board. Eight of the boards tried during M2 answered 404, so this is the normal case, not an edge one. |
| `greenhouse-malformed.json` | Derived from `greenhouse-jobs.json` | — | Hand-damaged: missing title, unusable `absolute_url`, empty title. The first record is untouched and must still survive. |
| `lever-postings.json` | `api.lever.co/v0/postings/leverdemo` | 2026-12-21 | Lever's own public demo board — the one board Lever documents as safe to call. US locations. |
| `lever-postings-india.json` | Same, locations edited | 2026-12-21 | The demo board with Bengaluru and Pune substituted, so the India filter has something to match. Edited, and labelled as edited. |
| `lever-empty.json` | Written to match the live shape | shape only | An empty array: a live board with nothing posted. |
| `lever-404.json` | Written to match the live 404 body | shape only | An unknown company slug. |
| `lever-malformed.json` | Derived from `lever-postings.json` | — | Hand-damaged, same idea as the Greenhouse one. |
| `adzuna-search.json` | **Schema-derived**, from `developer.adzuna.com/swagger/spec/test2.json` | — | Field names, types and the string-valued `salary_is_predicted` follow the published schema. Not a recording. |
| `adzuna-empty.json` | Schema-derived | — | A search with no results. |
| `adzuna-malformed.json` | Schema-derived | — | Four plausible bad records: one usable, one with no title, one with no id, one with an unusable `redirect_url`. |
| `adzuna-auth-error.json` | Schema-derived, from Adzuna's `Exception` schema | — | Adzuna answers bad credentials with **HTTP 410**, not 401 or 403. The adapter has to treat 410 as an auth failure. |

The five files that carry a `__fixture_note` key keep it: `parseDocument` and the
adapters ignore unknown keys, so the note travels with the data it describes.
Lever's responses are bare arrays and cannot carry one, which is part of why this
file exists.
