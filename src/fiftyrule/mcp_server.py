"""MCP server exposing check_counterparty, so an agent can clear a supplier or customer before acting.

  uv run fifty-mcp            # stdio transport
"""

from __future__ import annotations

from mcp.server.mcpserver import MCPServer

from .check import check, open_store

server = MCPServer("fifty")


@server.tool()
def check_counterparty(name_or_lei: str, what_if_owner: str | None = None,
                       what_if_lo: float | None = None, what_if_hi: float | None = None) -> dict:
    """Check whether a company is restricted by ownership under the OFAC 50 Percent Rule or the BIS Affiliates Rule.

    Call this before onboarding, paying or shipping to a counterparty, even when a name screen came back clean:
    a company owned 50% or more by listed parties is restricted although its own name is on no list.

    Returns `verdict`, the most severe across the two rules:
    - "restricted": on a list itself, or listed parties own 50% or more even at the low end of every band.
    - "name_match": the name typed is a listed name, but nothing ties the company you mean to that listing.
      Confirm it from the list entry's country, address and registration number before acting; don't treat it
      as cleared.
    - "cant_clear": the records allow either side of 50%, or there are no ownership records. `settle` names the
      facts that would decide it.
    - "clear" (shown as "No listed owner found"): below 50% even at the high end, for the owners the records
      publish. Owners the records don't publish aren't seen.
    - No verdict: "no_exact_match" (pick from `alternatives` and call again), "ambiguous" (several companies have
      this name: call again with the LEI or company number), "not_found".
    Per rule it also gives the bounds on the share listed parties hold (`lo`, `hi`), the ownership `paths` from
    listed parties to the company, and every evidence edge with its source and record id. An edge with a `period`
    (such as "2014-2015") is a historical record: report the verdict as true for that period and say current ownership
    needs checking.
    Check `target` too: if it is not the company you meant, look at `alternatives`.
    A BIS result for a company that is itself on the Entity List or MEU List (`listed: true`) is in force now.
    A BIS result that comes only through ownership is under the Affiliates Rule, suspended through 2027-01-10:
    treat it as preparation.
    Research tool, not legal advice.

    what_if_owner / what_if_lo / what_if_hi: optionally replace the share one direct owner holds (percent).
    A what-if result has `hypothetical: true`: it rests on a share you supplied, not on the records. Never treat it as
    clearing the company; only an updated public record or a verified document can do that.
    """
    if not name_or_lei.strip():
        return {"error": "name_or_lei is empty: give a company name, an LEI or a UK company number"}
    what_if = None
    if what_if_owner is not None:
        if what_if_lo is None or what_if_hi is None:
            return {"error": "what_if_lo and what_if_hi are required with what_if_owner"}
        what_if = (what_if_owner, what_if_lo, what_if_hi)
    # A Relate connection belongs to the thread that opened it, and tool calls may run on worker threads.
    conn = open_store()
    try:
        return check(conn, name_or_lei, what_if=what_if).to_dict()
    except ValueError as e:  # bad what-if input: tell the agent what to fix
        return {"error": str(e)}
    finally:
        conn.close()


def main() -> None:
    server.run()


if __name__ == "__main__":
    main()
