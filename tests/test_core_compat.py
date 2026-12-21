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


def test_no_host_specific_absolute_paths_in_shipped_or_test_code():
    root = Path(__file__).resolve().parent.parent
    pattern = __import__("re").compile(r"/(home|root|usr/local|Users)/[\w.-]+")
    files = [p for p in root.rglob("*") if p.suffix in {".py", ".mjs", ".js", ".yaml", ".json", ".ini"}
             and not ({".git", "node_modules", "__pycache__", ".worktrees"} & set(p.relative_to(root).parts))
             and p.name != "tool-schemas.json"]
    hits = [f"{p.relative_to(root)}:{n}" for p in files
            for n, line in enumerate(p.read_text(encoding="utf-8", errors="ignore").splitlines(), 1)
            if pattern.search(line)]
    assert len(files) >= 10 and any(p.name == "resend_bridge.py" for p in files)  # the scan really ran
    assert hits == []
