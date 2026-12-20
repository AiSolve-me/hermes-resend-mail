"""Pins the core symbols resend_bridge imports; fails loudly when Hermes drifts.

The bridge is a thin client of the hosted connector gateway: it reads connection
state with manage_connections, describes tools with connector_describe and calls
with dispatch_connector_call. The old self-managed MCP server route symbols are
deliberately gone.
"""
import inspect


def test_core_symbols_exist():
    from tools.connectors.dispatch import dispatch_connector_call
    from tools.connectors.gateway.bridge import connector_describe
    from tools.connectors.tool import manage_connections

    assert callable(manage_connections)
    assert callable(connector_describe)
    assert callable(dispatch_connector_call)


def test_dispatch_connector_call_signature():
    from tools.connectors.dispatch import dispatch_connector_call

    params = list(inspect.signature(dispatch_connector_call).parameters)
    assert params[:3] == ["name", "arguments", "tool_call_id"]


def test_bridge_imports_core_paths():
    """The bridge resolves the same symbols, not a re-implementation of the gateway."""
    import inspect

    import resend_bridge as rb

    core = rb._core()
    assert callable(core.status_json) and callable(core.describe) and callable(core.dispatch)
    src = inspect.getsource(rb._core)
    for path in (
        "tools.connectors.tool import manage_connections",
        "tools.connectors.gateway.bridge import connector_describe",
        "tools.connectors.dispatch import dispatch_connector_call",
    ):
        assert path in src