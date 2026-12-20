"""resend-mail: Desktop pane over the official Resend MCP, through ctx.call_mcp."""
import importlib.util
import sys
from pathlib import Path

_BRIDGE = Path(__file__).resolve().parent / "resend_bridge.py"


def _bridge():
    # one module object shared with dashboard/plugin_api.py, which loads it by the same name
    mod = sys.modules.get("resend_mail_bridge")
    if mod is None or getattr(mod, "__file__", None) != str(_BRIDGE):
        spec = importlib.util.spec_from_file_location("resend_mail_bridge", _BRIDGE)
        mod = importlib.util.module_from_spec(spec)
        sys.modules["resend_mail_bridge"] = mod
        spec.loader.exec_module(mod)
    return mod


def register(ctx):
    _bridge().set_context(ctx)
