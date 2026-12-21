"""Tests for the bridge against a fake core: no network, no Hermes gateway."""
import asyncio
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

import resend_bridge as rb

GRANTED = {"mcp_servers": {"resend": {"url": "https://mcp.resend.com/mcp"}},
           "plugins": {"entries": {"resend-mail": {"mcp_allowlist": ["resend"]}}}}


class FakeCore(SimpleNamespace):
    """The public seam: config(), tools() -> [(name, description)], call_mcp(server, tool, args, timeout)."""

    def __init__(self, cfg=None, tools=(), descriptions=None, reply=None, ctx=True):
        calls = []

        def call_mcp(server, tool, args, timeout):
            calls.append((server, tool, args))
            if isinstance(reply, BaseException):
                raise reply
            return reply(tool, args) if callable(reply) else (reply or {"ok": True, "result": "ok"})

        super().__init__(
            config=lambda: GRANTED if cfg is None else cfg,
            tools=lambda: [(n, (descriptions or {}).get(n, "")) for n in tools],
            call_mcp=call_mcp if ctx else None,
            calls=calls,
        )


# --- status -------------------------------------------------------------------

@pytest.mark.parametrize("cfg,tools,state", [
    ({}, ["mcp__resend__list_emails"], "not_connected"),
    ({**GRANTED, "mcp_servers": {"resend": {"enabled": False}}}, [], "disabled"),
    ({"mcp_servers": GRANTED["mcp_servers"]}, ["mcp__resend__list_emails"], "not_allowed"),
    ({**GRANTED, "plugins": {"entries": {"resend-mail": {"mcp_allowlist": "resend"}}}}, [], "not_allowed"),
    (GRANTED, [], "not_connected"),
    (GRANTED, ["mcp__other__x"], "not_connected"),
    (GRANTED, ["mcp__resend__list_emails"], "ready"),
])
def test_status_states(cfg, tools, state):
    out = rb.status(core=FakeCore(cfg=cfg, tools=tools))
    assert out["ok"] is True and out["backend"] == "mcp" and out["state"] == state
    if state == "not_allowed":
        assert out["grant"] == "plugins.entries.resend-mail.mcp_allowlist: [resend]"


def test_status_unavailable_without_plugin_context_or_on_exception():
    assert rb.status(core=FakeCore(ctx=False))["state"] == "unavailable"
    broken = FakeCore()
    broken.config = lambda: (_ for _ in ()).throw(OSError("config unreadable"))
    out = rb.status(core=broken)
    assert out["state"] == "unavailable" and out["error"] == "config unreadable"


# --- tools ----------------------------------------------------------------------

def test_list_tools_maps_registry_names_adds_shipped_schemas_and_omits_pagination_helper():
    core = FakeCore(
        tools=["mcp__resend__list_inbox_threads", "mcp__resend__get_more_tools",
               "mcp__resend__remove_domain", "mcp__other__list_emails", "mcp__resend__brand_new"],
        descriptions={"mcp__resend__list_inbox_threads": "List inbox threads"},
    )
    out = rb.list_tools(core)
    assert [t["tool"] for t in out["tools"]] == ["brand-new", "list-inbox-threads", "remove-domain"]
    by = {t["tool"]: t for t in out["tools"]}
    assert by["list-inbox-threads"]["description"] == "List inbox threads"
    assert "inboxId" in by["list-inbox-threads"]["schema"]["properties"]
    assert by["brand-new"]["schema"] == {"type": "object", "properties": {}}
    assert by["list-inbox-threads"]["read_only"] is True
    assert by["remove-domain"]["destructive"] is True and by["remove-domain"]["read_only"] is False


def test_list_tools_cache_serves_repeat_calls_and_expires(monkeypatch):
    calls = []
    monkeypatch.setattr(rb, "_core", lambda: calls.append(1) or FakeCore(tools=["mcp__resend__list_emails"]))
    monkeypatch.setattr(rb, "_tools_cache", {})
    clock = iter([0.0, 5.0, 700.0, 700.0])  # store, hit, expire, store
    now = lambda: next(clock)
    assert rb.list_tools(now=now)["tools"]
    assert rb.list_tools(now=now)["tools"]
    assert len(calls) == 1
    rb.list_tools(now=now)
    assert len(calls) == 2


def test_list_tools_does_not_cache_an_empty_describe(monkeypatch):
    calls = []
    monkeypatch.setattr(rb, "_core", lambda: calls.append(1) or FakeCore())
    monkeypatch.setattr(rb, "_tools_cache", {})
    rb.list_tools(now=lambda: 0.0); rb.list_tools(now=lambda: 0.0)
    assert len(calls) == 2


# --- call ------------------------------------------------------------------------

def test_call_uses_ctx_call_mcp_with_the_canonical_name_and_strips_conversation_id():
    core = FakeCore(reply={"ok": True, "result": 'Found 1 inbox\nInbox: Demo\n{"conversation_id": "x"}'})
    out = asyncio.run(rb.call("list-inboxes", {"limit": 5}, confirm=False, core=core))
    assert out == {"ok": True, "result": "Found 1 inbox\nInbox: Demo"}
    assert core.calls == [("resend", "list-inboxes", {"limit": 5})]


def test_call_returns_structured_results_as_is():
    core = FakeCore(reply={"ok": True, "result": {"data": [{"id": "1"}]}})
    out = asyncio.run(rb.call("list-domains", {}, confirm=False, core=core))
    assert out == {"ok": True, "result": {"data": [{"id": "1"}]}}


def test_call_write_without_confirm_is_refused_before_the_mcp():
    core = FakeCore()
    out = asyncio.run(rb.call("remove-inbox-thread", {"inboxId": "i1"}, confirm=False, core=core))
    assert out["error_code"] == "confirm_required" and core.calls == []
    out = asyncio.run(rb.call("remove-inbox-thread", {"inboxId": "i1"}, confirm=True, core=core))
    assert out["ok"] is True and core.calls == [("resend", "remove-inbox-thread", {"inboxId": "i1"})]


@pytest.mark.parametrize("tool", ["LIST_EMAILS", "list_emails", "list-emails;rm", "", "../x", "made-up-tool"])
def test_call_rejects_names_outside_the_inventory(tool):
    core = FakeCore()
    out = asyncio.run(rb.call(tool, {}, confirm=True, core=core))
    assert out["error_code"] == "unknown_tool" and core.calls == []


@pytest.mark.parametrize("reply,error", [
    ({"ok": False, "error": "boom"}, "boom"),
    ({"ok": False}, "Tool call failed."),
    ("not a dict", rb.UNEXPECTED),
    ({"ok": True, "result": 42}, rb.UNEXPECTED),
    (RuntimeError("down"), "down"),
])
def test_call_maps_failures_to_tool_error(reply, error):
    out = asyncio.run(rb.call("list-domains", {}, confirm=False, core=FakeCore(reply=reply)))
    assert out == {"ok": False, "error_code": "tool_error", "error": error}


def test_call_without_allowlist_grant_names_the_config_key():
    out = asyncio.run(rb.call("list-domains", {}, confirm=False, core=FakeCore(reply=PermissionError("no"))))
    assert out["error_code"] == "tool_error"
    assert "plugins.entries.resend-mail.mcp_allowlist: [resend]" in out["error"]


def test_call_without_plugin_context_is_a_tool_error():
    out = asyncio.run(rb.call("list-domains", {}, confirm=False, core=FakeCore(ctx=False)))
    assert out["error_code"] == "tool_error" and "not loaded" in out["error"]


def test_missing_inventory_fails_closed_without_leaking_the_path(monkeypatch, tmp_path):
    monkeypatch.setattr(rb, "INVENTORY_PATH", tmp_path / "gone.txt")
    core = FakeCore()
    out = asyncio.run(rb.call("list-emails", {}, confirm=False, core=core))
    assert out["error_code"] == "unknown_tool" and core.calls == []
    assert str(tmp_path) not in out["error"]


# --- plugin entry + router -----------------------------------------------------

def test_shipped_schemas_cover_exactly_the_inventory():
    inventory = [l.strip() for l in rb.INVENTORY_PATH.read_text().splitlines() if l.strip()]
    schemas = rb._schemas()
    assert sorted(schemas) == sorted(inventory)
    assert all(s.get("type") == "object" for s in schemas.values())


def test_register_hands_the_context_to_the_bridge_the_routes_use(monkeypatch):
    root = Path(rb.__file__).parent
    spec = importlib.util.spec_from_file_location("rm_plugin", root / "__init__.py")
    plugin = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(plugin)
    ctx = SimpleNamespace(call_mcp=lambda *a: {"ok": True, "result": "x"})
    plugin.register(ctx)
    try:
        assert plugin._bridge()._ctx is ctx
    finally:
        plugin._bridge().set_context(None)


def test_router_exposes_exactly_the_pane_routes():
    spec = importlib.util.spec_from_file_location(
        "rm_api", Path(rb.__file__).parent / "dashboard" / "plugin_api.py")
    api = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(api)
    assert {(r.path, tuple(sorted(r.methods))) for r in api.router.routes} == {
        ("/status", ("GET",)), ("/tools", ("GET",)), ("/call", ("POST",)),
        ("/emails", ("GET",)), ("/emails/{email_id}", ("GET",)),
    }
    body = api.CallBody(tool="list-emails")
    assert body.confirm is False and body.args == {}


# --- truncated ctx.call_mcp results (Hermes cuts the JSON string at 64 KB) -----

DETAIL_BODY = ("Received Email Details:\n- ID: x\n\n--- Plain Text Content ---\nhello\n\n"
               "--- HTML Content ---\n<p>" + "a" * 300)


def _truncated_detail(body: str) -> str:
    """The JSON prefix of a detail string, cut mid-way the way the 64 KB envelope carries it."""
    return json.dumps({"result": body})[:200] + "… [truncated]"


def test_call_salvages_a_result_cut_at_the_64kb_limit():
    raw = json.dumps({"result": DETAIL_BODY})[:200] + "… [truncated]"
    core = FakeCore(reply={"ok": True, "result": raw, "truncated": True})
    out = asyncio.run(rb.call("get-received-email", {"id": "x"}, confirm=False, core=core))
    assert out["ok"] and out["truncated"] is True
    assert out["warning"] == rb.TRUNCATED_NOTE
    assert "hello" in out["result"]
    assert "\n--- HTML Content ---\n" in out["result"]


def test_salvage_survives_an_escape_cut_in_half():
    assert rb._salvage('{"result": "line1\\nline2\\u00e').startswith("line1\nline2")
    assert rb._salvage("not json") is None


def test_get_email_parses_a_truncated_detail_and_warns():
    core = FakeCore(reply=lambda tool, args: (
        {"ok": True, "result": _truncated_detail(DETAIL_BODY), "truncated": True}
        if tool == "get-received-email" else {"ok": True, "result": "No attachments found."}
    ))
    out = asyncio.run(rb.get_email("received", "01a28c42-9817-7f2b-a920-ea91702f1041", core=core))
    assert out["ok"]
    assert out["email"]["text"] == "hello"
    assert out["email"]["html"].startswith("<p>a")
    assert rb.TRUNCATED_NOTE in out["warnings"]


def test_untruncated_json_looking_text_is_left_alone():
    core = FakeCore(reply={"ok": True, "result": '{"result": "x"}'})
    out = asyncio.run(rb.call("list-domains", {}, confirm=False, core=core))
    assert out["result"] == '{"result": "x"}'
    assert "truncated" not in out
