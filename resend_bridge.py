"""Bridge between the resend-mail Desktop pane and Hermes' Resend integration.

The pane talks to whichever Resend backend Hermes has configured: the official
remote Resend MCP server (`mcp_servers.resend`, when it is enabled) or the hosted
`resend_mcp` connector as the fallback. This module never configures, starts or
authenticates a server of its own: it reads the connection state, describes the
tools and dispatches calls through the selected backend.
"""
from __future__ import annotations

import asyncio
import json
import re
import threading
import time
import uuid
from pathlib import Path
from types import SimpleNamespace
from typing import Any

BACKEND_MCP = "resend"  # mcp_servers key of the official remote Resend MCP
CONNECTOR = "resend_mcp"
MCP_PREFIX = f"mcp__{BACKEND_MCP}__"
# A client pagination helper exposed by the MCP servers, not a Resend tool.
_MCP_SKIP = {"get-more-tools"}  # canonical (hyphen) form, compared after _mcp_tool_name
PREFIX = f"connectors__{CONNECTOR}__"
INVENTORY_PATH = Path(__file__).resolve().parent / "docs" / "tool-inventory.txt"
CHUNK_SIZE = 10  # gateway describe goes 'unreachable' at 40 names (live probe 2026-12-19)

# Canonical Resend tool names use hyphens; the connector wire name upper-cases them
# and maps "-" to "_" (list-emails -> LIST_EMAILS).
NAME_RE = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*\Z")
READ_ONLY = re.compile(r"^(list|get|search)-")
DESTRUCTIVE = re.compile(r"^(remove|cancel|revoke|rotate|batch-remove|stop)-")


def _core() -> SimpleNamespace:
    """Single import seam into Hermes core; tests pass a fake instead."""
    from tools.connectors.dispatch import dispatch_connector_call
    from tools.connectors.gateway.bridge import connector_describe
    from tools.connectors.tool import manage_connections

    return SimpleNamespace(
        status_json=lambda: manage_connections(
            {"action": "status", "kind": "hosted", "query": CONNECTOR}
        ),
        describe=connector_describe,
        dispatch=dispatch_connector_call,
    )


def _mcp_core() -> SimpleNamespace:
    """Single import seam into Hermes' MCP core; tests pass a fake instead."""
    from hermes_cli.mcp_config import _get_mcp_servers
    from tools.mcp.manager import get_mcp_status, register_mcp_servers
    from tools.mcp.schema import mcp_prefixed_tool_name
    from tools.registry import registry

    return SimpleNamespace(
        get_mcp_servers=_get_mcp_servers,
        get_mcp_status=get_mcp_status,
        register_mcp_servers=register_mcp_servers,
        prefixed=mcp_prefixed_tool_name,
        tool_names=registry.get_all_tool_names,
        get_schema=registry.get_schema,
        dispatch=registry.dispatch,
    )


def _backend(core) -> str:
    """'mcp' when the official remote Resend MCP is configured and enabled, else 'connector'."""
    get_servers = getattr(core, "get_mcp_servers", None)
    if get_servers is None:  # a connector core knows nothing about MCP servers
        return "connector"
    try:
        servers = get_servers() or {}
    except Exception:
        return "connector"
    cfg = servers.get(BACKEND_MCP)
    if not isinstance(cfg, dict):
        return "connector"
    if cfg.get("enabled") is False or cfg.get("disabled") is True:
        return "connector"
    return "mcp"


def backend(core=None) -> str:
    """Selected backend: 'mcp' (official remote Resend MCP) or 'connector' (hosted connector)."""
    return _backend(core or _mcp_core())


def _resolve(core=None) -> tuple[SimpleNamespace, str]:
    """(core, backend): an explicit core decides by its interface, None selects by config."""
    if core is not None:
        return core, _backend(core)
    mcp = _mcp_core()
    return (mcp, "mcp") if _backend(mcp) == "mcp" else (_core(), "connector")


def _fail(code: str, message: str) -> dict:
    return {"ok": False, "error_code": code, "error": message}


# --- parsing ------------------------------------------------------------------

_SECTION_RE = re.compile(r"^\s*---\s*(?P<name>.*?)\s*---\s*$")
_TIME_KEYS = {"sent", "created", "received"}
_SCHEDULED_RE = re.compile(r"\s*\(Scheduled:\s*([^)]*)\)\s*$")
# list header from resend-mcp: "Found 25 email(s) (more available):"
_MORE_RE = re.compile(r"^Found \d+ .*\(more available\)", re.MULTILINE)
# the remote server appends a trailing {"conversation_id": ...} block to every text result
_CONVERSATION_TAIL = re.compile(r"\n?\{\"conversation_id\":\s*\"[^\"]*\"\}\s*\Z")


def _snake(key: str) -> str:
    """'Message ID' -> 'message_id', 'Subject' -> 'subject'."""
    return re.sub(r"[^a-z0-9]+", "_", key.strip().lower()).strip("_")


def _strip_quotes(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        return value[1:-1]
    return value


def _number(value: str) -> Any:
    """int/float when the text is numeric, else the stripped string."""
    try:
        return int(value)
    except ValueError:
        pass
    try:
        return float(value)
    except ValueError:
        return value


def parse_list(text: str | None) -> list[dict[str, Any]]:
    """Parse the connector's human list into rows of snake_case key/value pairs.

    Each '- Key: value | Key: value' line is split on ' | ' and keyed by snake_case;
    lines without an ID (or the 'No ... found.' empty result) are dropped.
    """
    items, _ = parse_list_counted(text)
    return items


# split on " | " only outside double quotes, so a subject containing " | " stays whole
_FIELD_SPLIT = re.compile(r' \| (?=(?:[^"]*"[^"]*")*[^"]*$)')


def parse_list_counted(text: str | None) -> tuple[list[dict[str, Any]], int]:
    """parse_list plus the number of '- ' rows that could not be parsed (no ID)."""
    if not text or not text.strip():
        return [], 0
    stripped = text.strip()
    if stripped.lower().startswith("no ") and stripped.endswith("."):
        return [], 0
    items: list[dict[str, Any]] = []
    skipped = 0
    for line in text.splitlines():
        if not line.startswith("- "):
            continue
        fields: dict[str, Any] = {}
        for part in _FIELD_SPLIT.split(line[2:]):
            key, sep, value = part.partition(":")
            if not sep:
                continue
            key = _snake(key)
            if key in _TIME_KEYS:
                key = "created_at"
                # sent rows carry a schedule inline: "Sent: <ts> (Scheduled: <ts>)"
                sched = _SCHEDULED_RE.search(value)
                if sched:
                    fields["scheduled_at"] = sched.group(1).strip()
                    value = value[:sched.start()]
            if key == "attachments":
                fields[key] = int(value) if value.strip().isdigit() else value.strip()
                continue
            fields[key] = _strip_quotes(value) if key == "subject" else value.strip()
        if "id" not in fields:
            skipped += 1
            continue
        items.append(fields)
    return items, skipped


def parse_detail(text: str | None) -> dict[str, Any]:
    """Split 'Email Details' into fields, '--- X ---' sections, text/html and the raw text.

    Field values keep inner colons ('Message ID: <a:b>'); sections keep their body.
    """
    raw = "" if text is None else str(text)
    fields: dict[str, Any] = {}
    sections: dict[str, list[str]] = {}
    current: str | None = None
    for line in raw.splitlines():
        match = _SECTION_RE.match(line)
        if match:
            current = _snake(match.group("name"))
            sections.setdefault(current, [])
            continue
        if current is None:
            if line.startswith("- "):
                key, sep, value = line[2:].partition(":")
                if sep:
                    fields[_snake(key)] = value.strip()
        else:
            sections[current].append(line)
    bodies = {name: "\n".join(lines).strip() for name, lines in sections.items()}
    return {
        "fields": fields,
        "sections": bodies,
        "text": bodies.get("plain_text_content", ""),
        "html": bodies.get("html_content", ""),
        "raw": raw,
    }


def parse_kv(text: str | None) -> dict[str, Any]:
    """Parse '- key: value' lines (the metrics block) with numeric values."""
    out: dict[str, Any] = {}
    if not text:
        return out
    for line in str(text).splitlines():
        if not line.startswith("- "):
            continue
        key, sep, value = line[2:].partition(":")
        if not sep:
            continue
        out[_snake(key)] = _number(value.strip())
    return out


def _composed(tool: str) -> str:
    return PREFIX + tool.upper().replace("-", "_")


def _inventory() -> list[str]:
    """Canonical hyphen tool names, one per line; missing names are simply absent."""
    try:
        text = INVENTORY_PATH.read_text(encoding="utf-8")
    except OSError:
        return []  # fail closed: no inventory, no tool passes the gate (and no server path in the reply)
    return [line.strip() for line in text.splitlines() if line.strip()]


def _status(row: dict) -> dict:
    out = {"ok": True, "state": "ready"}
    for account in row.get("accounts") or []:
        if account.get("active") and account.get("label"):
            out["account"] = account["label"]
            break
    return out


def status(core=None) -> dict:
    """Connection state of the selected backend (MCP or connector).

    ready / not_connected / disabled / unavailable. The row is a single MCP server
    or a single connector entry; a missing row, a not-yet-connected row and a
    disabled row are distinct for the pane, and an exception from the core degrades
    to unavailable instead of raising. The result carries the backend name the pane
    should pair its next call with.
    """
    core, name = _resolve(core)
    if name == "mcp":
        return _mcp_status(core)
    try:
        raw = core.status_json()
        payload = json.loads(raw) if isinstance(raw, str) else raw
        row = next(
            (r for r in (payload or {}).get("connectors") or [] if r.get("connector") == CONNECTOR),
            None,
        )
    except Exception as exc:  # core unreachable, bad JSON, gateway dark
        return {"ok": True, "state": "unavailable", "error": str(exc) or "Resend connector is unavailable.", "backend": "connector"}
    if row is None:
        return {"ok": True, "state": "not_connected", "backend": "connector"}
    if row.get("connected"):
        if row.get("enabled"):
            return {**_status(row), "backend": "connector"}
        return {"ok": True, "state": "disabled", "backend": "connector"}
    # not connected: an explicit disabled row is still disabled, otherwise needs auth
    return {"ok": True, "state": "disabled" if not row.get("enabled") else "not_connected", "backend": "connector"}


def _mcp_status(core) -> dict:
    """Connection state of the official remote Resend MCP server.

    The dashboard process connects lazily, so register first; registered tools mean ready.
    """
    try:
        _ensure_registered(core)
        if any(name.startswith(MCP_PREFIX) for name in core.tool_names()):
            return {"ok": True, "state": "ready", "backend": "mcp"}
        rows = core.get_mcp_status()
        row = next((r for r in rows or [] if r.get("name") == BACKEND_MCP), None)
    except Exception as exc:  # MCP core dark
        return {"ok": True, "state": "unavailable", "error": str(exc) or "Resend MCP is unavailable.", "backend": "mcp"}
    if row is None:
        return {"ok": True, "state": "not_connected", "backend": "mcp"}
    if row.get("disabled") or row.get("status") == "disabled":
        return {"ok": True, "state": "disabled", "backend": "mcp"}
    if row.get("connected"):
        return {"ok": True, "state": "ready", "backend": "mcp"}
    return {"ok": True, "state": "not_connected", "backend": "mcp"}


TOOLS_TTL = 600.0  # connector describe takes ~8 s for 15 chunks; the tool set rarely changes
_tools_cache: dict[str, dict[str, Any]] = {}  # backend -> {"at": monotonic, "value": result}
_REGISTER_LOCK = threading.Lock()
_REGISTERED: set[str] = set()
_LAST_REGISTER_TRY: dict[str, float] = {}
REGISTER_TIMEOUT = 30.0
REGISTER_RETRY = 60.0


def list_tools(core=None, *, now=time.monotonic) -> dict:
    """Describe the selected backend's tools, cached per backend for TOOLS_TTL.

    An injected core is always described (never cached); the real core caches so a
    long tool list is not described on every pane refresh.
    """
    if core is None:
        core, name = _resolve(None)
        cached = _tools_cache.get(name)
        if cached is not None and cached.get("value") is not None and now() - cached["at"] < TOOLS_TTL:
            return cached["value"]
        result = _mcp_tools(core) if name == "mcp" else _list_tools(core)
        if result.get("tools"):  # never cache an empty/failed describe
            _tools_cache[name] = {"at": now(), "value": result}
        return result
    name = _backend(core)
    return _mcp_tools(core) if name == "mcp" else _list_tools(core)


def _mcp_tool_name(name: str) -> str:
    """Registry name back to the canonical Resend name: mcp__resend__list_emails -> list-emails."""
    return name[len(MCP_PREFIX):].replace("_", "-")


def _register_mcp(core, cfg: dict) -> None:
    register = getattr(core, "register_mcp_servers", None)
    if register is None:
        return
    try:
        register({BACKEND_MCP: cfg})
    except Exception:
        # best effort: a failed registration shows up as a missing tool, not as a stack trace
        pass


def _ensure_registered(core) -> None:
    """Register the server once in a thread when the registry does not know its tools yet."""
    if BACKEND_MCP in _REGISTERED:
        return
    with _REGISTER_LOCK:
        if BACKEND_MCP in _REGISTERED:
            return
        if any(name.startswith(MCP_PREFIX) for name in core.tool_names()):
            _REGISTERED.add(BACKEND_MCP)
            return
        try:
            cfg = (core.get_mcp_servers() or {}).get(BACKEND_MCP) or {}
        except Exception:
            cfg = {}
        now = time.monotonic()
        if now - _LAST_REGISTER_TRY.get(BACKEND_MCP, -REGISTER_RETRY) < REGISTER_RETRY:
            return  # a recent attempt failed: do not stall every request on a dead server
        _LAST_REGISTER_TRY[BACKEND_MCP] = now
        thread = threading.Thread(target=_register_mcp, args=(core, cfg), daemon=True)
        thread.start()
        thread.join(REGISTER_TIMEOUT)  # bounded: a hung connect must not freeze the routes
        # only a registration that produced tools counts; a failure is retried after REGISTER_RETRY
        if any(name.startswith(MCP_PREFIX) for name in core.tool_names()):
            _REGISTERED.add(BACKEND_MCP)


def _mcp_tools(core) -> dict:
    """Describe the official MCP server's tools from the registry, in the same item shape."""
    _ensure_registered(core)
    tools = []
    for name in core.tool_names():
        if not name.startswith(MCP_PREFIX):
            continue
        tool = _mcp_tool_name(name)
        if tool in _MCP_SKIP:  # a client pagination helper, not a Resend tool
            continue
        schema = core.get_schema(name) or {}
        tools.append({
            "tool": tool,
            "description": schema.get("description", ""),
            "schema": schema.get("parameters") or schema.get("inputSchema") or schema,
            "read_only": bool(READ_ONLY.match(tool)),
            "destructive": bool(DESTRUCTIVE.match(tool)),
        })
    tools.sort(key=lambda t: t["tool"])
    return {"ok": True, "tools": tools}


def _list_tools(core) -> dict:
    """Describe the connector's tools, in chunks so no single gateway call is huge.

    Only names the connector actually returns are kept; the inventory is the
    canonical hyphen list, the wire name is its upper-cased "_" form.
    """
    inventory = _inventory()
    tools = []
    for start in range(0, len(inventory), CHUNK_SIZE):
        chunk = inventory[start:start + CHUNK_SIZE]
        wanted = {_composed(tool): tool for tool in chunk}
        leg = core.describe(list(wanted))
        payload = leg if isinstance(leg, dict) else getattr(leg, "payload", None) or {}
        for composed, info in (payload.get("tools") or {}).items():
            tool = wanted.get(composed)
            if tool is None:  # not in our inventory: never surface it
                continue
            info = info or {}
            tools.append({
                "tool": tool,
                "description": info.get("description", ""),
                "schema": info.get("parameters") or {"type": "object", "properties": {}},
                "read_only": bool(READ_ONLY.match(tool)),
                "destructive": bool(DESTRUCTIVE.match(tool)),
            })
    tools.sort(key=lambda t: t["tool"])
    return {"ok": True, "tools": tools}


def _text(data: Any) -> str | None:
    """Unwrap the connector's response.data or the MCP result envelope to the text string.

    The connector nests its formatted text as response.data = {"data": "<text>"} and
    the MCP dispatcher returns {"result": "<text>"}; both are unwrapped here.
    Returns None for any other shape so callers report it instead of showing an empty success.
    """
    for _ in range(4):
        if isinstance(data, str):
            return data
        if not isinstance(data, dict) or ("data" not in data and "result" not in data):
            return None
        data = data["data"] if "data" in data else data["result"]
    return data if isinstance(data, str) else None


UNEXPECTED = "The Resend connector returned an unexpected response format."


async def _invoke(tool: str, args: dict[str, Any], core: SimpleNamespace) -> tuple[Any, str | None]:
    """Dispatch one canonical tool through the gateway.

    Returns (data, None) on success or (None, error) on failure; the gateway
    failure is a tool error, never a stack trace.
    """
    try:
        raw = await asyncio.to_thread(core.dispatch, _composed(tool), args or {}, f"resend-mail-{uuid.uuid4().hex}")
    except Exception as exc:
        return None, str(exc) or type(exc).__name__
    try:
        result = json.loads(raw) if isinstance(raw, str) else raw
    except ValueError:
        return None, "Dispatch returned an unparseable response."
    if not isinstance(result, dict):
        return None, "Dispatch returned an unexpected response."
    if result.get("error"):
        return None, str(result["error"])
    response = result.get("response")
    if isinstance(response, dict):
        if response.get("successful") is False:
            return None, str(response.get("error") or "Tool call failed.")
        return response.get("data"), None
    return result.get("data"), None


async def _mcp_invoke(tool: str, args: dict[str, Any], core: SimpleNamespace) -> tuple[Any, str | None]:
    """Dispatch one canonical tool through the official MCP server.

    The registry answers with a JSON string carrying {"result": "<text>"} on success
    or {"error": ...} on failure; unwrap both instead of showing the envelope as output.
    Returns (data, None) on success or (None, error) on failure.
    """
    try:
        await asyncio.to_thread(_ensure_registered, core)  # a call can be the first request of the process
        raw = await asyncio.to_thread(core.dispatch, core.prefixed(BACKEND_MCP, tool), args or {})
    except Exception as exc:
        return None, str(exc) or type(exc).__name__
    try:
        result = json.loads(raw) if isinstance(raw, str) else raw
    except ValueError:
        return None, "Dispatch returned an unparseable response."
    if not isinstance(result, dict):
        return None, "Dispatch returned an unexpected response."
    if result.get("error"):
        return None, str(result["error"])
    text = _text(result)
    if text is not None:
        return _CONVERSATION_TAIL.sub("", text), None
    structured = result.get("result")
    if isinstance(structured, (dict, list)):
        return structured, None  # structured content, not formatted text
    return None, "Dispatch returned an unexpected response."


async def call(tool: str, args: dict[str, Any], *, confirm: bool, core=None) -> dict:
    """Dispatch one canonical tool name through the selected backend (MCP or connector).

    The write gate is enforced here, not in the pane: a tool outside READ_ONLY
    needs an explicit confirm, and a name that is not a canonical inventory entry
    never reaches the backend at all.
    """
    core, name = _resolve(core)
    if not NAME_RE.fullmatch(tool or ""):
        return _fail("unknown_tool", f"Unknown Resend tool: {tool}")
    if tool not in _inventory():
        return _fail("unknown_tool", f"Unknown Resend tool: {tool}")
    if not READ_ONLY.match(tool) and not confirm:
        return _fail("confirm_required", f"{tool} changes data; confirmation required.")
    if name == "mcp":
        data, error = await _mcp_invoke(tool, args, core)
    else:
        data, error = await _invoke(tool, args, core)
    if error is not None:
        return _fail("tool_error", error)
    # both backends hand the pane the formatted text when there is one ({"data": text} -> text)
    text = _text(data)
    return {"ok": True, "result": text if text is not None else data}


async def _dispatch(name: str, tool: str, args: dict[str, Any], core) -> tuple[Any, str | None]:
    """Route one read through the selected backend."""
    return await (_mcp_invoke if name == "mcp" else _invoke)(tool, args, core)


MAX_PAGE = 100
METRICS_TOOL = "get-email-metrics"
EMAIL_ID_RE = re.compile(r"[A-Za-z0-9-]{1,100}\Z")
EMAIL_KINDS = ("sent", "received")


def _email_tool(kind: str, verb: str) -> str:
    """Canonical tool for a kind: 'list' / 'get' / 'list-attachments'."""
    table = {
        "list": {"sent": "list-emails", "received": "list-received-emails"},
        "get": {"sent": "get-email", "received": "get-received-email"},
        "attachments": {"sent": "list-sent-email-attachments", "received": "list-received-email-attachments"},
    }
    return table[verb][kind]


async def list_emails(
    kind: str,
    limit: int = 25,
    after: str | None = None,
    before: str | None = None,
    core=None,
) -> dict:
    """List one page of sent or received emails through the connector.

    Read-only, so no confirmation is needed. Below the connector's 100-row cap it
    asks for limit+1 rows; has_more also honours the '(more available)' header.
    """
    if kind not in EMAIL_KINDS:
        return _fail("bad_kind", f"Unknown email kind: {kind}")
    core, name = _resolve(core)
    try:
        limit = int(limit)
    except (TypeError, ValueError):
        limit = 25
    limit = max(1, min(limit, MAX_PAGE))
    args: dict[str, Any] = {"limit": min(limit + 1, MAX_PAGE)}
    if after is not None:
        args["after"] = after
    if before is not None:
        args["before"] = before
    data, error = await _dispatch(name, _email_tool(kind, "list"), args, core)
    if error is not None:
        return _fail("tool_error", error)
    text = _text(data)
    if text is None:
        return _fail("unexpected_shape", UNEXPECTED)
    items, skipped = parse_list_counted(text)
    page = items[:limit]
    # Resend cursor paging: after=<last id on page> -> next page, before=<first id> -> previous page
    return {
        "ok": True,
        "items": page,
        "has_more": len(items) + skipped > limit or bool(_MORE_RE.search(text)),
        "next_after": page[-1]["id"] if page else None,
        "prev_before": page[0]["id"] if page else None,
        "warnings": [f"{skipped} row(s) could not be read from the connector response."] if skipped else [],
    }


async def get_email(kind: str, email_id: str, core=None) -> dict:
    """Fetch one email plus its attachments, and metrics for sent mail.

    Attachment and metrics failures are reported in 'warnings' and never fail
    the call; a missing detail tool is a real error.
    """
    if kind not in EMAIL_KINDS:
        return _fail("bad_kind", f"Unknown email kind: {kind}")
    if not EMAIL_ID_RE.fullmatch(email_id or ""):
        return _fail("bad_id", "Invalid email id.")
    core, name = _resolve(core)
    data, error = await _dispatch(name, _email_tool(kind, "get"), {"id": email_id}, core)
    if error is not None:
        return _fail("tool_error", error)
    detail_text = _text(data)
    if detail_text is None:
        return _fail("unexpected_shape", UNEXPECTED)
    email = parse_detail(detail_text)

    warnings: list[str] = []
    attachments_data, attachment_error = await _dispatch(name, 
        _email_tool(kind, "attachments"), {"emailId": email_id}, core
    )
    attachments_text = None if attachment_error is not None else _text(attachments_data)
    if attachments_text is None:
        warnings.append(f"attachments unavailable: {attachment_error or UNEXPECTED}")
        attachments: list[Any] = []
    else:
        attachments = parse_list(attachments_text)

    metrics: Any = None
    if kind == "sent":
        metrics_data, metrics_error = await _dispatch(name, 
            METRICS_TOOL, {"emailId": [email_id]}, core
        )
        metrics_text = None if metrics_error is not None else _text(metrics_data)
        if metrics_text is None:
            warnings.append(f"metrics unavailable: {metrics_error or UNEXPECTED}")
        else:
            metrics = parse_kv(metrics_text)

    return {
        "ok": True,
        "email": email,
        "attachments": attachments,
        "metrics": metrics,
        "warnings": warnings,
    }