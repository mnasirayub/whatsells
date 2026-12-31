# Contributing

Thank you for helping. Open an issue before a large change, so that we can agree on the approach first.

## Set up

```sh
npm start           # installs, builds and runs the app
npm test            # type check and tests, no API key needed
npm run smoke       # packs the tool, installs it in an empty folder and runs it
```

For live reload, run `npm run dev:server` and, in a second terminal, `npm run dev:web`, then open http://localhost:4200.

## Work without an API key

`backend/test/mock-all.ts` runs the app against stand-ins for every AI service and replays a finished report:

```sh
node backend/test/mock-all.ts backend/data/reports/<id>.json
```

Open http://localhost:4320 and use any service with a key ending in `good`. Other endings show the errors:
`empty` (no credit), `nomodel` (Anthropic only), `notools` and `nosearch` (the other services).

## Where things are

| Path | Purpose |
|---|---|
| `bin/whatsells.js` | the command and its options |
| `scripts/` | build, start from source, and the test of the packed tool |
| `backend/src/pipeline.ts` | the stages of a report |
| `backend/src/rules.ts` | evidence rules and the score |
| `backend/src/sources.ts` | opening pages and matching quotes |
| `backend/src/prompts.ts` | what the AI is asked |
| `backend/src/ai/providers.ts` | the list of AI services |
| `backend/src/ai/anthropic.ts`, `open.ts` | calls to Anthropic, and to every other service |
| `backend/src/ai/tools.ts` | web search and page reading for the other services |
| `backend/src/geo.ts`, `areaData.ts` | boundaries, climate, economy, map data |
| `frontend/src/app/i18n.ts` | every interface text, in three languages |

## Add an AI service

If it works like the OpenAI API, add one line to `backend/src/ai/providers.ts`: the address, how it searches the web,
and the pages for keys and usage. Check that a wrong key gives "did not accept this key" in the app.

## Release a version

1. Update `CHANGELOG.md`.
2. Run `npm version <number>`, then `npm test` and `npm run smoke`.
3. Run `npm publish`. It builds the interface and the server first.

## Ground rules

- Do not weaken an evidence rule to get more ideas. A change to `rules.ts` needs a test and an update to `docs/DESIGN.md`.
- Never log, store or return a user's API key.
- Do not work around a website's bot protection.
- Add new interface text in all three languages.
- Never commit reports, keys or `.env` files.
