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
- **cant_clear:** pause. Don't proceed yet. Ask for the facts listed in `settle`, such as the exact share an owner
  holds, or whether a name match is really the listed party. Re-run the check with `what_if_owner`, `what_if_lo` and
  `what_if_hi` once you have an answer.
- **clear:** you may proceed on ownership grounds. Say what the check covered: the sources in the evidence edges and
  the upper bound `hi`.
- **not_found:** the company isn't in Fifty's data. That's not a clearance. Ask for an ownership declaration.

Always check that `target` is the company you meant. If it isn't, look at `alternatives` or ask the user.

BIS results carry a note that the Affiliates Rule extension is suspended through 2027-01-10. Report them as
preparation, not as a current block.

Fifty is a research tool, not legal advice. Say so when you report a result.
