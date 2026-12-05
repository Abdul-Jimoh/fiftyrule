# AGENTS.md

A map of this repository for coding and review agents. Facts only; every claim below points to the file, test or
command that shows it.

## What this is

Fifty checks whether a company is restricted because of who owns it, under the OFAC 50 Percent Rule and the BIS
Affiliates Rule. It walks an ownership graph stored in a Relate single-file store (`data/fifty.rl`) and returns, per
rule, a verdict (`restricted`, `cant_clear`, `clear`), bounds on the share held by listed parties, the ownership paths,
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
| `data/fifty.rl` | The committed Relate store (single file, about 33.6 MB) |
| `data/subset/` | The committed graph as JSONL, the store's only input |
| `data/demo/` | Fictional demo listings and declarations, each row marked `fictional=true` |
| `skills/check-counterparty/SKILL.md` | Agent skill: when to call `check_counterparty` and how to act on each verdict |
| `.mcp.json` | Registers the `fifty` MCP server for Claude Code in this folder |
| `tests/` | `test_engine.py` (OFAC FAQ examples, property tests), `test_cases.py` (evaluation cases), `test_ingest.py` |

## Setup and running

Needs Python 3.12 and [uv](https://docs.astral.sh/uv/).

```sh
uv sync
uv run fifty check "Harbor Light Trading"
```

No network, account or API key is needed: the store is in the repo.

## Tests

```sh
uv run pytest -q                       # 42 passed
uv run python -m fiftyrule.evaluate    # prints the evaluation table; last line "20 of 20 cases pass."
```

## Claims and how to check them

| Claim | How to check | Expected |
|---|---|---|
| A fictional supplier owned 30% directly and 25% through a holding by listed parties is restricted at 55% | `uv run fifty check "Harbor Light Trading" --json` | `verdict: restricted`; OFAC `lo: 55, hi: 55`; two paths |
| A what-if on one stake can flip the verdict | `uv run fifty check "Harbor Light Trading" --what-if "Pearl Holdings" 10 45` | `CAN'T CLEAR`, 40-75%, names the exact share needed |
| Stakes aren't multiplied down a chain; unblocked intermediaries don't count | `uv run pytest tests/test_engine.py -q` | the `test_faq401_*` tests pass |
| Bounds always contain the exact answer | `test_bounds_contain_the_exact_answer` (hypothesis) | passes |
| A real UK bank owned by two SDN banks (50-75% and 25-50%) is restricted | `uv run fifty check "Persia International Bank"` | `RESTRICTED`, listed itself, two paths with Companies House PSC bands |
| A 25-50% band from a name-matched listed owner can't be cleared | `uv run fifty check "Polyus Finance"` | `CAN'T CLEAR`, 0-50%, two settle facts |
| GLEIF consolidation alone never decides a verdict | `uv run fifty check "Rosneft Deutschland GmbH"` | `CAN'T CLEAR`, 0-100%, GLEIF path |
| An Entity List ownership chain is a BIS matter, labelled as suspended | `uv run fifty check "Ostra Precision"` (fictional) | BIS `RESTRICTED` 75-100% with the suspension note; OFAC `CLEAR` |
| A partial or misspelt name gets suggestions, never a verdict | `uv run fifty check "Shell"` and `uv run fifty check "Rosneft Deutchland"` | `no_exact_match` with candidates |
| The MCP tool returns the same report | Start `uv run fifty-mcp` (stdio) and call `check_counterparty` with `{"name_or_lei": "Harbor Light Trading"}` | JSON with `verdict: restricted` |
| The store rebuilds offline from the committed subset | `uv run python -m fiftyrule.build store` | same counts as `data/subset/*.jsonl` |

## Data in the store

| Item | Count |
|---|---|
| Listings (SDN, Entity List, MEU List; all searchable) | 21,217 |
| Companies (`Entity`) | 456 |
| Ownership edges (`OWNS`) | 97: 82 GLEIF (each 0-100%), 9 Companies House PSC bands, 6 fictional declarations |
| `LISTED_AS` matches | 398: 177 by LEI, 10 by UK company number, 208 by name and country (`review: true`), 3 fictional |
| `SAME_AS` (GLEIF and Companies House records of one company) | 3 |

Rebuilding `data/subset` from the raw sources (`uv run python -m fiftyrule.ingest.download`, then
`uv run python -m fiftyrule.build subset`) downloads about 3.6 GB and takes several minutes. The repo doesn't need it.

## Demo data

Everything under `data/demo/` is fictional and flagged `fictional: true` in the store; the CLI tags it. Fictional
listed parties: Corvane Industrial Group (SDN), Meridian Tide Shipping (SDN), Sablestone Microsystems (EL). Fictional
companies: Harbor Light Trading, Pearl Holdings, Lantern Family Office, Quillfield Components, Ostra Precision.

## Known limits

- UK coverage comes from the PSC register, which shows only holders above 25%. Several smaller listed holders could
  add up to 50% without appearing.
- Individuals are not matched against the SDN list from PSC data: a name and birth month can't safely identify a
  private person.
- GLEIF links show consolidation, not ownership, so they bound a stake at 0-100%.
- Name-and-country matches are flagged `review: true`. They can make a verdict "can't clear" but never "restricted".
- The BIS Affiliates Rule is suspended through 2027-01-10; ownership-based BIS results are shown for preparation.
- The web explorer is not built yet.
