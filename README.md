# Fifty

**Name screening misses what owners hide. Fifty follows the ownership chain and adds it up.**

Fifty checks whether US sanctions (the OFAC 50 Percent Rule) or export controls (the BIS Affiliates Rule) restrict a
company because of **who owns it**, and shows the chain of owners and the public record behind each link. It runs on
[Relate](https://relatedb.ai): a single-file graph store for the command line and an AI-agent tool, and Relate WASM
for the browser explorer.

> Fifty is a research tool, not legal advice.

## Try it

**Watch the 2-minute demo:** [youtu.be/w054tqciGhk](https://youtu.be/w054tqciGhk)

**In your browser, nothing to install:** [fiftyrule.vercel.app](https://fiftyrule.vercel.app). Click an example under
the search box, or type a real company such as `Almaz Antey Telecommunications`, `Polyus Finance` or `Apple Inc.`. Checks run in the tab on Relate WASM;
only a name that isn't in the loaded data is sent to GLEIF's public API to look it up.

**In one command** (Python 3.12 and [uv](https://docs.astral.sh/uv/); no account, key or network needed):

```sh
git clone https://github.com/Abdul-Jimoh/fiftyrule && cd fiftyrule
uv sync
uv run fifty check "Harbor Light Trading"
```

**The explorer locally** (Node 20 or later): `cd web && npm ci && npm run dev`, then open http://localhost:5173.

| | |
|---|---|
| ![The explorer's home page: a search box and a live example check](docs/screenshots/home.png) | ![A result: OFAC restricted at 55%, BIS no listed owner found](docs/screenshots/result.png) |
| ![The ownership chain from listed parties down to the company checked](docs/screenshots/chain.png) | ![What if: moving one stake shows whether the answer changes](docs/screenshots/what-if.png) |
| ![Apple Inc., looked up live in GLEIF's register](docs/screenshots/live-gleif.png) | ![A real UK company on a phone: Can't clear, 0-50%](docs/screenshots/mobile.png) |

Harbor Light Trading and Ostra Precision are **fictional** demo companies, labelled as such everywhere. Every other
company and listing comes from public registers.

## The problem

In 2018 the US Treasury fined Cobham Holdings $87,507. A former subsidiary had shipped switches for air traffic
control radar to Almaz Antey Telecommunications, a Russian company whose name was on no sanctions list. It was 51%
owned by JSC Almaz-Antey, which was. Under OFAC's 50 Percent Rule, a company owned 50% or more by sanctioned parties is sanctioned too, so the
shipments broke the rules. Cobham's screening software searched the company's name, didn't flag it, and the sales went
through ([OFAC enforcement release, Nov 27, 2018](https://ofac.treasury.gov/recent-issues/20181127_33)).

Fifty holds this case, loaded from OFAC's own notice: check `Almaz Antey Telecommunications` and it comes out
Restricted at 51%, with the path to its listed owner and a link to the notice. The 51% is OFAC's statement about
2014–2015, so the result is tagged "Historical record" and says to check who owns the company today.

That's the gap Fifty fills. Every bank, exporter and marketplace screens names against the lists. But the rule is about
ownership, and the restricted company's own name is often on no list at all. Finding it means following who owns whom,
through holding companies and across countries, and adding up the shares held by listed parties. Two stakes of 30% and
25% are each harmless alone and restricted together. Shares are often known only as a band, like "25% to 50%", so the
honest answer is sometimes "the records can't say", and the useful next step is to name the one fact that would settle it.

From January 2027 the same test also applies to US export controls: the BIS Affiliates Rule extends the Entity List and
the Military End-User List to companies those parties own 50% or more.

## What Fifty tells you

Type a company name, an LEI or a UK company number. For each rule, Fifty answers:

- **Restricted:** listed parties own 50% or more, even using the lowest number in every band. Don't deal with them.
- **Name on a list** (`name_match`): the name you typed is a listed name, but nothing ties the company you mean to
  that listing. "GEA AG" isn't proven to be the sanctioned "GEA OOO", so Fifty shows the list entry's country and
  record and asks you to confirm, instead of saying Restricted.
- **Can't clear:** the total could fall on either side of 50%. Fifty names the fact that would decide it, such as
  "the exact share Pearl Holdings holds", so you know what to ask the company.
- **No listed owner found** (`clear` in the JSON): the total stays below 50% even using the highest number in every
  band. That covers the owners the records publish, and nothing more: it isn't a guarantee.

Each answer comes with the ownership paths, the share on every link, the record it came from (with a link to GLEIF or
Companies House), and a what-if: if you learn the real figure, set it and see whether the answer changes. Fifty gives
no verdict at all for a near match or an unknown name: a similar name is a different company until shown otherwise.
When several different companies share the exact name, it asks which one you mean (`ambiguous`) instead of guessing.
A company name typed with another legal form ("X GmbH" for the record "X PLC") is not an exact match.

**Who it's for:** compliance analysts, export managers, small exporters without a sanctions team, and AI agents that
pay or onboard suppliers. Agents get the same check as an MCP tool, with a skill that says how to act on each answer
(see [Agents](#agents)).

## Use case: which relationships matter

The graph connects **listed parties** (21,217 entries on the US Consolidated Screening List) to **companies** through
two kinds of relationship. `LISTED_AS` says a company is a listed party, matched by LEI or UK company number, or by
name and country (flagged for review). `OWNS` says one company holds a share of another, as a band, with its source
record. Fifty's answer is the set of paths from listed parties down to the company you typed.

## The rules Fifty implements

### OFAC 50 Percent Rule

Source: OFAC FAQs 398–402, https://ofac.treasury.gov/faqs/topic/1521 (which restate OFAC's August 13, 2014 guidance).

| What Fifty does | OFAC text it relies on |
|---|---|
| Adds up the shares of every blocked owner | FAQ 399: "OFAC's 50 Percent Rule applies to entities owned 50 percent or more in the aggregate by one or more blocked persons." |
| Adds shares across different sanctions programmes | FAQ 399: "the ownership interests of persons blocked under different OFAC sanctions programs are aggregated." |
| Counts a blocked company's stake in full, not multiplied down the chain | FAQ 401, example 1: Blocked Person X owns 50% of Entity A, and A owns 50% of Entity B. B is blocked because X "owns, indirectly, 50% of Entity B". |
| Counts a stake only if the company holding it is itself blocked | FAQ 401, example 4: X owns 25% of Entity B, so "Blocked Person X is not considered to indirectly own any of Entity C through its part ownership of Entity B." |
| Ignores control without ownership | FAQ 398: "OFAC's 50 Percent Rule speaks only to ownership and not to control." |

Fifty computes this as a **fixed point**. A company is marked restricted when the shares held by restricted owners
add up to 50% or more. Its own stakes then count in full toward the companies it owns. Fifty repeats this until
nothing changes.

### BIS Affiliates Rule

Sources:
- the interim final rule, 90 FR 47201 (Sep 30, 2025), https://www.federalregister.gov/documents/2025/09/30/2025-19001/expansion-of-end-user-controls-to-cover-affiliates-of-certain-listed-entities;
- the first suspension, 90 FR 50857 (Nov 12, 2025);
- the extension of the suspension, 91 FR 70789 (Nov 9, 2026).

The rule covers foreign entities "owned, directly or indirectly, individually or in aggregate, 50 percent or more by
one or more listed entities" (IFR preamble, §II.A.2). The preamble says "Similar to OFAC, BIS in this IFR is applying
the 50 percent rule under the EAR". Its examples carry ownership through an unlisted company that is itself covered.
Fifty therefore applies the same fixed point. It starts from:
- Entity List and Military End-User List parties (15 CFR 744.11 and 744.21);
- SDNs designated under the programmes named in 15 CFR 744.8(a)(1): BELARUS, BELARUS-EO14038, FTO, NPWMD,
  RUSSIA-EO14024, SDGT, SDNT, SDNTK, TCO, UKRAINE-EO13660, UKRAINE-EO13661, UKRAINE-EO13662 and UKRAINE-EO13685.
  §744.8(a)(2) says these controls "also apply to any foreign affiliate of a listed entity that is owned, directly or
  indirectly, individually or in aggregate, 50 percent or more by one or more persons blocked pursuant to the programs
  listed in paragraph (a)(1)" ([eCFR](https://www.ecfr.gov/current/title-15/subtitle-B/chapter-VII/subchapter-C/part-744/section-744.8)).

The extension notice's summary says the suspension runs "through January 10, 2027". Its DATES section says the
amendments are "further stayed until January 10, 2027". Fifty reads both as covering January 10 itself, and labels
every BIS Affiliates result *suspended through 2027-01-10*.

Two parts of the BIS rule have no OFAC counterpart, and Fifty does not model them:
- If an entity's ownership can't be determined, the exporter has to resolve a red flag or get a licence.
- BIS can add affiliates owned below 50%.

Fifty's *Can't clear* verdict is the point where that red flag applies.

## Data and licences

| Source | What Fifty uses | Licence |
|---|---|---|
| [US Consolidated Screening List](https://www.trade.gov/consolidated-screening-list) (trade.gov) | The restricted parties: the OFAC SDN list, the BIS Entity List and the BIS Military End-User List | trade.gov states no licence. As a work of the US government it isn't protected by copyright in the US ([17 U.S.C. §105](https://www.law.cornell.edu/uscode/text/17/105)). Its notice: "the user must check the official publication of restricted parties in the Federal Register". |
| [GLEIF LEI data](https://www.gleif.org/en/lei-data/gleif-golden-copy), Level 1 and Level 2 golden copy | Legal entities, their names in every script, and their direct *accounting-consolidation* parents | CC0 ([LEI data terms of use](https://www.gleif.org/en/meta/lei-data-terms-of-use)) |
| [Companies House PSC snapshot](https://download.companieshouse.gov.uk/en_pscdata.html) and [basic company data](https://download.companieshouse.gov.uk/en_output.html) | Who holds shares in UK companies, in statutory bands: more than 25% up to 50%, more than 50% but less than 75%, and 75% or more. Also company names. | Companies House: "We impose no rules or requirements on how the information on the public register is used" ([data products](https://www.gov.uk/guidance/companies-house-data-products)) |
| Declarations CSV | Ownership that a user supplies, such as supplier questionnaires, with exact percentages. Next to a register's band, a declaration can raise the lower bound but never lower the upper one, since it may cover only part of a holding | The user's own data. The demo file is **fictional** and labelled as such. |

**What GLEIF can and can't show.** A GLEIF parent link means the parent consolidates the child in its accounts. That
reflects *control*, and OFAC FAQ 398 says control alone doesn't block. About 13% of links also report a percentage
(`QuantifierAmount`, measurement method `ACCOUNTING_CONSOLIDATION`). GLEIF's relationship schema defines it only as
"the quantity measured", not as an ownership share, and most values are exactly 100. Some, such as 1000, aren't
percentages at all. Fifty therefore records every GLEIF link as a share between 0% and 100%, and shows any reported
figure as evidence text only. A company consolidated by a listed party comes out **Can't clear**, never Restricted
or "No listed owner found", and Fifty asks for the exact share the parent holds.

**Where Open Ownership fits.** Open Ownership publishes the same UK PSC records in its Beneficial Ownership Data
Standard (CC0). Fifty reads the Companies House files directly, because the Open Ownership query service didn't
resolve from the build machine and the raw snapshot is the primary source.

**Not used:** OpenSanctions bulk data. Its licence is Creative Commons Attribution-NonCommercial 4.0, which rules out
use inside a compliance workflow without a paid licence.

## How Fifty uses Relate

- **Mode:** single file, [`data/fifty.rl`](data/fifty.rl) (about 33.5 MB, committed). The browser explorer loads the
  same data into an in-memory Relate WASM store.
- **Why this mode:** a compliance answer has to be reproducible. One committed file pins the evidence, needs no
  database service, opens read-only in process, and can be checked out at any commit.
- **What the graph models:** listed parties, companies, ownership stakes as bands, list matches, and the same company
  across two registers (details below).

Fifty is built on [Relate](https://relatedb.ai) 1.5.0 (`relate-db` on PyPI, Apache-2.0) in **single-file mode**. The
whole graph is one file, [`data/fifty.rl`](data/fifty.rl), committed to this repo. A clone carries the data with it,
and the Python package opens the file in process, read-only, with no server to run.

**Why single-file mode.** The answer has to be reproducible: anyone who clones the repo must get the same verdict from
the same evidence. One committed file pins the data, needs no database service, and can be checked out at any
commit. The store is rebuilt from the committed subset with `uv run python -m fiftyrule.build store`, offline.

**The graph.**
- `(:Entity {id, name, jurisdiction, lei, uk_number, source, record_id})`: a company from GLEIF, Companies House, a
  PSC owner record or a declaration.
- `(:Listing {list, rules, name, aliases, programs, countries, record_id, source_url})`: one entry on the SDN list,
  the Entity List or the MEU List.
- `(:Entity)-[:OWNS {min_pct, max_pct, source, basis, record_id, as_of}]->(:Entity)`: a stake, as a band.
- `(:Entity)-[:LISTED_AS {method, review}]->(:Listing)`: matched by LEI or UK company number (firm), or by name and
  country (`review: true`).
- `(:Entity)-[:SAME_AS {method}]->(:Entity)`: the same company in two sources (GLEIF and Companies House, by company
  number).

**What Relate does in each check** ([src/fiftyrule/check.py](src/fiftyrule/check.py)):
1. **Find the company.** An LEI or UK company number is looked up directly. Otherwise a full-text index
   (`entity_names`, `listing_names`) finds names and aliases, and only an exact match (legal forms such as "Ltd" or
   "PJSC" ignored) can lead to a verdict. A listed name that no company record is firmly linked to (by LEI, company
   number or list record number) gives "Name on a list", never "Restricted". If nothing matches exactly, a vector index (`entity_vectors`) over character-trigram name vectors
   suggests near spellings ("Rosneft Deutchland" → Rosneft Deutschland GmbH). Suggestions never get a verdict.
2. **Walk the ownership upward.** Cypher follows `OWNS` edges into the target, one level at a time, and crosses
   `SAME_AS` links between sources. It collects every owner, each stake band, and the source record behind it.
3. **Read the listings.** Cypher reads which owners are `LISTED_AS` on which list, and whether each match is firm or
   still needs review.
4. **Propagate.** The 50% rule runs over that subgraph as two fixed points, one at the low end of every band and one at
   the high end ([engine.py](src/fiftyrule/engine.py)). The result is the verdict, the bounds, the ownership paths and
   the facts that would settle it.

The answer *is* the connected context: a set of paths from listed parties to the company, with an evidence record on
every edge. A name screen can't produce it, and neither can a vector search on its own.

<a id="agents"></a>**Agents.** The MCP tool `check_counterparty` ([mcp_server.py](src/fiftyrule/mcp_server.py)) gives agents the
verdict, and [skills/check-counterparty/SKILL.md](skills/check-counterparty/SKILL.md) tells an agent when to call it
and how to act on each verdict. Relate's own MCP server (`relate serve --mcp stdio --database data/fifty.rl
--read-only`, from the separate `relate` CLI) can expose the same store for raw Cypher.

**Browser.** The web explorer ([web/](web/)) runs Relate WASM (`@relate/relate-wasm`) in a Web Worker. The browser
build can't open a `.rl` file, so the worker loads the committed subset into an in-memory Relate store, with the same
indexes and Cypher as the Python package. The check itself is a TypeScript port, and a test runs it against the
Python engine on 527 queries ([web/test/parity.test.ts](web/test/parity.test.ts)). When a company isn't in the subset, the explorer
looks it up in [GLEIF's public API](https://api.gleif.org/api/v1) and follows its parent chain until it reaches a
company the subset already holds (and so its list matches) or GLEIF reports no parent. The fetched companies and links
are written into the same Relate store, recorded as 0–100% consolidation links like every GLEIF link
([web/src/core/gleif.ts](web/src/core/gleif.ts)).

## Setup and run

Python 3.12 and [uv](https://docs.astral.sh/uv/):

```sh
uv sync
uv run fifty check "Harbor Light Trading"            # fictional: Restricted at 55% under OFAC
uv run fifty check "Persia International Bank"       # real: on the SDN list; its UK owners match SDN banks by name
uv run fifty check "Polyus Finance"                  # real: a 25-50% band, so Can't clear
uv run fifty check "Harbor Light Trading" --json     # the full report as JSON
uv run fifty check "Harbor Light Trading" --what-if "Pearl Holdings" 10 45
uv run fifty-mcp                                     # the MCP server (stdio), tool check_counterparty
```

The browser explorer, with Node 20 or later:

```sh
cd web
npm ci
npm run dev        # http://localhost:5173
npm run build      # static site in web/dist
```

Tests: `uv run pytest -q` (68 tests), `uv run python -m fiftyrule.evaluate` (the evaluation table below) and
`cd web && npm test` (615 tests, including 602 that compare the browser engine with the Python one: 527 queries
and 75 name keys).
[AGENTS.md](AGENTS.md) maps every claim in this README to the command or test that shows it.

## Where the data lives

- [`data/fifty.rl`](data/fifty.rl): the Relate store. Open it with `relate.connect("data/fifty.rl")` in Python, or
  `relate serve --mcp stdio --database data/fifty.rl --read-only` for raw Cypher.
- [`data/subset/`](data/subset/): the same graph as JSONL, the store's only input.
  `uv run python -m fiftyrule.build store` rebuilds the store from it, offline.
- [`data/records/`](data/records/): real ownership stated in official documents, each row quoting its source (the
  Cobham case from OFAC's enforcement notice).
- [`data/demo/`](data/demo/): the fictional listings and declarations, every row marked `fictional`.

## Results

**Evaluation: 24 of 24 cases pass** (`uv run python -m fiftyrule.evaluate`). Each case is built from the rule text,
mostly OFAC FAQs 398–402: direct and aggregate stakes, chains with and without blocked intermediaries, bands that
straddle 50%, cycles, GLEIF consolidation, cross-register matching, near names, listed names typed alone, clashing
legal forms, same-name companies, chains longer than Fifty walks and the BIS lists.
Each one runs end to end through its own temporary Relate store.

**Speed:** a check takes about 200–300 ms in the browser. The explorer loads 21,217 listings and 451 companies into
Relate in about 1.6 s once its files are downloaded (measured from a local server). The status line's timer also
counts the download of about 4 MB, so a first visit on a slow connection takes longer. A live GLEIF lookup adds
about 1–6 s, depending on GLEIF's API.

**Misses and limits, stated plainly:**
- Only one real company in the data is restricted purely through ownership: the Cobham customer, loaded from OFAC's
  notice. The public registers rarely state a listed party's exact majority stake: UK records give bands and GLEIF
  gives consolidation, so real ownership chains mostly come out "Can't clear", with the fact that would settle them.
- The committed data covers 451 companies: GLEIF parents and subsidiaries of listed companies, and UK ownership
  records around listed owners. The explorer reaches any company with an LEI through GLEIF's live API, but GLEIF
  records parent companies, not shareholders, so a GLEIF link can only ever give "Can't clear".
- The UK register shows only holders above 25%. Several smaller listed holders could add up to 50% unseen.
- The subset follows ownership at most 4 levels below a listed party, and a check walks at most 8 levels up. A check
  that stops at 8 with owners above says so and gives "Can't clear", never "No listed owner found".
- 199 of the 390 list matches rest on name and country alone. They are flagged for review and can make a result
  "Can't clear", never "Restricted".
- "No listed owner found" covers the owners the records publish. A subsidiary of a company with unknown owners gets
  it, even though its parent alone is "Can't clear".
- Private individuals are never matched against the lists from ownership data: a name and a birth month can't safely
  identify a person.
- The BIS Affiliates Rule is suspended through January 10, 2027. BIS results are shown so exporters can prepare.
- Fifty covers the SDN list, the Entity List and the MEU List. It doesn't cover OFAC's Sectoral Sanctions
  Identifications (SSI) list, whose 50% rule restricts only certain dealings (relevant for companies such as Gazprom
  Neft or Rosneft subsidiaries), and it doesn't account for OFAC general licences, which can authorise dealings with
  a restricted company.

## Licence

Apache-2.0. See [LICENSE](LICENSE).
