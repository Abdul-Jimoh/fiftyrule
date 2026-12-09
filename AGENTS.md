# AGENTS.md

A map of this repository for coding and review agents. Facts only; every claim below points to the file, test or
command that shows it.

## What this is

Fifty checks whether a company is restricted because of who owns it, under the OFAC 50 Percent Rule and the BIS
Affiliates Rule. It walks an ownership graph stored in a Relate single-file store (`data/fifty.rl`) and returns, per
rule, a verdict (`restricted`, `name_match`, `cant_clear`, `clear`), bounds on the share held by listed parties, the ownership paths,
and the facts that would settle an undecided case. It's a research tool, not legal advice.

## Layout

| Path | What it holds |
|---|---|
| `src/fiftyrule/engine.py` | 50% propagation with share bounds: two least fixed points (low and high ends of every band) |
| `src/fiftyrule/check.py` | Name/LEI resolution, the Cypher reads from Relate, per-rule verdicts, what-if |
| `src/fiftyrule/cli.py` | `fifty check` command |
| `src/fiftyrule/mcp_server.py` | MCP server exposing `check_counterparty` (stdio) |
| `src/fiftyrule/store.py` | Writes the subset into the Relate store: indexes, full-text, vector |
| `src/fiftyrule/build.py` | Builds `data/subset/*.jsonl` from raw sources, then the store from the subset |
| `src/fiftyrule/ingest/` | Parsers: `csl.py` (screening list), `gleif.py` (GLEIF golden copy), `psc.py` and `uk.py` (Companies House PSC), `download.py` |
| `src/fiftyrule/normalize.py` | Name keys (legal forms removed) and character-trigram name vectors |
| `src/fiftyrule/evaluate.py` | Hand-built evaluation cases, each run end to end through its own temporary Relate store |
| `src/fiftyrule/export_web.py` | Writes the web explorer's parity fixtures, evaluation table and store counts from the Python implementation |
| `web/` | The web explorer (Vite, TypeScript, GSAP, Lenis): `index.html` (check), `method.html`, `agents.html` |
| `web/src/core/` | TypeScript port of `normalize.py`, `engine.py`, `check.py` and the store writes, run on Relate WASM |
| `web/src/worker.ts` | Web Worker that loads `data/subset` into an in-memory Relate WASM store and answers checks |
| `web/src/core/gleif.ts` | Live GLEIF lookup for companies outside the subset: name search, then the parent chain up to the first company already loaded |
| `web/test/gleif.test.ts` | The live lookup against canned GLEIF answers (no network) |
| `web/test/parity.test.ts` | Runs the TypeScript check on Relate WASM against 527 answers from the Python engine |
| `data/fifty.rl` | The committed Relate store (single file, about 33.5 MB) |
| `data/subset/` | The committed graph as JSONL, the store's only input |
| `data/records/ownership.csv` | Real ownership stated in an official document, with the quote and URL (the Cobham case, OFAC enforcement notice of 2018-11-27) |
| `data/demo/` | Fictional demo listings and declarations, each row marked `fictional=true` |
| `skills/check-counterparty/SKILL.md` | Agent skill: when to call `check_counterparty` and how to act on each verdict |
| `.mcp.json` | Registers the `fifty` MCP server for Claude Code in this folder |
| `tests/` | `test_engine.py` (OFAC FAQ examples, property tests), `test_cases.py` (evaluation cases), `test_ingest.py`, `test_store.py` (the committed store, and small stores for what-if and edge cases) |

## Setup and running

Needs Python 3.12 and [uv](https://docs.astral.sh/uv/).

```sh
uv sync
uv run fifty check "Harbor Light Trading"
```

No network, account or API key is needed: the store is in the repo.

The web explorer needs Node 20 or later:

```sh
cd web
npm ci
npm run dev        # copies data/subset into web/public/data, then serves http://localhost:5173
npm run build      # static site in web/dist
```

## Tests

```sh
uv run pytest -q                       # 68 passed
uv run python -m fiftyrule.evaluate    # prints the evaluation table; last line "24 of 24 cases pass."
cd web && npm test                     # 615 passed: the browser engine matches the Python one, plus the GLEIF lookup and small-store checks
```

`uv run python -m fiftyrule.export_web` regenerates `web/test/fixtures/parity.json` after a change to the Python
engine or the data.

## Claims and how to check them

| Claim | How to check | Expected |
|---|---|---|
| A fictional supplier owned 30% directly and 25% through a holding by listed parties is restricted at 55% | `uv run fifty check "Harbor Light Trading" --json` | `verdict: restricted`; OFAC `lo: 55, hi: 55`; two paths |
| A what-if on one stake can flip the verdict | `uv run fifty check "Harbor Light Trading" --what-if "Pearl Holdings" 10 45` | `CAN'T CLEAR`, 40-75%, asks for the exact share Pearl Holdings holds |
| Stakes aren't multiplied down a chain; unblocked intermediaries don't count | `uv run pytest tests/test_engine.py -q` | the `test_faq401_*` tests pass |
| Bounds always contain the exact answer | `test_bounds_contain_the_exact_answer` (hypothesis) | passes |
| A real company on no list is restricted through its listed owner | `uv run fifty check "Almaz Antey Telecommunications"` | `RESTRICTED`, 51%, path from Joint-Stock Company Concern Almaz-Antey [SDN], source OFAC enforcement notice of 27 Nov 2018 (Cobham Holdings), marked `HISTORICAL RECORD` for 2014-2015 (edge `period`) |
| A real UK bank on the SDN list is restricted; its two UK owners (50-75% and 25-50%) match SDN banks by name, flagged for review | `uv run fifty check "Persia International Bank"` | `RESTRICTED`, listed itself, two paths with Companies House PSC bands |
| A 25-50% band from a name-matched listed owner can't be cleared | `uv run fifty check "Polyus Finance"` | `CAN'T CLEAR`, 0-50%, two settle facts |
| GLEIF consolidation alone never decides a verdict | `uv run fifty check "Rosneft Deutschland GmbH"` | `CAN'T CLEAR`, 0-100%, GLEIF path |
| An Entity List ownership chain is a BIS matter, labelled as suspended | `uv run fifty check "Ostra Precision"` (fictional) | BIS `RESTRICTED` 75-100% with the suspension note; OFAC `NO LISTED OWNER FOUND` |
| A listed name alone never gives "restricted" | `uv run fifty check "GEA AG"`; `uv run pytest tests/test_store.py -q` | `NAME ON A LIST` for the SDN entry GEA OOO, with "the legal form differs (AG typed, OOO listed)" and a settle fact |
| A partial or misspelt name gets suggestions, never a verdict | `uv run fifty check "Shell"` and `uv run fifty check "Rosneft Deutchland"` (CLI; the explorer also searches GLEIF live, where SHELL PLC is an exact match) | `no_exact_match` with candidates |
| The MCP tool returns the same report | Start `uv run fifty-mcp` (stdio) and call `check_counterparty` with `{"name_or_lei": "Harbor Light Trading"}` | JSON with `verdict: restricted` |
| The store rebuilds offline from the committed subset | `uv run python -m fiftyrule.build store` | same counts as `data/subset/*.jsonl` |
| The browser explorer gives the same answers as the Python engine | `cd web && npm test` | 615 passed: 602 parity checks (527 queries plus 75 name keys, legal forms and vectors), 8 GLEIF lookup tests and 5 small-store checks (`web/test/check.test.ts`) |
| A company outside the subset is looked up live in GLEIF, and its parent chain stops at the first company already loaded | `web/test/gleif.test.ts`; in the explorer, check "Apple Inc." | Tests pass; Apple Inc. shows "Can't clear" with "GLEIF reports no parent company: the company reported that no other company sits above it, only people or shareholders (GLEIF reason: NATURAL_PERSONS)" |
| The explorer runs Relate in the browser with no server | `cd web && npm run build && npx vite preview`, then open the page | status line "Ready · 21,217 listed parties and 451 companies loaded into Relate" |

## Data in the store

| Item | Count |
|---|---|
| Listings (SDN, Entity List, MEU List; all searchable) | 21,217 |
| Companies (`Entity`) | 451 |
| Ownership edges (`OWNS`) | 98: 82 GLEIF (each 0-100%), 9 Companies House PSC bands, 1 OFAC enforcement notice, 6 fictional declarations |
| `LISTED_AS` matches | 390: 177 by LEI, 10 by UK company number, 1 by list record number, 199 by name and country (`review: true`), 3 fictional |
| `SAME_AS` (GLEIF and Companies House records of one company) | 1 |

Rebuilding `data/subset` from the raw sources (`uv run python -m fiftyrule.ingest.download`, then
`uv run python -m fiftyrule.build subset`) downloads about 3.6 GB and takes several minutes. The repo doesn't need it.

## Demo data

Everything under `data/demo/` is fictional and flagged `fictional: true` in the store; the CLI tags it. Fictional
listed parties: Corvane Industrial Group (SDN), Meridian Tide Shipping (SDN), Sablestone Microsystems (EL). Fictional
companies: Harbor Light Trading, Pearl Holdings, Lantern Family Office, Quillfield Components, Ostra Precision.

## Known limits

- "No listed owner found" (`clear`) covers only the owners the sources publish. A company whose recorded owners
  stop at a parent with no ownership records gets it, even though that parent alone is "Can't clear" (for example,
  Apple Operations International Limited under Apple Inc.). Treating every such parent as possibly listed would make
  almost every real company "Can't clear", so Fifty states the limit instead.

- The only real company restricted purely through ownership is the Cobham customer from `data/records/`. Registers
  rarely state a listed party's exact majority stake, so real chains mostly come out "can't clear".
- The subset follows ownership at most 4 levels below a listed party; a check walks at most 8 levels up, and when it
  stops with owners above, it says so and gives "can't clear" (`web/test/check.test.ts`, evaluation case "Chain
  longer than Fifty follows").
- UK coverage comes from the PSC register, which shows only holders above 25%. Several smaller listed holders could
  add up to 50% without appearing.
- Individuals are not matched against the SDN list from PSC data: a name and birth month can't safely identify a
  private person.
- GLEIF links show consolidation, not ownership, so they bound a stake at 0-100%.
- Name-and-country matches are flagged `review: true`. They can make a verdict "can't clear" but never "restricted".
- The BIS Affiliates Rule is suspended through 2027-01-10; ownership-based BIS results are shown for preparation.
- Fifty covers the SDN list, the Entity List and the MEU List. It doesn't cover OFAC's Sectoral Sanctions
  Identifications (SSI) list, whose 50% rule restricts only certain dealings (relevant for companies such as Gazprom
  Neft or Rosneft subsidiaries), and it doesn't account for OFAC general licences, which can authorise dealings with
  a restricted company.
- The web explorer is hosted at https://fiftyrule.vercel.app (a static build of `web/`). Checks run in the browser tab;
  only a name that isn't in the loaded data is sent to api.gleif.org.
- The explorer downloads about 4 MB compressed (the Relate engine and the subset) and builds the store in the tab,
  which takes about 2 seconds on a laptop once downloaded. The status line's timer counts the download too, so it
  reads higher on a slow connection.
- The live GLEIF lookup needs GLEIF's public API (api.gleif.org). Without it, the explorer searches only the subset
  and says so. Companies fetched live are not name-matched against the lists themselves: a match is found only where
  their parent chain reaches a company in the subset, which already holds every GLEIF company matched to a list as of
  the snapshot.
- The Python CLI and MCP tool don't do the live lookup; they answer from `data/fifty.rl` only.
