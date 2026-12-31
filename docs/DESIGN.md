# WhatSells: design and rules

## Goal

A person picks their area (country, region, district, tehsil). The app researches that
area in depth and returns business ideas that come from what it found there, each with a
guide for starting it. Audience: an ordinary person who wants to start something where they live.

## Promise, and its limit

Every factual claim carries a source, and **code** (not the AI) opens that source and checks
that the quoted words are really on the page. Whatever fails is not used.
The app cannot promise that a business will succeed. It says what is known, what is not known,
and what to check on the ground before spending money.

## Rules (enforced in `backend/src/rules.ts`)

1. A fact needs a source URL and a verbatim quote. The server re-opens the page and looks for the quote.
   If a site turns our server away, the Internet Archive copy is used. If there is none, a second AI reader
   opens the page with the figures hidden from it, and code compares what it finds. This works only with Anthropic models,
   whose page reader is separate from our server; with other services the fact is dropped. Such facts are labelled
   and count half in the score. We never try to get around a site's bot protection.
2. Facts that fail the check never reach the idea stage.
3. Every fact is labelled with the area it describes: tehsil, district, region or country.
4. An idea needs at least 3 checked facts, from at least 2 different websites, and at least
   1 of them about the tehsil or district. Loan schemes and national
   datasets do not count, and population facts count once.
   The same passage of the same page counts once, however many researchers found it. Otherwise it is dropped, and the report says why.
5. An idea may only cite fact IDs that exist.
6. A second AI pass acts as a sceptic and can reject an idea.
7. A cost without a checked source is shown as "get a local quote", never as a number.
8. OpenStreetMap is incomplete in small towns. "Not on the map" is never treated as "not in the market".
9. The confidence score is computed by code from the evidence. The AI does not score itself.
10. Guide steps, ground checks and risks are AI advice, not checked facts, and the report says so.
11. If too little can be verified, the app says so instead of filling the page.

## Pipeline

| Stage | Who | Output |
|---|---|---|
| 1. Area data | code: geoBoundaries, World Bank, NASA POWER, OpenStreetMap | boundary, size, climate, economy, mapped businesses |
| 2. Research | 6 AI researchers in parallel: people and income; farming and resources; trade and industry; problems and unmet needs; infrastructure; rules, loans and support | facts with URL and quote |
| 3a. Source check | code | is the quote really on the page? |
| 3b. Claim audit | AI, separate from the researchers | does the page text support the claim and its area label? |
| 4. Ideas | AI, from checked facts only | candidates |
| 5. Sceptic | AI, with web search | keep / reject with a reason |
| 6. Start guide | AI with web search per idea, then stage 3 again | costs, steps, licences, first customers, risks, go/no-go test |
| 7. Score | code | confidence and report |

Each finished stage is saved, so a failed run resumes instead of starting over.

## Technology

- Frontend: Angular 21. The area picker is a real clickable boundary map.
- Backend: Node 24, TypeScript, Express. Reports are JSON files in the data folder.
- Command: `npx whatsells`. Node does not run TypeScript inside installed packages, so the published package holds the server as JavaScript and the built interface.
- AI: the service the user chooses, always on the key the user enters. Anthropic models use their own web tools. For the
  others, the server runs the tool loop: the model asks for a search or a page, and the server opens the page itself.
  The answer is checked against the JSON schema, with two chances to repair it. The key is kept in the browser and, during a run,
  in server memory. It is never written to disk, reports or logs. Credentials on the computer are ignored.

## Look

- The chosen area is a real piece of land in 3D, cut along its true borders (`scene.ts`, three.js, loaded only when needed). It stays behind every page.
- The sky tells the stage: evening while you choose, night while the research runs, morning when the report is ready.
- At night each light is one fact found so far. In the morning each pillar is one idea, and its height is the number of checked facts behind it. Where a light or a pillar stands means nothing, and the fields and soil are only a drawing.
- Pages say what to show through the `stage` signals in `stage.ts`. Without WebGL the same land is a flat map. With reduced motion nothing drifts.
- Everything the land shows is also in the text beside it, and every area can be chosen from the lists.
- An event handler in a template must not return `false`: Angular then cancels the click.
- Azad Jammu and Kashmir gets its ten districts in `backend/src/ajk.ts`, because the boundary source gives it as one.
- One dot is one fact behind an idea. A filled dot is about the area itself. The words beside it always say the same thing.
- Temperature is drawn as dots because it can be below zero. Rain and counts are bars from zero.
- Ticks on the ground checks stay in the browser. They are not saved in the report.
- Colours and sizes are in `frontend/src/styles.css`. Check every change in all three languages and at 360 px.

## Not in version 1

Accounts, payments, hosting, mobile app.
