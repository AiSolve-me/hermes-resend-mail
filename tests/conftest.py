import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def _hermes_agent_dir():
    # HERMES_AGENT_DIR, else the checkout whose venv runs pytest (<checkout>/venv/bin/python)
    for candidate in (os.environ.get("HERMES_AGENT_DIR"), Path(sys.prefix).parent):
        if candidate and (Path(candidate) / "hermes_cli").is_dir():
            return str(candidate)
    return None


_agent = _hermes_agent_dir()
if _agent and _agent not in sys.path:
    sys.path.insert(1, _agent)