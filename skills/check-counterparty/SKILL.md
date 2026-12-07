---
name: check-counterparty
description: Before onboarding, paying, contracting with or shipping to a company, check whether it is restricted by ownership under the OFAC 50% rule or the BIS Affiliates Rule. Use the fifty MCP tool check_counterparty, even when a name screen came back clean.
---

# Check a counterparty's ownership before acting

A company can be restricted because of who owns it, not because of its name. If sanctioned parties own 50% or more of
it in total, directly or through other companies, a name screen won't flag it. Call `check_counterparty` (MCP server
`fifty`) before any of these:
- onboarding a supplier, customer or partner;
- paying an invoice or releasing funds;
- signing a contract or sending a quote;
- shipping goods or sharing technology.

## How to act on the verdict

- **restricted:** stop. Don't proceed with the action. Report the `paths`: each path names the listed party, every
  company in between, and each share with its source and record id. Hand it to a compliance person.
- **name_match:** stop and confirm. The name you sent is a listed name, but nothing ties the company you mean to
  that listing: "GEA AG" may not be the listed "GEA OOO". Compare the country, address and registration number in
  `listings` with what you know of the company, or ask the user. Don't treat it as cleared, and don't report it as
  restricted until it's confirmed.
- **cant_clear:** pause. Don't proceed yet. Ask for the facts listed in `settle`, such as the exact share an owner
  holds, or whether a name match is really the listed party. You may re-run the check with `what_if_owner`,
  `what_if_lo` and `what_if_hi` to see what an answer would change, but that result has `hypothetical: true`: it rests
  on the figure you supplied, so it never clears the company. Report it as "if this figure is right", and leave the
  decision to a person who has checked the figure against a public record or a verified document.
- **clear** (shown to people as "No listed owner found"): no recorded owner leads to a listed party. You may proceed
  on ownership grounds, but say what the check covered: the sources in the evidence edges and the upper bound `hi`.
  It isn't a guarantee: Fifty can't see owners the records don't publish.
- **no_exact_match:** no verdict was given. The name you sent matches no record exactly. Pick the right company
  from `alternatives` and call again with its exact name or LEI, or ask the user.
- **ambiguous:** no verdict was given. Several different companies have this name. Call again with the LEI or UK
  company number of the one you mean, from `alternatives`, or ask the user.
- **not_found:** the company isn't in Fifty's data. That's not a clearance. Ask for an ownership declaration.

Always check that `target` is the company you meant. If it isn't, look at `alternatives` or ask the user.

For BIS: if the company is itself on the Entity List or MEU List (`listed: true`), the restriction is in force now.
If the BIS result comes only through ownership, it falls under the Affiliates Rule, which is suspended through
2027-01-10. Report it as preparation, not as a current block. OFAC results are always in force.

Fifty is a research tool, not legal advice. Say so when you report a result.
