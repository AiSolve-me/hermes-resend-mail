"""Pins the public Hermes plugin API the bridge uses; fails loudly when Hermes drifts."""
import ast
import inspect
from pathlib import Path


def test_public_symbols_exist():
    from hermes_cli.config import load_config
    from hermes_cli.plugins import PluginContext

    assert callable(load_config)
    assert callable(PluginContext.inventory)
    params = list(inspect.signature(PluginContext.call_mcp).parameters)
    assert params[:5] == ["self", "server", "tool", "arguments", "timeout"]


def test_plugin_code_imports_only_public_hermes_modules():
    root = Path(__file__).resolve().parent.parent
    found = set()
    for rel in ("resend_bridge.py", "__init__.py", "dashboard/plugin_api.py"):
        for node in ast.walk(ast.parse((root / rel).read_text())):
            if isinstance(node, ast.ImportFrom) and node.module and \
                    node.module.split(".")[0] in {"tools", "hermes_cli", "gateway", "agent"}:
                found.add(node.module)
    assert found == {"hermes_cli.config"}
