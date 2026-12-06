# Fifty

**The 50% rule, checked through every ownership chain.**

> Status: in development for the Relate by Neo4j Hackathon. This README grows with the build.
> Fifty is a research tool, not legal advice.

## The problem

US sanctions and export rules can restrict a company because of **who owns it**, even if its own name is on no list.

- **OFAC's 50 Percent Rule** (in force): an entity owned 50% or more, in total, by blocked persons is itself blocked.
- **BIS's Affiliates Rule**: export restrictions on Entity List and Military End-User List parties also cover foreign
  companies those parties own 50% or more. BIS published it on Sep 30, 2025 and then suspended it. The suspension now
  ends on **January 10, 2027**.

A name search can't find these companies: the subsidiary's name isn't on any list, so the check comes back clean.
Finding them means following ownership chains and adding up the shares that listed parties hold. That's a graph
problem, and Fifty solves it in a graph.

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

## Verdicts

Ownership is often known only as a band (for example, "more than 25% up to 50%"). Fifty tracks a lower and an upper
bound for every share, so it never invents a precise number:

- **Restricted:** listed parties hold at least 50%, even using the lowest number in every band.
- **Can't clear:** the total could fall on either side of 50%. Fifty names the stake whose exact value would settle it.
- **No listed owner found** (`clear` in the JSON): the total stays below 50% even using the highest number in every
  band. That covers the owners the records publish, and nothing more: it isn't a guarantee.

## Data and licences

| Source | What Fifty uses | Licence |
|---|---|---|
| [US Consolidated Screening List](https://www.trade.gov/consolidated-screening-list) (trade.gov) | The restricted parties: the OFAC SDN list, the BIS Entity List and the BIS Military End-User List | trade.gov states no licence. As a work of the US government it isn't protected by copyright in the US ([17 U.S.C. §105](https://www.law.cornell.edu/uscode/text/17/105)). Its notice: "the user must check the official publication of restricted parties in the Federal Register". |
| [GLEIF LEI data](https://www.gleif.org/en/lei-data/gleif-golden-copy), Level 1 and Level 2 golden copy | Legal entities, their names in every script, and their direct *accounting-consolidation* parents | CC0 ([LEI data terms of use](https://www.gleif.org/en/meta/lei-data-terms-of-use)) |
| [Companies House PSC snapshot](https://download.companieshouse.gov.uk/en_pscdata.html) and [basic company data](https://download.companieshouse.gov.uk/en_output.html) | Who holds shares in UK companies, in statutory bands: more than 25% up to 50%, more than 50% but less than 75%, and 75% or more. Also company names. | Companies House: "We impose no rules or requirements on how the information on the public register is used" ([data products](https://www.gov.uk/guidance/companies-house-data-products)) |
| Declarations CSV | Ownership that a user supplies, such as supplier questionnaires, with exact percentages | The user's own data. The demo file is **fictional** and labelled as such. |

**What GLEIF can and can't show.** A GLEIF parent link means the parent consolidates the child in its accounts. That
reflects *control*, and OFAC FAQ 398 says control alone doesn't block. About 13% of links also report a percentage
(`QuantifierAmount`, measurement method `ACCOUNTING_CONSOLIDATION`). GLEIF's relationship schema defines it only as
"the quantity measured", not as an ownership share, and most values are exactly 100. Some, such as 1000, aren't
percentages at all. Fifty therefore records every GLEIF link as a share between 0% and 100%, and shows any reported
figure as evidence text only. A company consolidated by a listed party comes out **Can't clear**, never Restricted
or "No listed owner found", and Fifty says which share it needs.

**Where Open Ownership fits.** Open Ownership publishes the same UK PSC records in its Beneficial Ownership Data
Standard (CC0). Fifty reads the Companies House files directly, because the Open Ownership query service didn't
resolve from the build machine and the raw snapshot is the primary source.

**Not used:** OpenSanctions bulk data. Its licence is Creative Commons Attribution-NonCommercial 4.0, which rules out
use inside a compliance workflow without a paid licence.

## How Fifty uses Relate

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
   "PJSC" ignored) can lead to a verdict. If nothing matches exactly, a vector index (`entity_vectors`) over character-trigram name vectors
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

**Agents.** The MCP tool `check_counterparty` ([mcp_server.py](src/fiftyrule/mcp_server.py)) gives agents the
verdict, and [skills/check-counterparty/SKILL.md](skills/check-counterparty/SKILL.md) tells an agent when to call it
and how to act on each verdict. Relate's own MCP server (`relate serve --mcp stdio --database data/fifty.rl
--read-only`, from the separate `relate` CLI) can expose the same store for raw Cypher.

**Browser.** The web explorer ([web/](web/)) runs Relate WASM (`@relate/relate-wasm`) in a Web Worker. The browser
build can't open a `.rl` file, so the worker loads the committed subset into an in-memory Relate store, with the same
indexes and Cypher as the Python package. The check itself is a TypeScript port, and a test runs it against the
Python engine on 512 queries ([web/test/parity.test.ts](web/test/parity.test.ts)). When a company isn't in the subset, the explorer
looks it up in [GLEIF's public API](https://api.gleif.org/api/v1) and follows its parent chain until it reaches a
company the subset already holds (and so its list matches) or GLEIF reports no parent. The fetched companies and links
are written into the same Relate store, recorded as 0–100% consolidation links like every GLEIF link
([web/src/core/gleif.ts](web/src/core/gleif.ts)).

## Licence

Apache-2.0. See [LICENSE](LICENSE).
