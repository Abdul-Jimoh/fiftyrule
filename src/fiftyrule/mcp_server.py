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

    Returns `verdict` ("restricted", "cant_clear", "clear" or "not_found") and, per rule, the bounds on the share
    listed parties hold (`lo`, `hi`), the ownership `paths` from listed parties to the company, the `settle` facts
    that would turn "cant_clear" into a firm answer, and every evidence edge with its source and record id.
    Check `target` too: if it is not the company you meant, look at `alternatives`.
    The BIS Affiliates Rule is suspended through 2027-01-10; its results are for preparation.
    Research tool, not legal advice.

    what_if_owner / what_if_lo / what_if_hi: optionally replace the share one direct owner holds (percent).
    """
    what_if = None
    if what_if_owner is not None:
        if what_if_lo is None or what_if_hi is None:
            raise ValueError("what_if_lo and what_if_hi are required with what_if_owner")
        what_if = (what_if_owner, what_if_lo, what_if_hi)
    # A Relate connection belongs to the thread that opened it, and tool calls may run on worker threads.
    conn = open_store()
    try:
        return check(conn, name_or_lei, what_if=what_if).to_dict()
    finally:
        conn.close()


def main() -> None:
    server.run()


if __name__ == "__main__":
    main()
