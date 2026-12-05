"""Run every evaluation case end to end through a temporary Relate store."""

import pytest

from fiftyrule.evaluate import CASES, run_case


@pytest.mark.parametrize("case", CASES, ids=[c.name for c in CASES])
def test_case(case, tmp_path):
    result = run_case(case, tmp_path)
    assert result["pass"], result
