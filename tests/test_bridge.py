"""Tests for the bridge against a fake core: no network, no Hermes gateway."""
import asyncio
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

import resend_bridge as rb

INVENTORY = [line.strip() for line in
             (Path(rb.__file__).parent / "docs" / "tool-inventory.txt").read_text().splitlines() if line.strip()]
COMPOSED = {rb._composed(t): t for t in INVENTORY}


class FakeCore:
    def __init__(self, rows=None, describe_tools=None, dispatch=None, status_error=None, dispatch_result=None):
        self.rows = rows if rows is not None else []
        self.describe_tools = describe_tools or {}
        user_dispatch = dispatch
        self.dispatch = self._real_signature(user_dispatch) if user_dispatch else self._default_dispatch
        self.dispatch_result = dispatch_result
        self.status_error = status_error
        self.calls = []
        self.describe_chunks = []

    @staticmethod
    def _real_signature(fn):
        # mirrors dispatch_connector_call(name, arguments, tool_call_id): the id is required
        def wrapped(name, args, tool_call_id):
            assert isinstance(tool_call_id, str) and tool_call_id
            return fn(name, args)
        return wrapped

    def _default_dispatch(self, name, args, tool_call_id):
        assert isinstance(tool_call_id, str) and tool_call_id
        self.calls.append(("dispatch", name, args))
        if self.dispatch_result is not None:
            return self.dispatch_result
        return json.dumps({"response": {"successful": True, "data": {"ok": True}}})

    def status_json(self):
        if self.status_error is not None:
            raise self.status_error
        return json.dumps({"connectors": self.rows})

    def describe(self, names):
        self.describe_chunks.append(list(names))
        found = {n: self.describe_tools[n] for n in names if n in self.describe_tools}
        return SimpleNamespace(payload={"tools": found})


def row(connected=True, enabled=True, accounts=None):
    return {
        "connector": "resend_mcp",
        "enabled": enabled,
        "connected": connected,
        "connectionStatus": "active" if connected else None,
        "disabledTools": [],
        "accounts": accounts if accounts is not None else [
            {"alias": None, "label": "resend_mcp_forset-monel", "status": "active", "active": True},
        ],
    }


# --- status -------------------------------------------------------------------

@pytest.mark.parametrize("rows,state", [
    ([], "not_connected"),
    ([row(connected=False)], "not_connected"),
    ([{"connector": "resend_mcp", "enabled": True, "connected": False, "accounts": []}], "not_connected"),
    ([{"connector": "other", "enabled": True, "connected": True}], "not_connected"),
    ([row(connected=False, enabled=False)], "disabled"),
    ([row(connected=True, enabled=False)], "disabled"),
])
def test_status_states(rows, state):
    assert rb.status(FakeCore(rows=rows))["state"] == state


def test_status_ready_reports_account_label():
    out = rb.status(FakeCore(rows=[row()]))
    assert out == {"ok": True, "state": "ready", "account": "resend_mcp_forset-monel", "backend": "connector"}


def test_status_ready_without_active_account_has_no_account_key():
    rows = [row(accounts=[{"alias": None, "label": None, "status": "inactive", "active": False}])]
    out = rb.status(FakeCore(rows=rows))
    assert out == {"ok": True, "state": "ready", "backend": "connector"}


def test_status_unavailable_on_exception():
    out = rb.status(FakeCore(status_error=RuntimeError("gateway down")))
    assert out == {"ok": True, "state": "unavailable", "error": "gateway down", "backend": "connector"}


def test_status_ignores_non_resend_rows():
    rows = [{"connector": "github", "enabled": True, "connected": True}]
    assert rb.status(FakeCore(rows=rows))["state"] == "not_connected"


# --- list_tools ---------------------------------------------------------------

def _describe(tools, dispatch_result=None):
    """Fake core whose describe returns exactly the given composed->info map."""
    return FakeCore(describe_tools=tools, dispatch_result=dispatch_result)


def test_list_tools_uses_wire_names_and_lower_hyphen_tools():
    core = _describe({
        rb._composed("list-emails"): {"description": "List sent emails",
                                      "parameters": {"type": "object", "properties": {"limit": {"type": "integer"}}}},
        rb._composed("send-email"): {"description": "Send",
                                     "parameters": {"type": "object", "properties": {"to": {"type": "string"}},
                                                    "required": ["to"]}},
        rb._composed("remove-domain"): {"description": "Remove", "parameters": {"type": "object"}},
    })
    out = rb.list_tools(core)
    assert [t["tool"] for t in out["tools"]] == ["list-emails", "remove-domain", "send-email"]
    by = {t["tool"]: t for t in out["tools"]}
    assert by["list-emails"]["read_only"] is True and by["list-emails"]["destructive"] is False
    assert by["send-email"]["read_only"] is False and by["send-email"]["schema"]["required"] == ["to"]
    assert by["remove-domain"]["destructive"] is True
    # asked for in the connector wire form, returned in the canonical hyphen form
    assert rb._composed("list-emails") == "connectors__resend_mcp__LIST_EMAILS"
    prefix = "connectors__resend_mcp__"
    assert all(n == prefix + n[len(prefix):].upper().replace("-", "_")
               for c in core.describe_chunks for n in c)
    assert all(t["tool"] == t["tool"].lower() for t in out["tools"])


def test_list_tools_skips_absent_names():
    core = _describe({rb._composed("list-emails"): {"description": "d", "parameters": {"type": "object"}}})
    out = rb.list_tools(core)
    assert [t["tool"] for t in out["tools"]] == ["list-emails"]
    assert all("drop-database" not in t["tool"] for t in out["tools"])


def test_list_tools_chunks_inventory_by_chunk_size():
    n = rb.CHUNK_SIZE
    core = _describe({})
    rb.list_tools(core)
    assert len(core.describe_chunks) == -(-len(INVENTORY) // n)  # ceil
    assert all(len(c) == n for c in core.describe_chunks[:-1])
    assert 0 < len(core.describe_chunks[-1]) <= n
    flat = [n for chunk in core.describe_chunks for n in chunk]
    assert flat == [rb._composed(t) for t in INVENTORY]
    assert len(flat) == len(set(flat)) == len(INVENTORY) == 147  # resend-mcp 2.39.1 (141) + 6 tools only the remote server exposes


def test_list_tools_sorts_and_flags_all_inventory_shapes():
    core = _describe({rb._composed(t): {"description": "d", "parameters": {"type": "object"}}
                     for t in INVENTORY if t in {"list-emails", "list-contacts", "send-email",
                                                "send-batch-emails", "remove-domain", "stop-automation",
                                                "batch-remove-suppressions", "revoke-oauth-grant"}})
    out = rb.list_tools(core)
    tools = {t["tool"]: t for t in out["tools"]}
    assert [t["tool"] for t in out["tools"]] == sorted(tools)
    assert tools["list-contacts"]["read_only"] is True
    assert tools["send-batch-emails"]["read_only"] is False and tools["send-batch-emails"]["destructive"] is False
    assert tools["remove-domain"]["destructive"] is True
    assert tools["stop-automation"]["destructive"] is True
    assert tools["batch-remove-suppressions"]["destructive"] is True
    assert tools["revoke-oauth-grant"]["destructive"] is True


# --- call ----------------------------------------------------------------------

def test_call_read_only_dispatches_connector_name_and_returns_data():
    core = _describe({}, dispatch_result=json.dumps(
        {"response": {"successful": True, "data": {"data": ["a@b.c"]}}, "account": {"alias": None}}))
    out = asyncio.run(rb.call("list-emails", {"limit": 5}, confirm=False, core=core))
    assert core.calls == [("dispatch", "connectors__resend_mcp__LIST_EMAILS", {"limit": 5})]
    assert out == {"ok": True, "result": {"data": ["a@b.c"]}}


def test_call_write_without_confirm_is_refused_without_dispatch():
    core = _describe({})
    out = asyncio.run(rb.call("send-email", {"to": "a@b.c"}, confirm=False, core=core))
    assert out["error_code"] == "confirm_required"
    assert core.calls == []


def test_call_write_with_confirm_dispatches():
    core = _describe({})
    out = asyncio.run(rb.call("send-email", {"to": "a@b.c"}, confirm=True, core=core))
    assert core.calls == [("dispatch", "connectors__resend_mcp__SEND_EMAIL", {"to": "a@b.c"})]
    assert out["ok"] is True


@pytest.mark.parametrize("tool", ["remove_domain", "List-Emails", "LIST_EMAILS", "list_emails", "", "send email"])
def test_call_rejects_non_canonical_or_uppercase_names(tool):
    core = _describe({})
    out = asyncio.run(rb.call(tool, {}, confirm=True, core=core))
    assert out["error_code"] == "unknown_tool"
    assert core.calls == []


@pytest.mark.parametrize("tool", ["drop-database", "not-a-resend-tool", "list-nope"])
def test_call_rejects_name_not_in_inventory(tool):
    core = _describe({})
    out = asyncio.run(rb.call(tool, {}, confirm=True, core=core))
    assert out["error_code"] == "unknown_tool"
    assert core.calls == []


def test_call_maps_top_level_error_to_tool_error():
    core = _describe({}, dispatch_result=json.dumps({"error": "domain not verified"}))
    out = asyncio.run(rb.call("send-email", {"to": "a@b.c"}, confirm=True, core=core))
    assert out == {"ok": False, "error_code": "tool_error", "error": "domain not verified"}


def test_call_maps_successful_false_to_tool_error_with_reason():
    core = _describe({}, dispatch_result=json.dumps(
        {"response": {"successful": False, "error": "ACCOUNT_NOT_CONNECTED", "data": None}}))
    out = asyncio.run(rb.call("list-emails", {}, confirm=False, core=core))
    assert out == {"ok": False, "error_code": "tool_error", "error": "ACCOUNT_NOT_CONNECTED"}


def test_call_maps_successful_false_without_reason():
    core = _describe({}, dispatch_result=json.dumps({"response": {"successful": False, "data": None}}))
    out = asyncio.run(rb.call("list-emails", {}, confirm=False, core=core))
    assert out["error_code"] == "tool_error"
    assert out["error"] == "Tool call failed."


def test_call_surfaces_gateway_exception_as_tool_error():
    core = _describe({})

    def boom(name, args, tool_call_id):
        raise RuntimeError("gateway timeout")

    core.dispatch = boom
    out = asyncio.run(rb.call("list-emails", {}, confirm=False, core=core))
    assert out["error_code"] == "tool_error"
    assert "gateway timeout" in out["error"]


def test_call_defaults_args_to_empty_dict():
    core = _describe({}, dispatch_result=json.dumps({"response": {"successful": True, "data": None}}))
    asyncio.run(rb.call("list-domains", {}, confirm=False, core=core))
    assert core.calls[-1][2] == {}


# --- router --------------------------------------------------------------------

def test_router_exposes_exactly_status_tools_call():
    spec = importlib.util.spec_from_file_location(
        "rm_api", Path(rb.__file__).parent / "dashboard" / "plugin_api.py")
    api = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(api)
    assert {(r.path, tuple(sorted(r.methods))) for r in api.router.routes} == {
        ("/status", ("GET",)),
        ("/tools", ("GET",)),
        ("/call", ("POST",)),
        ("/emails", ("GET",)),
        ("/emails/{email_id}", ("GET",)),
    }
    body = api.CallBody(tool="list-emails")
    assert body.confirm is False and body.args == {}

def test_list_tools_cache_serves_repeat_calls_and_expires(monkeypatch):
    calls = []
    monkeypatch.setattr(rb, "_core", lambda: "core")
    monkeypatch.setattr(rb, "_mcp_core", lambda: FakeCore())  # connector fallback
    monkeypatch.setattr(rb, "_list_tools", lambda core: calls.append(core) or {"ok": True, "tools": [{"tool": "list-emails"}]})
    monkeypatch.setattr(rb, "_tools_cache", {})  # fresh per backend
    clock = iter([0.0, 5.0, 700.0, 700.0])  # store, hit, expire, store
    now = lambda: next(clock)
    assert rb.list_tools(now=now)["tools"]
    assert rb.list_tools(now=now)["tools"]
    assert len(calls) == 1  # second call within TTL is cached
    rb.list_tools(now=now)
    assert len(calls) == 2  # after TTL the connector is asked again


def test_list_tools_does_not_cache_an_empty_describe(monkeypatch):
    calls = []
    monkeypatch.setattr(rb, "_core", lambda: "core")
    monkeypatch.setattr(rb, "_mcp_core", lambda: FakeCore())  # connector fallback
    monkeypatch.setattr(rb, "_list_tools", lambda core: calls.append(core) or {"ok": True, "tools": []})
    monkeypatch.setattr(rb, "_tools_cache", {})
    rb.list_tools(now=lambda: 0.0); rb.list_tools(now=lambda: 0.0)
    assert len(calls) == 2


# --- MCP backend ----------------------------------------------------------

class FakeMcpCore:
    """The tools.mcp core seam the bridge touches, with observable seams."""

    def __init__(self, servers=None, tools=(), schemas=None, rows=None, dispatch=None):
        self.servers = dict(servers or {})
        self._tools = list(tools)
        self.schemas = dict(schemas or {})
        self.rows = list(rows or [])
        self.register_calls = []
        self.calls = []
        self.dispatch_fn = dispatch

        self.get_mcp_servers = lambda: dict(self.servers)
        self.get_mcp_status = lambda: list(self.rows)
        self.register_mcp_servers = self._register
        # mirrors tools.mcp.schema.mcp_prefixed_tool_name: registry name is
        # mcp__<server>__<tool> with "-" folded to "_"
        self.prefixed = lambda server, tool: f"mcp__{server}__{tool.replace('-', '_')}"
        self.tool_names = lambda: list(self._tools)
        self.get_schema = lambda name: self.schemas.get(name) or {}
        self.dispatch = self._dispatch

    def _register(self, cfg):
        # the real manager installs the server; a fake that also injects tools
        # would change the registration path under test, so record and stay empty
        self.register_calls.append(dict(cfg))

    def _dispatch(self, name, args):
        self.calls.append((name, args))
        if self.dispatch_fn is None:
            return json.dumps({"result": "ok"})
        return self.dispatch_fn(name, args)


@pytest.fixture
def fresh_registration(monkeypatch):
    monkeypatch.setattr(rb, "_REGISTERED", set())
    monkeypatch.setattr(rb, "_LAST_REGISTER_TRY", {})
    return rb._REGISTERED


def test_backend_selects_mcp_when_resend_is_configured():
    assert rb._backend(FakeMcpCore(servers={"resend": {"enabled": True}})) == "mcp"


def test_backend_falls_back_to_connector_when_resend_disabled_or_absent():
    assert rb._backend(FakeMcpCore(servers={"resend": {"enabled": False}})) == "connector"
    assert rb._backend(FakeMcpCore(servers={"other": {"enabled": True}})) == "connector"
    assert rb._backend(FakeMcpCore()) == "connector"


def test_status_ready_when_mcp_tools_are_registered(fresh_registration):
    core = FakeMcpCore(
        servers={"resend": {"enabled": True}},
        tools=["mcp__resend__list_emails"],
        rows=[{"name": "resend", "connected": False}],
    )
    assert rb.status(core=core) == {"ok": True, "state": "ready", "backend": "mcp"}
    assert core.register_calls == []  # tools already known: nothing to register


def test_status_not_connected_without_tools_and_unconnected_server(fresh_registration):
    core = FakeMcpCore(
        servers={"resend": {"enabled": True}},
        tools=[],
        rows=[{"name": "resend", "connected": False}],
    )
    assert rb.status(core=core) == {"ok": True, "state": "not_connected", "backend": "mcp"}
    assert core.register_calls == [{"resend": {"enabled": True}}]  # registered before the status read


def test_list_tools_maps_mcp_names_and_omits_pagination_helper(fresh_registration):
    core = FakeMcpCore(
        servers={"resend": {"enabled": True}},
        tools=["mcp__resend__list_inbox_threads", "mcp__resend__get_more_tools",
               "mcp__resend__list_emails"],
        schemas={
            "mcp__resend__list_inbox_threads": {"description": "List inbox threads",
                                                "parameters": {"type": "object"}},
            "mcp__resend__list_emails": {"description": "List emails",
                                        "parameters": {"type": "object"}},
            "mcp__resend__get_more_tools": {"description": "More", "parameters": {"type": "object"}},
        },
    )
    out = rb.list_tools(core)
    assert [t["tool"] for t in out["tools"]] == ["list-emails", "list-inbox-threads"]
    by = {t["tool"]: t for t in out["tools"]}
    assert by["list-inbox-threads"]["description"] == "List inbox threads"
    assert by["list-inbox-threads"]["read_only"] is True
    assert by["list-inbox-threads"]["schema"] == {"type": "object"}


def test_call_unwraps_mcp_result_and_strips_conversation_id(fresh_registration):
    core = FakeMcpCore(
        servers={"resend": {"enabled": True}},
        tools=["mcp__resend__list_inboxes"],
        dispatch=lambda name, args: json.dumps(
            {"result": "Found 1 inbox\nInbox: Demo\n{\"conversation_id\":\"x\"}"}),
    )
    out = asyncio.run(rb.call("list-inboxes", {}, confirm=False, core=core))
    assert out["ok"] is True
    assert out["result"] == "Found 1 inbox\nInbox: Demo"
    assert core.calls == [("mcp__resend__list_inboxes", {})]


def test_call_maps_mcp_error_to_tool_error(fresh_registration):
    core = FakeMcpCore(
        servers={"resend": {"enabled": True}},
        tools=["mcp__resend__list_inboxes"],
        dispatch=lambda name, args: json.dumps({"error": "boom"}),
    )
    out = asyncio.run(rb.call("list-inboxes", {}, confirm=False, core=core))
    assert out == {"ok": False, "error_code": "tool_error", "error": "boom"}


def test_call_write_tool_is_gated_before_dispatch(fresh_registration):
    core = FakeMcpCore(
        servers={"resend": {"enabled": True}},
        tools=["mcp__resend__remove_inbox_thread"],
        dispatch=lambda name, args: json.dumps({"result": "removed"}),
    )
    out = asyncio.run(rb.call("remove-inbox-thread", {"inboxId": "i1"}, confirm=False, core=core))
    assert out["error_code"] == "confirm_required"
    assert core.calls == []


def test_failed_registration_is_not_sticky_and_is_rate_limited(fresh_registration, monkeypatch):
    core = FakeMcpCore(servers={"resend": {"url": "x"}})  # register records but adds no tools
    clock = iter([0.0, 10.0, 100.0])
    monkeypatch.setattr(rb.time, "monotonic", lambda: next(clock))
    rb._ensure_registered(core)
    assert len(core.register_calls) == 1 and "resend" not in fresh_registration
    rb._ensure_registered(core)  # 10 s later: inside the retry window, no new attempt
    assert len(core.register_calls) == 1
    core._tools.append("mcp__resend__list_emails")
    core.register_mcp_servers = lambda cfg: core.register_calls.append(cfg)
    rb._ensure_registered(core)  # 100 s later: tools are there now
    assert "resend" in fresh_registration


def test_list_emails_uses_the_mcp_backend_when_selected(fresh_registration):
    core = FakeMcpCore(servers={"resend": {}}, tools=["mcp__resend__list_emails"],
                       dispatch=lambda name, args: json.dumps({"result": "No emails found."}))
    out = asyncio.run(rb.list_emails("sent", limit=5, core=core))
    assert out["ok"] is True and out["items"] == []
    assert core.calls[0][0] == "mcp__resend__list_emails"


def test_connector_call_hands_the_pane_plain_text():
    # the hosted connector nests its text as response.data = {"data": text}; the pane gets the text
    core = SimpleNamespace(dispatch=lambda name, args, cid=None: json.dumps({"response": {"successful": True, "data": {"data": "Found 1 domain:"}}}))
    out = asyncio.run(rb.call("list-domains", {}, confirm=False, core=core))
    assert out == {"ok": True, "result": "Found 1 domain:"}


def test_missing_inventory_fails_closed_without_leaking_the_path(monkeypatch, tmp_path):
    monkeypatch.setattr(rb, "INVENTORY_PATH", tmp_path / "gone.txt")
    core = SimpleNamespace(dispatch=lambda *a: (_ for _ in ()).throw(AssertionError("must not dispatch")))
    out = asyncio.run(rb.call("list-emails", {}, confirm=False, core=core))
    assert out["ok"] is False and out["error_code"] == "unknown_tool"
    assert str(tmp_path) not in out["error"]
