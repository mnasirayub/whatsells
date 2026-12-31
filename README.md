<div align="center">

# WhatSells

### Find out which business to start in your town.

Choose your area. AI researches the local market and gives you ideas<br>with real sources and a step-by-step start guide.

[![CI](https://github.com/mnasirayub/whatsells/actions/workflows/ci.yml/badge.svg)](https://github.com/mnasirayub/whatsells/actions/workflows/ci.yml)
[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-ce3c14)](LICENSE)
[![Node.js 24+](https://img.shields.io/badge/node-24%2B-3f7d3a)](https://nodejs.org)
[![Pull requests welcome](https://img.shields.io/badge/PRs-welcome-2f6f9f)](CONTRIBUTING.md)

[Quick start](#quick-start) &nbsp;·&nbsp; [A real report](#a-real-report) &nbsp;·&nbsp; [How it works](#how-it-works) &nbsp;·&nbsp; [AI services](#ai-services) &nbsp;·&nbsp; [Contribute](#contribute)

<img src="docs/demo.webp" alt="Choosing Gojra on a 3D map of Pakistan, watching the research run, and opening the finished report" width="100%">

<sub>The research is a sped-up replay of a saved report. A real one takes about 10 to 25 minutes.</sub>

</div>

## Why WhatSells

Ask a chatbot for business ideas and you get the same list for every town. WhatSells starts from your town, and an idea
has to earn its place:

- **Every source is opened again.** Code opens each cited page and looks for the quoted words. What cannot be confirmed is left out.
- **Three facts or no idea.** An idea needs at least 3 checked market facts from 2 websites, and at least 1 about your own area.
- **A sceptic reads it last.** A second AI pass tries to prove each idea wrong. The report shows what was thrown out, and why.
- **No invented prices.** A cost without a checked source says "get a local quote".
- **It tells you what to check yourself.** Each idea comes with ground checks: what to ask, when to go ahead, and when to stop.

## Quick start

You need [Node.js](https://nodejs.org) 24 or newer and a key from one [AI service](#ai-services).

```sh
git clone https://github.com/mnasirayub/whatsells.git
cd whatsells
npm start
```

That is all. The first start installs and builds everything, which takes about a minute, and then opens
http://localhost:4310 in your browser. Choose an area and add your key when the app asks for it.

## A real report

This is what WhatSells found for **Gojra**, a tehsil in Punjab, Pakistan: 43 checked facts from 15 websites. Another
12 claims were left out because they could not be confirmed.

| | Idea | Evidence |
|---|---|---|
| 1 | Make maize silage and sell it to livestock farmers | Fair, 3 facts |
| 2 | Grade and pack guavas, and supply other cities | Thin, 3 facts |
| 3 | Clean septic tanks and drains | **Strong, 4 facts** |
| 4 | Make ready compost for orchards | Fair, 3 facts |

It also turned ideas down. A solar installation service was rejected because it would suit any city and local
installers are already there. A powerloom repair shop was rejected because many looms in the region have closed.

<table>
<tr>
<td width="50%"><img src="docs/research.webp" alt="The research page at night, with one light on the land for each fact found"></td>
<td width="50%"><img src="docs/report.webp" alt="The report for Gojra, with one pillar for each idea"></td>
</tr>
<tr>
<td><b>While it works.</b> Each light is one fact found so far.</td>
<td><b>When it is done.</b> Each pillar is one idea. Taller means more checked facts.</td>
</tr>
<tr>
<td><img src="docs/choose.webp" alt="Choosing Gojra on the 3D map"></td>
<td><img src="docs/checks.webp" alt="Ground checks with a go ahead and a stop condition"></td>
</tr>
<tr>
<td><b>Choose any area.</b> Country, region, district, tehsil.</td>
<td><b>Before you spend.</b> Checks to do in person, with a clear stop sign.</td>
</tr>
</table>

## How it works

```mermaid
flowchart LR
  A[Your area] --> B[Collect climate,<br>economy and map data]
  B --> C[Research the<br>local market]
  C --> D[Open every<br>source again]
  D --> E[Find ideas in<br>the evidence]
  E --> F[Try to prove<br>each idea wrong]
  F --> G[Write the<br>start guide]
```

What cannot be confirmed, and every weak idea, is left out and listed with the reason. Each finished step is saved. A stopped or failed run continues where it left off. The full rules are in
[docs/DESIGN.md](docs/DESIGN.md).

## AI services

Use the one you already have. You can change the service or model in the middle of a run.

| Service | Web search |
|---|---|
| Anthropic, OpenAI, OpenRouter | built in |
| Google Gemini | built in on paid plans; add a [Tavily](https://tavily.com) key on the free plan |
| DeepSeek, Groq, Mistral | add a Tavily key |
| Ollama, on your own computer | add a Tavily key |
| Any service that works like the OpenAI API, with tools | add a Tavily key |

Choose a strong, recent model with a large context. Small models often give up or answer in the wrong form. For Ollama,
set the context length to 64,000 or more. The evidence rules are the same for every service, but Anthropic's models can
open some news sites that refuse this app, so reports from other services can contain fewer ideas.

<details>
<summary><b>What does a report cost?</b></summary>
<br>

WhatSells is free. Your AI service charges you for roughly 15 to 20 calls with web search for each report. The report
shows the tokens and searches used, and you can stop at any time.

</details>

<details>
<summary><b>Where does my key go?</b></summary>
<br>

From your browser to the server on your own computer, and from there only to the service you chose. It stays in the
browser tab, or in the browser if you tick "Remember". It is never written to a report or a log.

</details>

<details>
<summary><b>Which countries and languages does it support?</b></summary>
<br>

Every country in [geoBoundaries](https://www.geoboundaries.org). About 80 countries have a third level such as the
tehsil; the others stop at district or region. Boundaries can be some years old. The app and its reports are available
in English, Roman Urdu and Urdu.

</details>

<details>
<summary><b>Can I trust the ideas?</b></summary>
<br>

A report is evidence, not a promise that a business will succeed. Start guides are AI advice: only items with a website
under them were checked. Do the ground checks before you spend money.

</details>

<details>
<summary><b>Can I put it on a public server?</b></summary>
<br>

No. It has no accounts or HTTPS and accepts connections from your own computer only.

</details>

## Options

Put `--` before the options: `npm start -- --port 5000`

| Option | What it does |
|---|---|
| `--port <number>` | uses another port (default 4310) |
| `--data <folder>` | keeps reports in another folder (default `backend/data`) |
| `--no-open` | does not open the browser |
| `--help` | shows the help |

To change the number of ideas or of AI calls at the same time, copy [.env.example](.env.example) to a file named
`.env` in the data folder.

## Contribute

Ideas, bug reports and pull requests are welcome. Good places to start are a new language, a new AI service or better
boundaries for your country. [CONTRIBUTING.md](CONTRIBUTING.md) shows how to run everything without an API key.
Please report security problems as described in [SECURITY.md](SECURITY.md).

If WhatSells found something useful for your town, a star helps other people find it.

## Licence and data

The code is under the [GNU General Public License v3.0](LICENSE): you may use, change and share it, and versions you share must stay open source. The data keeps its own terms:
[geoBoundaries](https://www.geoboundaries.org) (varies by country),
[OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL),
[World Bank Open Data](https://data.worldbank.org), [NASA POWER](https://power.larc.nasa.gov) and the
[Internet Archive](https://archive.org). This project is not affiliated with any of the AI services it can use.
